import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// 468. gennemsyn: "Tilføj som ny elev" i Gendan grupper skrev hele navnet i
// Vis-kolonnen. En klasse med Fornavn og Efternavn har Fornavn under "Vis:",
// så "Sara Holm" stod i Fornavn, og Efternavn var tom. Nu deles navnet som i
// Erstat elevlisten. Navnene er opdigtede.

test('Gendan deler en ny elevs navn på Fornavn og Efternavn', async ({ page }) => {
    await createClass(page, 'Gendan delte navne', 'Fornavn\tEfternavn\nEmil\tHansen\nAnna\tBerg\nBo\tDahl\nIda\tKrog');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.action-pill, .pill-btn-sm').filter({ hasText: /^Gendan$/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Gendan grupper' })).toBeVisible();
    await page.locator('#rg-text').fill('Gruppe 1\nEmil Hansen\nAnna Berg\nSara Holm\n\nGruppe 2\nBo Dahl\nIda Krog\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await expect(page.locator('.modal-content .row').filter({ hasText: 'Sara Holm' }))
        .toContainText('Tilføj som ny elev');
    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();
    await expect(page.locator('.group-card')).toHaveCount(2);
    const rows = await page.evaluate(() => (window as any).appDebug.state.currentClass.data
        .map((r: any) => [r.Fornavn, r.Efternavn]));
    expect(rows).toContainEqual(['Sara', 'Holm']);
    expect(rows).toHaveLength(5);
});
