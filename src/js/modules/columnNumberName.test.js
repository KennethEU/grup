// En kolonne med et tal som navn ("2025") (kritisk gennemgang 2.10).
// JavaScript lægger altid en heltalsnøgle forrest i et objekt, så rækkernes
// nøgler kan ikke bære kolonnens plads. Gemmet og fortryd må ikke flytte den.
import { describe, it, expect, beforeEach } from 'vitest';
import { classStore } from './classStore.js';
import { state, pushUndo, undo, clearUndoHistory } from './state.js';
import { reorderColumns } from './columnActions.js';

const save = (filename, cls) => classStore.updateClass(filename, {
    data: cls.data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {},
    matrixRules: [], topics: [], columnOrders: {}, columns: cls.columns,
});

describe('kolonnen "2025"', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        clearUndoHistory();
    });

    it('står, hvor importen satte den', () => {
        const { filename } = classStore.createClass('Tal', 'Navn,Køn,2025\nAnna,K,4\nBo,M,7\n', true);
        expect(classStore.getClass(filename).content.columns).toEqual(['Navn', 'Køn', '2025']);
    });

    it('bliver, hvor læreren flytter den, også efter gem og genindlæsning', () => {
        const { filename } = classStore.createClass('Tal2', 'Navn,Køn,2025\nAnna,K,4\nBo,M,7\n', true);
        const cls = classStore.getClass(filename).content;
        expect(reorderColumns(cls, ['Navn', '2025', 'Køn']).ok).toBe(true);
        save(filename, cls);
        classStore._invalidateClassesCache();
        expect(classStore.getClass(filename).content.columns).toEqual(['Navn', '2025', 'Køn']);
        // Og en kolonne, læreren flytter bagest, bliver bagest.
        expect(reorderColumns(cls, ['Køn', 'Navn', '2025']).ok).toBe(true);
        save(filename, cls);
        classStore._invalidateClassesCache();
        expect(classStore.getClass(filename).content.columns).toEqual(['Køn', 'Navn', '2025']);
    });

    it('fortryd flytter den ikke forrest', () => {
        const { filename } = classStore.createClass('Tal3', 'Navn,Køn,2025\nAnna,K,4\nBo,M,7\n', true);
        state.currentClass = classStore.getClass(filename).content;
        pushUndo();
        state.currentClass.data[0].Navn = 'Anne';
        undo();
        expect(state.currentClass.columns).toEqual(['Navn', 'Køn', '2025']);
        state.currentClass = null;
    });
});
