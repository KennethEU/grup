// Gendannelse af flere klasser i et lager, der løber fuldt undervejs
// (614. gennemsyn, dobbelttjek af 604. til 610.).
//
// Testene i backup-integrity.test.js lader én bestemt skrivning fejle. Her får
// lageret et rigtigt loft, og 400 tilfældige gendannelser (fast frø) rammer
// det på alle mulige steder. Uanset hvor pladsen slipper op, gælder:
//   - en klasse, der ikke blev skrevet, er helt urørt
//   - alt, der mangler, står i svaret, som kvitteringen bygges af
//   - de sessioner, der kom ind, er de nyeste
//   - hver linje i Historik har sit indhold, og intet indhold ligger alene
import { afterEach, beforeEach, expect, it } from 'vitest';
import { inspectBackup, restoreBackup } from './backup.js';
import { classStore } from './classStore.js';

const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let limit;

/** Et lager som browserens, men med et loft (`limit`) i tegn. */
function limitedStorage() {
    const map = new Map();
    const size = () => [...map].reduce((sum, [k, v]) => sum + k.length + v.length, 0);
    return {
        get length() { return map.size; },
        key: i => [...map.keys()][i] ?? null,
        getItem: k => map.get(String(k)) ?? null,
        removeItem: k => { map.delete(String(k)); },
        clear: () => map.clear(),
        size,
        setItem(key, value) {
            const k = String(key);
            const v = String(value);
            const old = map.has(k) ? k.length + map.get(k).length : 0;
            if (size() - old + k.length + v.length > limit) {
                const e = new Error('fuldt');
                e.name = 'QuotaExceededError';
                throw e;
            }
            map.set(k, v);
        },
    };
}

beforeEach(() => {
    limit = Infinity;
    Object.defineProperty(globalThis, 'localStorage', { value: limitedStorage(), configurable: true, writable: true });
    classStore._invalidateClassesCache();
});
afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', original);
    classStore._invalidateClassesCache();
});

/** Tilfældige tal med fast frø (mulberry32), så en fejl kan gentages. */
function makeRandom(seed) {
    let s = seed;
    return (n) => {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return Math.floor(((t ^ (t >>> 14)) >>> 0) / 4294967296 * n);
    };
}

/** En klasse med op til fem sessioner, nyeste først. */
function randomClass(filename, random) {
    const tag = filename[0];
    const rows = 2 + random(6);
    const first = random(4);
    const history = Array.from({ length: random(6) }, (_, i) => ({
        id: `${tag}${first + i}`, name: `${tag}${first + i}`,
        date: new Date(Date.UTC(2099, 0, 1) - (first + i) * 36e5).toISOString(),
    }));
    const filler = 'y'.repeat(50 + random(600));
    const hasGroups = random(3) > 0;
    return {
        filename, name: tag, id_column: 'Navn', history,
        data: Array.from({ length: rows }, (_, i) => ({ Navn: `${tag}-elev ${i}`, _rowId: `${tag}${i}` })),
        sessions: Object.fromEntries(history.map(e => [e.id, { id: e.id, filler }])),
        groups: hasGroups ? { standard: [{ name: 'Group 1', members: [`${tag}0`] }], matrix: [] } : null,
        groupTopics: hasGroups ? { 'S_Group 1': 'Klima' } : {},
    };
}

const read = key => JSON.parse(localStorage.getItem(key) || 'null');
const snapshot = f => [JSON.stringify(classStore.getClass(f)),
    localStorage.getItem(`grupdk_groups_${f}`), localStorage.getItem(`grupdk_history_${f}`)];

it('400 gendannelser i et lager, der løber fuldt: intet tab uden besked', async () => {
    const random = makeRandom(614);
    let hitLimit = 0;
    for (let round = 0; round < 400; round++) {
        localStorage.clear();
        classStore._invalidateClassesCache();
        limit = Infinity;
        const names = ['a.csv', 'b.csv', 'c.csv', 'd.csv'].slice(0, 2 + random(3));
        const here = names.filter(() => random(3) > 0).map(f => randomClass(f, random));
        if (here.length > 0) await restoreBackup(here);
        const before = new Map(here.map(c => [c.filename, snapshot(c.filename)]));

        const file = names.map(f => randomClass(f, random));
        const mode = ['overwrite', 'rename', 'skip'][random(3)];
        limit = localStorage.size() + random(6000);
        const inspected = await inspectBackup(file);
        const res = await restoreBackup(inspected.valid, { collisionMode: mode, shownCollisions: inspected.collisions });
        const where = `runde ${round}, ${mode}`;

        expect(res.error, where).toBeUndefined();
        expect(res.written + res.failed.length + res.skipped, where).toBe(file.length);
        if (res.partial.length > 0 || res.failed.length > 0) hitLimit++;

        const failed = new Set(res.failed.map(f => f.filename));
        for (const [filename, old] of before) {
            if (mode !== 'overwrite' || failed.has(filename)) expect(snapshot(filename), where).toEqual(old);
        }

        for (const filename of res.writtenFilenames) {
            const source = file.find(c => filename === c.filename
                || filename.startsWith(c.filename.replace('.csv', '_restored')));
            const note = res.partial.find(p => p.filename === filename);
            const history = read(`grupdk_history_${filename}`) || [];
            const newest = source.history.slice(0, history.length).map(e => e.name);
            expect(history.map(e => e.name), where).toEqual(newest);
            expect(note ? note.sessionsRestored : source.history.length, where).toBe(history.length);
            if (source.groups) {
                if (!read(`grupdk_groups_${filename}`)) expect(note?.parts, where).toContain('grupper');
                if (!read(`grupdk_topics_${filename}`)) expect(note?.parts, where).toContain('emner');
            }
        }

        const listed = classStore.getClasses()
            .flatMap(c => (read(`grupdk_history_${c.filename}`) || []).map(e => `grupdk_session_${e.id}`));
        const stored = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
            .filter(key => key.startsWith('grupdk_session_'));
        expect(stored.sort(), where).toEqual(listed.sort());
    }
    // Ellers beviser testen intet: loftet skal være ramt mange gange.
    expect(hitLimit).toBeGreaterThan(100);
});
