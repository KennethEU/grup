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

describe('navnet delt i Fornavn og Efternavn (458. gennemsyn)', () => {
    const fcols = ['Fornavn', 'Efternavn', 'Køn', '_rowId'];
    const frow = (f, e, k, id) => ({ Fornavn: f, Efternavn: e, Køn: k, _rowId: id });
    const classRows = [frow('Emil', 'Hansen', 'M', 'r1'), frow('Anna', 'Berg', 'K', 'r2'), frow('Bo', 'Dahl', 'M', 'r3')];

    it('en ny elev med samme fornavn som en udmeldt bliver ikke slugt', () => {
        const list = read([['Emil', 'Berg', 'M'], ['Anna', 'Berg', 'K'], ['Bo', 'Dahl', 'M']], ['Fornavn', 'Efternavn', 'Køn']);
        const plan = planReplaceList(classRows, fcols, list, 'Fornavn');
        expect(plan.classKeys).toEqual(['Fornavn', 'Efternavn']);
        expect(plan.kept).toEqual([classRows[1], classRows[2]]);
        expect(plan.added.map(r => `${r.Fornavn} ${r.Efternavn}`)).toEqual(['Emil Berg']);
        expect(plan.removed).toEqual([classRows[0]]);
        const data = applyReplacePlan(plan, fcols);
        expect(data[0]).toMatchObject({ Fornavn: 'Emil', Efternavn: 'Berg', Køn: 'M' });
        expect(data[1]).toBe(classRows[1]);
    });

    it('to med samme fornavn er ikke "ens navne", når efternavnene er forskellige', () => {
        const rows = [...classRows, frow('Emil', 'Krog', 'M', 'r4')];
        const list = read([['Emil', 'Hansen'], ['Emil', 'Krog'], ['Bo', 'Dahl']], ['fornavn', 'efternavn']);
        const plan = planReplaceList(rows, fcols, list, 'Fornavn');
        expect(plan.ambiguous).toEqual([]);
        expect(plan.listKeys).toEqual(['fornavn', 'efternavn']);
        expect(plan.kept).toEqual([rows[0], rows[3], rows[2]]);
        expect(plan.unusedColumns).toEqual([]);
    });

    it('samme fulde navn to gange er stadig "ens navne", med hele navnet i beskeden', () => {
        const list = read([['Emil', 'Hansen'], ['emil', 'hansen']], ['Fornavn', 'Efternavn']);
        const plan = planReplaceList(classRows, fcols, list, 'Fornavn');
        expect(plan.ambiguous).toEqual(['Emil Hansen']);
    });

    it('har listen kun fornavnet, parres der som før på det', () => {
        const list = read(['Emil', 'Anna'], ['Fornavn']);
        const plan = planReplaceList(classRows, fcols, list, 'Fornavn');
        expect(plan.classKeys).toEqual(['Fornavn']);
        expect(plan.kept).toEqual([classRows[0], classRows[1]]);
    });
});

describe('"Kort navn" under Vis (459. gennemsyn)', () => {
    const kcols = ['Navn', 'Køn', 'Kort navn', '_rowId'];
    const krow = (Navn, Køn, kort, id) => ({ Navn, Køn, 'Kort navn': kort, _rowId: id });
    const classRows = [krow('Emil Hansen', 'M', 'Emil', 'r1'), krow('Anna Berg', 'K', 'Anna', 'r2'), krow('Bo Dahl', 'M', 'Bo', 'r3')];

    it('parrer på de fulde navne, ikke på de korte', () => {
        const plan = planReplaceList(classRows, kcols, read(['Emil Hansen', 'Anna Berg', 'Ida Holm']), 'Kort navn');
        expect(plan.nameColumn).toBe('Navn');
        expect(plan.kept).toEqual([classRows[0], classRows[1]]);
        expect(plan.removed).toEqual([classRows[2]]);
        expect(plan.emptyColumns).toEqual(['Køn']);
    });

    it('en ny elev får navnet i Navn og et kort navn, der skiller hende fra en gammel Emil', () => {
        const plan = planReplaceList(classRows, kcols, read(['Emil Hansen', 'Anna Berg', 'Emil Berg']), 'Kort navn');
        const data = applyReplacePlan(plan, kcols);
        expect(data[2]).toMatchObject({ Navn: 'Emil Berg', 'Kort navn': 'Emil B.' });
        // De, der bliver, beholder deres egen celle.
        expect(data[0]).toBe(classRows[0]);
        expect(data[0]['Kort navn']).toBe('Emil');
        expect(replaceCellsNote(plan)).toContain('Nye elever får et kort navn i "Kort navn" ud fra navnet.');
    });

    it('en elev, der bliver, beholder sin celle, også en tom', () => {
        const rows = [krow('Emil Hansen', 'M', '', 'r1'), classRows[1]];
        const data = applyReplacePlan(planReplaceList(rows, kcols, read(['Emil Hansen', 'Ida Holm']), 'Kort navn'), kcols);
        expect(data[0]['Kort navn']).toBe('');
        expect(data[1]['Kort navn']).toBe('Ida');
    });

    it('en liste med korte navne parres stadig på "Kort navn"', () => {
        const plan = planReplaceList(classRows, kcols, read(['Emil', 'Anna']), 'Kort navn');
        expect(plan.nameColumn).toBe('Kort navn');
        expect(plan.kept).toEqual([classRows[0], classRows[1]]);
        expect(plan.shortNameColumn).toBeNull();
    });

    it('har listen selv "Kort navn", får de nye listens', () => {
        const list = read([['Emil Hansen', 'Emil'], ['Ida Holm', 'Idde']], ['Navn', 'Kort navn']);
        const plan = planReplaceList(classRows, kcols, list, 'Kort navn');
        expect(plan.shortNameColumn).toBeNull();
        expect(applyReplacePlan(plan, kcols)[1]).toMatchObject({ Navn: 'Ida Holm', 'Kort navn': 'Idde' });
    });

    it('Fornavn og Efternavn: parrer på begge og laver det korte navn af dem', () => {
        const fcols = ['Fornavn', 'Efternavn', 'Kort navn', '_rowId'];
        const rows = [{ Fornavn: 'Emil', Efternavn: 'Hansen', 'Kort navn': 'Emil', _rowId: 'r1' }];
        const list = read([['Emil', 'Hansen'], ['Emil', 'Berg']], ['Fornavn', 'Efternavn']);
        const plan = planReplaceList(rows, fcols, list, 'Kort navn');
        expect(plan.classKeys).toEqual(['Fornavn', 'Efternavn']);
        expect(plan.kept).toEqual([rows[0]]);
        expect(applyReplacePlan(plan, fcols)[1]).toMatchObject({ Fornavn: 'Emil', Efternavn: 'Berg', 'Kort navn': 'Emil B.' });
    });
});

describe('fulde navne mod Fornavn og Efternavn (460. gennemsyn)', () => {
    const fcols = ['Fornavn', 'Efternavn', 'Køn', '_rowId'];
    const frow = (Fornavn, Efternavn, Køn, id) => ({ Fornavn, Efternavn, Køn, _rowId: id });
    const classRows = [frow('Emil', 'Hansen', 'M', 'r1'), frow('Anna Marie', 'Berg', 'K', 'r2'), frow('Bo', 'Dahl', 'M', 'r3')];

    it('genkender en Lectio-liste med fulde navne', () => {
        const plan = planReplaceList(classRows, fcols, read(['Emil Hansen', 'Anna Marie Berg', 'Ida Holm']), 'Fornavn');
        expect(plan.kept).toEqual([classRows[0], classRows[1]]);
        expect(plan.removed).toEqual([classRows[2]]);
        expect(plan.classKeys).toEqual(['Fornavn', 'Efternavn']);
        expect(plan.listKeys).toEqual(['Navn']);
    });

    it('en ny elev får navnet delt i Fornavn og Efternavn', () => {
        const plan = planReplaceList(classRows, fcols, read(['Emil Hansen', 'Ida Sofie Holm', 'Liv']), 'Fornavn');
        const data = applyReplacePlan(plan, fcols);
        expect(data[0]).toBe(classRows[0]);
        expect(data[1]).toMatchObject({ Fornavn: 'Ida Sofie', Efternavn: 'Holm', Køn: '' });
        expect(data[2]).toMatchObject({ Fornavn: 'Liv', Efternavn: '' });
        expect(plan.emptyColumns).toEqual(['Køn']);
        expect(replaceCellsNote(plan)).toContain('Nye elever får det sidste ord i navnet i "Efternavn" og resten i "Fornavn".');
    });

    it('"Efternavn, Fornavn" genkendes også, og listens celler følger med', () => {
        const list = read([['Hansen, Emil', 'M'], ['Holm, Ida', 'K']], ['Navn', 'Køn']);
        const plan = planReplaceList(classRows, fcols, list, 'Efternavn');
        expect(plan.kept).toEqual([classRows[0]]);
        expect(applyReplacePlan(plan, fcols)[1]).toMatchObject({ Fornavn: 'Ida', Efternavn: 'Holm', Køn: 'K' });
    });

    it('med en Mellemnavn-kolonne står mellemnavnet dér', () => {
        const mcols = ['Fornavn', 'Mellemnavn', 'Efternavn', '_rowId'];
        const rows = [{ Fornavn: 'Emil', Mellemnavn: 'Bo', Efternavn: 'Hansen', _rowId: 'r1' }];
        const plan = planReplaceList(rows, mcols, read(['Emil Bo Hansen', 'Ida Sofie Marie Holm']), 'Fornavn');
        expect(plan.kept).toEqual([rows[0]]);
        expect(applyReplacePlan(plan, mcols)[1]).toMatchObject({ Fornavn: 'Ida', Mellemnavn: 'Sofie Marie', Efternavn: 'Holm' });
    });

    it('en liste med fornavne alene parres stadig på Fornavn', () => {
        const plan = planReplaceList(classRows, fcols, read(['Emil', 'Bo']), 'Fornavn');
        expect(plan.classKeys).toEqual(['Fornavn']);
        expect(plan.kept).toEqual([classRows[0], classRows[2]]);
        expect(plan.splitName).toBeNull();
    });

    it('har listen Fornavn og Efternavn, parres der som i 458.', () => {
        const list = read([['Emil', 'Hansen']], ['Fornavn', 'Efternavn']);
        const plan = planReplaceList(classRows, fcols, list, 'Fornavn');
        expect(plan.splitName).toBeNull();
        expect(plan.kept).toEqual([classRows[0]]);
    });

    it('to ens fulde navne i klassen parres ikke', () => {
        const rows = [classRows[0], frow('Emil', 'Hansen', 'M', 'r9')];
        const plan = planReplaceList(rows, fcols, read(['Emil Hansen', 'Ida Holm']), 'Fornavn');
        expect(plan.ambiguous).toEqual(['Emil Hansen']);
    });

    it('Vis på "Kort navn": nye får et kort navn ud fra de delte navne', () => {
        const kcols = ['Fornavn', 'Efternavn', 'Kort navn', '_rowId'];
        const rows = [{ Fornavn: 'Emil', Efternavn: 'Hansen', 'Kort navn': 'Emil', _rowId: 'r1' }];
        const plan = planReplaceList(rows, kcols, read(['Emil Hansen', 'Emil Berg']), 'Kort navn');
        expect(plan.kept).toEqual([rows[0]]);
        expect(applyReplacePlan(plan, kcols)[1]).toMatchObject({ Fornavn: 'Emil', Efternavn: 'Berg', 'Kort navn': 'Emil B.' });
    });
});
