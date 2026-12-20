import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe } from '../e2e/helpers';

// Lærertur (491. gennemsyn, 18/12 2026): opskrift og aftaler med 120 elever.
// Aftalerne laves med musen i elevlisten: 7 Skal sammen (én på tværs af køn),
// 10 Undgå hinanden og 5 Gerne med én af. Opskriften er 4 pr. gruppe, Opdel
// Køn, Klyng Sprog og Fordel Karakter. Motoren stopper på aftalen på tværs af
// Opdel, turen trykker "Dan grupper uden aftalen" og måler aftalerne på
// grupperne. Til sidst laves en ny aftale på tværs af Opdel. Ikke en test med
// grænser: den skriver tider, beskeder og opskriften ud.
//
//   npx vite --port 5241 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5241 npx playwright test --config tools/tur.config.ts tur-aftaler
//
// Målt 18/12 (120 elever, tre browsere): Dan grupper stopper på 0,1 sek.,
// "uden aftalen" 0,8 til 1,4 sek., 0 konsolfejl, alle andre aftaler holdt.
// Fandt: mærket sagde "alle holdt" efter "uden aftalen" (rettet, 009fe243),
// og en ny Skal sammen på tværs af Opdel laves uden et ord (forslag 491.).
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const N = Number(process.env.TUR_N || 120);
const SHOT = process.env.TUR_SHOT || '/tmp';
const rows: any[] = [];
for (let i = 0; i < N; i++) {
    const r = C.rows[i % C.rows.length]; const round = Math.floor(i / C.rows.length);
    rows.push({ ...r, Navn: `${r.Navn}${round ? ' ' + 'BCDEFGH'[round - 1] : ''}` });
}
const paste = () => [C.columns.join('\t'), ...rows.map(r => C.columns.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

async function select(page: Page, names: string[]) {
    for (const n of names) {
        const row = page.locator('tbody tr').filter({ has: page.getByText(n, { exact: true }) });
        await row.locator('.cell-checkbox input').first().check();
    }
}
async function make(page: Page, kind: RegExp, names: string[], main?: string) {
    await select(page, names);
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: kind }).click();
    if (main) {
        const choice = page.getByRole('dialog', { name: 'Gerne med én af' });
        await choice.getByRole('radio', { name: main }).check();
        await choice.getByRole('button', { name: 'Lav aftalen' }).click();
    }
    const close = page.locator('.avoid-modal-close');
    await close.waitFor({ timeout: 3000 }).catch(() => {});
    const toasts = await page.locator('.toast').allInnerTexts();
    if (await close.count()) await close.click();
    return toasts;
}

test('aftaler og opskrift med 120 elever', async ({ page, browserName }) => {
    test.setTimeout(600000);
    const msgs: string[] = [];
    page.on('console', m => { if (m.type() === 'error') msgs.push(m.text()); });
    const t = Date.now();
    await createClass(page, 'Aftaler stort hold', paste());
    console.log('opret', Date.now() - t);
    const pick = (i: number) => rows[i].Navn;
    // 6 Skal sammen (samme køn), 1 Skal sammen på tværs af køn, 10 Undgå, 5 Gerne
    const same: number[][] = [];
    for (let i = 0; i < N && same.length < 6; i++) for (let j = i + 1; j < N; j++) {
        if (rows[i].Køn === rows[j].Køn && j - i > 30 && !same.flat().includes(i) && !same.flat().includes(j)) { same.push([i, j]); break; }
    }
    const cross = (() => { for (let j = 60; j < N; j++) if (rows[j].Køn !== rows[5].Køn) return [5, j]; return [5, 6]; })();
    for (const [i, j] of same) { const s = Date.now(); const m = await make(page, /Skal sammen/, [pick(i), pick(j)]); console.log('sammen', pick(i), pick(j), Date.now() - s, m.join(' | ')); }
    { const m = await make(page, /Skal sammen/, [pick(cross[0]), pick(cross[1])]); console.log('sammen på tværs', pick(cross[0]), rows[cross[0]].Køn, pick(cross[1]), rows[cross[1]].Køn, m.join(' | ')); }
    for (let k = 0; k < 10; k++) { const a = 70 + k, b = 100 + k; const m = await make(page, /Undgå hinanden/, [pick(a), pick(b)]); if (m.length) console.log('undgå', m.join(' | ')); }
    for (let k = 0; k < 5; k++) { const a = 40 + k * 3; const m = await make(page, /Gerne med én af/, [pick(a), pick(a + 1), pick(a + 2)], pick(a)); if (m.length) console.log('gerne', m.join(' | ')); }
    const st = await page.evaluate(() => { const c = (window as any).appDebug.state.currentClass; return { t: c.togetherGroups?.length, s: c.separations?.length, p: c.preferGroups?.length }; });
    console.log('aftaler gemt', JSON.stringify(st));
    await page.locator('#together-list-btn').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOT}/aftaler-${browserName}.png` });
    await page.locator('.avoid-modal-close').click();

    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Karakter' });
    await addRecipeRule(page, { type: 'Opdel', column: 'Køn' });
    await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
    const dlg = await openRecipe(page);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOT}/opskrift-foer-${browserName}.png`, fullPage: false });
    console.log('OPSKRIFT FØR:\n' + await dlg.innerText());
    const s = Date.now();
    await dlg.locator('.recipe__go').click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    console.log('dan', Date.now() - s);
    await page.waitForTimeout(800);
    const open = await page.locator('dialog.recipe-dialog[open]').count();
    if (open) console.log('OPSKRIFT EFTER:\n' + await page.locator('dialog.recipe-dialog').innerText());
    await page.screenshot({ path: `${SHOT}/efter-${browserName}.png` });
    console.log('HINTS:\n' + (await page.locator('.hints-stack, .hint, .engine-note').allInnerTexts()).join('\n---\n'));
    console.log('kort', await page.locator('.group-card').count());
    {
        const s2 = Date.now();
        await page.getByRole('button', { name: 'Dan grupper uden aftalen' }).first().click();
        await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
        await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
        console.log('uden aftalen', Date.now() - s2, 'kort', await page.locator('.group-card').count());
        await page.waitForTimeout(800);
        await page.screenshot({ path: `${SHOT}/uden-${browserName}.png` });
        console.log('HINTS 2:\n' + (await page.locator('.hints-stack').allInnerTexts()).join('\n---\n'));
        await openRecipe(page);
        console.log('OPSKRIFT 2:\n' + (await page.locator('dialog.recipe-dialog').innerText()).split('Reglerne står')[0]);
        await closeRecipe(page);
    }
    // Hold aftalerne på grupperne
    const check = await page.evaluate(() => {
        const st = (window as any).appDebug.state; const c = st.currentClass;
        const g = new Map<string, number>();
        st.storedStandardGroups.forEach((gr: any, k: number) => gr.members.forEach((m: any) => g.set(typeof m === 'object' ? m.id : m, k)));
        const tog = (c.togetherGroups || []).map((a: any) => new Set(a.ids.map((i: string) => g.get(i))).size === 1);
        const sep = (c.separations || []).map((a: any) => { const ids = a.ids || a; return new Set(ids.map((i: string) => g.get(i))).size === ids.length; });
        const pre = (c.preferGroups || []).map((a: any) => a.ids.slice(1).some((i: string) => g.get(i) === g.get(a.ids[0])));
        const sizes = st.storedStandardGroups.map((gr: any) => gr.members.length);
        return { tog, sep, pre, sizes: sizes.join(',') };
    });
    console.log('holdt', JSON.stringify(check));
    // Ny aftale på tværs af Opdel, mens Opdel står
    await page.getByRole('link', { name: /Elevliste/ }).or(page.getByRole('tab', { name: /Elevliste/ })).or(page.getByRole('button', { name: /^Elevliste/ })).first().click();
    await page.waitForTimeout(500);
    const a = rows.findIndex(r => r.Køn === 'Pige' && !['Anne-Sofie Østergaard'].includes(r.Navn));
    const b = rows.findIndex((r, i) => i > 90 && r.Køn === 'Dreng');
    const m2 = await make(page, /Skal sammen/, [pick(a), pick(b)]);
    console.log('ny på tværs', pick(a), pick(b), 'toasts:', m2.join(' | '));
    await page.screenshot({ path: `${SHOT}/ny-tvaers-${browserName}.png` });
    console.log('konsolfejl', msgs.length, msgs.slice(0, 3).join(' | '));
});
