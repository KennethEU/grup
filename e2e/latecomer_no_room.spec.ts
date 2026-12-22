import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 554. gennemsyn: "Tilføj efternøler", når ingen af de valgte kan placeres.
//
// Vinduet lægger et fortryd-billede, før fluebenene vendes. Kan eleven ikke
// komme i en gruppe (alle grupper låst), vendes fluebenet tilbage, og så
// dækkede billedet ingen ændring: næste Ctrl+Z fortrød ingenting, og
// gentag-stakken var tømt. Nu smides billedet væk igen.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test.setTimeout(120000);

test('Ingen plads til efternøleren lægger intet fortryd-trin', async ({ page }) => {
    await createClass(page, 'Efternøler ingen plads');
    await goToGroups(page);
    await generateGroups(page);

    // Anna ud af sin gruppe og fraværende, og alle grupper låst.
    const undoBefore = await page.evaluate(() => {
        const state = (window as any).appDebug.state;
        const anna = state.currentClass.data.find((s: any) => s.Navn === 'Anna');
        const id = String(anna._rowId);
        state.storedStandardGroups.forEach((g: any) => {
            g.members = g.members.filter((m: any) => String(m?.id ?? m) !== id);
            g.locked = true;
        });
        anna._excluded = true;
        return state._undoStack.length;
    });

    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    await page.locator('.student-item').filter({ hasText: 'Anna' })
        .locator('input[type="checkbox"]').check();
    await page.locator('.btn-confirm').click();

    await expect(page.locator('.toast').filter({ hasText: 'Kunne ikke placere' })).toHaveCount(1);
    const after = await page.evaluate(() => {
        const state = (window as any).appDebug.state;
        const anna = state.currentClass.data.find((s: any) => s.Navn === 'Anna');
        return { undo: state._undoStack.length, excluded: anna._excluded };
    });
    expect(after.excluded).toBe(true);
    expect(after.undo).toBe(undoBefore);
});
