import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// 459. gennemsyn: "Vis:" står på "Kort navn", og læreren sætter en ny liste
// med fulde navne ind under "Erstat elevlisten". Før blev der parret på de
// korte navne ("Emil" mod "Emil Hansen"): ingen blev genkendt, og de nye fik
// hele navnet i "Kort navn" og en tom "Navn". Navnene er opdigtede.

test('Erstat elevlisten med "Kort navn" under Vis parrer på de fulde navne', async ({ page }) => {
    await createClass(page, 'Korte navne', 'Navn\tKøn\nEmil Hansen\td\nAnna Berg\tp\nBo Dahl\td');
    await page.locator('#id-column-select').selectOption({ label: '+ Lav kort navn (fornavn)' });
    await page.getByRole('dialog', { name: 'Kort navn' }).getByRole('button', { name: 'Lav kolonnen' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Kort navn');

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill('Emil Hansen\nAnna Berg\nEmil Berg');
    const preview = page.locator('.replace-preview');
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder/);
    await expect(preview).toContainText('Nye: Emil Berg');
    await expect(preview).toContainText('Forsvinder: Bo Dahl');
    await expect(preview).toContainText('Nye elever får et kort navn i "Kort navn" ud fra navnet.');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    const rows = await page.evaluate(() => (window as any).appDebug.state.currentClass.data
        .map((r: any) => [r.Navn, r['Kort navn'], r.Køn]));
    expect(rows).toEqual([['Emil Hansen', 'Emil', 'd'], ['Anna Berg', 'Anna', 'p'], ['Emil Berg', 'Emil B.', '']]);
});

// 624. gennemsyn: med "Kort navn" under Vis skrev "+ Elev" navnet i
// "Kort navn", og Navn var tom. Siden 25/12 2026 kommer navnet i Navn
// (kort_navn_ny_elev.spec.ts), men gemte klasser kan have sådan en elev, og
// eleven skal stadig genkendes i en ny liste.
test('en elev, der kun har sit navn i "Kort navn", bliver i klassen', async ({ page }) => {
    await createClass(page, 'Kort og ny', 'Navn\tKøn\nEmil Hansen\td\nAnna Berg\tp');
    await page.locator('#id-column-select').selectOption({ label: '+ Lav kort navn (fornavn)' });
    await page.getByRole('dialog', { name: 'Kort navn' }).getByRole('button', { name: 'Lav kolonnen' }).click();
    await page.locator('#add-row-btn').click();
    await page.keyboard.type('Theo Sen');
    await page.keyboard.press('Tab');
    // Som klassen så ud før 25/12 2026.
    await page.evaluate(() => {
        const row = (window as any).appDebug.state.currentClass.data.find((r: any) => r.Navn === 'Theo Sen');
        row.Navn = '';
        row['Kort navn'] = 'Theo Sen';
    });
    const theo = () => page.evaluate(() => (window as any).appDebug.state.currentClass.data
        .find((r: any) => r['Kort navn'] === 'Theo Sen')?._rowId);
    await expect.poll(theo).toBeTruthy();
    const id = await theo();

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill('Emil Hansen\nTheo Sen\nIda Lund');
    const preview = page.locator('.replace-preview');
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder/);
    await expect(preview).toContainText('Forsvinder: Anna Berg');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    expect(await theo()).toBe(id);
});
