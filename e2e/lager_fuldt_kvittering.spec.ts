import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// (524. gennemsyn), 19/12 2026: ni steder i elevlisten (Gem kolonne,
// Kategorisér, Ranger, Kolonnernes rækkefølge, Korte navne og fortryd af en
// regel, en rangering og en aftale) kvitterede grønt, mens gemmet af klassen
// viste den røde besked om fuldt lager. Efter en genindlæsning var ændringen
// væk. Nu venter de på lagerets svar (saveAndConfirm i classActions.js).
// Her prøves ét af dem: Kolonnernes rækkefølge.

/** Lageret afviser kun klasselisten, som når den er den nøgle, der vokser. */
async function rejectClassWrites(page: Page) {
    await page.evaluate(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
            if (this === localStorage && key === 'grupdk_classes') {
                throw new DOMException('Kvoten er fuld (e2e)', 'QuotaExceededError');
            }
            return original.call(this, key, value);
        };
    });
}

async function moveGradeUp(page: Page) {
    await page.locator('#col-layout-btn').click();
    await expect(page.locator('.modal-overlay')).toBeVisible();
    await page.getByRole('button', { name: 'Flyt Karakter op' }).click();
    await page.getByRole('button', { name: 'Gem rækkefølge' }).click();
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
}

test('Kolonnernes rækkefølge, og klassen kan ikke gemmes: kun den røde besked', async ({ page }) => {
    await createClass(page, 'Rækkefølge fuldt');
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await rejectClassWrites(page);
    await moveGradeUp(page);

    await expect(page.locator('.toast.error').first()).toBeVisible();
    // Kvitteringen venter på et løfte. Giv den tid til at nå frem, hvis den
    // kom, og tæl så én gang (se lager_fuldt_hent_koersel.spec.ts).
    await page.waitForTimeout(500);
    expect(await page.locator('.toast.success').count()).toBe(0);
});

test('Kolonnernes rækkefølge med plads: grøn kvittering som før', async ({ page }) => {
    await createClass(page, 'Rækkefølge plads');
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await moveGradeUp(page);

    await expect(page.locator('.toast.success', { hasText: 'Kolonnerne står nu i rækkefølgen' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(0);
});

// (526. gennemsyn): "Meld fraværende" i et gruppekort kvitterede grønt, mens
// klassens gem viste den røde besked. Efter en genindlæsning stod eleven som
// til stede igen. Nu venter kvitteringen på lagerets svar (excludeMember).
async function excludeFirstMember(page: Page) {
    const member = page.locator('.group-card').nth(0).locator('li').first();
    await member.click();
    await page.getByRole('button', { name: 'Meld fraværende' }).click();
}

test('Meld fraværende, og klassen kan ikke gemmes: kun den røde besked', async ({ page }) => {
    await createClass(page, 'Fravær fuldt');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await rejectClassWrites(page);
    await excludeFirstMember(page);

    await expect(page.locator('.toast.error').first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.locator('.toast.success').count()).toBe(0);
});

test('Meld fraværende med plads: grøn kvittering som før', async ({ page }) => {
    await createClass(page, 'Fravær plads');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await excludeFirstMember(page);

    await expect(page.locator('.toast.success', { hasText: 'er meldt fraværende og taget ud af gruppen' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(0);
});
