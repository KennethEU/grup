// retryFailedSave (324. gennemsyn): et gem, der blev afvist, fordi lageret
// var fuldt, gemmes, når læreren har gjort plads. Den almene røde besked
// fjernes kun, når det faktisk lykkedes, og kun hvis den står.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { classStore, STORAGE_FULL_GENERAL } from './classStore.js';
import { state } from './state.js';
import { notificationState, notificationActions } from './notificationState.js';
import { autoSave, retryFailedSave } from './classActions.js';
import * as storage from './storage.js';
import { GROUPS_PREFIX } from './storageKeys.js';

/** Lad localStorage.setItem fejle som en fyldt kvote. */
function blockWrites() {
    return vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        const e = new Error('QuotaExceededError');
        e.name = 'QuotaExceededError';
        throw e;
    });
}

function clearNotices() {
    for (const n of [...notificationState.notifications]) notificationActions.remove(n.id);
}

const errors = () => notificationState.notifications.filter(n => n.type === 'error');
const successes = () => notificationState.notifications.filter(n => n.type === 'success');

describe('retryFailedSave', () => {
    let filename;

    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        clearNotices();
        classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
        filename = classStore.getClasses()[0].filename;
        // Som api.fetchClass: indholdet fladt ud på klassen.
        const cls = classStore.getClass(filename, { track: true });
        state.currentClass = { filename, name: cls.name, ...cls.content };
        state.activeView = 'standard';
        state.displayColumn = 'Navn';
    });
    afterEach(() => {
        vi.restoreAllMocks();
        clearNotices();
        state.currentClass = null;
    });

    it('gemmer det afviste, fjerner den røde besked og kvitterer', async () => {
        const spy = blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        expect(errors().map(n => n.message)).toEqual([STORAGE_FULL_GENERAL]);
        expect(classStore.getClass(filename).content.data).toHaveLength(2);

        // Læreren har gjort plads.
        spy.mockRestore();
        // Svaret siger, at intet venter længere (backuppen bruger det).
        await expect(retryFailedSave()).resolves.toEqual({ pending: false });

        expect(classStore.getClass(filename).content.data).toHaveLength(3);
        expect(errors()).toHaveLength(0);
        expect(successes().map(n => n.message).join(' ')).toMatch(/er gemt nu/);
    });

    it('stadig fuldt: den røde besked bliver stående, og ingen kvittering', async () => {
        blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        // Stadig ikke gemt: backuppen skal sige, at ændringen ikke er med.
        await expect(retryFailedSave()).resolves.toEqual({ pending: true });

        expect(errors().map(n => n.message)).toEqual([STORAGE_FULL_GENERAL]);
        expect(successes()).toHaveLength(0);
    });

    it('intet ventede: ingen skrivning og ingen kvittering', async () => {
        // Først gemmes indlæsningens egne rettelser, som selectClass gør.
        await autoSave();
        const spy = vi.spyOn(localStorage, 'setItem');
        await retryFailedSave();

        expect(spy.mock.calls.filter(([k]) => k === 'grupdk_classes')).toHaveLength(0);
        expect(successes()).toHaveLength(0);
    });

    it('uden den røde besked (klikket væk): gemmer, men kvitterer ikke', async () => {
        const spy = blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        clearNotices();

        spy.mockRestore();
        await retryFailedSave();

        expect(classStore.getClass(filename).content.data).toHaveLength(3);
        expect(successes()).toHaveLength(0);
    });

    // 499. gennemsyn: pladsen kom en anden vej (fx en anden fane), og
    // læreren retter videre. Gemmet skriver hele klassen, også det afviste,
    // så den røde besked passer ikke længere.
    it('et almindeligt gem, der går igennem, fjerner den røde besked og kvitterer én gang', async () => {
        const spy = blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        expect(errors()).toHaveLength(1);

        spy.mockRestore();
        state.currentClass.data.push({ Navn: 'Ditte' });
        await expect(autoSave()).resolves.toMatchObject({ success: true });

        expect(classStore.getClass(filename).content.data).toHaveLength(4);
        expect(errors()).toHaveLength(0);
        expect(successes().map(n => n.message)).toEqual(
            ['Der er plads igen, og det, der ikke kunne gemmes, er gemt nu.']);
    });

    it('et gem i en anden klasse i hukommelsen siger ikke "gemt nu" om det afviste', async () => {
        const spy = blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        expect(errors()).toHaveLength(1);
        // Læreren skifter klasse (her: samme klasse hentet forfra). Carl er
        // tabt med den gamle hukommelse.
        spy.mockRestore();
        const cls = classStore.getClass(filename, { track: true });
        state.currentClass = { filename, name: cls.name, ...cls.content };
        state.currentClass.data.push({ Navn: 'Ditte' });
        await expect(autoSave()).resolves.toMatchObject({ success: true });

        expect(errors().map(n => n.message)).toEqual([STORAGE_FULL_GENERAL]);
        expect(successes()).toHaveLength(0);
    });

    it('når det afviste er gemt, fjerner et senere gem ikke en ny besked fra noget andet', async () => {
        const spy = blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        spy.mockRestore();
        state.currentClass.data.push({ Navn: 'Ditte' });
        await autoSave();
        expect(errors()).toHaveLength(0);
        clearNotices();

        // En anden skrivning (ikke klassen) bliver afvist senere.
        notificationActions.add(STORAGE_FULL_GENERAL, 'error', 0);
        state.currentClass.data.push({ Navn: 'Erik' });
        await expect(autoSave()).resolves.toMatchObject({ success: true });
        expect(errors().map(n => n.message)).toEqual([STORAGE_FULL_GENERAL]);
        expect(successes()).toHaveLength(0);
    });

    it('et almindeligt gem, der stadig afvises: den røde besked står, ingen kvittering', async () => {
        blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        state.currentClass.data.push({ Navn: 'Ditte' });
        await autoSave();

        expect(errors().map(n => n.message)).toEqual([STORAGE_FULL_GENERAL]);
        expect(successes()).toHaveLength(0);
    });

    it('et uændret gem fjerner ikke den røde besked', async () => {
        const spy = blockWrites();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();
        spy.mockRestore();
        await autoSave();
        // Nu gemt (og beskeden væk). Sæt en ny besked, som om noget andet
        // blev afvist, og gem uden ændringer.
        clearNotices();
        notificationActions.add(STORAGE_FULL_GENERAL, 'error', 0);
        await expect(autoSave()).resolves.toMatchObject({ unchanged: true });
        expect(errors()).toHaveLength(1);
        expect(successes()).toHaveLength(0);
    });

    it('ingen åben klasse: intet sker', async () => {
        state.currentClass = null;
        await expect(retryFailedSave()).resolves.toEqual({ pending: false });
        expect(notificationState.notifications).toHaveLength(0);
    });
});

// Grupperne (326. gennemsyn): retryFailedSave gemte kun klassen. Grupper fra
// Dan grupper eller et træk, der blev afvist af et fuldt lager, stod stadig
// kun på skærmen, og kvitteringen sagde alligevel "gemt nu".
describe('retryFailedSave: grupperne', () => {
    let filename;
    const groupsKey = () => `${GROUPS_PREFIX}${filename}`;
    const storedGroups = () => JSON.parse(localStorage.getItem(groupsKey()) || 'null');

    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        clearNotices();
        classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
        filename = classStore.getClasses()[0].filename;
        const cls = classStore.getClass(filename, { track: true });
        state.currentClass = { filename, name: cls.name, ...cls.content };
        state.activeView = 'standard';
        state.displayColumn = 'Navn';
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['a', 'b'] }];
        state.storedMatrixGroups = [];
        state.matrixGroupsStale = false;
        storage.saveGroupsToStorage();
        storage.loadGroupsFromStorage();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        clearNotices();
        state.currentClass = null;
        state.storedStandardGroups = [];
    });

    it('et afvist træk gemmes, og den almene besked afløses af en kvittering', async () => {
        const spy = blockWrites();
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['b'] }, { name: 'Gruppe 2', members: ['a'] }];
        expect(storage.saveGroupsToStorage()).toBe(false);
        expect(errors().map(n => n.message)).toEqual([STORAGE_FULL_GENERAL]);

        spy.mockRestore();
        await retryFailedSave();

        expect(storedGroups().standard).toHaveLength(2);
        expect(errors()).toHaveLength(0);
        expect(successes().map(n => n.message).join(' ')).toMatch(/er gemt nu/);
    });

    it('klassen gemmes, men grupperne stadig ikke: ingen falsk kvittering', async () => {
        const spy = blockWrites();
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['b'] }, { name: 'Gruppe 2', members: ['a'] }];
        storage.saveGroupsToStorage();
        state.currentClass.data.push({ Navn: 'Carl' });
        await autoSave();

        // Kun klassen får plads igen.
        spy.mockRestore();
        const realSet = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (key === groupsKey()) {
                const e = new Error('QuotaExceededError');
                e.name = 'QuotaExceededError';
                throw e;
            }
            return realSet(key, value);
        });
        // Klassen er gemt, grupperne ikke: noget venter stadig.
        await expect(retryFailedSave()).resolves.toEqual({ pending: true });

        expect(classStore.getClass(filename).content.data).toHaveLength(3);
        expect(storedGroups().standard).toHaveLength(1);
        expect(errors().map(n => n.message)).toEqual([STORAGE_FULL_GENERAL]);
        expect(successes()).toHaveLength(0);
    });

    it('den særlige besked fra Dan grupper fjernes, når grupperne er gemt', async () => {
        const spy = blockWrites();
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['b', 'a'] }];
        expect(storage.saveGroupsToStorage({ quiet: true })).toBe(false);
        storage.notifyGroupsNotSaved('De nye grupper står på skærmen, men kunne ikke gemmes.');
        expect(errors()).toHaveLength(1);

        spy.mockRestore();
        await retryFailedSave();

        expect(storedGroups().standard[0].members).toEqual(['b', 'a']);
        expect(errors()).toHaveLength(0);
        expect(successes().map(n => n.message).join(' ')).toMatch(/er gemt nu/);
    });

    it('en anden klasse er åbnet imellem: de gamle grupper skrives ikke', async () => {
        const spy = blockWrites();
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['b', 'a'] }];
        storage.saveGroupsToStorage({ quiet: true });
        spy.mockRestore();
        // Klasseskift: grupperne læses forfra (selectClass i useClasses.js).
        storage.loadGroupsFromStorage();
        const setSpy = vi.spyOn(localStorage, 'setItem');
        await retryFailedSave();

        expect(setSpy.mock.calls.filter(([k]) => k === groupsKey())).toHaveLength(0);
    });

    it('en anden fanes grupper venter: de skrives ikke væk', async () => {
        const spy = blockWrites();
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['b', 'a'] }];
        storage.saveGroupsToStorage({ quiet: true });
        storage.notifyGroupsNotSaved('De nye grupper står på skærmen, men kunne ikke gemmes.');
        spy.mockRestore();
        // Den anden fane gemmer sine grupper, og denne fane får beskeden.
        const foreign = JSON.stringify({ standard: [{ name: 'X', members: ['a'] }], matrix: [] });
        localStorage.setItem(groupsKey(), foreign);
        window.dispatchEvent(new StorageEvent('storage', { key: groupsKey(), newValue: foreign }));
        expect(storage.foreignGroupsWaiting()).toBe(true);

        await retryFailedSave();

        expect(localStorage.getItem(groupsKey())).toBe(foreign);
        expect(errors().some(n => n.message.startsWith('De nye grupper'))).toBe(true);
    });
});
