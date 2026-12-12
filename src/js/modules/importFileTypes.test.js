// Importen tager imod .txt, .tsv og .ods (2.21 i den kritiske gennemgang 12/12 2026).
import { describe, it, expect } from 'vitest';
import { utils, write as writeWorkbook, read as readWorkbook } from '../../vendor/xlsx.mjs';
import { IMPORT_FILE, SHEET_EXTENSIONS, readClassText, sheetToImportCsv, XLSX_READ_OPTIONS } from './importData.js';
import { decodeTextFile } from './csv.js';

describe('filtyperne', () => {
    it('tager imod regneark, tekst og backup', () => {
        for (const name of ['a.xlsx', 'a.XLS', 'a.ods', 'a.csv', 'a.tsv', 'a.TXT', 'a.json']) {
            expect(IMPORT_FILE.test(name), name).toBe(true);
        }
        for (const name of ['a.pdf', 'a.docx', 'a.ods.zip', 'txt']) {
            expect(IMPORT_FILE.test(name), name).toBe(false);
        }
        expect('2bx.ods'.replace(IMPORT_FILE, '')).toBe('2bx');
    });

    it('.ods går ad regnearksvejen, .txt og .tsv ad tekstvejen', () => {
        expect(SHEET_EXTENSIONS).toContain('ods');
        expect(SHEET_EXTENSIONS).not.toContain('txt');
        expect(SHEET_EXTENSIONS).not.toContain('tsv');
    });

    it('Excels "Unicode-tekst" (.txt) bliver en klasse', () => {
        const text = 'Navn\tKøn\nSøren Ærø\tM\nÅse Bøgh\tK\n';
        // UTF-16 little-endian: hvert tegn er to bytes, den lave først.
        const bytes = [0xFF, 0xFE];
        for (const ch of text) bytes.push(ch.charCodeAt(0) & 0xFF, ch.charCodeAt(0) >> 8);
        const r = readClassText(decodeTextFile(new Uint8Array(bytes)).text, 'auto', 40);
        expect(r.data).toEqual([{ Navn: 'Søren Ærø', Køn: 'M' }, { Navn: 'Åse Bøgh', Køn: 'K' }]);
    });

    it('en .ods bliver en klasse', () => {
        const book = utils.book_new();
        utils.book_append_sheet(book, utils.aoa_to_sheet([['Navn', 'Køn'], ['Søren Ærø', 'M'], ['Åse Bøgh', 'K']]), 'Ark1');
        const back = readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'ods' }), XLSX_READ_OPTIONS);
        const r = readClassText(sheetToImportCsv(back.Sheets[back.SheetNames[0]], utils, 40), 'auto', 40);
        expect(r.data).toEqual([{ Navn: 'Søren Ærø', Køn: 'M' }, { Navn: 'Åse Bøgh', Køn: 'K' }]);
    });
});
