import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, openRecipe, closeRecipe, setGroupSize, addRecipeRule } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Noterne om resultatet følger grupperne (580. gennemsyn, Kenneths ja 22/12).
//
// Læreren flyttede den eneste dreng ud af Gruppe 1. Fluebenet ved Fordel gik
// væk, men opskriften sagde stadig "grupperne er så lige, som klassen
// tillader". Nu går noten med fluebenet, og begge kommer igen, når eleven er
// flyttet tilbage. En note om opsætningen (en regel uden kolonne) bliver.
// Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CSV = [
    'Navn,Køn',
    'Ana Berg,Dreng', 'Bo Dahl,Dreng', 'Cai Elm,Dreng',
    'Dan Fjord,Pige', 'Eli Grøn,Pige', 'Finn Hald,Pige', 'Gry Ilse,Pige', 'Hanne Juhl,Pige',
].join('\n');

const cards = (page: Page) => page.locator('.group-card:not(.group-list-leave-active)');

/** Flyt den første elev i kortet `from` til kortet `to` med klik. Giver navnet. */
async function moveFirst(page: Page, from: number, to: number, name?: string) {
    const items = cards(page).nth(from).locator('li');
    const item = name ? items.filter({ hasText: name }) : items.first();
    const label = (await item.locator('.member-name').first().innerText()).trim();
    await item.click();
    await cards(page).nth(to).locator('.receive-picked-btn').click();
    await expect(cards(page).nth(to).locator('li').filter({ hasText: label })).toHaveCount(1);
    return label;
}

test('noten om resultatet går, når en elev flyttes i hånden, og kommer igen, når eleven er tilbage', async ({ page }) => {
    await createClass(page, 'Noter flytning', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(page);          // "Fordel vælg kolonne": noten om opsætningen
    await generateGroups(page);
    await expect(cards(page)).toHaveCount(2);

    const check = async (standing: boolean) => {
        const dialog = await openRecipe(page);
        const last = dialog.locator('.gh-hint--last');
        await expect(last.filter({ hasText: 'så lige, som klassen tillader' })).toHaveCount(standing ? 1 : 0);
        await expect(last.filter({ hasText: 'mangler en kolonne' })).toHaveCount(1);
        await expect(dialog.locator('.recipe__line--rule').filter({ hasText: 'Køn' }).locator('.rule-mark')).toHaveCount(standing ? 1 : 0);
        await closeRecipe(page);
    };

    await check(true);
    const name = await moveFirst(page, 0, 1);
    await check(false);
    await moveFirst(page, 1, 0, name);
    await check(true);
});
