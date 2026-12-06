import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups, goToMatrix, setGroupSize } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Fordel i matrix "Fuld" (208. gennemsyn, 5/12 2026).
//
// Matrixen er én stor pulje, og motoren havde ingen grænse for Fordel dér.
// Så sagde beskeden aldrig "Det kunne ikke undgås", og opskriftens bjælke
// talte den som en advarsel, også når det var det bedst mulige.
//
// Klassen: 6 Dreng, 5 Pige og 1 Andet. Stamgrupper på 3 giver 4 stamgrupper
// og 3 matrixgrupper på 4. Kun én matrixgruppe kan få alle tre værdier, så to
// grupper må falde uden om dagens test (målt i motoren: 30 af 30 kørsler).
// Siden 250. gennemsyn (Kenneth 6/12) er det opfyldt: hver gruppe har sin
// retfærdige andel, så grupperne er så lige, som klassen tillader.
// Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CSV = [
    'Navn,Køn',
    'Ana Berg,Dreng', 'Bo Dahl,Dreng', 'Cai Elm,Dreng', 'Dan Fjord,Dreng', 'Eli Grøn,Dreng', 'Finn Hald,Dreng',
    'Gry Ilse,Pige', 'Hanne Juhl,Pige', 'Ida Krog,Pige', 'Jo Lund,Pige', 'Kim Mose,Pige',
    'Lu Nør,Andet',
].join('\n');

test('matrix "Fuld": en Fordel, der ikke kunne gå op, siger "så lige, som klassen tillader", er opfyldt og tæller ikke som advarsel', async ({ page }) => {
    test.setTimeout(150000);
    await createClass(page, 'Matrix fordel', CSV);
    await goToGroups(page);
    await page.evaluate(() => {
        (window as any).appDebug.state.currentClass.rules = [{ type: 'distribute', column: 'Køn' }];
    });
    await setGroupSize(page, 3);
    await generateGroups(page);
    await expect(page.locator('.group-card:not(.group-list-leave-active)')).toHaveCount(4);

    await goToMatrix(page);
    await page.evaluate(() => {
        (window as any).appDebug.state.currentClass.matrixRules = [{ type: 'distribute', column: 'Køn' }];
    });
    const dialog = page.locator('dialog.recipe-dialog[open]');
    await expect(dialog).toBeVisible();
    await dialog.locator('.recipe__go').click();
    await expect(page.locator('.group-card:not(.group-list-leave-active)')).toHaveCount(3, { timeout: 90000 });
    expect(await page.evaluate(() => (window as any).appDebug.engineStats.status)).toBe('ok');

    await page.locator('.recipe-bar__open').click();
    const recipe = page.locator('dialog.recipe-dialog[open]');
    const note = recipe.locator('.gh-hint').filter({ hasText: 'Fordel på "Køn"' });
    await expect(note).toHaveCount(1);
    await expect(note).toHaveText('Fordel på "Køn": grupperne er så lige, som klassen tillader (6 med "Dreng", 5 med "Pige" og 1 med "Andet" i 3 grupper).');
    await expect(recipe.locator('.recipe__line--rule').filter({ hasText: 'Køn' }).locator('.rule-mark')).toHaveAttribute('aria-label', 'Opfyldt');
    await expect(page.locator('.recipe-bar__warn')).toHaveCount(0);
});
