// Fund fra den grundige gennemgang 22/12 2026 (docs/gennemgang-2026-12.md):
// "Stamgrupperne er ændret" kom, når læreren gav en stamgruppe et emne efter
// matrixen, selv om matrixen stadig passede.
import { describe, it, expect } from 'vitest';
import { matrixOrigins, matrixOriginDrift, extendMatrixOrigins } from './matrix.js';

const stam = (...topics) => [0, 1, 2].map(i => ({ name: `Group ${i + 1}`, topic: topics[i] || '', members: [1, 2, 3].map(n => `r${i * 3 + n}`) }));
const matrix = () => [1, 2, 3].map(n => ({ name: `Group ${n}`, members: [`r${n}`, `r${n + 3}`, `r${n + 6}`] }));
const drift = (before, after, rep) => matrixOriginDrift(matrixOrigins(before, matrix(), rep), after, matrix());

describe('et emne på en stamgruppe efter matrixen', () => {
    it('"Én fra hver gruppe": emnerne er ligegyldige', () => {
        expect(drift(stam(), stam('Klima'), 'group')).toBeNull();
        expect(drift(stam('Klima', 'EU'), stam('EU', 'Klima'), 'group')).toBeNull();
        expect(drift(stam(), stam('Klima', 'Klima'), 'group')).toBeNull();
    });
    it('"Én fra hvert emne": et emne, ingen andre har, gør ikke matrixen skæv', () => {
        expect(drift(stam(), stam('Klima', 'EU', 'Medier'), 'topic')).toBeNull();
        expect(drift(stam('Klima', 'eu', 'Medier'), stam('Klima', 'EU', 'Medier'), 'topic')).toBeNull();
        expect(drift(stam('Klima', 'EU', 'Medier'), stam('Klima', 'EU', 'Kultur'), 'topic')).toBeNull();
        expect(drift(stam('Klima', 'EU', 'Medier'), stam('Klima', 'EU', ''), 'topic')).toBeNull();
    });
    it('men to med samme emne, et bytte og et delt emne gør', () => {
        expect(drift(stam('Klima', 'EU', 'Medier'), stam('Klima', 'Klima', 'Medier'), 'topic')).not.toBeNull();
        expect(drift(stam(), stam('Klima', 'Klima'), 'topic')).not.toBeNull();
        expect(drift(stam('Klima', 'EU', 'Medier'), stam('EU', 'Klima', 'Medier'), 'topic')).not.toBeNull();
        expect(drift(stam('Klima', 'Klima', 'Medier'), stam('Klima', 'EU', 'Medier'), 'topic')).not.toBeNull();
    });
    it('en flyttet elev gør stadig, med begge valg', () => {
        for (const rep of ['group', 'topic']) {
            const after = stam('Klima', 'EU', 'Medier');
            after[1].members.push(after[0].members.shift());
            expect(drift(stam('Klima', 'EU', 'Medier'), after, rep)).toContain('r1=Group 2');
        }
    });
    it('en efternøler i aftrykket ændrer ikke valget', () => {
        const snap = matrixOrigins(stam(), matrix(), 'group');
        const after = stam('Klima', 'Klima');
        const m = matrix();
        after[0].members.push('r99');
        m[0].members.push('r99');
        expect(matrixOriginDrift(extendMatrixOrigins(snap, after, m, ['r99']), after, m)).toBeNull();
    });
});
