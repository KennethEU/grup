import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// En ny klasseliste med samme navn som en klasse, der findes, må ikke give to
// ens navne i klassemenuen. Så kan læreren ikke se, hvilken "3.a" der har
// regler og rangering, og sletter måske den forkerte (341. gennemsyn).
test('en ny liste med et navn, der findes, får et tal bag navnet', async ({ page }) => {
    await createClass(page, '3.a');

    await page.getByText('Import & backup').first().click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('3.a');
    await page.locator('textarea:visible').first().fill('Navn\nOle\nPia\nRasmus\nSara');
    await page.getByRole('button', { name: /Opret klasse/i }).click();

    await expect(page.getByText('Den nye hedder "3.a (2)"', { exact: false })).toBeVisible({ timeout: 10000 });
    const names = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: { name: string }) => c.name));
    expect(names).toEqual(['3.a', '3.a (2)']);
});

// Omdøb til et navn, en anden klasse har, afvises med en besked, og begge
// klasser beholder deres navn (571. gennemsyn).
test('omdøb til et navn, der findes, afvises', async ({ page }) => {
    await createClass(page, '3.a');
    // Nummer to oprettes fra Import & backup (forsidens knap er væk nu).
    await page.getByText('Import & backup').first().click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('3.b');
    await page.locator('textarea:visible').first().fill('Navn\nOle\nPia\nRasmus\nSara');
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('.class-trigger')).toContainText('3.b', { timeout: 30000 });

    await page.locator('.class-trigger').click();
    const row = page.locator('.class-list .class-item').filter({ has: page.locator('.delete-btn') })
        .filter({ hasText: '3.b' }).first();
    await row.locator('button[title*="Omdøb"]').first().click();
    const input = page.locator('.modal-overlay input[type="text"]').first();
    await expect(input).toBeVisible({ timeout: 5000 });
    await input.fill(' 3.A ');
    await page.getByRole('dialog').getByRole('button', { name: 'Omdøb', exact: true }).click();

    await expect(page.getByText('En anden klasse hedder allerede "3.a"', { exact: false })).toBeVisible({ timeout: 10000 });
    const names = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: { name: string }) => c.name));
    expect(names).toEqual(['3.a', '3.b']);
    await expect(page.locator('.class-trigger')).toContainText('3.b');
});

// En backup fra en anden computer, hvor "3.a" har et andet filnavn, gav to
// ens "3.a" i menuen uden et ord. Nu får den gendannede et tal bag, og
// kvitteringen siger det (571. gennemsyn).
test('en backup med et navn, der findes under et andet filnavn, får et tal bag', async ({ page }) => {
    await createClass(page, '3.a');
    const backup = JSON.stringify([{
        filename: 'anden_computer.csv',
        name: '3.a',
        data: [{ Navn: 'Ole', _rowId: 'r1' }, { Navn: 'Pia', _rowId: 'r2' }],
        columns: ['Navn'],
        id_column: 'Navn',
        rules: [],
    }]);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Importér', exact: true }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();

    await expect(page.getByText('så den gendannede hedder "3.a (2)"', { exact: false })).toBeVisible({ timeout: 10000 });
    const names = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: { name: string }) => c.name));
    expect(names).toEqual(['3.a', '3.a (2)']);
});
