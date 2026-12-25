import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// To hold samlet i én klasse, hvor en elev på hvert hold hedder Emil Hansen
// (607. gennemsyn). Holdet står længst til højre, og de tre første celler er
// ens. Før stod der "Emil Hansen (nr. 1 i elevlisten)", selv om læreren kender
// dem på holdet. Navnene er opdigtede.

const HEADER = 'Navn\tKøn\tNiveau\tSprog\tHold';
const EMIL_A = 'Emil Hansen\tDreng\tMellem\tTysk\t2a';
const EMIL_B = 'Emil Hansen\tDreng\tMellem\tTysk\t2b';
const REST = ['Anna Holm\tPige\tHøj\tFransk\t2a', 'Bo Lund\tDreng\tLav\tTysk\t2a', 'Dorte Krog\tPige\tHøj\tTysk\t2b'];
const CSV = [HEADER, EMIL_A, ...REST, EMIL_B].join('\n');

test('aftalen siger, hvilket hold Emil er fra', async ({ page }) => {
    await createClass(page, 'To hold', CSV);
    for (const i of [1, 4]) {
        await page.locator('tbody tr').nth(i).locator('.cell-checkbox input').first().check();
    }
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: /Undgå hinanden/ }).click();
    const names = page.getByRole('dialog', { name: 'Aftaler', exact: true }).locator('.avoid-row .student-names');
    await expect(names).toContainText('Emil Hansen (2b)');
    await expect(names).not.toContainText('i elevlisten');
});

test('Erstat elevlisten: et navn i tvivl tælles ikke som både ny og forsvundet', async ({ page }) => {
    await createClass(page, 'To hold', CSV);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const box = page.locator('textarea:visible').first();
    const preview = page.locator('.replace-preview');

    // Bo er gået ud, og Zenia er ny. Holdet skiller de to Emil ad (607., Kenneths ja
    // 25/12 2026), så ingen er i tvivl.
    await box.fill([HEADER, EMIL_A, REST[0], REST[2], EMIL_B, 'Zenia Ny\tPige\tHøj\tTysk\t2b'].join('\n'));
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/4 elever bliver · 1 ny · 1 forsvinder$/);
    await expect(preview.locator('.replace-preview__by-hold')).toContainText('Emil Hansen (2a), Emil Hansen (2b)');

    // Den ene Emil har skiftet hold: så er de to i tvivl.
    await box.fill([HEADER, EMIL_A, REST[0], REST[2], EMIL_B.replace('2b', '2c'), 'Zenia Ny\tPige\tHøj\tTysk\t2b'].join('\n'));
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder ·\s+1 navn i tvivl/);
    await expect(preview.locator('.replace-preview__list')).toHaveText(['Nye: Zenia Ny', 'Forsvinder: Bo Lund']);
    await expect(page.getByRole('button', { name: 'Erstat elevlisten', exact: true })).toBeDisabled();

    // Uden tvivl er der intet at tælle, og knappen virker igen.
    await box.fill([HEADER, REST[0], REST[2]].join('\n'));
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/2 elever bliver · 0 nye · 3 forsvinder$/);
    await expect(page.getByRole('button', { name: 'Erstat elevlisten', exact: true })).toBeEnabled();
});
