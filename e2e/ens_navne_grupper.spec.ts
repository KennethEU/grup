import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, addRecipeRule, setGroupSize, generateGroups } from './helpers';

// To elever med samme navn i hver sin gruppe (forslag 442). De står ens på
// kortene og på "Vis for klassen", så læreren får en stille note over
// grupperne. Står de i samme gruppe, siges intet. Noten står aldrig på arket,
// for det er til eleverne. Navnene er opdigtede.
//
// Opdel på "Hold" gør placeringen sikker: to elever pr. hold og to pr. gruppe
// giver præcis én gruppe pr. hold.

const NOTE = 'To elever hedder Emil Hansen. Ret det ene navn i elevlisten, fx med et forbogstav, '
    + 'så de kan se, hvilken gruppe der er deres.';

async function groupsByHold(page: Page, name: string, csv: string) {
    test.setTimeout(120000);
    await createClass(page, name, csv);
    await goToGroups(page);
    await addRecipeRule(page, { type: 'Opdel', column: 'Hold' });
    await setGroupSize(page, 2);
    await generateGroups(page);
    await expect(page.locator('dialog.recipe-dialog[open]')).toHaveCount(0);
    await expect(page.locator('.group-card')).toHaveCount(2);
}

// Kortene, hvor der står Emil Hansen
const cardsWithEmil = (page: Page) => page.locator('.group-card').filter({ hasText: 'Emil Hansen' });

test('to ens navne i hver sin gruppe giver en blå note, som kan lukkes, og den står ikke på arket', async ({ page }) => {
    await groupsByHold(page, 'Ens navne hver sin',
        'Navn\tHold\nEmil Hansen\tA\nBo Dahl\tA\nEmil Hansen\tB\nIda Lund\tB');
    await expect(cardsWithEmil(page)).toHaveCount(2);

    const note = page.locator('.hints-stack .gh-hint').filter({ hasText: 'elever hedder Emil Hansen' });
    await expect(note).toHaveCount(1);
    await expect(note).toHaveClass(/gh-hint--info/);
    await expect(note.locator('.gh-hint-text')).toHaveText(NOTE);

    // Ikke på "Vis for klassen"
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    const sheet = page.locator('.show');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Emil Hansen')).toHaveCount(2);
    await expect(sheet.locator('.gh-hint')).toHaveCount(0);
    await expect(sheet).not.toContainText('hedder');
    await page.locator('.show__close').click();
    await expect(sheet).toHaveCount(0);

    // Krydset lukker den
    await note.locator('.gh-hint-dismiss').click();
    await expect(page.locator('.gh-hint').filter({ hasText: 'elever hedder Emil Hansen' })).toHaveCount(0);
});

test('to ens navne i samme gruppe giver ingen note', async ({ page }) => {
    await groupsByHold(page, 'Ens navne samme',
        'Navn\tHold\nEmil Hansen\tA\nEmil Hansen\tA\nBo Dahl\tB\nIda Lund\tB');
    await expect(cardsWithEmil(page)).toHaveCount(1);
    await expect(page.locator('.gh-hint').filter({ hasText: 'hedder Emil Hansen' })).toHaveCount(0);
});
