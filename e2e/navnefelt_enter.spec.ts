import { test, expect } from '@playwright/test';
import { createClassAndGoToGroups, generateGroups, openSaveSession, openSaveColumn } from './helpers';

// 254. gennemsyn: Enter i navnefeltet i "Gem session" og "Gem som kolonne"
// gjorde ingenting, mens Omdøb gemmer på Enter. Læreren skriver et navn,
// trykker Enter, og vinduet bliver bare stående.
//
// "Gem som kolonne" gemmer kun på Enter, når kolonnen er ny. Skriver læreren
// navnet på en kolonne, der findes, skal hun klikke "Overskriv …" selv.

test('Enter i navnefeltet gemmer sessionen og åbner ikke vinduet igen', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Enter session');
    await generateGroups(page);

    await openSaveSession(page);
    const field = page.locator('.modal-overlay #gs-navn');
    await expect(field).toBeFocused();
    await field.fill('Uge 50');
    await field.press('Enter');

    await expect(page.locator('.toast.success').filter({ hasText: 'Session "Uge 50" gemt' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Gem session' })).toHaveCount(0);
    // Samme Enter må ikke "klikke" på knappen, der åbnede vinduet.
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
});

test('Enter gemmer en ny kolonne, men skriver ikke en eksisterende over', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Enter kolonne');
    await generateGroups(page);

    await openSaveColumn(page);
    const field = page.locator('.modal-overlay #gk-navn');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Stamgrupper');
    await field.press('Enter');
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
    const columns = await page.evaluate(() => [...(window as any).appDebug.state.currentClass.columns]);
    expect(columns).toContain('Stamgrupper');

    // Navnet på en kolonne, der findes: Enter gør ingenting, vinduet står.
    await openSaveColumn(page);
    await page.locator('.modal-overlay #gk-navn').fill('Stamgrupper');
    await expect(page.locator('.overwrite-warning')).toBeVisible();
    const before = await page.evaluate(() =>
        JSON.stringify((window as any).appDebug.state.currentClass.data.map((s: any) => s['Stamgrupper'])));
    await page.locator('.modal-overlay #gk-navn').press('Enter');
    await expect(page.locator('.modal-overlay')).toBeVisible();
    await expect(page.locator('.modal-overlay').getByRole('button', { name: 'Overskriv "Stamgrupper"' })).toBeVisible();
    const after = await page.evaluate(() =>
        JSON.stringify((window as any).appDebug.state.currentClass.data.map((s: any) => s['Stamgrupper'])));
    expect(after).toBe(before);
});
