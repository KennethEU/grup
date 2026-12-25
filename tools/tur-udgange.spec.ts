import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import * as XLSX from '../src/vendor/xlsx.mjs';
import { createClass, goToGroups, generateGroups, addRecipeRule, setGroupSize, addTopics, goToMatrix } from '../e2e/helpers';

// Lærertur (643. gennemsyn, 25/12 2026): udgangene med en almindelig klasse på
// 28. Grupper på 4 med emner, to fraværende og en matrix, og så Del-menuens
// udskrift og begge Excel-filer og Eksportér klassen. Skriver filerne
// ud, så man kan se dem; ikke en test med grænser.
//
// Set 25/12 i tre browsere: papiret, begge Excel-filer og eksporten har de samme
// grupper, emner og "(fraværende)" som skærmen, 2 sider A4 og 0 konsolfejl.
// Intet at rette.
//
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5297 npx playwright test --config tools/tur.config.ts tur-udgange
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const rows = [...C.rows, { ...C.rows[1], Navn: 'Theo Sen' }];
const paste = [C.columns.join('\t'), ...rows.map((r: any) => C.columns.map((c: string) => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

test('udgange', async ({ page, browserName, context }) => {
    test.setTimeout(120000);
    const OUT = resolve(process.env.TUR_SHOT || test.info().outputDir, browserName);
    mkdirSync(OUT, { recursive: true });
    const errors: string[] = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(String(e)));
    const shot = (n: string) => page.screenshot({ path: resolve(OUT, n + '.png') });

    await page.setViewportSize({ width: 1366, height: 768 });
    await createClass(page, '2.b Samfundsfag A', paste);
    // To fraværende, som i elevlistens flueben.
    await page.evaluate(() => {
        const rows = (window as any).appDebug.state.currentClass.data;
        rows[6]._excluded = true; rows[17]._excluded = true;
    });
    await goToGroups(page);
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await addRecipeRule(page, { type: 'Balancér', column: 'Karakter' });
    await setGroupSize(page, 4);
    await addTopics(page, ['Globalisering og ulighed i Danmark', 'Klimapolitik', 'EU', 'Velfærdsstaten', 'Medier og magt', 'Demokrati']);
    await generateGroups(page);
    await shot('1-stam');
    // En, der bliver syg, efter grupperne er dannet.
    await page.evaluate(() => { (window as any).appDebug.state.currentClass.data[3]._excluded = true; });
    await goToMatrix(page);
    await generateGroups(page);
    await shot('2-matrix');

    // Udskriften i sit eget vindue, som læreren får det.
    await page.getByRole('button', { name: 'Del', exact: true }).click();
    await shot('3-del');
    const [popup] = await Promise.all([context.waitForEvent('page'), page.getByText('Udskriv / gem som PDF').click()]);
    await popup.waitForLoadState();
    await popup.evaluate(() => document.fonts.ready);
    await popup.screenshot({ path: resolve(OUT, '4-udskrift.png'), fullPage: true });
    writeFileSync(resolve(OUT, 'udskrift.txt'), await popup.locator('body').innerText());
    if (browserName === 'chromium') writeFileSync(resolve(OUT, 'udskrift.pdf'), await popup.pdf({ preferCSSPageSize: true }));
    await popup.close();

    for (const title of ['Grupper i kolonner', 'Grupper i rækker']) {
        const del = page.getByRole('button', { name: 'Del', exact: true });
        if (!(await page.locator('.share-menu').count())) await del.click();
        await page.locator('.seg-opt').filter({ hasText: 'Begge' }).click();
        const [dl] = await Promise.all([page.waitForEvent('download'), page.getByText(title, { exact: true }).click()]);
        const file = resolve(OUT, title + '.xlsx');
        await dl.saveAs(file);
        const wb = XLSX.read(readFileSync(file), { type: 'buffer' });
        console.log(browserName, title, dl.suggestedFilename(), wb.SheetNames);
        for (const n of wb.SheetNames) console.log(XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: ' | ' }));
    }
    await expect(page.locator('.share-menu')).toHaveCount(0);
    await shot('5-efter-excel');

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await shot('6-eksport');
    console.log('Eksport-siden:', (await page.locator('main').innerText()).replace(/\n+/g, ' / '));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Excel/ }).first().click()]);
    await dl.saveAs(resolve(OUT, 'klasse-' + dl.suggestedFilename()));
    console.log(browserName, 'klassefil', dl.suggestedFilename());
    await page.waitForTimeout(500);
    await shot('7-eksporteret');
    console.log(browserName, 'konsolfejl:', JSON.stringify(errors));
});
