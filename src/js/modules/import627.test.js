// 627. gennemsyn: fire steder, hvor importen gav læreren noget andet, end hun
// så i Excel, uden et ord.
import { describe, it, expect } from 'vitest';
import * as XLSX from '../../vendor/xlsx.mjs';
import { readClassText, readSheetFile, sheetToImport, usesDate1904, cellText } from './importData.js';
import {
    HEADER_WORDS, FULL_NAME_HEADERS, FIRST_NAME_HEADERS, MIDDLE_NAME_HEADERS, LAST_NAME_HEADERS,
} from './headerWords.js';

const PERCENT = 'Anna Holm\t3,5%\nBo Lund\t4,1%\nCe Berg\t0%\nDan Friis\t12,5%';
const names = (r) => r.data.map(row => row[r.headers[0]]);

describe('kolonnenavne til navnet er altid kendte', () => {
    it('hvert ord for en navnekolonne står også i HEADER_WORDS', () => {
        for (const words of [FULL_NAME_HEADERS, FIRST_NAME_HEADERS, MIDDLE_NAME_HEADERS, LAST_NAME_HEADERS]) {
            for (const word of words) expect(HEADER_WORDS.has(word), word).toBe(true);
        }
    });

    it('"Elevens navn" bliver ikke en elev', () => {
        const r = readClassText('Elevens navn\tFravær\n' + PERCENT, 'auto', 500);
        expect(r.headers).toEqual(['Elevens navn', 'Fravær']);
        expect(names(r)).toEqual(['Anna Holm', 'Bo Lund', 'Ce Berg', 'Dan Friis']);
        expect(names(readClassText('Elevens navn\nAnna Holm\nBo Lund\nCe Berg', 'auto', 500))).toEqual(['Anna Holm', 'Bo Lund', 'Ce Berg']);
    });

    it('"Firstname, Lastname" med komma giver to kolonner', () => {
        const r = readClassText('Firstname, Lastname\nAnna, Holm\nBo, Lund\nCe, Berg\nDan, Friis\nEa, Krog', 'auto', 500);
        expect(r.headers).toEqual(['Firstname', 'Lastname']);
        expect(names(r)).toEqual(['Anna', 'Bo', 'Ce', 'Dan', 'Ea']);
    });
});

describe('sumlinje med procent', () => {
    it.each(['5,0%', '5,0 %', '5%'])('"Gennemsnit  %s" er ikke en elev', (value) => {
        const r = readClassText(`Navn\tFravær\n${PERCENT}\nGennemsnit\t${value}`, 'auto', 500);
        expect(names(r)).toEqual(['Anna Holm', 'Bo Lund', 'Ce Berg', 'Dan Friis']);
        expect(r.warnings.join(' ')).toContain('Sidste linje ("Gennemsnit") er sprunget over');
        // Cellerne røres ikke: procenter er stadig tekst for reglerne (495.).
        expect(r.data[0]['Fravær']).toBe('3,5%');
    });

    it('en elev, der hedder Total og har et køn, bliver', () => {
        const r = readClassText('Navn\tKøn\tFravær\nAnna Holm\tK\t3%\nBo Lund\tM\t4%\nTotal\tM\t5%', 'auto', 500);
        expect(names(r)).toEqual(['Anna Holm', 'Bo Lund', 'Total']);
    });
});

describe('sandt/falsk og timer fra et regneark', () => {
    function importBook(bookType, date1904 = false) {
        const sheet = XLSX.utils.aoa_to_sheet([
            ['Navn', 'Afleveret', 'Timer', 'Mødt', 'Tid', 'Tekst'],
            ['Anna Holm', true, 0, 0, 0, 'TRUE'],
            ['Bo Lund', false, 0, 0, 0, 'x'],
            ['Ce Berg', true, 0, 0, 0, 'y'],
        ]);
        const put = (col, values, z) => values.forEach((v, i) => { sheet[`${col}${i + 2}`] = { t: 'n', v, z }; });
        put('C', [0.25, 1.25, 5], '[h]:mm');
        put('D', [0.25, 1.25, 0.354166666666667], 'hh:mm');
        put('E', [39462.999999999, 39462.25, 39462], 'dd-mm-yyyy hh:mm');
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, sheet, 'Ark1');
        if (date1904) book.Workbook = { WBProps: { date1904: true } };
        const { wb } = readSheetFile(XLSX.write(book, { type: 'array', bookType }), XLSX);
        const { csv } = sheetToImport(wb.Sheets.Ark1, XLSX.utils, 500, usesDate1904(wb));
        const { data } = readClassText(csv, 'auto', 500);
        return (column) => data.map(r => r[column]);
    }

    it.each(['xlsx', 'biff8', 'ods'])('%s: som i en dansk Excel', (bookType) => {
        const col = importBook(bookType);
        expect(col('Afleveret')).toEqual(['SAND', 'FALSK', 'SAND']);
        expect(col('Tekst')[0]).toBe('TRUE'); // ren tekst røres ikke
        expect(col('Timer')).toEqual(['06:00', '30:00', '120:00']);
        expect(col('Mødt')).toEqual(['06:00', '06:00', '08:30']);
        expect(col('Tid')).toEqual(['16-01-2008', '15-01-2008 06:00', '15-01-2008']);
    });

    it('timer flyttes ikke fire år, når arbejdsbogen tæller fra 1904', () => {
        expect(importBook('xlsx', true)('Timer')).toEqual(['06:00', '30:00', '120:00']);
        const hours = { t: 'n', v: 1.25, z: '[h]:mm', w: '30:00' };
        expect(cellText(hours, true)).toBe('30:00');
        expect(cellText({ t: 'n', v: 38000, z: 'dd-mm-yyyy' }, true)).toBe('15-01-2008');
    });

    it('farver i formatet er ikke en dag eller en time', () => {
        expect(cellText({ t: 'n', v: 1.25, z: '[Red]h:mm', w: '6:00' })).toBe('06:00');
        expect(cellText({ t: 'n', v: 39462.25, z: '[White]dd-mm-yyyy', w: '15-01-2008' })).toBe('15-01-2008');
    });

    it('minutter og sekunder, negative timer og en måned alene', () => {
        expect(cellText({ t: 'n', v: 1.01, z: 'mm:ss', w: '14:24' })).toBe('14:24');
        expect(cellText({ t: 'n', v: -0.25, z: '[h]:mm', w: '-6:00' })).toBe('-6:00');
        expect(cellText({ t: 'n', v: 39462, z: 'mmm', w: 'Jan' })).toBe('15-01-2008');
    });
});
