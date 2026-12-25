import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, closeRecipe, goToMatrix, clickGenerate, openSaveSession, gotoAppReady } from '../e2e/helpers';

// Lærertur (605. gennemsyn, 23/12 2026): Historik, backup og Excel, når
// læreren har MANGE klasser. Én klasse med matrix og én session laves gennem
// appen, og dens egen backup ganges op til TUR_K klasser med TUR_S sessioner
// hver (opdigtede navne, egne id'er, datoer spredt over 88 dage). Filen
// gendannes i en tom browser og derefter oven i sig selv ("Overskriv mine"),
// og turen prøver klasseskift, "Slet de valgte", backup igen og Excel.
// TUR_BIG klasser får 120 elever. Tiderne og størrelserne skrives ud.
//
//   npx vite --port 5197 --strictPort   (i en ren kopi)
//   TUR_K=10 TUR_S=50 TUR_BIG=2 E2E_BASE_URL=http://localhost:5197 npx playwright test --config tools/tur.config.ts tur-mange-klasser
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const K = Number(process.env.TUR_K || 10);
const S = Number(process.env.TUR_S || 20);
const BIG = Number(process.env.TUR_BIG || 0);
const SHOT = process.env.TUR_SHOT || '';
const clean = (t: string) => t.replace(/\s+/g, ' ').trim();

const paste = (n: number) => {
    const out = [C.columns.join('\t')];
    for (let i = 0; i < n; i++) {
        const r = C.rows[i % C.rows.length]; const round = Math.floor(i / C.rows.length);
        out.push(C.columns.map((c: string) => c === 'Navn'
            ? `${r.Navn}${round ? ' ' + 'BCDEFGH'[round - 1] : ''}` : (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'));
    }
    return out.join('\n');
};

const catchBlobs = (page: Page) => page.evaluate(() => {
    (window as any).__blobs = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return orig(b); };
    HTMLAnchorElement.prototype.click = function () {};
    HTMLAnchorElement.prototype.dispatchEvent = function () { return true; };   // file-saver klikker sådan
});

async function takeBackup(page: Page) {
    const n = await page.evaluate(() => (window as any).__blobs.length);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__blobs.length), { timeout: 60000 }).toBeGreaterThan(n);
    return page.evaluate(async () => JSON.parse(await (window as any).__blobs.at(-1).text()));
}

// Lageret talt op: tegn i alt, klasser, sessioner i listerne og payloads.
const count = (page: Page) => page.evaluate(() => {
    let chars = 0, listed = 0, payloads = 0;
    for (const k of Object.keys(localStorage)) {
        const v = localStorage.getItem(k)!;
        chars += k.length + v.length;
        if (k.startsWith('grupdk_history_')) listed += JSON.parse(v).length;
        if (k.startsWith('grupdk_session_')) payloads++;
    }
    return { chars, classes: JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length, listed, payloads };
});

test('Mange klasser med fuld Historik', async ({ page, browser, browserName }) => {
    test.setTimeout(900000);
    const errors: string[] = [];
    const watch = (p: Page) => {
        p.on('pageerror', e => errors.push(e.message));
        p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    };
    watch(page);
    page.setDefaultTimeout(30000);
    const log = (s: string) => console.log(`[${browserName}] ${s}`);
    const step = async (name: string, fn: () => Promise<void>) => {
        const t = Date.now(); await fn(); log(`${name}: ${Date.now() - t} ms`);
    };

    // 1. Skabelonerne: en klasse på 28 og evt. en på 120, lavet i appen.
    const template = async (p: Page, n: number) => {
        await createClass(p, `Skabelon ${n}`, paste(n));
        await goToGroups(p);
        await setGroupSize(p, 4);
        await addRecipeRule(p, { type: 'Fordel', column: 'Køn' });
        await generateGroups(p);
        await closeRecipe(p).catch(() => {});
        await goToMatrix(p);
        await clickGenerate(p);
        await p.waitForFunction(() => (window as any).appDebug.state.storedMatrixGroups?.length > 0, null, { timeout: 120000 });
        await expect.poll(() => p.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
        await closeRecipe(p).catch(() => {});
        await openSaveSession(p);
        await p.keyboard.press('Enter');
        await expect(p.locator('.toast.success').filter({ hasText: 'gemt' }).last()).toBeVisible();
        await p.waitForTimeout(1200);
        await catchBlobs(p);
        return (await takeBackup(p))[0];
    };
    const small = await template(page, C.rows.length);
    let big: any = null;
    if (BIG) {
        const c = await browser.newContext(); const p = await c.newPage(); watch(p);
        big = await template(p, 120); await c.close();
    }
    expect(small.history).toHaveLength(1);

    // 2. Backuppen ganget op.
    const file: any[] = [];
    for (let k = 0; k < K; k++) {
        const cls = structuredClone(k < BIG ? big : small);
        cls.name = `Prøvehold ${k + 1}`; cls.filename = `proevehold_${k + 1}.csv`;
        const meta = cls.history[0]; const payload = cls.sessions[meta.id];
        cls.history = []; cls.sessions = {};
        for (let i = S - 1; i >= 0; i--) {
            const id = `t${k}-${i}`; const date = new Date(Date.now() - i * (88 / S) * 86400000 - 60000).toISOString();
            const name = `Hold ${k + 1} uge ${i}`;
            cls.history.push({ ...meta, id, date, name });
            cls.sessions[id] = { ...payload, id, date, name };
        }
        file.push(cls);
    }
    const json = JSON.stringify(file);
    log(`backupfil: ${K} klasser à ${S} sessioner, ${json.length} tegn`);

    // 3. Gendan i en tom browser.
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage(); watch(p); p.setDefaultTimeout(30000);
    await gotoAppReady(p);
    const restore = async () => {
        const upload = p.getByRole('button', { name: 'Upload fil eller gendan backup' });
        if (await upload.count()) await upload.click();
        await p.locator('input[type=file]').first().setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(json, 'utf-8') });
        await p.getByRole('button', { name: /Importér Filer/i }).click();
    };
    const toasts = async () => JSON.stringify((await p.locator('.toast').allInnerTexts()).map(clean));
    const clear = async () => { for (const b of await p.locator('.toast button').all()) await b.click().catch(() => {}); };
    await p.getByRole('button', { name: 'Har du en backup-fil? Gendan den her' }).click();
    await step('gendan i tom browser', async () => {
        await restore();
        await expect(p.locator('.toast').filter({ hasText: /gendannet/ })).toBeVisible({ timeout: 120000 });
    });
    log(`besked: ${await toasts()}`);
    const full = await count(p);
    log(`lager: ${JSON.stringify(full)}`);

    // 4. Genindlæs, og skift klasse med Historik åben og noget valgt.
    await step('genindlæs', async () => {
        await p.reload();
        await expect.poll(() => p.evaluate(() => (window as any).appDebug?.state?.currentClass?.data?.length ?? 0), { timeout: 30000 }).toBeGreaterThan(0);
    });
    await p.waitForTimeout(500);
    log(`efter genindlæsning: ${JSON.stringify(await count(p))}; besked: ${await toasts()}`);
    await clear();
    await p.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    const open = async (n: number) => {
        await p.locator('.class-trigger').click();
        await p.locator('.glass-dropdown .class-item .name').filter({ hasText: new RegExp(`^\\s*Prøvehold ${n}\\s*$`) }).click();
        await expect.poll(() => p.evaluate(() => (window as any).appDebug.state.currentClass?.name)).toBe(`Prøvehold ${n}`);
    };
    await open(3);
    const history = p.locator('.nav-tab').filter({ hasText: 'Historik' });
    await history.click();
    await expect(p.locator('.history-item-row')).toHaveCount(S);
    await expect(p.locator('.history-item-row').first()).toContainText('Hold 3 uge 0');
    await p.locator('.history-item-row .history-check').nth(0).check();
    await p.locator('.history-item-row .history-check').nth(1).check();
    if (SHOT) await p.screenshot({ path: `${SHOT}/mk-${browserName}-historik.png` });
    await step('klasseskift med Historik', async () => { await open(4); });
    await history.click();
    await expect(p.locator('.history-item-row').first()).toContainText('Hold 4 uge 0');
    await expect(p.locator('.history-item-row.is-selected')).toHaveCount(0);

    // 5. "Slet de valgte" i én klasse rører ikke de andre.
    await step('slet alle i én klasse', async () => {
        await p.getByRole('checkbox', { name: 'Vælg alle sessioner' }).check();
        await p.getByRole('button', { name: /Slet de valgte/ }).click();
        await p.locator('.modal-overlay[role="dialog"]').getByRole('button', { name: 'Slet', exact: true }).click();
        await expect(p.getByText('Ingen gemte sessioner')).toBeVisible();
    });
    if (SHOT) await p.screenshot({ path: `${SHOT}/mk-${browserName}-tom.png` });
    const less = await count(p);
    expect(less.listed).toBe(full.listed - S);
    expect(less.payloads).toBe(full.payloads - S);

    // 6. Backup og Excel af alle klasser.
    await catchBlobs(p);
    let again: any[] = [];
    await step('backup af alle', async () => { again = await takeBackup(p); });
    expect(again).toHaveLength(full.classes);
    log(`backup igen: ${again.map(c => `${c.history.length}/${Object.keys(c.sessions).length}`).join(' ')}; besked: ${await toasts()}`);
    await clear();
    const blobs = await p.evaluate(() => (window as any).__blobs.length);
    await step('Excel af alle', async () => {
        await p.getByRole('button', { name: /Excel/ }).last().click();
        await expect.poll(() => p.evaluate(() => (window as any).__blobs.length), { timeout: 60000 }).toBeGreaterThan(blobs);
    });
    const excel = await p.evaluate(async () => [...new Uint8Array(await (window as any).__blobs.at(-1).arrayBuffer())]);
    const zip = await (await import('jszip')).default.loadAsync(new Uint8Array(excel));
    log(`Excel: ${Object.keys(zip.files).join(', ')}; besked: ${await toasts()}`);
    expect(Object.keys(zip.files)).toHaveLength(full.classes);
    await clear();

    // 7. Den samme fil igen, "Overskriv mine" og derefter "Importér som kopi".
    await p.getByRole('button', { name: 'Importér', exact: true }).click();
    for (const choice of ['Overskriv mine', 'Importér som kopi']) {
        await restore();
        await expect(p.getByRole('button', { name: choice })).toBeVisible({ timeout: 30000 });
        await step(choice, async () => {
            await expect(p.locator('.toast')).toHaveCount(0);
            await p.getByRole('button', { name: choice }).click();
            await expect(p.locator('.toast').filter({ hasText: /gendannet/ })).toBeVisible({ timeout: 120000 });
        });
        log(`besked: ${await toasts()}`);
        log(`lager: ${JSON.stringify(await count(p))}`);
        await clear();
        await p.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
        await p.getByRole('button', { name: 'Importér', exact: true }).click();
    }
    log(`konsolfejl: ${errors.length ? `${errors.length}, fx ${errors[0]}` : 'ingen'}`);
    await ctx.close();
});
