import { test, expect, type Page } from '@playwright/test';
import { createClass, gotoAppReady } from './helpers';

/**
 * Læreren står på Import & backup, og den åbne klasse slettes (634. gennemsyn).
 *
 * Siden er til alle klasser og kan stå uden en åben klasse. Alligevel lukkede
 * sletningen den og viste Oversigt: den indsatte liste var væk, og et åbent
 * "Disse klasser findes allerede" forsvandt, så gendannelsen stoppede uden en
 * kvittering. Fundet af frø 468 i tools/tur-to-faner.spec.ts.
 */
const NAME = '2a Slettes';
const LIST = 'Navn\nNora Ravn\nEmil Bruun\nOskar Lund';

const navView = (page: Page) => page.evaluate(() => (window as any).appDebug.state.navView);

async function goToImport(page: Page) {
    await page.locator('.nav-tab').filter({ hasText: 'Import' }).click();
    await expect.poll(() => navView(page)).toBe('import');
}

async function deleteOpenClass(page: Page) {
    await page.locator('.class-trigger').click();
    await page.locator('.class-list').first().locator('.class-item').filter({ hasText: NAME }).locator('.delete-btn').click();
    await page.locator('.modal-overlay').getByRole('button', { name: /^Slet/ }).click();
}

test('slettes klassen i en anden fane, bliver den indsatte liste stående', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, NAME);
    await goToImport(tabA);
    await tabA.getByRole('button', { name: /Indsæt tekst \/ Excel/ }).click();
    await tabA.locator('textarea').fill(LIST);
    // Valget om at erstatte gælder en klasse, der snart er væk.
    await tabA.getByRole('radio', { name: /Erstat elevlisten i/ }).check();

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText(NAME, { timeout: 30000 });
    await deleteOpenClass(tabB);

    await expect(tabA.locator('.toast').filter({ hasText: 'slettet i en anden fane' })).toBeVisible({ timeout: 10000 });
    expect(await navView(tabA)).toBe('import');
    await expect(tabA.locator('textarea')).toHaveValue(LIST);
    await expect(tabA.getByRole('radio', { name: /Erstat elevlisten i/ })).toHaveCount(0);

    // Og listen kan bruges til en ny klasse.
    await tabA.locator('.toast .toast-close').first().click();
    await tabA.getByPlaceholder('F.eks. 1.g Dansk').fill('Ny af listen');
    await tabA.getByRole('button', { name: 'Opret klasse' }).click();
    await expect(tabA.locator('.class-trigger')).toContainText('Ny af listen', { timeout: 10000 });
    await expect(tabA.locator('#table-container tbody tr')).toHaveCount(3);
});

test('slettes klassen i en anden fane, kan backuppen stadig gendannes', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, NAME);
    const backup = await tabA.evaluate(async () => {
        const { exportClasses } = await import(/* @vite-ignore */ '/src/js/modules/backup.js' as any);
        const file = (window as any).appDebug.state.currentClass.filename;
        return JSON.stringify((await exportClasses([file])).data);
    });
    await goToImport(tabA);
    await tabA.getByRole('button', { name: /^Upload fil eller gendan backup/ }).click();
    await tabA.locator('input[type=file]').first().setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await tabA.getByRole('button', { name: /^Importér Filer/i }).click();
    const dialog = tabA.locator('.collision-dialog[open]');
    await expect(dialog).toBeVisible();

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText(NAME, { timeout: 30000 });
    await deleteOpenClass(tabB);

    await expect(tabA.locator('.toast').filter({ hasText: 'slettet i en anden fane' })).toBeAttached({ timeout: 10000 });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect(tabA.locator('.toast').filter({ hasText: '1 klasse gendannet' })).toBeVisible({ timeout: 10000 });
    await expect(tabA.locator('.class-trigger')).toContainText(NAME);
    await expect(tabA.locator('#table-container tbody tr')).toHaveCount(12);
});

test('sletter læreren selv klassen fra Import & backup, bliver den indsatte liste stående', async ({ page }) => {
    await createClass(page, NAME);
    await goToImport(page);
    await page.getByRole('button', { name: /Indsæt tekst \/ Excel/ }).click();
    await page.locator('textarea').fill(LIST);
    await deleteOpenClass(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.currentClass)).toBeNull();
    await expect(page.locator('textarea')).toHaveValue(LIST);
    expect(await navView(page)).toBe('import');
});

// Med flere klasser åbner appen den næste. Listen var til den slettede klasse,
// så "Erstat elevlisten" må ikke stå valgt for den nye.
test('med flere klasser: "Erstat elevlisten" går ikke over på den næste klasse', async ({ page }) => {
    await createClass(page, '3b Naboklassen');
    await page.evaluate((name) => (window as any).appDebug.classStore.createClass(name, 'Navn\nTheo Sen\nAnna Riis\nPer Lund\n', true), NAME);
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass?.filename);
    await page.locator('.class-trigger').click();
    await page.locator('.class-list').first().getByRole('button', { name: NAME, exact: true }).click();
    await expect(page.locator('.class-trigger')).toContainText(NAME);
    await goToImport(page);
    await page.getByRole('button', { name: /Indsæt tekst \/ Excel/ }).click();
    await page.locator('textarea').fill(LIST);
    await page.getByRole('radio', { name: `Erstat elevlisten i ${NAME}` }).check();

    await deleteOpenClass(page);
    await expect(page.locator('.class-trigger')).toContainText('3b Naboklassen', { timeout: 10000 });
    await expect(page.getByRole('radio', { name: 'Erstat elevlisten i 3b Naboklassen' })).toBeVisible();
    expect(await navView(page)).toBe('import');
    await expect(page.locator('textarea')).toHaveValue(LIST);
    await expect(page.getByRole('radio', { name: 'Erstat elevlisten i 3b Naboklassen' })).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Opret klasse' })).toBeVisible();
    const students = await page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: any) => [c.name, c.content.data.length]));
    expect(students).toEqual([['3b Naboklassen', 12]]);
});
