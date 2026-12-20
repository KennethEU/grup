import { test, expect } from '@playwright/test';
import { createClass, goToGroups } from './helpers';

// 514. gennemsyn: efter Tilbage fra Grupper til Elevliste åbnede F5 Grupper,
// fordi Tilbage ikke skrev den nye fane i sessionStorage, som genindlæsningen
// læser (selectClass i useClasses.js).
test('F5 efter Tilbage bliver på den fane, Tilbage landede på', async ({ page }) => {
    await createClass(page, 'Tilbage og F5');
    await goToGroups(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('.nav-tab.active')).toContainText('Grupper');

    await page.goBack();
    await expect(page.locator('.nav-tab.active')).toContainText('Elevliste');

    await page.reload();
    await expect(page.locator('.nav-tab.active')).toContainText('Elevliste', { timeout: 30000 });
});
