import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups, openRecipe, setGroupSize } from './helpers';

// Dannelsen kan tage tid, når alle tests kører samtidig. generateGroups venter
// op til 90 sekunder, så testens eget loft på 30 er for lavt.
test.describe.configure({ timeout: 120000 });

// 582. gennemsyn (22/12 2026): noten om en brudt Balancér. Fire elever med 12
// skal sammen i grupper på 4. Før sagde noten "mere end 5 % fra snittet" (det
// var 5 % af klassens spænd, ikke af snittet) og nævnte ikke aftalen. Nu står
// grænsen i kolonnens egne tal, og eleverne nævnes.
const MARKS: [string, string][] = [
    ['Asta', '12'], ['Bodil', '12'], ['Cille', '12'], ['Dagny', '12'],
    ['Elna', '0'], ['Fie', '0'], ['Gry', '4'], ['Holger', '4'],
    ['Ivar', '7'], ['Jep', '7'], ['Knud', '10'], ['Leif', '2'],
];

test('Balancér: noten siger grænsen i karakterer og nævner Skal sammen', async ({ page }) => {
    await createClass(page, 'Balancer note', 'Navn\tKarakter\n' + MARKS.map((r) => r.join('\t')).join('\n'));
    await goToGroups(page);
    await page.evaluate((names) => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.rules = [{ type: 'balance', column: 'Karakter', value: '' }];
        cls.togetherGroups = [{ ids: names.map(id), timestamp: 1 }];
    }, MARKS.slice(0, 4).map((r) => r[0]));
    await setGroupSize(page, 4);
    await openRecipe(page);
    await generateGroups(page);
    const note = page.locator('.gh-hint').filter({ hasText: 'Balancér på "Karakter"' });
    await expect(note).toHaveCount(1);
    // Spændet er 12 (0 til 12), så grænsen er 0,6.
    await expect(note).toContainText('mere end 0,6 fra snittet');
    await expect(note).not.toContainText('5 %');
    await expect(note).toContainText('trækker deres gruppe for langt fra snittet (Asta, Bodil, Cille, Dagny)');
});

// 615. gennemsyn (24/12 2026): 4 af 12 elever har en karakter. Noten gav før de
// andre regler skylden og nævnte ikke, at de fleste mangler et tal.
test('Balancér: noten siger, at de færreste har en karakter', async ({ page }) => {
    const rows = MARKS.map(([name], i) => [name, i % 2 ? 'Tysk' : 'Fransk', ({ 0: '12', 1: '0', 2: '10', 3: '2' } as any)[i] ?? '']);
    await createClass(page, 'Halve karakterer', 'Navn\tSprog\tKarakter\n' + rows.map((r) => r.join('\t')).join('\n'));
    await goToGroups(page);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        cls.rules = [{ type: 'balance', column: 'Karakter', value: '' }, { type: 'cluster', column: 'Sprog', value: '' }];
    });
    await setGroupSize(page, 4);
    await openRecipe(page);
    await generateGroups(page);
    const note = page.locator('.gh-hint').filter({ hasText: 'Balancér på "Karakter"' });
    await expect(note).toHaveCount(1);
    await expect(note).toContainText('Kun 4 af 12 elever har et tal i "Karakter"');
    await expect(note).not.toContainText('også skal med');
});

// 615. (Kenneths ja 25/12 2026): Ensartede er grøn, fordi én karakter i en gruppe
// altid er "ens". Linjen står der både før og efter Dan grupper, og kun én gang.
test('en grøn regel med få karakterer siger det, før og efter Dan grupper', async ({ page }) => {
    const rows = MARKS.map(([name], i) => [name, i % 4 ? '' : ['12', '0', '7'][i / 4]]);
    await createClass(page, 'Få karakterer', 'Navn\tKarakter\n' + rows.map((r) => r.join('\t')).join('\n'));
    await goToGroups(page);
    await page.evaluate(() => {
        (window as any).appDebug.state.currentClass.rules = [{ type: 'minimizediff', column: 'Karakter', value: '' }];
    });
    await setGroupSize(page, 4);
    await openRecipe(page);
    const line = page.locator('.gh-hint').filter({ hasText: 'Kun 3 af 12 elever har et tal i "Karakter". Resten placeres frit.' });
    await expect(line).toHaveCount(1, { timeout: 15000 });
    await expect(line).not.toHaveClass(/conflict|error/);
    await generateGroups(page);
    await openRecipe(page);
    await expect(line).toHaveCount(1);
    // Udfyldes resten, forsvinder den.
    await page.evaluate(() => {
        (window as any).appDebug.state.currentClass.data.forEach((r: any) => { r.Karakter = r.Karakter || '4'; });
    });
    await expect(line).toHaveCount(0, { timeout: 15000 });
});
