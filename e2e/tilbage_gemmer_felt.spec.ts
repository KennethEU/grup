import { test, expect } from '@playwright/test';
import { createClass, goToGroups, closeRecipe, gotoAppReady, DEFAULT_CSV } from './helpers';

// 602. gennemsyn: Alt+← / ⌘[ og et swipe på pegefeltet tager ikke fokus fra
// det felt, læreren skriver i. En celle skrives først i klassen ved blur, og
// Firefox og Safari sender intet blur, når cellen fjernes med fanen. Så var
// det, der stod i cellen, væk.
// page.goBack() rører heller ikke fokus, så den svarer til genvejen.

const cellValue = (page, row: number, col: string) => page.evaluate(
    ([r, c]) => (window as any).appDebug.state.currentClass.data[r as number][c as string], [row, col] as const);

const storedText = (page) => page.evaluate(() => JSON.stringify({ ...localStorage }));

test('Tilbage midt i en celle beholder det, læreren har skrevet', async ({ page }) => {
    await createClass(page, 'Tilbage i celle');
    // Grupper, og så Elevliste igen: Tilbage går derfra til Grupper
    await goToGroups(page);
    await closeRecipe(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();

    const cell = page.locator('td.cell-data').first();
    await cell.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Annika');
    await page.goBack();
    await expect(page.locator('.nav-tab.active')).toContainText('Grupper');

    expect(await cellValue(page, 0, 'Navn')).toBe('Annika');
    await expect.poll(() => storedText(page)).toContain('Annika');
});

test('Tilbage fra elevlisten midt i et nyt navn og Frem igen viser navnet', async ({ page }) => {
    await createClass(page, 'Frem i celle');
    await goToGroups(page);
    await closeRecipe(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    const cell = page.locator('td.cell-data').first();
    await cell.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Annika');
    await page.goBack();
    await expect(page.locator('.nav-tab.active')).toContainText('Grupper');
    await page.goForward();
    await expect(page.locator('td.cell-data').first()).toHaveText('Annika');
});

// Skridtet er lagt, før der var en klasse. Med en klasse åben er Oversigt
// ikke en fane, og siden sagde "Ingen klasse valgt", mens pillen viste klassen.
test('Tilbage til Oversigt med en klasse åben viser klassen', async ({ page }) => {
    await gotoAppReady(page);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('Tilbage til oversigt');
    await page.locator('textarea:visible').first().fill(DEFAULT_CSV);
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('td.cell-data').first()).toBeVisible({ timeout: 30000 });

    await page.goBack();
    await page.waitForTimeout(300);
    await expect(page.locator('.nav-tab.active')).toHaveCount(1);
    await expect(page.locator('td.cell-data').first()).toBeVisible();
});
