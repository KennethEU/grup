import { test, expect, Page, Download } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import * as XLSX from '../src/vendor/xlsx.mjs';
import { createClass, goToGroups, generateGroups } from '../e2e/helpers';

// Lærertur: dan grupper, meld én fraværende, Eksportér klassen som Excel,
// ret en karakter og tilføj en elev i filen, og importér filen igen
// (517. gennemsyn, 19/12 2026). Skriver hvad læreren ser ud; ikke en test
// med grænser. Til sidst gendannes grupperne i den nye klasse fra kolonnen
// "Stamgruppe" med "Eller gendan grupper du har brugt før".
//
// Set 19/12 (517.) i tre browsere: filen hedder "<klasse>.xlsx" i en zip,
// den nye klasse "2.b Samf (2)" med en blå note om navnet; "Til stede" og
// "Stamgruppe" bliver almindelige kolonner (434. i TODO.md venter på
// Kenneth). Gendan-vinduet vælger selv "Stamgruppe", siger "2 elever har en
// tom celle" (den fraværende og den nye) og markerer dem fraværende; de seks
// grupper kommer tilbage med de samme elever. Intet at rette.
//
//   E2E_BASE_URL=http://localhost:5291 npx playwright test --config tools/tur.config.ts tur-eksport-igen
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));

function paste(): string {
    const cols: string[] = C.columns;
    return [cols.join('\t'), ...C.rows.map((r: any) => cols.map(c => (r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
}

async function readDownload(download: Download): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

async function shot(page: Page, name: string) {
    await page.screenshot({ path: test.info().outputPath(name + '.png') });
}

test('Eksportér, ret i Excel, importér igen', async ({ page }) => {
    test.setTimeout(120000);
    await createClass(page, '2.b Samf', paste());
    await goToGroups(page);
    await generateGroups(page);
    const member = page.locator('.group-card').nth(0).locator('li').first();
    const absentName = (await member.locator('span').first().innerText()).trim();
    await member.click();
    await page.getByRole('button', { name: 'Meld fraværende' }).click();
    console.log('Fraværende:', absentName);

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await shot(page, '1-eksport');
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download Excel-filer/i }).click();
    const download = await pending;
    console.log('Filnavn:', download.suggestedFilename());
    const buf = await readDownload(download);
    let xlsxName = download.suggestedFilename();
    let xbuf = buf;
    if (xlsxName.endsWith('.zip')) {
        const zip = await JSZip.loadAsync(buf);
        const f = Object.values(zip.files).filter(x => !x.dir)[0];
        xlsxName = f.name; xbuf = await f.async('nodebuffer');
    }
    console.log('Excel-fil:', xlsxName);
    const wb = XLSX.read(xbuf, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    console.log('Ark:', wb.SheetNames, 'Kolonner:', JSON.stringify(aoa[0]));
    console.log('Række 1:', JSON.stringify(aoa[1]));
    console.log('Fraværendes række:', JSON.stringify(aoa.find(r => r[0] === absentName)));
    // Læreren retter en karakter og tilføjer en ny elev nederst.
    const kar = aoa[0].indexOf('Karakter');
    aoa[2][kar] = '12';
    const extra = aoa[0].map((c: string) => c === 'Navn' ? 'Ny Elevsen' : '');
    aoa.push(extra);
    const out = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(out, XLSX.utils.aoa_to_sheet(aoa), wb.SheetNames[0]);
    const edited = XLSX.write(out, { bookType: 'xlsx', type: 'buffer' });

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Importér', exact: true }).first().click().catch(() => page.getByText('Importér', { exact: true }).first().click());
    await shot(page, '2-import-side');
    const upload = page.getByRole('button', { name: 'Upload fil eller gendan backup' });
    if (await upload.count()) await upload.click();
    await page.locator('input[type="file"]').first().setInputFiles({
        name: xlsxName, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: edited,
    });
    await page.waitForTimeout(800);
    await shot(page, '3-fil-valgt');
    console.log('Efter valg:', (await page.locator('main').innerText()).slice(0, 1500));
    await page.getByRole('button', { name: /Importér filer/i }).click();
    await page.waitForTimeout(2500);
    await shot(page, '4-efter-import');
    console.log('Efter import:', (await page.locator('body').innerText()).slice(0, 2500));
    const heads = await page.locator('th').allInnerTexts();
    console.log('Overskrifter:', JSON.stringify(heads));
    const classes = await page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: any) => [c.name, c.filename, c.content?.columns]));
    console.log('Klasser:', JSON.stringify(classes));

    // Gendan grupperne fra kolonnen "Stamgruppe" i den nye klasse.
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');
    await shot(page, '5-grupper-tom');
    await page.getByRole('button', { name: /gendan grupper du har brugt før/i }).click();
    await page.waitForTimeout(800);
    await shot(page, '6-gendan');
    console.log('Gendan-vinduet:', (await page.getByRole('dialog').innerText()).slice(0, 2500));
    await page.getByRole('dialog').getByRole('button', { name: /^Gendan \d+ grupper$/ }).click();
    await page.waitForTimeout(1500);
    await shot(page, '7-gendannet');
    console.log('Efter gendan:', (await page.locator('main').innerText()).slice(0, 2500));
    const absent = await page.evaluate(() => (window as any).appDebug.state.currentClass.data.filter((r: any) => r._excluded).map((r: any) => r.Navn));
    console.log('Fraværende i ny klasse:', JSON.stringify(absent));
});
