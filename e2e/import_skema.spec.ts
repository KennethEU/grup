import { test, expect } from '@playwright/test';
import * as XLSX from '../src/vendor/xlsx.mjs';
import { gotoAppReady, goToGroups, generateGroups } from './helpers';

/**
 * Et klasseskema, som en lærer har det liggende: skole og klasse øverst, Nr
 * skrevet på forhånd til flere elever, end klassen har, og opgaverne som
 * kolonnerne 1, 2 og 3 (650. gennemsyn, src/js/modules/listEdges.js). Før blev
 * "Navn" og de tomme pladser til elever. Opdigtede navne.
 */
const NAMES = ['Anna Holm', 'Mads Ærø', 'Emil Hansen', 'Bo Friis', 'Åse Lind', 'Liva Dam', 'Theo Sen', 'Ida Bjerre'];

function schemaFile(): Buffer {
    const places = Array.from({ length: 14 }, (_, i) => (NAMES[i] ? [i + 1, NAMES[i], 7, 10, 4] : [i + 1]));
    const sheet = XLSX.utils.aoa_to_sheet([['Skole', 'Prøvegym'], ['Klasse', '2b'], [], ['Nr', 'Navn', 1, 2, 3], ...places]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Ark1');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
}

test('et skema med tomme pladser: kun eleverne kommer med, også på gruppekortene', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({
        name: 'skema.xlsx', buffer: schemaFile(),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();

    await expect(page.locator('tbody tr')).toHaveCount(NAMES.length, { timeout: 30000 });
    await expect(page.getByText('6 linjer uden navn er sprunget over')).toBeVisible();

    // Kolonnerne 1, 2 og 3 står efter Navn, også når klassen læses fra lageret.
    // (Navnekolonnen vises først, og CSS skriver kolonnenavnene med stort.)
    const order = async () => (await page.locator('thead th').allInnerTexts())
        .map(t => t.trim().split('\n')[0].toUpperCase()).filter(t => /^(NR|NAVN|[123])$/.test(t));
    expect(await order()).toEqual(['NAVN', 'NR', '1', '2', '3']);
    await page.reload();
    await expect(page.locator('tbody tr')).toHaveCount(NAMES.length, { timeout: 30000 });
    expect(await order()).toEqual(['NAVN', 'NR', '1', '2', '3']);

    await goToGroups(page);
    await generateGroups(page);
    const cards = page.locator('.group-card:not(.group-list-leave-active)');
    for (const name of NAMES) await expect(cards.filter({ hasText: name })).toHaveCount(1);
});

test('indsat liste med "2b samfundsfag" øverst: udsnittet tæller kun eleverne', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.locator('textarea:visible').first().fill(['2b samfundsfag', ...NAMES].join('\n'));
    await expect(page.locator('.paste-preview')).toContainText('8 elever');
    await expect(page.locator('.paste-preview')).toContainText('Linjen "2b samfundsfag" øverst er sprunget over');
});
