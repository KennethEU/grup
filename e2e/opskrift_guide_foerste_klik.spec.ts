import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// Guiden til opskriften kommer af sig selv ca. 0,7 sek. efter, at Grupper-fanen
// åbner. Trykker en ny lærer "Dan grupper" i opskriftens vindue inden da, lagde
// guiden sig bagefter over de grupper, læreren lige havde dannet (fundet 12/12
// 2026, 355. gennemsyn). Nu venter den til næste gang, fanen åbnes.

test('Et hurtigt klik på "Dan grupper" får guiden til at vente til næste gang', async ({ page }) => {
    await createClass(page, 'Hurtigt klik', undefined, { guides: true });
    // Elevlistens egen guide kommer først: luk den, som en lærer ville
    await expect(page.locator('.rguide__card')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await expect(page.locator('.rguide__card')).toHaveCount(0);

    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    const dialog = page.locator('.recipe-layout > dialog.recipe-dialog[open]');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Dan grupper/ }).first().click();
    await expect(page.locator('.group-card').first()).toBeVisible();

    // Længere end guidens ventetid (0,7 sek. + op til 2 sek. på vinduet)
    await page.waitForTimeout(3000);
    await expect(page.locator('.rguide__card')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('grupper-opskrift-guide-set'))).toBeNull();

    // Næste gang fanen åbnes, kommer guiden (med trinene om grupperne)
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await expect(page.locator('#rguide-title')).toHaveText('Gruppeopskriften', { timeout: 5000 });
    await expect(page.locator('.rguide__card')).toContainText('1 af 7');
});
