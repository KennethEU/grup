import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// 645. (Kenneths ja 25/12 2026): på en bærbar lå "Opret klasse" under kanten,
// når listen var sat ind. Nu står knappen fast nederst, men kun når udsnittet
// ikke har noget, læreren skal se efter.
test.use({ viewport: { width: 1366, height: 660 } });

const LIST = 'Navn\tKøn\tKarakter\n' + Array.from({ length: 28 }, (_, i) => `Elev Prøve${String.fromCharCode(65 + i % 26)}${i}\t${i % 2 ? 'K' : 'M'}\t7`).join('\n');

async function paste(page: Page, text: string) {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.locator('textarea:visible').first().fill(text);
    await expect(page.locator('.paste-preview')).toBeVisible();
}

// Er knappen helt inde på skærmen, og er det den, musen rammer?
const reachable = (page: Page) => page.getByRole('button', { name: 'Opret klasse' }).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.bottom <= window.innerHeight && r.top >= 0 && (hit === el || el.contains(hit));
});

test('knappen er på skærmen, når listen er sat ind, og klassen kan oprettes uden at rulle', async ({ page }) => {
    await paste(page, LIST);
    await expect.poll(() => reachable(page)).toBe(true);
    // Udsnittet må ikke skinne igennem.
    const background = await page.locator('.bottom-actions').evaluate(el => getComputedStyle(el).backgroundColor);
    expect(background).not.toMatch(/transparent|\/ 0\)|, 0\)$/);
    // Mangler navnet, ruller feltet frem som før.
    await page.getByRole('button', { name: 'Opret klasse' }).click();
    await expect(page.locator('.error-msg--field')).toBeInViewport();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('Synlig knap');
    await expect.poll(() => reachable(page)).toBe(true);
    await page.getByRole('button', { name: 'Opret klasse' }).click();
    await expect(page.locator('tbody').getByText('Elev PrøveA0')).toBeVisible({ timeout: 30000 });
});

test('rullet helt ned står knappen under udsnittet og dækker ingenting', async ({ page }) => {
    await paste(page, LIST);
    await page.locator('.paste-preview__hint').scrollIntoViewIfNeeded();
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, 3000);
    await expect.poll(() => page.evaluate(() => {
        const hint = document.querySelector('.paste-preview')!.getBoundingClientRect();
        const bar = document.querySelector('.bottom-actions')!.getBoundingClientRect();
        return bar.top >= hint.bottom - 1;
    })).toBe(true);
    expect(await reachable(page)).toBe(true);
});

for (const [title, text] of [
    ['en advarsel', LIST + '\nElev Uden\tK\t7,5\t8\t9'],
    ['to elever med samme navn', LIST + '\nElev PrøveA0\tK\t7'],
    ['en linje, importen har sprunget over', 'Klasseliste 2x\n' + LIST],
] as const) {
    test(`med ${title} står knappen under udsnittet som før`, async ({ page }) => {
        await paste(page, text);
        await expect(page.locator('.bottom-actions')).toHaveCSS('position', 'static');
        expect(await reachable(page)).toBe(false);
    });
}
