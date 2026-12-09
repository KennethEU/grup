import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// To elever med samme navn i "Gerne med én af" og i Aftaler (282. gennemsyn).
// Før stod "Emil Hansen" to gange i valget, og i Aftaler kunne læreren ikke se,
// hvilken Emil aftalen handlede om. Nu står elevens andre celler i parentes:
// "Emil Hansen (Dreng, 4)". En skjult kolonne står aldrig i parentesen.
// Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CSV =
    'Navn\tKøn\tKarakter\n' +
    'Anna Holm\tPige\t7\nEmil Hansen\tDreng\t4\nBo Lund\tDreng\t2\n' +
    'Emil Hansen\tDreng\t10\nDorte Krog\tPige\t12\nFrida Bach\tPige\t7';

async function checkRow(page: Page, index: number) {
    await page.locator('tbody tr').nth(index).locator('.cell-checkbox input').first().check();
}

test('ens navne skilles ad i Gerne med én af og i Aftaler', async ({ page }) => {
    await createClass(page, 'Ens navne aftaler', CSV);
    // Anna og begge Emil Hansen (række 1 og 3).
    await checkRow(page, 0);
    await checkRow(page, 1);
    await checkRow(page, 3);
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: /Gerne med én af/ }).click();
    const choice = page.getByRole('dialog', { name: 'Gerne med én af' });
    await expect(choice.locator('.radio-option')).toHaveText(['Anna Holm', 'Emil Hansen (Dreng, 4)', 'Emil Hansen (Dreng, 10)']);

    await choice.getByRole('radio', { name: 'Emil Hansen (Dreng, 4)' }).check();
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/gerne.png` });
    await expect(choice.locator('.preview')).toHaveText(
        'Emil Hansen (Dreng, 4) kommer helst i gruppe med Anna Holm eller Emil Hansen (Dreng, 10).');
    await choice.getByRole('button', { name: 'Lav aftalen' }).click();

    const dialog = page.getByRole('dialog', { name: 'Aftaler', exact: true });
    await expect(dialog.locator('.avoid-row .student-names')).toHaveText(
        'Emil Hansen (Dreng, 4) gerne med én af Anna Holm eller Emil Hansen (Dreng, 10)');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/aftaler.png` });
    await page.locator('.avoid-modal-close').click();

    // Skjul indholdet i Karakter: så er cellerne ens, og pladsen i elevlisten står.
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        cls.hiddenColumns = ['Karakter'];
    });
    await page.locator('#together-list-btn').click();
    await expect(dialog.locator('.avoid-row .student-names')).toHaveText(
        'Emil Hansen (nr. 2 i elevlisten) gerne med én af Anna Holm eller Emil Hansen (nr. 4 i elevlisten)');
    await expect(dialog).not.toContainText('10');
    await page.locator('.avoid-modal-close').click();

    // Sorteret efter Køn står drengene øverst: Emil (4), Bo, Emil (10). Så er
    // den anden Emil nr. 3 på skærmen, og det er det tal, læreren skal se.
    await page.locator('thead th').filter({ hasText: 'KØN' }).first().click();
    await expect(page.locator('tbody tr').nth(2)).toContainText('Emil Hansen');
    await page.locator('#together-list-btn').click();
    await expect(dialog.locator('.avoid-row .student-names')).toHaveText(
        'Emil Hansen (nr. 1 i elevlisten) gerne med én af Anna Holm eller Emil Hansen (nr. 3 i elevlisten)');
});

test('ens navne skilles ad i efternøler-vinduet', async ({ page }) => {
    await createClass(page, 'Ens navne efternoeler', CSV);
    await goToGroups(page);
    await generateGroups(page);
    // Begge Emil Hansen tages ud af deres grupper, som om de kom for sent.
    await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const emils = s.currentClass.data.filter((r: any) => r.Navn === 'Emil Hansen').map((r: any) => String(r._rowId));
        for (const g of s.storedStandardGroups) {
            g.members = g.members.filter((m: any) => !emils.includes(String(m?._rowId ?? m)));
        }
    });
    // Beskeden over grupperne siger, hvilke to Emil der mangler en gruppe.
    await expect(page.locator('.gh-hint').filter({ hasText: 'står ikke i nogen gruppe' })).toContainText(
        'Emil Hansen (Dreng, 4) og Emil Hansen (Dreng, 10) er mødt');
    await page.locator('button.action-pill[title="Tilføj efternøler"]').click();
    const dialog = page.locator('.modal-overlay');
    await expect(dialog.locator('.student-name')).toHaveText(['Emil Hansen (Dreng, 4)', 'Emil Hansen (Dreng, 10)']);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/efternoeler.png` });

    // Kvitteringen efter "Tilføj" siger også, hvilken Emil der kom hvorhen.
    await dialog.locator('.btn-confirm').click();
    const toast = page.locator('.toast').filter({ hasText: 'Tilføjet' });
    await expect(toast).toContainText('Emil Hansen (Dreng, 4) →');
    await expect(toast).toContainText('Emil Hansen (Dreng, 10) →');
});

// Gendan grupper nævner dem, der bliver markeret fraværende. To ens navne
// skilles ad som i resten af appen (290. gennemsyn).
test('ens navne skilles ad i Gendans liste over fraværende', async ({ page }) => {
    await createClass(page, 'Ens navne gendan', CSV);
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.action-pill, .pill-btn-sm').filter({ hasText: /^Gendan$/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Gendan grupper' })).toBeVisible();
    await page.locator('#rg-text').fill('Gruppe 1\nAnna Holm\nBo Lund\n\nGruppe 2\nDorte Krog\nFrida Bach\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await expect(page.locator('.checkline')).toContainText('(2)');
    await expect(page.locator('.section-note').filter({ hasText: 'Emil Hansen' })).toHaveText(
        'Emil Hansen (Dreng, 4); Emil Hansen (Dreng, 10)');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/gendan.png` });
});

// Motorens noter efter Dan grupper (engineRun.js) skiller også ens navne ad.
// Begge Emil Hansen har en tom Karakter og ellers ens celler, så pladsen i
// elevlisten står (290. gennemsyn).
test('ens navne skilles ad i motorens note efter Dan grupper', async ({ page }) => {
    await createClass(page, 'Ens navne motor', CSV);
    await goToGroups(page);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        for (const r of cls.data) if (r.Navn === 'Emil Hansen') r.Karakter = '';
        cls.rules = [{ type: 'aggregate', column: 'Karakter' }];
    });
    await generateGroups(page);
    const note = page.locator('.gh-hint--last').filter({ hasText: 'danner grupper for sig' });
    await expect(note).toContainText('Emil Hansen (nr. 2 i elevlisten), Emil Hansen (nr. 4 i elevlisten)');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/motor.png` });
});
