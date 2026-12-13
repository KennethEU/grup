import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups, goToMatrix, openRecipe } from './helpers';

// 361. (Kenneths ja 13/12 2026): med "Én fra hver" er matrixgruppens størrelse
// antallet af stamgrupper. 40 elever i grupper på 4 giver 10 stamgrupper og
// dermed 4 matrixgrupper på 10. Over 8 elever pr. matrixgruppe siger
// opskriften det stille og tilbyder grupper på 4.
const LIST = 'Navn\n' + Array.from({ length: 40 }, (_, i) => `Elev ${i + 1}`).join('\n');

test('store matrixgrupper: en stille tekst, og knappen skifter til grupper på 4', async ({ page }) => {
    await createClass(page, 'Stor matrix', LIST);
    await goToGroups(page);
    await generateGroups(page);
    await goToMatrix(page);
    const dialog = await openRecipe(page);

    const note = dialog.getByTestId('large-matrix');
    await expect(note).toHaveText('Store grupper. Skift til grupper på 4 for mindre grupper.');
    await expect(dialog).toContainText('4 matrixgrupper · ca. 10 elever');

    await note.getByRole('button', { name: 'Skift til grupper på 4' }).click();
    await expect(dialog).toContainText('til grupper på 4 elever');
    await expect(dialog).toContainText('10 matrixgrupper · ca. 4 elever');
    await expect(dialog.getByTestId('large-matrix')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.currentClass.matrixSettings))
        .toMatchObject({ matrixStrategy: 'size', groupMode: 'size', groupTarget: 4 });
});
