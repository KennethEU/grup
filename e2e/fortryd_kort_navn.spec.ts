import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// 623. gennemsyn: "Kort navn" står lige efter navnet. Et Ctrl+Z på noget helt
// andet (her fraværet) flyttede kolonnen bagest i elevlisten og i Excel-filen,
// og det blev gemt. Vis-kolonnen står altid først på skærmen, så testen læser
// klassens egen rækkefølge.

const columns = (page) => page.evaluate(() => [...((window as any).appDebug.state.currentClass?.columns || [])]);
const absent = (page) => page.evaluate(() =>
    (window as any).appDebug.state.currentClass.data.filter((r: any) => r._excluded).length);
const EXPECTED = ['Navn', 'Kort navn', 'Køn', 'Niveau'];

test('Ctrl+Z på fraværet lader Kort navn stå efter navnet, også efter en genindlæsning', async ({ page }) => {
    await createClass(page, 'Kort navn og fortryd', 'Navn\tKøn\tNiveau\nAnna Holm\tK\tHøj\nBo Lind\tM\tLav\nCarl Bek\tM\tHøj');
    await page.locator('#id-column-select').selectOption({ label: '+ Lav kort navn (fornavn)' });
    await page.getByRole('dialog', { name: 'Kort navn' }).getByRole('button', { name: 'Lav kolonnen' }).click();
    await expect.poll(() => columns(page)).toEqual(EXPECTED);

    // Genindlæs først: fejlen ramte også klasser, der blev lavet før i dag.
    await page.reload();
    await expect.poll(() => columns(page)).toEqual(EXPECTED);

    await page.locator('tbody .presence-toggle').first().click();
    await expect.poll(() => absent(page)).toBe(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => absent(page)).toBe(0);
    expect(await columns(page)).toEqual(EXPECTED);

    await page.reload();
    await expect.poll(() => columns(page)).toEqual(EXPECTED);
});
