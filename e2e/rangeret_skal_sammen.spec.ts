import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, openRecipe, setGroupSize } from './helpers';

// 502. gennemsyn (18/12 2026): Ensartede på en rangeret kolonne er opfyldt,
// når ingen i gruppen er mere end ét trin fra hinanden (426.). Advarslen før
// kørslen advarede alligevel om et Skal sammen-par Lav og Middel, som aldrig
// gør en gruppe rød. Nu bruger advarslen samme grænse og samme ord som noten
// efter kørslen.
const CSV =
    'Navn\tNiveau\n' +
    'Anna\tLav\nBo\tMiddel\nCarl\tHøj\nDorte\tLav\n' +
    'Emil\tMiddel\nFrida\tHøj\nGustav\tLav\nHanne\tMiddel\n' +
    'Ida\tHøj\nJens\tLav\nKaren\tMiddel\nLars\tHøj';

async function setup(page: Page, pair: [string, string]) {
    await createClass(page, 'Rangeret sammen', CSV);
    await goToGroups(page);
    await page.evaluate((names) => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.columnOrders = { Niveau: ['Lav', 'Middel', 'Høj'] };
        cls.rules = [{ type: 'minimizediff', column: 'Niveau', value: '' }];
        cls.togetherGroups = [{ ids: names.map(id), timestamp: 1 }];
    }, pair);
    await setGroupSize(page, 2);
}

test('et par ét trin fra hinanden: ingen advarsel, og Ensartede er opfyldt', async ({ page }) => {
    await setup(page, ['Anna', 'Bo']);
    const dialog = await openRecipe(page);
    await page.waitForTimeout(800);
    await expect(dialog.locator('.gh-hint').filter({ hasText: 'skal sammen' })).toHaveCount(0);
    await generateGroups(page);
    await expect(page.locator('.gh-hint').filter({ hasText: 'trin fra hinanden' })).toHaveCount(0);
});

test('et par to trin fra hinanden: advarslen før, noten efter, og aldrig begge', async ({ page }) => {
    await setup(page, ['Anna', 'Carl']);
    const dialog = await openRecipe(page);
    const before = dialog.locator('.gh-hint').filter({ hasText: 'skal sammen, men er mere end ét trin fra hinanden' });
    await expect(before).toContainText('Ensartede på "Niveau": Anna og Carl skal sammen');
    await expect(before).not.toContainText('kan begrænse fordelingen');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await generateGroups(page);
    // Noten efter kørslen siger det samme med grupperne og navnene, så
    // advarslen før kørslen står ikke ved siden af.
    const after = page.locator('.gh-hint').filter({ hasText: 'Det kommer af et par, der skal være sammen' });
    await expect(after).toHaveCount(1);
    await expect(after).toContainText('mere end ét trin fra hinanden (Anna, Carl)');
    await expect(page.locator('.gh-hint').filter({ hasText: 'så reglen kan ikke opfyldes helt' })).toHaveCount(0);
    // Ændres opskriften, gælder noten ikke længere, og advarslen kommer igen.
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        cls.data.find((s: any) => s.Navn === 'Bo').Niveau = 'Lav';
    });
    await expect(page.locator('.gh-hint').filter({ hasText: 'så reglen kan ikke opfyldes helt' })).toHaveCount(1);
});
