// "Fortryd" efter et kryds i aftalevinduet (362. gennemsyn).
import { describe, it, expect } from 'vitest';
import { restoreRemovedAgreements, removedAgreement } from './agreementRestore.js';

const a = { ids: ['r1', 'r2'] };
const b = { ids: ['r3', 'r4'] };
const c = { ids: ['r5', 'r6', 'r7'] };

describe('restoreRemovedAgreements', () => {
    it('lægger én aftale tilbage på sin gamle plads', () => {
        const cls = { filename: 'a.json', separations: [a, c] };
        const res = restoreRemovedAgreements(cls, 'a.json', 'separations', [{ index: 1, entry: b }]);
        expect(res).toEqual({ status: 'restored', count: 1, conflicts: 0 });
        expect(cls.separations.map(s => s.ids)).toEqual([a.ids, b.ids, c.ids]);
        expect(cls.separations[1]).not.toBe(b);
    });

    it('lægger flere tilbage i den rækkefølge, de stod (oprydningen)', () => {
        const cls = { filename: 'a.json', togetherGroups: [b] };
        // Givet i en anden rækkefølge end listen: pladsen afgør.
        const res = restoreRemovedAgreements(cls, 'a.json', 'togetherGroups',
            [{ index: 2, entry: c }, { index: 0, entry: a }]);
        expect(res.count).toBe(2);
        expect(cls.togetherGroups.map(s => s.ids)).toEqual([a.ids, b.ids, c.ids]);
    });

    it('rører ikke en anden klasse', () => {
        const cls = { filename: 'b.json', separations: [] };
        expect(restoreRemovedAgreements(cls, 'a.json', 'separations', [{ index: 0, entry: a }]).status).toBe('other-class');
        expect(cls.separations).toEqual([]);
        expect(restoreRemovedAgreements(null, 'a.json', 'separations', [{ index: 0, entry: a }]).status).toBe('other-class');
    });

    it('springer en aftale over, der er lavet igen imens', () => {
        const cls = { filename: 'a.json', separations: [{ ids: ['r1', 'r2'] }] };
        const res = restoreRemovedAgreements(cls, 'a.json', 'separations', [{ index: 0, entry: a }]);
        expect(res).toEqual({ status: 'already', count: 0, conflicts: 0 });
        expect(cls.separations).toHaveLength(1);
    });

    it('"Gerne med én af": rækkefølgen tæller, hovedpersonen står først', () => {
        const cls = { filename: 'a.json', preferGroups: [{ ids: ['r2', 'r1'] }] };
        const res = restoreRemovedAgreements(cls, 'a.json', 'preferGroups', [{ index: 0, entry: a }]);
        expect(res.status).toBe('restored');
        expect(cls.preferGroups.map(s => s.ids)).toEqual([['r1', 'r2'], ['r2', 'r1']]);
    });

    // 446. gennemsyn: dublet-tjekket var følsomt for rækkefølgen, men
    // id'erne gemmes i elevlistens orden. Er en række flyttet, og aftalen
    // lavet igen imens, står de samme elever i en anden orden.
    it('springer en aftale over, der er lavet igen i en anden rækkefølge', () => {
        for (const listKey of ['separations', 'togetherGroups']) {
            const cls = { filename: 'a.json', [listKey]: [{ ids: ['r2', 'r1'] }] };
            const res = restoreRemovedAgreements(cls, 'a.json', listKey, [{ index: 0, entry: a }]);
            expect(res.status).toBe('already');
            expect(cls[listKey]).toHaveLength(1);
        }
    });

    it('"Gerne med én af": makkernes rækkefølge tæller ikke, hovedpersonens gør', () => {
        const cls = { filename: 'a.json', preferGroups: [{ ids: ['r1', 'r4', 'r3'] }] };
        const same = restoreRemovedAgreements(cls, 'a.json', 'preferGroups', [{ index: 0, entry: { ids: ['r1', 'r3', 'r4'] } }]);
        expect(same.status).toBe('already');
        const other = restoreRemovedAgreements(cls, 'a.json', 'preferGroups', [{ index: 0, entry: { ids: ['r3', 'r1', 'r4'] } }]);
        expect(other.status).toBe('restored');
    });

    it('en kortere liste får aftalen sidst, og en manglende liste oprettes', () => {
        const cls = { filename: 'a.json', separations: [] };
        restoreRemovedAgreements(cls, 'a.json', 'separations', [{ index: 5, entry: a }]);
        expect(cls.separations.map(s => s.ids)).toEqual([a.ids]);
        const bare = { filename: 'a.json' };
        restoreRemovedAgreements(bare, 'a.json', 'preferGroups', [{ index: 0, entry: a }]);
        expect(bare.preferGroups.map(s => s.ids)).toEqual([a.ids]);
    });

    it('to klik på Fortryd giver ikke to ens', () => {
        const cls = { filename: 'a.json', separations: [] };
        const removed = [{ index: 0, entry: a }];
        restoreRemovedAgreements(cls, 'a.json', 'separations', removed);
        expect(restoreRemovedAgreements(cls, 'a.json', 'separations', removed).status).toBe('already');
        expect(cls.separations).toHaveLength(1);
    });

    // Gennemsynet 12/12 kl. 20: Fortryd sprang konflikttjekket over, som
    // vinduerne i elevlisten laver, når en aftale laves.
    describe('strider aftalen mod en aftale, der er lavet imens?', () => {
        const data = ['r1', 'r2', 'r3', 'r4'].map(id => ({ _rowId: id, Navn: id }));

        it('Skal sammen kommer ikke tilbage oven i en undgåelse af de samme', () => {
            const cls = { filename: 'a.json', data, togetherGroups: [], separations: [{ ids: ['r1', 'r2'] }] };
            const res = restoreRemovedAgreements(cls, 'a.json', 'togetherGroups', [{ index: 0, entry: a }]);
            expect(res).toEqual({ status: 'conflict', count: 0, conflicts: 1 });
            expect(cls.togetherGroups).toEqual([]);
        });

        it('heller ikke via en anden Skal sammen (r1+r3 og r3+r2, undgå r1+r2)', () => {
            const cls = { filename: 'a.json', data, togetherGroups: [{ ids: ['r3', 'r2'] }],
                separations: [{ ids: ['r1', 'r2'] }] };
            expect(restoreRemovedAgreements(cls, 'a.json', 'togetherGroups',
                [{ index: 0, entry: { ids: ['r1', 'r3'] } }]).status).toBe('conflict');
            expect(cls.togetherGroups).toHaveLength(1);
        });

        it('en undgåelse kommer ikke tilbage oven i Skal sammen, men gerne oven i Gerne med én af', () => {
            const cls = { filename: 'a.json', data, togetherGroups: [{ ids: ['r1', 'r2'] }], separations: [] };
            expect(restoreRemovedAgreements(cls, 'a.json', 'separations', [{ index: 0, entry: a }]).status).toBe('conflict');
            // Som i elevlisten (handleSeparateAction): undgåelsen vinder.
            const pref = { filename: 'a.json', data, preferGroups: [{ ids: ['r2', 'r1'] }], separations: [] };
            expect(restoreRemovedAgreements(pref, 'a.json', 'separations', [{ index: 0, entry: a }]).status).toBe('restored');
        });

        it('Gerne med én af kommer ikke tilbage med en makker, hovedpersonen skal undgå', () => {
            const cls = { filename: 'a.json', data, preferGroups: [], separations: [{ ids: ['r2', 'r1'] }] };
            expect(restoreRemovedAgreements(cls, 'a.json', 'preferGroups', [{ index: 0, entry: a }]).status).toBe('conflict');
            expect(cls.preferGroups).toEqual([]);
        });

        // 626. gennemsyn: undgåelsen stod der allerede, da krydset blev trykket.
        it('Gerne med én af kommer tilbage, når striden stod der i forvejen', () => {
            const cls = { filename: 'a.json', data, preferGroups: [], separations: [{ ids: ['r2', 'r1'] }] };
            const removed = removedAgreement(cls, 'preferGroups', 0, a);
            expect(restoreRemovedAgreements(cls, 'a.json', 'preferGroups', [removed]))
                .toEqual({ status: 'restored', count: 1, conflicts: 0 });
            // Kun aftalen selv lægges i klassen, ikke mærket.
            expect(cls.preferGroups).toEqual([a]);
        });

        it('men ikke, når undgåelsen er lavet efter krydset', () => {
            const cls = { filename: 'a.json', data, preferGroups: [], separations: [] };
            const removed = removedAgreement(cls, 'preferGroups', 0, a);
            cls.separations.push({ ids: ['r1', 'r2'] });
            expect(restoreRemovedAgreements(cls, 'a.json', 'preferGroups', [removed]).status).toBe('conflict');
        });

        it('oprydningen: de andre kommer tilbage, og tallet siger, hvor mange der ikke gjorde', () => {
            const cls = { filename: 'a.json', data, togetherGroups: [], separations: [{ ids: ['r1', 'r2'] }] };
            const res = restoreRemovedAgreements(cls, 'a.json', 'togetherGroups',
                [{ index: 0, entry: a }, { index: 1, entry: b }]);
            expect(res).toEqual({ status: 'restored', count: 1, conflicts: 1 });
            expect(cls.togetherGroups.map(g => g.ids)).toEqual([b.ids]);
        });

        it('uden andre aftaler kommer de tilbage som før', () => {
            const cls = { filename: 'a.json', data, togetherGroups: [], separations: [{ ids: ['r3', 'r4'] }] };
            expect(restoreRemovedAgreements(cls, 'a.json', 'togetherGroups', [{ index: 0, entry: a }]).status).toBe('restored');
        });
    });
});
