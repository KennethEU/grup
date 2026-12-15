import { test, expect, Page } from '@playwright/test';
import { addTopics, closeRecipe, createClassAndGoToGroups, generateGroups, openSaveSession } from './helpers';

// (319. gennemsyn), 10/12 2026: Gem session og Omdøb i Historik med fuldt lager.
//
// Før gav et afvist gem to røde beskeder: den almene "lagerplads er fuld"
// og Historiks egen, fordi teksterne er forskellige og ikke slås sammen
// (samme fejl som 238 ved Dan grupper). Og et omdøb, hvor listen gik igennem,
// men sessionens indhold blev afvist, lod det nye navn stå i Historik, også
// efter en genindlæsning, mens beskeden sagde, at det ikke var gemt.
// Her fyldes browserens RIGTIGE kvote (ingen falsk setItem), undtagen i den
// sidste test (324. gennemsyn), der bruger en fast kvote. Se dens kommentar.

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

// (324. gennemsyn), 10/12 2026: en ændring i klassen, der ikke kunne gemmes,
// fordi lageret var fuldt, gemmes, når læreren sletter en session i Historik.
// Før lå den kun i hukommelsen, til næste ændring i klassen, og et
// klasseskift inden da tabte den.
test('Slet en session med fuldt lager: det, der ikke kunne gemmes, gemmes nu', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Fuldt slet');
    await generateGroups(page);
    await saveSession(page, 'Mandag');
    await expect(page.locator('.toast.success', { hasText: 'Session "Mandag" gemt' })).toBeVisible();
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    // Fuldt lager som en fast kvote på det, der står nu: en skrivning, der
    // gør lageret større, afvises, og en, der gør det mindre, går igennem.
    // Sådan regner browserne, og sletningen kan så gå igennem.
    await page.evaluate(() => {
        const size = () => {
            let total = 0;
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i)!;
                total += k.length + (localStorage.getItem(k) || '').length;
            }
            return total;
        };
        const limit = size();
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
            if (this === localStorage) {
                const old = localStorage.getItem(key);
                const after = size() - (old === null ? 0 : key.length + old.length)
                    + key.length + String(value).length;
                if (after > limit) {
                    throw new DOMException('Kvoten er fuld (e2e)', 'QuotaExceededError');
                }
            }
            return original.call(this, key, value);
        };
    });

    const storedTopics = () => page.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        return classes.find((c: any) => c.name === 'Fuldt slet')?.content?.topics ?? null;
    });

    // Et nyt emne i opskriften: klassen vokser, og gemmet afvises.
    await addTopics(page, ['Alfa']);
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await closeRecipe(page);
    await page.waitForTimeout(1500);
    expect(await storedTopics()).toEqual([]);

    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('button', { name: 'Slet Mandag', exact: true }).click();
    const dialog = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet session' });
    await dialog.getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(page.locator('#history-list-view .history-item-row')).toHaveCount(0);

    await expect.poll(storedTopics).toEqual(['Alfa']);
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toHaveCount(0);
    await expect(page.locator('.toast.success', { hasText: 'er gemt nu' })).toBeVisible();
});

// 386. gennemsyn: session nummer 51 lugede den ældste ud uden et ord.
test('Gem nummer 51: kvitteringen nævner den session, der blev slettet', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Loftet');
    await generateGroups(page);
    await saveSession(page, 'Første');
    await expect(page.locator('.toast.success', { hasText: 'Session "Første" gemt' })).toBeVisible();
    await page.locator('.toast.success').evaluateAll(els => els.forEach(e => e.remove()));

    // 49 ældre sessioner ved siden af, så listen har 50. "Uge 1" er ældst.
    await page.evaluate(() => {
        const key = Object.keys(localStorage).find(k => k.startsWith('grupdk_history_'))!;
        const list = JSON.parse(localStorage.getItem(key)!);
        for (let i = 0; i < 49; i++) {
            const id = `e2e-old-${i}`;
            const date = new Date(Date.now() - (60 - i) * 3600 * 1000).toISOString();
            const entry = { id, date, name: `Uge ${i + 1}`, type: 'STANDARD_ONLY', stats: { groupCount: 1, matrixCount: 0 } };
            list.push(entry);
            localStorage.setItem(`grupdk_session_${id}`, JSON.stringify({ ...entry, groups: [] }));
        }
        localStorage.setItem(key, JSON.stringify(list));
    });

    await saveSession(page, 'Nummer 51');
    await expect(page.locator('.toast.success', {
        hasText: 'Den ældste session, "Uge 1", er slettet, fordi Historik højst gemmer 50 sessioner',
    })).toBeVisible();
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    const rows = page.locator('#history-list-view .history-item-row');
    await expect(rows).toHaveCount(50);
    await expect(page.locator('#history-list-view .cell-name').getByText('Uge 1', { exact: true })).toHaveCount(0);
    await expect(page.locator('#history-list-view .cell-name').getByText('Uge 2', { exact: true })).toHaveCount(1);
    expect(await page.evaluate(() => localStorage.getItem('grupdk_session_e2e-old-0'))).toBeNull();
});
