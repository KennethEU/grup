import { test, expect } from '@playwright/test';
import { closeRecipe, createClassAndGoToGroups, generateGroups, openSaveSession } from './helpers';

// 535. gennemsyn, 20/12 2026: en session gemt, to elever slettet i
// elevlisten, og "Gendan" i Historik. De slettede står som spøgelser på
// kortene (forslag W1), men kvitteringen var den grønne "Sessionen "Uge 1" er
// hentet frem." alene, som om alt var hentet hjem. Nu nævner en blå besked
// dem, og den grønne kommer ikke.

test('Gendan nævner elever i sessionen, der er slettet siden', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Spøgelser');
    await closeRecipe(page);
    await generateGroups(page);
    await openSaveSession(page);
    const dialog = page.locator('.modal-overlay');
    await dialog.locator('#gs-navn').fill('Uge 1');
    await dialog.getByRole('button', { name: 'Gem session', exact: true }).click();
    await expect(page.locator('.toast.success', { hasText: 'Session "Uge 1" gemt' })).toBeVisible();
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    for (const name of ['Bob', 'Clara']) {
        await page.getByRole('button', { name: `Slet ${name}`, exact: true }).click();
        await page.locator('.modal-overlay').getByRole('button', { name: 'Slet', exact: true }).click();
        await expect(page.getByRole('button', { name: `Slet ${name}`, exact: true })).toHaveCount(0);
    }
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('button', { name: 'Gendan Uge 1', exact: true }).click();
    await page.locator('.modal-overlay').getByRole('button', { name: 'Gendan', exact: true }).click();

    // Navnene står i gruppernes rækkefølge, og den er tilfældig.
    await expect(page.locator('.toast', {
        hasText: /^2 elever i sessionen står ikke længere i klassen \((Bob, Clara|Clara, Bob)\)\. De står stadig på kortene med et mærke\.$/,
    })).toBeVisible();
    // Begge står på kortene som spøgelser.
    await expect(page.locator('.group-card', { hasText: 'Bob' })).toHaveCount(1);
    await expect(page.locator('.group-card', { hasText: 'Clara' })).toHaveCount(1);
    // Den grønne kvittering kommer ikke (den venter på gemmet, så giv den tid).
    await page.waitForTimeout(500);
    await expect(page.locator('.toast.success')).toHaveCount(0);
});

// 613. gennemsyn: linjen over grupperne nævner de nye elever og har en knap.
// En blå boks sagde det samme en gang til, og sessionens navn kom aldrig.
// Bekræftelsen nævnte heller ikke, hvilken session der blev hentet.
test('Gendan med en ny elev: linjen over grupperne siger det én gang, og sessionen nævnes', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Ny elev');
    await closeRecipe(page);
    await generateGroups(page);
    await openSaveSession(page);
    const dialog = page.locator('.modal-overlay');
    await dialog.locator('#gs-navn').fill('Uge 1');
    await dialog.getByRole('button', { name: 'Gem session', exact: true }).click();
    await expect(page.locator('.toast.success', { hasText: 'Session "Uge 1" gemt' })).toBeVisible();

    await page.evaluate(() => (window as any).appDebug.state.currentClass.data
        .push({ Navn: 'Nanna', Køn: 'K', Karakter: '7', _rowId: 'ny-elev' }));
    // Læreren lukker linjen. Efter Gendan skal den frem igen.
    const line = page.locator('.gh-hint').filter({ hasText: 'Nanna er mødt, men står ikke i nogen gruppe' });
    await line.getByRole('button', { name: /^Luk|^Skjul/ }).click();
    await expect(line).toHaveCount(0);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('button', { name: 'Gendan Uge 1', exact: true }).click();
    await expect(dialog).toContainText('Vil du gendanne "Uge 1"? Det vil overskrive dine nuværende grupper');
    await dialog.getByRole('button', { name: 'Gendan', exact: true }).click();

    await expect(page.locator('.toast.success', { hasText: 'Sessionen "Uge 1" er hentet frem.' })).toBeVisible();
    await expect(line).toBeVisible();
    await expect(line.getByRole('button', { name: 'Tilføj efternøler' })).toBeVisible();
    await expect(page.locator('.toast.info')).toHaveCount(0);
});
