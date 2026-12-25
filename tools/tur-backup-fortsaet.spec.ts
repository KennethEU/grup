import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, closeRecipe, openSaveSession, addTopics, goToMatrix, goToStandard, gotoAppReady, clickGenerate, generateGroups } from '../e2e/helpers';

// Lærertur (624. gennemsyn, 24/12 2026): backuppen til en ny computer, og så
// FORTSÆTTER timen dér. tur-backup-ny-browser sammenligner lageret for én
// enkel klasse. Her er der tre klasser: en omdøbt med kort navn, aftaler,
// emner, en låst gruppe, en elev flyttet i hånden, en slettet elev, en helt
// ny elev som efternøler, matrix og tre sessioner; en med kun stamgrupper; og
// en, der lige er oprettet. Filen gendannes i en tom browser, og læreren
// danner igen, tilføjer en efternøler, laver matrix, fortryder, genindlæser
// og skifter klasse. Til sidst gendannes den gamle fil oven i de ændrede
// klasser ("Overskriv mine").
//
// TUR_FROM er adressen, backuppen laves på (fx en kopi af den udgave, der er
// live), så turen også prøver en fil fra den gamle udgave i den nye.
//
//   TUR_SHOT=<mappe> TUR_FROM=http://localhost:5198 E2E_BASE_URL=http://localhost:5197 npx playwright test --config tools/tur.config.ts tur-backup-fortsaet
//
// Målt 24/12 (624., tre browsere, fil fra den live udgave 3e0f288a): alle tre
// klasser er ens før og efter (kun en tom emneliste er {} i stedet for null).
// Den låste gruppe står, efternøleren, matrixen, genindlæsningen, Historik og
// klasseskift virker, og "Overskriv mine" giver præcis filens klasser uden
// løse sessioner. "brud" i udskriften er ventet for den udmeldte Viggo (et
// spøgelse) og for elever, der er kommet til efter sessionen. Fundet: en elev
// skrevet ind under "Kort navn" har en tom Navn (rettet, se studentRowName).
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const paste = [C.columns.join('\t'), ...C.rows.map((r: any) => C.columns.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
const small = 'Navn\tKøn\n' + ['Asta', 'Bo', 'Carl', 'Dina', 'Eva', 'Finn', 'Gro', 'Hugo', 'Ib'].map((n, i) => `${n}\t${i % 2 ? 'M' : 'K'}`).join('\n');
const clean = (t: string) => t.replace(/\s+/g, ' ').trim();
const cards = (p: Page) => p.locator('.group-card:not(.group-list-leave-active)');
const tab = (p: Page, name: string) => p.locator('.nav-tab').filter({ hasText: name }).click();

const storage = (p: Page) => p.evaluate(() => {
    const out: Record<string, any> = {};
    for (const k of Object.keys(localStorage)) {
        if (!k.startsWith('grupdk_')) continue;
        try { out[k] = JSON.parse(localStorage.getItem(k)!); } catch { out[k] = localStorage.getItem(k); }
    }
    return out;
});
function diff(a: any, b: any, path = '', out: string[] = []): string[] {
    if (a === b || out.length > 30) return out;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) {
        out.push(`${path}: ${JSON.stringify(a)?.slice(0, 90)} → ${JSON.stringify(b)?.slice(0, 90)}`); return out;
    }
    if (Array.isArray(a) && a.length !== b.length) out.push(`${path}: længde ${a.length} → ${b.length}`);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        // Klassens kolonnerækkefølge på rækkerne må gerne skifte; værdierne ikke.
        if (k === 'last_modified') continue;
        diff(a[k], b[k], `${path}.${k}`, out);
    }
    return out;
}
// Hele klassen fra lageret, uafhængigt af sessionernes id (de bliver nye).
function classOf(s: any, name: string) {
    const c = (s.grupdk_classes || []).find((x: any) => x.name === name);
    if (!c) return null;
    const history = s[`grupdk_history_${c.filename}`] || [];
    return { cls: c, groups: s[`grupdk_groups_${c.filename}`] ?? null, topics: s[`grupdk_topics_${c.filename}`] ?? null,
        history: history.map((h: any) => ({ ...h, id: 0 })),
        sessions: history.map((h: any) => { const x = s[`grupdk_session_${h.id}`]; return x && { ...x, id: 0 }; }) };
}
// Brud på det, der altid skal gælde for den åbne klasse.
const broken = (p: Page) => p.evaluate(() => {
    const s = (window as any).appDebug.state; const out: string[] = [];
    const rows = s.currentClass.data; const ids = new Set(rows.map((r: any) => String(r._rowId)));
    const id = (m: any) => String(m && typeof m === 'object' ? m.id : m);
    for (const kind of ['storedStandardGroups', 'storedMatrixGroups']) {
        const seen = new Set<string>();
        for (const g of s[kind] || []) for (const m of g.members) {
            if (seen.has(id(m))) out.push(`${kind}: ${id(m)} to gange`);
            seen.add(id(m));
            if (!ids.has(id(m))) out.push(`${kind}: ukendt id i ${g.name}`);
        }
        if (seen.size) for (const r of rows) if (!r._excluded && !seen.has(String(r._rowId))) out.push(`${kind}: ${r.Navn} mangler`);
    }
    return out;
});

async function renameClass(p: Page, from: string, to: string) {
    await p.locator('.class-trigger').click();
    await p.locator('.class-list .class-item').filter({ hasText: from }).first().locator('.rename-btn, button[title*="Omdøb"]').first().click();
    await p.locator('.modal-overlay input[type="text"]').first().fill(to);
    await p.getByRole('dialog').getByRole('button', { name: /^(Gem|OK|Omdøb)$/ }).first().click();
    await expect(p.locator('.class-trigger')).toContainText(to);
}
async function pasteClass(p: Page, name: string, csv: string) {
    await closeRecipe(p);
    await tab(p, 'Import & backup');
    await p.getByRole('button', { name: 'Importér', exact: true }).click();
    await p.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await p.getByPlaceholder('F.eks. 1.g Dansk').fill(name);
    await p.locator('textarea:visible').first().fill(csv);
    await p.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(p.locator('.class-trigger')).toContainText(name, { timeout: 30000 });
}
async function switchTo(p: Page, name: string) {
    await closeRecipe(p);
    await p.locator('.class-trigger').click();
    await p.locator('.class-list .class-item button.name').filter({ hasText: name }).first().click();
    await expect(p.locator('.class-trigger')).toContainText(name);
}
async function agree(p: Page, kind: RegExp, names: string[]) {
    for (const n of names) await p.locator('tbody tr').filter({ hasText: n }).first().locator('.cell-checkbox input').first().check();
    await p.locator('#create-agreement-btn').click();
    await p.locator('.agreement-menu').getByRole('menuitem', { name: kind }).click();
    const close = p.locator('.avoid-modal-close');
    await close.waitFor({ timeout: 3000 }).catch(() => {});
    if (await close.count()) await close.click();
}
async function addStudent(p: Page, name: string) {
    await tab(p, 'Elevliste');
    await p.locator('#add-row-btn').click();
    await p.keyboard.type(name);
    await p.keyboard.press('Tab');
}
async function latecomer(p: Page, name: string) {
    await tab(p, 'Grupper');
    await closeRecipe(p);
    await p.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
    await p.locator('.student-item').filter({ hasText: name }).locator('input[type="checkbox"]').check();
    await p.locator('.btn-confirm').click();
    await expect(p.locator('.toast').filter({ hasText: 'Tilføjet' }).last()).toBeVisible();
}
async function save(p: Page, name: string) {
    await closeRecipe(p);
    await openSaveSession(p);
    await p.locator('.modal-overlay[role="dialog"] input[type="text"]').first().fill(name);
    await p.keyboard.press('Enter');
    await expect(p.locator('.toast.success').filter({ hasText: 'gemt' }).last()).toBeVisible();
}
async function takeBackup(p: Page) {
    await closeRecipe(p);
    await p.evaluate(() => {
        if ((window as any).__blobs) return;
        (window as any).__blobs = [];
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return original(b); };
        HTMLAnchorElement.prototype.click = function () {};
    });
    const n = await p.evaluate(() => (window as any).__blobs.length);
    await tab(p, 'Import & backup');
    await p.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await p.getByRole('button', { name: /Download backup/i }).click();
    await expect.poll(() => p.evaluate(() => (window as any).__blobs.length)).toBeGreaterThan(n);
    return p.evaluate(async () => (window as any).__blobs.at(-1).text() as Promise<string>);
}
const file = (text: string) => ({ name: 'grupdk_backup.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf-8') });

test('Backup med tre klasser, og timen fortsætter på en ny computer', async ({ browser, browserName, baseURL }) => {
    test.setTimeout(900000);
    const errors: string[] = [];
    const log = (s: string) => console.log(`[${browserName}] ${s}`);
    let shot = 0;
    const newPage = async (url: string) => {
        const ctx = await browser.newContext({ baseURL: url, viewport: { width: 1440, height: 900 } });
        const p = await ctx.newPage();
        p.setDefaultTimeout(30000);
        p.on('pageerror', e => errors.push(e.message));
        p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
        return p;
    };
    const snap = (p: Page, what: string) => p.screenshot({ path: `${SHOT}/fs-${browserName}-${String(++shot).padStart(2, '0')}-${what}.png` });
    const toasts = async (p: Page) => JSON.stringify((await p.locator('.toast').allInnerTexts()).map(clean));
    const clearToasts = async (p: Page) => {
        for (const c of await p.locator('.toast .toast-close').all()) await c.click({ timeout: 1000 }).catch(() => {});
    };
    const check = async (p: Page, what: string) => log(`${what}: brud ${JSON.stringify(await broken(p))}`);

    // ── Den gamle computer ──────────────────────────────────────────────
    const a = await newPage(process.env.TUR_FROM || baseURL!);
    await createClass(a, '3.x Samfundsfag A', paste);
    await a.locator('#id-column-select').selectOption({ label: '+ Lav kort navn (fornavn)' });
    await a.getByRole('dialog', { name: 'Kort navn' }).getByRole('button', { name: 'Lav kolonnen' }).click();
    await a.waitForTimeout(500);
    await agree(a, /Skal sammen/, ['Liva', 'Oskar']);
    await agree(a, /Undgå hinanden/, ['Noah', 'Sara']);
    await a.locator('tbody tr').filter({ hasText: 'Wilma' }).locator('.cell-checkbox input').nth(1).uncheck();
    await renameClass(a, '3.x Samfundsfag A', '3.x SA eksamen');

    await goToGroups(a);
    await setGroupSize(a, 4);
    await addRecipeRule(a, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(a, { type: 'Balancér', column: 'Karakter' });
    await addTopics(a, ['Migration', 'Klima', 'Velfærd', 'Medier']);
    await clickGenerate(a);
    await closeRecipe(a);
    await expect(cards(a).first()).toBeVisible();
    await clearToasts(a);
    await cards(a).nth(0).locator('.lock-btn').click();
    await cards(a).nth(1).locator('select.topic-select').selectOption('Medier');
    // Flyt den første elev i gruppe 2 til gruppe 3 (klik på navnet, "Flyt hertil").
    await cards(a).nth(1).locator('.group-members-list li').first().click();
    await cards(a).nth(2).getByRole('button', { name: /Flyt hertil/ }).click();
    await a.waitForTimeout(500);
    await save(a, 'Mandag');
    // En udmeldt og en helt ny elev.
    await tab(a, 'Elevliste');
    await a.locator('tbody tr').filter({ hasText: 'Viggo' }).locator('.delete-row-btn').click();
    await a.locator('.modal-content .actions button', { hasText: /^Slet$/ }).click();
    await addStudent(a, 'Selma Ny');
    await latecomer(a, 'Selma Ny');
    await save(a, 'Tirsdag');
    await goToMatrix(a);
    await clickGenerate(a);
    await closeRecipe(a);
    await save(a, 'Onsdag');
    await a.waitForTimeout(1200);
    await snap(a, 'gammel-matrix');

    await pasteClass(a, '2b Dansk', small);
    await goToGroups(a);
    await setGroupSize(a, 3);
    await generateGroups(a);
    await closeRecipe(a);
    await a.waitForTimeout(1200);
    await pasteClass(a, '1c Tysk', small.replace('Asta', 'Alma'));
    await a.waitForTimeout(1200);
    const before = await storage(a);
    const text = await takeBackup(a);
    log(`backup: ${text.length} tegn, ${JSON.parse(text).map((c: any) => `${c.name} (${c.data.length} elever, ${c.history?.length ?? 0} sessioner)`).join('; ')}; ${await toasts(a)}`);

    // ── Den nye computer ────────────────────────────────────────────────
    const b = await newPage(baseURL!);
    await gotoAppReady(b);
    await b.getByRole('button', { name: 'Har du en backup-fil? Gendan den her' }).click();
    await b.setInputFiles('input[type=file]', file(text));
    await b.getByRole('button', { name: /Importér Filer/i }).click();
    await expect(b.locator('.toast').filter({ hasText: /gendannet/ })).toBeVisible();
    await b.waitForTimeout(1200);
    log(`gendannet: ${await toasts(b)}; åben: ${clean(await b.locator('.class-trigger').innerText())}`);
    await snap(b, 'ny-gendannet');
    const after = await storage(b);
    for (const n of ['3.x SA eksamen', '2b Dansk', '1c Tysk']) log(`forskel ${n}: ${JSON.stringify(diff(classOf(before, n), classOf(after, n)))}`);
    await clearToasts(b);

    // Timen fortsætter: samme grupper, dan igen med den låste gruppe.
    await switchTo(b, '3.x SA eksamen');
    await tab(b, 'Grupper');
    await b.waitForTimeout(600);
    log(`Grupper viser: ${clean(await b.locator('.recipe-bar').innerText())}`);
    await snap(b, 'ny-grupper');
    const std = b.getByRole('button', { name: /Stamgrupperne/ });
    if (await std.count()) await goToStandard(b);
    await b.waitForTimeout(600);
    await snap(b, 'ny-stamgrupper');
    await check(b, 'efter gendannelse');
    const locked = await b.evaluate(() => (window as any).appDebug.state.storedStandardGroups.filter((g: any) => g.locked).map((g: any) => ({ n: g.name, m: [...g.members].map(String).sort(), t: g.topic })));
    await clickGenerate(b);
    await b.waitForTimeout(1000);
    const spoerg = b.locator('.modal-overlay[role="dialog"]');
    if (await spoerg.count()) { log(`Dan grupper spørger: ${clean(await spoerg.innerText())}`); await spoerg.getByRole('button').last().click(); await b.waitForTimeout(2000); }
    log(`dannet igen: ${await toasts(b)}`);
    const locked2 = await b.evaluate(() => (window as any).appDebug.state.storedStandardGroups.filter((g: any) => g.locked).map((g: any) => ({ n: g.name, m: [...g.members].map(String).sort(), t: g.topic })));
    log(`låst gruppe ens: ${JSON.stringify(diff(locked, locked2))}`);
    await check(b, 'efter ny dannelse');
    await snap(b, 'ny-dannet-igen');
    await clearToasts(b);
    await addStudent(b, 'Theo Sen');
    await latecomer(b, 'Theo Sen');
    log(`efternøler: ${await toasts(b)}`);
    await check(b, 'efter efternøler');
    const groupsNow = () => b.evaluate(() => JSON.stringify((window as any).appDebug.state.storedStandardGroups.map((g: any) => g.members.map(String))));
    const withTheo = await groupsNow();
    await b.locator('body').press('ControlOrMeta+z');
    await b.waitForTimeout(500);
    log(`Ctrl+Z ændrede grupperne: ${withTheo !== await groupsNow()}; ${await toasts(b)}`);
    await b.locator('body').press('ControlOrMeta+Shift+z');
    await b.waitForTimeout(500);
    log(`gentag gav dem igen: ${withTheo === await groupsNow()}`);
    await clearToasts(b);
    await goToMatrix(b);
    await clickGenerate(b);
    await b.waitForTimeout(1500);
    log(`matrix: ${await toasts(b)}`);
    await check(b, 'efter matrix');
    await snap(b, 'ny-matrix');
    await closeRecipe(b);
    await b.reload();
    await expect(b.locator('.class-trigger')).toContainText('3.x SA eksamen');
    await b.waitForTimeout(800);
    await check(b, 'efter genindlæsning');
    log(`stamgrupper ens efter genindlæsning: ${withTheo === await groupsNow()}`);

    // Historik fra den gamle computer: Mandag har den udmeldte Viggo.
    for (const session of ['Mandag', 'Onsdag']) {
        await clearToasts(b);
        await tab(b, 'Historik');
        await b.locator('.history-item-row').filter({ hasText: session }).getByRole('button', { name: /^Gendan/ }).click();
        await b.waitForTimeout(400);
        if (await spoerg.count()) {
            log(`Gendan ${session} spørger: ${clean(await spoerg.innerText())}`);
            await snap(b, `gendan-${session}`);
            await spoerg.getByRole('button', { name: /Gendan/ }).last().click();
        }
        await b.waitForTimeout(1200);
        log(`Gendan ${session}: ${await toasts(b)}`);
        await snap(b, `gendannet-${session}`);
        const extra = await broken(b);
        log(`Gendan ${session}, brud: ${JSON.stringify(extra)}`);
    }

    for (const n of ['2b Dansk', '1c Tysk', '3.x SA eksamen']) { await switchTo(b, n); await b.waitForTimeout(300); await check(b, `skift til ${n}`); }

    // Den gamle fil igen, oven i de ændrede klasser.
    const untouched = await storage(b);
    await clearToasts(b);
    await closeRecipe(b);
    await tab(b, 'Import & backup');
    await b.getByRole('button', { name: 'Importér', exact: true }).click();
    await b.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await b.setInputFiles('input[type=file]', file(text));
    await b.getByRole('button', { name: /Importér Filer/i }).click();
    await b.getByRole('button', { name: 'Overskriv mine' }).waitFor();
    log(`vinduet siger: ${clean(await b.locator('.collision-dialog[open]').innerText())}`);
    await snap(b, 'overskriv');
    await b.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect(b.locator('.toast').filter({ hasText: /gendannet/ })).toBeVisible();
    await b.waitForTimeout(1200);
    log(`overskrevet: ${await toasts(b)}`);
    await snap(b, 'overskrevet');
    const final = await storage(b);
    for (const n of ['3.x SA eksamen', '2b Dansk', '1c Tysk']) log(`forskel mod filen, ${n}: ${JSON.stringify(diff(classOf(before, n), classOf(final, n)))}`);
    const orphan = Object.keys(final).filter(k => k.startsWith('grupdk_session_')
        && !Object.keys(final).some(h => h.startsWith('grupdk_history_') && final[h].some((e: any) => `grupdk_session_${e.id}` === k)));
    log(`forældreløse sessioner: ${orphan.length}; nøgler ${Object.keys(untouched).length} → ${Object.keys(final).length}`);
    log(`konsolfejl: ${errors.length ? errors.join(' | ') : 'ingen'}`);
});
