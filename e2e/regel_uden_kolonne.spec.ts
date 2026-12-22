import { test, expect } from '@playwright/test';
import { createClassAndGoToGroups, openRecipe, closeRecipe, addRecipeRule, pickInToken, generateGroups, goToMatrix, setGroupSize } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// En regel uden kolonne bliver sprunget over (543. gennemsyn, 20/12 2026).
//
// "+ Tilføj regel" giver "Fordel vælg kolonne jævnt i grupperne." Trykkede en
// ny lærer Dan grupper uden at vælge kolonnen, blev grupperne dannet uden
// reglen, og intet sagde det. Nu står der en blå note i opskriften efter
// dannelsen, og bjælken tæller den (Kenneths ja 21/12 2026).
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const TEXT = 'Fordel mangler en kolonne og er sprunget over. Vælg en kolonne, eller fjern reglen.';
const noteIn = (dialog: any) => dialog.locator('.gh-hint--last').filter({ hasText: 'mangler en kolonne' });

test('stamgrupper: noten kommer efter dannelsen og går væk, når kolonnen er valgt', async ({ page }) => {
    await createClassAndGoToGroups(page);
    const line = await addRecipeRule(page);
    // Før dannelsen er linjen kun ved at blive skrevet: ingen note endnu.
    await expect(page.locator('.gh-hint').filter({ hasText: 'mangler en kolonne' })).toHaveCount(0);
    await generateGroups(page);
    await expect(page.locator('.recipe-bar__warn')).toBeVisible();

    const dialog = await openRecipe(page);
    await expect(noteIn(dialog)).toHaveText(TEXT);
    await expect(noteIn(dialog)).toHaveClass(/gh-hint--info/);

    await pickInToken(page, line, 'Kolonne', 'Køn');
    await expect(noteIn(dialog)).toHaveCount(0);
    await generateGroups(page);
    await expect(noteIn(await openRecipe(page))).toHaveCount(0);
});

test('stamgrupper: noten går væk, når linjen fjernes', async ({ page }) => {
    await createClassAndGoToGroups(page);
    await addRecipeRule(page);
    await generateGroups(page);
    const dialog = await openRecipe(page);
    await expect(noteIn(dialog)).toHaveCount(1);
    const line = dialog.locator('.recipe__line--rule').filter({ has: page.locator('button[aria-label="Fjern reglen: Fordel vælg kolonne"]') });
    await line.hover();
    await line.locator('button[data-tool="remove"]').click();
    await expect(noteIn(dialog)).toHaveCount(0);
});

test('matrix: noten kommer også dér', async ({ page }) => {
    await createClassAndGoToGroups(page);
    await setGroupSize(page, 3);
    await generateGroups(page);
    await goToMatrix(page);
    await addRecipeRule(page);
    const dialog = page.locator('dialog.recipe-dialog[open]');
    await dialog.locator('.recipe__go').click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => ((window as any).appDebug.state.storedMatrixGroups || []).length), { timeout: 90000 }).toBeGreaterThan(0);
    await expect(noteIn(await openRecipe(page))).toHaveText(TEXT);
    await closeRecipe(page);
});
