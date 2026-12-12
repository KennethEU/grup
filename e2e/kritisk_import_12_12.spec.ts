import { test, expect, Page } from '@playwright/test';
import * as XLSX from '../src/vendor/xlsx.mjs';
import { createClass, gotoAppReady } from './helpers';

// Fire fund fra den kritiske gennemgang 12/12 2026 (docs/kritisk-gennemgang-2026-12-12.md):
// 2.4 listetegn fra Word, 2.5 Excel-tal med format, 2.9 Erstat elevlisten
// med en Nr-kolonne forrest, 2.21 .txt, .tsv og .ods. Navnene er opdigtede.

const classData = (page: Page) => page.evaluate(() =>
    (window as any).appDebug.state.currentClass.data.map((r: any) => {
        const { _rowId, ...rest } = r;
        return rest;
    }));

async function importFile(page: Page, name: string, buffer: Buffer, mimeType: string) {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
}

test('2.4: en nummereret liste fra Word bliver til elever uden "1."', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('Word-liste');
    await page.locator('textarea:visible').first().fill('1.\tAne Bo\n2.\tBo Dahl\n3.\tCille Krog\n4.\tDan Holm\n');
    const preview = page.locator('.paste-preview');
    await expect(preview).toContainText('Listetegnet ("1.") foran 4 linjer er fjernet');
    await expect(preview).toContainText('Ane Bo');
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('.paste-preview')).toHaveCount(0, { timeout: 30000 });
    await expect(page.locator('tbody tr')).toHaveCount(4, { timeout: 30000 });
    expect(await classData(page)).toEqual([
        { Navn: 'Ane Bo' }, { Navn: 'Bo Dahl' }, { Navn: 'Cille Krog' }, { Navn: 'Dan Holm' },
    ]);
});

test('2.4: en rigtig Nr-kolonne med kolonnenavn bliver', async ({ page }) => {
    await createClass(page, 'Nr-liste', 'Nr.\tNavn\n1.\tAne Bo\n2.\tBo Dahl\n3.\tCille Krog');
    expect(await classData(page)).toEqual([
        { 'Nr.': '1.', Navn: 'Ane Bo' }, { 'Nr.': '2.', Navn: 'Bo Dahl' }, { 'Nr.': '3.', Navn: 'Cille Krog' },
    ]);
});

function numberWorkbook(bookType: 'xlsx' | 'ods'): Buffer {
    const ws = XLSX.utils.aoa_to_sheet([
        ['Navn', 'Point', 'Fremmøde', 'Snit', 'Kode'],
        ['Ane Bo', 1250, 0.125, 7.5, '02'],
        ['Bo Dahl', 12500, 0.9, 10.25, '07'],
        ['Cille Krog', 980, 1, 4, '10'],
    ]);
    for (const r of [2, 3, 4]) {
        ws[`B${r}`].z = '#,##0';
        ws[`C${r}`].z = '0%';
        ws[`D${r}`].z = '0.0';
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Elever');
    return XLSX.write(wb, { bookType, type: 'buffer' });
}

test('2.5: Excel-tal med tusindtalsformat og procent læses ud fra værdien', async ({ page }) => {
    await importFile(page, 'tal.xlsx', numberWorkbook('xlsx'),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await expect(page.locator('tbody tr')).toHaveCount(3, { timeout: 30000 });
    expect(await classData(page)).toEqual([
        { Navn: 'Ane Bo', Point: '1250', Fremmøde: '0,125', Snit: '7,5', Kode: '02' },
        { Navn: 'Bo Dahl', Point: '12500', Fremmøde: '0,9', Snit: '10,25', Kode: '07' },
        { Navn: 'Cille Krog', Point: '980', Fremmøde: '1', Snit: '4', Kode: '10' },
    ]);
});

test('2.9: Erstat elevlisten parrer på listens Navn-kolonne, ikke på Nr', async ({ page }) => {
    await createClass(page, 'Nr forrest', 'Navn\tKøn\nAne Bo\tK\nBo Dahl\tM\nCille Krog\tK');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill('Nr.\tNavn\tKøn\n1\tAne Bo\tK\n2\tBo Dahl\tM\n3\tEmil Berg\tM');
    const preview = page.locator('.replace-preview');
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder/);
    await expect(preview.locator('.replace-preview__match'))
        .toHaveText('Eleverne kendes på navnet: listens kolonne "Navn" mod klassens kolonne "Navn".');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    const rows = await page.evaluate(() => (window as any).appDebug.state.currentClass.data.map((r: any) => [r.Navn, r.Køn]));
    expect(rows).toEqual([['Ane Bo', 'K'], ['Bo Dahl', 'M'], ['Emil Berg', 'M']]);
});

// Excels "Unicode-tekst" (.txt): UTF-16 med byte-mærke og tabulator.
function unicodeText(text: string): Buffer {
    return Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(text, 'utf16le')]);
}

const tsvText = 'Navn\tKøn\nSøren Ærø\tM\nÅse Bøgh\tK\n';
for (const [name, buffer, mime] of [
    ['klasse.txt', unicodeText(tsvText), 'text/plain'],
    ['klasse.tsv', Buffer.from(tsvText, 'utf8'), 'text/tab-separated-values'],
] as const) {
    test(`2.21: ${name} importeres ad tekstvejen`, async ({ page }) => {
        await importFile(page, name, buffer, mime);
        await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 30000 });
        expect(await classData(page)).toEqual([{ Navn: 'Søren Ærø', Køn: 'M' }, { Navn: 'Åse Bøgh', Køn: 'K' }]);
        const className = await page.evaluate(() => (window as any).appDebug.state.currentClass.name);
        expect(className).toBe('klasse');
    });
}

test('2.21: en .ods importeres ad regnearksvejen, med tal ud fra værdien', async ({ page }) => {
    await importFile(page, 'klasse.ods', numberWorkbook('ods'), 'application/vnd.oasis.opendocument.spreadsheet');
    await expect(page.locator('tbody tr')).toHaveCount(3, { timeout: 30000 });
    const data = await classData(page);
    expect(data[0]).toEqual({ Navn: 'Ane Bo', Point: '1250', Fremmøde: '0,125', Snit: '7,5', Kode: '02' });
    expect(await page.evaluate(() => (window as any).appDebug.state.currentClass.name)).toBe('klasse');
});
