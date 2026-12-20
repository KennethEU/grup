import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openRecipe, createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, closeRecipe, goToMatrix, goToStandard, addTopics } from '../e2e/helpers';

// Lærertur (466. gennemsyn, 17/12 2026): emner og matrix på et hold med
// låste grupper. Realistisk testklasse (opdigtede navne). Skriver det, læreren
// ser, ud i konsollen og tager skærmbilleder i TUR_DIR. Ikke en test med
// grænser.
//
//   npx vite --port 5241 --strictPort
//   TUR_DIR=<mappe> E2E_BASE_URL=http://localhost:5241 npx playwright test --config tools/tur.config.ts tur-emner-laas
//
// Set 17/12 (466.) i de tre browsere, 0 konsolfejl: låste grupper og deres
// emner står stille ved "Dan grupper igen"; fjernes en låst gruppes emne fra
// listen, får den et nyt (med vilje, svar6 36 i motor/engine/topics.js);
// matrixen siger selv, at emnerne er ulige store; en efternøler i matrixen
// kommer i en ulåst stamgruppe, og hver matrixgruppe har stadig alle emner.
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const OUT = process.env.TUR_DIR || 'test-results';

function paste(): string {
    const cols: string[] = C.columns;
    return [cols.join('\t'), ...C.rows.map((r: any) => cols.map(c => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
}

const snapshot = (page: any) => page.evaluate(() => {
    const st = (window as any).appDebug.state;
    return { groups: JSON.parse(JSON.stringify(st.storedStandardGroups || [])), matrix: JSON.parse(JSON.stringify(st.storedMatrixGroups || [])), topics: st.currentClass?.topics };
});

test('Emner og matrix med låste grupper', async ({ page, browserName }) => {
    test.setTimeout(300000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await createClass(page, 'Tur emner', paste());
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addRecipeRule(page, { type: 'Fordel', column: 'Karakter' });
    await addTopics(page, ['Klima', 'Velfærd', 'EU', 'Medier']);
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    const first = await snapshot(page);
    console.log('FØRSTE', JSON.stringify(first.groups.map((g: any) => ({ id: g.id, name: g.name, topic: g.topic, locked: g.locked, m: g.members })), null, 0));
    console.log('KEYS', Object.keys(first.groups[0]));
    const cards = page.locator('.group-card');
    await cards.nth(0).locator('.lock-btn').click();
    await cards.nth(2).locator('.lock-btn').click();
    await page.screenshot({ path: `${OUT}/${browserName}-1-laast.png`, fullPage: true });
    
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    const second = await snapshot(page);
    console.log('ANDEN', JSON.stringify(second.groups.map((g: any) => ({ name: g.name, topic: g.topic, locked: g.locked, m: g.members })), null, 0));
    await page.screenshot({ path: `${OUT}/${browserName}-2-igen.png`, fullPage: true });
    
    await goToMatrix(page);
    const dlg = page.locator('dialog.recipe-dialog[open]');
    await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
    await page.waitForTimeout(300);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    await page.screenshot({ path: `${OUT}/${browserName}-3-matrix.png`, fullPage: true });
    console.log('MATRIXOPSKRIFT', await (await openRecipe(page)).innerText());
    await closeRecipe(page);
    
    await goToStandard(page);
    const third = await snapshot(page);
    console.log('MATRIX', JSON.stringify(third.matrix.map((g: any) => ({ name: g.name, topic: g.topic, m: g.members })))); console.log('TILBAGE', JSON.stringify(third.groups.map((g: any) => ({ name: g.name, topic: g.topic, locked: g.locked, m: g.members })), null, 0));
    await page.screenshot({ path: `${OUT}/${browserName}-4-tilbage.png`, fullPage: true });
    console.log('OPSKRIFT', await (await openRecipe(page)).innerText());
    // Fjern emnet EU, som den låste Gruppe 3 har, og dan igen.
    const dialog = await openRecipe(page);
    await dialog.locator('.rtok__btn[aria-label^="Emner:"]').click();
    await dialog.getByRole('button', { name: 'Fjern EU' }).click();
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    console.log('UDEN EU OPSKRIFT', await dialog.innerText());
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    const fourth = await snapshot(page);
    console.log('UDEN EU', JSON.stringify(fourth.groups.map((g: any) => ({ name: g.name, topic: g.topic, locked: g.locked, n: g.members.length }))), fourth.topics);
    console.log('UDEN EU OPSKRIFT EFTER', await (await openRecipe(page)).innerText());
    await closeRecipe(page);
    await page.screenshot({ path: `${OUT}/${browserName}-5-uden-eu.png`, fullPage: true });
    console.log('FEJL', errors);
});

test('Efternøler i matrixen, når to stamgrupper er låst', async ({ page, browserName }) => {
    test.setTimeout(300000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await createClass(page, 'Tur efternøler', paste());
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('tr').filter({ hasText: 'Kim Lykke' }).locator('.cell-checkbox input').nth(1).uncheck();
    await goToGroups(page);
    await setGroupSize(page, 4);
    await addTopics(page, ['Klima', 'Velfærd', 'EU', 'Medier']);
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    const cards = page.locator('.group-card');
    await cards.nth(0).locator('.lock-btn').click();
    await cards.nth(1).locator('.lock-btn').click();
    await goToMatrix(page);
    const dlg = page.locator('dialog.recipe-dialog[open]');
    await ((await dlg.count()) ? dlg.locator('.recipe__go') : page.locator('.recipe-bar .recipe__go')).click();
    await page.waitForTimeout(300);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page).catch(() => {});
    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    console.log('VINDUE', await page.locator('.modal-overlay').innerText());
    await page.locator('.student-item').filter({ hasText: 'Kim Lykke' }).locator('input[type="checkbox"]').check();
    await page.locator('.btn-confirm').click();
    await page.waitForTimeout(800);
    console.log('TOAST', await page.locator('.toast').allInnerTexts());
    await page.screenshot({ path: `${OUT}/${browserName}-6-efternoeler-matrix.png`, fullPage: true });
    const s = await snapshot(page);
    const kim = await page.evaluate(() => (window as any).appDebug.state.currentClass.data.find((x: any) => String(x.Navn).includes('Kim Lykke'))?._rowId);
    console.log('KIM', kim, 'STAM', JSON.stringify(s.groups.map((g: any) => ({ name: g.name, topic: g.topic, locked: g.locked, n: g.members.length, kim: g.members.includes(kim) }))));
    const topicOf = (id: string) => s.groups.find((g: any) => g.members.includes(id))?.topic;
    console.log('MATRIX', JSON.stringify(s.matrix.map((g: any) => ({ name: g.name, n: g.members.length, kim: g.members.includes(kim), emner: g.members.map(topicOf).join(',') }))));
    await goToStandard(page);
    console.log('TOAST2', await page.locator('.toast').allInnerTexts());
    console.log('FEJL', errors);
});
