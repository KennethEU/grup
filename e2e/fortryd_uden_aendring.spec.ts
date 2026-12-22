import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 557. gennemsyn: handlinger, der ender uden ændring, lægger intet
// fortryd-trin.
//
// Kort navn ("Udfyld tomme korte navne", når alle har et) og "Erstat
// elevlisten" med den samme liste tog et fortryd-billede, før de vidste, om
// noget blev ændret. Næste Ctrl+Z fortrød så ingenting. Samme fejl som
// efternøleren i 554. (latecomer_no_room.spec.ts). Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const undoCount = (p: Page) => p.evaluate(() => (window as any).appDebug.state._undoStack.length);

test('Udfyld tomme korte navne, når alle har et, lægger intet fortryd-trin', async ({ page }) => {
    await createClass(page, 'Fortryd kort navn', 'Navn\tKøn\nEmil Hansen\td\nAnna Berg\tp\nBo Dahl\td');
    const vis = page.locator('#id-column-select');
    await vis.selectOption({ label: '+ Lav kort navn (fornavn)' });
    const dialog = page.getByRole('dialog', { name: 'Kort navn' });
    await dialog.getByRole('button', { name: 'Lav kolonnen' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Kort navn');
    const before = await undoCount(page);

    await vis.selectOption({ label: '+ Udfyld tomme korte navne' });
    await dialog.getByRole('button', { name: 'Udfyld tomme celler' }).click();
    await expect(page.locator('.toast, .notification').filter({ hasText: 'Alle elever har allerede et kort navn' })).toBeVisible();
    expect(await undoCount(page)).toBe(before);
});

test('Erstat elevlisten med den samme liste lægger intet fortryd-trin', async ({ page }) => {
    const list = 'Navn\tKøn\nEmil Hansen\td\nAnna Berg\tp\nBo Dahl\td';
    await createClass(page, 'Fortryd erstat', list);
    const before = await undoCount(page);

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill(list);
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'Listen var den samme, så intet er ændret.' })).toBeVisible();
    expect(await undoCount(page)).toBe(before);
});

// 559. gennemsyn: Gendan grupper med alle elever og uden fravær ændrer ikke
// elevlisten. Ctrl+Z tager kun elevlisten tilbage, så trinnet var tomt.
test('Gendan grupper uden ændring i elevlisten lægger intet fortryd-trin', async ({ page }) => {
    await createClass(page, 'Fortryd gendan', 'Navn\nEmil Hansen\nAnna Berg\nBo Dahl\nIda Krog');
    await goToGroups(page);
    await generateGroups(page);
    const before = await undoCount(page);
    await page.locator('.action-pill, .pill-btn-sm').filter({ hasText: /^Gendan$/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Gendan grupper' })).toBeVisible();
    await page.locator('#rg-text').fill('Gruppe 1\nEmil Hansen\nAnna Berg\n\nGruppe 2\nBo Dahl\nIda Krog\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: '2 grupper gendannet' })).toBeVisible();
    expect(await undoCount(page)).toBe(before);
});
