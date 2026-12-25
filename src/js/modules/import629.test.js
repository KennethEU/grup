// 629. gennemsyn (24/12 2026): kolonnenavne med kolon eller linjeskift,
// sumlinjer med en fejl, og skilletegn til sidst på linjen.
import { describe, it, expect } from 'vitest';
import * as XLSX from '../../vendor/xlsx.mjs';
import { readClassText, sheetToImport } from './importData.js';
import { planReplaceList } from './replaceList.js';
import { pickDisplayColumn } from './students.js';

const read = (text) => readClassText(text, 'auto', 500);
const firstCells = (r) => r.data.map(row => row[r.headers[0]]);
const STUDENTS = 'Anna Holm\tPige\nBo Lund\tDreng\nCai Berg\tPige';
const NAMES = ['Anna Holm', 'Bo Lund', 'Cai Berg'];

describe('kolonnenavne, som de er skrevet i rigtige ark', () => {
    it.each([
        ['kolon', 'Navn:\tKøn:'],
        ['stjerne', 'Navn *\tKøn'],
        ['linjeskift i cellen', '"Elevens\nnavn"\tKøn'],
        ['antal i parentes', 'Elever (3)\t'],
        ['navn på elev', 'Navn på elev\tHvad'],
    ])('%s: linjen er ikke en elev', (_label, header) => {
        const r = read(`${header}\n${STUDENTS}`);
        expect(r.usedHeaders).toBe(true);
        expect(firstCells(r)).toEqual(NAMES);
    });

    it('kolonnen beholder det navn, der står i filen', () => {
        expect(read(`Navn:\tKøn:\n${STUDENTS}`).headers).toEqual(['Navn:', 'Køn:']);
    });

    it('navnet findes også, når det ikke står først', () => {
        const r = read('Klasse:\tNavn:\n2a\tAnna Holm\n2a\tBo Lund\n2b\tCai Berg');
        expect(pickDisplayColumn(r.headers, r.data)).toBe('Navn:');
    });

    it('"Elever:" over kolonnenavnene er stadig en titel', () => {
        const r = read(`Elever:\nNavn\tKøn\n${STUDENTS}`);
        expect(r.headers).toEqual(['Navn', 'Køn']);
        expect(firstCells(r)).toEqual(NAMES);
    });

    it('"Elever (3)" over kolonnenavnene er stadig en titel', () => {
        const r = read(`Elever (3)\nNavn\tKøn\n${STUDENTS}`);
        expect(r.headers).toEqual(['Navn', 'Køn']);
        expect(firstCells(r)).toEqual(NAMES);
    });

    it('en rigtig elev forsvinder ikke', () => {
        // "Elev (ny)" er en bemærkning, og "Student:" går igen nedenunder.
        expect(read('Anna Holm\tElev (ny)\nBo Lund\t\nCai Berg\t').data).toHaveLength(3);
        expect(read('Anna Holm\tStudent:\nBo Lund\tStudent\nCai Berg\tKursist').data).toHaveLength(3);
    });

    it('Erstat elevlisten kender eleverne på "Navn:"', () => {
        const rows = NAMES.map((Navn, i) => ({ Navn, _rowId: `r${i}` }));
        const plan = planReplaceList(rows, ['Navn'], read('Nr:\tNavn:\n1\tAnna Holm\n2\tBo Lund\n3\tDan Moe'), 'Navn');
        expect(plan.kept.map(r => r.Navn)).toEqual(['Anna Holm', 'Bo Lund']);
        expect(plan.added).toHaveLength(1);
        expect(plan.removed.map(r => r.Navn)).toEqual(['Cai Berg']);
    });
});

describe('en sumlinje med en fejl', () => {
    it.each(['#DIVISION/0!', '#DIV/0!', '#I/T', '#NAVN?'])('indsat tekst: "Gennemsnit  %s" er ikke en elev', (error) => {
        const r = read(`Navn\tKarakter\nAnna Holm\t\nBo Lund\t\nCai Berg\t7\nGennemsnit\t${error}`);
        expect(firstCells(r)).toEqual(NAMES);
    });

    it('fra en Excel-fil: linjen springes over, og fejlen tælles ikke', () => {
        const sheet = XLSX.utils.aoa_to_sheet([['Navn', 'Karakter'], ...NAMES.map(n => [n, 7]), ['Gennemsnit', 0]]);
        sheet.B5 = { t: 'e', v: 0x07, w: '#DIV/0!' };
        const imported = sheetToImport(sheet, XLSX.utils, 500);
        expect(imported.errorCells).toBe(0);
        expect(firstCells(read(imported.csv))).toEqual(NAMES);
    });

    it('fra en Excel-fil: en elevs fejlcelle bliver stadig tom og tælles', () => {
        const sheet = XLSX.utils.aoa_to_sheet([['Navn', 'Karakter'], ...NAMES.map(n => [n, 7])]);
        sheet.B4 = { t: 'e', v: 0x07, w: '#DIV/0!' };
        const imported = sheetToImport(sheet, XLSX.utils, 500);
        expect(imported.errorCells).toBe(1);
        expect(read(imported.csv).data[2]).toEqual({ Navn: 'Cai Berg', Karakter: '' });
    });

    it('en elev med en fejl i cellen bliver stående', () => {
        expect(read('Navn\tKarakter\nAnna Holm\t7\nBo Lund\t4\nSum Jensen\t#I/T').data).toHaveLength(3);
    });
});

describe('advarslen om for mange kolonner', () => {
    const WARNING = 'flere kolonner end overskrifterne';
    it('kommer ikke, når linjerne bare slutter med et skilletegn', () => {
        const r = read('Navn;Køn\nAnna Holm;Pige;\nBo Lund;Dreng;');
        expect(r.warnings.join(' ')).not.toContain(WARNING);
    });
    it('kommer stadig, når en karakter er delt ved kommaet', () => {
        const r = read('Navn,Karakter\nAnna Holm,7,5\nBo Lund,4');
        expect(r.warnings.join(' ')).toContain(WARNING);
    });
});
