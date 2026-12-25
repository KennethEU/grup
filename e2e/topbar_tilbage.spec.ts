import { test, expect, Page } from '@playwright/test';
import * as XLSX from '../src/vendor/xlsx.mjs';
import { createClass, createClassAndGoToGroups, generateGroups, closeRecipe, gotoAppReady } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Browserens Tilbage, mens et vindue fra topbjælken eller importen er åbent
// (609. gennemsyn). Knappen, et swipe og Alt+← sender intet tryk ind i siden.
// Vinduerne i modalState er prøvet i vindue_tilbage.spec.ts.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const tab = (page: Page) => page.evaluate(() => (window as any).appDebug.state.classViewTab);
const openMenu = (page: Page) => page.locator('.class-trigger').click();
async function expectInMenu(page: Page, ...names: string[]) {
    await openMenu(page);
    const menu = page.locator('.class-context .class-list');
    await expect(menu.locator('.class-item')).toHaveCount(names.length);
    for (const name of names) await expect(menu).toContainText(name);
}

const WINDOWS = {
    'Ny klasse': async (page: Page) => { await openMenu(page); await page.locator('.class-context .add-btn').click(); },
    'Omdøb klasse': async (page: Page) => { await openMenu(page); await page.locator('.class-context .edit-btn').first().click(); },
    'Slet klasse': async (page: Page) => { await openMenu(page); await page.locator('.class-context .delete-btn').first().click(); },
};

for (const [title, open] of Object.entries(WINDOWS)) {
    test(`Tilbage lukker "${title}"`, async ({ page }) => {
        await createClassAndGoToGroups(page, 'Topbar tilbage');
        await generateGroups(page);
        await closeRecipe(page);
        await open(page);
        await expect(page.getByRole('dialog', { name: title })).toBeVisible();

        await page.goBack();
        await expect.poll(() => tab(page)).toBe('students');
        await expect(page.locator('.modal-overlay')).toHaveCount(0);
        await expect(page.locator('body')).not.toHaveClass(/\bhas-modal\b/);
        await expect(page.locator('.class-context .class-list')).toHaveCount(0);
        // Klassen er urørt, og siden kan bruges
        await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
        await expect(page.locator('.group-card').first()).toBeVisible();
    });
}

test('Tilbage lukker Nyheder', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Nyheder tilbage');
    await generateGroups(page);
    await closeRecipe(page);
    await page.locator('.news-btn').click();
    await expect(page.locator('dialog.news-dialog[open]')).toBeVisible();
    await page.goBack();
    await expect.poll(() => tab(page)).toBe('students');
    await expect(page.locator('dialog.news-dialog[open]')).toHaveCount(0);
});

function backup(name: string, filename: string, student: string) {
    return { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([
        { filename, name: filename.replace('.csv', ''), columns: ['Navn'], data: [{ Navn: student }], rules: [], id_column: 'Navn' },
    ])) };
}

function twoSheets(name: string) {
    const wb = XLSX.utils.book_new();
    for (const [sheet, student] of [['2x', 'Cille'], ['2y', 'Dan']]) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Navn'], [student]]), sheet);
    }
    return { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) };
}

async function importFiles(page: Page, files: any[]) {
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type=file]').setInputFiles(files);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
}

// Første fil er oprettet, og den anden spørger om arket. Tilbage springer
// den anden over, men den første skal stå i menuen.
test('Tilbage midt i importen: den klasse, der nåede ind, står i menuen', async ({ page }) => {
    await createClass(page, 'Min klasse');
    await importFiles(page, [
        { name: '3k.csv', mimeType: 'text/csv', buffer: Buffer.from('Navn\nBo') }, twoSheets('to ark.xlsx'),
    ]);
    await expect(page.locator('dialog[open]')).toContainText('Hvilket ark');
    await page.goBack();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.navView)).toBe('class');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // Læreren bliver i sin egen klasse
    await expect(page.locator('tbody')).toContainText('Clara');
    await expectInMenu(page, '3k', 'Min klasse');
});

// Samme sted uden et vindue: læreren skifter til Eksportér, mens fil nummer to læses.
test('Eksportér midt i importen: læreren bliver på siden, og menuen følger med', async ({ page }) => {
    await createClass(page, 'Min klasse');
    await page.evaluate(() => {
        const read = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = async function () {
            if (this.name === 'to.csv') await new Promise<void>(resolve => { (window as any).releaseFileRead = resolve; });
            return read.call(this);
        };
    });
    await importFiles(page, [
        { name: '3k.csv', mimeType: 'text/csv', buffer: Buffer.from('Navn\nBo') },
        { name: 'to.csv', mimeType: 'text/csv', buffer: Buffer.from('Navn\nCille') },
    ]);
    await page.waitForFunction(() => Boolean((window as any).releaseFileRead));
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.evaluate(() => (window as any).releaseFileRead());
    await expectInMenu(page, '3k', 'Min klasse');
    expect(await page.evaluate(() => (window as any).appDebug.state.navView)).toBe('import');
    await expect(page.locator('.class-trigger')).toContainText('Min klasse');
});

// Backup nummer et er skrevet oven i den åbne klasse, som derfor er sluppet
// i hukommelsen. Går læreren Tilbage ved næste vindue, skal den åbnes igen.
test('Tilbage midt i to backupper: den overskrevne klasse åbnes igen', async ({ page }) => {
    await gotoAppReady(page);
    await page.evaluate(() => {
        const store = (window as any).appDebug.classStore;
        store.createClass('ena', 'Navn\nAnna');
        store.createClass('tob', 'Navn\nBo');
    });
    await page.reload();
    await expect(page.locator('tbody')).toContainText('Anna');
    await importFiles(page, [backup('1.json', 'ena.csv', 'Nye Anna'), backup('2.json', 'tob.csv', 'Nye Bo')]);
    await page.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect(page.locator('dialog[open] .collision-list')).toContainText('tob');
    await page.goBack();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('.class-trigger')).toContainText('ena');
    await expect(page.locator('tbody')).toContainText('Nye Anna');
});
