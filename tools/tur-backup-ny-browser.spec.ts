import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, openSaveSession, addTopics, goToMatrix, gotoAppReady, clickGenerate } from '../e2e/helpers';

// Lærertur (562. gennemsyn, 21/12 2026): backuppen som vej til en ny computer.
// Klassen er realistisk_klasse.json ganget op til TUR_N elever (opdigtede
// navne). Læreren laver aftaler og melder fravær i elevlisten, danner
// stamgrupper med emner og gemmer "Mandag", danner en matrix-runde og gemmer
// "Tirsdag". Så tager hun en backup under Import & backup og åbner grup.dk i
// en HELT tom browser (en ny kontekst: intet lager), hvor hun gendanner filen
// fra forsidens link. Turen sammenligner hele lageret før og efter (klassen,
// grupperne, emnerne, Historik og sessionerne) og viser, hvad læreren ser.
// Ikke en test med grænser: den skriver klik, tider og forskelle ud og tager
// skærmbilleder.
//
//   npx vite --port 5283 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5283 npx playwright test --config tools/tur.config.ts tur-backup-ny-browser
//
// Målt 21/12 (562., TUR_N=120, tre browsere): backuppen er 105.000 tegn og
// tager 0,1 sek. Gendannelsen i den tomme browser er 3 klik (forsidens link,
// vælg filen, Importér filer) og ca. 2 sek., og læreren lander på elevlisten
// med klassen valgt og "1 klasse gendannet". Lageret er ens før og efter:
// klassen (navnet "3.x Samfundsfag A", 5 aftaler, 3 væk, opskriften), 28
// stamgrupper med emner, 29 matrixgrupper og Historik med "Mandag" og
// "Tirsdag". Kun last_modified og sessionernes id er nye. Gendan af "Mandag"
// virker bagefter. 0 konsolfejl. Intet fundet.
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
const pick = (i: number) => rows[i].Navn;
const clean = (t: string) => t.replace(/\s+/g, ' ').trim();

async function select(page: Page, names: string[]) {
    for (const n of names) {
        const row = page.locator('tbody tr').filter({ has: page.getByText(n, { exact: true }) });
        await row.locator('.cell-checkbox input').first().check();
    }
}
async function agree(page: Page, kind: RegExp, names: string[], main?: string) {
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
    if (await close.count()) await close.click();
}

// Hele appens del af lageret (localStorage), med JSON læst op.
async function storage(page: Page) {
    return page.evaluate(() => {
        const out: Record<string, any> = {};
        for (const k of Object.keys(localStorage)) {
            if (!k.startsWith('grupdk_')) continue;
            const v = localStorage.getItem(k)!;
            try { out[k] = JSON.parse(v); } catch { out[k] = v; }
        }
        return out;
    });
}

// Stier, hvor to værdier er forskellige (højst `max`).
function diff(a: any, b: any, path = '', out: string[] = [], max = 40): string[] {
    if (out.length >= max) return out;
    if (a === b) return out;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
        out.push(`${path || '.'}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`);
        return out;
    }
    if (Array.isArray(a) !== Array.isArray(b)) { out.push(`${path}: array/objekt`); return out; }
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
        if (!(k in a)) out.push(`${path}.${k}: (mangler før) → ${JSON.stringify(b[k])?.slice(0, 80)}`);
        else if (!(k in b)) out.push(`${path}.${k}: ${JSON.stringify(a[k])?.slice(0, 80)} → (mangler efter)`);
        else diff(a[k], b[k], `${path}.${k}`, out, max);
        if (out.length >= max) break;
    }
    return out;
}

// Det, læreren ser: grupperne (stam og matrix), Historik og elevlisten.
async function seen(page: Page) {
    return page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const byId = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        const show = (gs: any[]) => (gs || []).map((g: any) => `${g.topic ? g.topic + ': ' : ''}${g.members.map((id: any) => (byId.get(String(id)) as any)?.Navn ?? `?${id}`).join(',')}`);
        return {
            name: s.currentClass.name,
            rows: s.currentClass.data.length,
            away: s.currentClass.data.filter((r: any) => r._excluded).length,
            standard: show(s.storedStandardGroups),
            matrix: show(s.storedMatrixGroups),
        };
    });
}

test('Backup til en tom browser og tilbage', async ({ page, browser, browserName }) => {
    test.setTimeout(600000);
    const errors: string[] = [];
    const watch = (p: Page) => {
        p.on('pageerror', e => errors.push(e.message));
        p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    };
    watch(page);
    const log = (s: string) => console.log(`[${browserName}] ${s}`);
    const save = async (name: string) => {
        await openSaveSession(page);
        const input = page.locator('.modal-overlay[role="dialog"] input[type="text"]').first();
        if (await input.count()) await input.fill(name);
        await page.keyboard.press('Enter');
        await expect(page.locator('.toast.success').filter({ hasText: 'gemt' }).last()).toBeVisible();
    };
    const idle = (p: Page) => expect.poll(() => p.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);

    await createClass(page, '3.x Samfundsfag A', paste());
    // Aftaler og fravær i elevlisten.
    await agree(page, /Skal sammen/, [pick(0), pick(2)]);
    await agree(page, /Skal sammen/, [pick(4), pick(6)]);
    await agree(page, /Undgå hinanden/, [pick(10), pick(11)]);
    await agree(page, /Undgå hinanden/, [pick(20), pick(21)]);
    await agree(page, /Gerne med én af/, [pick(30), pick(31), pick(32)], pick(30));
    for (const i of [7, 50, 99].filter(i => i < N)) {
        const row = page.locator('tbody tr').filter({ has: page.getByText(pick(i), { exact: true }) });
        await row.locator('.cell-checkbox input').nth(1).uncheck();
    }
    await page.waitForTimeout(1200);

    await goToGroups(page);
    await openRecipe(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
    await closeRecipe(page);
    await addTopics(page, ['Migration', 'Klima', 'Velfærd', 'Medier']);
    await closeRecipe(page).catch(() => {});
    await page.locator('#generate-groups-btn, button:has-text("Dan grupper")').first().click();
    await page.waitForFunction(() => (window as any).appDebug.state.storedStandardGroups?.length > 0, null, { timeout: 120000 });
    await idle(page);
    await closeRecipe(page).catch(() => {});
    await save('Mandag');

    await goToMatrix(page);
    await clickGenerate(page);
    await page.waitForFunction(() => (window as any).appDebug.state.storedMatrixGroups?.length > 0, null, { timeout: 120000 });
    await idle(page);
    await closeRecipe(page).catch(() => {});
    await save('Tirsdag');
    await page.waitForTimeout(1500);

    const before = await storage(page);
    const seenBefore = await seen(page);
    log(`før: ${seenBefore.rows} elever, ${seenBefore.away} væk, ${seenBefore.standard.length} stamgrupper, ${seenBefore.matrix.length} matrixgrupper; nøgler: ${Object.keys(before).sort().join(', ')}`);

    // Backup gennem knappen. Blobben fanges i stedet for at blive downloadet.
    await page.evaluate(() => {
        (window as any).__blobs = [];
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return original(b); };
        HTMLAnchorElement.prototype.click = function () {};
    });
    let t = Date.now();
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect.poll(async () => await page.evaluate(() => (window as any).__blobs.length), { timeout: 15000 }).toBeGreaterThan(0);
    const backup = await page.evaluate(async () => await (window as any).__blobs.at(-1).text());
    const name = await page.evaluate(() => (document.querySelector('a[download]') as HTMLAnchorElement | null)?.download ?? '');
    log(`backup: ${Date.now() - t} ms, ${backup.length} tegn, filnavn ${name || '(ukendt)'}; kvittering: ${JSON.stringify((await page.locator('.toast').allInnerTexts()).map(clean))}`);
    await page.screenshot({ path: `${SHOT}/bk-${browserName}-1-backup.png` });

    // En ny computer: en kontekst uden lager.
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p2 = await ctx.newPage();
    watch(p2);
    await gotoAppReady(p2);
    await expect(p2.getByRole('heading', { name: 'Ingen klasse valgt' })).toBeVisible();
    t = Date.now();
    let clicks = 0;
    clicks++; await p2.getByRole('button', { name: 'Har du en backup-fil? Gendan den her' }).click();
    clicks++; await p2.setInputFiles('input[type=file]', { name: name || 'grupdk_backup.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf-8') });
    await p2.waitForTimeout(400);
    await p2.screenshot({ path: `${SHOT}/bk-${browserName}-2-valgt.png` });
    log(`før Importér: ${clean(await p2.locator('main').innerText()).slice(0, 600)}`);
    clicks++; await p2.getByRole('button', { name: /Importér Filer/i }).click();
    await expect(p2.locator('.toast').filter({ hasText: /gendannet/ })).toBeVisible({ timeout: 30000 });
    await p2.waitForTimeout(1500);
    log(`gendannet: ${Date.now() - t} ms, ${clicks} klik; beskeder: ${JSON.stringify((await p2.locator('.toast').allInnerTexts()).map(clean))}`);
    await p2.screenshot({ path: `${SHOT}/bk-${browserName}-3-gendannet.png` });

    const after = await storage(p2);
    const seenAfter = await seen(p2);
    log(`efter: ${seenAfter.name}, ${seenAfter.rows} elever, ${seenAfter.away} væk, ${seenAfter.standard.length} stamgrupper, ${seenAfter.matrix.length} matrixgrupper; nøgler: ${Object.keys(after).sort().join(', ')}`);

    // Sammenlign. Sessionernes id kan være nye; par dem efter Historiks rækkefølge.
    const fileOf = (s: any) => Object.keys(s).find(k => k.startsWith('grupdk_groups_'))!.slice('grupdk_groups_'.length);
    const fb = fileOf(before), fa = fileOf(after);
    log(`filnavn: ${fb} → ${fa}`);
    const cls = (s: any, f: string) => (s.grupdk_classes || []).find((c: any) => c.filename === f);
    log(`klassen: ${JSON.stringify(diff(cls(before, fb), cls(after, fa)))}`);
    log(`grupper: ${JSON.stringify(diff(before[`grupdk_groups_${fb}`], after[`grupdk_groups_${fa}`]))}`);
    log(`emner: ${JSON.stringify(diff(before[`grupdk_topics_${fb}`], after[`grupdk_topics_${fa}`]))}`);
    const hb = before[`grupdk_history_${fb}`] || [], ha = after[`grupdk_history_${fa}`] || [];
    log(`Historik: ${JSON.stringify(hb.map((h: any) => h.name))} → ${JSON.stringify(ha.map((h: any) => h.name))}`);
    log(`Historik-listen: ${JSON.stringify(diff(hb.map((h: any) => ({ ...h, id: 0 })), ha.map((h: any) => ({ ...h, id: 0 }))))}`);
    for (let i = 0; i < Math.max(hb.length, ha.length); i++) {
        const sb = before[`grupdk_session_${hb[i]?.id}`], sa = after[`grupdk_session_${ha[i]?.id}`];
        log(`session ${hb[i]?.name}: ${JSON.stringify(diff(sb, sa))}`);
    }
    log(`det, læreren ser: ${JSON.stringify(diff(seenBefore, seenAfter))}`);
    const others = Object.keys(before).filter(k => !k.includes(fb) && !k.startsWith('grupdk_session_') && k !== 'grupdk_classes');
    log(`andre nøgler før: ${others.map(k => `${k}=${JSON.stringify(before[k]).slice(0, 60)} / efter=${JSON.stringify(after[k] ?? null).slice(0, 60)}`).join('; ')}`);

    // Hvad læreren ser bagefter: Grupper (stam og matrix) og Historik.
    await p2.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await p2.waitForTimeout(800);
    await p2.screenshot({ path: `${SHOT}/bk-${browserName}-4-grupper.png` });
    log(`Grupper: ${clean(await p2.locator('main').innerText()).slice(0, 500)}`);
    await p2.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await p2.waitForTimeout(600);
    await p2.screenshot({ path: `${SHOT}/bk-${browserName}-5-historik.png` });
    log(`Historik: ${(await p2.locator('.history-item-row').allInnerTexts()).map(clean).join(' | ')}`);
    await p2.locator('.history-item-row').filter({ hasText: 'Mandag' }).getByRole('button', { name: /^Gendan/ }).click();
    const confirm = p2.locator('.modal-overlay[role="dialog"]');
    await p2.waitForTimeout(300);
    if (await confirm.count()) {
        log(`Gendan spørger: ${clean(await confirm.innerText())}`);
        await confirm.getByRole('button', { name: /Gendan/ }).last().click();
    }
    await expect(p2.locator('.toast').last()).toBeVisible({ timeout: 30000 });
    await p2.waitForTimeout(600);
    log(`Gendan Mandag: ${JSON.stringify((await p2.locator('.toast').allInnerTexts()).map(clean))}`);
    await p2.screenshot({ path: `${SHOT}/bk-${browserName}-6-mandag.png` });
    log(`konsolfejl: ${errors.length ? errors.join(' | ') : 'ingen'}`);
    await ctx.close();
});
