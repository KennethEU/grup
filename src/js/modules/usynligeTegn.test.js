// Usynlige tegn (577. gennemsyn). Importen renser dem siden 22/12 2026, og så
// skal de andre veje også: en klasse, der er lavet før, har dem stadig i cellerne.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { state } from './state.js';
import { saveCurrentSession, restoreSession } from './history.js';
import { nfc, normalizeCellText, valueKey } from './cells.js';
import { readClassText } from './importData.js';
import { planReplaceList } from './replaceList.js';
import { normalizeName, parseGroupsText } from './restoreGroups.js';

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
});
