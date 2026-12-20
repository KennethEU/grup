import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, openRecipe, setGroupSize } from './helpers';

// 506. gennemsyn (19/12 2026): Fordel efter kørslen. Fire piger skal sammen,
// og grupperne er på 4 og 5 i en klasse med 7 piger og 7 drenge. Gruppen med
// blokken får for mange piger. Før sagde noten kun "nok det bedste" eller
// "Prøv at danne igen". Nu nævner den eleverne, og hverken advarslen om
// aftalen eller "kan ikke gå helt lige op" står ved siden af.
const GIRLS = ['Asta', 'Bodil', 'Cille', 'Dagny', 'Elna', 'Fie', 'Gry'];
const BOYS = ['Holger', 'Ivar', 'Jep', 'Knud', 'Leif', 'Mads', 'Njal'];
const CSV = 'Navn\tKøn\n'
    + GIRLS.map((n) => `${n}\tPige`).join('\n') + '\n'
    + BOYS.map((n) => `${n}\tDreng`).join('\n');

async function setup(page: Page) {
    await createClass(page, 'Fordel sammen', CSV);
    await goToGroups(page);
    await page.evaluate((names) => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.rules = [{ type: 'distribute', column: 'Køn', value: '' }];
        cls.togetherGroups = [{ ids: names.map(id), timestamp: 1 }];
    }, GIRLS.slice(0, 4));
    await setGroupSize(page, 4);
}

test('Fordel: noten nævner blokken, og advarslen før står ikke ved siden af', async ({ page }) => {
    await setup(page);
    const dialog = await openRecipe(page);
    await expect(dialog.locator('.gh-hint').filter({ hasText: 'deler samme værdi' })).toHaveCount(1);
    await generateGroups(page);
    const after = page.locator('.gh-hint').filter({ hasText: 'Det kommer af elever, der skal være sammen' });
    await expect(after).toHaveCount(1);
    if (process.env.SHOT) { await openRecipe(page); await page.waitForTimeout(1500); await page.screenshot({ path: process.env.SHOT }); }
    await expect(after).toContainText('Fordel på "Køn" går ikke helt op');
    await expect(after).toContainText('flere af samme værdi, end én gruppe skal have (Asta, Bodil, Cille, Dagny)');
    await expect(page.locator('.gh-hint').filter({ hasText: 'deler samme værdi' })).toHaveCount(0);
    await expect(page.locator('.gh-hint').filter({ hasText: 'kan ikke gå helt lige op' })).toHaveCount(0);
});

// Går fordelingen op (6 piger og 6 drenge), siger tjekket intet om Fordel,
// og prøvekørslen regner før dannelsen. Siden 509. gennemsyn ved motoren, at
// blokken mindst koster 4 (fordelBlockMinDeviation i bounds.js), så noten er
// uundgåelig og står som et lille mærke ved reglen, som på en rangeret
// kolonne. Advarslen om aftalen er så den tekst, der nævner eleverne.
test('Fordel: før dannelsen er prøvekørslens note et mærke, og advarslen står', async ({ page }) => {
    const girls = GIRLS.slice(0, 6);
    const boys = BOYS.slice(0, 6);
    await createClass(page, 'Fordel lige op', 'Navn\tKøn\n'
        + girls.map((n) => `${n}\tPige`).join('\n') + '\n' + boys.map((n) => `${n}\tDreng`).join('\n'));
    await goToGroups(page);
    await page.evaluate((names) => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.rules = [{ type: 'distribute', column: 'Køn', value: '' }];
        cls.togetherGroups = [{ ids: names.map(id), timestamp: 1 }];
    }, girls.slice(0, 3));
    await setGroupSize(page, 4);
    const dialog = await openRecipe(page);
    await expect(dialog.locator('.recipe__rulenote')).toHaveCount(1, { timeout: 15000 });
    if (process.env.SHOT2) { await page.waitForTimeout(1000); await page.screenshot({ path: process.env.SHOT2 }); }
    await expect(dialog.locator('.gh-hint').filter({ hasText: 'Det kommer af elever, der skal være sammen' })).toHaveCount(0);
    await expect(dialog.locator('.gh-hint').filter({ hasText: 'deler samme værdi' })).toHaveCount(1);
    await expect(dialog.locator('.gh-hint').filter({ hasText: 'deler samme værdi' })).toContainText('Asta, Bodil og Cille');
});

// Modstykket: på en rangeret kolonne er prøvekørslens note uundgåelig og står
// kun som et lille mærke ved reglen. Så skal advarslen blive stående som tekst,
// også når prøvekørslen er færdig.
test('rangeret: advarslen bliver stående, når prøvekørslens note er et mærke ved reglen', async ({ page }) => {
    await createClass(page, 'Rangeret prøve', 'Navn\tNiveau\n'
        + 'Asta\tLav\nBodil\tMiddel\nCille\tHøj\nDagny\tLav\nElna\tMiddel\nFie\tHøj\n'
        + 'Holger\tLav\nIvar\tMiddel\nJep\tHøj\nKnud\tLav\nLeif\tMiddel\nMads\tHøj');
    await goToGroups(page);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.columnOrders = { Niveau: ['Lav', 'Middel', 'Høj'] };
        cls.rules = [{ type: 'minimizediff', column: 'Niveau', value: '' }];
        cls.togetherGroups = [{ ids: ['Asta', 'Cille'].map(id), timestamp: 1 }];
    });
    await setGroupSize(page, 2);
    const dialog = await openRecipe(page);
    await expect(dialog.locator('.recipe__rulenote')).toHaveCount(1, { timeout: 15000 });
    await expect(dialog.locator('.gh-hint').filter({ hasText: 'Asta og Cille skal sammen, men er mere end ét trin' })).toHaveCount(1);
});
