import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, closeRecipe, goToMatrix, openSaveSession, addTopics } from '../e2e/helpers';
// Vis for klassen og Historik med friske øjne (648. gennemsyn, 25/12 2026):
// 27 elever, stamgrupper, emner og matrix, vist ved tre skærmstørrelser, gemt,
// forhåndsvist og gendannet. Ikke en test med grænser: den skriver skriftens
// størrelse og navne på to linjer ud og gemmer et billede pr. trin i TUR_OUT.
//
//   npx vite --port 5207 --strictPort   (i en ren kopi)
//   E2E_BASE_URL=http://localhost:5207 npx playwright test --config tools/tur.config.ts tur-vis-historik --project=chromium
const OUT = process.env.TUR_OUT || 'test-results/tur-vis';
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const paste = [C.columns.join('\t'), ...C.rows.map((r: any) => C.columns.map((c: string) => String(r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

test('Vis for klassen og Historik', async ({ page, browserName }) => {
    test.setTimeout(300000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    let n = 0;
    const shot = async (name: string) => { await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}/${browserName}-${String(++n).padStart(2, '0')}-${name}.png` }); };
    const toasts = async (when: string) => console.log(when, JSON.stringify(await page.locator('.toast').allInnerTexts()));
    const showAt = async (label: string) => {
        await page.getByRole('button', { name: /Vis for klassen/ }).click();
        for (const [w, h] of [[1280, 640], [1366, 768], [1920, 1080]]) {
            await page.setViewportSize({ width: w, height: h });
            await shot(`${label}-${w}`);
            console.log(label, w, h, JSON.stringify(await page.evaluate(() => {
                const el = document.querySelector('.show') as HTMLElement;
                const lis = [...el.querySelectorAll('.show__names li')] as HTMLElement[];
                const fs = parseFloat(getComputedStyle(lis[0]).fontSize);
                return { rul: el.scrollHeight - el.clientHeight, fit: el.style.getPropertyValue('--fit'), px: fs,
                    toLinjer: lis.filter(l => l.offsetHeight > fs * 1.45 * 1.5).map(l => l.textContent) };
            })));
        }
        await page.setViewportSize({ width: 1366, height: 768 });
        await page.keyboard.press('Escape');
        await expect(page.locator('.show')).toHaveCount(0);
    };
    await page.setViewportSize({ width: 1366, height: 768 });
    await createClass(page, '2.x samfundsfag', paste);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await shot('historik-tom');
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 60000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    await shot('grupper');
    await showAt('vis-stam');
    await openSaveSession(page);
    await shot('gem-session');
    await page.keyboard.press('Enter');
    await toasts('efter gem');
    // Emner og matrix, gemt igen med samme navn
    await addTopics(page, ['Ulighed i sundhed', 'Velfærdsstatens finansiering', 'Global opvarmning og klimapolitik']);
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 60000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    await showAt('vis-emner');
    await goToMatrix(page);
    const dlg = page.locator('dialog.recipe-dialog[open]');
    await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
    await page.waitForTimeout(300);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 60000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    await shot('matrix');
    await showAt('vis-matrix');
    await openSaveSession(page);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await shot('historik');
    const rows = page.locator('.history-item-row');
    await rows.first().getByRole('button', { name: /^Forhåndsvis/ }).click();
    await shot('forhaandsvis-matrix');
    await page.keyboard.press('Escape');
    await rows.last().getByRole('button', { name: /^Gendan/ }).click();
    await shot('gendan-spoerg');
    await page.locator('.modal-overlay').getByRole('button', { name: 'Gendan', exact: true }).click();
    await page.waitForTimeout(400);
    await toasts('efter gendan');
    await shot('gendannet');
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await rows.first().getByRole('button', { name: /^Omdøb/ }).click();
    await shot('omdoeb');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1024, height: 700 });
    await shot('historik-1024');
    console.log('fejl', JSON.stringify(errors));
});
