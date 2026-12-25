// Gendannelse oven i en klasse, en ANDEN fane har åben (gennemsyn 369,
// 12/12 2026). Fanen, der gendanner, har selv en anden klasse åben, så den er
// ikke skrivebeskyttet for klassen. Før skrev "Overskriv mine" klassen alligevel,
// og den anden fane gemte sin gamle udgave oven i backuppen ved næste rettelse.
//
// jsdom har ingen navigator.locks. Her er en lille udgave med de to ting,
// claimClassForWrite bruger: en lås holdes, til callback'ens løfte er afgjort,
// og `ifAvailable` giver null, når låsen er optaget.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { classStore } from './classStore.js';
import { restoreBackup } from './backup.js';
import { claimClassForWrite } from './classLock.js';
import { writeSessions } from './storage.js';
import { state } from './state.js';

function fakeLocks() {
    const held = new Set();
    return {
        held,
        request(name, opts, cb) {
            if (held.has(name)) {
                if (opts?.ifAvailable) return Promise.resolve(cb(null));
                return new Promise(() => {}); // står i kø (bruges ikke her)
            }
            held.add(name);
            return Promise.resolve(cb({ name })).finally(() => held.delete(name));
        },
    };
}

const BACKUP = (filename, navn) => ([{
    filename,
    name: 'Hold X',
    data: [{ Navn: navn, _rowId: 'r1' }],
    columns: ['Navn'],
    rules: [],
    id_column: 'Navn',
}]);

describe('gendannelse oven i en klasse, der er åben i en anden fane', () => {
    let locks;
    let original;

    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
        locks = fakeLocks();
        original = Object.getOwnPropertyDescriptor(navigator, 'locks');
        Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
    });
    afterEach(() => {
        if (original) Object.defineProperty(navigator, 'locks', original);
        else delete navigator.locks;
        delete window.notifyError;
    });

    it('springes over og meldes som "åben i en anden fane", og klassen er urørt', async () => {
        const filename = classStore.createClass('Hold X', 'Navn\nRettet i A\n', true).filename;
        locks.held.add('grupdk-class-' + filename); // den anden fane har klassen åben

        // Backuppen har et andet navn; beskeden skal nævne det, klassen har her (595.).
        const backup = BACKUP(filename, 'Fra backup').map(c => ({ ...c, name: 'Gammelt navn' }));
        const res = await restoreBackup(backup, { collisionMode: 'overwrite' });

        expect(res.written).toBe(0);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].openElsewhere).toBe(true);
        expect(res.failed[0].name).toBe('Hold X');
        expect(classStore.getClass(filename).content.data[0].Navn).toBe('Rettet i A');
    });

    it('er klassen ikke åben andre steder, gendannes den, og låsen slippes bagefter', async () => {
        const filename = classStore.createClass('Hold X', 'Navn\nGammel\n', true).filename;

        const res = await restoreBackup(BACKUP(filename, 'Fra backup'), { collisionMode: 'overwrite' });

        expect(res.written).toBe(1);
        expect(classStore.getClass(filename).content.data[0].Navn).toBe('Fra backup');
        // Sluppet, FØR gendannelsen svarer: fanen åbner klassen lige bagefter
        // og ville ellers finde låsen optaget af sig selv (605. gennemsyn).
        expect(locks.held.size).toBe(0);
    });

    // Sessionerne skrives efter alle klasserne (606. gennemsyn). Låsen holdes så
    // længe, og gendannelsen svarer først, når browseren HAR sluppet den. Her
    // tager det 20 ms, som i en rigtig browser, hvor det ikke sker med det samme.
    it('låsen holdes, til sessionerne er skrevet, og er sluppet, før gendannelsen svarer', async () => {
        const filename = classStore.createClass('Hold X', 'Navn\nGammel\n', true).filename;
        let sessionsAtRelease = null;
        locks.request = (name, opts, cb) => {
            locks.held.add(name);
            return Promise.resolve(cb({ name })).then(async () => {
                sessionsAtRelease = JSON.parse(localStorage.getItem(`grupdk_history_${filename}`) || '[]').length;
                await new Promise(r => setTimeout(r, 20));
                locks.held.delete(name);
            });
        };
        const backup = BACKUP(filename, 'Fra backup').map(c => ({ ...c,
            history: [{ id: 's1', name: 'Uge 1', date: new Date().toISOString() }], sessions: { s1: { id: 's1', groups: [] } } }));

        await restoreBackup(backup, { collisionMode: 'overwrite' });

        expect(sessionsAtRelease).toBe(1);
        expect(locks.held.size).toBe(0);
    });

    it('"Importér som kopi" skriver et nyt filnavn og skal ikke have låsen', async () => {
        const filename = classStore.createClass('Hold X', 'Navn\nRettet i A\n', true).filename;
        locks.held.add('grupdk-class-' + filename);

        const res = await restoreBackup(BACKUP(filename, 'Fra backup'), { collisionMode: 'rename' });

        expect(res.written).toBe(1);
        expect(classStore.getClass(filename).content.data[0].Navn).toBe('Rettet i A');
    });

    it('claimClassForWrite svarer null, når låsen er optaget, og en slip-funktion ellers', async () => {
        locks.held.add('grupdk-class-a.csv');
        expect(await claimClassForWrite('a.csv')).toBeNull();
        const release = await claimClassForWrite('b.csv');
        expect(typeof release).toBe('function');
        expect(locks.held.has('grupdk-class-b.csv')).toBe(true);
        // Løftet er afgjort, når låsen er sluppet.
        await release();
        expect(locks.held.has('grupdk-class-b.csv')).toBe(false);
    });
});

describe('en anden fane tager klassen med magt midt i en gendannelse (632.)', () => {
    afterEach(() => { state.classReadOnly = false; state.classReadOnlyFile = null; localStorage.clear(); });

    it('sessionerne, der ikke kan skrives, tælles som manglende og ikke som gendannet', () => {
        const session = { id: 's1', name: 'Uge 50', date: new Date().toISOString() };
        const cls = f => ({ filename: f, history: [session], sessions: { s1: { ...session, standard: [] } } });
        state.classReadOnly = true;
        state.classReadOnlyFile = 'taget.csv';
        const [taken, own] = writeSessions([cls('taget.csv'), cls('fri.csv')]);
        expect(taken).toMatchObject({ sessionsRestored: 0, sessionsMissing: 1, failed: ['historik'], storageFull: false });
        expect(own).toMatchObject({ sessionsRestored: 1, sessionsMissing: 0, failed: [] });
        expect(Object.keys(localStorage).filter(k => k.startsWith('grupdk_session_'))).toHaveLength(1);
    });
});
