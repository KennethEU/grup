import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, goToMatrix, goToStandard, clickGenerate, addTopics } from '../e2e/helpers';

// Lærertur (596. gennemsyn, 23/12 2026): matrixdagen på et stort hold, når
// stamgrupperne er dannet med Opdel. Tre gange testklassen (81 opdigtede
// elever), Opdel Sprog og grupper på 4. Der er kun tre med Spansk, så deres
// gruppe er den mindste kilde. To elever er væk, før matrixen dannes: én med
// Spansk og én med Tysk. Midt i timen kommer de to og tre nye (en med Spansk,
// en uden sprog og en med et sprog, ingen har: Italiensk). Tre udgaver:
//   gruppe: ingen emner, "Én fra hver" stamgruppe
//   opdel:  emnerne hedder det samme som sprogene, "Én fra hvert emne"
//   fire:   fire andre emner, matrixgrupper på 4
// Ikke en test med grænser: den skriver skøn, grupper og beskeder ud.
//
//   npx vite --port 5296 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5296 npx playwright test --config tools/tur.config.ts --fully-parallel tur-matrix-opdel
//
// Målt 23/12 (tre browsere, 20 sek. i alt, 0 konsolfejl): ingen fund. Skønnet
// i opskriften passede med det dannede, også med fravær i den lille pulje.
// Alle til stede stod i præcis én stamgruppe og én matrixgruppe, også efter en
// genindlæsning. Den nye med Spansk kom i den spanske stamgruppe. Italiensk
// har ingen gruppe, så hun kommer i den mindste (den spanske), og kvitteringen
// siger, at Opdel er brudt.
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS = ['Navn', 'Køn', 'Niveau', 'Sprog'];
// Hver kopi får sit eget bogstav, så ingen navne er ens.
const ROWS = ['', ' B', ' C'].flatMap((suffix) => C.rows.map((r: any) => ({ ...r, Navn: r.Navn + suffix })));
const paste = () => [COLS.join('\t'), ...ROWS.map((r: any) => COLS.map((c) => String(r[c] ?? '').trim()).join('\t'))].join('\n');
const NEW = [['Selma Kjær', 'Pige', 'Middel', 'Spansk'], ['Viggo Lund', 'Dreng', 'Høj', ''], ['Asta Brink', 'Pige', 'Lav', 'Italiensk']];

const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
async function texts(page: Page) {
    const toasts = (await page.locator('.toast').allInnerTexts()).map(norm);
    const hints = (await page.locator('.groups-hint, .hint, .notice, .gh-hint').allInnerTexts()).map(norm).filter(Boolean);
    return JSON.stringify({ toasts, hints: [...new Set(hints)] }, null, 1);
}

// Stamgrupper med blandet sprog, antal matrixgrupper, og om alle står ét sted.
async function report(page: Page, names: string[] = []) {
    return page.evaluate((watch) => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const rows = new Map<string, any>(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        const lang = (m: any) => String(rows.get(id(m))?.Sprog ?? '').trim().toLowerCase() || '(tom)';
        const homes = s.storedStandardGroups, matrix = s.storedMatrixGroups || [];
        const line = (g: any) => `${g.name}${g.topic ? ` [${g.topic}]` : ''}: ${g.members.map(lang).join(' ')}`;
        const present = [...rows.values()].filter((r) => !r._excluded).map((r) => String(r._rowId));
        const times = (gs: any[], m: string) => gs.filter((g) => g.members.map(id).includes(m)).length;
        const where = (n: string) => {
            const r = [...rows.values()].find((x) => x.Navn === n);
            if (!r) return `${n}: findes ikke`;
            const find = (gs: any[]) => gs.find((g) => g.members.map(id).includes(String(r._rowId)));
            const h = find(homes);
            return `${n} (${r.Sprog || 'tom'}${r._excluded ? ', væk' : ''}) → ${h ? line(h) : 'ingen stamgruppe'} | ${find(matrix)?.name ?? 'ingen matrixgruppe'}`;
        };
        return {
            tilStede: present.length, stamgrupper: homes.length,
            blandede: homes.filter((g: any) => new Set(g.members.map(lang)).size > 1).map(line),
            matrix: matrix.map((g: any) => g.members.filter((m: any) => !rows.get(id(m))?._excluded).length).join(' '),
            ikkeEnGang: present.filter((m) => times(homes, m) !== 1 || (matrix.length && times(matrix, m) !== 1)).map((m) => rows.get(m).Navn),
            hvem: watch.map(where),
        };
    }, names);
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

for (const variant of ['gruppe', 'opdel', 'fire']) {
    test(`matrix efter Opdel med 81 elever: ${variant}`, async ({ page, browserName }) => {
        test.setTimeout(90000);
        page.setDefaultTimeout(15000);
        const errors: string[] = [];
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        page.on('pageerror', (e) => errors.push(String(e)));
        const log = (...a: unknown[]) => console.log(`[${browserName} ${variant}]`, ...a.map((x) => typeof x === 'string' ? x : JSON.stringify(x, null, 1)));
        const shot = (n: string) => page.screenshot({ path: `${SHOT}/opdel-${variant}-${browserName}-${n}.png` });

        await createClass(page, 'Tur opdel matrix', paste());
        await goToGroups(page);
        await setGroupSize(page, 4);
        await addRecipeRule(page, { type: 'Opdel', column: 'Sprog' });
        if (variant === 'opdel') await addTopics(page, ['Tysk', 'Fransk', 'Spansk']);
        if (variant === 'fire') await addTopics(page, ['Klima', 'Velfærd', 'Medier', 'EU']);
        await closeRecipe(page);
        await clickGenerate(page);
        await page.waitForTimeout(800);
        log('stamgrupper', await report(page), await texts(page));

        // To væk: en med Spansk (den lille pulje) og en med Tysk.
        const away: string[] = await page.evaluate(() => {
            const d = (window as any).appDebug.state.currentClass.data;
            const once = (r: any) => d.filter((x: any) => x.Navn === r.Navn).length === 1;
            return ['spansk', 'tysk'].map((v) => d.find((r: any) => String(r.Sprog).trim().toLowerCase() === v && once(r)).Navn);
        });
        await tab(page, 'Elevliste');
        for (const n of away) await page.getByRole('checkbox', { name: `${n} er til stede`, exact: true }).uncheck();
        await tab(page, 'Grupper');
        await goToMatrix(page);
        const dialog = await openRecipe(page);
        await page.waitForTimeout(1200);
        log('opskriften før:', norm(await dialog.innerText()));
        await shot('1-opskrift');
        if (variant === 'fire') {
            await dialog.locator('.recipe__line').first().getByRole('button', { name: /fra hver/ }).click();
            await page.getByRole('button', { name: 'Pr. gruppe', exact: true }).click();
            await page.getByLabel('Elever pr. matrixgruppe').fill('4');
            await page.keyboard.press('Escape');
        }
        await closeRecipe(page);
        await clickGenerate(page);
        await page.waitForTimeout(800);
        log('matrix', await report(page, away), await texts(page));
        await openRecipe(page);
        log('opskriften efter:', norm(await dialog.innerText()));
        await closeRecipe(page);
        await shot('2-dannet');

        // Midt i timen: de to kommer, og der er tre nye.
        await tab(page, 'Elevliste');
        for (const row of NEW) await addRow(page, row);
        await page.waitForTimeout(800);
        await tab(page, 'Grupper');
        await page.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
        const win = page.locator('.modal-overlay');
        await win.waitFor();
        for (const n of away) await win.locator('.student-item').filter({ hasText: new RegExp(`${n}(?! [BC])`) }).locator('input').check();
        log('vinduet:', norm(await win.innerText()).slice(0, 900));
        await win.locator('.btn-confirm').click();
        await page.waitForTimeout(800);
        const watch = [...away, ...NEW.map((r) => r[0])];
        log('efter', await report(page, watch), await texts(page));
        await shot('3-efter');

        await page.reload();
        await page.waitForFunction(() => (window as any).appDebug?.state?.storedMatrixGroups?.length > 0, null, { timeout: 30000 });
        await tab(page, 'Grupper');
        await page.waitForTimeout(500);
        log('genindlæst', await report(page, watch), await texts(page));
        // Efter en genindlæsning kan appen stå på stamgrupperne i forvejen.
        if (await page.evaluate(() => (window as any).appDebug.state.activeView === 'matrix')) await goToStandard(page);
        await page.waitForTimeout(500);
        log('stamgrupperne', await texts(page));
        await shot('4-stam');
        log('konsolfejl:', errors.length, errors.slice(0, 3));
    });
}
