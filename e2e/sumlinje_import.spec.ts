import { test, expect } from '@playwright/test';
import { gotoAppReady } from './helpers';

// Lærerturen 11/12 kl. 19 (342. gennemsyn): en klasseliste fra Excel med en
// sumlinje nederst ("Gennemsnit"). Før blev den en elev, og udsnittet skjulte
// den i "… og 1 elev mere". Nu springes den over med en besked, og udsnittet
// viser altid den sidste elev, så rod nederst kan ses.
const LIST = 'Navn\tKøn\tKarakter\n' +
    ['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans']
        .map((n, i) => `${n}\t${i % 2 ? 'M' : 'K'}\t${[10, 7, 12, 4][i % 4]}`).join('\n') +
    '\n\t\t\nGennemsnit\t\t8,25\n';

test('en sumlinje nederst bliver ikke en elev, og udsnittet viser den sidste elev', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('3.a');
    await page.locator('textarea:visible').first().fill(LIST);

    const box = page.locator('.paste-preview');
    await expect(box.locator('.paste-preview__summary')).toContainText('8 elever');
    await expect(box).toContainText('Sidste linje ("Gennemsnit") er sprunget over');
    // De første fem, antallet imellem og den sidste.
    await expect(box.locator('.paste-preview__gap')).toHaveText('… 2 elever mere …');
    await expect(box.locator('tbody tr').last()).toContainText('Hans');

    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('.paste-preview')).toHaveCount(0, { timeout: 30000 });
    // Klassen åbnes, når fanen har fået låsen (classLock.js): vent på den.
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.currentClass?.data?.map((r: any) => r.Navn) ?? null))
        .toEqual(['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans']);
});

// 568. gennemsyn: en sumlinje ØVERST, over kolonnenavnene. Før blev den en
// elev, og "Navn" blev også en elev, så klassen fik kolonnerne Info 1, Info 2.
test('en sumlinje over kolonnenavnene bliver ikke en elev', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('3.b');
    const top = 'Gennemsnit\t\t8,25\n' + LIST.replace('\n\t\t\nGennemsnit\t\t8,25\n', '\n');
    await page.locator('textarea:visible').first().fill(top);

    const box = page.locator('.paste-preview');
    await expect(box.locator('.paste-preview__summary')).toContainText('8 elever');
    await expect(box).toContainText('Linjen "Gennemsnit" øverst er sprunget over');
    await expect(box.locator('thead')).toContainText('Karakter');
});
