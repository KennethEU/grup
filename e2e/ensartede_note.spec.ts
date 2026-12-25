import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups, openRecipe, setGroupSize, addRecipeRule, clickGenerate, closeRecipe } from './helpers';

// 584. gennemsyn (22/12 2026): Ensartede på karakterer med et Skal sammen-par, der
// har 12 og 02. Parrets gruppe er rød i enhver deling. Før sagde noten kun "nok
// det bedste, denne klasse tillader". Nu nævner den parret, og advarslen om
// aftalen står ikke ved siden af.
const MARKS: [string, string][] = [
    ['Asta', '12'], ['Bodil', '02'], ['Cille', '7'], ['Dagny', '7'],
    ['Elna', '7'], ['Fie', '7'], ['Gry', '10'], ['Holger', '10'],
    ['Ivar', '10'], ['Jep', '10'], ['Knud', '4'], ['Leif', '4'],
];

test('Ensartede på tal: noten nævner parret, der ikke kan stå ensartet', async ({ page }) => {
    await createClass(page, 'Ensartede note', 'Navn\tKarakter\n' + MARKS.map((r) => r.join('\t')).join('\n'));
    await goToGroups(page);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.rules = [{ type: 'minimizediff', column: 'Karakter', value: '' }];
        cls.togetherGroups = [{ ids: [id('Asta'), id('Bodil')], timestamp: 1 }];
    });
    await setGroupSize(page, 4);
    await openRecipe(page);
    await generateGroups(page);
    const note = page.locator('.gh-hint').filter({ hasText: 'Ensartede på "Karakter": 1 gruppe er ikke ensartet nok' });
    await expect(note).toHaveCount(1);
    await expect(note).toContainText('Det kunne ikke undgås');
    await expect(note).toContainText('men har tal for langt fra hinanden (Asta, Bodil)');
    await expect(page.locator('.gh-hint').filter({ hasText: 'de har forskellige værdier' })).toHaveCount(0);
    if (process.env.SHOT) { await openRecipe(page); await page.waitForTimeout(1500); } // vent på indgangen
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

// 586. gennemsyn (22/12 2026): tre ensartede grupper (02, 7 og 12). Låses den
// midterste, og skal resten være én gruppe, kan den ikke blive ensartet. Før
// sagde noten "det bedste, denne klasse tillader", men uden låsen gik reglen op.
test('Ensartede med en låst gruppe: noten nævner låsen, ikke klassen', async ({ page }) => {
    const rows = ['02', '7', '12'].flatMap((mark, g) => [1, 2, 3, 4].map((n) => `Elev ${'ABC'[g]}${n}\t${mark}`));
    await createClass(page, 'Ensartede lås', 'Navn\tKarakter\n' + rows.join('\n'));
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Ensartede', column: 'Karakter' });
    await generateGroups(page);
    await closeRecipe(page);
    await expect(page.locator('.gh-hint').filter({ hasText: 'Ensartede på' })).toHaveCount(0);

    await page.locator('.group-card').filter({ hasText: 'Elev B1' }).locator('.lock-btn').click();
    await setGroupSize(page, 2, 'number');
    await closeRecipe(page);
    await clickGenerate(page);
    const note = page.locator('.gh-hint').filter({ hasText: 'Ensartede på "Karakter": 1 gruppe er ikke ensartet nok' });
    await expect(note).toHaveCount(1);
    await expect(note).toContainText('når den låste gruppe bliver stående.');
    await expect(note).not.toContainText('denne klasse');
});
