import { test, expect, Page } from '@playwright/test';
import * as XLSX from '../src/vendor/xlsx.mjs';

// Importen kræver hverken server-API eller database. Alle elevdata her er
// syntetiske.
async function openImport(page: Page, existing = false) {
    await page.goto('/');
    await expect(page.locator('#vue-modals')).toBeAttached();
    await page.waitForFunction(() => Boolean((window as any).appDebug?.classStore));
    if (existing) {
        await page.evaluate(() => (window as any).appDebug.classStore.createClass('Existing', 'Name\nOriginal'));
    }
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
}

function backup(name: string, filename: string, student: string) {
    return { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([
        { filename, name: filename, columns: ['Name'], data: [{ Name: student }], rules: [], id_column: 'Name' },
    ])) };
}

const csv = { name: 'third.csv', mimeType: 'text/csv', buffer: Buffer.from('Name\nCSV Student') };
async function storedStudents(page: Page) {
    return page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')
        .flatMap((entry: any) => entry.content.data.map((row: any) => row.Name)).sort());
}

for (const mode of ['copy', 'skip', 'overwrite', 'escape']) {
    test(`backup-sammenstød (${mode}) fortsætter med både næste backup og CSV`, async ({ page }) => {
        await openImport(page, true);
        await page.locator('input[type=file]').setInputFiles([
            backup('first.json', 'existing.csv', 'Replacement'),
            backup('second.json', 'second.csv', 'Second'), csv,
        ]);
        await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
        const dialog = page.locator('dialog[open]');
        await expect(dialog).toContainText('Disse klasser findes allerede');
        if (mode === 'escape') await page.keyboard.press('Escape');
        else await dialog.getByRole('button', { name: mode === 'copy' ? 'Importér som kopi' : mode === 'skip' ? 'Spring over (behold mine)' : 'Overskriv mine' }).click();
        const expected = mode === 'copy' ? ['CSV Student', 'Original', 'Replacement', 'Second']
            : mode === 'overwrite' ? ['CSV Student', 'Replacement', 'Second'] : ['CSV Student', 'Original', 'Second'];
        await expect.poll(() => storedStudents(page)).toEqual(expected);
        await expect(page.locator('.import-container')).toBeHidden();
    });
}

// "Overskriv mine" lægger backuppens Historik ind i stedet for klassens. To
// sessioner gemt efter backuppen forsvinder; vinduet siger det før klikket,
// og kvitteringen siger det bagefter (292. gennemsyn).
test('sessioner, der ikke er i backuppen, siges i vinduet og i kvitteringen', async ({ page }) => {
    await openImport(page, true);
    await page.evaluate(() => {
        const metas = [
            { id: 'e2e-s1', date: '2026-12-03T10:00:00.000Z', name: 'Uge 2', type: 'STANDARD_ONLY' },
            { id: 'e2e-s2', date: '2026-12-05T10:00:00.000Z', name: 'Uge 3', type: 'STANDARD_ONLY' },
        ];
        localStorage.setItem('grupdk_history_existing.csv', JSON.stringify(metas));
        metas.forEach(m => localStorage.setItem(`grupdk_session_${m.id}`, JSON.stringify({ ...m, groups: [] })));
    });
    await page.locator('input[type=file]').setInputFiles({
        name: 'gammel.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{
            filename: 'existing.csv', name: 'Existing', columns: ['Name'], data: [{ Name: 'Replacement' }],
            rules: [], id_column: 'Name', groups: null, groupTopics: {}, history: [], sessions: {},
        }])),
    });
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.locator('.collision-list li')).toContainText(
        '2 gemte sessioner i Historik er ikke i backup-filen og forsvinder ved Overskriv mine.');
    // "Original" står i klassen, men ikke i backuppen (410. gennemsyn).
    await expect(dialog.locator('.collision-risk--students')).toHaveText(
        '1 elev i klassen er ikke i backup-filen og forsvinder ved Overskriv mine.');
    // Med et tab er det sikre valg fremhævet, ikke "Overskriv mine" (418. gennemsyn).
    await expect(dialog.getByRole('button', { name: 'Importér som kopi' })).toHaveClass(/\bprimary\b/);
    await expect(dialog.getByRole('button', { name: 'Overskriv mine' })).not.toHaveClass(/\bprimary\b/);
    await dialog.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect(page.getByText('2 gemte sessioner i Existing var ikke i backup-filen', { exact: false })).toBeVisible();
    // Kvitteringen siger også, hvem der blev fjernet (414. gennemsyn).
    await expect(page.getByText('1 elev i Existing var ikke i backup-filen og er fjernet sammen med den gamle'
        + ' udgave af klassen: Original.', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('grupdk_history_existing.csv'))).toBeNull();
});

// Backuppen er taget, før læreren trykkede "Dan grupper". Eleverne er de samme, så
// vinduet sagde intet og fremhævede "Overskriv mine" (604. gennemsyn).
test('grupper, der ikke er i backuppen, siges i vinduet og i kvitteringen', async ({ page }) => {
    await openImport(page, true);
    await page.evaluate(() => {
        const row = (window as any).appDebug.classStore.getClass('existing.csv').content.data[0];
        localStorage.setItem('grupdk_groups_existing.csv', JSON.stringify({
            standard: [{ name: 'Group 1', members: [row._rowId] }], matrix: null,
        }));
    });
    await page.locator('input[type=file]').setInputFiles({
        name: 'foer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{
            filename: 'existing.csv', name: 'Existing', columns: ['Name'], data: [{ Name: 'Original' }],
            rules: [], id_column: 'Name', groups: null, groupTopics: {}, history: [], sessions: {},
        }])),
    });
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.locator('.collision-risk')).toHaveText(
        'Grupperne i klassen er ikke i backup-filen og forsvinder ved Overskriv mine.');
    await expect(dialog.getByRole('button', { name: 'Importér som kopi' })).toHaveClass(/\bprimary\b/);
    await dialog.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect(page.getByText('Grupperne i Existing var ikke i backup-filen og er fjernet sammen med den gamle'
        + ' udgave af klassen.', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('grupdk_groups_existing.csv'))).toBeNull();
});

// Aftaler, læreren har lavet efter backuppen, forsvandt uden et ord (606. gennemsyn).
// Klassen, aftalen og backuppen laves i appen selv, så elevernes id'er er de rigtige.
test('aftaler, der ikke er i backuppen, siges i vinduet og i kvitteringen', async ({ page }) => {
    await openImport(page, true);
    const entry = await page.evaluate(() => {
        const store = (window as any).appDebug.classStore;
        store.createClass('Aftaler', 'Name\nAnna\nBo\nCille');
        const { content } = store.getClass('aftaler.csv');
        const before = JSON.parse(JSON.stringify(content));
        const [anna, bo, cille] = content.data.map((r: any) => r._rowId);
        store.updateClass('aftaler.csv', { ...content,
            separations: [{ ids: [anna, bo] }], preferGroups: [{ ids: [cille, anna, bo] }] });
        return { ...before, filename: 'aftaler.csv', name: 'Aftaler', groups: null, groupTopics: {}, history: [], sessions: {} };
    });
    await page.locator('input[type=file]').setInputFiles({
        name: 'foer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([entry])),
    });
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.locator('.collision-risk')).toHaveText(
        '2 aftaler i klassen er ikke i backup-filen og forsvinder ved Overskriv mine.');
    await expect(dialog.getByRole('button', { name: 'Importér som kopi' })).toHaveClass(/\bprimary\b/);
    await dialog.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect(page.getByText('2 aftaler i Aftaler var ikke i backup-filen og er fjernet sammen med den gamle'
        + ' udgave af klassen.', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => (window as any).appDebug.classStore.getClass('aftaler.csv').content.separations)).toEqual([]);
});

// Filnavnet følger ikke med et omdøb. Er klassen omdøbt siden backuppen, og hedder
// en NY klasse det gamle navn, nævnte vinduet det gamle navn, og læreren kunne
// tro, at det var den nye, der blev skrevet over (595. gennemsyn).
test('en klasse omdøbt siden backuppen nævnes ved det navn, den har her', async ({ page }) => {
    await openImport(page, true);
    await page.evaluate(() => {
        const store = (window as any).appDebug.classStore;
        store.renameClass('existing.csv', 'Existing sidste år');
        store.createClass('Existing', 'Name\nNy Elev');
    });
    await page.locator('input[type=file]').setInputFiles({
        name: 'gammel.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{
            filename: 'existing.csv', name: 'Existing', columns: ['Name'], data: [{ Name: 'Replacement' }],
            rules: [], id_column: 'Name', groups: null, groupTopics: {}, history: [], sessions: {},
        }])),
    });
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    const item = page.locator('dialog[open] .collision-list li');
    await expect(item).toHaveCount(1);
    await expect(item).toHaveText(/^\s*Existing sidste år\s+Omdøbt siden backuppen, hvor den hedder "Existing"\./);
    await page.locator('dialog[open]').getByRole('button', { name: 'Overskriv mine' }).click();
    // Den nye klasse er urørt, og kvitteringen bruger det navn, den gendannede fik.
    await expect(page.getByText('1 elev i Existing (2) var ikke i backup-filen', { exact: false })).toBeVisible();
    await expect.poll(() => storedStudents(page)).toEqual(['Ny Elev', 'Replacement']);
});

// Uden tab (backuppen har klassens elever og ingen sessioner mangler) er
// "Overskriv mine" stadig hovedknappen (418. gennemsyn).
test('uden tab er "Overskriv mine" fremhævet i sammenstødsvinduet', async ({ page }) => {
    await openImport(page, true);
    await page.locator('input[type=file]').setInputFiles(backup('same.json', 'existing.csv', 'Original'));
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toContainText('Disse klasser findes allerede');
    await expect(dialog.locator('.collision-risk')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Overskriv mine' })).toHaveClass(/\bprimary\b/);
    await expect(dialog.getByRole('button', { name: 'Importér som kopi' })).not.toHaveClass(/\bprimary\b/);
});

test('en backup uden sammenstød lukker ikke importen før næste fil er valgt', async ({ page }) => {
    await openImport(page);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Instructions'], ['Choose another sheet']]), 'Cover');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name'], ['Sheet Student']]), 'Students');
    await page.locator('input[type=file]').setInputFiles([
        backup('first.json', 'first.csv', 'First'),
        { name: 'workbook.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) },
    ]);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Students' }).check();
    await page.getByRole('button', { name: 'Importér dette ark' }).click();
    await expect.poll(() => storedStudents(page)).toEqual(['First', 'Sheet Student']);
});

function sparseWorkbook(multiple = false) {
    const wb = XLSX.utils.book_new();
    const sheet = { B600: { t: 's', v: 'Name' }, B900: { t: 's', v: 'Anna' },
        Z600: { t: 's', v: 'Score' }, Z900: { t: 'n', v: 0 }, '!ref': 'A1:Z1500' };
    XLSX.utils.book_append_sheet(wb, sheet, 'Students');
    if (multiple) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Cover']]), 'Cover');
    return { name: 'sparse.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) };
}

test('regnearkets tomme forreste rækker og kolonner koster ingen elever', async ({ page }) => {
    await openImport(page);
    await page.locator('input[type=file]').setInputFiles(sparseWorkbook());
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await expect(page.locator('tbody')).toContainText('Anna');
    await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('Escape i arkvælgeren afslutter ventetiden og tillader et nyt forsøg', async ({ page }) => {
    await openImport(page);
    await page.locator('input[type=file]').setInputFiles(sparseWorkbook(true));
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await expect(page.locator('dialog[open]')).toContainText('Hvilket ark');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Importér filer', exact: true })).toBeEnabled();
    expect(await storedStudents(page)).toEqual([]);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Students' }).check();
    await page.getByRole('button', { name: 'Importér dette ark' }).click();
    await expect(page.locator('tbody')).toContainText('Anna');
});

test('delvis importfejl er synlig efter at den oprettede klasse åbnes', async ({ page }) => {
    await openImport(page);
    await page.locator('input[type=file]').setInputFiles([
        csv, { name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.from('') },
    ]);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await expect.poll(() => storedStudents(page)).toEqual(['CSV Student']);
    // Vent på den nye klasse: under visningsskiftet findes samme fejltekst
    // både i importformularen og i den toast, som skal overleve skiftet.
    await expect(page.locator('tbody')).toContainText('CSV Student');
    await expect(page.locator('.toast.error').filter({ hasText: '1 oprettet, men 1 fejlede' })).toBeVisible();
});

test('to backup-dialoger i samme import får hver deres valg', async ({ page }) => {
    await openImport(page, true);
    await page.locator('input[type=file]').setInputFiles([
        backup('first.json', 'existing.csv', 'First'),
        backup('second.json', 'existing.csv', 'Second'), csv,
    ]);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await page.getByRole('button', { name: 'Spring over (behold mine)' }).click();
    await page.getByRole('button', { name: 'Importér som kopi' }).click();
    await expect.poll(() => storedStudents(page)).toEqual(['CSV Student', 'Original', 'Second']);
});

test('at forlade importen under fillæsning opretter ingen klasse bagefter', async ({ page }) => {
    await openImport(page);
    await page.evaluate(() => {
        const read = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = async function () {
            await new Promise<void>(resolve => { (window as any).releaseFileRead = resolve; });
            return read.call(this);
        };
    });
    await page.locator('input[type=file]').setInputFiles(csv);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await page.waitForFunction(() => Boolean((window as any).releaseFileRead));
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.evaluate(() => (window as any).releaseFileRead());
    // En tur gennem UI'et sikrer, at fillæsningens fortsættelse har haft tid til at køre.
    await page.getByRole('button', { name: 'Importér', exact: true }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await expect(page.getByRole('button', { name: 'Importér filer', exact: true })).toBeDisabled();
    expect(await storedStudents(page)).toEqual([]);
});

// "Skift filer" fra en fil til en anden: navnefeltet følger med, så klassen
// ikke får den første fils navn. Et navn, læreren selv har skrevet, bliver
// stående (437. gennemsyn).
test('navnefeltet følger filen ved "Skift filer", men lærerens eget navn bliver', async ({ page }) => {
    await openImport(page);
    const fileA = { name: '3.a samf.csv', mimeType: 'text/csv', buffer: Buffer.from('Name\nAnna') };
    const fileB = { name: '3.b samf.csv', mimeType: 'text/csv', buffer: Buffer.from('Name\nBo') };
    const field = page.locator('#import-class-name-file');
    const input = page.locator('input[type=file]');

    await input.setInputFiles(fileA);
    await expect(field).toHaveValue('3.a samf');
    // Feltet er nulstillet, så samme fil kan vælges igen og stadig giver "change".
    expect(await input.evaluate((el: HTMLInputElement) => el.value)).toBe('');

    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Skift filer' }).click();
    await (await chooser).setFiles(fileB);
    await expect(field).toHaveValue('3.b samf');

    await field.fill('Min egen klasse');
    const chooser2 = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Skift filer' }).click();
    await (await chooser2).setFiles(fileA);
    await expect(field).toHaveValue('Min egen klasse');

    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')
        .map((e: any) => e.content.name ?? e.name))).toContain('Min egen klasse');
});

// En backup (.json) bærer selv klassernes navne, og navnefeltet er skjult for
// den. Feltet deles med "Indsæt tekst", så før stod backupfilens navn dér som
// navnet på den næste klasse. Et navn, læreren selv har skrevet, bliver
// stående (441. gennemsyn).
test('en backup skriver ikke sit filnavn i navnefeltet, som "Indsæt tekst" deler', async ({ page }) => {
    await openImport(page);
    const input = page.locator('input[type=file]');
    const pasteField = page.locator('#import-class-name-paste');
    const toPaste = () => page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    const toDrop = () => page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();

    // Først en CSV (feltet får filens navn), så en backup i stedet.
    await input.setInputFiles({ name: '3.a samf.csv', mimeType: 'text/csv', buffer: Buffer.from('Name\nAnna') });
    await expect(page.locator('#import-class-name-file')).toHaveValue('3.a samf');
    await input.setInputFiles(backup('grupper-backup-2026-12-16.json', 'x.csv', 'Bo'));
    await toPaste();
    await expect(pasteField).toHaveValue('');

    // Lærerens eget navn røres ikke af en backup.
    await pasteField.fill('Min egen klasse');
    await toDrop();
    await input.setInputFiles(backup('grupper-backup-2026-12-16.json', 'x.csv', 'Bo'));
    await toPaste();
    await expect(pasteField).toHaveValue('Min egen klasse');
});

test('mangler navnet ved "Opret klasse", rulles navnefeltet frem og får fokus', async ({ page }) => {
    // Med en lang liste står navnefeltet oven for skærmen (gennemsyn 543.,
    // 20/12 2026). Beskeden stod dengang nederst, uden for skærmen; nu står
    // den ved feltet (645. gennemsyn).
    await page.setViewportSize({ width: 1280, height: 600 });
    await openImport(page);
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    const rows = ['Navn\tKøn', ...Array.from({ length: 40 }, (_, i) => `Elev ${i + 1}\tPige`)];
    await page.locator('textarea').fill(rows.join('\n'));
    await page.getByRole('button', { name: 'Opret klasse' }).click();
    const error = page.locator('.error-msg');
    await expect(error).toHaveText('Skriv et navn til klassen.');
    await expect(error).toBeInViewport({ ratio: 1 });
    const name = page.locator('#import-class-name-paste');
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport();
    // Beskeden går væk, når hun skriver navnet.
    await name.fill('2.b');
    await expect(error).toHaveCount(0);
});

test('en fejl ved oprettelsen kan ses på en lav skærm, også når udsnittet fylder', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 600 });
    await openImport(page);
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.locator('#import-class-name-paste').fill('2.b');
    const error = page.locator('.error-msg');

    // Intet indsat: beskeden står ved feltet.
    await page.getByRole('button', { name: 'Opret klasse' }).click();
    await expect(error).toHaveText('Indsæt eller skriv klasselisten her.');
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#import-raw-data')).toBeFocused();

    // Kun kolonnenavne: beskeden står ved knappen og rulles frem.
    await page.locator('#import-raw-data').fill('Navn\tKøn');
    await expect(error).toHaveCount(0);
    await page.getByRole('button', { name: 'Opret klasse' }).click();
    await expect(error).toContainText('kun kolonnenavne');
    await expect(error).toBeInViewport({ ratio: 1 });

    // En PDF som klasseliste: beskeden stod lige under kanten.
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type=file]').setInputFiles([{ name: 'klasseliste.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') }]);
    await expect(error).toContainText('Filtypen understøttes ikke');
    await expect(error).toBeInViewport({ ratio: 1 });
});
