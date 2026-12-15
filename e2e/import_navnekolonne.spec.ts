import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// Kritisk gennemgang 15/12 (F1): udsnittets note om ens navne kiggede altid på
// første kolonne. Med "Nr." først kom ingen note om to "Ane", og med "Køn"
// først stod der "Nogle elever har samme navn: K (4) og M (4)". Nu bruger
// noten samme kolonne som oprettelsen, og udsnittet siger, hvilken det er.
// Navnene er opdigtede.

async function openPaste(page: Page) {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
}
const lines = (head: string, rows: string[]) => [head, ...rows].join('\n');
const names = ['Ane', 'Bo', 'Cille', 'Dan', 'Eli', 'Fie', 'Gry', 'Ane'];

test('noten om ens navne ser på navnekolonnen, ikke på første kolonne', async ({ page }) => {
    await openPaste(page);
    const box = page.locator('.paste-preview');
    const field = page.locator('textarea:visible').first();

    await field.fill(lines('Nr.\tNavn', names.map((n, i) => `${i + 1}\t${n}`)));
    await expect(box.locator('.paste-preview__same-names')).toContainText('2 elever hedder Ane');
    await expect(box).toContainText('På gruppekortene står Navn.');

    await field.fill(lines('Navn\tNr.', names.map((n, i) => `${n}\t${i + 1}`)));
    await expect(box.locator('.paste-preview__same-names')).toContainText('2 elever hedder Ane');

    const unique = ['Ane', 'Bo', 'Cille', 'Dan', 'Eli', 'Fie', 'Gry', 'Hugo'];
    await field.fill(lines('Køn\tNavn', unique.map((n, i) => `${i % 2 ? 'M' : 'K'}\t${n}`)));
    await expect(box).toContainText('På gruppekortene står Navn.');
    await expect(box.locator('.paste-preview__same-names')).toHaveCount(0);
    // Rådet om at skrive "Navn" i første kolonne passer ikke, når der er kolonnenavne
    await expect(box).not.toContainText('skriv "Navn" øverst i første kolonne');
});
