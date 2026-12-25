import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, generateGroups, goToMatrix } from '../e2e/helpers';

// Lærertur (580. gennemsyn, 22/12 2026): siger Fordel det samme alle steder?
// Klassen (testdata/realistisk_klasse.json, 27 elever) får grupper på 4 med
// Fordel Køn. Efter hvert skridt (dan, flyt en elev i hånden, lås to grupper og
// dan igen, to fraværende, matrix) skrives optællingen af kortene ud ved siden
// af mærket og noterne i opskriften. Ikke en test med grænser: læs udskriften.
//
//   npx vite --port 5197 --strictPort --no-open   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5197 npx playwright test --config tools/tur.config.ts tur-fordel
//
// Målt 22/12 (tre browsere, 0 konsolfejl): mærke, note og kort er enige efter
// en dannelse, med låste grupper, uden de fraværende og i matrixen. Efter en
// flytning i hånden gik mærket væk, men noten blev og kunne være forkert (0
// drenge i gruppe 1, "så lige, som klassen tillader"). Rettet samme dag: noten
// går nu væk sammen med mærket (580., docs/grupper.md).
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS = C.columns.filter((c: string) => c !== 'Bemærkning');
const paste = () => [COLS.join('\t'), ...C.rows.map((r: any) => COLS.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

/** Drenge, piger og andre pr. gruppe (kun til stede), låste med *. */
async function count(page: Page, matrix = false) {
    return page.evaluate((m) => {
        const s = (window as any).appDebug.state;
        const row = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        return (m ? s.storedMatrixGroups : s.storedStandardGroups).map((g: any) => {
            const v = g.members.map((id: any) => row.get(String(id?._rowId ?? id))).filter((r: any) => r && !r._excluded)
                .map((r: any) => String(r['Køn']).trim().toLowerCase());
            const n = (k: string) => v.filter((x: string) => x === k).length;
            return `${n('dreng')}d${n('pige')}p${v.length - n('dreng') - n('pige') ? '+' + (v.length - n('dreng') - n('pige')) : ''}${g.locked ? '*' : ''}`;
        }).join(' ');
    }, matrix);
}

test('Fordel fra ende til anden', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    let step = 0;
    const report = async (what: string, matrix = false) => {
        step++;
        await page.waitForTimeout(700);
        const clean = (list: string[]) => list.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
        const outside = clean(await page.locator('.gh-hint, .recipe-bar__warn, .toast').allInnerTexts());
        await page.screenshot({ path: `${SHOT}/fordel-${browserName}-${step}.png` });
        const dialog = await openRecipe(page);
        await page.waitForTimeout(300);
        const line = dialog.locator('.recipe__line--rule').first();
        const mark = await line.locator('.rule-mark').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
        const notes = clean(await dialog.locator('.gh-hint').allInnerTexts());
        await page.screenshot({ path: `${SHOT}/fordel-${browserName}-${step}-opskrift.png` });
        await closeRecipe(page);
        console.log(`[${browserName}] ${step}. ${what}\n   kort: ${await count(page, matrix)}\n   mærke: ${JSON.stringify(mark)}\n   opskrift: ${JSON.stringify(notes)}\n   side: ${JSON.stringify(outside)}`);
    };

    await createClass(page, 'Tur Fordel', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await generateGroups(page);
    await closeRecipe(page);
    await report('dannet');

    // Flyt en dreng fra gruppe 1 til gruppe 2 med knappen på kortet.
    const boy = await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const row = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        return s.storedStandardGroups[0].members.findIndex((id: any) => String((row.get(String(id?._rowId ?? id)) as any)?.['Køn']).trim().toLowerCase() === 'dreng');
    });
    const cards = page.locator('.group-card:not(.group-list-leave-active)');
    await cards.nth(0).locator('li').nth(Math.max(0, boy)).click();
    await cards.nth(1).locator('.receive-picked-btn').click();
    await report('en dreng flyttet fra gruppe 1 til 2');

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
    await report('to drenge meldt væk, ikke dannet igen');
    await page.locator('.recipe-bar .recipe__go').click();
    await page.waitForFunction(() => !(window as any).appDebug.state.isGenerating, null, { timeout: 60000 });
    await page.waitForTimeout(800);
    await report('dannet igen uden de to');

    await goToMatrix(page);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await generateGroups(page);
    await closeRecipe(page);
    await report('matrix', true);
    console.log(`[${browserName}] konsolfejl: ${errors.length} ${errors.slice(0, 3).join(' | ')}`);
});
