// En backup, der er rettet i hånden, med elev-id'er, appen ikke selv laver
// (450. gennemsyn). Fx tallet 7 i stedet for "r-…", eller "R1". Ved åbningen
// får de elever et nyt _rowId (ensureRowIds). Før pegede grupperne og alle
// aftaler så stadig på det gamle id: grupperne stod som spøgelser med navnet
// "7", og ingen aftale holdt. Nu følger grupper og aftaler eleven.
import { beforeEach, describe, expect, it } from 'vitest';
import { classStore } from './classStore.js';
import { restoreBackup } from './backup.js';
import * as api from './api.js';
import { migrateRefsToRowIds } from './students.js';

beforeEach(() => {
    localStorage.clear();
    classStore._invalidateClassesCache();
    window.notifyError = () => {};
});

// Det samme kald som ved åbningen af en klasse (useClasses.js).
function openLikeTheApp(cls, groups) {
    return migrateRefsToRowIds(cls, cls.id_column, {
        separations: cls.separations,
        togetherGroups: cls.togetherGroups,
        preferGroups: cls.preferGroups,
        groupSets: [groups.standard, groups.matrix],
    });
}

describe('håndrettede elev-id\'er i en backup', () => {
    for (const [label, ids] of [['tal', [7, 8, 9]], ['store bogstaver', ['R1', 'R2', 'R3']]]) {
        it(`grupper og aftaler følger eleven (${label})`, async () => {
            const [a, b, c] = ids;
            const backup = [{
                filename: '3a.csv', name: '3.a', id_column: 'Navn', columns: ['Navn'],
                data: [{ Navn: 'Anna', _rowId: a }, { Navn: 'Bo', _rowId: b }, { Navn: 'Cille', _rowId: c }],
                separations: [{ ids: [a, b] }],
                togetherGroups: [{ ids: [b, c] }],
                preferGroups: [{ ids: [a, c] }],
                groups: {
                    standard: [{ name: 'Group 1', members: [a, b] }, { name: 'Group 2', members: [{ id: c, name: 'Cille' }] }],
                    matrix: [{ name: 'Group 1', members: [String(c), a, b] }],
                },
            }];
            expect((await restoreBackup(backup, { collisionMode: 'overwrite' })).written).toBe(1);
            const cls = await api.fetchClass('3a.csv');
            const groups = JSON.parse(localStorage.getItem('grupdk_groups_3a.csv'));

            const mig = openLikeTheApp(cls, groups);
            expect(mig.rowIdsAdded).toBe(3);

            const nameOf = new Map(cls.data.map(r => [r._rowId, r.Navn]));
            const names = list => list.map(m => nameOf.get(typeof m === 'object' ? m.id : m) ?? `spøgelse ${JSON.stringify(m)}`);
            expect(names(cls.separations[0].ids)).toEqual(['Anna', 'Bo']);
            expect(names(cls.togetherGroups[0].ids)).toEqual(['Bo', 'Cille']);
            expect(names(cls.preferGroups[0].ids)).toEqual(['Anna', 'Cille']);
            expect(names(groups.standard[0].members)).toEqual(['Anna', 'Bo']);
            expect(names(groups.standard[1].members)).toEqual(['Cille']);
            expect(names(groups.matrix[0].members)).toEqual(['Cille', 'Anna', 'Bo']);
            // Det gamle id står ikke som navn på kortet.
            expect(groups.standard[0].members.every(m => typeof m === 'string')).toBe(true);

            // Idempotent: anden åbning ændrer intet.
            expect(openLikeTheApp(cls, groups)).toEqual({ rowIdsAdded: 0, refsRemapped: 0 });
        });
    }

    it('et gammelt id på to rækker gælder den første, som opslaget', () => {
        const cls = { id_column: 'Navn', data: [{ Navn: 'Anna', _rowId: 7 }, { Navn: 'Bo', _rowId: 7 }] };
        const sep = [{ ids: [7, 'Bo'] }];
        migrateRefsToRowIds(cls, 'Navn', { separations: sep });
        expect(cls.data[0]._rowId).not.toBe(cls.data[1]._rowId);
        expect(sep[0].ids).toEqual([cls.data[0]._rowId, cls.data[1]._rowId]);
    });

    it('et gyldigt id på to rækker bliver hos den første (uændret)', () => {
        const cls = { id_column: 'Navn', data: [{ Navn: 'Anna', _rowId: 'r1' }, { Navn: 'Bo', _rowId: 'r1' }] };
        const groups = [{ name: 'Group 1', members: ['r1'] }];
        migrateRefsToRowIds(cls, 'Navn', { groupSets: [groups] });
        expect(cls.data[0]._rowId).toBe('r1');
        expect(groups[0].members).toEqual(['r1']);
    });
});
