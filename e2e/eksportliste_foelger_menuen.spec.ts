import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// Listen under Import & backup, Eksportér, følger klassemenuen i topbjælken
// (631. gennemsyn, 24/12 2026). Før stod en klasse, læreren slettede eller
// omdøbte i menuen, uændret i listen, og den næste backup fejlede på den
// slettede klasse. En anden fane gav derimod besked. Sletningen prøves i
// backup_integrity.spec.ts. Navnene er opdigtede.

const names = (page: Page) => page.locator('.export-container .class-item .class-name');

async function openExport(page: Page) {
    await gotoAppReady(page);
    await page.waitForFunction(() => (window as any).appDebug?.classStore !== undefined);
    await page.evaluate(() => {
        const cs = (window as any).appDebug.classStore;
        for (const n of ['Klasse Dd', 'Klasse Bb', 'Klasse Cc']) cs.createClass(n, 'Navn\nAnne Lund\nBo Krog\n', true);
    });
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await expect(names(page)).toHaveText(['Klasse Bb', 'Klasse Cc', 'Klasse Dd']);
}

/** Klassens række i menuen i topbjælken (ikke i eksportlisten). */
async function menuRow(page: Page, name: string) {
    await page.locator('.class-trigger').click();
    return page.locator('.glass-dropdown .class-item').filter({ hasText: name });
}

test('en klasse omdøbt i menuen får sit nye navn i listen og beholder sit fravalg', async ({ page }) => {
    await openExport(page);
    await page.getByRole('checkbox', { name: 'Klasse Bb', exact: true }).uncheck();
    const row = await menuRow(page, 'Klasse Bb');
    await row.hover();
    await row.locator('button').nth(1).click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('Klasse Zz');
    await page.getByRole('button', { name: 'Omdøb', exact: true }).click();

    await expect(names(page)).toHaveText(['Klasse Cc', 'Klasse Dd', 'Klasse Zz']);
    await expect(page.getByRole('checkbox', { name: 'Klasse Zz', exact: true })).not.toBeChecked();
});

test('slettes den åbne klasse i menuen, viser Eksportér kun resten med det samme', async ({ page }) => {
    await openExport(page);
    const open = 'Klasse Dd';
    await expect(page.locator('.class-trigger')).toContainText(open);
    const row = await menuRow(page, open);
    await row.hover();
    await row.locator('button').last().click();
    await page.getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(page.locator('.class-trigger')).not.toContainText(open);
    // Siden bliver stående (634.), så listen skal selv følge med (642.).
    await expect(names(page)).toHaveText(['Klasse Bb', 'Klasse Cc']);
    await expect(page.getByRole('heading', { name: 'Vælg klasser (2)' })).toBeVisible();
});
