import { test, expect, type Page } from '@playwright/test';
import { createClass, createClassAndGoToGroups, generateGroups, goToMatrix, openRecipe } from './helpers';

/**
 * Et tip, der ikke gælder længere, må ikke blive stående (635. gennemsyn).
 *
 * tooltip.js flytter `title` over i `data-tooltip`. Fjerner Vue så titlen
 * (`:title="… : undefined"` eller `null`), var der ingen `title` tilbage at
 * se, og det gamle tip blev ved med at komme frem.
 */
const tip = (page: Page) => page.locator('#global-tooltip');
/** Tippet, når det står fremme med netop denne tekst. Et skjult tip beholder sin gamle tekst. */
const shownTip = (page: Page, text: string) => page.locator('#global-tooltip.visible').filter({ hasText: text });

test('en regel arver ikke tippet "Virker ikke i matrix-runden" fra den, der slettes', async ({ page }) => {
    await createClassAndGoToGroups(page);
    await generateGroups(page);
    await goToMatrix(page);
    // En matrix-Opdel kan kun komme fra ældre data; opskriften tilbyder den ikke.
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        cls.matrixRules = [{ type: 'aggregate', column: 'Køn' }, { type: 'distribute', column: 'Køn' }];
    });
    const dialog = await openRecipe(page);
    const lines = dialog.locator('.recipe__line--rule');
    await expect(lines).toHaveCount(2);
    const first = lines.first();
    await expect(first).toHaveClass(/is-ignored/);
    await first.locator('.recipe__no').hover();
    await expect(shownTip(page, 'Virker ikke i matrix-runden')).toHaveCount(1);

    await first.locator('[data-tool="remove"]').click();
    await expect(lines).toHaveCount(1);
    await expect(lines.first()).not.toHaveClass(/is-ignored/);

    await page.mouse.move(2, 2);
    await lines.first().locator('.recipe__no').hover();
    await page.waitForTimeout(150);
    await expect(shownTip(page, 'Virker ikke i matrix-runden')).toHaveCount(0);
    await expect(lines.first()).not.toHaveAttribute('data-tooltip', /Virker ikke/);
});

test('en værdi i Kategorisér siger ikke "allerede valgt", når den er ledig igen', async ({ page }) => {
    await createClass(page, 'Tip E2E', 'Navn\tSnit\nAnna\t7\nBob\t7\nClara\t2\nDavid\t2');
    await page.locator('#cat-btn').click();
    await page.locator('#kat-kilde').selectOption('Snit');
    await page.locator('.btn.dashed').click();
    const chosen = page.locator('.mapping-row').nth(0).locator('.value-chip').first();
    const other = page.locator('.mapping-row').nth(1).locator('.value-chip').first();
    await chosen.click();
    await expect(other).toBeDisabled();
    // Browserne er ikke enige om musen over en slået fra-knap, så hændelsen sendes selv.
    await other.dispatchEvent('mouseover');
    await expect(tip(page)).toHaveText(/er allerede valgt i en anden regel/);

    await chosen.click();
    await expect(other).toBeEnabled();
    await expect(tip(page)).not.toHaveClass(/visible/);
    await other.hover();
    await page.waitForTimeout(150);
    await expect(tip(page)).not.toHaveClass(/visible/);

    // Titlen kan komme igen.
    await chosen.click();
    await other.dispatchEvent('mouseover');
    await expect(tip(page)).toHaveText(/er allerede valgt i en anden regel/);
    await expect(tip(page)).toHaveClass(/visible/);
});
