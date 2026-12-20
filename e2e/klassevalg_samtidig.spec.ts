import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// To klassevalg i luften på én gang (501. gennemsyn, 18/12 2026). Før gav
// det to fejl i fanelåsen (classLock.js):
// - to forskellige klasser: fanen holdt låsen til den første, til fanen blev
//   lukket, så en anden fane kun kunne se den klasse;
// - samme klasse to gange: fanen blev skrivebeskyttet i sin egen klasse og
//   stillede sig i kø bag sig selv.
// To klik i samme opgave svarer til to klik, der stod i kø, mens fanen hang.
// Navnene er opdigtede.

const classLocks = (p: Page) => p.evaluate(async () =>
    (await navigator.locks.query()).held!.map(l => l.name!).filter(n => n.startsWith('grupdk-class-')).sort());

const lockOf = (p: Page, name: string) => p.evaluate((n) => {
    const c = (window as any).appDebug.classStore.getClasses().find((x: any) => x.name === n);
    return 'grupdk-class-' + c.filename;
}, name);

async function threeClasses(page: Page) {
    await gotoAppReady(page);
    await page.waitForFunction(() => (window as any).appDebug?.classStore !== undefined);
    await page.evaluate(() => {
        const cs = (window as any).appDebug.classStore;
        for (const n of ['Klasse Aa', 'Klasse Bb', 'Klasse Cc']) cs.createClass(n, 'Navn\nAnne Lund\nBo Krog\n', true);
    });
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass);
    // Klasse Aa er åben og har låsen. Testene vælger de to andre: et valg
    // af den åbne klasse svarer med det samme og prøver intet.
    await expect(page.locator('.class-trigger')).toContainText('Klasse Aa');
    await expect.poll(() => classLocks(page)).toEqual([await lockOf(page, 'Klasse Aa')]);
}

/** Klik på to klasser i menuen i samme opgave. */
async function clickTwo(page: Page, first: string, second: string) {
    await page.locator('.class-trigger').click();
    const menu = page.locator('.class-list').first();
    await expect(menu.getByRole('button', { name: first, exact: true })).toBeVisible();
    await page.evaluate(([a, b]) => {
        const buttons = [...document.querySelectorAll('.class-list .class-item button.name')] as HTMLButtonElement[];
        const find = (n: string) => buttons.find(x => x.textContent!.trim() === n)!;
        const ba = find(a);
        const bb = find(b);
        ba.click();
        bb.click();
    }, [first, second]);
}

test('to klasser valgt lige efter hinanden: kun den sidste har låsen', async ({ page }) => {
    await threeClasses(page);
    await clickTwo(page, 'Klasse Bb', 'Klasse Cc');
    await expect(page.locator('.class-trigger')).toContainText('Klasse Cc');
    const b = await lockOf(page, 'Klasse Cc');
    await expect.poll(() => classLocks(page)).toEqual([b]);
    // Og den varer ved: låsen til Klasse Bb kommer ikke bagefter.
    await page.waitForTimeout(300);
    expect(await classLocks(page)).toEqual([b]);
    expect(await page.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
    await expect(page.locator('.readonly-banner')).toHaveCount(0);
});

test('samme klasse valgt to gange: fanen kan stadig rette i den', async ({ page }) => {
    await threeClasses(page);
    await clickTwo(page, 'Klasse Cc', 'Klasse Cc');
    await expect(page.locator('.class-trigger')).toContainText('Klasse Cc');
    const c = await lockOf(page, 'Klasse Cc');
    await expect.poll(() => classLocks(page)).toEqual([c]);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
    await expect(page.locator('.readonly-banner')).toHaveCount(0);
    // Ingen anmodning i kø bag fanen selv.
    const pending = await page.evaluate(async () =>
        (await navigator.locks.query()).pending!.map(l => l.name).filter(n => n!.startsWith('grupdk-class-')));
    expect(pending).toEqual([]);
});

test('lockClass: en lukket klasse holder ikke låsen, når svaret kommer bagefter', async ({ page }) => {
    await gotoAppReady(page);
    const held = await page.evaluate(async () => {
        const m = await import('/src/js/modules/classLock.js');
        const decision = m.lockClass('proeve-lukket');
        m.releaseClassLock();
        await decision;
        await new Promise(r => setTimeout(r, 50));
        return (await navigator.locks.query()).held!.map(l => l.name);
    });
    expect(held).not.toContain('grupdk-class-proeve-lukket');
});
