import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

/**
 * En visning eller fane, appen ikke kender, i sessionStorage.
 *
 * sessionStorage hører til fanen og overlever en genindlæsning, også den
 * første efter en deploy. Har en ældre udgave gemt en visning eller en fane,
 * som den nye udgave ikke har (omdøbt eller fjernet), skal læreren lande på
 * klassen med Elevliste markeret, ikke på Oversigt uden en markeret fane
 * (232 og 230, 186. gennemsyn).
 */
test('genindlæsning med en ukendt visning og fane lander på Elevliste', async ({ page }) => {
    await createClass(page, '2a Ukendt Visning');
    await page.evaluate(() => {
        sessionStorage.setItem('grupdk_nav_view', 'backup');
        sessionStorage.setItem('grupdk_class_tab', 'roster');
    });
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass?.filename, null, { timeout: 30000 });

    expect(await page.evaluate(() => (window as any).appDebug.state.navView)).toBe('class');
    expect(await page.evaluate(() => (window as any).appDebug.state.classViewTab)).toBe('students');
    await expect(page.locator('.nav-tab[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('.nav-tab[aria-current="page"]')).toContainText('Elevliste');
    await expect(page.locator('#table-container tbody tr').first()).toBeVisible();
});
