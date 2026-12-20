import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// "Arbejd her i stedet" og så et andet klassevalg inden for et sekund (503.
// gennemsyn, 19/12 2026). Svarer den anden fane ikke (fx en frosset fane),
// tager workHere låsen med magt efter et sekund. Før gjorde den det, også når
// læreren imens havde valgt en anden klasse: fanen tog den forladte klasse
// fra den anden fane (som så blev skrivebeskyttet i sin egen klasse), holdt
// den til fanen blev lukket og tabte samtidig låsen til den klasse, den
// viste. Navnene er opdigtede.

const classLocks = (p: Page) => p.evaluate(async () =>
    (await navigator.locks.query()).held!.map(l => l.name!).filter(n => n.startsWith('grupdk-class-')).sort());

const lockOf = (p: Page, name: string) => p.evaluate((n) => {
    const c = (window as any).appDebug.classStore.getClasses().find((x: any) => x.name === n);
    return 'grupdk-class-' + c.filename;
}, name);

test('"Arbejd her i stedet" og så en anden klasse: den forladte klasse bliver hos den anden fane', async ({ context }) => {
    const a = await context.newPage();
    await gotoAppReady(a);
    await a.waitForFunction(() => (window as any).appDebug?.classStore !== undefined);
    await a.evaluate(() => {
        const cs = (window as any).appDebug.classStore;
        for (const n of ['Klasse Aa', 'Klasse Bb']) cs.createClass(n, 'Navn\nAnne Lund\nBo Krog\n', true);
    });
    await a.reload();
    await expect(a.locator('.class-trigger')).toContainText('Klasse Aa');
    const lockA = await lockOf(a, 'Klasse Aa');
    const lockB = await lockOf(a, 'Klasse Bb');
    // Fane A holder Klasse Aa (låseoversigten er fælles for fanerne).
    await expect.poll(() => classLocks(a)).toEqual([lockA]);

    const b = await context.newPage();
    await gotoAppReady(b);
    await expect(b.locator('.class-trigger')).toContainText('Klasse Aa', { timeout: 30000 });
    await expect(b.locator('.readonly-banner')).toBeVisible();

    // Fane A svarer ikke på beskeden (som en frosset fane): så tager B
    // låsen med magt efter et sekund, hvis intet andet sker.
    await b.evaluate(() => { BroadcastChannel.prototype.postMessage = function () {}; });

    // Fane A noterer, hvis den bare et øjeblik mister låsen: så lukker den
    // sine vinduer og læser klassen forfra, midt i lærerens arbejde.
    await a.evaluate(() => {
        (window as any).__lostOnce = false;
        setInterval(() => { if ((window as any).appDebug.state.classReadOnly) (window as any).__lostOnce = true; }, 5);
    });

    await b.locator('.readonly-banner__btn').click();
    await b.locator('.class-trigger').click();
    await b.locator('.class-list').first().getByRole('button', { name: 'Klasse Bb', exact: true }).click();
    await expect(b.locator('.class-trigger')).toContainText('Klasse Bb');

    // Ventetiden (1 sek.) er gået, og lidt til.
    await b.waitForTimeout(1600);
    await expect.poll(() => classLocks(b)).toEqual([lockA, lockB].sort());
    // Fane A har stadig sin klasse og kan rette i den.
    expect(await a.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
    expect(await a.evaluate(() => (window as any).__lostOnce)).toBe(false);
    await expect(a.locator('.readonly-banner')).toHaveCount(0);
    // Fane B retter i Klasse Bb.
    expect(await b.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
    await expect(b.locator('.readonly-banner')).toHaveCount(0);

    // Lukkes fane B, får en anden fane Klasse Bb (låsen blev ikke tabt).
    await b.close();
    await expect.poll(() => classLocks(a)).toEqual([lockA]);
});
