import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as XLSX from '../src/vendor/xlsx.mjs';
import { gotoAppReady, goToGroups, generateGroups } from './helpers';

/**
 * En hel årgang i én liste (601. gennemsyn). Før hed alle på gruppekortene
 * "2a", når klassen stod før navnet, eller "Elev", når kun rækkerne fra
 * Lectios tabel var kopieret, og "2a" på sin egen linje blev en elev.
 * Opdigtede navne.
 */
const FIRST = ['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frederik', 'Gry', 'Hans', 'Ida', 'Jonas', 'Karla', 'Lars'];
const LAST = ['Holm', 'Juul', 'Krag', 'Lund', 'Møller', 'Nørgaard', 'Olsen', 'Prøve', 'Riis', 'Storm'];
const CLASSES = ['2a', '2b', '2c', '2d'];
const students = Array.from({ length: 120 }, (_, i) => ({
    name: `${FIRST[i % 12]} ${LAST[Math.floor(i / 12)]}`, class: CLASSES[Math.floor(i / 30)],
}));

async function paste(page, name: string, text: string) {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill(name);
    await page.locator('textarea:visible').first().fill(text);
}

test('klassen før navnet: 120 navne på gruppekortene, ikke "2a"', async ({ page }) => {
    await paste(page, 'Årgang', students.map(s => `${s.class}\t${s.name}`).join('\n'));
    await expect(page.locator('.paste-preview')).toContainText('120 elever');
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('tbody').getByText('Anna Holm')).toBeVisible({ timeout: 30000 });
    await goToGroups(page);
    await generateGroups(page);
    const cards = page.locator('.group-card:not(.group-list-leave-active)');
    await expect(cards.filter({ hasText: 'Lars Storm' })).toHaveCount(1);
    await expect(cards.filter({ hasText: /\b2a\b/ })).toHaveCount(0);
});

test('kun elevrækkerne fra Lectios tabel: 29 navne', async ({ page }) => {
    const lines = readFileSync(resolve(import.meta.dirname, '../testdata/lectio_laerere_og_elever.txt'), 'utf8').split('\n');
    const from = lines.findIndex(l => l.startsWith('Elev\t'));
    await paste(page, 'Lectio rækker', lines.slice(from).join('\n'));
    await expect(page.locator('.lectio-badge')).toContainText('Lectio-liste genkendt: 29 elever');
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('tbody').getByText('Adam Karim Haddad')).toBeVisible({ timeout: 30000 });
});

test('Excel-fil med "2a", "2b" … over hver klasse: 120 elever, og beskeden siger det', async ({ page }) => {
    const rows = [['Navn', 'Point'], ...CLASSES.flatMap(k =>
        [[k], ...students.filter(s => s.class === k).map((s, i) => [s.name, i % 13])])];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Elever');
    await page.goto('/');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({
        name: 'aargang.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await expect(page.locator('tbody').getByText('Anna Holm')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.toast.info:not(.toast-leave-active)')).toContainText('er sat ind i kolonnen "Klasse"');
    const rows120 = await page.evaluate(() => (window as any).appDebug.state.currentClass.data.map((r: any) => [r.Navn, r.Klasse]));
    // 601. (Kenneths ja 25/12 2026): klassen står ud for hver elev.
    expect(rows120).toEqual(students.map(s => [s.name, s.class]));
    await expect(page.locator('th').filter({ hasText: 'Klasse' })).toBeVisible();
});

test('indsat liste med "2a" og "2b" over eleverne: udsnittet viser kolonnen Klasse, og Fordel kan bruge den', async ({ page }) => {
    await paste(page, 'To klasser', CLASSES.slice(0, 2).flatMap(k => [k, ...students.filter(s => s.class === k).slice(0, 12).map(s => s.name)]).join('\n'));
    const preview = page.locator('.paste-preview');
    await expect(preview).toContainText('24 elever');
    await expect(preview.locator('th')).toHaveText(['Navn', 'Klasse']);
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('tbody').getByText('Anna Holm')).toBeVisible({ timeout: 30000 });
    await page.evaluate(() => { (window as any).appDebug.state.currentClass.rules = [{ type: 'distribute', column: 'Klasse' }]; });
    await goToGroups(page);
    await generateGroups(page);
    const perGroup = await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        return s.storedStandardGroups.map((g: any) => g.members.map((m: any) => s.currentClass.data.find((r: any) => r._rowId === String(m?.id ?? m)).Klasse))
            .map((c: string[]) => Math.abs(c.filter(k => k === '2a').length - c.filter(k => k === '2b').length));
    });
    expect(Math.max(...perGroup)).toBeLessThanOrEqual(1);
});

// 607. (Kenneths ja 25/12 2026): et navn på begge hold spærrede for hele listen.
test('Erstat elevlisten: samme navn på to hold kendes på Klasse, og udsnittet siger hvem', async ({ page }) => {
    const both = (list: string[][]) => 'Navn\tKlasse\n' + list.map(r => r.join('\t')).join('\n');
    await paste(page, 'To hold', both([['Emil Prøve', '2a'], ['Anna Holm', '2a'], ['Emil Prøve', '2b'], ['Bo Juul', '2b']]));
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('tbody').getByText('Anna Holm')).toBeVisible({ timeout: 30000 });
    const ids = () => page.evaluate(() => Object.fromEntries((window as any).appDebug.state.currentClass.data.map((r: any) => [`${r.Navn} ${r.Klasse}`, r._rowId])));
    const before = await ids();
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten/ }).check();
    // Holdet passer ikke: så er navnet i tvivl som før.
    await page.locator('textarea:visible').first().fill(both([['Emil Prøve', '2b'], ['Emil Prøve', '2c'], ['Anna Holm', '2a']]));
    await expect(page.locator('.replace-preview__ambiguous')).toContainText('Emil Prøve');
    await expect(page.locator('.replace-preview__by-hold')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Erstat/ })).toBeDisabled();
    await page.locator('textarea:visible').first().fill(both([['Emil Prøve', '2b'], ['Emil Prøve', '2a'], ['Anna Holm', '2a'], ['Clara Krag', '2b']]));
    await expect(page.locator('.replace-preview__by-hold')).toContainText('Kendt på "Klasse": Emil Prøve (2a), Emil Prøve (2b).');
    await page.getByRole('button', { name: /^Erstat/ }).click();
    await expect.poll(async () => Object.keys(await ids()).sort()).toEqual(['Anna Holm 2a', 'Clara Krag 2b', 'Emil Prøve 2a', 'Emil Prøve 2b']);
    const after = await ids();
    for (const key of ['Emil Prøve 2a', 'Emil Prøve 2b', 'Anna Holm 2a']) expect(after[key]).toBe(before[key]);
});

// En klasse fra før 601. har "2a" i Navn og navnene i "Info 1" (valgt under
// Vis). Den samme slags liste skal stadig genkende eleverne.
test('Erstat elevlisten: en gammel klasse med navnene i "Info 1" genkendes', async ({ page }) => {
    const old = students.slice(0, 60);
    await paste(page, 'Gammel klasse', 'Navn\tInfo 1\n' + old.map(s => `${s.class}\t${s.name}`).join('\n'));
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('tbody').getByText('Anna Holm')).toBeVisible({ timeout: 30000 });
    await page.evaluate(() => { (window as any).appDebug.state.displayColumn = 'Info 1'; });
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    const next = [...old.slice(0, 59), { name: 'Sofie Ny', class: '2b' }];
    await page.locator('textarea:visible').first().fill(next.map(s => `${s.class}\t${s.name}`).join('\n'));
    await page.getByRole('radio', { name: /Erstat elevlisten/ }).check();
    const preview = page.locator('.paste-preview');
    await expect(preview).toContainText('listens kolonne nr. 2');
    await expect(preview).toContainText('Sofie Ny');
    await page.getByRole('button', { name: /^Erstat/ }).click();
    await expect.poll(() => page.evaluate(() => {
        const d = (window as any).appDebug.state.currentClass.data;
        return [d.length, d[0]['Info 1'], d[59].Navn, d[59]['Info 1']];
    })).toEqual([60, 'Anna Holm', '2b', 'Sofie Ny']);
});

// 603. gennemsyn: ét ark pr. klasse. Før hed klasserne "Årgang 2026",
// "Årgang 2026 (2)" …, så læreren ikke kunne se, hvem der var 2b.
async function importSheet(page, sheet: string, typedName?: string) {
    const wb = XLSX.utils.book_new();
    for (const k of [...CLASSES, 'Elever']) {
        const rows = students.filter(s => k === 'Elever' || s.class === k).map(s => [s.name]);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Navn'], ...rows]), k);
    }
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({
        name: 'Årgang 2026.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }),
    });
    if (typedName) await page.getByLabel(/Klassens navn/).fill(typedName);
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await page.getByRole('checkbox', { name: sheet, exact: true }).check();
    await page.getByRole('button', { name: 'Importér dette ark' }).click();
}
const openClassName = (page) => page.evaluate(() => {
    const c = (window as any).appDebug.state.currentClass;
    return c ? [c.name, c.data.length] : null;
});

test('Excel-fil med ét ark pr. klasse: klassen får arkets navn', async ({ page }) => {
    await gotoAppReady(page);
    await importSheet(page, '2b');
    await expect.poll(() => openClassName(page)).toEqual(['2b', 30]);
    await expect(page.locator('.toast.info').last()).toContainText('klassen har navn efter arket');
    await importSheet(page, '2c');
    await expect.poll(() => openClassName(page)).toEqual(['2c', 30]);
    // Samme ark igen: et tal bag navnet, som ved alle andre klasser.
    await importSheet(page, '2b');
    await expect.poll(() => openClassName(page)).toEqual(['2b (2)', 30]);
    // Lærerens eget navn går forud, og "Elever" siger mindre end filnavnet.
    await importSheet(page, '2d', 'Mit hold');
    await expect.poll(() => openClassName(page)).toEqual(['Mit hold', 30]);
    await importSheet(page, 'Elever');
    await expect.poll(() => openClassName(page)).toEqual(['Årgang 2026', 120]);
});

// 603. (Kenneths ja 25/12 2026): hele årgangen på én gang.
test('flere ark valgt: hvert ark bliver sin egen klasse', async ({ page }) => {
    await gotoAppReady(page);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Skolen'], ['Kontakt: kontoret']]), 'Forside');
    for (const k of CLASSES) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Navn'], ...students.filter(s => s.class === k).map(s => [s.name])]), k);
    }
    // For stort til en klasse: det må ikke tage de andre med sig.
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Navn'], ...Array.from({ length: 700 }, (_, i) => [`Elev x${i}`])]), 'Hele skolen');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type="file"]').setInputFiles({
        name: 'Årgang 2026.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.getByRole('checkbox')).toHaveCount(6);
    for (const box of await dialog.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
    await expect(dialog.getByRole('button', { name: /^Importér/ })).toBeDisabled();
    // Fluebenene sættes i en anden rækkefølge end filens.
    for (const k of ['2c', 'Hele skolen', '2a', '2b']) await dialog.getByRole('checkbox', { name: k, exact: true }).check();
    await dialog.getByRole('button', { name: 'Importér 4 ark' }).click();
    await expect.poll(() => openClassName(page)).toEqual(['2c', 30]);
    await expect(page.locator('.toast.info').last()).toContainText('3 ark blev til hver sin klasse: 2a, 2b og 2c. De 2 andre ark i filen blev ikke rørt.');
    await expect(page.locator('.toast.error').last()).toContainText('Årgang 2026.xlsx, arket "Hele skolen": Arket har 701 rækker');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: any) => c.name));
    expect(stored).toEqual(expect.arrayContaining(['2a', '2b', '2c']));
    expect(stored).toHaveLength(3);
});
