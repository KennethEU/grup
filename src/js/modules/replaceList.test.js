import { describe, it, expect } from 'vitest';
import { planReplaceList, applyReplacePlan, replaceCellsNote, wholeLinesCsv } from './replaceList.js';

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

describe('replaceCellsNote', () => {
    const cols3 = ['Navn', 'Køn', 'Karakter', '_rowId'];
    const classRows = [row('Anna Berg', 'K', 'r1', { Karakter: '7' })];

    it('listen har alle klassens kolonner: ingen "tomme celler undtagen i …"', () => {
        const r = read([['Anna Berg', 'K', '12'], ['Dina Krog', 'K', '4']], ['Navn', 'Køn', 'Karakter']);
        const note = replaceCellsNote(planReplaceList(classRows, cols3, r));
        expect(note).toEqual([
            'De, der bliver, beholder deres egne celler, grupper og aftaler, også hvor listen siger noget andet.',
            'Nye elever får listens celler i "Køn" og "Karakter".',
        ]);
    });

    it('listen har nogle af kolonnerne: resten er tomme', () => {
        const r = read([['Dina Krog', 'K']], ['Navn', 'Køn']);
        const note = replaceCellsNote(planReplaceList(classRows, cols3, r));
        expect(note).toEqual([
            'Nye elever får listens celler i "Køn" og tomme celler i resten.',
        ]);
    });

    it('kun navne (Lectio): tomme celler, og de, der bliver, beholder deres', () => {
        const r = read(['Anna Berg', 'Dina Krog']);
        expect(replaceCellsNote(planReplaceList(classRows, cols3, r))).toEqual([
            'De, der bliver, beholder deres celler, grupper og aftaler.',
            'Nye elever får tomme celler.',
        ]);
    });

    it('en kolonne, klassen ikke har, siges', () => {
        const r = read([['Anna Berg', 'k', 'x']], ['Navn', 'køn', 'Hold']);
        const plan = planReplaceList(classRows, cols3, r);
        expect(plan.unusedColumns).toEqual(['køn', 'Hold']);
        expect(replaceCellsNote(plan)).toEqual([
            'De, der bliver, beholder deres celler, grupper og aftaler.',
            'Kolonnerne "køn" og "Hold" i listen findes ikke i klassen og kommer ikke med.',
        ]);
        const one = planReplaceList(classRows, cols3, read([['Anna Berg', 'x']], ['Navn', 'Hold']));
        expect(replaceCellsNote(one)[1]).toBe('Kolonnen "Hold" i listen findes ikke i klassen og kommer ikke med.');
    });
});

describe('workflow-gennemsynet 12/12', () => {
    it('parrer på Vis-kolonnen, ikke på første kolonne', () => {
        const rows = [{ Nr: '1', Navn: 'Asta Holm', _rowId: 'r1' }, { Nr: '2', Navn: 'Bo Kjær', _rowId: 'r2' }];
        const plan = planReplaceList(rows, ['Nr', 'Navn'], read(['Asta Holm', 'Bo Kjær', 'Ny Elev']), 'Navn');
        expect(plan.nameColumn).toBe('Navn');
        expect(plan.kept).toHaveLength(2);
        expect(applyReplacePlan(plan, ['Nr', 'Navn'])[2]).toEqual({ Nr: '', Navn: 'Ny Elev' });
        // En Vis-kolonne, klassen ikke har, giver den første.
        expect(planReplaceList(rows, ['Nr', 'Navn'], read(['1']), 'Findes ikke').nameColumn).toBe('Nr');
    });

    it('ens navne på kun den ene side stopper ikke', () => {
        const rows = [row('Emil Hansen', 'M', 'r1'), row('Emil Hansen', 'M', 'r2'), row('Asta Holm', 'K', 'r3')];
        const gone = planReplaceList(rows, cols, read(['Asta Holm', 'Bo Kjær']));
        expect(gone.ambiguous).toEqual([]);
        expect(gone.removed.map(r => r._rowId)).toEqual(['r1', 'r2']);
        const fresh = planReplaceList([row('Asta Holm', 'K', 'r3')], cols, read(['Asta Holm', 'Emil Hansen', 'Emil Hansen']));
        expect(fresh.ambiguous).toEqual([]);
        expect(fresh.added).toHaveLength(2);
        // På begge sider og to gange på den ene: stadig stop.
        expect(planReplaceList(rows, cols, read(['Emil Hansen', 'Asta Holm'])).ambiguous).toEqual(['Emil Hansen']);
    });

    it('wholeLinesCsv: én kolonne pr. linje, kun uden tabulator og med komma', () => {
        expect(wholeLinesCsv('Navn\nHansen, Bo\n\nSen, "Al"')).toBe('"Navn"\n"Hansen, Bo"\n\n"Sen, ""Al"""');
        expect(wholeLinesCsv('Hansen\tBo, x')).toBeNull();
        expect(wholeLinesCsv('Hansen Bo')).toBeNull();
    });
});
