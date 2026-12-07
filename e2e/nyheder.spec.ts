import { test, expect } from '@playwright/test';
import { gotoAppReady } from './helpers';

/**
 * Nyheder: kun nye funktioner (Kenneth 7/12 2026).
 *
 * Før stod rettelserne også i listen med et filter "Alt / Kun nye
 * funktioner". Nu står kun funktionerne, og filteret er væk.
 *
 * ALLE opslag sker INDE i <dialog>, aldrig med page.getByText() på hele
 * siden: nyhedsteksterne citerer selve brugerfladen, så en global
 * tekstsøgning rammer nyheden i stedet for knappen.
 */

async function openNews(page) {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Nyheder' }).click();
    const dialog = page.locator('dialog.news-dialog');
    await expect(dialog).toBeVisible({ timeout: 10000 });
    return dialog;
}

test('Nyheder viser kun nye funktioner og har intet filter', async ({ page }) => {
    const dialog = await openNews(page);
    await expect(dialog.getByRole('heading', { name: 'Nyheder' })).toBeVisible();
    // Ingen filterknapper og ingen rettelser.
    await expect(dialog.getByRole('button', { name: 'Kun nye funktioner' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Alt' })).toHaveCount(0);
    const titles = await dialog.locator('.news-entry h3').allTextContents();
    expect(titles.length).toBeGreaterThan(20);
    expect(titles.filter(t => /rettelser?\b/i.test(t))).toEqual([]);
    // Den ældste nyhed er en af de vigtige funktioner fra foråret.
    expect(titles[titles.length - 1]).toBe('Emner for hele klassen');
});

test('et gammelt filtervalg i lageret bliver slettet', async ({ page }) => {
    await gotoAppReady(page);
    await page.evaluate(() => localStorage.setItem('grupdk_news_filter', 'features'));
    await gotoAppReady(page);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('grupdk_news_filter'))).toBeNull();
});
