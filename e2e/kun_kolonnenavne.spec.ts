import { test, expect } from '@playwright/test';
import { gotoAppReady } from './helpers';

// 309. gennemsyn: en liste med kun kolonnenavne (en tom skabelon, eller kun
// overskriftslinjen kopieret) blev i stilhed til en klasse med én elev, der
// hed "Navn". Med en titel over blev det to falske elever. Nu siger importen,
// at der ingen elever er, og opretter ingen klasse. Reglen bor i
// importData.js (headerRowsOnly); grænserne er testet i importData.test.js.

async function storedClasses(page) {
    return page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length);
}

test('indsat tekst med kun kolonnenavne: udsnittet siger det, og ingen klasse oprettes', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('Skabelon');
    await page.locator('textarea:visible').first().fill('Navn\tKøn\tKarakter');

    const error = 'Listen har kun kolonnenavne (Navn, Køn, Karakter) og ingen elever.';
    await expect(page.locator('.paste-preview__error')).toContainText(error);
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('.error-msg').filter({ hasText: error }).first()).toBeVisible();
    expect(await storedClasses(page)).toBe(0);
});

test('en .csv med en titel og kun kolonnenavne giver en fejl, ikke to falske elever', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type=file]').setInputFiles([{
        name: 'skabelon.csv', mimeType: 'text/csv', buffer: Buffer.from('Klasse 2bx\nNavn;Køn\n;\n'),
    }]);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
    await expect(page.getByText('skabelon.csv: Listen har kun kolonnenavne (Navn, Køn) og ingen elever.').first()).toBeVisible();
    expect(await storedClasses(page)).toBe(0);
});
