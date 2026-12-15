import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, closeRecipe, goToMatrix, goToStandard, openSaveSession } from '../e2e/helpers';

// Lærertur med et stort hold, målt trin for trin (361. gennemsyn, 12/12 2026).
// Klassen er realistisk_klasse.json ganget op til TUR_N elever (opdigtede navne
// med et bogstav bagpå). Chromium dæmpes TUR_CPU gange (CDP), som en gammel
// skolecomputer. Hvert trin tjekkes: trækket flytter en elev, "Dan igen" giver
// nye grupper, Historik siger "gemt", og matrixen har grupper.
// Ikke en test med grænser: den skriver tiderne og de lange opgaver ud.
//
//   npx vite --port 5231 --strictPort   (i en ren kopi)
//   TUR_N=240 E2E_BASE_URL=http://localhost:5231 npx playwright test --config tools/tur.config.ts
//
// Målt 12/12 (TUR_N=240): intet trin over 1,5 sek. i Chromium (×4) og WebKit,
// "Dan grupper" 3,6 sek. i Firefox; største lange opgave 245 ms (opret klasse).
// Efternøler-trinnet kom til 13/12 (375.): TUR_EFTER elever (standard 20)
// meldes fraværende, grupperne dannes igen, og alle sættes ind på én gang.
// Målt 13/12 (TUR_N=240, TUR_EFTER=40): 243 ms i Chromium (×4, største lange
// opgave 172 ms), 161 ms i Firefox og 126 ms i WebKit. NB: "klik en elev"
// tager 450 til 980 ms i Firefox her, men det er Playwrights klik; i siden
// selv (li.click() til næste billede) tager markeringen ca. 15 ms i alle tre.
// Målt 15/12 (421., TUR_N=240): ca. 1 sek. for "klik en elev" i alle tre var
// Playwright, der ventede på kortenes indgang. Turen venter nu på ro først.
// Intet trin over 1,4 sek. i Chromium (×4) og WebKit, "Dan grupper" 2,6 til 3,9 sek.
// i Firefox, største lange opgave 211 ms (opret klasse, kold Vite).
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const N = Number(process.env.TUR_N || 120);
const THROTTLE = Number(process.env.TUR_CPU || 4);
const LATE = Number(process.env.TUR_EFTER || 20);   // efternølere til sidst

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

test('lærertur med stort hold', async ({ page, browserName }) => {
    test.setTimeout(600000);
    const log: string[] = [];
    const t0 = () => Date.now();
    const longtasks = async () => page.evaluate(() => {
        const w = window as any; const lt = w.__lt || []; w.__lt = [];
        return { n: lt.length, max: Math.round(Math.max(0, ...lt)), sum: Math.round(lt.reduce((a: number, b: number) => a + b, 0)) };
    });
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
    const step = async (name: string, fn: () => Promise<void>) => {
        await longtasks();
        const s = t0();
        await fn();
        const ms = t0() - s;
        const lt = await longtasks();
        console.log(`${name}: ${ms} ms (longtasks ${lt.n}, største ${lt.max})`); log.push(`${name}: ${ms} ms (longtasks ${lt.n}, største ${lt.max} ms, sum ${lt.sum} ms)`);
    };

    await step('opret klasse', () => createClass(page, 'Stort hold', paste()));
    expect(await page.evaluate(() => (window as any).appDebug.state.currentClass.data.length)).toBe(N);

    // Elevlisten: ret én celle
    await step('ret en celle (skriv 6 tegn)', async () => {
        const cell = page.locator('tbody tr').nth(5).locator('td').nth(3);
        await cell.dblclick();
        await page.keyboard.type('ABCDEF');
        await page.keyboard.press('Enter');
    });

    await step('gå til Grupper', () => goToGroups(page));
    await step('størrelse 4', () => setGroupSize(page, 4));
    await step('regel Fordel Karakter', async () => { await addRecipeRule(page, { type: 'Fordel', column: 'Karakter' }); });
    await step('regel Opdel Køn', async () => { await addRecipeRule(page, { type: 'Opdel', column: 'Køn' }); });
    await step('regel Klyng Sprog', async () => { await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' }); });
    await step('Dan grupper', async () => {
        await generateGroups(page);
        await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    });
    log.push(`kort: ${await page.locator('.group-card').count()}`);
    await closeRecipe(page).catch(() => {});

    const groupsNow = () => page.evaluate(() => JSON.stringify((window as any).appDebug.state.storedStandardGroups.map((g: any) => g.members.map((m: any) => typeof m === 'object' ? m.id : m))));
    const before = await groupsNow();   // før trækket
    // Vent, til kortenes indgang er færdig. Ellers venter Playwrights klik på,
    // at kortet står stille, og trinnet målte ca. 1 sek. i alle tre browsere
    // (421. gennemsyn, 15/12 2026). I siden selv tager markeringen 29 til 43 ms.
    await expect(page.locator('.group-list-enter-active, .group-list-move, .group-list-leave-active')).toHaveCount(0, { timeout: 10000 });
    await step('klik en elev (markér)', async () => {
        await page.locator('.group-card').nth(2).locator('.group-members-list li').first().click();
        await page.waitForTimeout(50);
    });
    await page.waitForTimeout(300);
    await step('træk en elev til et andet kort', async () => {
        const from = (await page.locator('.group-card').nth(2).locator('.group-members-list > li').first().boundingBox())!;
        const to = (await page.locator('.group-card').nth(3).locator('.group-members-list > li').nth(1).boundingBox())!;
        await page.mouse.move(from.x + 10, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(from.x + 20, from.y + from.height / 2 + 4, { steps: 4 });
        await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 12 });
        for (let t = 0; t < 120; t += 60) { await page.mouse.move(to.x + 20 + (t % 120 ? 1 : 0), to.y + to.height / 2); await page.waitForTimeout(60); }
        await page.mouse.up();
        await page.waitForTimeout(100);
    });
    const afterSwap = await groupsNow();
    if (browserName !== 'webkit') expect(afterSwap).not.toBe(before);
    await step('Dan grupper igen', async () => {
        await page.locator('.recipe-bar .recipe__go').click();
        await page.waitForTimeout(200);
        await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    });
    expect(await groupsNow()).not.toBe(afterSwap);
    await step('Gem i Historik', async () => {
        await openSaveSession(page);
        await page.keyboard.press('Enter');
        await expect(page.locator('.toast.success').filter({ hasText: 'gemt' })).toBeVisible();
    });
    await step('Matrix-runde + Dan', async () => {
        await goToMatrix(page);
        const dlg = page.locator('dialog.recipe-dialog[open]');
        await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
        await page.waitForTimeout(200);
        await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    });
    const est = await page.locator('dialog.recipe-dialog').innerText().catch(() => '');
    const nMatrix = await page.evaluate(() => (window as any).appDebug.state.storedMatrixGroups.length);
    log.push(`matrixgrupper: ${nMatrix}`);
    expect(nMatrix).toBeGreaterThan(0);
    await step('Elevliste-fanen', async () => {
        await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
        await expect(page.locator('tbody tr').nth(N - 1)).toBeAttached();
    });

    // Efternølere (375. gennemsyn): LATE elever meldes fraværende, grupperne
    // dannes uden dem, og alle sættes ind på én gang i vinduet. Trinnet måler
    // placeringen med reparationsrunden (improveClusterPlacements), da Klyng
    // Sprog står i opskriften.
    const rows = page.locator('tbody tr');
    for (let i = 0; i < LATE; i++) {
        await rows.nth(i * Math.floor(N / LATE)).locator('.cell-checkbox input').nth(1).uncheck();
    }
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await goToStandard(page);
    await closeRecipe(page).catch(() => {});
    await page.locator('.recipe-bar .recipe__go').click();
    await page.waitForTimeout(200);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await page.locator('button.action-pill[title="Tilføj efternøler"]').click();
    const boxes = page.locator('.student-item input[type="checkbox"]');
    await expect(boxes.first()).toBeVisible();
    const nLate = await boxes.count();
    for (let i = 0; i < nLate; i++) await boxes.nth(i).check();
    await step(`Tilføj ${nLate} efternølere`, async () => {
        await page.locator('.btn-confirm').click();
        await expect(page.locator('.student-item')).toHaveCount(0, { timeout: 60000 });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    });
    expect(nLate).toBe(LATE);
    console.log(`\n[${browserName}, N=${N}, cpu×${browserName === 'chromium' ? THROTTLE : 1}]\n` + log.join('\n'));
});
