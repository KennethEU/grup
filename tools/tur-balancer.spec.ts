import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, generateGroups, goToMatrix } from '../e2e/helpers';

// Lærertur (582. gennemsyn, 22/12 2026): siger Balancér det samme alle steder?
// Klassen (testdata/realistisk_klasse.json, 27 elever) får grupper på 4 med
// Balancér Karakter. Efter hvert skridt skrives gruppernes snit fra kortene ud
// ved siden af de snit, turen selv regner, afstanden til snittet, mærket og
// noterne. Ikke en test med grænser: læs udskriften.
//
//   npx vite --port 5197 --strictPort --no-open   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5197 npx playwright test --config tools/tur.config.ts tur-balancer
//
// Målt 22/12 (tre browsere, 0 konsolfejl): kortenes snit og mærket er enige i alle
// skridt. Mærket går væk efter en flytning i hånden, og med låste grupper gælder
// det kun de nye grupper. Balancér blev aldrig brudt i turen; noten prøves i
// e2e/balancer_note.spec.ts.
//
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS = C.columns.filter((c: string) => c !== 'Bemærkning');
const paste = () => [COLS.join('\t'), ...C.rows.map((r: any) => COLS.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

/** Snit pr. gruppe (kun til stede), låste med *, og hele klassens snit og spænd. */
async function count(page: Page, matrix = false) {
    const own = await page.evaluate((m) => {
        const s = (window as any).appDebug.state;
        const num = (r: any) => { const t = String(r?.Karakter ?? '').trim().replace(',', '.'); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; };
        const avg = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
        const here = s.currentClass.data.filter((r: any) => !r._excluded);
        const row = new Map(here.map((r: any) => [String(r._rowId), r]));
        const all = here.map(num).filter((v: any) => v !== null);
        const groups = (m ? s.storedMatrixGroups : s.storedStandardGroups).map((g: any) => {
            const v = g.members.map((id: any) => num(row.get(String(id?._rowId ?? id)))).filter((x: any) => x !== null);
            return `${v.length ? avg(v).toFixed(2) : '-'}(${v.length}/${g.members.length})${g.locked ? '*' : ''}`;
        }).join(' ');
        return `klassen ${avg(all).toFixed(2)}, 5 % af spændet ${(0.05 * (Math.max(...all) - Math.min(...all))).toFixed(2)}: ${groups}`;
    }, matrix);
    const shown = await page.locator('.group-card:not(.group-list-leave-active) .group-average').allTextContents();
    return `${own}\n   vist: ${shown.map((t) => t.replace(/\s+/g, ' ').trim()).join(' | ')}`;
}

test('Balancér fra ende til anden', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    let step = 0;
    const report = async (what: string, matrix = false) => {
        step++;
        await page.waitForTimeout(700);
        const clean = (list: string[]) => list.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
        const outside = clean(await page.locator('.gh-hint, .recipe-bar__warn, .toast').allInnerTexts());
        await page.screenshot({ path: `${SHOT}/balancer-${browserName}-${step}.png` });
        const dialog = await openRecipe(page);
        await page.waitForTimeout(300);
        const line = dialog.locator('.recipe__line--rule').first();
        const mark = await line.locator('.rule-mark').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
        const notes = clean(await dialog.locator('.gh-hint').allInnerTexts());
        await page.screenshot({ path: `${SHOT}/balancer-${browserName}-${step}-opskrift.png` });
        await closeRecipe(page);
        console.log(`[${browserName}] ${step}. ${what}\n   kort: ${await count(page, matrix)}\n   mærke: ${JSON.stringify(mark)}\n   opskrift: ${JSON.stringify(notes)}\n   side: ${JSON.stringify(outside)}`);
    };

    await createClass(page, 'Tur Balancer', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Balancér', column: 'Karakter' });
    await generateGroups(page);
    await closeRecipe(page);
    await page.getByRole('button', { name: 'Tags' }).click();
    await report('dannet');

    // Flyt den første elev med et tal fra gruppe 1 til gruppe 2 med knappen på
    // kortet (en elev uden tal ændrer ikke snittet).
    const withNumber = await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const row = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        return s.storedStandardGroups[0].members.findIndex((id: any) => /^-?\d+$/.test(String((row.get(String(id?._rowId ?? id)) as any)?.Karakter ?? '').trim()));
    });
    const cards = page.locator('.group-card:not(.group-list-leave-active)');
    await cards.nth(0).locator('li').nth(Math.max(0, withNumber)).click();
    await cards.nth(1).locator('.receive-picked-btn').click();
    await report('en elev flyttet fra gruppe 1 til 2');

    await cards.nth(0).locator('.lock-btn').click();
    await cards.nth(1).locator('.lock-btn').click();
    await page.locator('.recipe-bar .recipe__go').click();
    await page.waitForFunction(() => !(window as any).appDebug.state.isGenerating, null, { timeout: 60000 });
    await page.waitForTimeout(800);
    await report('gruppe 1 og 2 låst, dannet igen');

    await cards.nth(0).locator('.lock-btn').click();
    await cards.nth(1).locator('.lock-btn').click();
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    for (const name of [C.rows[2].Navn === C.rows[3].Navn ? C.rows[1].Navn : C.rows[2].Navn, C.rows[9].Navn]) {
        await page.locator('tbody tr').filter({ has: page.getByText(name, { exact: true }) }).locator('.cell-checkbox input').nth(1).uncheck();
    }
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await report('to elever meldt væk, ikke dannet igen');
    await page.locator('.recipe-bar .recipe__go').click();
    await page.waitForFunction(() => !(window as any).appDebug.state.isGenerating, null, { timeout: 60000 });
    await page.waitForTimeout(800);
    await report('dannet igen uden de to');

    await goToMatrix(page);
    await addRecipeRule(page, { type: 'Balancér', column: 'Karakter' });
    await generateGroups(page);
    await closeRecipe(page);
    await report('matrix', true);
    console.log(`[${browserName}] konsolfejl: ${errors.length} ${errors.slice(0, 3).join(' | ')}`);
});
