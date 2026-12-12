import { test, expect } from '@playwright/test';
import { createClassAndGoToGroups, openRecipe, addRecipeRule } from './helpers';

// Krydset ved en regel i opskriften har ingen Ctrl+Z: fortryd-stakken gemmer
// kun elevrækkerne. Derfor "Fortryd" i beskeden (364. gennemsyn).

const rulesJson = (page) => page.evaluate(() => JSON.stringify((window as any).appDebug.state.currentClass.rules));

test('"Fortryd" i beskeden lægger en slettet regel tilbage på sin plads, og den er gemt', async ({ page }) => {
    await createClassAndGoToGroups(page);
    await addRecipeRule(page, { column: 'Køn' });
    await addRecipeRule(page, { type: 'Saml', column: 'Karakter' });
    const before = await rulesJson(page);
    const dialog = await openRecipe(page);
    const lines = dialog.locator('.recipe__line--rule');
    const n = await lines.count();

    // Linjens værktøjer kommer frem, når musen står over linjen.
    const line = lines.filter({ has: page.locator('button[aria-label="Fjern reglen: Fordel Køn"]') });
    await line.hover();
    await line.locator('button[data-tool="remove"]').click();
    await expect(lines).toHaveCount(n - 1);
    const toast = page.locator('.toast').filter({ hasText: 'Reglen "Fordel Køn" er fjernet.' });
    await toast.locator('.toast-action').filter({ hasText: 'Fortryd' }).click();

    await expect(lines).toHaveCount(n);
    expect(await rulesJson(page)).toBe(before);
    await expect(page.locator('.toast').filter({ hasText: 'Reglen er tilbage.' })).toBeVisible();

    await page.reload();
    expect(await rulesJson(page)).toBe(before);
});

test('en tom linje uden kolonne fjernes uden besked', async ({ page }) => {
    await createClassAndGoToGroups(page);
    const dialog = await openRecipe(page);
    const lines = dialog.locator('.recipe__line--rule');
    const n = await lines.count();
    await dialog.getByRole('button', { name: '+ Tilføj regel' }).click();
    await expect(lines).toHaveCount(n + 1);
    const line = lines.filter({ has: page.locator('button[aria-label="Fjern reglen: Fordel vælg kolonne"]') });
    await line.hover();
    await line.locator('button[data-tool="remove"]').click();
    await expect(lines).toHaveCount(n);
    await expect(page.locator('.toast').filter({ hasText: 'er fjernet' })).toHaveCount(0);
});
