import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// 460. gennemsyn: klassen har Fornavn og Efternavn, og læreren sætter en
// liste med fulde navne ind (fx fra Lectio) under "Erstat elevlisten". Før
// blev der parret på Fornavn alene ("Emil" mod "Emil Hansen"): ingen blev
// genkendt, og alle stod som både Nye og Forsvinder. Navnene er opdigtede.

test('Erstat elevlisten med fulde navne mod Fornavn og Efternavn', async ({ page }) => {
    await createClass(page, 'Delte navne', 'Fornavn\tEfternavn\tKøn\nEmil\tHansen\td\nAnna Marie\tBerg\tp\nBo\tDahl\td');

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill('Emil Hansen\nAnna Marie Berg\nIda Sofie Holm');
    const preview = page.locator('.replace-preview');
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder/);
    await expect(preview).toContainText('Nye: Ida Sofie Holm');
    await expect(preview).toContainText('Forsvinder: Bo Dahl');
    await expect(preview).toContainText('Nye elever får det sidste ord i navnet i "Efternavn" og resten i "Fornavn".');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    const rows = await page.evaluate(() => (window as any).appDebug.state.currentClass.data
        .map((r: any) => [r.Fornavn, r.Efternavn, r.Køn]));
    expect(rows).toEqual([['Emil', 'Hansen', 'd'], ['Anna Marie', 'Berg', 'p'], ['Ida Sofie', 'Holm', '']]);
});
