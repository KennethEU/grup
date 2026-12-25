import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// 647. gennemsyn: "1.Anna Holm" i en liste fra Word blev til en NY elev, og den
// rigtige Anna blev fraværende. "Gruppe 2 Klima" blev også til en elev. Og i en
// klasse, hvor eleverne hedder "1. elev", kunne den egen liste ikke gendannes.
// Navnene er opdigtede.
async function readList(page: Page, text: string) {
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.action-pill, .pill-btn-sm').filter({ hasText: /^Gendan$/ }).first().click();
    await page.locator('#rg-text').fill(text);
    await page.getByRole('button', { name: 'Læs listen' }).click();
}
const rows = (page: Page) => page.evaluate(() => (window as any).appDebug.state.currentClass.data
    .map((r: any) => [r.Navn, !!r._excluded]));

test('Gendan: tal lige op ad navnet og et emne uden bindestreg læses rigtigt', async ({ page }) => {
    await createClass(page, 'Gendan med tal', 'Navn\nAnna Holm\nBo Berg\nCarl Lund\nIda Bjerre');
    await readList(page, 'Gruppe 1\n1.Anna Holm\n2.Bo Berg\nGruppe 2 Klima\n1 Carl Lund\n(2) Ida Bjerre\n');
    await expect(page.locator('.preview-head')).toContainText('2 grupper med 4 elever');
    await expect(page.getByText('Se efter her')).toHaveCount(0);
    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();
    await expect(page.locator('.group-card:not(.group-list-leave-active)')).toHaveCount(2);
    expect(await rows(page)).toEqual([
        ['Anna Holm', false], ['Bo Berg', false], ['Carl Lund', false], ['Ida Bjerre', false]]);
});

test('Gendan: elever, der hedder "1. elev", findes i klassens egen liste', async ({ page }) => {
    await createClass(page, 'Gendan anonym', 'Navn\n1. elev\n2. elev\n3. elev\n4. elev');
    await readList(page, 'Gruppe 1\n1. elev\n2. elev\n\nGruppe 2\n3. elev\n4. elev (fraværende)\n');
    await expect(page.locator('.preview-head')).toContainText('2 grupper med 4 elever');
    await expect(page.getByText('Hvem er hvem?')).toHaveCount(0);
    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();
    await expect(page.locator('.group-card:not(.group-list-leave-active)')).toHaveCount(2);
    expect(await rows(page)).toEqual([
        ['1. elev', false], ['2. elev', false], ['3. elev', false], ['4. elev', true]]);
});

// 649. gennemsyn: Anna blev til emnet på Gruppe 1 og fraværende i klassen.
test('Gendan: et navn på overskriftens linje er med, når resten står nedenunder', async ({ page }) => {
    await createClass(page, 'Gendan med navn i overskriften', 'Navn\nAnna Holm\nBo Berg\nCarl Lund\nIda Bjerre');
    await readList(page, 'Gruppe 1: Anna Holm\nBo Berg\nGruppe 2 - Klima\nCarl Lund\nIda Bjerre\n');
    await expect(page.locator('.preview-head')).toContainText('2 grupper med 4 elever');
    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();
    await expect(page.locator('.group-card:not(.group-list-leave-active)')).toHaveCount(2);
    expect(await rows(page)).toEqual([
        ['Anna Holm', false], ['Bo Berg', false], ['Carl Lund', false], ['Ida Bjerre', false]]);
    expect(await page.evaluate(() => (window as any).appDebug.state.currentClass.topics)).toEqual(['Klima']);
});
