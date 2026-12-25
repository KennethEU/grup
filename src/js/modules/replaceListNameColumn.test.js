// Erstat elevlisten parrer på listens navnekolonne, ikke bare den første
// (2.9 i den kritiske gennemgang 12/12 2026). Navnene er opdigtede.
import { describe, it, expect } from 'vitest';
import { planReplaceList, applyReplacePlan, listNameColumn, studentRowName } from './replaceList.js';
import { readClassText } from './importData.js';

const cols = ['Navn', 'Køn', '_rowId'];
const classRows = [
    { Navn: 'Asta Holm', Køn: 'K', _rowId: 'r1' },
    { Navn: 'Bo Kjær', Køn: 'M', _rowId: 'r2' },
    { Navn: 'Cille Dam', Køn: 'K', _rowId: 'r3' },
];
const list = (text) => readClassText(text, 'auto', 40);

describe('listNameColumn', () => {
    it('klassens navnekolonne først, så et navneord, så den første', () => {
        expect(listNameColumn(['Nr.', 'Navn', 'Køn'], 'Navn')).toBe('Navn');
        expect(listNameColumn(['Nr.', ' navn ', 'Køn'], 'Navn')).toBe(' navn ');
        expect(listNameColumn(['Nr.', 'Elev', 'Køn'], 'Navn')).toBe('Elev');
        expect(listNameColumn(['Nr.', 'Fulde navn'], 'Fornavn')).toBe('Fulde navn');
        // Klassens kolonne vinder over et navneord længere fremme.
        expect(listNameColumn(['Navn', 'Kaldenavn'], 'Kaldenavn')).toBe('Kaldenavn');
        expect(listNameColumn(['Hold', 'Køn'], 'Navn')).toBe('Hold');
        expect(listNameColumn([], 'Navn')).toBeUndefined();
    });
});

describe('planReplaceList med "Nr., Navn, Køn"', () => {
    const read = list('Nr.\tNavn\tKøn\n1\tAsta Holm\tK\n2\tBo Kjær\tM\n3\tDina Krog\tK\n');

    it('eleverne genkendes på navnet, ikke på numrene', () => {
        const plan = planReplaceList(classRows, cols, read, 'Navn');
        expect(plan.listName).toBe('Navn');
        expect(plan.kept.map(r => r._rowId)).toEqual(['r1', 'r2']);
        expect(plan.added.map(r => r.Navn)).toEqual(['Dina Krog']);
        expect(plan.removed.map(r => r.Navn)).toEqual(['Cille Dam']);
    });

    it('listens første kolonne er ikke længere sprunget over i kolonnerne', () => {
        const plan = planReplaceList(classRows, cols, read, 'Navn');
        expect(plan.sharedColumns).toEqual(['Køn']);
        expect(plan.unusedColumns).toEqual(['Nr.']);
        const rows = applyReplacePlan(plan, cols);
        expect(rows[2]).toEqual({ Navn: 'Dina Krog', Køn: 'K', _rowId: '' });
    });

    it('en liste uden navneord og uden klassens kolonne parres stadig på første kolonne', () => {
        const plain = list('Asta Holm\tK\nBo Kjær\tM\nEmil Berg\tM\n');
        const plan = planReplaceList(classRows, cols, plain, 'Navn');
        expect(plan.listName).toBe('Navn');
        expect(plan.kept).toHaveLength(2);
    });
});

// 624. gennemsyn: "+ Elev", mens "Vis:" står på "Kort navn", skriver navnet i
// "Kort navn", og Navn er tom. Eleven stod både under Nye og Forsvinder og
// mistede gruppe og aftaler, når læreren satte en ny liste ind.
describe('planReplaceList med en elev, der kun har et kort navn', () => {
    it('eleven genkendes på det korte navn', () => {
        const c = ['Navn', 'Kort navn', '_rowId'];
        const rows = [
            { Navn: 'Asta Holm', 'Kort navn': 'Asta', _rowId: 'r1' },
            { Navn: '', 'Kort navn': 'Theo Sen', _rowId: 'r2' },
            { Navn: '', 'Kort navn': 'Viggo', _rowId: 'r3' },
        ];
        const plan = planReplaceList(rows, c, list('Navn\nAsta Holm\nTheo Sen\nDina Krog\n'), 'Kort navn');
        expect(plan.kept.map(r => r._rowId)).toEqual(['r1', 'r2']);
        expect(plan.added).toHaveLength(1);
        // Udsnittet skriver navnet på den, der forsvinder, ikke "(uden navn)".
        expect(plan.removed.map(r => studentRowName(r, plan.classKeys))).toEqual(['Viggo']);
    });

    it('også når navnet er delt i Fornavn og Efternavn, i klassen, i listen eller begge', () => {
        const c = ['Fornavn', 'Efternavn', 'Kort navn', '_rowId'];
        const rows = [
            { Fornavn: 'Asta', Efternavn: 'Holm', 'Kort navn': 'Asta', _rowId: 'r1' },
            { Fornavn: '', Efternavn: '', 'Kort navn': 'Theo Sen', _rowId: 'r2' },
        ];
        const split = list('Fornavn\tEfternavn\nAsta\tHolm\nTheo\tSen\n');
        expect(planReplaceList(rows, c, split, 'Kort navn').kept).toEqual(rows);
        expect(planReplaceList(rows, c, list('Navn\nAsta Holm\nTheo Sen\n'), 'Kort navn').kept).toEqual(rows);
        const whole = rows.map((r, i) => ({ Navn: i ? '' : 'Asta Holm', 'Kort navn': r['Kort navn'], _rowId: r._rowId }));
        expect(planReplaceList(whole, ['Navn', 'Kort navn', '_rowId'], split, 'Kort navn').kept).toEqual(whole);
    });

    it('to med samme navn, den ene kun som kort navn, er stadig i tvivl', () => {
        const c = ['Navn', 'Kort navn', '_rowId'];
        const rows = [{ Navn: 'Theo Sen', 'Kort navn': 'Theo', _rowId: 'r1' }, { Navn: '', 'Kort navn': 'Theo Sen', _rowId: 'r2' },
            { Navn: 'Asta Holm', 'Kort navn': 'Asta', _rowId: 'r3' }, { Navn: 'Bo Kjær', 'Kort navn': 'Bo', _rowId: 'r4' }];
        const plan = planReplaceList(rows, c, list('Navn\nTheo Sen\nAsta Holm\nBo Kjær\n'), 'Kort navn');
        expect(plan.kept.map(r => r._rowId)).toEqual(['r3', 'r4']);
        expect(plan.ambiguous).toEqual(['Theo Sen']);
        // Også når ingen andre genkendes. Så vandt de korte navne, og r1 forsvandt uden et ord.
        const two = planReplaceList(rows.slice(0, 2), c, list('Navn\nTheo Sen\n'), 'Kort navn');
        expect(two.kept).toEqual([]);
        expect(two.ambiguous).toEqual(['Theo Sen']);
    });

    it('en ny elev med samme fornavn får et kort navn, der kan skilles fra (625.)', () => {
        const c = ['Navn', 'Kort navn', '_rowId'];
        const rows = [
            { Navn: 'Asta Holm', 'Kort navn': 'Asta', _rowId: 'r1' },
            { Navn: '', 'Kort navn': 'Theo', _rowId: 'r2' },
        ];
        const plan = planReplaceList(rows, c, list('Navn\nAsta Holm\nTheo\nTheo Krog\n'), 'Kort navn');
        expect(applyReplacePlan(plan, c).map(r => r['Kort navn'])).toEqual(['Asta', 'Theo', 'Theo K.']);
    });
});
