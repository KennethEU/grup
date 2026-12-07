// Måler den beregnede stil for hvert element i elevlisten og Historik i 22
// tilstande (hover, valgt, fravær, sorteret, fokus, skjult kolonne, rullet,
// smal skærm, høj kontrast, tom liste …). Bruges, når CSS flyttes uden at
// læreren må kunne se det: kør før og efter (og før igen), og sammenlign med
// tools/compare-styles.mjs. Brugt til elevlistens tabel (241. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
//
// WebKit giver af og til forskelle i en enkelt tilstand mellem to kørsler af
// samme kode (tidspunktet for et hover eller fokus); kør den igen.
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass } from '../e2e/helpers';

const cols = ['Navn', 'Køn', 'Karakter', 'Klub', 'Linje', 'Sprog', 'Fag A', 'Fag B', 'Valg', 'By', 'Note', 'Ekstra'];
const names = ['Anna', 'Bob', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans'];
const CSV = cols.join('\t') + '\n' + names.map((n, i) =>
    [n, i % 2 ? 'M' : 'K', String(4 + i), 'Klub ' + i, 'Linje ' + (i % 3), 'Tysk', 'Mat', 'Fys', 'Ja', 'Aarhus', 'En note her', 'x'].join('\t')).join('\n');

async function snap(page: Page, dir: string, label: string) {
    await page.mouse.move(0, 0, { steps: 1 }).catch(() => {});
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const roots = Array.from(document.querySelectorAll('.content-view, .modal-overlay, dialog[open]'));
        const key = (e: Element) => {
            const parts: string[] = [];
            let x: Element | null = e;
            while (x && x !== document.documentElement) {
                const p = x.parentElement;
                const i = p ? Array.from(p.children).indexOf(x) : 0;
                parts.unshift(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + ':' + i);
                x = p;
            }
            return parts.join('>');
        };
        const els = new Set<Element>();
        for (const r of roots) {
            els.add(r);
            r.querySelectorAll('*').forEach(e => els.add(e));
            let p = r.parentElement; while (p) { els.add(p); p = p.parentElement; }
        }
        for (const e of els) {
            for (const pseudo of [null, '::before', '::after']) {
                const c = getComputedStyle(e, pseudo);
                let s = '';
                for (let i = 0; i < c.length; i++) { const n = c[i]; s += n + ':' + c.getPropertyValue(n) + ';'; }
                out[key(e) + (pseudo || '')] = s;
            }
        }
        out['__tc'] = 'count:' + document.querySelectorAll('.table-container').length + ';';
        return out;
    });
    writeFileSync(join(dir, label + '-stil.json'), JSON.stringify(data));
}

async function snapHover(page: Page, dir: string, label: string, sel: string) {
    const box = await page.locator(sel).first().boundingBox();
    const data0 = label;
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.waitForTimeout(200);
    // snap uden at flytte musen
    const orig = page.mouse.move;
    (page.mouse as any).move = async () => {};
    await snap(page, dir, data0);
    (page.mouse as any).move = orig;
}

test('stil', async ({ page, browserName }, info) => {
    test.setTimeout(240000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stilklasse', CSV);
    await page.waitForTimeout(400);
    let n = 0; const L = (s: string) => String(++n).padStart(2, '0') + '-' + s;

    await snap(page, dir, L('start'));
    await snapHover(page, dir, L('hover-raekke'), 'tbody tr:nth-child(2) td.cell-data');
    await snapHover(page, dir, L('hover-overskrift'), 'th.col-header >> nth=1');
    await snapHover(page, dir, L('hover-slet'), 'tbody tr:nth-child(2) .delete-row-btn');
    // vælg række 1
    await page.locator('tbody tr').nth(0).locator('td.cell-checkbox:not(.cell-attendance) input').check();
    await snap(page, dir, L('valgt'));
    await snapHover(page, dir, L('valgt-hover'), 'tbody tr:nth-child(1) td.cell-data');
    // fravær række 3
    await page.locator('tbody tr').nth(2).locator('input.presence-toggle').click();
    await snap(page, dir, L('fravaer'));
    await snapHover(page, dir, L('fravaer-hover'), 'tbody tr:nth-child(3) td.cell-data');
    // sorteret kolonne
    await page.locator('th.col-header').nth(2).click();
    await page.waitForTimeout(200);
    await snap(page, dir, L('sorteret'));
    // fokus i en celle
    await page.locator('tbody tr').nth(1).locator('td.cell-data').nth(1).click();
    await page.waitForTimeout(150);
    await snap(page, dir, L('celle-fokus'));
    await page.keyboard.press('Escape');
    // fokus-ring på fremmødeknap via tastatur
    await page.locator('tbody tr').nth(3).locator('td.cell-data').first().click();
    await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(150);
    await snap(page, dir, L('fremmoede-fokus'));
    await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
    // skjult kolonne (maskeret)
    await page.locator('th.col-header').nth(3).click({ button: 'right' });
    await page.waitForTimeout(200);
    await snap(page, dir, L('skjult'));
    const vis = page.getByRole('button', { name: /Vis skjult/ });
    if (await vis.count()) { await vis.first().click(); await page.waitForTimeout(200); await snap(page, dir, L('skjult-vist')); }
    // rullet til højre: cut-left
    await page.locator('#table-container').evaluate(el => { el.scrollLeft = 400; });
    await page.waitForTimeout(300);
    await snap(page, dir, L('rullet'));
    await page.locator('#table-container').evaluate(el => { el.scrollLeft = 0; });
    // smal skærm
    await page.setViewportSize({ width: 1024, height: 700 });
    await page.waitForTimeout(300);
    await snap(page, dir, L('smal'));
    await page.setViewportSize({ width: 1280, height: 800 });
    if (browserName === 'chromium') {
        await page.emulateMedia({ forcedColors: 'active' });
        await page.waitForTimeout(200);
        await snap(page, dir, L('hoej-kontrast'));
        await page.emulateMedia({ forcedColors: 'none' });
    }
    // Aftaler-vinduet: tæl .table-container
    const aftale = page.getByRole('button', { name: /^Aftaler/ });
    if (await aftale.count()) { await aftale.first().click(); await page.waitForTimeout(400); await snap(page, dir, L('aftaler')); await page.keyboard.press('Escape'); await page.waitForTimeout(300); }

    // Historik med tre sessioner
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate((filename) => {
        const entries = ['Mandag', 'Tirsdag', 'Onsdag'].map((name, i) => ({
            id: `s${i}`, name, date: new Date(Date.UTC(2026, 10, 3 + i, 9)).toISOString(),
            type: 'STANDARD_ONLY', stats: { groupCount: 1, matrixCount: 0 },
        }));
        for (const e of entries) localStorage.setItem(`grupdk_session_${e.id}`, JSON.stringify({ ...e, groups: [{ name: 'Gruppe 1', members: [] }], matrixGroups: [], activeRules: [] }));
        localStorage.setItem(`grupdk_history_${filename}`, JSON.stringify([...entries].reverse()));
    }, file);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await expect(page.getByRole('button', { name: 'Slet Mandag', exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    await snap(page, dir, L('historik'));
    const rowBoxes = page.locator('.history-item-row input[type="checkbox"]');
    await rowBoxes.nth(0).check();
    await snap(page, dir, L('historik-en-valgt'));
    await snapHover(page, dir, L('historik-valgt-hover'), '.history-item-row >> nth=0');
    const all = page.getByRole('checkbox', { name: /Vælg alle/ });
    await all.check();
    await snap(page, dir, L('historik-alle'));
});

test('tom', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await createClass(page, 'Tom', 'Navn\tKøn\nAnna\tK');
    await page.locator('.delete-row-btn').first().click();
    const ok = page.locator('.modal-overlay[role="dialog"] button').filter({ hasText: /^Slet/ });
    if (await ok.count()) await ok.first().click();
    await expect(page.locator('.empty-state-box')).toBeVisible();
    await page.waitForTimeout(300);
    await snap(page, dir, '99-tom');
});
