// Tallene under en Fordel-regel (gennemgang 2, Kenneths ja 22/12 2026).
import { describe, it, expect } from 'vitest';
import { spreadCounts, spreadText } from './spreadCounts.js';
import { buildStudentIndex } from './students.js';

// "K K D-" bliver til tre elever: to K'er og en fraværende D.
function setup(...groups) {
    const data = [];
    const list = groups.map((cells, g) => ({
        name: `Group ${g + 1}`,
        members: cells.map(cell => {
            const _rowId = `r${data.length}`;
            const absent = cell.endsWith('-');
            data.push({ _rowId, Køn: absent ? cell.slice(0, -1) : cell, ...(absent ? { _excluded: true } : {}) });
            return _rowId;
        }),
    }));
    return { data, list };
}
const count = ({ data, list }, order) => spreadCounts(list, buildStudentIndex(data), 'Køn', data, order);

describe('spreadCounts: tallene ved Fordel', () => {
    it('tæller hver værdi i kortenes rækkefølge, også en gruppe uden værdien', () => {
        const s = setup(['Dreng', 'Pige', 'Pige'], ['Pige', 'Pige'], ['Pige', 'Dreng', 'Dreng']);
        expect(count(s)).toEqual([
            { value: 'Dreng', counts: [1, 0, 2] },
            { value: 'Pige', counts: [2, 2, 1] },
        ]);
    });

    it('kun elever, der er til stede; en tom celle er ikke en værdi', () => {
        const s = setup(['Dreng', 'Dreng-', ''], ['Dreng', '  ']);
        expect(count(s)).toEqual([{ value: 'Dreng', counts: [1, 1] }]);
    });

    it('"dreng" og " Dreng " er samme værdi, skrevet som den oftest står', () => {
        const s = setup(['Dreng', 'dreng'], [' Dreng ']);
        expect(count(s)).toEqual([{ value: 'Dreng', counts: [2, 1] }]);
    });

    it('en rangeret kolonne står i sin rækkefølge, tal i talorden', () => {
        const ranked = setup(['Høj', 'Lav', 'Middel'], ['Lav', 'Ukendt']);
        expect(count(ranked, ['Lav', 'Middel', 'Høj']).map(v => v.value)).toEqual(['Lav', 'Middel', 'Høj', 'Ukendt']);
        const numbers = setup(['10', '4', '-3'], ['12', '4']);
        // Et minus bagest er testens tegn for fravær; -3 har det forrest.
        expect(count(numbers).map(v => v.value)).toEqual(['-3', '4', '10', '12']);
    });

    it('et slettet medlem, ingen grupper og ingen kolonne giver ikke en fejl', () => {
        const s = setup(['Dreng']);
        s.list[0].members.push('findes-ikke');
        expect(count(s)).toEqual([{ value: 'Dreng', counts: [1] }]);
        expect(spreadCounts([], new Map(), 'Køn', [], undefined)).toEqual([]);
        expect(spreadCounts(s.list, buildStudentIndex(s.data), '', s.data, undefined)).toEqual([]);
        // Et kolonnenavn, som ethvert JavaScript-objekt har.
        expect(spreadCounts(s.list, buildStudentIndex(s.data), 'constructor', s.data, undefined)).toEqual([]);
    });
});

describe('spreadText: linjen i opskriften', () => {
    const v = (value, ...counts) => ({ value, counts });
    it('skriver tallene ud, når de er få', () => {
        expect(spreadText([v('Dreng', 1, 1, 1), v('Pige', 4, 3, 3)])).toBe('Dreng pr. gruppe: 1, 1, 1 · Pige: 4, 3, 3');
        expect(spreadText([])).toBe('');
    });
    it('med mange værdier eller mange grupper står det mindste og det største tal', () => {
        expect(spreadText([v('Blå', 1, 2), v('Grøn', 1, 1), v('Gul', 0, 1), v('Rød', 2, 2)]))
            .toBe('Blå pr. gruppe: 1 til 2 · Grøn: 1 · Gul: 0 til 1 · Rød: 2');
        expect(spreadText([{ value: 'Dreng', counts: new Array(12).fill(1) }])).toBe(`Dreng pr. gruppe: ${new Array(12).fill(1).join(', ')}`);
        expect(spreadText([{ value: 'Dreng', counts: new Array(13).fill(1) }])).toBe('Dreng pr. gruppe: 1');
    });
    it('højst otte led', () => {
        const many = (n) => Array.from({ length: n }, (_, i) => v(`V${i}`, 1, 0));
        expect(spreadText(many(8)).split(' · ')).toHaveLength(8);
        expect(spreadText(many(9)).split(' · ')).toHaveLength(8);
        expect(spreadText(many(9))).toMatch(/V6: 0 til 1 · og 2 værdier til$/);
    });
});
