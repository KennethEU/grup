import { test, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, addRecipeRule, setGroupSize, openRecipe, closeRecipe } from '../e2e/helpers';

// Lærertur (513. gennemsyn, 19/12 2026): dagen efter dannelsen.
// Klassen (testdata/realistisk_klasse.json, 27 elever) får grupper på 4 med
// Fordel Køn og Klyng Sprog. Næste dag er to elever væk, og to nye kommer
// til. Læreren melder de to fraværende i elevlisten, skriver de to nye ind
// med "+ Elev" og trykker "Tilføj efternøler" på Grupper. Ikke en test med
// grænser: den skriver klik, beskeder og gruppernes størrelser ud og tager
// skærmbilleder.
//
//   npx vite --port 5283 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5283 npx playwright test --config tools/tur.config.ts tur-efternoelere
//
// Målt 19/12 (tre browsere): 5 klik i elevlisten og 3 på Grupper, 0
// konsolfejl. Beskeden over grupperne nævner de to nye ved navn med knappen
// "Tilføj efternøler", vinduet har dem valgt fra start, og kvitteringen siger,
// hvor de kom hen. Ingen gruppe kom over 5 til stede (opskriftens loft), og
// den nye elev med Tysk kom i en gruppe med Tysk. Intet fundet.
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const SHOT = process.env.TUR_SHOT || '/tmp';
const COLS = C.columns.filter((c: string) => c !== 'Bemærkning');
const paste = () => [COLS.join('\t'), ...C.rows.map((r: any) => COLS.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

// To opdigtede nye elever (Navn, Køn, Karakter, Snit, Niveau, Sprog, Emne).
const NEW = [
    ['Selma Kjær', 'Pige', '7', '', 'Middel', 'Tysk', ''],
    ['Viggo Lund', 'Dreng', '10', '', 'Høj', 'Fransk', ''],
];

async function texts(page: Page) {
    const toasts = (await page.locator('.toast').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    const hints = (await page.locator('.groups-hint, .hint, .notice').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    return { toasts, hints };
}
async function sizes(page: Page) {
    return page.evaluate(() => (window as any).appDebug.state.storedStandardGroups.map((g: any) => g.members.length).join(' '));
}

test('efternølere dagen efter', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    let clicks = 0;
    const click = async (loc: ReturnType<Page['locator']>) => { clicks++; await loc.click(); };

    await createClass(page, 'Tur efternølere', paste());
    await goToGroups(page);
    await openRecipe(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(page, { type: 'Klyng', column: 'Sprog' });
    await closeRecipe(page);
    await page.locator('#generate-groups-btn, button:has-text("Dan grupper")').first().click();
    await page.waitForFunction(() => (window as any).appDebug.state.storedStandardGroups?.length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    console.log(`[${browserName}] dannet: ${await sizes(page)}`, JSON.stringify(await texts(page)));

    // Dagen efter: to er væk.
    clicks = 0;
    await click(page.locator('.nav-tab').filter({ hasText: 'Elevliste' }));
    const away = [C.rows[2].Navn, C.rows[9].Navn];
    for (const name of away) {
        const row = page.locator('tbody tr').filter({ has: page.getByText(name, { exact: true }) });
        clicks++;
        await row.locator('.cell-checkbox input').nth(1).uncheck();
    }
    // To nye skrives ind med "+ Elev".
    for (const cells of NEW) {
        await click(page.locator('#add-row-btn'));
        for (let i = 0; i < cells.length; i++) {
            if (cells[i]) await page.keyboard.type(cells[i]);
            await page.keyboard.press('Tab');
        }
        await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${SHOT}/efternoeler-${browserName}-1-elevliste.png` });
    console.log(`[${browserName}] elevliste: ${clicks} klik`, JSON.stringify(await texts(page)));

    clicks = 0;
    await click(page.locator('.nav-tab').filter({ hasText: 'Grupper' }));
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT}/efternoeler-${browserName}-2-grupper.png` });
    console.log(`[${browserName}] grupper før: ${await sizes(page)}`, JSON.stringify(await texts(page)));

    await click(page.getByRole('button', { name: 'Tilføj efternøler' }).first());
    const dialog = page.locator('.modal-overlay');
    await dialog.waitFor();
    await page.screenshot({ path: `${SHOT}/efternoeler-${browserName}-3-vindue.png` });
    const checked = await dialog.locator('.student-item').filter({ has: page.locator('input:checked') }).allInnerTexts();
    console.log(`[${browserName}] valgt fra start: ${JSON.stringify(checked.map((t) => t.replace(/\s+/g, ' ').trim()))}`);
    console.log(`[${browserName}] vinduets tekst: ${(await dialog.locator('.subtitle').innerText()).replace(/\s+/g, ' ')}`);
    await click(dialog.getByRole('button', { name: 'Tilføj til gruppe' }));
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOT}/efternoeler-${browserName}-4-efter.png` });
    console.log(`[${browserName}] efter: ${await sizes(page)}, ${clicks} klik på Grupper`, JSON.stringify(await texts(page)));
    const placed = await page.evaluate((names) => {
        const s = (window as any).appDebug.state;
        const byId = new Map(s.currentClass.data.map((r: any) => [String(r._rowId), r]));
        return s.storedStandardGroups.map((g: any, i: number) => {
            const m = g.members.map((id: any) => byId.get(String(id)) as any).filter(Boolean);
            const mark = m.some((r: any) => names.includes(r.Navn)) ? ' *' : '';
            return `G${i + 1}${mark}: ${m.filter((r: any) => !r._excluded).map((r: any) => `${r.Køn[0]}/${r.Sprog}`).join(',')}`;
        });
    }, NEW.map((n) => n[0]));
    console.log(`[${browserName}] grupper:\n  ${placed.join('\n  ')}`);
    console.log(`[${browserName}] konsolfejl: ${errors.length}`, errors.slice(0, 3));
});
