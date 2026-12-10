import { test, expect, Page, Download } from '@playwright/test';
import { createClass, gotoAppReady, closeRecipe } from './helpers';

/** Den hentede fil som tekst. */
async function streamText(download: Download) {
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString();
}

/** Opret endnu en (tom) klasse fra klassemenuen i topbjælken. */
async function createSecondClass(page: Page, name: string) {
    await closeRecipe(page);
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    const input = page.locator('.modal-overlay input[type="text"]').first();
    await expect(input).toBeVisible({ timeout: 5000 });
    await input.fill(name);
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText(name, { timeout: 30000 });
}

/** Slet en klasse via klassemenuen i topbjælken, den vej læreren bruger. */
async function deleteViaClassMenu(page: Page, name: string) {
    // Menuen bliver åben efter en sletning (10/12 2026); et klik på pillen
    // ville så lukke den.
    const trigger = page.locator('.class-trigger');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    await expect(page.locator('.class-context .glass-dropdown')).toBeVisible();
    // Rækken med en slette-knap: eksportlisten har også .class-list .class-item.
    const row = page.locator('.class-list .class-item').filter({ hasText: name })
        .filter({ has: page.locator('.delete-btn') }).first();
    await row.locator('.delete-btn').click();
    // Scopet til dialogen: rækkens egen slette-knap hedder også "Slet klasse".
    await page.getByRole('dialog').getByRole('button', { name: 'Slet', exact: true }).click();
}

test('Ufuldstændig backup downloades med synlig advarsel og læsbare elever', async ({ page }) => {
    await createClass(page, 'Backup Integrity');
    await page.evaluate(() => {
        const filename = (window as any).appDebug.state.currentClass.filename;
        // Ødelæg kun emnekortet efter opstartens oprydning.
        localStorage.setItem(`grupdk_topics_${filename}`, '{');
    });
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    // Alle klasser er valgt fra start (249).
    await expect(page.getByRole('button', { name: 'Fravælg alle' })).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download backup/i }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream!) chunks.push(chunk);
    const backup = JSON.parse(Buffer.concat(chunks).toString());
    expect(backup[0].data).toHaveLength(12);
    expect(backup[0].groupTopics).toEqual({});
    await expect(page.getByText(/Filen er ufuldstændig:.*emner kunne ikke læses/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Download backup/i })).toBeEnabled();
    await page.locator('.toast.error').screenshot({ animations: 'disabled', path: `/tmp/grupper-backup-warning-${test.info().project.name}.png` });
});

test('Manglende session giver delvis gendannelse i brugerfladen', async ({ page }) => {
    await createClass(page, 'Restore Integrity');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    const backup = [{ filename: 'missing_session.csv', data: [{ Navn: 'Anna', _rowId: 'r1' }],
        id_column: 'Navn', history: [{ id: 'missing', name: 'Modul 1' }], sessions: {} }];
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'missing.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await expect(page.getByText(/for missing_session.csv kom den gemte session ikke med/)).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('grupdk_history_missing_session.csv'))).toBeNull();
});

// Målt 3/11 i Chromium: en gendannelse i en browser med næsten fuldt lager
// fik 3 af 12 sessioner ind, og det var de tre ÆLDSTE. Nu skrives de nyeste
// først, og kvitteringen siger tallet i stedet for "historik kunne ikke
// gendannes". Kun Chromium: kvoten er forskellig fra browser til browser,
// og det er Chromium, fundet blev målt i.
test('Gendannelse i et næsten fuldt lager beholder de nyeste sessioner', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Kvoten måles kun i Chromium');
    test.setTimeout(60_000);
    await createClass(page, 'Kvote');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();

    const PAYLOAD = 20_000;
    // Fyld lageret helt op med filler_-nøgler (store, så små), og frigør
    // derefter plads til cirka tre sessioner plus klassen og listen.
    await page.evaluate((size) => {
        const fill = (prefix: string, chunk: number) => {
            const value = 'x'.repeat(chunk);
            for (let i = 0; ; i++) {
                try { localStorage.setItem(`filler_${prefix}_${i}`, value); } catch { return; }
            }
        };
        fill('big', size);
        fill('small', 100);
        for (let i = 0; i < 3; i++) localStorage.removeItem(`filler_big_${i}`);
        for (let i = 0; i < 60; i++) localStorage.removeItem(`filler_small_${i}`);
    }, PAYLOAD);

    const DAY = 24 * 3600 * 1000;
    const history = [];
    const sessions: Record<string, unknown> = {};
    for (let i = 1; i <= 12; i++) {
        const id = `s${i}`;
        history.push({ id, name: `Modul ${i}`, date: new Date(Date.now() - (13 - i) * DAY).toISOString() });
        sessions[id] = { id, name: `Modul ${i}`, groups: [], pad: 'x'.repeat(PAYLOAD - 200) };
    }
    const backup = [{ filename: 'kvote_backup.csv', data: [{ Navn: 'Anna', _rowId: 'r1' }],
        id_column: 'Navn', history, sessions }];

    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'kvote.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();

    const receipt = page.getByText(/for kvote_backup\.csv kom kun \d+ af de 12 gemte sessioner med/);
    await expect(receipt).toBeVisible();
    const kept = Number((await receipt.textContent())!.match(/kom kun (\d+) af/)![1]);

    const list = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_history_kvote_backup.csv') || '[]'));
    // Det er de NYESTE, der kom ind — og kvitteringen tæller rigtigt.
    expect(list.length).toBe(kept);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(12);
    expect(list.map((e: any) => e.name))
        .toEqual(Array.from({ length: kept }, (_, i) => `Modul ${12 - kept + 1 + i}`));
    // Hver indgang i listen kan åbnes.
    const payloadsPresent = await page.evaluate((ids: string[]) =>
        ids.every(id => localStorage.getItem(`grupdk_session_${id}`) !== null), list.map((e: any) => e.id));
    expect(payloadsPresent).toBe(true);

    await page.evaluate(() => {
        Object.keys(localStorage).filter(k => k.startsWith('filler_')).forEach(k => localStorage.removeItem(k));
    });
});

for (const alreadyExists of [true, false]) {
    test(`Importér som kopi bevarer hver klasse ved navnekollisioner (eksisterende: ${alreadyExists})`, async ({ page }) => {
        await createClass(page, 'Collision Integrity');
        const backup = await page.evaluate((alreadyExists) => {
            const filename = alreadyExists ? (window as any).appDebug.state.currentClass.filename : 'new_class.csv';
            Date.now = () => 1234;
            return ['Bo', 'Cecilie'].map(name => ({ filename, data: [{ Navn: name, _rowId: 'r1' }], id_column: 'Navn' }));
        }, alreadyExists);
        await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
        await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
        await page.setInputFiles('input[type=file]', {
            name: 'collisions.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
        });
        await page.getByRole('button', { name: /Importér Filer/i }).click();
        await page.locator('dialog[open]').screenshot({ animations: 'disabled',
            path: `/tmp/grupper-backup-dialog-${alreadyExists}-${test.info().project.name}.png` });
        await page.getByRole('button', { name: /Importér som kopi/i }).click();
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length)).toBe(3);
        const classes = await page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]'));
        expect(classes.map((entry: any) => entry.content.data[0].Navn).sort()).toEqual(['Anna', 'Bo', 'Cecilie']);
    });

}

// Slettes en valgt klasse i en anden fane, før læreren trykker Download
// backup, laves der ingen fil. Beskeden er på dansk og nævner klassen ved
// navn. Før stod der "Failed to fetch <filnavn>: …".
//
// Og listen følger med (228. gennemsyn, 6/12 2026): klassen tages ud af listen
// og valget, og næste tryk giver en backup af resten. Før blev klassen stående
// med sit flueben, så hvert nyt forsøg gav samme fejl, også efter "Vælg alle".
// Sletningen sker uden om fanen (ingen storage-hændelse i fanen selv).
test('Backup af en klasse, der er slettet i en anden fane, siger det på dansk med navnet', async ({ page }) => {
    await createClass(page, 'Backup Væk');
    await createSecondClass(page, 'Backup Bliver');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    // Alle klasser er valgt fra start (249).
    await expect(page.getByRole('button', { name: 'Fravælg alle' })).toBeVisible();
    await expect(page.locator('.list-header h3')).toHaveText('Vælg klasser (2)');
    await page.evaluate(() => {
        const store = (window as any).appDebug.classStore;
        const gone = store.getClasses().find((c: any) => c.name === 'Backup Væk');
        store.deleteClass(gone.filename);
    });
    let downloaded = false;
    page.on('download', () => { downloaded = true; });
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect(page.locator('.toast.error')).toContainText(
        'Backuppen blev ikke lavet. Klassen "Backup Væk" kunne ikke læses. Klassen findes ikke længere.');
    await expect(page.locator('.toast.error')).toContainText('Den er taget ud af listen. Prøv igen');
    await expect(page.locator('.toast.error')).not.toContainText(/Failed|\.csv/);
    expect(downloaded).toBe(false);

    await expect(page.locator('.export-container .class-item')).toHaveCount(1);
    await expect(page.locator('.export-container .class-item')).toContainText('Backup Bliver');
    await expect(page.locator('.list-header h3')).toHaveText('Vælg klasser (1)');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download backup/i }).click();
    const backup = JSON.parse(await streamText(await downloadPromise));
    expect(backup.map((c: any) => c.name)).toEqual(['Backup Bliver']);
});

// Samme fane, den vej læreren går: klassemenuen i topbjælken står også over
// Import & backup. Sletter læreren en anden klasse end den åbne dér, kommer der
// ingen storage-hændelse, så det er fejlvejen, der rydder listen.
test('Backup efter sletning fra klassemenuen på samme side giver resten ved næste tryk', async ({ page }) => {
    await createClass(page, 'Menu Væk');
    await createSecondClass(page, 'Menu Bliver');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    // Alle klasser er valgt fra start (249).
    await expect(page.getByRole('button', { name: 'Fravælg alle' })).toBeVisible();
    await deleteViaClassMenu(page, 'Menu Væk');
    await expect(page.locator('.class-trigger')).toContainText('Menu Bliver');
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect(page.locator('.toast.error')).toContainText('Klassen "Menu Væk" kunne ikke læses');
    await expect(page.locator('.toast.error')).toContainText('Den er taget ud af listen.');
    await expect(page.locator('.export-container .class-item')).toHaveCount(1);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download backup/i }).click();
    const backup = JSON.parse(await streamText(await downloadPromise));
    expect(backup.map((c: any) => c.name)).toEqual(['Menu Bliver']);
});

// To faner: sletningen i den anden fane ses med det samme i listen og i
// tælleren, uden at læreren trykker på noget, og backuppen lykkes i første
// forsøg. Begge sider i samme kontekst, ellers deler de ikke lager.
test('Eksportlisten følger med, når en klasse slettes i en anden fane', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, 'Fane Væk');
    await createSecondClass(tabA, 'Fane Bliver');
    await tabA.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await tabA.getByRole('button', { name: 'Eksportér', exact: true }).click();
    // Alle klasser er valgt fra start (249).
    await expect(tabA.getByRole('button', { name: 'Fravælg alle' })).toBeVisible();
    await expect(tabA.locator('.list-header h3')).toHaveText('Vælg klasser (2)');

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await deleteViaClassMenu(tabB, 'Fane Væk');

    await expect(tabA.locator('.export-container .class-item')).toHaveCount(1, { timeout: 10000 });
    await expect(tabA.locator('.list-header h3')).toHaveText('Vælg klasser (1)');
    const downloadPromise = tabA.waitForEvent('download');
    await tabA.getByRole('button', { name: /Download backup/i }).click();
    const backup = JSON.parse(await streamText(await downloadPromise));
    expect(backup.map((c: any) => c.name)).toEqual(['Fane Bliver']);
    await expect(tabA.locator('.toast.error')).toHaveCount(0);
});

// (249) Kenneth 6/12 2026: Eksportér startede med 0 klasser valgt, så et tryk
// på Download backup gav "Vælg mindst én klasse." Nu er alle valgt fra start,
// så en backup af det hele er ét klik. En klasse, læreren fravælger, bliver
// fravalgt, også når listen hentes igen, fordi en anden fane opretter en ny
// klasse. Den nye klasse er valgt.
test('Eksportér: alle klasser er valgt fra start, og et fravalg bliver stående', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, 'Start Et');
    await createSecondClass(tabA, 'Start To');
    await tabA.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await tabA.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await expect(tabA.locator('.list-header h3')).toHaveText('Vælg klasser (2)');
    await expect(tabA.getByRole('checkbox', { name: 'Start Et', exact: true })).toBeChecked();
    await expect(tabA.getByRole('checkbox', { name: 'Start To', exact: true })).toBeChecked();

    // Ét klik: hele backuppen.
    let downloadPromise = tabA.waitForEvent('download');
    await tabA.getByRole('button', { name: /Download backup/i }).click();
    let backup = JSON.parse(await streamText(await downloadPromise));
    expect(backup.map((c: any) => c.name).sort()).toEqual(['Start Et', 'Start To']);

    // Fravælg den ene. En ny klasse i en anden fane får listen til at hente
    // sig selv igen: fravalget bliver, og den nye klasse er valgt.
    await tabA.getByRole('checkbox', { name: 'Start Et', exact: true }).uncheck();
    await expect(tabA.locator('.list-header h3')).toHaveText('Vælg klasser (1)');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await createSecondClass(tabB, 'Start Tre');
    await expect(tabA.locator('.export-container .class-item')).toHaveCount(3, { timeout: 10000 });
    await expect(tabA.locator('.list-header h3')).toHaveText('Vælg klasser (2)');
    await expect(tabA.getByRole('checkbox', { name: 'Start Et', exact: true })).not.toBeChecked();
    await expect(tabA.getByRole('checkbox', { name: 'Start Tre', exact: true })).toBeChecked();

    downloadPromise = tabA.waitForEvent('download');
    await tabA.getByRole('button', { name: /Download backup/i }).click();
    backup = JSON.parse(await streamText(await downloadPromise));
    expect(backup.map((c: any) => c.name).sort()).toEqual(['Start To', 'Start Tre']);
    await expect(tabA.locator('.toast.error')).toHaveCount(0);
});
