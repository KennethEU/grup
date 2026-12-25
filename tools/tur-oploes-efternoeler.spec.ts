import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, closeRecipe, goToMatrix, goToStandard, addTopics } from '../e2e/helpers';

// Lærertur (594. gennemsyn, 23/12 2026): "Opløs gruppen" og efternølere i samme
// time. Realistisk testklasse (opdigtede navne). Skriver det, læreren ser, ud i
// konsollen og tager skærmbilleder i TUR_DIR. Ikke en test med grænser.
//
//   npx vite --port 5241 --strictPort
//   TUR_DIR=<mappe> E2E_BASE_URL=http://localhost:5241 npx playwright test --config tools/tur.config.ts tur-oploes-efternoeler
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const OUT = process.env.TUR_DIR || 'test-results';
const cards = (page: Page) => page.locator('.group-card:not(.group-list-leave-active)');

function paste(): string {
    const cols: string[] = C.columns;
    return [cols.join('\t'), ...C.rows.map((r: any) => cols.map(c => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
}
/** Det, læreren ser på kortene: overskrift, emne og elever (et minus: fraværende). */
const show = async (page: Page, label: string) => {
    await page.waitForTimeout(700);
    const lines = await cards(page).evaluateAll(els => els.map(el => {
        const st = (window as any).appDebug.state;
        const id = (el as HTMLElement).dataset.groupId;
        const g = ((st.activeView === 'matrix' ? st.storedMatrixGroups : st.storedStandardGroups) || []).find((x: any) => x.name === id);
        return `  ${id}${g?.locked ? ' LÅST' : ''} [${g?.topic ?? '-'}] ${[...el.querySelectorAll('li .member-name-text')].map(e => e.textContent!.trim()).join(', ')}`;
    }));
    console.log(`${label}\n${lines.join('\n')}`);
    const hints = await page.locator('.gh-hint:visible').allInnerTexts();
    if (hints.length) console.log('  HINTS', hints.map(h => h.replace(/\n+/g, ' | ')));
};
const toasts = async (page: Page, label: string) => console.log(`${label} BESKEDER:`, await page.locator('.toast').allInnerTexts());
const idle = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
async function form(page: Page) {
    await generateGroups(page);
    await page.waitForTimeout(300);
    await idle(page);
    await closeRecipe(page);
}
/** Papirkurven på kortet: de første `n` elever i gruppe nr. `at`. */
async function reportAbsent(page: Page, at: number, n: number) {
    const card = cards(page).nth(at);
    const here = card.locator('li:not(.list-leave-active)');
    const size = await here.count();
    for (let i = 1; i <= n; i++) {
        await here.first().click();
        await card.getByRole('button', { name: 'Meld fraværende' }).click();
        await expect(here).toHaveCount(size - i);
    }
}
/** Fluebenet i elevlisten: de første `n` i gruppe nr. `at` bliver stående på kortet. */
const untick = (page: Page, at: number, n: number) => page.evaluate(([a, k]) => {
    const st = (window as any).appDebug.state;
    const ids = st.storedStandardGroups[a].members.slice(0, k).map(String);
    st.currentClass.data.forEach((r: any) => { if (ids.includes(String(r._rowId))) r._excluded = true; });
}, [at, n] as const);
async function latecomers(page: Page, count: number, shot: string) {
    await page.getByRole('button', { name: /Tilføj efternøler/ }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Tilføj efternøler' });
    console.log('VINDUE', (await dialog.innerText()).replace(/\n+/g, ' | '));
    for (let i = 0; i < count; i++) await dialog.locator('.student-item input[type="checkbox"]').nth(i).check();
    await page.screenshot({ path: shot });
    await dialog.locator('.btn-confirm').click();
    await page.waitForTimeout(500);
}
function watch(page: Page) {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    return errors;
}

test('to grupper opløses, og de fraværende kommer én efter én', async ({ page, browserName }) => {
    test.setTimeout(90000);
    const errors = watch(page);
    await createClass(page, 'Tur time', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(page, { type: 'Balancér', column: 'Karakter' });
    await addTopics(page, ['Klima', 'Energi', 'EU']);
    await form(page);
    await show(page, 'DANNET');
    // Alle på nær to: gruppen kan have fire eller fem.
    await reportAbsent(page, 1, await cards(page).nth(1).locator('li').count() - 2);
    await show(page, 'KUN TO TILBAGE');
    await page.screenshot({ path: `${OUT}/${browserName}-a1.png`, fullPage: true });
    await page.locator('.dissolve-group-btn').first().click();
    await show(page, 'FØRSTE OPLØST');
    const next = await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups[1].members.length);
    await untick(page, 1, next - 2);
    await show(page, 'FLERE ER VÆK');
    await page.locator('.dissolve-group-btn').first().click();
    await show(page, 'ANDEN OPLØST');
    await toasts(page, 'TO OPLØST');
    await page.screenshot({ path: `${OUT}/${browserName}-a2.png`, fullPage: true });
    await latecomers(page, 1, `${OUT}/${browserName}-a3.png`);
    await show(page, 'EN KOMMER');
    await toasts(page, 'EN KOMMER');
    await latecomers(page, 3, `${OUT}/${browserName}-a4.png`);
    await show(page, 'RESTEN KOMMER');
    await toasts(page, 'RESTEN KOMMER');
    await page.screenshot({ path: `${OUT}/${browserName}-a5.png`, fullPage: true });
    await page.reload();
    await goToGroups(page);
    await show(page, 'GENINDLÆST');
    console.log('FEJL', errors);
});

test('matrixdag: en matrixgruppe opløses, og to elever kommer', async ({ page, browserName }) => {
    test.setTimeout(90000);
    const errors = watch(page);
    await createClass(page, 'Tur matrix', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await form(page);
    await goToMatrix(page);
    await page.waitForTimeout(500);
    const dlg = page.locator('dialog.recipe-dialog[open]');
    await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
    await page.waitForTimeout(400);
    await idle(page);
    await closeRecipe(page);
    await show(page, 'MATRIX');
    const size = await cards(page).nth(1).locator('li').count();
    await reportAbsent(page, 1, size - 1);
    await show(page, 'MATRIX, KUN ÉN TILBAGE');
    await cards(page).nth(1).locator('.dissolve-group-btn').click();
    await show(page, 'MATRIX OPLØST');
    await toasts(page, 'MATRIX OPLØST');
    await page.screenshot({ path: `${OUT}/${browserName}-c1.png`, fullPage: true });
    await goToStandard(page);
    await show(page, 'STAMGRUPPERNE');
    await goToMatrix(page);
    await latecomers(page, 2, `${OUT}/${browserName}-c2.png`);
    await show(page, 'TO KOMMER I MATRIXEN');
    await toasts(page, 'TO KOMMER');
    await goToStandard(page);
    await show(page, 'STAMGRUPPERNE EFTER');
    await page.screenshot({ path: `${OUT}/${browserName}-c3.png`, fullPage: true });
    console.log('FEJL', errors);
});
