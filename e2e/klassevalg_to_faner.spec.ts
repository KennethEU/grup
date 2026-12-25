import { test, expect, Page, BrowserContext } from '@playwright/test';
import { gotoAppReady } from './helpers';

// Klassevalg med to faner (600. gennemsyn, 23/12 2026). Navnene er opdigtede.

const NAMES = ['Klasse Aa', 'Klasse Bb', 'Klasse Cc'];

const fileOf = (p: Page, name: string) => p.evaluate((n) =>
    (window as any).appDebug.classStore.getClasses().find((x: any) => x.name === n).filename, name);

const heldLocks = (p: Page) => p.evaluate(async () =>
    (await navigator.locks.query()).held!.map(l => l.name!).filter(n => n.startsWith('grupdk-class-')).sort());

async function pick(page: Page, name: string) {
    await page.locator('.class-trigger').click();
    await page.locator('.class-list').first().getByRole('button', { name, exact: true }).click();
}

async function firstTab(context: BrowserContext) {
    const page = await context.newPage();
    await gotoAppReady(page);
    await page.evaluate((names) => {
        const cs = (window as any).appDebug.classStore;
        for (const n of names) cs.createClass(n, 'Navn\nAnne Lund\nBo Krog\n', true);
    }, NAMES);
    await page.reload();
    await expect(page.locator('.class-trigger')).toContainText('Klasse Aa');
    await expect.poll(() => heldLocks(page)).toHaveLength(1);
    return page;
}

async function secondTab(context: BrowserContext, name: string) {
    const page = await context.newPage();
    await gotoAppReady(page);
    await expect(page.locator('.class-trigger')).toContainText('Klasse');
    await pick(page, name);
    await expect(page.locator('.class-trigger')).toContainText(name);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
    return page;
}

/** Browserens svar på låsen til `lock` kommer først efter `ms`. */
const delayLock = (p: Page, lock: string, ms: number) => p.evaluate(([name, wait]) => {
    const real = navigator.locks.request.bind(navigator.locks) as any;
    (navigator.locks as any).request = async (n: string, ...rest: any[]) => {
        if (n === name && rest[0]?.ifAvailable) {
            (window as any).__asked = true;
            await new Promise(r => setTimeout(r, wait as number));
        }
        return real(n, ...rest);
    };
}, [lock, ms] as [string, number]);

test('F5 åbner fanens egen klasse, også når en anden fane har valgt en anden', async ({ context }) => {
    const a = await firstTab(context);
    const b = await secondTab(context, 'Klasse Bb');

    await a.reload();
    await expect(a.locator('.class-trigger')).toContainText('Klasse Aa');
    await expect(a.locator('.readonly-banner')).toHaveCount(0);

    await b.reload();
    await expect(b.locator('.class-trigger')).toContainText('Klasse Bb');

    // En ny fane åbner den klasse, der sidst blev valgt i browseren.
    const c = await context.newPage();
    await gotoAppReady(c);
    await expect(c.locator('.class-trigger')).toContainText('Klasse Bb');
});

test('slettes den gamle klasse i en anden fane midt i et klasseskift, har fanen stadig låsen til den nye', async ({ context }) => {
    const a = await firstTab(context);
    const b = await secondTab(context, 'Klasse Cc');
    const oldFile = await fileOf(a, 'Klasse Aa');
    const lock = 'grupdk-class-' + await fileOf(a, 'Klasse Bb');

    await delayLock(a, lock, 1200);
    await pick(a, 'Klasse Bb');
    await a.waitForFunction(() => (window as any).__asked);
    await b.evaluate((f) => { (window as any).appDebug.classStore.deleteClass(f); }, oldFile);

    await expect(a.locator('.class-trigger')).toContainText('Klasse Bb', { timeout: 10000 });
    await a.waitForTimeout(1500);
    expect(await a.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
    expect(await heldLocks(a)).toContain(lock);
});

test('en rettelse, den anden fane gemmer lige før den slipper klassen, er med på skærmen', async ({ context }) => {
    const a = await firstTab(context);
    const b = await secondTab(context, 'Klasse Bb');
    const file = await fileOf(a, 'Klasse Bb');

    await delayLock(a, 'grupdk-class-' + file, 1200);
    await pick(a, 'Klasse Bb');
    await a.waitForFunction(() => (window as any).__asked);
    // Fane B retter, gemmer og går til en anden klasse, mens A venter på svaret.
    await b.evaluate(async () => {
        (window as any).appDebug.state.currentClass.data[0].Navn = 'Anne Rettet';
    });
    await pick(b, 'Klasse Cc');
    await expect(b.locator('.class-trigger')).toContainText('Klasse Cc');

    await expect(a.locator('.class-trigger')).toContainText('Klasse Bb', { timeout: 10000 });
    await expect.poll(() => a.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
    expect(await a.evaluate(() => (window as any).appDebug.state.currentClass.data[0].Navn)).toBe('Anne Rettet');
});

for (const [label, view, tab] of [['Hjælp', 'help', 'students'], ['Historik', 'class', 'history'], ['Grupper', 'class', 'groups']]) {
    test(`Ny klasse fra ${label} åbner den nye klasses elevliste`, async ({ context }) => {
        const a = await firstTab(context);
        await a.evaluate(([v, t]) => {
            const s = (window as any).appDebug.state;
            s.navView = v; s.classViewTab = t;
        }, [view, tab]);
        await a.waitForTimeout(600);
        const recipe = a.locator('dialog.recipe-dialog[open]');
        if (await recipe.count()) await a.keyboard.press('Escape');
        await expect(recipe).toHaveCount(0);
        await a.locator('.class-trigger').click();
        await a.locator('.glass-dropdown .add-btn').click();
        await a.locator('.modal-overlay input[type="text"]').first().fill('Klasse Ny');
        await a.getByRole('button', { name: /^Opret$/ }).click();
        await expect(a.locator('.class-trigger')).toContainText('Klasse Ny');
        await expect.poll(() => a.evaluate(() => {
            const s = (window as any).appDebug.state;
            return `${s.navView}/${s.classViewTab}`;
        })).toBe('class/students');
    });
}
