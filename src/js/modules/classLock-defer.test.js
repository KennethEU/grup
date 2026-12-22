// deferWrite i classLock.js (479. gennemsyn): har fanen lige hængt, venter en
// skrivning på browserens låseoversigt. Den skrives, hvis låsen stadig er
// fanens, og droppes, hvis en anden fane har taget den.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';

// Emnelisten fyldes 250 ms efter en ændring (storage.js). Er siden væk
// inden, melder vitest en fejl uden for testene. Det skete på en presset
// maskine 22/12 2026.
afterAll(() => new Promise(resolve => setTimeout(resolve, 300)));

// En lille udgave af navigator.locks: request giver låsen med det samme og
// holder den, til callback'ens løfte er afgjort; query viser de holdte låse.
function fakeLocks() {
    const held = [];
    return {
        held,
        request(name, optsOrCb, maybeCb) {
            const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
            held.push({ name, clientId: 'me' });
            return Promise.resolve(cb({ name }));
        },
        query: () => Promise.resolve({ held: held.slice() }),
    };
}

const flushPromises = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

describe('deferWrite', () => {
    let lock;
    let locks;
    const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-12-17T20:00:00'));
        vi.resetModules();
        locks = fakeLocks();
        Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
        lock = await import('./classLock.js');
        const { state } = await import('./state.js');
        state.currentClass = { filename: 'k1' };
        expect(await lock.lockClass('k1')).toBe(true);
        await flushPromises();
    });
    afterEach(() => {
        vi.useRealTimers();
        if (realLocks) Object.defineProperty(navigator, 'locks', realLocks);
        else delete navigator.locks;
    });

    // Uret springer frem, uden at hjerteslaget når at slå: fanen har hængt.
    const hang = (ms = 3000) => vi.setSystemTime(Date.now() + ms);

    it('skriver med det samme, når fanen ikke har hængt', () => {
        expect(lock.deferWrite('k1', () => {})).toBe(false);
    });

    it('skriver med det samme i en anden klasse end den, fanen holder', () => {
        hang();
        expect(lock.deferWrite('k2', () => {})).toBe(false);
    });

    it('efter et hæng: venter og skriver i samme rækkefølge, når låsen stadig er fanens', async () => {
        hang();
        const done = [];
        expect(lock.deferWrite('k1', () => done.push(1))).toBe(true);
        expect(lock.deferWrite('k1', () => done.push(2))).toBe(true);
        expect(done).toEqual([]);
        await flushPromises();
        expect(done).toEqual([1, 2]);
        // Bagefter skrives der som altid.
        expect(lock.deferWrite('k1', () => {})).toBe(false);
    });

    it('efter et hæng: dropper skrivningen, når en anden fane har taget låsen', async () => {
        hang();
        const entry = locks.held.find(l => l.name === 'grupdk-class-k1');
        entry.clientId = 'en-anden-fane';
        const done = [];
        expect(lock.deferWrite('k1', () => done.push(1))).toBe(true);
        await flushPromises();
        expect(done).toEqual([]);
    });

    it('writeNow skriver med det samme, også efter et hæng (lukket fane)', () => {
        hang();
        expect(lock.writeNow(() => lock.deferWrite('k1', () => {}))).toBe(false);
    });

    it('køens værdier kan læses, før de er skrevet, og glemmes bagefter', async () => {
        hang();
        expect(lock.pendingValue('a')).toBeUndefined();
        expect(lock.deferWrite('k1', () => {}, { key: 'a', value: '1' })).toBe(true);
        expect(lock.deferWrite('k1', () => {}, { key: 'a', value: '2' })).toBe(true);
        expect(lock.deferWrite('k1', () => {}, { key: 'b', value: null })).toBe(true);
        expect(lock.pendingValue('a')).toBe('2');
        expect(lock.pendingValue('b')).toBeNull();
        await flushPromises();
        expect(lock.pendingValue('a')).toBeUndefined();
        expect(lock.pendingValue('b')).toBeUndefined();
    });

    it('lytterne hører, når køen er skrevet, og når den er droppet', async () => {
        const heard = [];
        const stop = lock.onDeferredFlush(ok => heard.push(ok));
        hang();
        lock.deferWrite('k1', () => {});
        await flushPromises();
        locks.held.find(l => l.name === 'grupdk-class-k1').clientId = 'en-anden-fane';
        hang();
        lock.deferWrite('k1', () => {});
        await flushPromises();
        expect(heard).toEqual([true, false]);
        stop();
        hang();
        lock.deferWrite('k1', () => {});
        await flushPromises();
        expect(heard).toEqual([true, false]);
    });

    it('to emner gemt lige efter et hæng: begge står i lageret bagefter', async () => {
        localStorage.clear();
        const storage = await import('./storage.js');
        hang();
        expect(storage.saveTopic('Group 1', 'Vand', 'S_')).not.toBe(false);
        expect(storage.saveTopic('Group 2', 'Ild', 'S_')).not.toBe(false);
        // Skrivningerne venter stadig, men en læsning ser dem.
        expect(localStorage.getItem('grupdk_topics_k1')).toBeNull();
        await flushPromises();
        expect(JSON.parse(localStorage.getItem('grupdk_topics_k1'))).toEqual({ 'S_Group 1': 'Vand', 'S_Group 2': 'Ild' });
    });

    it('hjerteslaget holder en fane, der ikke hænger, fri af køen', () => {
        vi.advanceTimersByTime(5000);
        expect(lock.deferWrite('k1', () => {})).toBe(false);
    });
});

describe('deferWrite, når hjerteslaget slår først efter et hæng', () => {
    it('holder fanen mistænkt, til låseoversigten har svaret', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-12-17T20:00:00'));
        vi.resetModules();
        const locks = fakeLocks();
        const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
        Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
        try {
            const lock = await import('./classLock.js');
            const { state } = await import('./state.js');
            state.currentClass = { filename: 'k1' };
            await lock.lockClass('k1');
            await flushPromises();
            // Fanen hænger 3 sek.; bagefter slår hjerteslaget, før klikket kører.
            vi.setSystemTime(Date.now() + 3000);
            vi.advanceTimersByTime(250);
            locks.held.find(l => l.name === 'grupdk-class-k1').clientId = 'en-anden-fane';
            const done = [];
            expect(lock.deferWrite('k1', () => done.push(1))).toBe(true);
            await flushPromises();
            expect(done).toEqual([]);
        } finally {
            vi.useRealTimers();
            if (realLocks) Object.defineProperty(navigator, 'locks', realLocks);
            else delete navigator.locks;
        }
    });
});

// 483. gennemsyn: backuppen (ExportSection) kalder retryFailedSave og læser
// så hele klassen fra lageret. Efter et hæng svarede gemmet "gemt", mens det
// stadig stod i kø, og filen manglede det, der lige var gemt igen.
describe('retryFailedSave efter et hæng', () => {
    it('svarer først, når køen har skrevet klassen i lageret', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-12-17T20:00:00'));
        vi.resetModules();
        localStorage.clear();
        const locks = fakeLocks();
        // Låseoversigten svarer først, når testen siger til.
        let answer = null;
        const realQuery = locks.query;
        let gated = false;
        locks.query = () => (gated
            ? new Promise(resolve => { answer = () => resolve(realQuery()); })
            : realQuery());
        const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
        Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
        try {
            const lock = await import('./classLock.js');
            const { state } = await import('./state.js');
            const { classStore } = await import('./classStore.js');
            const { autoSave, retryFailedSave } = await import('./classActions.js');
            classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
            const filename = classStore.getClasses()[0].filename;
            const cls = classStore.getClass(filename, { track: true });
            state.currentClass = { filename, name: cls.name, ...cls.content };
            state.activeView = 'standard';
            state.displayColumn = 'Navn';
            await lock.lockClass(filename);
            await flushPromises();

            // Lageret er fuldt: Carl står kun i hukommelsen.
            const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
                const e = new Error('QuotaExceededError');
                e.name = 'QuotaExceededError';
                throw e;
            });
            state.currentClass.data.push({ Navn: 'Carl' });
            await autoSave();
            spy.mockRestore();

            // Læreren har gjort plads, fanen har hængt, og backuppen prøver igen.
            gated = true;
            vi.setSystemTime(Date.now() + 3000);
            let settled = false;
            const p = retryFailedSave().then(r => { settled = true; return r; });
            await flushPromises();
            expect(settled).toBe(false);
            gated = false;
            answer();
            expect(await p).toEqual({ pending: false });
            // Lige nu, hvor backuppen læser lageret, er Carl med.
            expect(classStore.getClass(filename).content.data.map(r => r.Navn)).toEqual(['Anna', 'Bo', 'Carl']);
        } finally {
            vi.useRealTimers();
            if (realLocks) Object.defineProperty(navigator, 'locks', realLocks);
            else delete navigator.locks;
        }
    });
});

// 499. gennemsyn: et almindeligt gem, der går igennem, mens den røde besked
// om fuldt lager står, fjerner den. Men et svar fra køen efter et hæng står
// endnu ikke i lageret, så dér bliver beskeden stående.
describe('den røde besked og et gem i kø', () => {
    it('et gem i kø fjerner ikke beskeden og kvitterer ikke', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-12-18T20:00:00'));
        vi.resetModules();
        localStorage.clear();
        const locks = fakeLocks();
        let answer = null;
        const realQuery = locks.query;
        let gated = false;
        locks.query = () => (gated
            ? new Promise(resolve => { answer = () => resolve(realQuery()); })
            : realQuery());
        const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
        Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
        try {
            const lock = await import('./classLock.js');
            const { state } = await import('./state.js');
            const { classStore, STORAGE_FULL_GENERAL } = await import('./classStore.js');
            const { notificationState, notificationActions } = await import('./notificationState.js');
            const { autoSave } = await import('./classActions.js');
            classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
            const filename = classStore.getClasses()[0].filename;
            const cls = classStore.getClass(filename, { track: true });
            state.currentClass = { filename, name: cls.name, ...cls.content };
            state.activeView = 'standard';
            state.displayColumn = 'Navn';
            await lock.lockClass(filename);
            await flushPromises();

            const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
                const e = new Error('QuotaExceededError');
                e.name = 'QuotaExceededError';
                throw e;
            });
            state.currentClass.data.push({ Navn: 'Carl' });
            await autoSave();
            spy.mockRestore();
            // Beskeden står (i appen sætter main.js notifyError).
            if (!notificationState.notifications.some(n => n.message === STORAGE_FULL_GENERAL)) {
                notificationActions.add(STORAGE_FULL_GENERAL, 'error', 0);
            }

            gated = true;
            vi.setSystemTime(Date.now() + 3000);
            state.currentClass.data.push({ Navn: 'Ditte' });
            const res = await autoSave();
            expect(res).toMatchObject({ deferred: true });
            const kinds = () => notificationState.notifications.map(n => n.type);
            expect(kinds()).toEqual(['error']);
            gated = false;
            answer();
            await flushPromises();
            for (const n of [...notificationState.notifications]) notificationActions.remove(n.id);
        } finally {
            vi.useRealTimers();
            if (realLocks) Object.defineProperty(navigator, 'locks', realLocks);
            else delete navigator.locks;
        }
    });
});

// 485. gennemsyn: fetchClass (åbningen af en klasse og backuppen) læste
// lageret, mens et gem stod i kø efter et hæng. Backuppen manglede så det
// sidst gemte. Nu venter læsningen på køen.
describe('fetchClass og backuppen efter et hæng', () => {
    it('læser først, når køen har skrevet klassen i lageret', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-12-18T02:00:00'));
        vi.resetModules();
        localStorage.clear();
        const locks = fakeLocks();
        let answer = null;
        const realQuery = locks.query;
        let gated = false;
        locks.query = () => (gated
            ? new Promise(resolve => { answer = () => resolve(realQuery()); })
            : realQuery());
        const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
        Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
        try {
            const lock = await import('./classLock.js');
            const { state } = await import('./state.js');
            const { classStore } = await import('./classStore.js');
            const api = await import('./api.js');
            const { exportClasses } = await import('./backup.js');
            classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
            const filename = classStore.getClasses()[0].filename;
            const cls = classStore.getClass(filename, { track: true });
            state.currentClass = { filename, name: cls.name, ...cls.content };
            await lock.lockClass(filename);
            await flushPromises();

            // Fanen har hængt; Carl gemmes og står i kø.
            gated = true;
            vi.setSystemTime(Date.now() + 3000);
            const content = { ...cls.content, data: [...cls.content.data, { Navn: 'Carl' }] };
            expect(classStore.updateClass(filename, content)).toMatchObject({ deferred: true });

            const opened = api.fetchClass(filename, { track: true });
            const backup = exportClasses([filename]);
            const list = api.fetchClasses();
            await flushPromises();
            gated = false;
            answer();
            expect((await opened).data.map(r => r.Navn)).toEqual(['Anna', 'Bo', 'Carl']);
            expect((await backup).data[0].data.map(r => r.Navn)).toEqual(['Anna', 'Bo', 'Carl']);
            expect((await list).map(c => c.filename)).toEqual([filename]);
        } finally {
            vi.useRealTimers();
            if (realLocks) Object.defineProperty(navigator, 'locks', realLocks);
            else delete navigator.locks;
        }
    });
});

// 487. gennemsyn: "Overskriv mine" oven i den åbne klasse, mens et gem af
// klassen stod i kø efter et hæng. Gendannelsen skrev med det samme, og
// bagefter skrev køen skærmens gamle udgave oven i backuppen. Nu venter
// gendannelsen på køen, så backuppen er det sidste, der står i lageret.
describe('restoreBackup efter et hæng', () => {
    it('skriver først, når køen er skrevet, så backuppen ikke skrives væk', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-12-18T04:00:00'));
        vi.resetModules();
        localStorage.clear();
        const locks = fakeLocks();
        let answer = null;
        const realQuery = locks.query;
        let gated = false;
        locks.query = () => (gated
            ? new Promise(resolve => { answer = () => resolve(realQuery()); })
            : realQuery());
        const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
        Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
        try {
            const lock = await import('./classLock.js');
            const { state } = await import('./state.js');
            const { classStore } = await import('./classStore.js');
            const { exportClasses, restoreBackup } = await import('./backup.js');
            classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
            const filename = classStore.getClasses()[0].filename;
            const cls = classStore.getClass(filename, { track: true });
            state.currentClass = { filename, name: cls.name, ...cls.content };
            await lock.lockClass(filename);
            await flushPromises();
            // Backuppen: klassen med Dina i stedet for Bo.
            const file = (await exportClasses([filename])).data;
            file[0].data = [file[0].data[0], { ...file[0].data[1], Navn: 'Dina' }];

            // Fanen har hængt; Carl gemmes og står i kø.
            gated = true;
            vi.setSystemTime(Date.now() + 3000);
            const content = { ...cls.content, data: [...cls.content.data, { Navn: 'Carl' }] };
            expect(classStore.updateClass(filename, content)).toMatchObject({ deferred: true });

            const restored = restoreBackup(file, { collisionMode: 'overwrite', shownCollisions: [filename] });
            await flushPromises();
            gated = false;
            answer();
            const res = await restored;
            await flushPromises();
            expect(res.written).toBe(1);
            expect(classStore.getClass(filename).content.data.map(r => r.Navn)).toEqual(['Anna', 'Dina']);
            // Kvitteringen ved, at Carl (gemt før gendannelsen) er væk. Dina har
            // Bos række-id og tæller derfor som Bo.
            expect(res.lostStudents).toEqual([{ filename, names: ['Carl'] }]);
        } finally {
            vi.useRealTimers();
            if (realLocks) Object.defineProperty(navigator, 'locks', realLocks);
            else delete navigator.locks;
        }
    });
});
