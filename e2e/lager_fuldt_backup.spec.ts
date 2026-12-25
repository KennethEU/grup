import { test, expect, Page } from '@playwright/test';
import { createClass, closeRecipe } from './helpers';

// (433. gennemsyn), 15/12 2026: en backup, mens lageret er fuldt.
//
// Den røde besked om fuldt lager siger "Eksportér en backup først, hvis du
// vil beholde dem". Backuppen læser klasserne fra lageret. Det, der ikke
// kunne gemmes, står kun i hukommelsen og kom ikke med, og kvitteringen
// sagde alligevel "Backup downloadet!". Nu siger den rødt, at filen ikke har
// de seneste ændringer i den åbne klasse.

/** Fuldt lager som en fast kvote på det, der står nu (se lager_fuldt_klasser). */
async function fixQuota(page: Page) {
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
        (window as any).__releaseQuota = () => { Storage.prototype.setItem = original; };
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
}

/** Fang backup-filen i stedet for at hente den. */
async function catchDownloads(page: Page) {
    await page.evaluate(() => {
        (window as any).__blobs = [];
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return original(b); };
        HTMLAnchorElement.prototype.click = function () {};
    });
}

async function downloadBackup(page: Page) {
    const before = await page.evaluate(() => (window as any).__blobs.length);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__blobs.length),
        { timeout: 15000 }).toBeGreaterThan(before);
    const text = await page.evaluate(async () => (window as any).__blobs.at(-1).text());
    const cls = JSON.parse(text).find((c: any) => c.name === 'Fuld backup');
    return (cls?.content?.data ?? cls?.data ?? []).length;
}

const CSV = 'Navn\nAnna\nBo\nCarl\nDitte\n';

test('Backup med fuldt lager siger, at de seneste ændringer ikke er med', async ({ page }) => {
    await createClass(page, 'Fuld backup', CSV);
    await closeRecipe(page);
    await catchDownloads(page);
    await fixQuota(page);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    // En ny elev: klassen vokser, og gemmet afvises.
    await page.locator('#add-row-btn').click();
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(1500);

    // Læreren gør, som beskeden siger: tager en backup først.
    expect(await downloadBackup(page)).toBe(4);
    const warning = page.locator('.toast.error', { hasText: 'Fuld backup' });
    await expect(warning).toContainText('ikke de seneste ændringer');
    await expect(page.locator('.toast.success', { hasText: 'Backup downloadet' })).toHaveCount(0);
    // Backuppen har Historik med; det har Excel-filerne ikke (585. gennemsyn).
    await expect(warning).not.toContainText('Excel-filerne har ikke');
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
    await page.getByRole('button', { name: /Download Excel-filer/i }).click();
    await expect(warning).toContainText('Excel-filerne har ikke sessionerne med, så tag en backup først');

    // Er der plads igen, gemmes det ventende først, og backuppen er hel.
    await page.evaluate(() => (window as any).__releaseQuota());
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect(page.locator('.toast.success', { hasText: 'Backup downloadet' })).toBeVisible();
    const text = await page.evaluate(async () => (window as any).__blobs.at(-1).text());
    const cls = JSON.parse(text).find((c: any) => c.name === 'Fuld backup');
    expect((cls?.content?.data ?? cls?.data ?? []).length).toBe(5);
    await expect(page.locator('.toast.error', { hasText: 'ikke de seneste ændringer' })).toHaveCount(0);
});
