import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, clickGenerate, goToMatrix } from '../e2e/helpers';

// Lærertur (586. gennemsyn, 22/12 2026): Ensartede sammen med låste grupper, på
// Karakter (tal) og Niveau (rangeret). Klassen er testdata/realistisk_klasse.json.
// Efter hvert skridt skrives gruppernes værdier ud (* = låst, ! = ikke ensartet
// nok efter turens eget regnestykke) ved siden af mærket og noterne. Ikke en
// test med grænser: læs udskriften.
//
//   npx vite --port 5197 --strictPort --no-open   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5197 npx playwright test --config tools/tur.config.ts tur-ensartede
//
// Målt 22/12 (tre browsere, 0 konsolfejl): låste grupper står stille, og mærket
// følger motorens grænse. Fundet og rettet: er alt undtagen den laveste og den
// højeste gruppe låst, sagde noten "det bedste, denne klasse tillader", men det
// var låsene. Set, ikke rettet (forslag 586. i TODO.md): grænsen for tal regnes
// på de FRIE elevers spænd (spec. 6.7), så den bliver strengere, når de højeste
// er låst. I Firefox blev grupperne med 12 og 10 låst, og så faldt grænsen fra
// 5,63 til 2,50. Gruppen med -3, 0, 2 og 2 var grøn før og blev "Ikke helt",
// selv om den var den samme ("anderledes med de fries spænd" i udskriften).
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS = C.columns.filter((c: string) => c !== 'Bemærkning');
const paste = () => [COLS.join('\t'), ...C.rows.map((r: any) => COLS.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
const ORDER = ['Lav', 'Middel', 'Høj'];

/** Værdierne pr. gruppe (til stede), * = låst, ! = turens eget "ikke ensartet nok". */
async function count(page: Page, column: string, matrix = false) {
    return page.evaluate(({ m, column, ORDER }) => {
        const s = (window as any).appDebug.state;
        const num = (r: any) => {
            const t = String(r?.[column] ?? '').trim();
            if (column === 'Niveau') { const i = ORDER.findIndex((o: string) => o.toLowerCase() === t.toLowerCase()); return i < 0 ? null : i + 1; }
            return /^-?\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : null;
        };
        const here = s.currentClass.data.filter((r: any) => !r._excluded);
        const row = new Map(here.map((r: any) => [String(r._rowId), r]));
        const groups = (m ? s.storedMatrixGroups : s.storedStandardGroups);
        const locked = new Set(groups.filter((g: any) => g.locked).flatMap((g: any) => g.members.map(String)));
        const spanOf = (rows: any[]) => { const v = rows.map(num).filter((x: any) => x !== null) as number[]; return v.length ? Math.max(...v) - Math.min(...v) : 0; };
        const limit = (span: number) => Math.max(1, 0.1 * (span / 2) ** 2);
        const all = limit(spanOf(here)); const free = limit(spanOf(here.filter((r: any) => !locked.has(String(r._rowId)))));
        const text = groups.map((g: any) => {
            const v = g.members.map((id: any) => num(row.get(String(id)))).filter((x: any) => x !== null).sort((a: number, b: number) => a - b);
            const mean = v.reduce((a: number, b: number) => a + b, 0) / v.length;
            const vr = v.reduce((a: number, b: number) => a + (b - mean) ** 2, 0) / v.length;
            const bad = (l: number) => (column === 'Niveau' ? v[v.length - 1] - v[0] > 1 : vr > l + 1e-9);
            return `${g.name.replace('Group ', 'G')}${g.locked ? '*' : ''}[${v.join(' ')}]${bad(all) ? '!' : ''}${bad(free) !== bad(all) ? '(anderledes med de fries spænd)' : ''}`;
        }).join(' ');
        return `grænse hele klassen ${all.toFixed(2)}, de frie ${free.toFixed(2)}: ${text}`;
    }, { m: matrix, column, ORDER });
}

for (const column of ['Karakter', 'Niveau']) {
    test(`Ensartede på ${column} og låste grupper`, async ({ page, browserName }) => {
        test.setTimeout(240000);
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        let step = 0;
        const clean = (list: string[]) => list.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
        const report = async (what: string, matrix = false) => {
            step++;
            await closeRecipe(page);
            await page.waitForTimeout(700);
            const name = `${SHOT}/ensartede-${column}-${browserName}-${step}`;
            const outside = clean(await page.locator('.gh-hint, .recipe-bar__warn, .toast').allInnerTexts());
            await page.screenshot({ path: `${name}.png` });
            const dialog = await openRecipe(page);
            await page.waitForTimeout(300);
            const mark = await dialog.locator('.rule-mark').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
            const notes = clean(await dialog.locator('.gh-hint').allInnerTexts());
            await page.screenshot({ path: `${name}-opskrift.png` });
            await closeRecipe(page);
            console.log(`[${browserName}/${column}] ${step}. ${what}\n   ${await count(page, column, matrix)}\n   mærke: ${JSON.stringify(mark)}\n   opskrift: ${JSON.stringify(notes)}\n   side: ${JSON.stringify(outside)}`);
        };
        const cards = page.locator('.group-card:not(.group-list-leave-active)');
        const lock = (i: number) => cards.nth(i).locator('.lock-btn').click();
        const generate = async () => { await closeRecipe(page); await clickGenerate(page); await page.waitForTimeout(800); };
        const unlockAll = async () => {
            while (await page.locator('.group-card[data-locked="true"] .lock-btn').count()) await page.locator('.group-card[data-locked="true"] .lock-btn').first().click();
        };

        await createClass(page, 'Tur Ensartede', paste());
        if (column === 'Niveau') await page.evaluate((o) => { (window as any).appDebug.state.currentClass.columnOrders = { Niveau: o }; }, ORDER);
        await goToGroups(page);
        await setGroupSize(page, 4);
        await addRecipeRule(page, { type: 'Ensartede', column });
        await generate();
        await report('dannet');

        await lock(0); await lock(1);
        await generate();
        await report('to ensartede grupper låst, dannet igen');

        // Bland gruppe 1 i hånden: den laveste og den højeste bytter plads.
        await unlockAll();
        const swap = await page.evaluate(({ column, ORDER }) => {
            const s = (window as any).appDebug.state;
            const rows = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
            const val = (id: any) => { const t = String((rows.get(String(id)) as any)?.[column] ?? '').trim(); return column === 'Niveau' ? ORDER.findIndex((o: string) => o.toLowerCase() === t.toLowerCase()) : (t === '' || Number.isNaN(Number(t)) ? -99 : Number(t)); };
            const flat = s.storedStandardGroups.flatMap((g: any, gi: number) => g.members.map((id: any, mi: number) => ({ gi, mi, v: val(id) }))).filter((x: any) => x.v > -50 && !(column === 'Niveau' && x.v < 0));
            flat.sort((a: any, b: any) => a.v - b.v);
            return { low: flat[0], high: flat[flat.length - 1] };
        }, { column, ORDER });
        await cards.nth(swap.low.gi).locator('li').nth(swap.low.mi).click();
        await cards.nth(swap.high.gi).locator('.receive-picked-btn').click();
        await page.waitForTimeout(500);
        await report(`laveste flyttet til gruppe ${swap.high.gi + 1} i hånden`);
        await lock(swap.high.gi);
        await generate();
        await report('den blandede gruppe låst, dannet igen');
        await unlockAll();
        await generate();

        // Lås alt undtagen den laveste og den højeste gruppe: resten kan ikke blive ensartet.
        const keep = await page.evaluate(({ column, ORDER }) => {
            const s = (window as any).appDebug.state;
            const rows = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
            const val = (id: any) => { const t = String((rows.get(String(id)) as any)?.[column] ?? '').trim(); return column === 'Niveau' ? ORDER.findIndex((o: string) => o.toLowerCase() === t.toLowerCase()) : Number(t || 'x'); };
            const means = s.storedStandardGroups.map((g: any, i: number) => { const v = g.members.map(val).filter((x: number) => !Number.isNaN(x)); return { i, m: v.reduce((a: number, b: number) => a + b, 0) / v.length }; }).sort((a: any, b: any) => a.m - b.m);
            return [means[0].i, means[means.length - 1].i];
        }, { column, ORDER });
        const total = await cards.count();
        for (let i = 0; i < total; i++) if (!keep.includes(i)) await lock(i);
        await setGroupSize(page, total - 1, 'number');
        await generate();
        await report('kun den laveste og den højeste gruppe er frie, og de skal blive til én');
        await unlockAll();
        await setGroupSize(page, 4);
        await generate();

        // Skal sammen: den ene i en låst gruppe, den anden fri.
        await page.evaluate(() => {
            const s = (window as any).appDebug.state;
            const g = s.storedStandardGroups;
            s.currentClass.togetherGroups = [{ ids: [String(g[0].members[0]), String(g[g.length - 1].members[0])], timestamp: 1 }];
        });
        await lock(0);
        await generate();
        await report('Skal sammen-par på tværs af en låst gruppe');
        await page.evaluate(() => { (window as any).appDebug.state.currentClass.togetherGroups = []; });

        // En elev i den låste gruppe er væk, og kommer så tilbage.
        const awayId = await page.evaluate(() => String((window as any).appDebug.state.storedStandardGroups[0].members[1]));
        const awayAt = await page.evaluate((id) => (window as any).appDebug.state.currentClass.data.findIndex((r: any) => String(r._rowId) === id), awayId);
        const toList = () => page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
        const toGroups = () => page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
        await toList();
        await page.locator('tbody tr').nth(awayAt).locator('.cell-checkbox input').nth(1).uncheck();
        await toGroups();
        await generate();
        await report('en elev i den låste gruppe væk, dannet igen');
        await page.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
        const dialog = page.locator('.modal-overlay');
        await dialog.waitFor();
        console.log(`   vindue: ${(await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 500)}`);
        const item = dialog.locator('.student-item').first();
        if (!(await item.locator('input').isChecked())) await item.click();
        await dialog.getByRole('button', { name: 'Tilføj til gruppe' }).click();
        await page.waitForTimeout(800);
        await report('eleven tilbage som efternøler');

        await setGroupSize(page, 3);
        await generate();
        await report('grupper på 3 med gruppe 1 låst');
        await unlockAll();
        await generate();
        await report('låst op, dannet igen');

        await goToMatrix(page);
        await addRecipeRule(page, { type: 'Ensartede', column });
        await generate();
        await report('matrix', true);
        await lock(0);
        await generate();
        await report('matrix med gruppe 1 låst', true);
        console.log(`[${browserName}/${column}] konsolfejl: ${errors.length} ${errors.slice(0, 3).join(' | ')}`);
    });
}
