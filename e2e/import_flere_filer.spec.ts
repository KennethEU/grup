import { test, expect, type Page } from '@playwright/test';
import * as XLSX from '../src/vendor/xlsx.mjs';

// En årgang lagt op som fire filer. Beskeden stod i filernes rækkefølge, så
// "3 rækker var skjult og kom alligevel med" i den tredje fil lå under de
// første to filers titellinjer og kunne ikke ses (612. gennemsyn).

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const FIRST = ['Anna', 'Bo', 'Cecilie', 'Dennis', 'Eva', 'Frej'];

/** Et regneark med en titel over listen og en tom kolonne. Opdigtede navne. */
function classFile(name: string, last: string, { hidden = 0, twins = false } = {}) {
    const students = FIRST.map((f, i) => [`${twins && i === 1 ? 'Anna' : f} ${last}`, '', i % 2 ? 'Dreng' : 'Pige']);
    const ws = XLSX.utils.aoa_to_sheet([[`Elevliste ${name}`], ['Navn', '', 'Køn'], ...students]);
    ws['!rows'] = [];
    for (let i = 0; i < hidden; i++) ws['!rows'][4 + i] = { hidden: true };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Ark1');
    return { name: `${name}.xlsx`, mimeType: XLSX_MIME, buffer: XLSX.write(wb, { bookType: 'xlsx', type: 'buffer', cellStyles: true }) };
}

async function importFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
    await page.goto('/');
    await expect(page.locator('#vue-modals')).toBeAttached();
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.locator('input[type=file]').setInputFiles(files);
    await page.getByRole('button', { name: 'Importér filer', exact: true }).click();
}

/** Hele teksten skal kunne ses, før læreren ruller: toContainText består også på skjult tekst. */
async function visibleText(page: Page) {
    return page.locator('.toast.info .toast-message').evaluate((el) => {
        const box = el.getBoundingClientRect();
        const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text;
        const range = document.createRange();
        let end = 0;
        for (let i = 0; i < node.length; i++) {
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const r = range.getBoundingClientRect();
            if (r.height && r.bottom > box.bottom + 1) break;
            end = i + 1;
        }
        return node.data.slice(0, end);
    });
}

test('fire filer på én gang: klasserne, der skal ses efter, kan læses uden at rulle', async ({ page }) => {
    await importFiles(page, [
        classFile('2a', 'Holm'), classFile('2b', 'Lund'),
        classFile('2c', 'Dam', { hidden: 3 }), classFile('2d', 'Krog', { twins: true }),
    ]);
    await expect(page.locator('.toast.success')).toHaveText(/4 klasser oprettet/);
    const info = page.locator('.toast.info .toast-message');
    await expect(info).toHaveCount(1);
    const seen = await visibleText(page);
    expect(seen).toContain('Se efter i 2 af de 4 klasser: 2c og 2d.');
    expect(seen).toContain('2c.xlsx: 3 rækker var skjult');
    // Intet er taget ud: titellinjerne står nederst.
    const text = (await info.textContent())!;
    expect(text.length).toBeGreaterThan(seen.length);
    expect(text.indexOf('2 elever hedder Anna Krog')).toBeLessThan(text.indexOf('"Elevliste 2a"'));
    for (const name of ['2a', '2b', '2c', '2d']) expect(text).toContain(`${name}.xlsx: Første linje ("Elevliste ${name}")`);
});

test('kun titellinjer: ingen "Se efter i"', async ({ page }) => {
    await importFiles(page, [classFile('2a', 'Holm'), classFile('2b', 'Lund')]);
    await expect(page.locator('.toast.info')).toContainText('"Elevliste 2a"');
    await expect(page.locator('.toast.info')).not.toContainText('Se efter');
});

test('to tomme filer og én god: grunden siges én gang, og noten om den gode står der', async ({ page }) => {
    const empty = (name: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from('') });
    await importFiles(page, [empty('x.csv'), classFile('2c', 'Dam', { hidden: 3 }), empty('y.csv')]);
    await expect(page.locator('.toast.error')).toContainText('1 oprettet, men 2 fejlede:');
    await expect(page.locator('.toast.error')).toContainText('x.csv og y.csv: Tom fil');
    await expect(page.locator('.toast.info')).toContainText('2c.xlsx: 3 rækker var skjult');
});
