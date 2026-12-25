import { test, expect } from '@playwright/test';
import { createClass, goToGroups, closeRecipe, generateGroups, goToMatrix } from './helpers';

// "Ingen grupper endnu" stod i venstre side af en bred skærm: uden grupper har
// gitteret én kolonne på højst 640 px (pickColumns i gridColumns.js). Nu får
// den tomme tilstand hele bredden og står midt i gitteret (308. gennemsyn).

test.use({ viewport: { width: 1366, height: 768 } });

/** Vandret afstand mellem tekstens midte og gitterets midte, i px. */
async function offCenter(page, text: string) {
    const label = page.locator('.empty-state strong').filter({ hasText: text });
    await expect(label).toBeVisible();
    return page.evaluate((t) => {
        const strong = [...document.querySelectorAll('.empty-state strong')]
            .find((el) => el.textContent?.includes(t)) as HTMLElement;
        const grid = strong.closest('.group-grid') as HTMLElement;
        const a = strong.getBoundingClientRect();
        const b = grid.getBoundingClientRect();
        return Math.abs((a.left + a.width / 2) - (b.left + b.width / 2));
    }, text);
}

test('"Ingen grupper endnu" står midt på siden', async ({ page }) => {
    await createClass(page);
    await goToGroups(page);
    await closeRecipe(page);
    expect(await offCenter(page, 'Ingen grupper endnu')).toBeLessThan(4);
});

test('"Ingen matrixgrupper endnu" står midt på siden', async ({ page }) => {
    await createClass(page);
    await goToGroups(page);
    await generateGroups(page);
    await goToMatrix(page);
    await closeRecipe(page);
    expect(await offCenter(page, 'Ingen matrixgrupper endnu')).toBeLessThan(4);
});
