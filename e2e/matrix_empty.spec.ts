import { test, expect } from '@playwright/test';
import { createClassAndGoToGroups, generateGroups, goToMatrix, clickGenerate } from './helpers';

// Matrixens tomme felt sagde altid "Generér stamgrupper først" — også når de
// fandtes, og matrixen bare ikke kunne dannes (en hel stamgruppe fraværende).
// Så pegede teksten på et skridt, læreren allerede havde taget.

test('matrixens tomme felt nævner ikke stamgrupper, der allerede findes', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix tom');
    const empty = page.locator('#matrix-display .empty-state');

    await generateGroups(page);
    // Første stamgruppe tømmes (eleverne flyttes til gruppe 2) → "Én fra
    // hver" giver 0. En stamgruppe, hvor alle er FRAVÆRENDE, er ikke tom
    // længere: de fraværende tæller med i dens fulde størrelse (forslag 255),
    // og matrixen dannes (matrix_fravaer.spec.ts).
    await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        s.storedStandardGroups[1].members.push(...s.storedStandardGroups[0].members.splice(0));
    });
    await goToMatrix(page);
    // Matrix-runden danner intet af sig selv: læreren trykker "Dan matrixgrupper"
    await clickGenerate(page);

    // Motoren siger, hvilken stamgruppe der er tom (med lærerens navn for gruppen).
    // visible: true — teksten står også i stamgruppernes (skjulte) hint-stak,
    // og beskederne ligger nu sidst i <body>, så .first() alene ramte den skjulte.
    await expect(page.getByText('Stamgruppen "Gruppe 1" har ingen elever').filter({ visible: true }).first()).toBeVisible();
    await expect(empty).toContainText('Tryk Dan matrixgrupper');
    await expect(empty).not.toContainText('stamgrupper først');
});
