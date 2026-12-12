// Erstat elevlisten parrer på listens navnekolonne, ikke bare den første
// (2.9 i den kritiske gennemgang 12/12 2026). Navnene er opdigtede.
import { describe, it, expect } from 'vitest';
import { planReplaceList, applyReplacePlan, listNameColumn } from './replaceList.js';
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
