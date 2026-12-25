import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize, goToMatrix, openRecipe, clickGenerate } from './helpers';

// 622. gennemsyn: "Vis den brudte" åbnede fanen Undgå hinanden uden at pege på
// aftalen, og bjælken over matrixgrupperne sagde ikke, hvem der var væk.

const CSV = 'Navn\nAnna\nBo\nCarl\nDorte\nEmil\nFrida';

test('Vis de brudte markerer netop de brudte undgåelser, også med en fraværende elev', async ({ page }) => {
    test.setTimeout(120000);
    await createClass(page, 'Brudt undgåelse', CSV);
    // Fem til stede i to grupper: tre undgår hinanden, så én aftale MÅ brydes.
    // Emil og Dorte undgår også hinanden, og det kan holdes.
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (n: string) => cls.data.find((r: any) => r.Navn === n)._rowId;
        cls.data.find((r: any) => r.Navn === 'Frida')._excluded = true;
        cls.separations = [['Anna', 'Bo', 'Carl', 'Frida'], ['Dorte', 'Emil']].map(names => ({ ids: names.map(id) }));
    });
    await goToGroups(page);
    await setGroupSize(page, 2, 'number');
    await generateGroups(page);
    const dialog = await openRecipe(page);
    await dialog.getByRole('button', { name: 'Vis den brudte' }).click();
    const agreements = page.getByRole('dialog', { name: 'Aftaler', exact: true });
    await expect(agreements.locator('.avoid-row')).toHaveCount(2);
    await expect(agreements.locator('.avoid-row--highlight')).toHaveCount(1);
    await expect(agreements.locator('.avoid-row--highlight')).toContainText('Anna');
});

// Er en Skal sammen og en Gerne med én af brudt, men ingen undgåelse, åbnede
// knappen fanen Undgå hinanden, hvor intet var brudt.
test('Vis de brudte åbner en fane, hvor noget er brudt', async ({ page }) => {
    test.setTimeout(120000);
    await createClass(page, 'Brudt blanding', CSV);
    // To pr. gruppe: tre kan ikke være sammen, og af tre ønsker brydes mindst ét.
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (n: string) => cls.data.find((r: any) => r.Navn === n)._rowId;
        cls.togetherGroups = [{ ids: ['Anna', 'Bo', 'Carl'].map(id) }];
        const [d, e, f] = ['Dorte', 'Emil', 'Frida'].map(id);
        cls.preferGroups = [[d, e, f], [e, d, f], [f, d, e]].map(ids => ({ ids }));
    });
    await goToGroups(page);
    await setGroupSize(page, 2);
    await clickGenerate(page);
    await page.getByRole('button', { name: 'Dan grupper uden aftalen' }).first().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 90000 });
    const dialog = await openRecipe(page);
    await dialog.getByRole('button', { name: /^Vis de \d+ brudte$/ }).click();
    const agreements = page.getByRole('dialog', { name: 'Aftaler', exact: true });
    await expect(agreements.getByRole('tab', { name: /Skal sammen/ })).toHaveAttribute('aria-selected', 'true');
    await expect(agreements.locator('.avoid-row--highlight')).toHaveCount(1);
});

test('bjælken over matrixgrupperne siger, hvor mange der er væk', async ({ page }) => {
    await createClass(page, 'Matrix væk', CSV);
    await goToGroups(page);
    await setGroupSize(page, 3);
    await generateGroups(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.getByRole('checkbox', { name: 'Anna er til stede', exact: true }).uncheck();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await goToMatrix(page);
    await generateGroups(page);
    const count = page.locator('.recipe-bar .recipe__count');
    await expect(count).toHaveText(/5 elever\s*·\s*1 er væk i dag/);
    // Tallet er vejen til elevlisten, som over stamgrupperne.
    await count.getByRole('button').click();
    await expect(page.getByRole('checkbox', { name: 'Anna er til stede', exact: true })).toBeVisible();
});
