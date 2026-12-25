import { test, expect, Page } from '@playwright/test';
import { createClass } from './helpers';

// En indsat klasseliste, der ikke er brugt endnu, var væk, når læreren kiggede
// på Eksportér eller Elevliste og kom tilbage (644. gennemsyn).
const LIST = 'Navn\tKøn\nAnna Holm\tK\nBo Ærø\tM';
const text = (page: Page) => page.locator('#import-raw-data');
const className = (page: Page) => page.locator('#import-class-name-paste');
const nav = (page: Page, name: string) => page.locator('.nav-tab').filter({ hasText: name }).click();
const sub = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

test('listen og navnet står der stadig efter Eksportér og Elevliste', async ({ page }) => {
    await createClass(page, 'Åben klasse');
    await nav(page, 'Import & backup');
    // Klassen, der lige er oprettet, efterlader ingen tekst
    await expect(text(page)).toHaveValue('');
    await expect(className(page)).toHaveValue('');
    await className(page).fill('Ny klasse');
    await text(page).fill(LIST);

    await sub(page, 'Eksportér');
    await expect(text(page)).toHaveCount(0);
    await sub(page, 'Importér');
    await expect(text(page)).toHaveValue(LIST);
    await expect(className(page)).toHaveValue('Ny klasse');

    await nav(page, 'Elevliste');
    await nav(page, 'Import & backup');
    await expect(text(page)).toHaveValue(LIST);
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('.class-menu-trigger, [aria-haspopup="true"]').filter({ hasText: 'Ny klasse' })).toBeVisible();

    // Brugt er brugt: næste gang er felterne tomme
    await nav(page, 'Import & backup');
    await expect(text(page)).toHaveValue('');
    await expect(className(page)).toHaveValue('');
});

test('Erstat elevlisten huskes, men kun for den samme klasse', async ({ page }) => {
    await createClass(page, 'Første klasse');
    await nav(page, 'Import & backup');
    await className(page).fill('Anden klasse');
    await text(page).fill(LIST);
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('th').filter({ hasText: 'Navn' }).first()).toBeVisible();

    await nav(page, 'Import & backup');
    await text(page).fill(LIST + '\nCarl Lund\tM');
    const replace = page.getByRole('radio', { name: /Erstat elevlisten i/ });
    await replace.check();
    await sub(page, 'Eksportér');
    await sub(page, 'Importér');
    await expect(replace).toBeChecked();

    // En anden klasse åbnes imens: listen er der, men skal ikke erstatte noget
    await nav(page, 'Elevliste');
    await page.locator('[aria-haspopup="true"]').filter({ hasText: 'Anden klasse' }).click();
    await page.locator('.class-list .class-item').filter({ hasText: 'Første klasse' }).click();
    await expect(page.locator('[aria-haspopup="true"]').filter({ hasText: 'Første klasse' })).toBeVisible();
    await nav(page, 'Import & backup');
    await expect(text(page)).toHaveValue(LIST + '\nCarl Lund\tM');
    await expect(replace).not.toBeChecked();
});

test('navnet fra en valgt fil bliver ikke hængende', async ({ page }) => {
    await createClass(page, 'Åben klasse');
    await nav(page, 'Import & backup');
    await text(page).fill(LIST);
    await sub(page, 'Upload fil eller gendan backup');
    await page.locator('.import-body input[type="file"]').setInputFiles({
        name: 'fra-fil.csv', mimeType: 'text/csv', buffer: Buffer.from('Navn\nAnna'),
    });
    await expect(page.locator('#import-class-name-file')).toHaveValue('fra-fil');
    await sub(page, 'Eksportér');
    await sub(page, 'Importér');
    await expect(text(page)).toHaveValue(LIST);
    await expect(className(page)).toHaveValue('');
});
