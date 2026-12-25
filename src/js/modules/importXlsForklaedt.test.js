// En fil, der hedder .xls, men er en HTML-tabel eller en CSV (618. gennemsyn).
// Mange systemers "Eksportér til Excel" laver sådan en. SheetJS læste cellerne
// med amerikanske regler: "7,5" blev til 75 uden et ord. Navnene er opdigtede.
import { describe, it, expect, vi } from 'vitest';
import * as XLSX from '../../vendor/xlsx.mjs';
import { readClassText, readSheetFile, sheetToImport, usesDate1904, cellText } from './importData.js';

const utf8 = (text) => new TextEncoder().encode(text).buffer;
// Tekst som windows-1252: æ, ø og å er én byte hver, samme tal som i Unicode.
const ansi = (text) => Uint8Array.from(text, ch => ch.charCodeAt(0)).buffer;

// Samme vej som importExcelOrCsv i ImportSection.vue.
function importFile(buffer) {
    const { wb, text } = readSheetFile(buffer, XLSX);
    const csv = wb ? sheetToImport(wb.Sheets[wb.SheetNames[0]], XLSX.utils, 500, usesDate1904(wb)).csv : text;
    return readClassText(csv, 'auto', 500).data;
}

const EXPECTED = [
    { Navn: 'Søren Åby', Snit: '7,5', Dato: '05-01-2008', Nr: '02' },
    { Navn: 'Bo Ærø', Snit: '10,25', Dato: '15-01-2008', Nr: '3-4' },
    { Navn: 'Ida Krog', Snit: '4', Dato: '31-12-2008', Nr: '11' },
];
const rows = [Object.keys(EXPECTED[0]), ...EXPECTED.map(r => Object.values(r))];
const table = `<table border="1">${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('\n')}</table>`;

describe('en .xls, der er noget andet', () => {
    it('HTML-tabel: tal, datoer og æøå står som i tabellen', () => {
        expect(importFile(utf8(`<html><head><meta charset="utf-8"></head><body>${table}</body></html>`))).toEqual(EXPECTED);
        expect(importFile(utf8(`\uFEFF\r\n${table}`))).toEqual(EXPECTED);
    });

    it('XHTML, der starter med <?xml …?>', () => {
        expect(importFile(utf8(`<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html><body><p>Hold</p>${table}</body></html>`))).toEqual(EXPECTED);
    });

    it('en CSV med kolonnerne "ID;Personnavn" er ikke en SYLK-fil', () => {
        expect(importFile(utf8('ID;Personnavn;Snit\n1;Søren Åby;7,5\n2;Bo Ærø;10,2\n3;Ida Krog;4,5')))
            .toEqual([{ ID: '1', Personnavn: 'Søren Åby', Snit: '7,5' }, { ID: '2', Personnavn: 'Bo Ærø', Snit: '10,2' }, { ID: '3', Personnavn: 'Ida Krog', Snit: '4,5' }]);
    });

    it('HTML-tabel i Windows-tegnsæt', () => {
        expect(importFile(ansi(`<html><meta charset="windows-1252">${table}</html>`))).toEqual(EXPECTED);
        expect(importFile(ansi(table))).toEqual(EXPECTED);
    });

    it('CSV med semikolon og tekst med tabulator læses som en .csv', () => {
        expect(importFile(utf8(rows.map(r => r.join(';')).join('\r\n')))).toEqual(EXPECTED);
        expect(importFile(ansi(rows.map(r => r.join('\t')).join('\r\n')))).toEqual(EXPECTED);
        // "TABEL" ligner DIF-formatets "TABLE", men er en almindelig liste.
        expect(importFile(utf8('TABEL;Snit\nAnna;7,5\nBo;4,5\nIda;2,5')).map(r => r.Snit)).toEqual(['7,5', '4,5', '2,5']);
    });
});

describe('rigtige regneark læses som før', () => {
    const book = (date1904 = false) => {
        const sheet = XLSX.utils.aoa_to_sheet([['Navn', 'Snit', 'Dato'], ['Søren Åby', 7.5, 38000], ['Bo Ærø', 10.25, 38001], ['Ida Krog', 4, 38002]]);
        for (const r of [2, 3, 4]) sheet[`C${r}`].z = 'dd-mm-yyyy';
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, sheet, 'Ark1');
        if (date1904) wb.Workbook = { WBProps: { date1904: true } };
        return wb;
    };
    const written = (bookType, date1904) => XLSX.write(book(date1904), { type: 'array', bookType });

    it.each(['xlsx', 'biff8', 'biff5', 'biff2', 'xlml', 'ods', 'sylk', 'dif'])('%s er et regneark og ikke tekst', (bookType) => {
        const data = importFile(written(bookType));
        expect(data.map(r => r.Snit)).toEqual(['7,5', '10,25', '4']);
        // De ældste formater kan ikke skrive æøå fra testen.
        if (!['biff5', 'biff2', 'sylk', 'dif'].includes(bookType)) expect(data[0].Navn).toBe('Søren Åby');
    });

    it('datoer, der tælles fra 1904 (gammel Excel til Mac)', () => {
        for (const bookType of ['xlsx', 'ods', 'biff8', 'xlml']) {
            expect(importFile(written(bookType, false))[0].Dato, bookType).toBe('14-01-2004');
            expect(importFile(written(bookType, true))[0].Dato, bookType).toBe('15-01-2008');
        }
        // Et klokkeslæt er det samme i begge.
        expect(cellText({ t: 'n', v: 0.5, z: 'hh:mm' }, true)).toBe('12:00');
    });
});

describe('en fil, der ikke kan læses, giver en dansk begrundelse', () => {
    const errorOf = (buffer) => {
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        try { readSheetFile(buffer, XLSX); return null; } catch (e) { return e.message; } finally { quiet.mockRestore(); }
    };

    it('med adgangskode', () => {
        // Excel pakker en låst .xlsx ind i en gammel beholder med to strømme.
        const cfb = XLSX.CFB.utils.cfb_new();
        // Version 4.4 med flaget "ekstern" (0x10): nok til, at SheetJS ser låsen.
        XLSX.CFB.utils.cfb_add(cfb, '/EncryptionInfo', new Uint8Array([4, 0, 4, 0, 0x40, 0, 0, 0, 60, 62]));
        XLSX.CFB.utils.cfb_add(cfb, '/EncryptedPackage', new Uint8Array(64));
        const bytes = new Uint8Array(XLSX.CFB.write(cfb, { type: 'array' }));
        expect(errorOf(bytes.buffer)).toMatch(/fjern adgangskoden/);
        expect(errorOf(bytes.buffer)).not.toMatch(/password|encrypt/i);
    });

    it('beskadiget', () => {
        expect(errorOf(utf8('PK\x03\x04garbage'))).toMatch(/kunne ikke læses som et regneark/);
        expect(errorOf(utf8('<html><body>Log ind</body></html>'))).toMatch(/kunne ikke læses som et regneark/);
    });
});
