// Værnet i lageret for en klasse, en anden fane har låsen til (classLock.js,
// kritisk gennemgang 2.1). Banneret og klikværnet i App.vue er kun den ene
// halvdel: alt, der skriver, skal også afvises her.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { classStore } from './classStore.js';
import { state } from './state.js';
import * as storage from './storage.js';
import { isClassReadOnly, forgetStolenClass } from './classLock.js';
import { deleteSessions } from './history.js';

describe('en skrivebeskyttet fane skriver intet om klassen', () => {
    let filename;
    let before;
    // Nøglerne med length og key(i), ikke Object.keys(localStorage): testenes
    // lager (src/__tests__/setup.js) kan være en erstatning, hvor
    // Object.keys giver metodenavnene. Så var øjebliksbilledet altid det
    // samme, og testen kunne ikke fejle (473. gennemsyn).
    const snapshot = () => JSON.stringify(Object.fromEntries(
        Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
            .sort().map(k => [k, localStorage.getItem(k)])));

    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
        filename = classStore.createClass('Laast', 'Navn\nAnna\nBo\n', true).filename;
        state.currentClass = classStore.getClass(filename, { track: true });
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: [state.currentClass.content.data[0]._rowId] }];
        state.classReadOnly = true;
        state.classReadOnlyFile = filename;
        before = snapshot();
    });
    afterEach(() => {
        state.classReadOnly = false;
        state.classReadOnlyFile = null;
        state.currentClass = null;
        state.storedStandardGroups = null;
        delete window.notifyError;
    });

    it('kender kun den låste klasse som skrivebeskyttet', () => {
        expect(isClassReadOnly(filename)).toBe(true);
        expect(isClassReadOnly('en-anden')).toBe(false);
    });

    it('grupper, emner, historik og sessioner', () => {
        storage.saveGroupsToStorage();
        storage.saveTopic('g1', 'Emne', 'std');
        storage.saveHistory([{ id: 's1', name: 'Session' }]);
        storage.saveSessionPayload({ id: 's1', groups: [] });
        expect(snapshot()).toBe(before);
    });

    it('et almindeligt gem er tavst, men skriver intet', () => {
        const data = [{ ...state.currentClass.content.data[0], Navn: 'Ændret' }];
        const res = classStore.updateClass(filename, { ...state.currentClass.content, data });
        expect(res.success).toBe(true);
        expect(snapshot()).toBe(before);
    });

    it('en gendannelse får en fejl, så den ikke tæller klassen og rydder dens grupper', () => {
        const res = classStore.updateClass(filename, { ...state.currentClass.content }, { allowCreate: true });
        expect(res.error).toContain('åben i en anden fane');
        expect(snapshot()).toBe(before);
    });

    // Den anden fane viser stadig sessionen. Sletter denne fane payloaden,
    // står den i Historik dér uden data ("Kunne ikke hente session data!").
    // Listens skrivning tier her (safeStorageSet svarer "gemt"), så værnet i
    // deleteSessionPayload er det eneste, der holder (473. gennemsyn).
    it('sletning af en session rører hverken listen eller sessionens data', () => {
        state.classReadOnly = false;
        expect(storage.saveSessionPayload({ id: 's1', name: 'Mandag', groups: [] })).not.toBe(false);
        expect(storage.saveHistory([{ id: 's1', name: 'Mandag', date: new Date().toISOString() }])).toBe(true);
        state.classReadOnly = true;
        const seeded = snapshot();
        expect(seeded).toContain('grupdk_session_s1');

        storage.deleteSessionPayload('s1');
        expect(deleteSessions(['s1'])).toBe(true);
        expect(snapshot()).toBe(seeded);
    });

    it('andre klasser kan stadig gemmes', () => {
        const other = classStore.createClass('Fri', 'Navn\nCarl\n', true).filename;
        const res = classStore.updateClass(other, { ...classStore.getClass(other).content, data: [{ Navn: 'Carla' }] });
        expect(res.error).toBeUndefined();
        expect(classStore.getClass(other).content.data[0].Navn).toBe('Carla');
    });
});

// 476. gennemsyn: mærket om en lås, der blev taget med magt, rummer et
// filnavn. Slettes klassen, må det ikke blive liggende, men et mærke for en
// anden klasse er stadig et værn og skal blive.
describe('forgetStolenClass', () => {
    beforeEach(() => localStorage.clear());

    it('fjerner mærket for den slettede klasse', () => {
        localStorage.setItem('grupdk_lock_stolen', JSON.stringify({ filename: 'slettet.csv', by: 'x' }));
        forgetStolenClass('slettet.csv');
        expect(localStorage.getItem('grupdk_lock_stolen')).toBeNull();
    });

    it('lader et mærke for en anden klasse stå', () => {
        const mark = JSON.stringify({ filename: 'anden.csv', by: 'x' });
        localStorage.setItem('grupdk_lock_stolen', mark);
        forgetStolenClass('slettet.csv');
        expect(localStorage.getItem('grupdk_lock_stolen')).toBe(mark);
    });
});
