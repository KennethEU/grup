import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, clickGenerate, goToMatrix } from '../e2e/helpers';

// Lærertur (588. gennemsyn, 22/12 2026): Klyng, Saml, Fordel og Adskil på Sprog sammen med
// låste grupper. Klassen er testdata/realistisk_klasse.json. Efter hvert skridt
// skrives gruppernes værdier ud (* = låst, ! = nogen står alene med sin værdi)
// ved siden af mærket og beskederne. Ikke en test med grænser: læs udskriften.
//
//   npx vite --port 5197 --strictPort --no-open   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5197 npx playwright test --config tools/tur.config.ts tur-saml-klyng-laas
//
// Set 22/12 (0 konsolfejl): låste grupper står stille. Fundet og rettet: med to
// med Spansk i den låste gruppe sagde advarslen "kun én elev har Spansk" om
// den tredje. Set, ikke rettet (forslag 588. i TODO.md): Saml siger "Opfyldt"
// med en blandet gruppe, når værdierne ikke kan stå i færre grupper.
// 590. gennemsyn (22/12): også Fordel og Adskil. Set: begge passer med låse, i
// stamgrupper og matrix. Adskil prøves på Fransk, som ikke kan stå hver for sig.
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
// Klassen har kun én med Spansk. To mere, så en lille værdi kan låses inde.
for (const i of [1, 3]) C.rows[i].Sprog = 'Spansk';
const SHOT = process.env.TUR_SHOT || 'test-results';
const COLS = C.columns.filter((c: string) => c !== 'Bemærkning');
const paste = () => [COLS.join('\t'), ...C.rows.map((r: any) => COLS.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
const COLUMN = 'Sprog';

/** Værdierne pr. gruppe (kun dem, der er til stede). */
const count = (page: Page, matrix: boolean) => page.evaluate(({ matrix, COLUMN }) => {
    const s = (window as any).appDebug.state;
    const row = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
    return (matrix ? s.storedMatrixGroups : s.storedStandardGroups).map((g: any) => {
        const n: Record<string, number> = {};
        for (const id of g.members) { const r: any = row.get(String(id)); if (r && !r._excluded) { const v = String(r[COLUMN] ?? '').trim() || '(tom)'; n[v] = (n[v] || 0) + 1; } }
        const alone = Object.entries(n).some(([v, c]) => v !== '(tom)' && c === 1);
        return `${g.name}${g.locked ? '*' : ''}[${Object.entries(n).map(([v, c]) => `${c} ${v}`).join(', ')}]${alone ? '!' : ''}`;
    }).join(' ');
}, { matrix, COLUMN });

const VALUE: Record<string, string> = { Adskil: 'Fransk' };

for (const type of ['Klyng', 'Saml', 'Fordel', 'Adskil']) {
    test(`${type} på ${COLUMN} og låste grupper`, async ({ page, browserName }) => {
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
            const name = `${SHOT}/${type}-${browserName}-${step}`;
            const outside = clean(await page.locator('.gh-hint, .recipe-bar__warn, .toast').allInnerTexts());
            await page.screenshot({ path: `${name}.png` });
            const dialog = await openRecipe(page);
            await page.waitForTimeout(300);
            const mark = await dialog.locator('.rule-mark').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
            const notes = clean(await dialog.locator('.gh-hint').allInnerTexts());
            await page.screenshot({ path: `${name}-opskrift.png` });
            await closeRecipe(page);
            console.log(`[${browserName}/${type}] ${step}. ${what}\n   ${await count(page, matrix)}\n   mærke: ${JSON.stringify(mark)}\n   opskrift: ${JSON.stringify(notes)}\n   side: ${JSON.stringify(outside)}`);
        };
        const cards = page.locator('.group-card:not(.group-list-leave-active)');
        const generate = async () => { await closeRecipe(page); await clickGenerate(page); await page.waitForTimeout(900); };
        const unlockAll = async () => {
            while (await page.locator('.group-card[data-locked="true"] .lock-btn').count()) await page.locator('.group-card[data-locked="true"] .lock-btn').first().click();
        };
        const tab = (name: string) => page.locator('.nav-tab').filter({ hasText: name }).click();
        const toggle = async (at: number) => {
            await tab('Elevliste');
            await page.locator('tbody tr').nth(at).locator('.cell-checkbox input').nth(1).click();
            await goToGroups(page);
            await page.waitForTimeout(500);
        };
        // Gruppen, hvor flest har værdien.
        const groupWith = (value: string) => page.evaluate(({ value, COLUMN }) => {
            const s = (window as any).appDebug.state;
            const rows = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
            const n = s.storedStandardGroups.map((g: any) => g.members.filter((id: any) => (rows.get(String(id)) as any)?.[COLUMN] === value).length);
            return n.indexOf(Math.max(...n));
        }, { value, COLUMN });
        const rare = C.rows.map((r: any, i: number) => (r[COLUMN] === 'Spansk' ? i : -1)).filter((i: number) => i >= 0);

        await createClass(page, `Tur ${type}`, paste());
        await toggle(rare[0]);
        await setGroupSize(page, 4);
        await addRecipeRule(page, { type, column: COLUMN, value: VALUE[type] });
        await generate();
        await report('dannet, én med Spansk er væk');

        await cards.nth(await groupWith('Spansk')).locator('.lock-btn').click();
        await toggle(rare[0]);
        await report('de andre med Spansk låst, og den sidste er kommet (før dannelsen)');
        await generate();
        await report('dannet igen');

        await unlockAll();
        await generate();
        await report('låst op, dannet igen');
        await cards.nth(0).locator('.lock-btn').click();
        await cards.nth(1).locator('.lock-btn').click();
        await generate();
        await report('gruppe 1 og 2 låst');
        await setGroupSize(page, 3);
        await generate();
        await report('grupper på 3, gruppe 1 og 2 låst');

        await unlockAll();
        await setGroupSize(page, 4);
        await generate();
        await goToMatrix(page);
        await addRecipeRule(page, { type, column: COLUMN, value: VALUE[type] });
        await generate();
        await report('matrix', true);
        await cards.nth(0).locator('.lock-btn').click();
        await generate();
        await report('matrix med gruppe 1 låst', true);
        console.log(`[${browserName}/${type}] konsolfejl: ${errors.length} ${errors.slice(0, 3).join(' | ')}`);
    });
}
