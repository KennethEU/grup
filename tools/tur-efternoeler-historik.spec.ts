import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe, openSaveSession } from '../e2e/helpers';

// Lærertur (539. gennemsyn, 20/12 2026): Efternølere og Historik på et stort
// hold. Klassen er realistisk_klasse.json ganget op til TUR_N elever
// (opdigtede navne). Mandag dannes grupper på 4 med Fordel Køn og Klyng
// Sprog, og sessionen gemmes. Tirsdag er seks væk og fire nye kommer til:
// læreren melder fravær, skriver de nye ind med "+ Elev", trykker "Tilføj
// efternøler" og gemmer igen. Så åbner hun Historik, forhåndsviser og gendanner
// mandagen (før de nye kom) og gendanner tirsdagen igen.
// Ikke en test med grænser: den skriver klik, tider, beskeder og gruppernes
// størrelser ud og tager skærmbilleder.
//
//   npx vite --port 5283 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5283 npx playwright test --config tools/tur.config.ts tur-efternoeler-historik
//
// Målt 20/12 (539., TUR_N=120, tre browsere): 11 klik i elevlisten, 3 på
// Grupper og 2 for Gendan; intet trin over 700 ms og 0 konsolfejl. De fire
// nye står ved navn i beskeden over grupperne, er valgt fra start og kommer
// mest i grupper med en fraværende. En elev med Spansk kom i en gruppe med 5
// til stede, mens andre havde 3: Klyngs valg (se forslag 338b). Gendan af
// mandagen siger, at elevlisten bliver, og beskeden nævner de fire nye med
// "Tilføj efternøler". Gendan af tirsdagen giver dem tilbage. Intet fundet.
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const N = Number(process.env.TUR_N || 120);
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS: string[] = C.columns.filter((c: string) => c !== 'Bemærkning');
const nameOf = (i: number) => {
    const r = C.rows[i % C.rows.length];
    const round = Math.floor(i / C.rows.length);
    return `${r.Navn}${round ? ' ' + 'BCDEFGH'[round - 1] : ''}`;
};
function paste(): string {
    const out = [COLS.join('\t')];
    for (let i = 0; i < N; i++) {
        const r = C.rows[i % C.rows.length];
        out.push(COLS.map(c => c === 'Navn' ? nameOf(i) : (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'));
    }
    return out.join('\n');
}

// Fire opdigtede nye elever (Navn, Køn, Karakter, Snit, Niveau, Sprog, Emne).
const NEW = [
    ['Selma Kjær', 'Pige', '7', '', 'Middel', 'Tysk', ''],
    ['Viggo Lund', 'Dreng', '10', '', 'Høj', 'Fransk', ''],
    ['Alma Vestergaard', 'Pige', '4', '', 'Lav', 'Spansk', ''],
    ['Bertram Skov', 'Dreng', '12', '', 'Høj', 'Tysk', ''],
];

const clean = (t: string) => t.replace(/\s+/g, ' ').trim();
async function texts(page: Page) {
    const toasts = (await page.locator('.toast').allInnerTexts()).map(clean);
    const hints = (await page.locator('.groups-hint, .hint, .notice').allInnerTexts()).map(clean).filter(Boolean);
    return { toasts, hints };
}
async function sizes(page: Page) {
    return page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const byId = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        return s.storedStandardGroups.map((g: any) => {
            const m = g.members.map((id: any) => byId.get(String(id)) as any);
            const here = m.filter((r: any) => r && !r._excluded).length;
            return here === m.length ? `${here}` : `${here}/${m.length}`;
        }).join(' ');
    });
}

test('Efternølere og Historik på et stort hold', async ({ page, browserName }) => {
    test.setTimeout(600000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    let clicks = 0;
    const click = async (loc: ReturnType<Page['locator']>) => { clicks++; await loc.click(); };
    const step = async (name: string, fn: () => Promise<void>) => {
        const s = Date.now();
        await fn();
        console.log(`[${browserName}] ${name}: ${Date.now() - s} ms`);
    };
    const idle = () => expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    const save = async (name: string) => {
        await openSaveSession(page);
        const input = page.locator('.modal-overlay[role="dialog"] input[type="text"]').first();
        if (await input.count()) await input.fill(name);
        await page.keyboard.press('Enter');
        await expect(page.locator('.toast.success').filter({ hasText: 'gemt' }).last()).toBeVisible();
    };

    await createClass(page, 'Tur efternølere stort hold', paste());
    await goToGroups(page);
    await openRecipe(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
    await closeRecipe(page);
    await step('Dan grupper', async () => {
        await page.locator('#generate-groups-btn, button:has-text("Dan grupper")').first().click();
        await page.waitForFunction(() => (window as any).appDebug.state.storedStandardGroups?.length > 0, null, { timeout: 120000 });
        await idle();
    });
    await closeRecipe(page).catch(() => {});
    console.log(`[${browserName}] mandag: ${await sizes(page)}`);
    await save('Mandag');

    // Tirsdag: seks er væk.
    clicks = 0;
    await click(page.locator('.nav-tab').filter({ hasText: 'Elevliste' }));
    const away = [2, 9, 31, 47, 66, 101].filter(i => i < N).map(nameOf);
    await step(`meld ${away.length} fraværende`, async () => {
        for (const name of away) {
            const row = page.locator('tbody tr').filter({ has: page.getByText(name, { exact: true }) });
            clicks++;
            await row.locator('.cell-checkbox input').nth(1).uncheck();
        }
    });
    await step(`skriv ${NEW.length} nye ind`, async () => {
        for (const cells of NEW) {
            await click(page.locator('#add-row-btn'));
            for (let i = 0; i < cells.length; i++) {
                if (cells[i]) await page.keyboard.type(cells[i]);
                await page.keyboard.press('Tab');
            }
            await page.keyboard.press('Escape');
        }
    });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${SHOT}/eh-${browserName}-1-elevliste.png` });
    console.log(`[${browserName}] elevliste: ${clicks} klik`, JSON.stringify(await texts(page)));

    clicks = 0;
    await click(page.locator('.nav-tab').filter({ hasText: 'Grupper' }));
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT}/eh-${browserName}-2-grupper.png` });
    console.log(`[${browserName}] grupper før: ${await sizes(page)}`, JSON.stringify(await texts(page)));

    await click(page.getByRole('button', { name: 'Tilføj efternøler' }).first());
    const dialog = page.locator('.modal-overlay');
    await dialog.waitFor();
    await page.screenshot({ path: `${SHOT}/eh-${browserName}-3-vindue.png` });
    const checked = await dialog.locator('.student-item').filter({ has: page.locator('input:checked') }).allInnerTexts();
    console.log(`[${browserName}] valgt fra start: ${JSON.stringify(checked.map(clean))}`);
    console.log(`[${browserName}] vinduets tekst: ${clean(await dialog.locator('.subtitle').innerText())}`);
    await step('Tilføj til gruppe', async () => {
        await click(dialog.getByRole('button', { name: 'Tilføj til gruppe' }));
        await expect(page.locator('.modal-overlay')).toHaveCount(0, { timeout: 60000 });
        await idle();
    });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOT}/eh-${browserName}-4-efter.png` });
    console.log(`[${browserName}] tirsdag: ${await sizes(page)}, ${clicks} klik på Grupper`, JSON.stringify(await texts(page)));
    const placed = await page.evaluate((names) => {
        const s = (window as any).appDebug.state;
        const byId = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        return s.storedStandardGroups.map((g: any, i: number) => {
            const m = g.members.map((id: any) => byId.get(String(id)) as any).filter(Boolean);
            const n = m.filter((r: any) => names.includes(r.Navn));
            return n.length ? `G${i + 1}: ${n.map((r: any) => r.Navn).join('+')} i ${m.filter((r: any) => !r._excluded).map((r: any) => `${r.Køn[0]}/${r.Sprog}`).join(',')}` : '';
        }).filter(Boolean);
    }, NEW.map(n => n[0]));
    console.log(`[${browserName}] de nye:\n  ${placed.join('\n  ')}`);
    await save('Tirsdag');

    // Historik: mandagen (før de nye kom) og tilbage til tirsdagen.
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await expect(page.locator('.history-item-row')).toHaveCount(2);
    const monday = page.locator('.history-item-row').filter({ hasText: 'Mandag' });
    await step('Forhåndsvis mandag', async () => {
        await monday.getByRole('button', { name: /^Forhåndsvis/ }).click();
        await expect(page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Forhåndsvisning' })).toBeVisible();
    });
    const preview = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Forhåndsvisning' });
    await page.screenshot({ path: `${SHOT}/eh-${browserName}-5-forhaandsvis.png` });
    console.log(`[${browserName}] forhåndsvisning (start): ${clean(await preview.innerText()).slice(0, 400)}`);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-overlay[role="dialog"]')).toHaveCount(0);

    clicks = 0;
    await step('Gendan mandag', async () => {
        await click(monday.getByRole('button', { name: /^Gendan/ }));
        const confirm = page.locator('.modal-overlay[role="dialog"]');
        await page.waitForTimeout(300);
        if (await confirm.count()) {
            await page.screenshot({ path: `${SHOT}/eh-${browserName}-6-gendan-spoerg.png` });
            console.log(`[${browserName}] Gendan spørger: ${clean(await confirm.innerText())}`);
            await click(confirm.getByRole('button', { name: /Gendan/ }).last());
        }
        await expect(page.locator('.toast').last()).toBeVisible({ timeout: 30000 });
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT}/eh-${browserName}-7-mandag.png` });
    console.log(`[${browserName}] efter Gendan mandag: ${await sizes(page)}, ${clicks} klik`, JSON.stringify(await texts(page)));
    const extra = await page.evaluate((names) => {
        const s = (window as any).appDebug.state;
        const inGroups = new Set(s.storedStandardGroups.flatMap((g: any) => g.members.map(String)));
        const rows = s.currentClass.data;
        return {
            rows: rows.length,
            excluded: rows.filter((r: any) => r._excluded).length,
            newInClass: rows.filter((r: any) => names.includes(r.Navn)).length,
            newInGroups: rows.filter((r: any) => names.includes(r.Navn) && inGroups.has(String(r._rowId))).length,
            notInGroups: rows.filter((r: any) => !r._excluded && !inGroups.has(String(r._rowId))).map((r: any) => r.Navn),
        };
    }, NEW.map(n => n[0]));
    console.log(`[${browserName}] klassen efter Gendan mandag: ${JSON.stringify(extra)}`);

    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await step('Gendan tirsdag', async () => {
        await page.locator('.history-item-row').filter({ hasText: 'Tirsdag' }).getByRole('button', { name: /^Gendan/ }).click();
        const confirm = page.locator('.modal-overlay[role="dialog"]');
        await page.waitForTimeout(300);
        if (await confirm.count()) await confirm.getByRole('button', { name: /Gendan/ }).last().click();
        await expect(page.locator('.toast').last()).toBeVisible({ timeout: 30000 });
    });
    await page.waitForTimeout(600);
    console.log(`[${browserName}] efter Gendan tirsdag: ${await sizes(page)}`, JSON.stringify(await texts(page)));
    console.log(`[${browserName}] konsolfejl: ${errors.length ? errors.join(' | ') : 'ingen'}`);
});
