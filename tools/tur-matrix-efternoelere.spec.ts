import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, goToMatrix, clickGenerate } from '../e2e/helpers';

// Lærertur (515. gennemsyn, 19/12 2026): matrixdagen en uge efter stamgrupperne.
// Klassen (testdata/realistisk_klasse.json, 27 elever) får stamgrupper på 4
// med Fordel Køn og Klyng Sprog. En uge efter er en ny elev kommet i klassen
// (skrevet ind med "+ Elev", aldrig i en stamgruppe), og én er syg. Læreren
// går til Matrix-runde og trykker Dan grupper. Midt i timen kommer endnu en
// ny elev, som tilføjes med "Tilføj efternøler" i matrixen. Ikke en test med
// grænser: den skriver klik, beskeder og gruppernes sammensætning ud og
// tager skærmbilleder.
//
//   npx vite --port 5291 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5291 npx playwright test --config tools/tur.config.ts tur-matrix-efternoelere
//
// Målt 19/12 (tre browsere, 0 konsolfejl): den nye elev fra ugen før kommer
// med i matrixen uden stamgruppe, og beskeden siger det. Efternøleren i timen
// tager 2 klik og kommer i en stamgruppe og en matrixgruppe; ingen stamgruppe
// kom over 5 til stede. To fund, rettet: kvitteringens anden linje sagde
// "→ Gruppe 4" uden "matrixgruppe" (06cc97e8), og da læreren bagefter gav den
// nye elev en stamgruppe, sagde matrixen "Stamgrupperne er ændret … Dan
// matrixen igen" (515., extendMatrixOrigins med onlyWithoutHome).
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS = C.columns.filter((c: string) => c !== 'Bemærkning');
const paste = () => [COLS.join('\t'), ...C.rows.map((r: any) => COLS.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

// To opdigtede nye elever (Navn, Køn, Karakter, Snit, Niveau, Sprog, Emne).
const NEW_WEEK = ['Selma Kjær', 'Pige', '7', '', 'Middel', 'Tysk', ''];
const NEW_LESSON = ['Viggo Lund', 'Dreng', '10', '', 'Høj', 'Fransk', ''];

const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
async function texts(page: Page) {
    const toasts = (await page.locator('.toast').allInnerTexts()).map(norm);
    const hints = (await page.locator('.groups-hint, .hint, .notice, .gh-hint').allInnerTexts()).map(norm).filter(Boolean);
    return { toasts, hints: [...new Set(hints)] };
}

// Hver matrixgruppe: hvor mange fra hver stamgruppe, og hvem der ikke har en.
async function matrixReport(page: Page, names: string[]) {
    return page.evaluate((names) => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const byId = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        const home = new Map<string, number>();
        s.storedStandardGroups.forEach((g: any, i: number) => g.members.map(id).forEach((m: string) => home.set(m, i + 1)));
        // Til stede pr. stamgruppe (en syg elev står stadig i sin stamgruppe).
        const homeSizes = s.storedStandardGroups.map((g: any) => g.members.map(id)
            .filter((m: string) => !(byId.get(m) as any)?._excluded).length).join(' ');
        const rows = (s.storedMatrixGroups || []).map((g: any, i: number) => {
            const ids = g.members.map(id);
            const src = ids.map((m: string) => home.get(m) ?? '?');
            const mark = ids.some((m: string) => names.includes((byId.get(m) as any)?.Navn)) ? ' *' : '';
            return `M${i + 1}${mark} (${ids.length}): ${src.sort((a: any, b: any) => String(a).localeCompare(String(b), 'da', { numeric: true })).join(',')}`;
        });
        const where = names.map((n) => {
            const r: any = s.currentClass.data.find((x: any) => x.Navn === n);
            if (!r) return `${n}: findes ikke`;
            const rid = String(r._rowId);
            const mi = (s.storedMatrixGroups || []).findIndex((g: any) => g.members.map(id).includes(rid));
            return `${n}: stamgruppe ${home.get(rid) ?? 'ingen'}, matrixgruppe ${mi < 0 ? 'ingen' : mi + 1}`;
        });
        return { homeSizes, rows, where };
    }, names);
}

async function addRow(page: Page, cells: string[]) {
    await page.locator('#add-row-btn').click();
    for (let i = 0; i < cells.length; i++) {
        if (cells[i]) await page.keyboard.type(cells[i]);
        await page.keyboard.press('Tab');
    }
    await page.keyboard.press('Escape');
}

test('matrixdagen med en ny elev og en efternøler', async ({ page, browserName }) => {
    test.setTimeout(180000);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const log = (...a: unknown[]) => console.log(`[${browserName}]`, ...a);

    await createClass(page, 'Tur matrix', paste());
    await goToGroups(page);
    await openRecipe(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
    await closeRecipe(page);
    await page.locator('#generate-groups-btn, button:has-text("Dan grupper")').first().click();
    await page.waitForFunction(() => (window as any).appDebug.state.storedStandardGroups?.length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    log('stamgrupper:', (await matrixReport(page, [])).homeSizes);

    // En uge efter: én ny elev i klassen, én syg.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    const sick = C.rows[5].Navn;
    await page.locator('tbody tr').filter({ has: page.getByText(sick, { exact: true }) })
        .locator('.cell-checkbox input').nth(1).uncheck();
    await addRow(page, NEW_WEEK);
    await page.waitForTimeout(1000);
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT}/matrix-${browserName}-1-stamgrupper.png` });
    log('stamgrupper en uge efter:', JSON.stringify(await texts(page)));

    // Matrixdagen: Matrix-runde, Dan grupper.
    await goToMatrix(page);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOT}/matrix-${browserName}-2-foer.png` });
    log('matrix før dannelsen:', JSON.stringify(await texts(page)));
    const dialog = await openRecipe(page);
    log('opskriften:', norm(await dialog.innerText()).slice(0, 900));
    await closeRecipe(page);
    await clickGenerate(page);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOT}/matrix-${browserName}-3-dannet.png` });
    log('matrix dannet:', JSON.stringify(await texts(page)));
    let rep = await matrixReport(page, [NEW_WEEK[0], sick]);
    log('matrix:\n  ' + rep.rows.join('\n  ') + '\n  ' + rep.where.join('\n  '));

    // Midt i timen: endnu en ny elev.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await addRow(page, NEW_LESSON);
    await page.waitForTimeout(1000);
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT}/matrix-${browserName}-4-ny-i-timen.png` });
    log('matrix med ny elev:', JSON.stringify(await texts(page)));
    let clicks = 0;
    const btn = page.getByRole('button', { name: 'Tilføj efternøler' }).first();
    if (await btn.count()) {
        clicks++; await btn.click();
        const win = page.locator('.modal-overlay');
        await win.waitFor();
        await page.screenshot({ path: `${SHOT}/matrix-${browserName}-5-vindue.png` });
        const checked = await win.locator('.student-item').filter({ has: page.locator('input:checked') }).allInnerTexts();
        log('valgt fra start:', JSON.stringify(checked.map(norm)));
        log('vinduets tekst:', norm(await win.locator('.subtitle').innerText()));
        clicks++; await win.locator('.btn-confirm').click();
        await page.waitForTimeout(800);
    }
    await page.screenshot({ path: `${SHOT}/matrix-${browserName}-6-efter.png` });
    log(`efter (${clicks} klik):`, JSON.stringify(await texts(page)));
    rep = await matrixReport(page, [NEW_WEEK[0], NEW_LESSON[0], sick]);
    log('stamgrupper:', rep.homeSizes, '\n  ' + rep.rows.join('\n  ') + '\n  ' + rep.where.join('\n  '));

    // Næste uge: Selma har stadig ingen stamgruppe. Læreren går tilbage til
    // Stamgrupperne og tilføjer hende dér. Matrixen må ikke blive forældet.
    await page.getByRole('button', { name: /Stamgrupperne/ }).click();
    await page.waitForTimeout(600);
    log('stamgrupperne igen:', JSON.stringify(await texts(page)));
    const btn2 = page.getByRole('button', { name: 'Tilføj efternøler' }).first();
    if (await btn2.count()) {
        await btn2.click();
        const win = page.locator('.modal-overlay');
        await win.waitFor();
        const checked = await win.locator('.student-item').filter({ has: page.locator('input:checked') }).allInnerTexts();
        log('valgt fra start:', JSON.stringify(checked.map(norm)));
        await win.locator('.btn-confirm').click();
        await page.waitForTimeout(800);
    }
    await page.screenshot({ path: `${SHOT}/matrix-${browserName}-7-stamgruppe.png` });
    log('efter stamgruppen:', JSON.stringify(await texts(page)));
    await page.getByRole('button', { name: /Matrix-runde/ }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT}/matrix-${browserName}-8-matrix.png` });
    log('matrixen bagefter:', JSON.stringify(await texts(page)));
    rep = await matrixReport(page, [NEW_WEEK[0], NEW_LESSON[0], sick]);
    log('stamgrupper:', rep.homeSizes, '\n  ' + rep.rows.join('\n  ') + '\n  ' + rep.where.join('\n  '));
    log('konsolfejl:', errors.length, errors.slice(0, 3));
});
