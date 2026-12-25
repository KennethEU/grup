import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// 621. gennemsyn: klassen har hele navne i Navn (som fra Lectio), og den nye
// liste har Fornavn og Efternavn hver for sig eller "Hansen, Emil". Før blev
// ingen genkendt: alle stod som både nye og forsvundne, og grupper og aftaler
// ville gå tabt. Navnene er opdigtede.

const cases = [
    {
        name: 'Fornavn og Efternavn',
        list: 'Fornavn\tEfternavn\tKøn\nEmil\tHansen\tM\nIda\tBjerre Lund\tK\nAnna\tHolm\tK',
        match: 'Eleverne kendes på navnet: listens kolonner "Fornavn" og "Efternavn" mod klassens kolonne "Navn".',
        gender: 'K',
    },
    {
        name: '"Efternavn, Fornavn" uden tabulator',
        list: 'Hansen, Emil\nBjerre Lund, Ida\nHolm, Anna',
        match: 'Eleverne kendes på navnet: listens første kolonne mod klassens kolonne "Navn".',
        gender: '',
    },
];

for (const c of cases) {
    test(`Erstat elevlisten genkender hele navne: ${c.name}`, async ({ page }) => {
        await createClass(page, 'Hele navne', 'Navn\tKøn\nEmil Hansen\tM\nIda Bjerre Lund\tK\nBo Dahl\tM');
        const rows = () => page.evaluate(() => (window as any).appDebug.state.currentClass.data
            .map((r: any) => [String(r._rowId), r.Navn, r.Køn]));
        const before = await rows();
        await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
        await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
        await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
        await page.locator('textarea:visible').first().fill(c.list);
        const preview = page.locator('.replace-preview');
        await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder/);
        await expect(preview.locator('.replace-preview__match')).toHaveText(c.match);
        await expect(preview).toContainText('Nye elever får hele navnet i "Navn", skrevet som "Anna Holm".');
        await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
        await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
        const after = await rows();
        expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
        expect(after[2].slice(1)).toEqual(['Anna Holm', c.gender]);
    });
}
