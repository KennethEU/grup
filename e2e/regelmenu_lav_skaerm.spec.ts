import { test, expect } from '@playwright/test';
import { createClass, goToGroups, openRecipe, addRecipeRule } from './helpers';

// På en lav bærbar kunne menuen med de syv regeltyper hverken være under eller
// over ordet, når opskriften havde to regler. Den blev klippet, og Opdel
// (nederst) kunne ikke ses (641. gennemsyn). Nu stiller den sig ved siden af.
const CSV =
    'Navn\tKøn\tKarakter\tHold\tSprog\n' +
    'Anna\tK\t10\tA\tTysk\nBob\tM\t7\tB\tFransk\nClara\tK\t12\tA\tTysk\nDavid\tM\t4\tB\tFransk\n' +
    'Emma\tK\t10\tA\tTysk\nFrank\tM\t7\tB\tFransk\nGitte\tK\t12\tA\tTysk\nHans\tM\t4\tB\tFransk';

test('på en lav skærm kan alle regeltyper ses og vælges, også Opdel nederst', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 640 });
    await createClass(page, 'Lav regelmenu', CSV);
    await goToGroups(page);
    await addRecipeRule(page, { column: 'Køn' });
    await addRecipeRule(page, { column: 'Sprog' });
    const dialog = await openRecipe(page);
    await dialog.getByText('Tilføj regel').click();
    const word = dialog.locator('.rtok__btn[aria-label^="Regel:"]').last();
    await word.click();
    const pop = dialog.locator('.rtok__pop');
    await expect(pop).toBeVisible();

    // Hele menuen er på skærmen, og intet i den skal rulles frem
    const fit = await pop.evaluate(el => {
        const r = el.getBoundingClientRect();
        return {
            hidden: el.scrollHeight - el.clientHeight,
            inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
        };
    });
    expect(fit).toEqual({ hidden: 0, inside: true });

    // Menuen dækker ikke ordet, så et dobbeltklik ikke vælger en regel
    const w = (await word.boundingBox())!;
    const p = (await pop.boundingBox())!;
    expect(p.x >= w.x + w.width || p.y >= w.y + w.height || p.y + p.height <= w.y).toBe(true);

    await pop.locator('.recipe-opt').filter({ has: page.locator('strong', { hasText: /^Opdel$/ }) }).click();
    await expect(dialog.locator('.rtok__btn[aria-label="Regel: Opdel"]')).toHaveCount(1);
});
