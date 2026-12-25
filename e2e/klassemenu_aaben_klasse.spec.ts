import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, stepGroupSize } from './helpers';

// 597. gennemsyn: et klik i klassemenuen på den klasse, der allerede er åben,
// hentede klassen forfra. Så var "Tidligere kørsler" og Ctrl+Z væk, uden at
// noget så anderledes ud. Desuden: sorteringen fulgte med over i næste klasse,
// og en kørsels elevtal var dagens fremmøde, ikke dem på kortene.

const CSV = 'Navn\tKøn\n' + Array.from({ length: 12 }, (_, i) =>
    `Elev ${String.fromCharCode(76 - i)}\t${i % 2 ? 'Pige' : 'Dreng'}`).join('\n');

async function pick(page: Page, name: string) {
    await page.locator('.class-trigger').click();
    await page.locator('.class-list .class-item button.name').filter({ hasText: name }).first().click();
    await expect(page.locator('.glass-dropdown')).toHaveCount(0);
    await expect(page.locator('.class-trigger')).toContainText(name);
}

const inState = (page: Page, key: string) =>
    page.evaluate((k) => {
        const s = (window as any).appDebug.state;
        return k === 'runs' ? s._runHistory.length : k === 'undo' ? s._undoStack.length : s.sortState.col;
    }, key);

test('et klik på den åbne klasse beholder Tidligere kørsler og Fortryd', async ({ page }) => {
    await createClass(page, '2a Åben', CSV);
    // En rettelse i elevlisten, der kan fortrydes.
    await page.evaluate(() => (window as any).appDebug.state._undoStack.push(
        JSON.parse(JSON.stringify((window as any).appDebug.state.currentClass.data))));
    const undo = await inState(page, 'undo');
    expect(undo).toBeGreaterThan(0);
    await goToGroups(page);
    await generateGroups(page);
    await stepGroupSize(page, -1);
    await generateGroups(page);
    await expect.poll(() => inState(page, 'runs')).toBe(1);

    await pick(page, '2a Åben');
    await page.waitForTimeout(500);
    expect(await inState(page, 'runs')).toBe(1);
    expect(await inState(page, 'undo')).toBe(undo);
    await expect(page.locator('.run-history-anchor .action-pill')).toBeEnabled();
});

test('en kørsel viser antallet af elever på kortene, også når fraværet er ændret siden', async ({ page }) => {
    await createClass(page, '2a Fravær', CSV);
    await goToGroups(page);
    await generateGroups(page);
    // To elever er væk i dag, og der dannes igen.
    await page.evaluate(() => {
        const rows = (window as any).appDebug.state.currentClass.data;
        rows[0]._excluded = true; rows[1]._excluded = true;
    });
    await stepGroupSize(page, -1);
    await generateGroups(page);
    await expect.poll(() => inState(page, 'runs')).toBe(1);
    await page.locator('.run-history-anchor .action-pill').click();
    await page.locator('.run-menu .chip').nth(1).hover();
    await expect(page.locator('.run-menu .info')).toContainText('12 elever');
});

test('sorteringen i én klasse følger ikke med over i den næste', async ({ page }) => {
    await createClass(page, '2a Sortér', CSV);
    // En ny, tom klasse fra menuen. Dér sorteres efter Navn.
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('3b Sortér');
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText('3b Sortér', { timeout: 30000 });
    await page.evaluate(() => { (window as any).appDebug.state.sortState = { col: 'Navn', dir: 'asc' }; });
    await pick(page, '2a Sortér');
    await expect.poll(() => inState(page, 'sort')).toBe(null);
    await expect(page.locator('tbody tr').first()).toContainText('Elev L');
});

// 639. gennemsyn: hele rækken fik farve og håndmarkør, men kun selve navnet tog
// imod klikket. I kanten af rækken skete der intet.
test('et klik i kanten af rækken vælger klassen', async ({ page }) => {
    await createClass(page, '2a Kant', CSV);
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('3b Kant');
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText('3b Kant', { timeout: 30000 });

    for (const [name, side] of [['2a Kant', 'top'], ['3b Kant', 'left'], ['2a Kant', 'bottom']]) {
        await expect(page.locator('.glass-dropdown')).toHaveCount(0);
        await page.locator('.class-trigger').click();
        const row = page.locator('.glass-dropdown .class-item').filter({ hasText: name });
        await page.waitForTimeout(300);   // menuen glider ind
        const box = (await row.boundingBox())!;
        await row.click({ position: {
            x: side === 'left' ? 4 : 40,
            y: side === 'top' ? 3 : side === 'bottom' ? box.height - 3 : box.height / 2,
        } });
        await expect(page.locator('.class-trigger'), `klik: ${side}`).toContainText(name, { timeout: 5000 });
    }
});
