import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, goToMatrix, clickGenerate, addTopics } from '../e2e/helpers';

// Lærertur (574. gennemsyn, 22/12 2026): matrixdagen med et stort hold.
// Tre gange testklassen (81 opdigtede elever) får stamgrupper på 4. Samme
// dag, som matrixen dannes, mangler otte: fem med fluebenet i elevlisten og
// tre med "Meld fraværende" på kortet. Midt i timen kommer fire af dem og to
// helt nye elever. To udgaver:
//   emner:  fem emner på stamgrupperne, "Én fra hver" (et emne pr. plads)
//   fire:   ingen emner, matrixgrupper på 4 fra hver sin stamgruppe
// Ikke en test med grænser: den skriver beskeder, størrelser og antallet af
// matrixgrupper med to fra samme kilde ud, og tager skærmbilleder.
//
//   npx vite --port 5291 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5291 npx playwright test --config tools/tur.config.ts tur-matrix-stort-hold
//
// Målt 22/12 (tre browsere, 0 konsolfejl, matrixen dannet på under 1 sek.):
// ingen matrixgruppe fik to fra samme kilde, alle til stede stod i præcis én,
// og alt var ens efter en genindlæsning. To fund, rettet: noten lovede "to
// fra samme emne", selvom de overskydende var fraværende, og en ny elev tog
// pladsen i en gruppe, en fraværende hørte til i (returningFirst). Et åbent:
// emnet kan flytte en, der kommer tilbage (tools/maal-tilbage-emne.mjs).
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS = C.columns.filter((c: string) => c !== 'Bemærkning');
// Hver kopi får sit eget bogstav, så ingen navne er ens.
const ROWS = ['', ' B', ' C'].flatMap((suffix) => C.rows.map((r: any) => ({ ...r, Navn: r.Navn + suffix })));
const paste = () => [COLS.join('\t'), ...ROWS.map((r: any) => COLS.map((c: string) => String(r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
const NEW = [['Selma Kjær', 'Pige', '7', '', 'Middel', 'Tysk', ''], ['Viggo Lund', 'Dreng', '10', '', 'Høj', 'Fransk', '']];

const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
async function texts(page: Page) {
    const toasts = (await page.locator('.toast').allInnerTexts()).map(norm);
    const hints = (await page.locator('.groups-hint, .hint, .notice, .gh-hint').allInnerTexts()).map(norm).filter(Boolean);
    return JSON.stringify({ toasts, hints: [...new Set(hints)] }, null, 1);
}

// Størrelserne (kun til stede) og matrixgrupper med to fra samme kilde.
async function report(page: Page) {
    return page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const away = new Set(s.currentClass.data.filter((r: any) => r._excluded).map((r: any) => String(r._rowId)));
        const byTopic = s.currentClass.matrixSettings?.matrixRepresentationType !== 'group'
            && s.storedStandardGroups.some((g: any) => g.topic);
        const home = new Map<string, string>();
        s.storedStandardGroups.forEach((g: any) => g.members.map(id).forEach((m: string) => home.set(m, byTopic ? g.topic || g.name : g.name)));
        const sizes = (gs: any[]) => gs.map((g) => g.members.map(id).filter((m: string) => !away.has(m)).length).join(' ');
        let twice = 0, without = 0, awayInMatrix = 0;
        const seen = new Map<string, number>();
        for (const g of s.storedMatrixGroups || []) {
            const ids = g.members.map(id);
            ids.forEach((m: string) => seen.set(m, (seen.get(m) || 0) + 1));
            awayInMatrix += ids.filter((m: string) => away.has(m)).length;
            const src = ids.map((m: string) => home.get(m)).filter(Boolean);
            without += ids.length - src.length;
            if (new Set(src).size < src.length) twice++;
        }
        const present = s.currentClass.data.filter((r: any) => !r._excluded).map((r: any) => String(r._rowId));
        return {
            present: present.length, away: away.size, home: sizes(s.storedStandardGroups),
            matrix: sizes(s.storedMatrixGroups || []), 'to fra samme kilde': twice, 'uden stamgruppe': without,
            'fraværende i matrixen': awayInMatrix,
            'til stede uden matrixgruppe': present.filter((m: string) => !seen.has(m)).length,
            'i to matrixgrupper': [...seen.values()].filter((n) => n > 1).length,
        };
    });
}

async function addRow(page: Page, cells: string[]) {
    await page.locator('#add-row-btn').click();
    for (const c of cells) {
        if (c) await page.keyboard.type(c);
        await page.keyboard.press('Tab');
    }
    await page.keyboard.press('Escape');
}
const tab = (page: Page, name: string) => page.locator('.nav-tab').filter({ hasText: name }).click();

for (const variant of ['emner', 'fire']) {
    test(`matrixdagen med 81 elever: ${variant}`, async ({ page, browserName }) => {
        test.setTimeout(240000);
        const errors: string[] = [];
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        page.on('pageerror', (e) => errors.push(String(e)));
        const log = (...a: unknown[]) => console.log(`[${browserName} ${variant}]`, ...a);
        const shot = (n: string) => page.screenshot({ path: `${SHOT}/stor-${variant}-${browserName}-${n}.png` });

        await createClass(page, 'Tur stor matrix', paste());
        await goToGroups(page);
        await setGroupSize(page, 4);
        await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
        await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
        if (variant === 'emner') await addTopics(page, ['Klima', 'Velfærd', 'Medier', 'EU', 'Ulighed']);
        await closeRecipe(page);
        await clickGenerate(page);
        await page.waitForTimeout(800);
        log('stamgrupper', await report(page));

        // Matrixdagen: tre væk med kortet, fem med fluebenet.
        const names: string[] = await page.evaluate(() => {
            const s = (window as any).appDebug.state;
            const id = (m: any) => String(typeof m === 'object' ? m.id : m);
            const nameOf = (i: string) => s.currentClass.data.find((r: any) => String(r._rowId) === i).Navn;
            // To fra Gruppe 1, resten fra hver sin gruppe. Testklassen har to
            // elever med samme navn; dem springer turen over.
            const count = (n: string) => s.currentClass.data.filter((r: any) => r.Navn === n).length;
            const g = s.storedStandardGroups.map((x: any) => ({ members: x.members.filter((m: any) => count(nameOf(id(m))) === 1) }));
            return [[0, 0], [0, 1], [3, 0], [5, 0], [7, 0], [9, 1], [11, 0], [13, 0]].map(([a, b]) => nameOf(id(g[a].members[b])));
        });
        for (const n of names.slice(0, 3)) {
            await page.locator('.group-card li').filter({ hasText: new RegExp(`^\\s*${n}(?! [BC])`) }).first().click();
            await page.getByRole('button', { name: 'Meld fraværende' }).click();
            await page.waitForTimeout(700);
        }
        await tab(page, 'Elevliste');
        for (const n of names.slice(3)) await page.getByRole('checkbox', { name: `${n} er til stede`, exact: true }).uncheck();
        await tab(page, 'Grupper');
        await page.waitForTimeout(500);

        await goToMatrix(page);
        const dialog = await openRecipe(page);
        if (variant === 'fire') {
            await dialog.getByTestId('large-matrix').getByRole('button').click();
        }
        await page.waitForTimeout(500);
        log('opskriften før:', norm(await dialog.innerText()));
        await closeRecipe(page);
        const t0 = Date.now();
        await clickGenerate(page);
        log('dannet på ms', Date.now() - t0);
        await page.waitForTimeout(800);
        log('matrix', await report(page), await texts(page));
        await openRecipe(page);
        log('opskriften efter:', norm(await dialog.innerText()));
        await shot('1-opskrift');
        await closeRecipe(page);
        await shot('2-dannet');

        // Midt i timen: to helt nye, og fire af de otte kommer.
        await tab(page, 'Elevliste');
        for (const row of NEW) await addRow(page, row);
        await page.waitForTimeout(800);
        await tab(page, 'Grupper');
        await page.waitForTimeout(500);
        log('med to nye', await texts(page));
        await page.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
        const win = page.locator('.modal-overlay');
        await win.waitFor();
        for (const n of [names[0], names[1], names[3], names[4]]) {
            await win.locator('.student-item').filter({ hasText: new RegExp(`${n}(?! [BC])`) }).locator('input').check();
        }
        await shot('3-vindue');
        log('vinduet:', norm(await win.innerText()));
        await win.locator('.btn-confirm').click();
        await page.waitForTimeout(800);
        await shot('4-efter');
        log('efter', await report(page), await texts(page));

        await page.reload();
        await page.waitForFunction(() => (window as any).appDebug?.state?.storedMatrixGroups?.length > 0, null, { timeout: 30000 });
        await tab(page, 'Grupper');
        await page.waitForTimeout(500);
        log('genindlæst', await report(page), await texts(page));
        log('konsolfejl:', errors.length, errors.slice(0, 3));
    });
}
