import { test, expect } from '@playwright/test';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, clickGenerate } from './helpers';

// 588. gennemsyn (22/12 2026): motoren får kun de elever, der ikke er låst.
// Står to med Spansk i en låst gruppe, og kommer den tredje til stede, sagde
// advarslen "kun én elev har "Spansk"". Klassen har tre. Nu siger den, at
// tallet gælder uden for den låste gruppe.
test('Klyng med en låst gruppe: "kun én elev" gælder uden for den låste gruppe', async ({ page }) => {
    const rows = [
        ...['Asta', 'Bodil', 'Carl'].map((n) => `${n}\tSpansk`),
        ...['Dagny', 'Ebbe', 'Frida', 'Gorm'].map((n) => `${n}\tTysk`),
        ...['Hedda', 'Ivar', 'Jytte', 'Karl'].map((n) => `${n}\tFransk`),
    ];
    await createClass(page, 'Klyng lås', 'Navn\tSprog\n' + rows.join('\n'));
    // Asta er væk, når grupperne dannes.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('tbody tr').nth(0).locator('.cell-checkbox input').nth(1).uncheck();
    await goToGroups(page);
    await setGroupSize(page, 2);
    await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
    await closeRecipe(page);
    await clickGenerate(page);
    const spanish = page.locator('.group-card').filter({ hasText: 'Bodil' });
    await expect(spanish).toContainText('Carl');
    await spanish.locator('.lock-btn').click();

    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('tbody tr').nth(0).locator('.cell-checkbox input').nth(1).check();
    await goToGroups(page);
    const dialog = await openRecipe(page);
    const warning = dialog.locator('.gh-hint').filter({ hasText: 'Klyng på "Sprog"' });
    await expect(warning).toContainText('kun én elev uden for den låste gruppe har "Spansk" (Asta), så eleven kan ikke klynges.');

    // Efter dannelsen siger noten det samme på sin måde, og kun den står der.
    await closeRecipe(page);
    await clickGenerate(page);
    const note = page.locator('.gh-hint').filter({ hasText: 'Klyng på "Sprog"' });
    await expect(note).toHaveCount(1);
    await expect(note).toContainText('1 elev står alene med sin værdi');
    await expect(note).toContainText('når den låste gruppe bliver stående.');
});
