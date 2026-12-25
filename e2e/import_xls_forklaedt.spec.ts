import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// 618. gennemsyn (24/12 2026). Navnene er opdigtede.
// 1. En .xls, der i virkeligheden er en HTML-tabel eller en CSV: "7,5" blev 75.
// 2. En backup over 10 MB (fuldt lager) blev afvist af importen.

async function chooseFile(page: Page, name: string, buffer: Buffer) {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
}
const importChosen = (page: Page) => page.getByRole('button', { name: /Importér Filer/i }).click();
const classData = (page: Page) => page.evaluate(() =>
    (window as any).appDebug.state.currentClass.data.map(({ _rowId, ...rest }: any) => rest));

const rows = [['Navn', 'Snit', 'Født'], ['Søren Åby', '7,5', '05-01-2008'], ['Bo Ærø', '10,25', '15-01-2008'], ['Ida Krog', '4', '31-12-2008']];
const expected = rows.slice(1).map(([Navn, Snit, Født]) => ({ Navn, Snit, Født }));

test('en HTML-tabel med endelsen .xls beholder decimaltal, datoer og æøå', async ({ page }) => {
    const html = `<html><head><meta charset="utf-8"></head><body><table>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></body></html>`;
    await chooseFile(page, '2x.xls', Buffer.from(html, 'utf-8'));
    await importChosen(page);
    await expect(page.locator('tbody tr')).toHaveCount(3, { timeout: 30000 });
    expect(await classData(page)).toEqual(expected);
});

test('en CSV med endelsen .xls læses som en CSV', async ({ page }) => {
    await chooseFile(page, '2x.xls', Buffer.from(rows.map(r => r.join(';')).join('\r\n'), 'latin1'));
    await importChosen(page);
    await expect(page.locator('tbody tr')).toHaveCount(3, { timeout: 30000 });
    expect(await classData(page)).toEqual(expected);
});

test('en ødelagt Excel-fil giver en dansk besked', async ({ page }) => {
    await chooseFile(page, '2x.xlsx', Buffer.from('PK\x03\x04garbage', 'latin1'));
    await importChosen(page);
    await expect(page.locator('.error-msg')).toContainText('kunne ikke læses som et regneark');
    await expect(page.locator('.error-msg')).not.toContainText('ZIP');
});

test('en backup over 10 MB kan gendannes, men en liste på 11 MB afvises', async ({ page }) => {
    // Indrykningen gør filen stor, præcis som i en rigtig backup af et fuldt lager.
    const backup = JSON.stringify([{
        filename: '2b.csv', name: '2b', data: [{ Navn: 'Cille Krog', _rowId: 'r1' }, { Navn: 'Dan Holm', _rowId: 'r2' }],
        columns: ['Navn'], rules: [], id_column: 'Navn',
    }]).replace('[', '[' + ' '.repeat(11 * 1024 * 1024));
    await chooseFile(page, 'liste.csv', Buffer.alloc(11 * 1024 * 1024, 'a'));
    await expect(page.locator('.error-msg')).toHaveText('Fil for stor: liste.csv (højst 10 MB)');
    await page.locator('input[type="file"]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await expect(page.locator('.error-msg')).toHaveCount(0);
    await importChosen(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.currentClass?.filename), { timeout: 30000 }).toBe('2b.csv');
    await expect(page.locator('tbody tr')).toHaveCount(2);
});
