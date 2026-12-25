// "Opløs gruppen" (gennemgang 3, Kenneths ja 22/12 2026). Navnene er opdigtede.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from './state.js';
import * as storage from './storage.js';
import { canDissolve, dissolveGroup } from './dissolveGroup.js';
import { ghostRemovedStudents } from './classActions.js';
import { buildStudentIndex } from './students.js';
import { separationConflictIds } from './placement.js';
import { placementCtx } from './placementContext.js';

// groups: [['a', 'b-', …], …]. Et minus bagest: fraværende. Et ! forrest: låst gruppe.
function open(groups, extra = {}, { matrix = false, rows = {} } = {}) {
    const data = [];
    const stored = groups.map((cells, i) => {
        const locked = cells[0] === '!';
        const members = (locked ? cells.slice(1) : cells).map(cell => {
            const id = cell.replace('-', '');
            data.push({ _rowId: id, Navn: id.toUpperCase(), ...(rows[id] || {}), ...(cell.endsWith('-') ? { _excluded: true } : {}) });
            return id;
        });
        return { name: `Group ${i + 1}`, topic: null, members, locked };
    });
    state.currentClass = { filename: 'timen.csv', name: 'Timen', columns: ['Navn', 'Køn'], id_column: 'Navn', data, rules: [], matrixRules: [],
        topics: [], separations: [], togetherGroups: [], preferGroups: [], hiddenColumns: [], settings: { groupTarget: 4 }, matrixSettings: {}, ...extra };
    state.displayColumn = 'Navn';
    state.activeView = matrix ? 'matrix' : 'standard';
    state.storedStandardGroups = matrix ? null : stored;
    state.storedMatrixGroups = matrix ? stored : null;
    state.matrixGroupsStale = false;
}
const groups = () => state.storedStandardGroups || state.storedMatrixGroups;
const members = () => groups().map(g => [g.name, [...g.members]]);
const can = (n) => canDissolve(groups()[n - 1], groups(), state.activeView === 'matrix', buildStudentIndex(state.currentClass.data));
const said = (fn) => window[fn].mock.calls.map(c => String(c[0])).join('\n');
const undo = () => window.notify.mock.calls.at(-1)[3].run();

beforeEach(() => {
    localStorage.clear();
    for (const fn of ['notify', 'notifyInfo', 'notifySuccess', 'notifyError']) window[fn] = vi.fn();
});

describe('canDissolve: hvornår kortet tilbyder "Opløs gruppen"', () => {
    it('en eller to tilbage, når nogen er væk', () => {
        open([['a', 'b-', 'c-', 'd-'], ['e', 'f', 'g-', 'h-'], ['i', 'j', 'k', 'l-'], ['m', 'n'], ['o', 'p', 'q', 'r']]);
        expect([1, 2, 3, 4, 5].map(can)).toEqual([true, true, false, false, false]);
    });
    it('ikke en låst gruppe, en gruppe uden nogen til stede, eller når der ingen steder er at gå hen', () => {
        open([['!', 'a', 'b-'], ['c-', 'd-'], ['e', 'f-']]);
        expect([1, 2, 3].map(can)).toEqual([false, false, false]);
        open([['a', 'b-'], ['c-', 'd-']]);
        expect(can(1)).toBe(false);
    });
    it('en elev i papirkurven tæller, til eleven er tilbage eller står i en anden gruppe', () => {
        open([['a', 'b'], ['c', 'd', 'e', 'f']]);
        state.currentClass.data.push({ _rowId: 'x', Navn: 'X', _excluded: true });
        expect(can(1)).toBe(false);
        state.storedStandardGroups[0].absentIds = ['x'];
        expect(can(1)).toBe(true);
        state.storedStandardGroups[1].members.push('x');
        expect(can(1)).toBe(false);
        state.storedStandardGroups[1].members.pop();
        state.currentClass.data.at(-1)._excluded = false;
        expect(can(1)).toBe(false);
    });
    it('en slettet elev på kortet mangler også', () => {
        open([['a'], ['c', 'd', 'e']]);
        expect(can(1)).toBe(false);
        state.storedStandardGroups[0].members.push({ id: 'væk', name: 'Væk', isGhost: true });
        expect(can(1)).toBe(true);
    });
    it('i matrixen tæller det også, at gruppen er klart mindre end den største', () => {
        const sizes = [['a'], ['b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']];
        open(sizes, {}, { matrix: true });
        expect([1, 2, 3].map(can)).toEqual([true, false, false]);
        open(sizes);        // en lille stamgruppe kan være meningen (Opdel)
        expect([1, 2, 3].map(can)).toEqual([false, false, false]);
    });
});

describe('dissolveGroup', () => {
    it('fordeler dem, der er her, på de mindste grupper og siger, hvem der er væk', () => {
        open([['a', 'b', 'c-', 'd-'], ['e', 'f', 'g', 'h'], ['i', 'j', 'k'], ['l', 'm', 'n']]);
        dissolveGroup('Group 1');
        expect(groups().map(g => g.name)).toEqual(['Group 2', 'Group 3', 'Group 4']);
        expect(groups().map(g => g.members.length)).toEqual([4, 4, 4]);
        expect(state.currentClass.data.filter(s => s._excluded).map(s => s._rowId)).toEqual(['c', 'd']);
        const text = said('notify');
        expect(text).toMatch(/^Gruppe 1 er opløst:\n/);
        expect(text).toMatch(/A → Gruppe [34]\n/);
        expect(text).toMatch(/B → Gruppe [34]\n/);
        expect(text).toMatch(/C og D er væk og står nu uden gruppe\. Brug "Tilføj efternøler", når de kommer\./);
        expect(window.notifyInfo).not.toHaveBeenCalled();
        const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => localStorage.getItem(k).includes('Group 2')) || '') || 'null');
        expect(JSON.stringify(stored)).not.toContain('Group 1');
    });

    it('Fortryd lægger alt tilbage: pladsen, rækkefølgen, låsen på de andre og emnet', () => {
        open([['e', 'f', 'g'], ['a', 'c-', 'b', 'd-'], ['!', 'i', 'j', 'k'], ['l', 'm', 'n']], { topics: ['EU', 'NATO', 'FN', 'USA'] });
        ['EU', 'NATO', 'FN', 'USA'].forEach((t, i) => { groups()[i].topic = t; storage.saveTopic(`Group ${i + 1}`, t, 'S_'); });
        const before = JSON.stringify(state.storedStandardGroups);
        dissolveGroup('Group 2');
        expect(groups().map(g => g.members.length)).toEqual([4, 3, 4]);   // den låste er urørt
        expect(said('notify')).toMatch(/Emnet "NATO" har nu ingen gruppe\./);
        expect(storage.getTopic('Group 2', 'S_')).toBe(null);
        undo();
        expect(JSON.stringify(state.storedStandardGroups)).toBe(before);
        expect(storage.getTopic('Group 2', 'S_')).toBe('NATO');
        expect(said('notifySuccess')).toBe('Gruppe 2 er tilbage.');
    });

    it('har en anden gruppe samme emne, siges der intet om emnet', () => {
        open([['a', 'b-'], ['c', 'd'], ['e', 'f']], { topics: ['EU', 'NATO'] });
        ['EU', 'eu', 'NATO'].forEach((t, i) => { groups()[i].topic = t; });
        dissolveGroup('Group 1');
        expect(said('notify')).not.toMatch(/Emnet/);
    });

    // 594. gennemsyn: Fortryd huskede kun id'erne, så en elev, der blev meldt ud
    // med "Erstat elevlisten" imens, kom tilbage som "(uden navn)" uden spøgelses-mærke.
    // a er flyttet over i en anden gruppe, b var væk, og d står i en anden gruppe.
    it.each([false, true])('en elev meldt ud siden kommer tilbage med navn og mærke (matrix: %s)', (matrix) => {
        open([['a', 'b-', 'c-'], ['d', 'e', 'f']], {}, { matrix });
        dissolveGroup('Group 1');
        const removed = state.currentClass.data.filter(r => ['a', 'b', 'd'].includes(r._rowId));
        state.currentClass.data = state.currentClass.data.filter(r => !removed.includes(r));
        ghostRemovedStudents(removed);
        undo();
        const ghost = (id) => ({ id, name: id.toUpperCase(), isGhost: true, _ghost: true });
        expect(members()).toEqual([
            ['Group 1', [ghost('a'), ghost('b'), 'c']],
            ['Group 2', [ghost('d'), 'e', 'f']],
        ]);
    });

    it('Fortryd rører ikke nyere ændringer', () => {
        open([['a', 'b-'], ['c', 'd', 'e'], ['f', 'g', 'h', 'i']]);
        dissolveGroup('Group 1');
        const run = window.notify.mock.calls.at(-1)[3].run;
        state.storedStandardGroups[0].members.pop();
        const now = JSON.stringify(members());
        run();
        expect(JSON.stringify(members())).toBe(now);
        expect(said('notifyInfo')).toMatch(/Grupperne er ændret siden, så Gruppe 1 kan ikke lægges tilbage/);
        // En anden klasse med tilfældigvis de samme grupper.
        window.notifyInfo.mockClear();
        state.currentClass.filename = 'en-anden.csv';
        run();
        expect(JSON.stringify(members())).toBe(now);
        expect(said('notifyInfo')).toMatch(/kun lægges tilbage i den klasse/);
    });

    it('en undgåelse holdes, også når den gruppe er den mindste, og ellers siges det', () => {
        open([['a', 'b-'], ['c', 'd'], ['e', 'f', 'g', 'h']], { separations: [{ ids: ['a', 'c'] }] });
        dissolveGroup('Group 1');
        expect(groups()[1].members).toContain('a');
        expect(window.notifyInfo).not.toHaveBeenCalled();

        open([['a', 'b-'], ['c', 'd'], ['e', 'f']], { separations: [{ ids: ['a', 'c'] }, { ids: ['a', 'e'] }] });
        dissolveGroup('Group 1');
        expect(said('notifyInfo')).toMatch(/A er sat sammen med [CE] i Gruppe [23], selvom de helst skal undgå hinanden\. Der var ingen bedre plads\./);
    });

    it('to med Skal sammen følges ad, og en partner i en anden gruppe trækker', () => {
        for (let k = 0; k < 20; k++) {
            open([['a', 'b', 'x-'], ['c', 'd', 'e'], ['f', 'g', 'h'], ['i', 'j', 'k']], { togetherGroups: [{ ids: ['a', 'b'] }] });
            dissolveGroup('Group 1');
            expect(groups().filter(g => g.members.includes('a') && g.members.includes('b'))).toHaveLength(1);
        }
        open([['a', 'x-'], ['c', 'd'], ['f', 'g', 'h', 'i']], { togetherGroups: [{ ids: ['a', 'f'] }] });
        dissolveGroup('Group 1');
        expect(groups()[1].members).toContain('a');
        // Partneren sidder i en låst gruppe: det siges.
        window.notifyInfo.mockClear();
        open([['a', 'x-'], ['c', 'd'], ['!', 'f', 'g']], { togetherGroups: [{ ids: ['a', 'f'] }] });
        dissolveGroup('Group 1');
        expect(said('notifyInfo')).toMatch(/A skulle sammen med F, men er sat i Gruppe 2/);
    });

    it('to med Skal sammen vælger for begge: den ene trækkes ikke hen til en, den skal undgå', () => {
        for (let k = 0; k < 20; k++) {
            window.notifyInfo.mockClear();
            open([['a', 'b', 'x-'], ['c', 'd'], ['e', 'f', 'g']],
                { togetherGroups: [{ ids: ['a', 'b'] }], separations: [{ ids: ['b', 'c'] }] });
            dissolveGroup('Group 1');
            expect(groups()[1].members).toEqual(expect.arrayContaining(['a', 'b']));
            expect(window.notifyInfo).not.toHaveBeenCalled();
        }
    });

    it('en Skal sammen-partner uden gruppe nævnes ikke som "i en anden gruppe"', () => {
        open([['a', 'b-'], ['c', 'd']], { togetherGroups: [{ ids: ['a', 'b'] }] });
        dissolveGroup('Group 1');
        expect(window.notifyInfo).not.toHaveBeenCalled();
    });

    it('Klyng: rækkefølgen sætter ikke en af de to alene, når de kan bytte', () => {
        // a er den eneste med Spansk uden for Gruppe 3, b kan stå hvor som helst.
        const lang = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { Køn: v }]));
        const rows = lang({ b: 'Fransk', a: 'Spansk', c: 'Spansk', d: 'Fransk', e: 'Fransk', f: 'Fransk', g: 'Tysk', h: 'Tysk' });
        for (let k = 0; k < 40; k++) {
            window.notifyInfo.mockClear();
            open([['b', 'a', 'x-'], ['c', 'd', 'e'], ['f', 'g', 'h']],
                { rules: [{ type: 'cluster', column: 'Køn' }], settings: { groupTarget: 3 } }, { rows });
            dissolveGroup('Group 1');
            expect(groups()[0].members).toContain('a');
            expect(groups()[1].members).toContain('b');
            expect(window.notifyInfo).not.toHaveBeenCalled();
        }
    });

    it('to elever: den første tager ikke pladsen fra den, der kun kan stå ét sted (620.)', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        // A kan stå begge steder, B kun i Gruppe 2. Før kom begge i Gruppe 2 (5 og 3).
        const cells = [['a', 'b', 'x-', 'y-'], ['c', 'd', 'e'], ['f', 'g', 'h'], ['v-', 'w-']];
        open(cells, { separations: [{ ids: ['b', 'f'] }] });
        dissolveGroup('Group 1');
        // Gruppe 4, hvor alle er væk, får ingen, selv om den er mindst.
        expect(members()).toEqual([['Group 2', ['c', 'd', 'e', 'b']], ['Group 3', ['f', 'g', 'h', 'a']], ['Group 4', ['v', 'w']]]);
        expect(said('notify')).toContain('A → Gruppe 3');
        expect(said('notify')).toContain('B → Gruppe 2');
        vi.restoreAllMocks();
    });
    it('fuldt lager: det siges, at gruppen kommer igen efter en genindlæsning', () => {
        open([['a', 'b-'], ['c', 'd']]);
        const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Object.assign(new Error('fuldt'), { name: 'QuotaExceededError' }); });
        try { dissolveGroup('Group 1'); } finally { setItem.mockRestore(); }
        expect(said('notifyError')).toMatch(/Gruppe 1 er opløst på skærmen, men grupperne kunne ikke gemmes/);
    });

    it('er emnet fjernet fra klassens emner imens, kommer gruppen tilbage uden emne', () => {
        open([['a', 'b-'], ['c', 'd']], { topics: ['EU', 'NATO'] });
        groups()[0].topic = 'EU'; groups()[1].topic = 'NATO';
        dissolveGroup('Group 1');
        state.currentClass.topics = ['NATO'];
        undo();
        expect(groups()[0].topic).toBe(null);
        expect(storage.getTopic('Group 1', 'S_')).toBe(null);
    });

    it('en gruppe, hvor alle er væk, får ingen', () => {
        for (let k = 0; k < 20; k++) {
            open([['a', 'b-'], ['c-', 'd-'], ['e', 'f', 'g']]);
            dissolveGroup('Group 1');
            expect(groups().map(g => g.members.length)).toEqual([2, 4]);
        }
    });

    it('Klyng: eleven kommer hen til en med samme værdi, ellers siges det', () => {
        const rows = { a: { Køn: 'Spansk' }, b: { Køn: 'Spansk' }, c: { Køn: 'Fransk' }, d: { Køn: 'Tysk' }, e: { Køn: 'Tysk' }, f: { Køn: 'Spansk' }, g: { Køn: 'Fransk' } };
        const rules = [{ type: 'cluster', column: 'Køn' }];
        open([['a', 'b-'], ['c', 'd', 'e'], ['f', 'g']], { rules }, { rows });
        dissolveGroup('Group 1');
        expect(groups()[1].members).toContain('a');
        expect(window.notifyInfo).not.toHaveBeenCalled();
        // Den anden med Spansk sidder i en låst gruppe.
        open([['a', 'b-'], ['c', 'd', 'e'], ['!', 'f', 'g']], { rules }, { rows });
        dissolveGroup('Group 1');
        expect(said('notifyInfo')).toMatch(/^Noget kunne ikke overholdes:\nA er den eneste med "Spansk" i Gruppe 2/);
    });

    it('i matrixen: stamgrupperne er urørte, og én fra hver stamgruppe holdes', () => {
        const homes = [{ name: 'Group 1', members: ['a', 'c', 'e'] }, { name: 'Group 2', members: ['b', 'd', 'f'] }, { name: 'Group 3', members: ['g', 'h'] }];
        open([['g', 'a-', 'b-'], ['c', 'd', 'h'], ['e', 'f']], { matrixSettings: { matrixRepresentationType: 'group' } }, { matrix: true });
        state.storedStandardGroups = homes;
        const before = JSON.stringify(state.storedStandardGroups);
        dissolveGroup('Group 1', true);
        expect(state.storedMatrixGroups.map(g => g.members)).toEqual([['c', 'd', 'h'], ['e', 'f', 'g']]);
        expect(JSON.stringify(state.storedStandardGroups)).toBe(before);
        undo();
        expect(state.storedMatrixGroups.map(g => g.members)).toEqual([['g', 'a', 'b'], ['c', 'd', 'h'], ['e', 'f']]);
    });

    it('i matrixen gælder matrixens regler, ikke stamgruppernes', () => {
        const rows = { a: { Køn: 'A' }, c: { Køn: 'A' }, d: { Køn: 'B' }, e: { Køn: 'B' }, f: { Køn: 'B' }, g: { Køn: 'B' } };
        const separate = [{ type: 'separate', column: 'Køn', value: 'A' }];
        open([['a', 'x-'], ['c', 'd'], ['e', 'f', 'g']], { matrixRules: separate }, { matrix: true, rows });
        dissolveGroup('Group 1', true);
        expect(groups()[1].members).toContain('a');
        open([['a', 'x-'], ['c', 'd'], ['e', 'f', 'g']], { rules: separate }, { matrix: true, rows });
        dissolveGroup('Group 1', true);
        expect(groups()[0].members).toContain('a');
    });

    it('tilfældige klasser: alle til stede står ét sted, intet undgåeligt brydes, og Fortryd giver det samme igen', () => {
        let seed = 20261222;
        const R = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32; };
        let tried = 0, moved = 0;
        for (let k = 0; k < 1500; k++) {
            let id = 0;
            const cells = Array.from({ length: 3 + Math.floor(R() * 4) }, (_, g) => [
                ...(g && R() < 0.15 ? ['!'] : []),
                ...Array.from({ length: 2 + Math.floor(R() * 4) }, () => `s${id++}${R() < 0.35 ? '-' : ''}`)]);
            const pick = () => `s${Math.floor(R() * id)}`;
            const pairs = (n) => Array.from({ length: n }, () => ({ ids: [...new Set([pick(), pick()])] })).filter(p => p.ids.length > 1);
            const rows = Object.fromEntries(Array.from({ length: id }, (_, i) => [`s${i}`, { Køn: ['A', 'B', 'C', ''][Math.floor(R() * 4)] }]));
            const rules = [{ type: 'cluster', column: 'Køn' }, { type: 'distribute', column: 'Køn' }, { type: 'separate', column: 'Køn', value: 'A' }].filter(() => R() < 0.4);
            open(cells, { separations: pairs(4), togetherGroups: R() < 0.3 ? pairs(1) : [], rules }, { rows });
            const n = groups().findIndex((_, i) => can(i + 1)) + 1;
            if (!n) continue;
            tried++;
            const before = JSON.stringify(state.storedStandardGroups);
            const group = groups()[n - 1];
            const byId = buildStudentIndex(state.currentClass.data);
            const here = group.members.filter(m => !byId.get(m)._excluded);
            const others = groups().filter(g => g !== group).map(g => ({ name: g.name, locked: g.locked, members: [...g.members] }));
            dissolveGroup(group.name);
            const after = members();
            expect(after.map(([name]) => name)).toEqual(others.map(g => g.name));
            for (const g of others) {
                const now = after.find(([name]) => name === g.name)[1];
                expect(now.slice(0, g.members.length)).toEqual(g.members);
                const added = now.slice(g.members.length);
                if (g.locked || !g.members.some(m => !byId.get(m)._excluded)) expect(added).toEqual([]);
                moved += added.length;
                expect(added.every(m => here.includes(m))).toBe(true);
            }
            for (const m of here) expect(after.filter(([, list]) => list.includes(m))).toHaveLength(1);
            // Én elev uden aftaler om Skal sammen og uden Adskil: en undgåelse brydes kun, når alle steder har en.
            if (here.length === 1 && !state.currentClass.togetherGroups.length && !rules.some(r => r.type === 'separate')) {
                const ctx = placementCtx(false);
                const conflicts = (g) => separationConflictIds(byId.get(here[0]), g, ctx).length;
                const open_ = others.filter(g => !g.locked && g.members.some(m => !byId.get(m)._excluded));
                const chosen = others.find(g => after.find(([name]) => name === g.name)[1].includes(here[0]));
                expect(conflicts(chosen)).toBe(Math.min(...open_.map(conflicts)));
            }
            undo();
            expect(JSON.stringify(state.storedStandardGroups)).toBe(before);
        }
        expect(tried).toBeGreaterThan(500);
        expect(moved).toBeGreaterThan(tried);
    });
});
