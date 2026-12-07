import { test, expect } from '@playwright/test';
import { createClass, goToGroups, addRecipeRule, closeRecipe, generateGroups, openSaveColumn } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Slet kolonne og Gem som kolonne, set med en skærmlæser (250. gennemsyn).
//
// Slet kolonne rydder fortryd-stakken, så sletningen kan ikke fortrydes, men
// vinduet sagde det ikke. Regler på kolonnen forsvandt med den, og det stod
// først i en besked bagefter. Gem som kolonne viste en advarsel, når navnet
// var en kolonne, der fandtes, men den stod uden for en live region, så en
// skærmlæser sagde ingenting, mens læreren skrev.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('Slet kolonne siger før klikket, at det ikke kan fortrydes, og hvor mange regler der fjernes', async ({ page }) => {
    await createClass(page, 'Slet varsel E2E');
    await goToGroups(page);
    await addRecipeRule(page, { column: 'Køn' });
    await closeRecipe(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();

    await page.locator('#del-col-btn').click();
    const dialog = page.getByRole('dialog');
    // Beskrivelsen hører til vinduet, så den læses op ved åbning.
    await expect(dialog).toHaveAccessibleDescription(/kan ikke fortrydes/);

    // Karakter har ingen regel: ingen linje om regler.
    await page.locator('#slet-kol').selectOption('Karakter');
    await expect(dialog.locator('[aria-live="polite"]')).toHaveText('');

    // Køn har én regel: det står i live-regionen, før der slettes.
    await page.locator('#slet-kol').selectOption('Køn');
    await expect(dialog.locator('[aria-live="polite"]')).toHaveText('1 regel bruger "Køn" og bliver også fjernet.');
});

test('Gem som kolonne: advarslen om overskrivning står i en live region og beskriver feltet', async ({ page }) => {
    await createClass(page, 'Gem varsel E2E');
    await goToGroups(page);
    await generateGroups(page);
    await openSaveColumn(page);

    const field = page.locator('#gk-navn');
    const live = page.getByRole('dialog').locator('[aria-live="polite"]');
    // Live-regionen findes, før advarslen kommer (ellers siges den ikke).
    await expect(live).toHaveCount(1);
    await expect(live).toHaveText('');
    await expect(field).not.toHaveAttribute('aria-describedby', /./);

    await field.fill('Karakter');
    await expect(live).toContainText('Kolonnen "Karakter" findes allerede');
    await expect(field).toHaveAccessibleDescription(/findes allerede/);

    await field.fill('Ny kolonne');
    await expect(live).toHaveText('');
    await expect(field).not.toHaveAttribute('aria-describedby', /./);
});
