// Excel-tal læses ud fra værdien, ikke formatet (2.5 i den kritiske gennemgang 12/12 2026).
// Testene bygger en rigtig .xlsx (og .ods) med SheetJS og læser den tilbage,
// præcis som importen gør.
import { describe, it, expect } from 'vitest';
import { utils, read as readWorkbook, write as writeWorkbook } from '../../vendor/xlsx.mjs';
import { readClassText, sheetToImportCsv, XLSX_READ_OPTIONS, cellText, isDateFormat } from './importData.js';
import { cellNumber } from './cells.js';

// Et ark med de formater, der gik galt, og dem, der skal blive.
function buildSheet() {
    const sheet = utils.aoa_to_sheet([
        ['Navn', 'Fødselsdag', 'Fremmøde', 'Point', 'Nr', 'Kode', 'Dobbelt', 'Snit', 'Sum'],
        ['Anna Holm', new Date(2008, 0, 15), 0.125, 1250, 2, '02', 0, 7.5, 0],
        ['Bo Dahl', new Date(2007, 11, 1), 0.9, 12500, 11, '07', 0, 10.25, 0],
        ['Carl Krog', new Date(2008, 4, 2), 1, 980, 3, '10', 0, 4, 0],
    ]);
    for (const r of [2, 3, 4]) {
        sheet[`C${r}`].z = '0%';
        sheet[`D${r}`].z = '#,##0';
        sheet[`E${r}`].z = '00';
        sheet[`H${r}`].z = '0.0';
        // Formler med deres gemte resultat. 0,1 + 0,2 giver regnestøj i JavaScript og Excel.
        sheet[`G${r}`] = { t: 'n', f: `D${r}*2`, v: sheet[`D${r}`].v * 2, z: '#,##0' };
        sheet[`I${r}`] = { t: 'n', f: '0.1+0.2', v: 0.1 + 0.2 };
    }
    return sheet;
}

function roundTrip(bookType) {
    const book = utils.book_new();
    utils.book_append_sheet(book, buildSheet(), 'Ark1');
    const back = readWorkbook(writeWorkbook(book, { type: 'array', bookType }), XLSX_READ_OPTIONS);
    const sheet = back.Sheets[back.SheetNames[0]];
    return readClassText(sheetToImportCsv(sheet, utils, 500), 'auto', 500);
}

describe.each(['xlsx', 'ods'])('en rigtig .%s med talformater', (bookType) => {
    const r = roundTrip(bookType);
    const col = (name) => r.data.map(d => d[name]);

    it('kolonnenavnene og eleverne er læst', () => {
        expect(r.headers).toEqual(['Navn', 'Fødselsdag', 'Fremmøde', 'Point', 'Nr', 'Kode', 'Dobbelt', 'Snit', 'Sum']);
        expect(col('Navn')).toEqual(['Anna Holm', 'Bo Dahl', 'Carl Krog']);
    });

    it('tusindtalsformat: 1250 er 1250, ikke 1,25', () => {
        expect(col('Point').map(cellNumber)).toEqual([1250, 12500, 980]);
        expect(col('Dobbelt').map(cellNumber)).toEqual([2500, 25000, 1960]);
    });

    it('procent: 0,125 er tallet 0,125, ikke teksten "13%"', () => {
        expect(col('Fremmøde')).toEqual(['0,125', '0,9', '1']);
        expect(col('Fremmøde').map(cellNumber)).toEqual([0.125, 0.9, 1]);
    });

    it('decimaltal får dansk komma, og en formel giver sit resultat uden regnestøj', () => {
        expect(col('Snit')).toEqual(['7,5', '10,25', '4']);
        expect(col('Sum')).toEqual(['0,3', '0,3', '0,3']);
        expect(col('Sum').map(cellNumber)).toEqual([0.3, 0.3, 0.3]);
    });

    it('datoer bliver danske', () => {
        expect(col('Fødselsdag')).toEqual(['15-01-2008', '01-12-2007', '02-05-2008']);
    });

    it('foranstillede nuller bliver: tekst "02" og tallet 2 med formatet "00"', () => {
        expect(col('Kode')).toEqual(['02', '07', '10']);
        // .ods gemmer ikke formatets tekst, så dér er tallet 2 bare "2".
        expect(col('Nr')).toEqual(bookType === 'xlsx' ? ['02', '11', '03'] : ['2', '11', '3']);
    });
});

describe('cellText og isDateFormat', () => {
    it('foranstillede nuller fra formatet "00" bliver', () => {
        // Kun .xlsx skriver formatets tekst ("02"); .ods giver "2".
        expect(cellText({ t: 'n', v: 2, z: '00', w: '02' })).toBe('02');
        expect(cellText({ t: 'n', v: 2, z: '00', w: '2' })).toBe('2');
    });

    it('tal skrives ud fra værdien med dansk komma', () => {
        expect(cellText({ t: 'n', v: 1250, z: '#,##0', w: '1,250' })).toBe('1250');
        expect(cellText({ t: 'n', v: 0.125, z: '0%', w: '13%' })).toBe('0,125');
        expect(cellText({ t: 'n', v: -2.5 })).toBe('-2,5');
        expect(cellText({ t: 'n', v: 1e21, w: '1E+21' })).toBe('1E+21');
    });

    it('datoer og klokkeslæt', () => {
        expect(cellText({ t: 'n', v: 39462, z: 'm/d/yy', w: '1/15/08' })).toBe('15-01-2008');
        expect(cellText({ t: 'n', v: 0.5, z: 'hh":"mm', w: '0.5' })).toBe('12:00');
        expect(cellText({ t: 'n', v: 39462.25, z: 'dd-mm-yyyy hh:mm' })).toBe('15-01-2008 06:00');
    });

    it('isDateFormat', () => {
        for (const f of ['m/d/yy', 'dd-mm-yyyy', 'd. mmm yyyy', 'hh:mm', '[h]:mm', 'mmm"/"d"/"yy']) {
            expect(isDateFormat(f)).toBe(true);
        }
        for (const f of ['General', '#,##0', '0%', '0.0', '00', '"kr" #,##0', '[Red]0.00', '[$-406]#,##0', undefined]) {
            expect(isDateFormat(f)).toBe(false);
        }
    });
});
