import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, stepGroupSize } from './helpers';

// (522. gennemsyn), 19/12 2026: kørselsmenuens "Ja, tag alt med" gemmer også
// klassen, for den får kørslens regler og indstillinger. Klassen er den
// største nøgle og kan blive afvist, mens grupperne gemmes. Før stod
// "Kørslen er hentet frem, også …" grønt under den røde besked om fuldt
// lager, og indstillingerne var væk efter en genindlæsning. Nu venter den
// grønne kvittering på klassens gem (som Gendan grupper i 520.).

/** Navnene i første gruppekort (uden kort på vej ud). */
async function group1(page: Page): Promise<string[]> {
    return await page.locator('.group-card:not(.group-list-leave-active)').first()
        .locator('.group-members-list > li:not(.list-leave-active) .member-name-text').allTextContents();
}

/** To forskellige kørsler: størrelsen ændres imellem. */
async function twoRuns(page: Page) {
    await generateGroups(page);
    const firstRun = await group1(page);
    await stepGroupSize(page, 1);
    await generateGroups(page);
    await expect.poll(async () => (await group1(page)).join(','), { timeout: 90000 })
        .not.toBe(firstRun.join(','));
    // Den nye størrelse gemmes efter to ventetider (opskriften og
    // GroupsTab). Først når den står i lageret, er "tag alt med" en
    // ændring af klassen, der skal gemmes.
    await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content?.settings?.groupTarget))
        .toBe(5);
}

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

async function takeAllFromRun(page: Page) {
    await page.locator('.run-history-anchor .action-pill').click();
    await expect(page.locator('.run-menu')).toBeVisible({ timeout: 5000 });
    await page.locator('.run-menu .chip').nth(1).click();
    await expect(page.locator('.confirm-box')).toBeVisible();
    await page.getByRole('button', { name: /Ja, tag alt med/ }).click();
    await expect(page.locator('.run-menu')).toBeHidden();
}

test('"Ja, tag alt med", og klassen kan ikke gemmes: kun den røde besked', async ({ page }) => {
    await createClass(page, 'Kørsel fuldt');
    await goToGroups(page);
    await twoRuns(page);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await rejectClassWrites(page);
    await takeAllFromRun(page);

    await expect(page.locator('.toast.error').first()).toBeVisible();
    // Kvitteringen venter på et løfte. Giv den tid til at nå frem, hvis den
    // kom, og tæl så én gang: toHaveCount(0) prøver igen i 5 sekunder, og så
    // er en grøn besked (5 sekunder) udløbet, og testen bestod uden rettelsen.
    await page.waitForTimeout(500);
    expect(await page.locator('.toast.success').count()).toBe(0);
});

test('"Ja, tag alt med" med plads: grøn kvittering som før', async ({ page }) => {
    await createClass(page, 'Kørsel plads');
    await goToGroups(page);
    await twoRuns(page);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await takeAllFromRun(page);

    await expect(page.locator('.toast.success', { hasText: 'Kørslen er hentet frem, også' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(0);
});
