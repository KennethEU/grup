// Usynlige tegn (577. gennemsyn). Importen renser dem siden 22/12 2026, og så
// skal de andre veje også: en klasse, der er lavet før, har dem stadig i cellerne.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { state } from './state.js';
import { saveCurrentSession, restoreSession } from './history.js';
import { nfc, normalizeCellText, valueKey } from './cells.js';
import { readClassText } from './importData.js';
import { planReplaceList } from './replaceList.js';
import { normalizeName, parseGroupsText } from './restoreGroups.js';
import { normalizeColumnNames, validateColumnName } from './columnActions.js';

const MARKS = [['nulbredde-mellemrum', '\u200B'], ['blød bindestreg', '\u00AD'], ['BOM', '\uFEFF']];

describe.each(MARKS)('en klasse fra før med %s i navnene', (_, mark) => {
    const names = ['Asta Prøve', 'Bo Test', 'Carla Demo'];
    const oldRows = () => names.map((n, i) => ({ _rowId: `r${i}`, Navn: n.replace(' ', `${mark} `), Køn: `Pige${mark}` }));

    it('Erstat elevlisten kender alle elever igen', () => {
        const rows = oldRows();
        const read = readClassText('Navn\tKøn\n' + rows.map(r => `${r.Navn}\t${r.Køn}`).join('\n'), 'auto', 300);
        const plan = planReplaceList(rows, ['Navn', 'Køn'], read, 'Navn');
        expect(plan.kept.map(r => r._rowId)).toEqual(['r0', 'r1', 'r2']);
        expect(plan.added).toEqual([]);
        expect(plan.removed).toEqual([]);
    });

    it('Gendan finder navnet og overskriften', () => {
        expect(normalizeName(oldRows()[0].Navn)).toBe(normalizeName('Asta Prøve'));
        const read = parseGroupsText(`${mark}Gruppe 1\n${oldRows()[0].Navn}\n`);
        expect(read.error).toBeNull();
        expect(read.groups[0].names[0].raw).toBe('Asta Prøve');
    });

    it('cellerne renses, når klassen åbnes, og kun én gang', () => {
        const rows = oldRows();
        expect(normalizeCellText(rows)).toBe(6);
        expect(rows[0]).toEqual({ _rowId: 'r0', Navn: 'Asta Prøve', Køn: 'Pige' });
        expect(normalizeCellText(rows)).toBe(0);
    });

    it('en regel med den gamle værdi rammer stadig den rensede celle', () => {
        expect(valueKey(`Pige${mark}`)).toBe(valueKey('Pige'));
    });
});

it('et hårdt mellemrum bliver til et almindeligt, og synlige tegn bliver stående', () => {
    expect(nfc('Asta\u00A0Prøve')).toBe('Asta Prøve');
    expect(nfc('Anne-Marie Ærø, 7,5')).toBe('Anne-Marie Ærø, 7,5');
});

describe('Historik i en klasse fra før', () => {
    beforeEach(() => {
        localStorage.clear();
        for (const k of ['notifyInfo', 'notifyError', 'notifySuccess', 'notifyWarning']) window[k] = vi.fn();
    });

    // Klassen er importeret på ny, så id'erne er nye, og kun navnet kan redde
    // sessionen. Sessionen har navnet med tegnet, cellen er renset.
    it.each([...MARKS, ['hårdt mellemrum', '\u00A0']])('en session med %s i navnet finder eleven', (_, mark) => {
        const dirty = mark === '\u00A0' ? 'Asta\u00A0Prøve' : `Asta Prøve${mark}`;
        const open = (id, name) => {
            state.currentClass = { filename: 'gammel.csv', name: 'Gammel', columns: ['Navn'], id_column: 'Navn',
                data: [{ _rowId: id, Navn: name }], rules: [], matrixRules: [], topics: [], separations: [],
                togetherGroups: [], preferGroups: [], hiddenColumns: [], settings: {} };
            state.displayColumn = 'Navn';
            state.activeView = 'standard';
            state.storedMatrixGroups = null;
        };
        open('gammelt-id', dirty);
        state.storedStandardGroups = [{ name: 'Group 1', topic: '', members: ['gammelt-id'], locked: false }];
        const saved = saveCurrentSession('Uge 1', false);
        open('nyt-id', 'Asta Prøve');
        restoreSession(saved.id);
        expect(state.storedStandardGroups[0].members).toEqual(['nyt-id']);
    });

    // Sessionen har reglen med kolonnens gamle navn. Uden rensningen blev den
    // regnet for en regel på en slettet kolonne og sprunget over (581.).
    it('sessionens regel følger med, når kolonnenavnet er renset', () => {
        const open = (sex) => {
            state.currentClass = { filename: 'gammel.csv', name: 'Gammel', columns: ['Navn', sex], id_column: 'Navn',
                data: [{ _rowId: 'r0', Navn: 'Asta Prøve', [sex]: 'Pige' }], rules: [{ type: 'Fordel', column: sex, value: '' }],
                matrixRules: [], topics: [], separations: [], togetherGroups: [], preferGroups: [], hiddenColumns: [], settings: {} };
            state.displayColumn = 'Navn';
            state.activeView = 'standard';
            state.storedMatrixGroups = null;
        };
        open('Køn\u200B');
        state.storedStandardGroups = [{ name: 'Group 1', topic: '', members: ['r0'], locked: false }];
        const saved = saveCurrentSession('Uge 2', false);
        open('Køn');
        restoreSession(saved.id);
        expect(state._lastRunInputs.rules.map(r => r.column)).toEqual(['Køn']);
    });
});

// 581. gennemsyn: cellerne blev renset, men kolonnenavnene ikke. "Erstat
// elevlisten" sagde så, at kolonnen "Køn" ikke fandtes i klassen, selv om den
// stod på skærmen, og de nye elever fik tomme celler.
describe.each(MARKS)('en klasse fra før med %s i kolonnenavnene', (_, mark) => {
    const NAME = `${mark}Navn`;
    const SEX = `Køn${mark}`;
    const old = () => ({
        filename: 'gammel.csv', columns: [NAME, SEX, 'Niveau'], id_column: NAME,
        data: [{ _rowId: 'r0', [NAME]: 'Asta Prøve', [SEX]: 'Pige', Niveau: '7' }],
        rules: [{ type: 'Fordel', column: SEX }], matrixRules: [{ type: 'Klyng', column: SEX }],
        columnOrders: { [SEX]: ['Pige', 'Dreng'] }, scaleNotes: { [SEX]: { categories: ['Pige'] } },
        hiddenColumns: [SEX],
    });

    it('navnene renses med alt, der peger på dem, og kun én gang', () => {
        const cls = old();
        expect(normalizeColumnNames(cls)).toBe(2);
        expect(cls).toEqual({
            filename: 'gammel.csv', columns: ['Navn', 'Køn', 'Niveau'], id_column: 'Navn',
            data: [{ _rowId: 'r0', Navn: 'Asta Prøve', Køn: 'Pige', Niveau: '7' }],
            rules: [{ type: 'Fordel', column: 'Køn' }], matrixRules: [{ type: 'Klyng', column: 'Køn' }],
            columnOrders: { Køn: ['Pige', 'Dreng'] }, scaleNotes: { Køn: { categories: ['Pige'] } },
            hiddenColumns: ['Køn'],
        });
        // Rækkefølgen gemmes ud fra rækkens nøgler (columnsOfRows).
        expect(Object.keys(cls.data[0])).toEqual(['_rowId', 'Navn', 'Køn', 'Niveau']);
        expect(normalizeColumnNames(cls)).toBe(0);
    });

    it('Erstat elevlisten giver de nye elever cellerne', () => {
        const cls = old();
        normalizeColumnNames(cls);
        const read = readClassText('Navn\tKøn\nAsta Prøve\tPige\nBo Test\tDreng', 'auto', 300);
        const plan = planReplaceList(cls.data, cls.columns, read, cls.id_column);
        expect(plan.sharedColumns).toEqual(['Køn']);
        expect(plan.unusedColumns).toEqual([]);
    });

    it('findes det rensede navn i forvejen, røres ingen af de to kolonner', () => {
        const cls = { columns: ['Køn', SEX], id_column: SEX, data: [{ Køn: 'a', [SEX]: 'b' }] };
        const before = JSON.parse(JSON.stringify(cls));
        expect(normalizeColumnNames(cls)).toBe(0);
        expect(cls).toEqual(before);
        // Også når navnet kun står på en række og ikke i kolonnelisten.
        const loose = { columns: [SEX], data: [{ Køn: 'a', [SEX]: 'b' }] };
        expect(normalizeColumnNames(loose)).toBe(0);
        expect(loose.data).toEqual([{ Køn: 'a', [SEX]: 'b' }]);
    });

    it('et navn, der sættes ind i + Kolonne eller Omdøb, renses og kan ikke ligne et andet', () => {
        expect(validateColumnName(`Hold${mark}`, ['Køn'])).toEqual({ ok: true, name: 'Hold' });
        expect(validateColumnName(SEX, ['Køn']).ok).toBe(false);
        expect(validateColumnName(mark, []).ok).toBe(false);
    });
});
