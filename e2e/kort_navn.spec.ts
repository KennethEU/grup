import { test, expect, Page } from '@playwright/test';
import { createClass, gotoAppReady } from './helpers';

// "Kort navn" (Kenneths ønske 13/12 2026): en kolonne med fornavnet og et
// bogstav fra efternavnet ved ens fornavne. Reglen testes i
// shortNames.test.js; her knappen, "Vis:" og at lærerens rettelse holder.
const LIST = 'Navn\tKøn\n' + [
    'Mads Peter Lund\td', 'Emil Hansen\td', 'Emil Holm\td',
    'Anne Marie Berg\tp', 'Lærke-Sofie Dahl\tp',
].join('\n');

const shortOf = (p: Page) => p.evaluate(() => (window as any).appDebug.state.currentClass.data
    .map((r: any) => r['Kort navn']));

test('Kort navn laver kolonnen, viser den på kortene, og en rettet celle bliver stående', async ({ page }) => {
    await createClass(page, 'Kort navn', LIST);
    const vis = page.locator('#id-column-select');
    await expect(vis.locator('option').last()).toHaveText('+ Lav kort navn (fornavn)');
    await vis.selectOption({ label: '+ Lav kort navn (fornavn)' });

    await expect(page.locator('.toast, .notification').filter({ hasText: 'Kolonnen "Kort navn" er lavet' })).toBeVisible();
    await expect.poll(() => shortOf(page)).toEqual(['Mads', 'Emil Ha.', 'Emil Ho.', 'Anne', 'Lærke-Sofie']);
    expect(await page.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Kort navn');

    // Læreren retter Anne til "Anne Marie" i cellen.
    const anne = page.locator('tbody tr').nth(3).locator('td.cell-data').first();
    await expect(anne).toHaveText('Anne');
    await anne.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Anne Marie');
    await page.locator('.settings-panel').click();

    // Valgt igen fylder det kun tomme celler.
    await expect(vis.locator('option').last()).toHaveText('+ Udfyld tomme korte navne');
    await vis.selectOption({ label: '+ Udfyld tomme korte navne' });
    await expect(vis).toHaveValue('Kort navn');
    await expect(page.locator('.toast, .notification').filter({ hasText: 'Alle elever har allerede et kort navn' })).toBeVisible();
    await expect.poll(() => shortOf(page)).toEqual(['Mads', 'Emil Ha.', 'Emil Ho.', 'Anne Marie', 'Lærke-Sofie']);

    // Og det står der efter en genindlæsning.
    await page.reload();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug?.state?.currentClass?.data?.[3]?.['Kort navn'] ?? null))
        .toBe('Anne Marie');
    expect(await page.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Kort navn');
});

test('Vis: står på et ID-felt: Kort navn finder selv navnekolonnen, uanset hvad den hedder', async ({ page }) => {
    await createClass(page, 'Kort navn ID', 'ID\tKaldenavn\tKøn\n101\tBo Berg\td\n102\tEmil Hansen\td\n103\tEmil Jensen\td\n104\tSara Lund\tp');
    const vis = page.locator('#id-column-select');
    await vis.selectOption('ID');
    await vis.selectOption({ label: '+ Lav kort navn (fornavn)' });
    await expect(page.locator('.toast, .notification').filter({ hasText: 'lavet ud fra "Kaldenavn"' })).toBeVisible();
    await expect.poll(() => shortOf(page)).toEqual(['Bo', 'Emil H.', 'Emil J.', 'Sara']);
    await expect(vis).toHaveValue('Kort navn');
});

test('Fornavn og Efternavn i hver sin kolonne: to Emil skilles ad på efternavnet', async ({ page }) => {
    // createClass venter på én overskrift med "Navn"; her er der to.
    await gotoAppReady(page);
    await page.evaluate(() => (window as any).appDebug.classStore.createClass('Kort navn to kolonner',
        'Fornavn\tEfternavn\tKøn\nEmil\tHansen\td\nEmil\tJensen\td\nSara\tLund\tp', true));
    await page.reload();
    const vis = page.locator('#id-column-select');
    await expect(vis).toBeVisible();
    await vis.selectOption('Fornavn');
    await vis.selectOption({ label: '+ Lav kort navn (fornavn)' });
    await expect(page.locator('.toast, .notification').filter({ hasText: 'lavet ud fra "Fornavn" og "Efternavn"' })).toBeVisible();
    await expect.poll(() => shortOf(page)).toEqual(['Emil H.', 'Emil J.', 'Sara']);
    expect(await page.evaluate(() => (window as any).appDebug.state.currentClass.columns)).toEqual(['Fornavn', 'Efternavn', 'Kort navn', 'Køn']);
});
