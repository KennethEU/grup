// sameNameGroups.test.js: noten over grupperne, når to elever med samme navn
// står i hver sin gruppe (forslag 442). Navnene er opdigtede.
import { describe, it, expect, beforeEach, vi } from 'vitest';

// Som i hints.test.js: knapperne i andre beskeder gemmer og danner, og det
// skal testen ikke. Her måles kun på teksten.
vi.mock('./classActions.js', () => ({ autoSave: vi.fn() }));
vi.mock('./generation.js', () => ({ generateMatrixGroups: vi.fn(), generateWithoutTogether: vi.fn() }));

import { sameNamesAcrossGroups, sameNameGroupsText } from './sameNameGroups.js';
import { state } from './state.js';
import { allHints, bannerHints, dismiss } from './hints.js';
import { dismissedIds } from './dismissedHints.js';
import { isRecipeHint } from './recipe.js';

const row = (id, Navn, extra = {}) => ({ _rowId: id, Navn, Karakter: '12', ...extra });

describe('sameNamesAcrossGroups', () => {
    const data = [
        row('a', 'Emil Hansen'), row('b', 'emil  hansen '), row('c', 'Bo Dahl'),
        row('d', 'Ida Lund'), row('e', 'Ida Lund', { _excluded: true }),
    ];

    it('finder to ens navne i hver sin gruppe, med samme sammenligning som importen', () => {
        const groups = [{ members: ['a', 'c'] }, { members: ['b'] }];
        expect(sameNamesAcrossGroups(groups, data, 'Navn'))
            .toEqual([{ key: 'emil hansen', shown: 'Emil Hansen', count: 2 }]);
    });

    it('navnet står ryddet i noten, også når det første har to mellemrum', () => {
        const groups = [{ members: ['b'] }, { members: ['a'] }];
        expect(sameNamesAcrossGroups(groups, data, 'Navn')[0].shown).toBe('emil hansen');
    });

    it('tier, når de står i samme gruppe', () => {
        expect(sameNamesAcrossGroups([{ members: ['a', 'b'] }, { members: ['c'] }], data, 'Navn')).toEqual([]);
    });

    it('tier, når den anden er fraværende, udmeldt eller ikke i nogen gruppe', () => {
        expect(sameNamesAcrossGroups([{ members: ['d'] }, { members: ['e'] }], data, 'Navn')).toEqual([]);
        const ghost = { id: 'x', name: 'Emil Hansen', isGhost: true };
        expect(sameNamesAcrossGroups([{ members: ['a'] }, { members: [ghost] }], data, 'Navn')).toEqual([]);
        expect(sameNamesAcrossGroups([{ members: ['a'] }, { members: ['c'] }], data, 'Navn')).toEqual([]);
    });

    it('tre ens: to i én gruppe og én i en anden er stadig i tvivl', () => {
        const three = [...data, row('f', 'Emil Hansen')];
        expect(sameNamesAcrossGroups([{ members: ['a', 'b'] }, { members: ['f'] }], three, 'Navn'))
            .toEqual([{ key: 'emil hansen', shown: 'Emil Hansen', count: 3 }]);
    });

    it('tæller ikke elever uden navn', () => {
        const blank = [row('p', ''), row('q', ' ')];
        expect(sameNamesAcrossGroups([{ members: ['p'] }, { members: ['q'] }], blank, 'Navn')).toEqual([]);
    });

    it('bruger visningskolonnen, som kortene gør', () => {
        const short = [row('a', 'Emil Hansen', { Kort: 'Emil H' }), row('b', 'Emil Holm', { Kort: 'Emil H' })];
        const groups = [{ members: ['a'] }, { members: ['b'] }];
        expect(sameNamesAcrossGroups(groups, short, 'Navn')).toEqual([]);
        expect(sameNamesAcrossGroups(groups, short, 'Kort')).toHaveLength(1);
    });

    it('i matrix skiller stamgruppens mærkat dem ad', () => {
        const groups = [{ members: ['a'] }, { members: ['b'] }];
        const differ = new Map([['a', 'Group 1'], ['b', 'Group 2']]);
        expect(sameNamesAcrossGroups(groups, data, 'Navn', { origins: differ })).toEqual([]);
        // Samme stamgruppe, eller to stamgrupper med samme emne: samme mærkat
        const same = new Map([['a', 'Klima'], ['b', 'Klima']]);
        expect(sameNamesAcrossGroups(groups, data, 'Navn', { origins: same })).toHaveLength(1);
        // Ingen stamgruppe at skille dem ad med
        expect(sameNamesAcrossGroups(groups, data, 'Navn', { origins: new Map() })).toHaveLength(1);
    });
});

describe('sameNameGroupsText', () => {
    it('ét navn, to elever', () => {
        expect(sameNameGroupsText([{ shown: 'Emil Hansen', count: 2 }])).toBe(
            'To elever hedder Emil Hansen. Ret det ene navn i elevlisten, fx med et forbogstav, '
            + 'så de kan se, hvilken gruppe der er deres.');
    });

    it('ét navn, tre elever', () => {
        expect(sameNameGroupsText([{ shown: 'Emil Hansen', count: 3 }]))
            .toMatch(/^Tre elever hedder Emil Hansen\. Ret navnene i elevlisten/);
    });

    it('flere navne i én samlet tekst, som noten ved importen', () => {
        expect(sameNameGroupsText([{ shown: 'Emil Hansen', count: 2 }, { shown: 'Ida Lund', count: 2 }])).toBe(
            'Nogle elever har samme navn: Emil Hansen (2) og Ida Lund (2). Ret navnene i elevlisten, '
            + 'fx med et forbogstav, så de kan se, hvilken gruppe der er deres.');
    });

    it('matrix siger matrixgruppe', () => {
        expect(sameNameGroupsText([{ shown: 'Emil Hansen', count: 2 }], true)).toMatch(/hvilken matrixgruppe der er deres\.$/);
    });

    it('intet at sige', () => {
        expect(sameNameGroupsText([])).toBe('');
    });
});

describe('noten over grupperne (hints.js)', () => {
    const note = () => allHints.value.find(h => h.id.startsWith('hint:same-name:'));

    beforeEach(() => {
        dismissedIds.value = new Set();
        state.currentClass = {
            filename: 'test',
            data: [row('a', 'Emil Hansen'), row('b', 'Emil Hansen'), row('c', 'Bo Dahl'), row('d', 'Ida Lund')],
            columns: ['Navn', 'Karakter'],
            rules: [], matrixRules: [], settings: {}, separations: [], topics: [],
        };
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['a', 'c'] },
            { name: 'Group 2', members: ['b', 'd'] },
        ];
        state.storedMatrixGroups = [];
        state.matrixGroupsStale = false;
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('står over grupperne som en blå note, kun med navnet', () => {
        const h = note();
        expect(h).toBeTruthy();
        expect(h.kind).toBe('info');
        expect(h.anchor).toBeUndefined();
        expect(isRecipeHint(h)).toBe(false);
        expect(bannerHints.value.some(b => b.id === h.id)).toBe(true);
        expect(h.text).toMatch(/^To elever hedder Emil Hansen\./);
        // Ingen andre celler (karakter, niveau)
        expect(h.text).not.toMatch(/12|\(/);
    });

    it('tier, når de står i samme gruppe', () => {
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['a', 'b'] },
            { name: 'Group 2', members: ['c', 'd'] },
        ];
        expect(note()).toBeUndefined();
    });

    it('tier, når den anden er fraværende', () => {
        state.currentClass.data[1]._excluded = true;
        expect(note()).toBeUndefined();
    });

    it('kan lukkes og bliver væk efter en ny dannelse', () => {
        dismiss(note().id);
        expect(bannerHints.value.some(b => b.id.startsWith('hint:same-name:'))).toBe(false);
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['b', 'c'] },
            { name: 'Group 2', members: ['a', 'd'] },
        ];
        expect(bannerHints.value.some(b => b.id.startsWith('hint:same-name:'))).toBe(false);
    });

    it('i matrix kun, når stamgruppen ikke skiller dem ad', () => {
        state.activeView = 'matrix';
        // Hver sin stamgruppe: mærkatet skiller dem ad
        state.storedMatrixGroups = [
            { name: 'Group 1', members: ['a', 'd'] },
            { name: 'Group 2', members: ['b', 'c'] },
        ];
        expect(note()).toBeUndefined();
        // Samme stamgruppe: mærkatet er ens
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['a', 'b'] },
            { name: 'Group 2', members: ['c', 'd'] },
        ];
        expect(note().text).toMatch(/hvilken matrixgruppe der er deres\.$/);
        // En forældet matrix: matrixStaleHint ejer sagen
        state.matrixGroupsStale = true;
        expect(note()).toBeUndefined();
    });
});

describe('sameNameGroupsText med et kort navn', () => {
    it('to punktummer bliver til ét', () => {
        expect(sameNameGroupsText([{ shown: 'Emil H.', count: 2 }])).toMatch(/^To elever hedder Emil H\. Ret det ene navn/);
    });
});
