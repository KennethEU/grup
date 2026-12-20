import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, closeRecipe, goToMatrix, openSaveSession } from '../e2e/helpers';

// Historik fyldt op på et stort hold (455. gennemsyn, 16/12 2026).
// Klassen er realistisk_klasse.json ganget op til TUR_N elever (opdigtede
// navne). Én session med matrix gemmes gennem appen, og den kopieres til
// TUR_S sessioner (loftet er 50) med datoer spredt over 89 dage. Så måles:
// lagerets størrelse, genindlæsning af siden (oprydningen ved opstart),
// Historik-fanen, Forhåndsvis, Gendan, Download backup og "Slet de valgte"
// med alle valgt. Chromium dæmpes TUR_CPU gange (CDP).
// Ikke en test med grænser: den skriver tiderne og størrelserne ud.
//
//   npx vite --port 5231 --strictPort   (i en ren kopi)
//   TUR_N=120 E2E_BASE_URL=http://localhost:5231 npx playwright test --config tools/tur.config.ts tur-historik
//
// Målt 16/12 (455.): se docs/grupper.md, "Historik og lagerets loft" under
// "Lageret og nøglenavnene". Intet trin over 420 ms i de tre browsere.
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const N = Number(process.env.TUR_N || 120);
const S = Number(process.env.TUR_S || 50);
const THROTTLE = Number(process.env.TUR_CPU || 4);

function paste(): string {
    const cols: string[] = C.columns;
    const out = [cols.join('\t')];
    for (let i = 0; i < N; i++) {
        const r = C.rows[i % C.rows.length];
        const round = Math.floor(i / C.rows.length);
        out.push(cols.map(c => c === 'Navn' ? `${r.Navn}${round ? ' ' + 'BCDEFGH'[round - 1] : ''}` : (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'));
    }
    return out.join('\n');
}

test('Historik fyldt op på et stort hold', async ({ page, browserName }) => {
    test.setTimeout(600000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(() => {
        (window as any).__lt = [];
        try {
            new PerformanceObserver(l => { for (const e of l.getEntries()) (window as any).__lt.push(e.duration); })
                .observe({ type: 'longtask', buffered: true });
        } catch { /* kun chromium */ }
    });
    if (browserName === 'chromium' && THROTTLE > 1) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
    }
    const longtasks = async () => page.evaluate(() => {
        const w = window as any; const lt = w.__lt || []; w.__lt = [];
        return { n: lt.length, max: Math.round(Math.max(0, ...lt)) };
    });
    const step = async (name: string, fn: () => Promise<void>) => {
        await longtasks();
        const s = Date.now();
        await fn();
        const ms = Date.now() - s;
        const lt = await longtasks();
        console.log(`[${browserName}] ${name}: ${ms} ms (longtasks ${lt.n}, største ${lt.max} ms)`);
    };
    // Lagerets størrelse i tegn (localStorage-lofterne regnes i tegn, ca. 5 mio.).
    const chars = () => page.evaluate(() => {
        let all = 0, sessions = 0;
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)!; const v = localStorage.getItem(k) || '';
            all += k.length + v.length;
            if (k.startsWith('grupdk_session_')) sessions += k.length + v.length;
        }
        return { all, sessions };
    });

    await createClass(page, 'Stort hold', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Karakter' });
    await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    await goToMatrix(page);
    const dlg = page.locator('dialog.recipe-dialog[open]');
    await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
    await page.waitForTimeout(200);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    // Står læreren i Matrix, er "Matrixgrupper" valgt i Gem session.
    expect(await page.evaluate(() => (window as any).appDebug.state.storedMatrixGroups.length)).toBeGreaterThan(0);

    await step('Gem i Historik (med matrix, tom historik)', async () => {
        await openSaveSession(page);
        await page.keyboard.press('Enter');
        await expect(page.locator('.toast.success').filter({ hasText: 'gemt' })).toBeVisible();
    });
    const type = await page.evaluate(() => {
        const f = (window as any).appDebug.state.currentClass.filename;
        return JSON.parse(localStorage.getItem(`grupdk_history_${f}`)!)[0].type;
    });
    expect(type).toBe('WITH_MATRIX');
    const one = await chars();
    console.log(`[${browserName}] lager efter én session: ${one.all} tegn, heraf sessioner ${one.sessions}`);

    // Kopiér sessionen til S i alt, med datoer spredt over 89 dage.
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate(({ file, S }) => {
        const list = JSON.parse(localStorage.getItem(`grupdk_history_${file}`)!);
        const first = list[0];
        const payload = JSON.parse(localStorage.getItem(`grupdk_session_${first.id}`)!);
        const out = [first];
        for (let i = 1; i < S; i++) {
            const id = crypto.randomUUID();
            const date = new Date(Date.now() - i * (89 / S) * 86400000).toISOString();
            const name = `Uge ${i}`;
            localStorage.setItem(`grupdk_session_${id}`, JSON.stringify({ ...payload, id, date, name }));
            out.unshift({ ...first, id, date, name });
        }
        localStorage.setItem(`grupdk_history_${file}`, JSON.stringify(out));
    }, { file, S });
    const full = await chars();
    console.log(`[${browserName}] lager med ${S} sessioner: ${full.all} tegn, heraf sessioner ${full.sessions} (${Math.round(full.sessions / S)} pr. session)`);

    await step('genindlæs siden (opstart med fuld Historik)', async () => {
        await page.reload();
        await expect(page.locator('.nav-tab').filter({ hasText: 'Historik' })).toBeVisible({ timeout: 30000 });
        await expect.poll(() => page.evaluate(() => (window as any).appDebug?.state?.currentClass?.data?.length ?? 0)).toBe(N);
    });
    await step('åbn Historik', async () => {
        await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
        await expect(page.locator('.history-item-row')).toHaveCount(S);
    });
    await step('Forhåndsvis den nyeste', async () => {
        await page.locator('.history-item-row').first().getByRole('button', { name: /^Forhåndsvis/ }).click();
        await expect(page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Forhåndsvisning' })).toBeVisible();
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-overlay[role="dialog"]')).toHaveCount(0);

    await page.evaluate(() => {
        (window as any).__blobs = [];
        const orig = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return orig(b); };
        HTMLAnchorElement.prototype.click = function () {};
    });
    await step('Download backup (alle klasser)', async () => {
        await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
        await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
        await page.getByRole('button', { name: /Download backup/i }).click();
        await expect.poll(() => page.evaluate(() => (window as any).__blobs.length), { timeout: 60000 }).toBeGreaterThan(0);
    });
    const backupSize = await page.evaluate(() => (window as any).__blobs.at(-1).size);
    console.log(`[${browserName}] backupfil: ${backupSize} byte`);

    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await step('Gendan den ældste', async () => {
        await page.locator('.history-item-row').last().getByRole('button', { name: /^Gendan/ }).click();
        const confirm = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: /Gendan/ });
        if (await confirm.count()) {
            await confirm.getByRole('button', { name: /Gendan/ }).last().click();
        }
        await expect(page.locator('.toast.success').last()).toBeVisible({ timeout: 30000 });
    });
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await step(`Slet de valgte (alle ${S})`, async () => {
        await page.getByRole('checkbox', { name: 'Vælg alle sessioner' }).check();
        await page.getByRole('button', { name: /Slet de valgte/ }).click();
        const d = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet sessioner' });
        await d.getByRole('button', { name: 'Slet', exact: true }).click();
        await expect(page.getByText('Ingen gemte sessioner')).toBeVisible();
    });
    const after = await chars();
    console.log(`[${browserName}] lager efter sletning: ${after.all} tegn, heraf sessioner ${after.sessions}`);
    console.log(`[${browserName}] konsolfejl: ${errors.length ? errors.join(' | ') : 'ingen'}`);
    expect(after.sessions).toBe(0);
});
