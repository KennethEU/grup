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
//   TUR_N=240 E2E_BASE_URL=http://localhost:5231 npx playwright test --config tools/tur.config.ts tur-stort-hold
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
// Vis for klassen, Udskriv og arket for stamgrupperne kom til 16/12 (449.).
// Målt (TUR_N=120 og 240): arket åbner på 87 til 157 ms og udskriften på
// 124 til 268 ms i alle tre (Chromium ×4), uden lange opgaver. Arket for
// stamgrupperne ruller med 30 grupper (120 elever) ved 1280×720 og 1366×768,
// også med 10 kolonner og mindste skrift (0,55); ved 1920×1080 passer det
// lige med 8 kolonner. 15 grupper (60 elever) passer på alle tre ved 0,7–0,8.
// Matrixen med "Én fra hver" giver 4 grupper på 30/60 og ruller; "Store
// grupper" står under opskriften (361).
// Matrixdagen med fravær kom til 16/12 (453.): TUR_EFTER elever er syge, da
// matrixen dannes, og sættes ind bagefter i matrix-visningen. Målt (TUR_N=120
// i tre browsere, 240 i Chromium ×4): dannelsen 0,3 til 0,8 sek., de 20/40
// efternølere 81 til 161 ms. Matrixgrupper med to fra samme stamgruppe er
// lige præcis det uundgåelige (stamgrupperne er på 5 efter første
// efternøler-trin, og der er 4 matrixgrupper), både før og efter.
// NB (491. gennemsyn, 18/12 2026): til og med 490. valgte addRecipeRule
// kolonnen i den forkerte regel, når typen blev Opdel (Opdel flytter øverst).
// Turen kørte derfor med "Opdel" uden kolonne og "Fordel Køn" i stedet for
// Opdel Køn og Fordel Karakter. Tallene ovenfor er målt med den opskrift.
// NB (493. gennemsyn, 18/12 2026): trinnet "ret en celle" skrev i Køn. Med
// Opdel Køn fik én elev værdien "PigeABCDEF" og en gruppe alene, og "Én fra
// hver" gav derfor 1 matrixgruppe på 120. Nu skrives der i Bemærkning.
// Målt 18/12 (493., Opdel Køn, Fordel Karakter, Klyng Sprog): TUR_N=120 gav
// 29 grupper og "Dan grupper" 0,9 til 1,4 sek. i alle tre. TUR_N=240:
// 1,6 sek. i Chromium (×4), 2,0 i WebKit og 5,0 i Firefox med de tre
// browsere på én gang; Firefox alene (--workers 1, tre gange) 1,4 til 1,9 sek.
// Firefox' 1,4 til 1,9 sek. kunne ikke genskabes 24/12 (630.): 2,4 til 6,3
// sek. med dagens kode og 2,4 til 4,2 med koden fra 18/12. Det er maskinen.
// De gamle tal ovenfor er målt med en anden opskrift, så de kan ikke
// sammenlignes direkte.
// Matrixen 4 grupper på 30/60. Arket for stamgrupperne (120) valgte 5
// kolonner og rullede ca. 370 px ved 1920×1080; efter c5dd04bf står det med
// 8 til 9 kolonner og ruller 5 til 31 px, og ca. 200 px mindre på 1280×720.
// Billedhul kom til 19/12 (508.): den største afstand mellem to billeder
// (requestAnimationFrame) i trinnet, i alle tre browsere. WebKit og Firefox
// har ingen longtask, så før stod de altid med 0 lange opgaver.
// Målt 19/12 (508., TUR_N=150, --workers 1): intet trin over 1,2 sek. i
// nogen browser. Største billedhul 133 ms i Chromium ×4 (opret klasse),
// 50 ms i Firefox og 65 ms i WebKit (Tilføj 20 efternølere). "Dan grupper"
// 0,84 til 0,91 sek. i alle tre. Intet at rette.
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
        const gap = Math.round(w.__gap || 0); w.__gap = 0;
        return { gap, n: lt.length, max: Math.round(Math.max(0, ...lt)), sum: Math.round(lt.reduce((a: number, b: number) => a + b, 0)) };
    });
    await page.addInitScript(() => {
        (window as any).__lt = [];
        try {
            new PerformanceObserver(l => { for (const e of l.getEntries()) (window as any).__lt.push(e.duration); })
                .observe({ type: 'longtask', buffered: true });
        } catch { /* kun chromium */ }
        // Billedhuller (alle browsere): største afstand mellem to billeder.
        // WebKit og Firefox har ingen longtask, så det er deres mål for,
        // hvor længe siden står stille.
        (window as any).__gap = 0;
        let last = 0;
        const tick = (t: number) => { if (last) (window as any).__gap = Math.max((window as any).__gap, t - last); last = t; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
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
        console.log(`${name}: ${ms} ms (longtasks ${lt.n}, største ${lt.max}, billedhul ${lt.gap})`); log.push(`${name}: ${ms} ms (longtasks ${lt.n}, største ${lt.max} ms, sum ${lt.sum} ms, billedhul ${lt.gap} ms)`);
    };

    await step('opret klasse', () => createClass(page, 'Stort hold', paste()));
    expect(await page.evaluate(() => (window as any).appDebug.state.currentClass.data.length)).toBe(N);

    // Elevlisten: ret én celle. Cellen findes ud fra overskriften, så rettelsen
    // aldrig rammer en kolonne fra opskriften (493.: "td nr. 3" var Køn, og
    // "PigeABCDEF" gav en Opdel-pulje med 1 elev).
    const noteColumn = (await page.locator('thead th').allInnerTexts())
        .findIndex(t => t.trim().toLowerCase() === 'bemærkning');
    expect(noteColumn).toBeGreaterThan(0);
    await step('ret en celle (skriv 6 tegn)', async () => {
        const cell = page.locator('tbody tr').nth(5).locator('td').nth(noteColumn);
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
    // Arket med stamgrupperne (449. gennemsyn): ruller det, og ved hvilken skrift?
    for (const [w, h] of [[1280, 720], [1366, 768], [1920, 1080]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.getByRole('button', { name: /Vis for klassen/ }).click();
        await page.waitForFunction(() => document.querySelector('.show')?.getAttribute('style')?.includes('--fit'));
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        log.push(`arket (stam, ${w}×${h}): ` + await page.evaluate(() => {
            const el = document.querySelector('.show') as HTMLElement;
            const cols = getComputedStyle(el.querySelector('.show__grid')!).gridTemplateColumns.split(' ').length;
            return `fit ${el.style.getPropertyValue('--fit')}, ${cols} kolonner, ruller ${el.scrollHeight > el.clientHeight + 1} (${el.scrollHeight}/${el.clientHeight}), grupper ${el.querySelectorAll('.show__group').length}`;
        }));
        await page.keyboard.press('Escape');
        await expect(page.locator('.show')).toHaveCount(0);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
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
    log.push(`matrixgrupper: ${nMatrix}, "Store grupper" står: ${/Skift til grupper på 4/.test(est)}`);
    expect(nMatrix).toBeGreaterThan(0);
    // Vis for klassen og Udskriv med matrixgrupperne (449. gennemsyn, 16/12
    // 2026). Arket måles til fitToScreen er færdig (--fit er sat, og to
    // billeder er gået). Udskriften måles til vinduets side er læst.
    await closeRecipe(page).catch(() => {});
    await step('Vis for klassen (matrix)', async () => {
        await page.getByRole('button', { name: /Vis for klassen/ }).click();
        await expect(page.locator('.show .show__group').first()).toBeVisible();
        await page.waitForFunction(() => document.querySelector('.show')?.getAttribute('style')?.includes('--fit'));
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    });
    const sheetInfo = await page.evaluate(() => {
        const el = document.querySelector('.show') as HTMLElement;
        return `fit ${el.style.getPropertyValue('--fit')}, ruller ${el.scrollHeight > el.clientHeight + 1}, grupper ${el.querySelectorAll('.show__group').length}, navne ${el.querySelectorAll('.show__names li').length}`;
    });
    log.push(`arket: ${sheetInfo}`);
    await step('Luk arket', async () => {
        await page.keyboard.press('Escape');
        await expect(page.locator('.show')).toHaveCount(0);
    });
    await step('Udskriv (matrix)', async () => {
        const popupPromise = page.waitForEvent('popup');
        await page.getByRole('button', { name: 'Del', exact: true }).click();
        await page.getByRole('group', { name: 'Del grupperne' }).getByRole('button', { name: /Udskriv/ }).click();
        const popup = await popupPromise;
        await popup.waitForLoadState('load');
        await expect(popup.locator('.print-btn')).toBeVisible();
        log.push(`udskrift: ${await popup.evaluate(() => document.documentElement.outerHTML.length)} tegn`);
        await popup.close();
    });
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

    // Matrixdagen med fravær (453. gennemsyn): stamgrupperne er hele, men
    // LATE elever er syge, da matrixen dannes. De kommer bagefter og sættes
    // ind på én gang i matrix-visningen. Bagefter tælles, hvor mange
    // matrixgrupper der har to fra samme stamgruppe (det matrixen skal undgå),
    // og om hver efternøler står i præcis én matrixgruppe.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    for (let i = 0; i < LATE; i++) await rows.nth(i * Math.floor(N / LATE) + 1).locator('.cell-checkbox input').nth(1).uncheck();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await step('Matrix med fravær + Dan', async () => {
        await goToMatrix(page);
        const dlg = page.locator('dialog.recipe-dialog[open]');
        await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
        await page.waitForTimeout(200);
        await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    });
    await closeRecipe(page).catch(() => {});
    const matrixReport = () => page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const home = new Map<string, number>();
        s.storedStandardGroups.forEach((g: any, gi: number) => g.members.map(id).forEach((m: string) => home.set(m, gi)));
        let doubles = 0;
        const sizes: number[] = [];
        const seen = new Map<string, number>();
        for (const g of s.storedMatrixGroups) {
            const ms = g.members.map(id);
            sizes.push(ms.length);
            ms.forEach((m: string) => seen.set(m, (seen.get(m) || 0) + 1));
            const hs = ms.map((m: string) => home.get(m)).filter((h: any) => h !== undefined);
            doubles += hs.length - new Set(hs).size;
        }
        // Det mindst mulige antal: en stamgruppe med flere til stede, end der
        // er matrixgrupper, må give dobbelte.
        const present = new Map<number, number>();
        for (const m of seen.keys()) { const h = home.get(m); if (h !== undefined) present.set(h, (present.get(h) || 0) + 1); }
        const minDoubles = [...present.values()].reduce((a, n) => a + Math.max(0, n - sizes.length), 0);
        return { groups: sizes.length, sizes: sizes.join('/'), doubles, minDoubles, twice: [...seen.values()].filter(v => v > 1).length, placed: seen.size };
    });
    log.push(`matrix med ${LATE} syge: ${JSON.stringify(await matrixReport())}`);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    for (let i = 0; i < LATE; i++) await rows.nth(i * Math.floor(N / LATE) + 1).locator('.cell-checkbox input').nth(1).check();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    const hint = page.locator('.gh-hint-action', { hasText: 'Tilføj efternøler' });
    await expect(hint.or(page.locator('button.action-pill[title="Tilføj efternøler"]')).first()).toBeVisible();
    log.push(`hintet viser: ${(await page.locator('.gh-hint').first().innerText().catch(() => '(intet)')).replace(/\s+/g, ' ').slice(0, 200)}`);
    await page.locator('button.action-pill[title="Tilføj efternøler"]').click();
    const mBoxes = page.locator('.student-item input[type="checkbox"]');
    await expect(mBoxes.first()).toBeVisible();
    const nMLate = await mBoxes.count();
    for (let i = 0; i < nMLate; i++) await mBoxes.nth(i).check();
    await step(`Tilføj ${nMLate} efternølere i matrixen`, async () => {
        await page.locator('.btn-confirm').click();
        await expect(page.locator('.student-item')).toHaveCount(0, { timeout: 60000 });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    });
    const after = await matrixReport();
    log.push(`matrix efter efternølerne: ${JSON.stringify(after)}`);
    log.push(`toast: ${(await page.locator('.toast').last().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`);
    expect(nMLate).toBe(LATE);
    expect(after.twice).toBe(0);
    expect(after.placed).toBe(N);
    expect(after.doubles).toBe(after.minDoubles);
    console.log(`\n[${browserName}, N=${N}, cpu×${browserName === 'chromium' ? THROTTLE : 1}]\n` + log.join('\n'));
});
