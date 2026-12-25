import { test, expect, Page } from '@playwright/test';
import { createClass } from './helpers';

// 600. (Kenneths ja 25/12 2026): et klik på en klasse i menuen, mens Hjælp,
// Pædagogisk guide eller Privatliv er åben, skiftede kun navnet i topbjælken.
// Nu vises klassen. Import & backup bliver: dér kan en indsat liste stå.

const CSV = 'Navn\tKøn\nAnna\tK\nBo\tM\nCarl\tM\nDorte\tK';

async function pick(page: Page, name: string) {
    await page.locator('.class-trigger').click();
    await page.locator('.class-list .class-item button.name').filter({ hasText: name }).first().click();
    await expect(page.locator('.glass-dropdown')).toHaveCount(0);
}
// createClass() starter på forsiden uden klasser, så klasse nummer to laves her.
async function createSecondClass(page: Page, name: string) {
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill(name);
    await page.locator('textarea:visible').first().fill(CSV);
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('.class-trigger')).toContainText(name);
}
const view = (page: Page) => page.evaluate(() => {
    const s = (window as any).appDebug.state;
    return [s.navView, s.classViewTab, s.currentClass?.name];
});

test('fra Hjælp, guiden og Privatliv åbner klassen på den fane, der sidst var åben', async ({ page }) => {
    await createClass(page, '1a Hjælp', CSV);
    await createSecondClass(page, '1b Hjælp');
    // Historik: på Grupper åbner opskriften som et vindue, når klassen ingen grupper har.
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    for (const [title, nav, name] of [['Om programmet', 'help', '1a Hjælp'], ['Pædagogisk guide', 'edu', '1b Hjælp'], ['Privatliv & GDPR', 'gdpr', '1a Hjælp']]) {
        await page.getByRole('button', { name: title }).click();
        await expect.poll(async () => (await view(page))[0]).toBe(nav);
        await pick(page, name);
        await expect.poll(() => view(page)).toEqual(['class', 'history', name]);
        await expect(page.locator('.nav-tab').filter({ hasText: 'Historik' })).toHaveClass(/active/);
    }
    // Tilbage går til den side, læreren læste, og klassen er stadig valgt.
    await page.goBack();
    await expect.poll(() => view(page)).toEqual(['gdpr', 'history', '1a Hjælp']);

    // Den klasse, der allerede er åben, åbner også. Den læses ikke forfra.
    await page.evaluate(() => { (window as any).appDebug.state.currentClass._mark = true; });
    await pick(page, '1a Hjælp');
    await expect.poll(() => view(page)).toEqual(['class', 'history', '1a Hjælp']);
    expect(await page.evaluate(() => (window as any).appDebug.state.currentClass._mark)).toBe(true);
    // Og en genindlæsning bliver på klassen.
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass, null, { timeout: 30000 });
    await expect.poll(() => view(page)).toEqual(['class', 'history', '1a Hjælp']);
});

test('fra Import & backup bliver læreren, og den indsatte liste står der stadig', async ({ page }) => {
    await createClass(page, '2a Hjælp', CSV);
    await createSecondClass(page, '2b Hjælp');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.locator('textarea:visible').first().fill('Navn\nEva\nFie');
    for (const name of ['2a Hjælp', '2a Hjælp']) {
        await pick(page, name);
        await expect.poll(() => view(page)).toEqual(['import', 'students', name]);
        await expect(page.locator('textarea:visible').first()).toHaveValue('Navn\nEva\nFie');
    }
});
