// Felterne i en klasse, som den ligger i lageret (184. gennemsyn, (225)).
//
// Et felt med forkert form (fx `separations` som objekt, en elevrække, der
// er `null`) gjorde før hele klassen ubrugelig: den kunne ikke åbnes, eller
// elevlisten væltede. Og en backup af klassen blev afvist HELT ved
// gendannelsen, med eleverne. Nu renses felterne, når klassen læses
// (tidyClassFields i classShape.js, brugt af fetchClass i api.js).
import { describe, it, expect, beforeEach } from 'vitest';
import { classStore } from './classStore.js';
import * as api from './api.js';
import { exportClasses, inspectBackup, restoreBackup } from './backup.js';
import { tidyClassFields } from './classShape.js';

const ROWS = [{ Navn: 'Anna', _rowId: 'r1' }, { Navn: 'Bo', _rowId: 'r2' }];

/** Læg én klasse direkte i lageret, med det `content`, testen vil have. */
function seed(content, filename = '3a.csv') {
    localStorage.setItem('grupdk_classes', JSON.stringify([{
        filename, name: '3a', last_modified: '2026-12-04T10:00:00.000Z', content,
    }]));
    classStore._invalidateClassesCache();
    // Hvad fanen "kender" fra en tidligere test, må ikke gælde her
    // (ellers springer _hasOwnChange gemmet over).
    classStore._seenModified.clear();
    classStore._seenContent.clear();
}

describe('tidyClassFields', () => {
    it('lader en klasse i orden stå urørt', () => {
        const cls = { data: ROWS.map(r => ({ ...r })), columns: ['Navn'], rules: [], separations: [],
            togetherGroups: [], preferGroups: [], settings: { groupTarget: '4' }, topics: [] };
        const before = JSON.stringify(cls);
        expect(tidyClassFields(cls)).toEqual([]);
        expect(JSON.stringify(cls)).toBe(before);
    });

    it('tager elevrækker ud, der ikke er rækker, og beholder de andre', () => {
        const cls = { data: [null, ROWS[0], ['x'], 7, ROWS[1]] };
        expect(tidyClassFields(cls)).toHaveLength(1);
        expect(cls.data).toEqual(ROWS);
    });

    it('gør lister og opslag med forkert form tomme, og fjerner columns og topics', () => {
        const cls = { data: 'Anna', rules: { a: 1 }, matrixRules: 'x', separations: { ids: ['r1'] },
            togetherGroups: 'x', preferGroups: { ids: ['r1', 'r2'] }, hiddenColumns: 'Navn',
            settings: 'x', matrixSettings: [1], columnOrders: ['Navn'], columns: 'Navn', topics: { a: 1 } };
        tidyClassFields(cls);
        expect(cls).toEqual({ data: [], rules: [], matrixRules: [], separations: [], togetherGroups: [],
            preferGroups: [], hiddenColumns: [], settings: {}, matrixSettings: {}, columnOrders: {} });
    });
});

describe('fetchClass renser klassen', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    it('en klasse med felter i forkert form kommer ud i brugbar form', async () => {
        seed({ data: [null, ...ROWS], columns: 'Navn', id_column: 'Navn', rules: { a: 1 },
            separations: { ids: ['r1', 'r2'] }, togetherGroups: { ids: ['r1', 'r2'] } });
        const cls = await api.fetchClass('3a.csv');
        expect(cls.filename).toBe('3a.csv');
        expect(cls.data).toEqual(ROWS);
        expect(cls.rules).toEqual([]);
        expect(cls.separations).toEqual([]);
        expect(cls.togetherGroups).toEqual([]);
        // columns som tekst fjernes, så åbningen udleder dem af rækkerne.
        expect('columns' in cls).toBe(false);
    });

    it('et content, der ikke er et objekt, spredes ikke ud som "0", "1", "2"', async () => {
        seed('abc');
        const cls = await api.fetchClass('3a.csv');
        expect(Object.keys(cls).filter(k => /^\d/.test(k))).toEqual([]);
        expect(cls.filename).toBe('3a.csv');
        expect(cls.name).toBe('3a');
    });

    it('lageret rettes ikke ved en læsning, kun ved næste gem', async () => {
        seed({ data: ROWS, separations: { ids: ['r1', 'r2'] } });
        await api.fetchClass('3a.csv');
        expect(JSON.parse(localStorage.getItem('grupdk_classes'))[0].content.separations)
            .toEqual({ ids: ['r1', 'r2'] });
    });
});

describe('backup af en klasse med felter i forkert form', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    it('kommer tilbage med eleverne (før blev hele klassen afvist)', async () => {
        seed({ data: [null, ...ROWS], columns: ['Navn'], id_column: 'Navn', rules: [],
            separations: { ids: ['r1', 'r2'] }, preferGroups: 'x' });
        const exported = await exportClasses(['3a.csv']);
        const inspected = await inspectBackup(JSON.parse(JSON.stringify(exported.data)));
        expect(inspected.invalid).toEqual([]);

        // Ny computer: tom browser.
        localStorage.clear();
        classStore._invalidateClassesCache();
        const res = await restoreBackup(inspected.valid, { collisionMode: 'overwrite' });
        expect(res.written).toBe(1);
        const content = classStore.getClass('3a.csv').content;
        expect(content.data.map(r => r.Navn)).toEqual(['Anna', 'Bo']);
        expect(content.separations).toEqual([]);
    });
});

describe('updateClass falder kun tilbage på et gemt felt, der er en liste', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
    });

    it('togetherGroups, preferGroups og hiddenColumns som tekst bliver ikke stående', () => {
        seed({ data: ROWS, togetherGroups: 'x', preferGroups: { a: 1 }, hiddenColumns: 'Navn' });
        // Et gem fra en vej, der ikke sender felterne med.
        const res = classStore.updateClass('3a.csv', { data: ROWS, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        expect(res.success).toBe(true);
        const content = classStore.getClass('3a.csv').content;
        expect(content.togetherGroups).toEqual([]);
        expect(content.preferGroups).toEqual([]);
        expect(content.hiddenColumns).toEqual([]);
    });

    it('et content som tekst spredes ikke ud ved et gem', () => {
        seed('abc');
        classStore.updateClass('3a.csv', { data: ROWS, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        const content = classStore.getClass('3a.csv').content;
        expect(Object.keys(content).filter(k => /^\d/.test(k))).toEqual([]);
        expect(content.data).toEqual(ROWS);
    });

    it('kun klassens egne felter gemmes, ikke resten af det sendte objekt', () => {
        seed({ data: ROWS });
        // Fx en hel backup-indgang sendt direkte: filnavn, navn og grupper
        // ligger uden for content og må ikke havne inde i det.
        classStore.updateClass('3a.csv', {
            data: ROWS, rules: [], id_column: 'Navn', separations: [], settings: {},
            matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {},
            filename: 'andet.csv', name: 'Andet', groups: { standard: [] }, sessions: [],
        });
        const content = classStore.getClass('3a.csv').content;
        for (const key of ['filename', 'name', 'groups', 'sessions']) expect(content).not.toHaveProperty(key);
        expect(classStore.getClass('3a.csv').name).not.toBe('Andet');
    });
});
