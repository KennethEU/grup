import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openRecipe, createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, closeRecipe, goToMatrix, goToStandard, addTopics } from '../e2e/helpers';

// Lærertur (592. gennemsyn, 22/12 2026): Opdel sammen med låste grupper og
// emner, og "Opløs gruppen", når der også er en matrix. Realistisk testklasse
// (opdigtede navne). Skriver det, læreren ser, ud i konsollen og tager
// skærmbilleder i TUR_DIR. Ikke en test med grænser.
//
//   npx vite --port 5241 --strictPort
//   TUR_DIR=<mappe> E2E_BASE_URL=http://localhost:5241 npx playwright test --config tools/tur.config.ts tur-opdel-laas
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const OUT = process.env.TUR_DIR || 'test-results';

function paste(): string {
    const cols: string[] = C.columns;
    return [cols.join('\t'), ...C.rows.map((r: any) => cols.map(c => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
}

/** Hver gruppe på én linje: navn, lås, emne, værdierne i Opdel-kolonnen og antal til stede. */
const show = (page: Page, label: string, column: string, matrix = false) => page.evaluate(([l, col, m]) => {
    const st = (window as any).appDebug.state;
    const by = new Map(st.currentClass.data.map((r: any) => [String(r._rowId), r]));
    const list = (m ? st.storedMatrixGroups : st.storedStandardGroups) || [];
    return `${l}\n` + list.map((g: any) => {
        const n: Record<string, number> = {};
        g.members.forEach((id: any) => { const r: any = by.get(String(id)); const v = String(r?.[col as string] ?? '').trim().toLowerCase() || '(tom)'; n[v] = (n[v] || 0) + 1; });
        const away = g.members.filter((id: any) => (by.get(String(id)) as any)?._excluded).length;
        return `  ${g.name}${g.locked ? ' LÅST' : ''} [${g.topic ?? '-'}] ${JSON.stringify(n)}${away ? ` (${away} væk)` : ''}`;
    }).join('\n');
}, [label, column, matrix] as const).then(t => console.log(t));

const idle = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
async function form(page: Page) {
    await generateGroups(page);
    await page.waitForTimeout(300);
    await idle(page);
    await page.waitForTimeout(400);
}
async function recipeText(page: Page, label: string) {
    console.log(`${label}:`, (await (await openRecipe(page)).innerText()).replace(/\n+/g, ' | '));
    await closeRecipe(page);
}
const toasts = async (page: Page, label: string) => console.log(`${label} BESKEDER:`, await page.locator('.toast').allInnerTexts());
/** Lås de første `count` grupper, hvor alle har `value` i kolonnen (eller alle, hvis count er 99). */
const lock = async (page: Page, column: string, value: string, count: number) => {
    const names: string[] = await page.evaluate(([col, val, n]) => {
        const st = (window as any).appDebug.state;
        const by = new Map(st.currentClass.data.map((r: any) => [String(r._rowId), r]));
        return st.storedStandardGroups.map((g: any, i: number) => [i, g]).filter(([, g]: any) => !g.locked && g.members.every((id: any) =>
            String((by.get(String(id)) as any)?.[col as string] ?? '').trim().toLowerCase() === val)).slice(0, n as number).map(([i]: any) => String(i));
    }, [column, value, count] as const);
    for (const i of names) await page.locator('.group-card').nth(Number(i)).locator('.lock-btn').click();
};
function watch(page: Page) {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    return errors;
}

test('Opdel, låse og emner', async ({ page, browserName }) => {
    test.setTimeout(400000);
    const errors = watch(page);
    await createClass(page, 'Tur opdel', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Opdel', column: 'Sprog' });
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await recipeText(page, 'FØR');
    await openRecipe(page);
    await form(page);
    await show(page, 'UDEN EMNER', 'Sprog');
    await recipeText(page, 'UDEN EMNER');
    await lock(page, 'Sprog', 'tysk', 1);
    // Emnerne hedder det samme som Opdel-værdierne, og en gruppe er låst uden emne
    await openRecipe(page);
    await addTopics(page, ['Fransk', 'Tysk', 'Spansk']);
    await form(page);
    await show(page, 'EMNER SOM OPDEL, TYSK GRUPPE LÅST UDEN EMNE', 'Sprog');
    await recipeText(page, 'EMNER SOM OPDEL');
    await page.screenshot({ path: `${OUT}/${browserName}-1.png`, fullPage: true });
    await lock(page, 'Sprog', 'fransk', 1);
    await form(page);
    await show(page, 'EN LÅST I HVER', 'Sprog');
    // Hele den tyske pulje låst
    await lock(page, 'Sprog', 'tysk', 99);
    await recipeText(page, 'TYSK HELT LÅST, FØR DANNELSEN');
    await form(page);
    await show(page, 'TYSK HELT LÅST', 'Sprog');
    await recipeText(page, 'TYSK HELT LÅST');
    await page.screenshot({ path: `${OUT}/${browserName}-2.png`, fullPage: true });
    // Antal grupper: låste + 1, men to puljer tilbage (fransk og spansk)
    const locked = await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups.filter((g: any) => g.locked).length);
    await setGroupSize(page, locked + 1, 'number');
    await recipeText(page, `ANTAL ${locked + 1}`);
    await page.locator('.recipe-bar .recipe__go').click();
    await page.waitForTimeout(1500);
    await toasts(page, `ANTAL ${locked + 1}`);
    await page.screenshot({ path: `${OUT}/${browserName}-3.png`, fullPage: true });
    await closeRecipe(page);
    await setGroupSize(page, locked + 2, 'number');
    await closeRecipe(page);
    await form(page);
    await show(page, `ANTAL ${locked + 2}`, 'Sprog');
    await recipeText(page, `ANTAL ${locked + 2}`);
    console.log('FEJL', errors);
});

test('Opløs gruppen under Opdel, med matrix', async ({ page, browserName }) => {
    test.setTimeout(400000);
    const errors = watch(page);
    await createClass(page, 'Tur opløs', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Opdel', column: 'Sprog' });
    await addTopics(page, ['Klima', 'Energi', 'EU']);
    await form(page);
    await closeRecipe(page);
    await goToMatrix(page);
    await page.waitForTimeout(500);
    const dlg = page.locator('dialog.recipe-dialog[open]');
    await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
    await page.waitForTimeout(400);
    await idle(page);
    await closeRecipe(page);
    await show(page, 'MATRIX', 'Sprog', true);
    await goToStandard(page);
    // To væk i den første franske gruppe
    const gone: string = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const by = new Map(st.currentClass.data.map((r: any) => [String(r._rowId), r]));
        const g = st.storedStandardGroups.find((x: any) => x.members.every((id: any) => (by.get(String(id)) as any).Sprog === 'Fransk'));
        g.members.slice(0, g.members.length - 2).forEach((id: any) => { (by.get(String(id)) as any)._excluded = true; });
        return g.name;
    });
    await page.waitForTimeout(400);
    await show(page, `FØR OPLØS (${gone})`, 'Sprog');
    console.log('KNAPPER', await page.locator('.dissolve-group-btn').evaluateAll(b => b.map(x => x.getAttribute('aria-label'))));
    await page.screenshot({ path: `${OUT}/${browserName}-4.png`, fullPage: true });
    await page.locator(`.dissolve-group-btn[aria-label="Opløs gruppen: ${gone.replace('Group', 'Gruppe')}"]`).click();
    await page.waitForTimeout(400);
    await show(page, 'OPLØST', 'Sprog');
    await toasts(page, 'OPLØST');
    await page.screenshot({ path: `${OUT}/${browserName}-5.png`, fullPage: true });
    await goToMatrix(page);
    await page.waitForTimeout(500);
    console.log('MATRIX EFTER', (await page.locator('.groups-panel, main').first().innerText()).slice(0, 1500).replace(/\n+/g, ' | '));
    await page.screenshot({ path: `${OUT}/${browserName}-6.png`, fullPage: true });
    await goToStandard(page);
    await page.getByRole('button', { name: 'Fortryd', exact: true }).first().click();
    await page.waitForTimeout(400);
    await show(page, 'FORTRUDT', 'Sprog');
    await goToMatrix(page);
    await page.waitForTimeout(500);
    console.log('MATRIX EFTER FORTRYD', (await page.locator('.groups-panel, main').first().innerText()).slice(0, 500).replace(/\n+/g, ' | '));
    await goToStandard(page);
    // Efternøleren, hvis egen pulje er helt låst. En af de fraværende er lagt i
    // papirkurven og står uden for den låste gruppe; de andre er kommet.
    await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const away = st.currentClass.data.filter((r: any) => r._excluded);
        const id = String(away[0]._rowId);
        away.slice(1).forEach((r: any) => { r._excluded = false; });
        st.storedStandardGroups.forEach((g: any) => { g.members = g.members.filter((m: any) => String(m) !== id); });
    });
    await page.waitForTimeout(300);
    await lock(page, 'Sprog', 'fransk', 99);
    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    console.log('VINDUE', (await page.locator('.modal-overlay').innerText()).replace(/\n+/g, ' | '));
    await page.locator('.student-item input[type="checkbox"]').first().check();
    await page.locator('.btn-confirm').click();
    await page.waitForTimeout(800);
    await show(page, 'EFTERNØLER, FRANSK HELT LÅST', 'Sprog');
    await toasts(page, 'EFTERNØLER');
    await page.screenshot({ path: `${OUT}/${browserName}-7.png`, fullPage: true });
    console.log('FEJL', errors);
});
