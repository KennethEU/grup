// api.test.js
// api.js kalder klasselageret direkte (siden 30/11 2026; før gik det gennem en
// efterlignet server i api_adapter.js). Det, der skal holde:
//  - skærmen og lageret deler aldrig et objekt (lageret kopierer gennem JSON);
//  - en uventet fejl kaster ikke, men svarer { error: 'Intern fejl: …' };
//  - lagerets eget svar videregives, som det er;
//  - kun indlæsningen af klassen på skærmen flytter fanens "set" (track).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { classStore, CLASS_GONE } from './classStore.js';
import { CLASSES_KEY } from './storageKeys.js';
import * as api from './api.js';

function storeClass() {
    localStorage.setItem(CLASSES_KEY, JSON.stringify([{
        filename: '2a.csv',
        name: '2a',
        last_modified: '2026-11-01T08:00:00.000Z',
        content: { columns: ['Navn'], data: [{ Navn: 'Anna', _rowId: 'r1' }], rules: [], id_column: 'Navn' },
    }]));
    classStore._invalidateClassesCache();
}

beforeEach(() => {
    localStorage.clear();
    storeClass();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('api: klasserne', () => {
    it('listen har kun filnavn, navn og tidspunkt', async () => {
        expect(await api.fetchClasses()).toEqual([
            { filename: '2a.csv', name: '2a', last_modified: '2026-11-01T08:00:00.000Z' },
        ]);
    });

    it('én klasse kommer flad tilbage', async () => {
        const cls = await api.fetchClass('2a.csv');
        expect(cls.filename).toBe('2a.csv');
        expect(cls.name).toBe('2a');
        expect(cls.data).toEqual([{ Navn: 'Anna', _rowId: 'r1' }]);
        expect(cls.content).toBeUndefined();
    });

    it('en klasse, der ikke findes, giver lagerets besked', async () => {
        expect(await api.fetchClass('findes-ikke.csv')).toEqual({ error: CLASS_GONE });
    });
});

describe('api: ingen delte objekter', () => {
    it('at ændre den hentede klasse ændrer ikke lageret', async () => {
        const cls = await api.fetchClass('2a.csv');
        cls.data[0].Navn = 'Ændret';
        const again = await api.fetchClass('2a.csv');
        expect(again.data[0].Navn).toBe('Anna');
    });

    it('at ændre det gemte bagefter ændrer ikke lageret', async () => {
        const data = [{ Navn: 'Bo', _rowId: 'r1' }];
        const res = await api.saveClassData('2a.csv', { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        expect(res.success).toBe(true);
        data[0].Navn = 'Ændret bagefter';
        const again = await api.fetchClass('2a.csv');
        expect(again.data[0].Navn).toBe('Bo');
    });
});

describe('api: fejlveje', () => {
    it('en uventet fejl i lageret kaster ikke, men giver en dansk besked', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(classStore, 'getClasses').mockImplementation(() => { throw new Error('øv'); });
        expect(await api.fetchClasses()).toEqual({ error: 'Intern fejl: øv' });
    });

    it('sletning videregiver lagerets fejl-objekt, som det er (ikke pakket ind i success)', async () => {
        vi.spyOn(classStore, 'deleteClass').mockReturnValue({ error: 'Klassen findes ikke' });
        const res = await api.deleteClass('x.csv');
        expect(res).toEqual({ error: 'Klassen findes ikke' });
    });

    it('omdøbning med fejl giver lagerets fejl', async () => {
        vi.spyOn(classStore, 'renameClass').mockReturnValue({ error: 'Navnet er i brug' });
        expect(await api.renameClass('x.csv', 'y')).toEqual({ error: 'Navnet er i brug' });
    });
});

describe('api: track', () => {
    it('kun en hentning til skærmen husker klassen', async () => {
        const spy = vi.spyOn(classStore, 'getClass');
        await api.fetchClass('2a.csv');
        await api.fetchClass('2a.csv', { track: true });
        expect(spy.mock.calls).toEqual([['2a.csv', { track: false }], ['2a.csv', { track: true }]]);
    });
});

describe('api: import', () => {
    it('har kolonnenavne som standard, og "auto" sendes videre', async () => {
        const spy = vi.spyOn(classStore, 'createClass').mockReturnValue({ success: true });
        await api.createClassFromPaste('3b', 'Navn\nAnna', undefined);
        await api.createClassFromPaste('3b', 'Navn\nAnna', 'auto');
        await api.createClassFromPaste('3b', 'Anna', false);
        expect(spy.mock.calls.map(c => c[2])).toEqual([true, 'auto', false]);
    });
});
