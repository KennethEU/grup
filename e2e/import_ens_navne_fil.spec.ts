import { test, expect } from '@playwright/test';
import * as XLSX from '../src/vendor/xlsx.mjs';

/**
 * Ens navne i en fil (456. gennemsyn). Ved indsat tekst siger udsnittet
 * "2 elever hedder …". En fil har intet udsnit, så importens besked skal
 * sige det. Før sagde en Excel- eller CSV-fil intet. Opdigtede navne.
 */
function workbook(): Buffer {
    const rows = [['Nr.', 'Navn', 'Niveau'],
        [1, 'Emil Hansen', 'Høj'], [2, 'Bo Dahl', 'Lav'], [3, 'Emil Hansen', 'Lav'], [4, 'Ida Krog', 'Middel']];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Elever');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Noter'], ['intet']]), 'Noter');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
}

const info = (page) => page.locator('.toast.info:not(.toast-leave-active)');

test('Excel-fil med to ens navne: importens besked siger det', async ({ page }) => {
    await page.goto('/');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({
        name: 'ens.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: workbook(),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await page.getByRole('checkbox', { name: 'Elever' }).check();
    await page.getByRole('button', { name: 'Importér dette ark' }).click();
    await expect(page.locator('tbody').getByText('Ida Krog')).toBeVisible({ timeout: 30000 });
    await expect(info(page)).toContainText('2 elever hedder Emil Hansen');
    // Arkets note står stadig sidst.
    await expect(info(page)).toContainText('Arket "Elever" blev importeret');
});

test('CSV-fil med to ens navne: importens besked siger det', async ({ page }) => {
    await page.goto('/');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({
        name: 'ens.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Navn;Køn\nSara Lind;K\nOle Berg;M\nSara Lind;K\n'),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await expect(page.locator('tbody').getByText('Ole Berg')).toBeVisible({ timeout: 30000 });
    await expect(info(page)).toContainText('2 elever hedder Sara Lind');
});

test('Indsat tekst med ens navne: noten står i udsnittet, ikke også i beskeden bagefter', async ({ page }) => {
    await page.goto('/');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.locator('textarea').first().fill('Navn\tKøn\nSara Lind\tK\nOle Berg\tM\nSara Lind\tK');
    await expect(page.locator('.paste-preview__same-names')).toContainText('2 elever hedder Sara Lind');
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('tbody').getByText('Ole Berg')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.toast:not(.toast-leave-active)').filter({ hasText: 'hedder Sara Lind' })).toHaveCount(0);
});
