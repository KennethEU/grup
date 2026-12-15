import { test, expect, Page } from '@playwright/test';
import { createClass, gotoAppReady } from './helpers';

// Kun én fane ad gangen retter i en klasse (classLock.js, fund 2.1 og 2.2 i
// den kritiske gennemgang 12/12 2026, Kenneths valg A). Før kunne fane B
// gemme hele klassen med sine gamle data oven i en rettelse fra fane A.

const banner = (p: Page) => p.locator('.readonly-banner');
const firstName = (p: Page) => p.evaluate(() => (window as any).appDebug.state.currentClass?.data?.[0]?.Navn);
const storedFirst = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content?.data?.[0]?.Navn);

async function openSecondTab(context: any, name: string) {
    const b = await context.newPage();
    await gotoAppReady(b);
    await expect(b.locator('.class-trigger')).toContainText(name, { timeout: 30000 });
    return b;
}

async function editFirstCell(p: Page, text: string) {
    const c = p.locator('tbody tr').first().locator('td.cell-data').first();
    await c.click();
    await p.keyboard.press('ControlOrMeta+a');
    await p.keyboard.type(text);
    await p.locator('.settings-panel').click();
    await expect(c).toHaveText(text);
}

test('fane B kan kun se klassen, og intet derfra skriver fane A\'s rettelse væk', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'En fane');
    const b = await openSecondTab(context, 'En fane');

    await expect(banner(b)).toBeVisible();
    await expect(banner(b)).toContainText('åben i en anden fane');
    await expect(banner(a)).toHaveCount(0);
    await expect(b.locator('main.main-content')).toHaveClass(/is-readonly/);
    // Et klik i en celle i B giver ingen redigering.
    const cellB = b.locator('tbody tr').first().locator('td.cell-data').first();
    await cellB.click();
    await b.keyboard.type('xyz');
    await expect(cellB).not.toContainText('xyz');

    await editFirstCell(a, 'Rettet i A');
    await expect.poll(() => storedFirst(a)).toBe('Rettet i A');

    // Selv et gem, fanen sætter i gang selv, skriver intet.
    await b.evaluate(async () => {
        const st = (window as any).appDebug.state;
        st.currentClass.data[0].Navn = 'Gammel i B';
        st.currentClass.settings = { ...(st.currentClass.settings || {}), groupTarget: 3 };
    });
    await b.evaluate(() => (window as any).appDebug.classStore.updateClass(
        (window as any).appDebug.state.currentClass.filename, (window as any).appDebug.state.currentClass));
    expect(await storedFirst(a)).toBe('Rettet i A');
});

test('"Arbejd her i stedet" flytter låsen, og fane B retter i det nyeste', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Flyt laas');
    const b = await openSecondTab(context, 'Flyt laas');
    await editFirstCell(a, 'Fra A');
    await expect.poll(() => storedFirst(a)).toBe('Fra A');

    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(banner(b)).toHaveCount(0);
    await expect(banner(a)).toBeVisible();
    await expect.poll(() => firstName(b)).toBe('Fra A');

    await editFirstCell(b, 'Fra B');
    await expect.poll(() => storedFirst(b)).toBe('Fra B');
    // A kan ikke skrive B's rettelse væk.
    await a.evaluate(() => (window as any).appDebug.classStore.updateClass(
        (window as any).appDebug.state.currentClass.filename, (window as any).appDebug.state.currentClass));
    expect(await storedFirst(b)).toBe('Fra B');
});

// 425. gennemsyn, 15/12 2026: "Arbejd her i stedet" gemte kun det, der
// ventede på en timer. En ændring, der kun stod i fane A's hukommelse, kom
// ikke med til fane B.
test('"Arbejd her i stedet" tager også en ændring med, der kun står i A\'s hukommelse', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Kun i hukommelsen');
    const b = await openSecondTab(context, 'Kun i hukommelsen');
    await a.evaluate(() => { (window as any).appDebug.state.currentClass.topics = ['Klima', 'Energi']; });

    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(banner(b)).toHaveCount(0);
    await expect.poll(() => b.evaluate(() => (window as any).appDebug.state.currentClass.topics))
        .toEqual(['Klima', 'Energi']);
});

test('lukkes fane A, får fane B klassen af sig selv med A\'s sidste rettelse', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Luk A');
    const b = await openSecondTab(context, 'Luk A');
    await expect(banner(b)).toBeVisible();
    await editFirstCell(a, 'Sidst i A');
    await a.close({ runBeforeUnload: true });

    await expect(banner(b)).toHaveCount(0, { timeout: 10000 });
    await expect.poll(() => firstName(b)).toBe('Sidst i A');
    await expect(b.locator('.toast, .notification').filter({ hasText: 'Du kan rette i klassen her nu' })).toBeVisible();
});

test('i fane B kan listen stadig rulles', async ({ context }) => {
    const rows = Array.from({ length: 60 }, (_, i) => `Elev ${i + 1}\tK`).join('\n');
    const a = await context.newPage();
    await createClass(a, 'Rul', 'Navn\tKøn\n' + rows);
    const b = await openSecondTab(context, 'Rul');
    await expect(banner(b)).toBeVisible();
    await b.locator('tbody tr').nth(5).hover({ force: true });
    const before = await b.evaluate(() => {
        const el = [...document.querySelectorAll('main *')].find(e => e.scrollHeight > e.clientHeight + 20 && getComputedStyle(e).overflowY !== 'visible') as HTMLElement;
        return el ? el.scrollTop : -1;
    });
    await b.mouse.wheel(0, 600);
    await b.waitForTimeout(400);
    const after = await b.evaluate(() => {
        const el = [...document.querySelectorAll('main *')].find(e => e.scrollHeight > e.clientHeight + 20 && getComputedStyle(e).overflowY !== 'visible') as HTMLElement;
        return el ? el.scrollTop : -1;
    });
    expect(before).toBeGreaterThanOrEqual(0);
    expect(after).toBeGreaterThan(before);
});

test('kapløb: en rettelse i A lige før "Arbejd her i stedet" i B når med over', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Kaploeb');
    const b = await openSecondTab(context, 'Kaploeb');
    await expect(banner(b)).toBeVisible();

    // A skriver i en celle og forlader den ikke: rettelsen venter stadig.
    const c = a.locator('tbody tr').first().locator('td.cell-data').first();
    await c.click();
    await a.keyboard.press('ControlOrMeta+a');
    await a.keyboard.type('Lige nu i A');
    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();

    await expect(banner(b)).toHaveCount(0);
    expect(await firstName(b)).toBe('Lige nu i A');
    expect(await storedFirst(b)).toBe('Lige nu i A');
});

test('kapløb: får A låsen tilbage, når B lukkes, skriver A ikke B\'s rettelse væk', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Tilbage');
    const b = await openSecondTab(context, 'Tilbage');
    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(banner(a)).toBeVisible();
    await expect(banner(b)).toHaveCount(0);

    await editFirstCell(b, 'Fra B');
    await b.close({ runBeforeUnload: true });

    await expect(banner(a)).toHaveCount(0, { timeout: 10000 });
    expect(await firstName(a)).toBe('Fra B');
    expect(await storedFirst(a)).toBe('Fra B');
    // Og efter A's første gem står B's rettelse stadig.
    await a.evaluate(() => (window as any).appDebug.classStore.updateClass(
        (window as any).appDebug.state.currentClass.filename, (window as any).appDebug.state.currentClass.content ?? (window as any).appDebug.state.currentClass));
    expect(await storedFirst(a)).toBe('Fra B');
});

test('fortryd med tastaturet gør intet i den skrivebeskyttede fane', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Fortryd laas');
    await editFirstCell(a, 'Efter');
    await expect.poll(() => storedFirst(a)).toBe('Efter');
    const b = await openSecondTab(context, 'Fortryd laas');
    await expect(banner(b)).toBeVisible();
    await b.locator('body').click({ position: { x: 5, y: 5 } });
    await b.keyboard.press('ControlOrMeta+z');
    await b.waitForTimeout(300);
    expect(await storedFirst(a)).toBe('Efter');
});

test('Import i den skrivebeskyttede fane: "Erstat elevlisten" kan ikke vælges', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Import laas');
    const b = await openSecondTab(context, 'Import laas');
    await b.evaluate(() => { (window as any).appDebug.state.navView = 'import'; });
    await b.getByRole('button', { name: /Indsæt/ }).first().click().catch(() => {});
    const replace = b.getByRole('radio', { name: /Erstat elevlisten/ });
    if (await replace.count()) {
        await expect(replace).toBeDisabled();
        await expect(b.locator('.paste-target__note')).toContainText('åben i en anden fane');
    } else {
        test.info().annotations.push({ type: 'note', description: 'indsæt-fladen blev ikke fundet' });
        expect(await replace.count()).toBeGreaterThan(0);
    }
});

// Gennemsyn 369 (12/12 2026): "Overskriv mine" i en backup skrev oven i en
// klasse, en anden fane havde åben. Med en anden klasse åben i fanen, der
// gendanner, gik det igennem, og fane A skrev bagefter sin gamle udgave oven
// i backuppen. Med samme klasse åben (skrivebeskyttet) var beskeden
// "Frigør plads", selv om pladsen ikke var grunden.
async function downloadBackup(a: Page) {
    await a.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await a.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await a.getByRole('button', { name: /Download backup/i }).click();
    await expect.poll(() => a.evaluate(() => (window as any).__blobs.length)).toBeGreaterThan(0);
    const text = await a.evaluate(async () => await (window as any).__blobs.at(-1).text());
    await a.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    return text;
}
async function restoreOverwrite(b: Page, backup: string) {
    await b.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await b.getByRole('button', { name: 'Importér', exact: true }).click();
    await b.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await b.setInputFiles('input[type=file]', { name: 'grupdk_backup.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf-8') });
    await b.getByRole('button', { name: /Importér Filer/i }).click();
    await b.getByRole('button', { name: /Overskriv mine/i }).click();
}
const captureBlobs = (context: any) => context.addInitScript(() => {
    (window as any).__blobs = [];
    const o = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return o(b); };
});

for (const otherClassInB of [false, true]) {
    test(`backup med "Overskriv mine" i fane B skriver ikke i den klasse, A har åben${otherClassInB ? ' (B har en anden klasse åben)' : ''}`, async ({ context }) => {
        await captureBlobs(context);
        const a = await context.newPage();
        await createClass(a, 'Gendan laas');
        const backup = await downloadBackup(a);
        await editFirstCell(a, 'Rettet i A');
        await expect.poll(() => storedFirst(a)).toBe('Rettet i A');

        const b = await openSecondTab(context, 'Gendan laas');
        await expect(banner(b)).toBeVisible();
        if (otherClassInB) {
            await b.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
            await b.getByRole('button', { name: 'Importér', exact: true }).click();
            await b.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
            await b.getByPlaceholder('F.eks. 1.g Dansk').fill('Anden klasse');
            await b.locator('textarea:visible').first().fill('Navn\nOle\nPia\nRasmus');
            await b.getByRole('button', { name: /Opret klasse/i }).click();
            await expect(b.locator('.class-trigger')).toContainText('Anden klasse');
            await expect(banner(b)).toHaveCount(0);
        }
        await restoreOverwrite(b, backup);

        const note = b.getByText(/kunne IKKE gendannes, fordi den er åben i en anden fane: Gendan laas/);
        await expect(note).toBeVisible();
        await expect(b.getByText(/Frigør plads/)).toHaveCount(0);
        expect(await storedFirst(a)).toBe('Rettet i A');
        // A retter videre uden advarsel om en gendannelse, og intet går tabt.
        await editFirstCell(a, 'A igen');
        await expect.poll(() => storedFirst(a)).toBe('A igen');
        await expect(a.getByText(/gendannet fra en backup i en anden fane/)).toHaveCount(0);
    });
}

// Et vindue, komponenten selv åbner ("Omdøb kolonne", "Slet elev"), ligger i
// <body>, uden for det spærrede område. Det blev stående, når låsen gik til
// den anden fane, og OK omdøbte kolonnen på skærmen uden at gemme den og
// uden en besked (398. gennemsyn). Nu lukkes det (useCloseOnReadOnly.js).
test('et åbent "Omdøb kolonne" lukkes, når den anden fane tager låsen', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Vindue laas');
    const b = await openSecondTab(context, 'Vindue laas');
    await expect(banner(b)).toBeVisible();

    await a.locator('th').filter({ hasText: 'Navn' }).first().dblclick();
    const input = a.locator('.modal-content input[type="text"]');
    await expect(input).toBeVisible();
    await input.fill('Elevnavn');

    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(banner(a)).toBeVisible();
    await expect(a.locator('.modal-content')).toHaveCount(0);
    expect(await a.evaluate(() => (window as any).appDebug.state.currentClass.columns)).toContain('Navn');
});

test('et åbent "Slet elev" lukkes, når den anden fane tager låsen', async ({ context }) => {
    const a = await context.newPage();
    await createClass(a, 'Slet laas');
    const b = await openSecondTab(context, 'Slet laas');
    await expect(banner(b)).toBeVisible();
    const before = await a.evaluate(() => (window as any).appDebug.state.currentClass.data.length);

    await a.locator('tbody tr').first().locator('.delete-row-btn').click();
    await expect(a.locator('.modal-content')).toBeVisible();

    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(banner(a)).toBeVisible();
    await expect(a.locator('.modal-content')).toHaveCount(0);
    expect(await a.evaluate(() => (window as any).appDebug.state.currentClass.data.length)).toBe(before);
});
