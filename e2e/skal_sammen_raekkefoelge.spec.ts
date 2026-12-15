import { test, expect } from '@playwright/test';
import { createClass, goToGroups, openRecipe } from './helpers';

// 422. gennemsyn (15/12 2026): to Skal sammen-aftaler med en fælles elev
// samler flere elever, end en gruppe kan rumme. Efter "Dan grupper uden
// aftalen" nævner kvitteringen eleverne. Før stod de i en tilfældig
// rækkefølge, mens advarslen over grupperne og opskriftens advarsel følger
// elevlisten. Nu følger kvitteringen også elevlisten.
test('kvitteringen efter "Dan grupper uden aftalen" nævner eleverne i elevlistens rækkefølge', async ({ page }) => {
    await createClass(page, 'Sammen i rækkefølge');
    await goToGroups(page);
    // Aftalerne gemmes med vilje i en anden rækkefølge end elevlisten.
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.togetherGroups = [
            { ids: [id('Ida'), id('Anna')], timestamp: 1 },
            { ids: [id('Lars'), id('Hans'), id('Anna'), id('Clara'), id('Bob')], timestamp: 2 },
        ];
    });
    await openRecipe(page);
    const hint = page.locator('dialog.recipe-dialog[open] .gh-hint').filter({ hasText: 'Skal sammen samler' });
    await expect(hint).toContainText('(Anna, Bob, Clara, Hans, Ida, Lars)');
    await hint.getByRole('button', { name: 'Dan grupper uden aftalen' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 90000 }).toBe(false);
    await expect(page.locator('.group-card')).not.toHaveCount(0);
    const toast = page.locator('.toast').filter({ hasText: 'er tilsidesat i denne kørsel' });
    await expect(toast).toContainText('Aftalen for Anna, Bob, Clara, Hans, Ida og Lars er tilsidesat');
    // Advarslen over grupperne samler de to aftaler og følger også elevlisten.
    await expect(page.locator('.gh-hint').filter({ hasText: 'Skal sammen er brudt' }).first())
        .toContainText('Skal sammen er brudt: Anna, Bob, Clara, Hans, Ida og Lars (');
});
