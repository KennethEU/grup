// Fund fra den grundige gennemgang 22/12 2026 (docs/gennemgang-2026-12.md).
// Hver test var rød før rettelsen. Alle navne er opdigtede.
import { describe, it, expect } from 'vitest';
import * as XLSX from '../../vendor/xlsx.mjs';
import { readClassText, sheetToImport, XLSX_READ_OPTIONS } from './importData.js';
import { pickDisplayColumn } from './students.js';
import { groupsHaveUnknownMembers } from './storage.js';
import { valueKey } from './cells.js';

const NAMES = ['Asta Prøve', 'Birk Prøve', 'Clara Prøve', 'David Prøve', 'Ella Prøve', 'Falk Prøve'];
const read = (text) => readClassText(text, 'auto', 500);
const onCards = (r) => r.data.map(d => d[pickDisplayColumn(r.headers, r.data)]);
/** Arket skrevet som en rigtig .xlsx og læst igen, som appen gør det. */
const viaFile = (sheet) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Ark1');
    const back = XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), XLSX_READ_OPTIONS);
    return sheetToImport(back.Sheets.Ark1, XLSX.utils, 500);
};

describe('nummereret liste uden kolonnenavne', () => {
    it('gruppekortene viser navnene, ikke numrene', () => {
        const r = read(NAMES.map((n, i) => `${i + 1}\t${n}\t${i % 2 ? 'Dreng' : 'Pige'}`).join('\n'));
        expect(r.headers).toEqual(['Nr', 'Navn', 'Info 1']);
        expect(onCards(r)).toEqual(NAMES);
    });
    it('en klasse, hvor numrene ER navnene, er som før', () => {
        // Anonym liste: anden kolonne er en værdi, der går igen, ikke navne.
        const r = read(NAMES.map((_, i) => `${i + 1}\t${i % 2 ? 'Dreng' : 'Pige'}`).join('\n'));
        expect(r.headers).toEqual(['Navn', 'Info 1']);
        expect(onCards(r)).toEqual(['1', '2', '3', '4', '5', '6']);
    });
    it('karakterer foran navnet er ikke numre', () => {
        const r = read(NAMES.map((n, i) => `${[7, 7, 10, 4, 12, 2][i]}\t${n}`).join('\n'));
        expect(r.headers).toEqual(['Navn', 'Info 1']);
    });
});

describe('advarslen om tomme navne ser på navnekolonnen', () => {
    it('siger til, når Nr er udfyldt og Navn er tom', () => {
        const rows = Array.from({ length: 10 }, (_, i) => `${i + 1}\t${NAMES[i] || ''}\t${NAMES[i] ? 'Pige' : ''}`);
        // Kun et nummer er en tom plads i skemaet og ingen elev (650. gennemsyn,
        // listEdges.test.js). Står der mere på linjen, er den en elev uden navn.
        expect(read('Nr.\tNavn\tKøn\n' + rows.join('\n')).warnings.join(' ')).toContain('4 linjer uden navn er sprunget over');
        const withSex = rows.map(r => r.replace(/\t$/, '\tDreng'));
        expect(read('Nr.\tNavn\tKøn\n' + withSex.join('\n')).warnings.join(' ')).toContain('4 rækker har ingen værdi i "Navn"');
    });
    it('tier, når kun første kolonne er tom', () => {
        const rows = NAMES.map((n, i) => `${i ? '' : '2x'}\t${n}`);
        expect(read('Klasse\tNavn\n' + rows.join('\n')).warnings.join(' ')).not.toContain('uden navn');
    });
});

describe('formler, der giver tom tekst, er ikke indhold', () => {
    it('28 elever og en formel trukket ned til række 1000 kan importeres', () => {
        const ws = { A1: { t: 's', v: 'Navn' }, B1: { t: 's', v: 'Niveau' }, '!ref': 'A1:B1000' };
        for (let r = 2; r <= 1000; r++) {
            if (r < 30) ws['A' + r] = { t: 's', v: 'Elev ' + r };
            ws['B' + r] = { t: 'str', v: r < 30 ? 'A' : '', f: `IF(A${r}="","","A")` };
        }
        expect(read(viaFile(ws).csv).data).toHaveLength(28);
    });
    it('en flettet Klasse-celle over tomme formler giver ingen ekstra elever', () => {
        const ws = { A1: { t: 's', v: 'Klasse' }, B1: { t: 's', v: 'Navn' }, C1: { t: 's', v: 'Niveau' }, A2: { t: 's', v: '2x' },
            '!ref': 'A1:C11', '!merges': [{ s: { r: 1, c: 0 }, e: { r: 10, c: 0 } }] };
        for (let r = 2; r <= 11; r++) {
            if (r <= 7) ws['B' + r] = { t: 's', v: NAMES[r - 2] };
            ws['C' + r] = { t: 'str', v: r <= 7 ? 'A' : '', f: `IF(B${r}="","","A")` };
        }
        expect(read(viaFile(ws).csv).data).toHaveLength(6);
    });
});

describe('usynlige tegn i klasselisten', () => {
    it('nulbredde-tegn og hårdt mellemrum giver ikke en ekstra værdi', () => {
        const r = read('Navn\tKøn\tHold\nAsta\tDreng\t2. g\nBirk\tDreng\u200b\t2.\u00a0g\nClara\t\ufeffDreng\t2. g');
        expect(new Set(r.data.map(d => valueKey(d['Køn']))).size).toBe(1);
        expect(new Set(r.data.map(d => valueKey(d.Hold))).size).toBe(1);
    });
});

describe('"Hent de nye grupper" med en udmeldt elev på kortet', () => {
    const saved = { standard: [{ members: ['r1', { id: 'r2', name: 'Birk Prøve', isGhost: true }] }], matrix: null };
    it('en udmeldt elev er ikke en ukendt elev', () => {
        expect(groupsHaveUnknownMembers(saved, [{ _rowId: 'r1' }])).toBe(false);
    });
    it('en ukendt elev opdages stadig, også som objekt', () => {
        expect(groupsHaveUnknownMembers({ standard: [{ members: ['r9'] }] }, [{ _rowId: 'r1' }])).toBe(true);
        expect(groupsHaveUnknownMembers({ standard: [{ members: [{ id: 'r9' }] }] }, [{ _rowId: 'r1' }])).toBe(true);
    });
});
