import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, goToMatrix, goToStandard, generateGroups, openRecipe, closeRecipe, setGroupSize, addRecipeRule } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Tallene under en Fordel-regel (gennemgang 2, Kenneths ja 22/12 2026).
//
// "Dreng pr. gruppe: 1, 1, 1 · Pige: 3, 3, 3" står under reglen i opskriften,
// når grupperne er dannet. Tallene tælles på kortene og følger med, når læreren
// flytter en elev. Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CSV = ['Navn,Køn',
    ...['Ana Berg', 'Bo Dahl', 'Cai Elm'].map(n => `${n},Dreng`),
    ...['Dan Fjord', 'Eli Grøn', 'Finn Hald', 'Gry Ilse', 'Hanne Juhl', 'Ib Krog', 'Jo Lind', 'Kim Munk', 'Liv Nør'].map(n => `${n},Pige`),
].join('\n');

const cards = (page: Page) => page.locator('.group-card:not(.group-list-leave-active)');
const spread = (page: Page) => page.locator('dialog.recipe-dialog[open] .recipe__spread');

/** Antal elever med `value` på hvert kort, talt på skærmen. */
async function onCards(page: Page, names: string[]) {
    const out: number[] = [];
    for (let i = 0; i < await cards(page).count(); i++) {
        const text = await cards(page).nth(i).innerText();
        out.push(names.filter(n => text.includes(n)).length);
    }
    return out.join(', ');
}
const BOYS = ['Ana Berg', 'Bo Dahl', 'Cai Elm'];

test('tallene står under Fordel, når grupperne er dannet, og følger en flytning', async ({ page }) => {
    await createClass(page, 'Fordel tal', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await expect(spread(page)).toHaveCount(0);      // ingen grupper endnu
    await generateGroups(page);
    await expect(cards(page)).toHaveCount(3);
    await openRecipe(page);
    await expect(spread(page)).toHaveText('Dreng pr. gruppe: 1, 1, 1 · Pige: 3, 3, 3');
    await closeRecipe(page);

    // Flyt drengen fra det første kort til det andet.
    const boy = cards(page).nth(0).locator('li').filter({ hasText: /Ana Berg|Bo Dahl|Cai Elm/ });
    await boy.click();
    await cards(page).nth(1).locator('.receive-picked-btn').click();
    await expect(cards(page).nth(1).locator('li')).toHaveCount(5);
    await openRecipe(page);
    await expect(spread(page)).toHaveText('Dreng pr. gruppe: 0, 2, 1 · Pige: 3, 3, 3');
    expect(await onCards(page, BOYS)).toBe('0, 2, 1');

    // Kun Fordel har tal, og kun når den har en kolonne.
    await addRecipeRule(page, { type: 'Klyng', column: 'Køn' });
    await addRecipeRule(page);
    await expect(spread(page)).toHaveCount(1);
});

test('matrixen har sine egne tal, og de passer med kortene, også når den er dannet om', async ({ page }) => {
    await createClass(page, 'Fordel tal matrix', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    await goToMatrix(page);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await generateGroups(page);
    const same = async () => {
        await openRecipe(page);
        await expect(spread(page)).toHaveText(/^Dreng pr\. gruppe: [\d, ]+ · Pige: [\d, ]+$/);
        const boys = (await spread(page).innerText()).match(/gruppe: ([\d, ]+) ·/)![1];
        await closeRecipe(page);
        expect(await onCards(page, BOYS)).toBe(boys);
    };
    await same();

    // Skal matrixen dannes igen, er tallene væk, til den er det.
    await openRecipe(page);
    await page.evaluate(() => { (window as any).appDebug.state.matrixGroupsStale = true; });
    await expect(spread(page)).toHaveCount(0);
    await page.evaluate(() => { (window as any).appDebug.state.matrixGroupsStale = false; });
    await expect(spread(page)).toHaveCount(1);
    await closeRecipe(page);

    await goToStandard(page);
    await generateGroups(page);
    await goToMatrix(page);
    await expect.poll(() => page.evaluate(() => {
        const s = (window as any).appDebug.state;
        return s.isGenerating || s.matrixGroupsStale;
    }), { timeout: 30000 }).toBe(false);
    await same();
});
