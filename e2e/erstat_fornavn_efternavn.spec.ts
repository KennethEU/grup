import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// 458. gennemsyn: en klasse med navnet delt i Fornavn og Efternavn. Før
// parrede "Erstat elevlisten" kun på Vis-kolonnen (Fornavn): Emil Hansen gik
// ud, Emil Berg kom ind, og udsnittet sagde "0 nye, 0 forsvinder". Emil
// Hansen blev stående, og Emil Berg kom aldrig med. Navnene er opdigtede.

test('Erstat elevlisten parrer på både Fornavn og Efternavn', async ({ page }) => {
    await createClass(page, 'Delte navne', 'Fornavn\tEfternavn\tKøn\nEmil\tHansen\tM\nAnna\tBerg\tK\nBo\tDahl\tM');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill('Fornavn\tEfternavn\tKøn\nEmil\tBerg\tM\nAnna\tBerg\tK\nBo\tDahl\tM');
    const preview = page.locator('.replace-preview');
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder/);
    await expect(preview).toContainText('Nye: Emil Berg');
    await expect(preview).toContainText('Forsvinder: Emil Hansen');
    await expect(preview.locator('.replace-preview__match')).toHaveText(
        'Eleverne kendes på navnet: listens kolonner "Fornavn" og "Efternavn" mod klassens kolonner "Fornavn" og "Efternavn".');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    const rows = await page.evaluate(() => (window as any).appDebug.state.currentClass.data
        .map((r: any) => [r.Fornavn, r.Efternavn, r.Køn]));
    expect(rows).toEqual([['Emil', 'Berg', 'M'], ['Anna', 'Berg', 'K'], ['Bo', 'Dahl', 'M']]);
});
