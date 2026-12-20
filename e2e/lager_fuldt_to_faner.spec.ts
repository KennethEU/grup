import { test, expect, Page } from '@playwright/test';
import { createClass, closeRecipe, gotoAppReady } from './helpers';

// (507. gennemsyn) Lageret er fuldt i fane A, og læreren gør plads ved at
// slette en anden klasse i fane B. Sletningen i fanen selv prøver det afviste
// gem igen (retryFailedSave). I fane A stod den røde "det seneste kunne ikke
// gemmes" før, til næste ændring eller et klasseskift, selv om der nu var
// plads. Nu prøver fane A igen, når klasselisten ændres i den anden fane.

const CSV = 'Navn\nAnna\nBo\nCarl\nDitte\n';

/** Fast kvote på det, der står nu (som i lager_fuldt_klasser.spec.ts). */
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

test('En klasse slettet i en anden fane: det afviste gem i denne fane gemmes nu', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, 'Fuld p', CSV);
    await closeRecipe(tabA);
    await tabA.locator('.class-trigger').click();
    await tabA.locator('.glass-dropdown .add-btn').click();
    await tabA.locator('.modal-overlay input[type="text"]').first().fill('Fuld q');
    await tabA.getByRole('button', { name: /^Opret$/ }).click();
    await expect(tabA.locator('.class-trigger')).toContainText('Fuld q', { timeout: 30000 });
    await closeRecipe(tabA);

    const storedRows = () => tabA.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const cls = classes.find((c: any) => c.name === 'Fuld q');
        return cls?.content?.data?.length ?? -1;
    });
    expect(await storedRows()).toBe(0);

    // Fane B åbnes på samme klasse (kun til at se) før kvoten i fane A.
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('Fuld q', { timeout: 30000 });

    await tabA.bringToFront();
    await fixQuota(tabA);
    await tabA.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
    await tabA.locator('#add-row-btn').click();
    await expect(tabA.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await tabA.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await tabA.waitForTimeout(1500);
    expect(await storedRows()).toBe(0);

    // Læreren sletter en klasse i fane B.
    await tabB.bringToFront();
    await tabB.locator('.class-trigger').click();
    const row = tabB.locator('.class-list .class-item').filter({ hasText: 'Fuld p' }).first();
    await row.hover();
    await row.locator('.delete-btn').click();
    await tabB.getByRole('dialog').getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(tabB.locator('.class-list .class-item').filter({ hasText: 'Fuld p' })).toHaveCount(0);

    // Fane A gemmer uden en ny ændring og siger det.
    await tabA.bringToFront();
    await expect.poll(storedRows).toBe(1);
    await expect(tabA.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toHaveCount(0);
    await expect(tabA.locator('.toast.success', { hasText: 'er gemt nu' })).toBeVisible();
});

// (512. gennemsyn) Samme, men pladsen kommer fra en session, der slettes i
// den anden fane (Historik, også "Slet de valgte"). Den nøgle er ikke
// klasselisten, så fane A prøvede ikke igen. Sletningen sker her direkte i
// lageret (samme storage-hændelse som deleteSessionPayload i Historik).
test('En session slettet i en anden fane: det afviste gem i denne fane gemmes nu', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, 'Fuld s', CSV);
    await closeRecipe(tabA);

    const storedRows = () => tabA.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const cls = classes.find((c: any) => c.name === 'Fuld s');
        return cls?.content?.data?.length ?? -1;
    });
    expect(await storedRows()).toBe(4);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('Fuld s', { timeout: 30000 });

    // En gammel session, skrevet efter fane B's oprydning ved opstarten.
    await tabA.bringToFront();
    await tabA.evaluate(() => localStorage.setItem('grupdk_session_e2e512', 'x'.repeat(2000)));
    await fixQuota(tabA);
    await tabA.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
    await tabA.locator('#add-row-btn').click();
    await expect(tabA.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await tabA.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await tabA.waitForTimeout(1500);
    expect(await storedRows()).toBe(4);

    await tabB.bringToFront();
    await tabB.evaluate(() => localStorage.removeItem('grupdk_session_e2e512'));

    await tabA.bringToFront();
    await expect.poll(storedRows).toBe(5);
    await expect(tabA.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toHaveCount(0);
    await expect(tabA.locator('.toast.success', { hasText: 'er gemt nu' })).toBeVisible();
});
