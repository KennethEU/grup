import { test, expect, Page } from '@playwright/test';
import { createClassAndGoToGroups, generateGroups, openSaveSession } from './helpers';

// (319. gennemsyn), 10/12 2026: Gem session og Omdøb i Historik med fuldt lager.
//
// Før gav et afvist gem to røde beskeder: den almene "lagerplads er fuld"
// og Historiks egen, fordi teksterne er forskellige og ikke slås sammen
// (samme fejl som 238 ved Dan grupper). Og et omdøb, hvor listen gik igennem,
// men sessionens indhold blev afvist, lod det nye navn stå i Historik, også
// efter en genindlæsning, mens beskeden sagde, at det ikke var gemt.
// Her fyldes browserens RIGTIGE kvote (ingen falsk setItem).

/** Fyld lageret, så der kun er `room` tegn tilbage. */
async function fillStorage(page: Page, room: number) {
    await page.evaluate((room) => {
        let lo = 0, hi = 6_000_000;
        while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            try { localStorage.setItem('e2e_fyld', 'x'.repeat(mid)); lo = mid; }
            catch { hi = mid; }
        }
        localStorage.setItem('e2e_fyld', 'x'.repeat(Math.max(0, lo - room)));
    }, room);
}

async function saveSession(page: Page, name: string) {
    await openSaveSession(page);
    const dialog = page.locator('.modal-overlay');
    await dialog.locator('#gs-navn').fill(name);
    await dialog.getByRole('button', { name: 'Gem session', exact: true }).click();
}

const sessionKeys = (page: Page) => page.evaluate(() =>
    Object.keys(localStorage).filter(k => k.startsWith('grupdk_session_')).length);

test('Gem session med fuldt lager: én rød besked, og intet i Historik', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Fuldt gem');
    await generateGroups(page);
    await fillStorage(page, 20);

    await saveSession(page, 'Mandag');
    await expect(page.locator('.toast.error', { hasText: 'Kunne ikke gemme sessionen' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(1);
    await expect(page.locator('.toast.success')).toHaveCount(0);
    expect(await sessionKeys(page)).toBe(0);
});

test('Omdøb, hvor kun listen er plads til: det gamle navn står, og én rød besked', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Fuldt omdøb');
    await generateGroups(page);
    await saveSession(page, 'Mandag');
    await expect(page.locator('.toast.success', { hasText: 'Session "Mandag" gemt' })).toBeVisible();
    await page.locator('.toast.success').evaluateAll(els => els.forEach(e => e.remove()));

    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('button', { name: 'Omdøb Mandag', exact: true }).click();
    const prompt = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Omdøb session' });
    await expect(prompt).toBeVisible();

    // Det nye navn er 200 tegn længere. Listen og indholdet vokser hver med
    // 200, og der er plads til 300: listen går igennem, indholdet afvises.
    const longName = 'Mandag ' + 'a'.repeat(200);
    await fillStorage(page, 300);
    await prompt.locator('input').fill(longName);
    await prompt.getByRole('button', { name: 'Omdøb', exact: true }).click();

    await expect(page.locator('.toast.error', { hasText: 'Kunne ikke gemme det nye navn' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(1);
    const rows = page.locator('#history-list-view .history-item-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Mandag');
    await expect(rows.first()).not.toContainText('aaaa');

    // Også efter en genindlæsning.
    await page.evaluate(() => localStorage.removeItem('e2e_fyld'));
    await page.reload();
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).not.toContainText('aaaa');
});
