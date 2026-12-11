import { describe, it, expect } from 'vitest';
import { planReplaceList, applyReplacePlan } from './replaceList.js';

// "Erstat elevlisten" (forslag 341). Navnene er opdigtede.

const cols = ['Navn', 'Køn', '_rowId'];
const row = (Navn, Køn, id, extra = {}) => ({ Navn, Køn, _rowId: id, ...extra });
const read = (names, headers = ['Navn']) => ({
    headers,
    data: names.map(n => (Array.isArray(n)
        ? Object.fromEntries(headers.map((h, i) => [h, n[i]]))
        : { [headers[0]]: n })),
});

describe('planReplaceList', () => {
    const classRows = [
        row('Anna Berg', 'K', 'r1', { _excluded: true }),
        row('Bo Dahl', 'M', 'r2'),
        row('Cecilie Holm', 'K', 'r3'),
    ];

    it('beholder de samme rækker, tilføjer nye og fjerner udmeldte', () => {
        const plan = planReplaceList(classRows, cols, read(['Bo Dahl', 'Dina Krog', 'Anna Berg']));
        expect(plan.kept).toEqual([classRows[1], classRows[0]]);
        expect(plan.kept[0]).toBe(classRows[1]);   // samme objekt, samme _rowId
        expect(plan.added.map(r => r.Navn)).toEqual(['Dina Krog']);
        expect(plan.removed).toEqual([classRows[2]]);
        expect(plan.ambiguous).toEqual([]);
    });

    it('sammenligner som "ens navne": store/små bogstaver, mellemrum og tegnform', () => {
        const plan = planReplaceList(classRows, cols,
            read(['  anna   berg ', 'BO DAHL', 'Cecilie Holm'.normalize('NFD')]));
        expect(plan.kept).toHaveLength(3);
        expect(plan.added).toEqual([]);
        expect(plan.removed).toEqual([]);
    });

    it('et navn, der står to gange, parres ikke (hverken i klassen eller i listen)', () => {
        const twice = [...classRows, row('bo dahl', 'M', 'r4')];
        const a = planReplaceList(twice, cols, read(['Bo Dahl', 'Anna Berg', 'Cecilie Holm']));
        expect(a.ambiguous).toEqual(['Bo Dahl']);
        expect(a.kept.map(r => r._rowId)).toEqual(['r1', 'r3']);
        const b = planReplaceList(classRows, cols, read(['Bo Dahl', 'Bo Dahl', 'Anna Berg', 'Cecilie Holm']));
        expect(b.ambiguous).toEqual(['Bo Dahl']);
        expect(b.kept.map(r => r._rowId)).toEqual(['r1', 'r3']);
    });

    it('tomme navne i listen springes over og tælles', () => {
        const plan = planReplaceList(classRows, cols, read(['Anna Berg', '', '  ', 'Bo Dahl', 'Cecilie Holm']));
        expect(plan.blank).toBe(2);
        expect(plan.added).toEqual([]);
    });

    it('navnekolonnen er klassens første kolonne, ikke en intern', () => {
        const plan = planReplaceList(classRows, ['_rowId', '__MatrixSource__', 'Navn', 'Køn'], read(['Anna Berg']));
        expect(plan.nameColumn).toBe('Navn');
        expect(plan.kept).toEqual([classRows[0]]);
    });

    it('en klasse uden kolonner kan ikke erstattes', () => {
        expect(planReplaceList([], ['_rowId'], read(['Anna Berg'])).error).toBeTruthy();
    });

    it('en elev uden navn i klassen forsvinder', () => {
        const withBlank = [...classRows, row('', 'K', 'r9')];
        const plan = planReplaceList(withBlank, cols, read(['Anna Berg', 'Bo Dahl', 'Cecilie Holm']));
        expect(plan.removed.map(r => r._rowId)).toEqual(['r9']);
    });
});

describe('applyReplacePlan', () => {
    it('nye elever får tomme celler og listens celler i de kolonner, klassen har', () => {
        const classRows = [row('Anna Berg', 'K', 'r1')];
        const r = read([['Anna Berg', 'M', 'x'], ['Dina Krog', 'K', 'y']], ['Elev', 'Køn', 'Hold']);
        const plan = planReplaceList(classRows, cols, r);
        expect(plan.sharedColumns).toEqual(['Køn']);
        const data = applyReplacePlan(plan, cols);
        // Anna beholder sin egen celle ("K"), også selvom listen siger "M".
        expect(data[0]).toBe(classRows[0]);
        expect(data[0].Køn).toBe('K');
        expect(data[1]).toEqual({ Navn: 'Dina Krog', Køn: 'K', _rowId: '' });
        expect(data[1].Hold).toBeUndefined();
    });

    it('den nye liste følger listens rækkefølge', () => {
        const classRows = [row('Anna Berg', 'K', 'r1'), row('Bo Dahl', 'M', 'r2')];
        const plan = planReplaceList(classRows, cols, read(['Ny Elev', 'Bo Dahl', 'Anna Berg']));
        expect(applyReplacePlan(plan, cols).map(r => r.Navn)).toEqual(['Ny Elev', 'Bo Dahl', 'Anna Berg']);
    });
});
