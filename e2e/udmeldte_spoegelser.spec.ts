import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// Forslag W1 (Kenneth 12/12 2026): en elev, der slettes i elevlisten eller
// forsvinder med "Erstat elevlisten", står videre på gruppekortet med navn og
// spøgelses-mærke, som i Historik. Før stod der "(uden navn)".

const card = (page: any) => page.locator('.group-card:not(.group-list-leave-active)');

test('Slet i elevlisten: eleven står med navn og spøgelse, og Ctrl+Z gør eleven levende igen', async ({ page }) => {
    await createClass(page, 'Spøgelser slet');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('tr').filter({ hasText: 'Bob' }).locator('.delete-row-btn').click();
    await page.locator('.modal-content .actions button', { hasText: /^Slet$/ }).click();
    await expect(page.locator('tr').filter({ hasText: 'Bob' })).toHaveCount(0);
    await goToGroups(page);
    await expect(card(page).filter({ hasText: '(uden navn)' })).toHaveCount(0);
    const bob = card(page).locator('.ghost').filter({ hasText: 'Bob' });
    await expect(bob).toHaveCount(1);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.evaluate(() => (window as any).appDebug.undo());
    await expect(page.locator('tr').filter({ hasText: 'Bob' })).toHaveCount(1);
    await goToGroups(page);
    await expect(card(page).filter({ hasText: 'Bob' })).toHaveCount(1);
    await expect(card(page).locator('.ghost')).toHaveCount(0);
});

test('Erstat elevlisten: de udmeldte står med navn og spøgelse', async ({ page }) => {
    await createClass(page, 'Spøgelser erstat');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const names = ['Anna', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'];
    await page.locator('textarea:visible').first().fill(['Navn', ...names].join('\n'));
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    await goToGroups(page);
    await expect(card(page).filter({ hasText: '(uden navn)' })).toHaveCount(0);
    await expect(card(page).locator('.ghost').filter({ hasText: 'Bob' })).toHaveCount(1);
    // Spøgelset overlever en genindlæsning.
    await page.reload();
    await goToGroups(page);
    await expect(card(page).locator('.ghost').filter({ hasText: 'Bob' })).toHaveCount(1);
});
