import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

/**
 * Efternøler-vinduet vælger de elever, der er mødt, men står uden gruppe.
 *
 * Beskeden over grupperne nævner dem ved navn ("Anna er mødt, men står ikke
 * i nogen gruppe") og har knappen "Tilføj efternøler". Før stod eleven
 * uvalgt i vinduet, og "Tilføj til gruppe" var grå, til læreren også satte
 * hak (fundet på hovedvejen i 272. gennemsyn). En elev, der er meldt væk,
 * vælges ikke: hun er måske stadig væk.
 */
test('efternøler: eleven uden gruppe er valgt, den fraværende er ikke', async ({ page }) => {
    await createClass(page);
    await goToGroups(page);
    await generateGroups(page);

    const { loose, away } = await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        // Én elev står uden gruppe (som en elev, der er kommet til efter dannelsen) …
        const loose = String(s.storedStandardGroups[0].members.shift());
        // … og en anden i en gruppe er meldt væk.
        const awayId = String(s.storedStandardGroups[1].members[0]);
        const row = s.currentClass.data.find((r: any) => String(r._rowId) === awayId);
        row._excluded = true;
        return { loose, away: awayId };
    });

    await page.locator('button.action-pill[title="Tilføj efternøler"]').click();
    const dialog = page.locator('.modal-overlay');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(`input[type="checkbox"][value="${loose}"]`)).toBeChecked();
    await expect(dialog.locator(`input[type="checkbox"][value="${away}"]`)).not.toBeChecked();
    // Den fraværende står stadig i en gruppe, så forklaringen nævner det.
    await expect(dialog.locator('.subtitle')).toContainText('bliver dér');

    // Ét tryk placerer hende, og kun hende.
    await dialog.getByRole('button', { name: 'Tilføj til gruppe' }).click();
    await expect(dialog).toHaveCount(0);
    const placed = await page.evaluate(({ loose, away }) => {
        const s = (window as any).appDebug.state;
        const ids = s.storedStandardGroups.flatMap((g: any) => g.members.map(String));
        const row = s.currentClass.data.find((r: any) => String(r._rowId) === away);
        return { loose: ids.filter((id: string) => id === loose).length, awayStill: !!row._excluded };
    }, { loose, away });
    expect(placed).toEqual({ loose: 1, awayStill: true });
});

/**
 * Forklaringen øverst i vinduet er kort. Linjen om fraværende, der stadig
 * står i en gruppe, kommer kun med, når listen har sådan en elev.
 */
test('efternøler: linjen om fraværende vises kun, når den passer', async ({ page }) => {
    await createClass(page);
    await goToGroups(page);
    await generateGroups(page);

    await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        s.storedStandardGroups[0].members.shift();
    });

    await page.locator('button.action-pill[title="Tilføj efternøler"]').click();
    const dialog = page.locator('.modal-overlay');
    await expect(dialog.locator('.subtitle')).toContainText('passer bedst til aftalerne og reglerne');
    await expect(dialog.locator('.subtitle')).not.toContainText('bliver dér');
});
