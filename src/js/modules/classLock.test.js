// Værnet i lageret for en klasse, en anden fane har låsen til (classLock.js,
// kritisk gennemgang 2.1). Banneret og klikværnet i App.vue er kun den ene
// halvdel: alt, der skriver, skal også afvises her.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { classStore } from './classStore.js';
import { state } from './state.js';
import * as storage from './storage.js';
import { isClassReadOnly } from './classLock.js';

describe('en skrivebeskyttet fane skriver intet om klassen', () => {
    let filename;
    let before;
    const snapshot = () => JSON.stringify(Object.fromEntries(
        Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));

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

    it('andre klasser kan stadig gemmes', () => {
        const other = classStore.createClass('Fri', 'Navn\nCarl\n', true).filename;
        const res = classStore.updateClass(other, { ...classStore.getClass(other).content, data: [{ Navn: 'Carla' }] });
        expect(res.error).toBeUndefined();
        expect(classStore.getClass(other).content.data[0].Navn).toBe('Carla');
    });
});
