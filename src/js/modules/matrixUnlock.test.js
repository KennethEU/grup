// unlockMatrixGroups / unlockedMatrixText (Kenneth 7/12 2026).
//
// Når stamgrupperne er nye, passer en låst matrixgruppe ikke længere, og låsen
// ophæves. Kaldestederne (engineRun, restoreGroups, generation) prøves i
// e2e/matrix_drift.spec.ts; her funktionerne selv.
import { describe, it, expect } from 'vitest';
import { unlockMatrixGroups, unlockedMatrixText } from './matrix.js';

describe('unlockMatrixGroups', () => {
    it('ophæver kun låste grupper og giver deres navne', () => {
        const gs = [
            { name: 'Group 1', members: ['a'], locked: true },
            { name: 'Group 2', members: ['b'], locked: false },
            { name: 'Group 3', members: ['c'], locked: true },
        ];
        expect(unlockMatrixGroups(gs)).toEqual(['Gruppe 1', 'Gruppe 3']);
        expect(gs.map(g => g.locked)).toEqual([false, false, false]);
        // Medlemmerne røres ikke
        expect(gs.map(g => g.members)).toEqual([['a'], ['b'], ['c']]);
    });

    it('tåler ingen matrix og huller i listen', () => {
        expect(unlockMatrixGroups(null)).toEqual([]);
        expect(unlockMatrixGroups([null, { name: 'X', members: [] }])).toEqual([]);
    });
});

describe('unlockedMatrixText', () => {
    it('tier uden navne', () => {
        expect(unlockedMatrixText([])).toBeNull();
        expect(unlockedMatrixText(null)).toBeNull();
    });

    it('én og flere grupper, nu og senere', () => {
        expect(unlockedMatrixText(['Gruppe 2'])).toBe(
            'Låsen på matrixgruppen Gruppe 2 er ophævet, fordi stamgrupperne er nye. '
            + 'Vil du have de gamle matrixgrupper tilbage, ligger de under "Tidligere kørsler".');
        const later = unlockedMatrixText(['Gruppe 1', 'Gruppe 2', 'Gruppe 3'], { later: true });
        expect(later).toMatch(/^Låsen på matrixgrupperne Gruppe 1, Gruppe 2 og Gruppe 3 er ophævet/);
        expect(later).toMatch(/dannes på ny, når du går til Matrix-runde/);
    });
});

import { matrixOrigins, matrixOriginDrift, extendMatrixOrigins } from './matrix.js';

describe('extendMatrixOrigins (efternøler i matrixen)', () => {
    const stam = () => ([
        { name: 'Group 1', members: ['a', 'b'] },
        { name: 'Group 2', members: ['c', 'd'] },
    ]);
    const mtx = () => ([
        { name: 'Group 1', members: ['a', 'c'] },
        { name: 'Group 2', members: ['b', 'd'] },
    ]);

    it('tilføjer kun de nye elever, i samme form som matrixOrigins', () => {
        const s = stam(); const m = mtx();
        const snap = matrixOrigins(s, m);
        s[0].members.push('e'); m[1].members.push('e');
        expect(extendMatrixOrigins(snap, s, m, ['e'])).toBe(matrixOrigins(s, m));
    });

    it('skjuler ikke en skævhed, der var der i forvejen', () => {
        const s = stam(); const m = mtx();
        const snap = matrixOrigins(s, m);
        // b flyttes i hånden til Group 2: matrixen er nu skæv
        s[0].members = ['a']; s[1].members.push('b');
        expect(matrixOriginDrift(snap, s, m)).not.toBeNull();
        s[0].members.push('e'); m[0].members.push('e');
        const ext = extendMatrixOrigins(snap, s, m, ['e']);
        expect(matrixOriginDrift(ext, s, m)).toBe(matrixOriginDrift(snap, s, m));
    });

    // 515.: en ny elev kom med i matrixen uden stamgruppe og får en bagefter.
    it('onlyWithoutHome: en elev uden stamgruppe i aftrykket får sin nye med', () => {
        const s = stam(); const m = mtx();
        m[0].members.push('e');
        const snap = matrixOrigins(s, m);
        s[1].members.push('e');
        expect(matrixOriginDrift(snap, s, m)).not.toBeNull();
        const ext = extendMatrixOrigins(snap, s, m, ['e'], { onlyWithoutHome: true });
        expect(ext).toBe(matrixOrigins(s, m));
        expect(matrixOriginDrift(ext, s, m)).toBeNull();
    });

    it('onlyWithoutHome: en elev, der skiftede stamgruppe, bliver en skævhed', () => {
        const s = stam(); const m = mtx();
        const snap = matrixOrigins(s, m);
        s[0].members = ['a']; s[1].members.push('b');
        const ext = extendMatrixOrigins(snap, s, m, ['b'], { onlyWithoutHome: true });
        expect(ext).toBe(snap);
        expect(matrixOriginDrift(ext, s, m)).not.toBeNull();
    });

    it('lader et manglende aftryk være', () => {
        expect(extendMatrixOrigins(null, stam(), mtx(), ['a'])).toBeNull();
        expect(extendMatrixOrigins('ikke json', stam(), mtx(), ['a'])).toBe('ikke json');
    });
});
