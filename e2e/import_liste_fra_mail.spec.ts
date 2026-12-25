import { test, expect, Page } from '@playwright/test';
import { createClass } from './helpers';

// "Mvh Hanne" under en liste fra en mail slog rensningen fra, så eleverne hed
// "1.", "2." … (646. gennemsyn). Her hele vejen gennem skærmen, også Erstat.
const text = (page: Page) => page.locator('#import-raw-data');
const nav = (page: Page, name: string) => page.locator('.nav-tab').filter({ hasText: name }).click();
// Alt i lageret som tekst (cellerne i elevlisten er felter, ikke tekst).
const saved = (page: Page) => page.evaluate(() => {
    const all = Object.values(localStorage).map(v => { try { return JSON.parse(v); } catch { return null; } });
    return JSON.stringify(all);
});

test('en nummereret liste med en hilsen under får rigtige navne, og Erstat genkender dem', async ({ page }) => {
    await createClass(page, 'Åben klasse');
    await nav(page, 'Import & backup');
    await page.locator('#import-class-name-paste').fill('Fra mail');
    await text(page).fill('1.\tAnna Holm\n2.\tBo Ærø\n3.\tCarl Lund\n4.\t\nMvh Hanne');
    await expect(page.locator('.paste-preview__warnings')).toContainText('Linjen "Mvh Hanne" nederst');
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('[aria-haspopup="true"]').filter({ hasText: 'Fra mail' })).toBeVisible();
    await expect(page.locator('th').filter({ hasText: 'Navn' }).first()).toBeVisible();
    await expect(page.locator('th').filter({ hasText: 'Info 1' })).toHaveCount(0);
    await expect.poll(() => saved(page)).toContain('"Navn":"Carl Lund"');

    // Den samme liste skrevet på en anden måde: alle kendes igen
    await nav(page, 'Import & backup');
    await text(page).fill('1 Anna Holm\n2 Bo Ærø\n3 Carl Lund\n4 Dina Krog\nMvh Hanne');
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await expect(page.getByText('4 elever bliver · 1 ny · 0 forsvinder')).toBeVisible();
    await expect(page.getByText('Nye: Dina Krog')).toBeVisible();
});
