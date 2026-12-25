import { test, expect, Page } from '@playwright/test';
import { createClass } from './helpers';

// 624. (Kenneths ja 25/12 2026): "Vis:" står på "Kort navn", og læreren tilføjer
// en elev. Før stod "Theo Sen" mellem de andres fornavne, og Navn var tom.
// Navnene er opdigtede.

async function classWithShortNames(page: Page, name: string, csv: string) {
    await createClass(page, name, csv);
    await page.locator('#id-column-select').selectOption({ label: '+ Lav kort navn (fornavn)' });
    await page.getByRole('dialog', { name: 'Kort navn' }).getByRole('button', { name: 'Lav kolonnen' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Kort navn');
}
const cells = (page: Page) => page.evaluate(() => (window as any).appDebug.state.currentClass.data
    .map((r: any) => [r.Navn ?? null, r['Kort navn']]));
const shortCell = (page: Page) => page.locator('#table-container tbody tr').first().locator('td.cell-data').first();

async function addStudent(page: Page, text: string) {
    await page.locator('#add-row-btn').click();
    await expect(shortCell(page)).toBeFocused();
    await page.keyboard.type(text);
    await page.keyboard.press('Tab');
}

test('"+ Elev" under Kort navn: hele navnet kommer i Navn, og ét Ctrl+Z tager begge celler', async ({ page }) => {
    await classWithShortNames(page, 'Kort ny', 'Navn\tKøn\nEmil Hansen\td\nAnna Berg\tp');
    await addStudent(page, 'Theo Sen');
    await expect.poll(() => cells(page)).toEqual([['Theo Sen', 'Theo'], ['Emil Hansen', 'Emil'], ['Anna Berg', 'Anna']]);
    // Cellen på skærmen viser det samme som klassen.
    await expect(shortCell(page)).toHaveText('Theo');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => cells(page)).toEqual([['', ''], ['Emil Hansen', 'Emil'], ['Anna Berg', 'Anna']]);
    await expect(shortCell(page)).toHaveText('');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await cells(page))[0]).toEqual(['Theo Sen', 'Theo']);

    // En anden Emil skilles ad, og den gamle Emils celle bliver, som den er.
    await addStudent(page, 'Emil Bo Juul');
    await expect.poll(async () => (await cells(page)).map((c: string[]) => c[1])).toEqual(['Emil J.', 'Theo', 'Emil', 'Anna']);
    expect((await cells(page))[0][0]).toBe('Emil Bo Juul');

    // Navnet overlever en genindlæsning.
    await page.waitForTimeout(1300);
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass, null, { timeout: 30000 });
    expect((await cells(page))[0]).toEqual(['Emil Bo Juul', 'Emil J.']);
});

test('ét ord eller et udfyldt Navn: cellen er det, læreren skrev', async ({ page }) => {
    await classWithShortNames(page, 'Kort ét ord', 'Navn\tKøn\nEmil Hansen\td\nAnna Berg\tp');
    await addStudent(page, 'Theo');
    await expect.poll(async () => (await cells(page))[0]).toEqual(['', 'Theo']);
    // Emils navn står der: læreren retter kun det korte.
    const emil = page.locator('#table-container tbody tr').filter({ hasText: 'Emil Hansen' }).locator('td.cell-data').first();
    await emil.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Emil den store');
    await page.keyboard.press('Tab');
    await expect.poll(async () => (await cells(page))[1]).toEqual(['Emil Hansen', 'Emil den store']);
});

test('navnet delt i Fornavn og Efternavn: cellen er det, læreren skrev', async ({ page }) => {
    await classWithShortNames(page, 'Kort delt', 'Fornavn\tEfternavn\nEmil\tHansen\nAnna\tBerg');
    await addStudent(page, 'Theo Sen');
    await expect.poll(() => page.evaluate(() => { const r = (window as any).appDebug.state.currentClass.data[0]; return [r.Fornavn, r.Efternavn, r['Kort navn']]; }))
        .toEqual(['', '', 'Theo Sen']);
});
