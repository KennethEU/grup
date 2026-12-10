import { test, expect } from '@playwright/test';
import { createClass, createClassAndGoToGroups, goToGroups, addRecipeRule, generateGroups, openSaveSession } from './helpers';

// Tre forslag, Kenneth sagde ja til 9/12 2026.

// (276) Advarslerne i opskriften står under linjerne, lige over "Luk" og
// "Dan grupper". Øverst skubbede en ny advarsel alle linjer ca. 60 px ned,
// lige når læreren gik efter dem.
test('276: en ny advarsel i opskriften flytter ikke linjerne', async ({ page }) => {
    await createClass(page, 'Advarsel nederst');
    await goToGroups(page);
    const first = await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    const dialog = page.locator('dialog.recipe-dialog[open]');
    await expect(first.locator('.rule-mark')).toHaveAttribute('aria-label', 'Prøvekørsel: Opfyldt', { timeout: 15000 });
    await expect(dialog.locator('.hints-stack')).toHaveCount(0);

    // Fordel og Saml på samme kolonne kan ikke begge holdes: prøvekørslen advarer.
    const second = await addRecipeRule(page, { type: 'Saml', column: 'Køn' });
    const warning = dialog.locator('.hints-stack').getByText('Saml på "Køn" er ikke helt opfyldt.');
    await expect(warning).toBeVisible({ timeout: 15000 });

    // Advarslen står under opskriftens sidste linje, så intet over den flytter
    // sig, når den kommer. (Opskriften får selv en ekstra linje over reglerne
    // ved to regler; den har intet med advarslen at gøre, så den måles ikke.)
    const lines = dialog.locator('.recipe__lines');
    const linesBox = (await lines.boundingBox())!;
    expect((await warning.boundingBox())!.y).toBeGreaterThanOrEqual(linesBox.y + linesBox.height - 1);
    expect((await warning.boundingBox())!.y).toBeGreaterThan((await second.boundingBox())!.y);
    const order = await dialog.evaluate((d) => {
        const stack = d.querySelector('.hints-stack')!;
        const ol = d.querySelector('.recipe__lines')!;
        return ol.compareDocumentPosition(stack) & Node.DOCUMENT_POSITION_FOLLOWING;
    });
    expect(order).toBeTruthy();
    await expect(lines).toBeVisible();
});

// (285) Efter "Gem i Historik" bliver læreren på Grupper. Kvitteringen siger,
// hvor sessionen ligger.
test('285: Gem i Historik bliver på Grupper', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Bliv på Grupper');
    await generateGroups(page);
    await openSaveSession(page);
    await page.locator('.modal-overlay #gs-navn').fill('Uge 50');
    await page.locator('.modal-overlay #gs-navn').press('Enter');

    await expect(page.locator('.toast.success').filter({ hasText: 'Session "Uge 50" gemt i historikken!' })).toBeVisible();
    expect(await page.evaluate(() => (window as any).appDebug.state.classViewTab)).toBe('groups');
    await expect(page.locator('.group-card').first()).toBeVisible();
});

// (291) Backuppen er Eksportérs blå hovedknap, Excel-filerne den grå.
test('291: Download backup er hovedknappen i Eksportér', async ({ page }) => {
    await createClass(page, 'Eksport farver');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();

    const backup = page.getByRole('button', { name: /Download backup/i });
    const excel = page.getByRole('button', { name: /Download Excel-filer/i });
    await expect(backup).toHaveClass(/\bprimary\b/);
    await expect(backup).not.toHaveClass(/\bsecondary\b/);
    await expect(excel).toHaveClass(/\bsecondary\b/);
    await expect(excel).not.toHaveClass(/\bprimary\b/);
    // Og farverne følger klassen: backuppen er ikke grå som Excel.
    const bg = async (l: typeof backup) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await bg(backup)).not.toBe(await bg(excel));
});
