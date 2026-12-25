// To faner, to forskellige klasser, ét fælles lager (kritisk gennemgang
// 15/12, F18). Hver skrivning gemmer hele klasselisten. Læser fane B listen,
// før fane A's skrivning er nået frem, skriver B A's rettelse væk.
//
// Testene styrer rækkefølgen selv: begge "faner" læser den samme gamle
// udgave, før nogen af dem skriver. Det er netop det, en tidsprøve kun
// rammer af og til. Bagefter hører fane A om B's skrivning
// (_repairLostWrites, som storage-hændelsen kalder).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { classStore, OWN_WRITE_MS } from './classStore.js';
import { CLASSES_KEY, RECENT_DELETES_KEY } from './storageKeys.js';

const ClassStore = classStore.constructor;
const csv = 'Navn,Bemærkning\nElev 1,a\nElev 2,b\n';
const list = () => JSON.parse(localStorage.getItem(CLASSES_KEY) || '[]');
const byName = (name) => list().find(c => c.name === name);
const firstCell = (name) => byName(name)?.content?.data?.[0]?.Navn;

let clock = Date.parse('2026-12-15T10:00:00Z');
const tick = (ms = 10) => { clock += ms; vi.setSystemTime(clock); };

/** Ret første celle i klassen, som fanen `store` gemmer den. */
function editFirstCell(store, filename, value) {
    const cls = store.getClasses().find(c => c.filename === filename);
    const data = cls.content.data.map((row, i) => (i === 0 ? { ...row, Navn: value } : row));
    return store.updateClass(filename, { ...cls.content, data });
}

describe('to faner skriver hver sin klasse på samme tid', () => {
    let a, b, alpha, beta;
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        tick();
        localStorage.clear();
        a = new ClassStore();
        b = new ClassStore();
        alpha = a.createClass('Alpha', csv).filename;
        tick();
        beta = a.createClass('Beta', csv).filename;
        tick();
        // Kun skrivningerne i selve testen tæller som fanernes egne.
        a._ownWrites.clear();
        b._ownWrites.clear();
    });
    afterEach(() => vi.useRealTimers());

    it('to rettelser i hver sin klasse overlever begge', () => {
        const before = localStorage.getItem(CLASSES_KEY);
        editFirstCell(a, alpha, 'Alpha1');
        tick();
        // B læste listen, før A's skrivning nåede frem
        localStorage.setItem(CLASSES_KEY, before);
        b._invalidateClassesCache();
        editFirstCell(b, beta, 'Beta1');
        expect(firstCell('Alpha')).toBe('Elev 1');   // A's rettelse er skrevet væk …
        a._repairLostWrites();                        // … indtil A hører om B's skrivning
        expect(firstCell('Alpha')).toBe('Alpha1');
        expect(firstCell('Beta')).toBe('Beta1');
        // B hører om A's reparation og har intet at tilføje
        b._repairLostWrites();
        expect(firstCell('Alpha')).toBe('Alpha1');
        expect(firstCell('Beta')).toBe('Beta1');
    });

    it('to nye klasser på samme tid: begge findes bagefter', () => {
        const before = localStorage.getItem(CLASSES_KEY);
        a.createClass('Gamma', csv);
        tick();
        localStorage.setItem(CLASSES_KEY, before);
        b._invalidateClassesCache();
        b.createClass('Delta', csv);
        a._repairLostWrites();
        expect(list().map(c => c.name).sort()).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
    });

    it('en anden fanes nyere udgave af samme klasse står', () => {
        editFirstCell(a, alpha, 'Alpha1');
        tick();
        b._invalidateClassesCache();
        editFirstCell(b, alpha, 'Alpha2');           // B så A's udgave og rettede videre
        a._repairLostWrites();
        expect(firstCell('Alpha')).toBe('Alpha2');
    });

    it('en klasse, fanen har slettet, kommer ikke tilbage med en gammel liste', () => {
        const before = localStorage.getItem(CLASSES_KEY);
        a.deleteClass(beta);
        tick();
        localStorage.setItem(CLASSES_KEY, before);
        b._invalidateClassesCache();
        editFirstCell(b, alpha, 'Alpha1');
        expect(byName('Beta')).toBeDefined();
        a._repairLostWrites();
        expect(byName('Beta')).toBeUndefined();
        expect(firstCell('Alpha')).toBe('Alpha1');
    });

    it('en omdøbning overlever også', () => {
        const before = localStorage.getItem(CLASSES_KEY);
        a.renameClass(alpha, 'Alpha nyt navn');
        tick();
        localStorage.setItem(CLASSES_KEY, before);
        b._invalidateClassesCache();
        editFirstCell(b, beta, 'Beta1');
        a._repairLostWrites();
        expect(byName('Alpha nyt navn')).toBeDefined();
        expect(firstCell('Beta')).toBe('Beta1');
    });

    it('en gammel skrivning vækker ikke en klasse, en anden fane har slettet', () => {
        a.createClass('Gamma', csv);
        tick(OWN_WRITE_MS + 1000);
        b._invalidateClassesCache();
        b.deleteClass(b.getClasses().find(c => c.name === 'Gamma').filename);
        a._repairLostWrites();
        expect(byName('Gamma')).toBeUndefined();
    });

    it('ingen skrivning, når intet mangler', () => {
        editFirstCell(a, alpha, 'Alpha1');
        tick();
        b._invalidateClassesCache();
        editFirstCell(b, beta, 'Beta1');
        const spy = vi.spyOn(globalThis.Storage.prototype, 'setItem');
        a._repairLostWrites();
        expect(spy).not.toHaveBeenCalledWith(CLASSES_KEY, expect.anything());
        spy.mockRestore();
    });
});

describe('en klasse, en anden fane sletter med vilje', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        tick();
        localStorage.clear();
    });
    afterEach(() => vi.useRealTimers());

    it('A opretter, B sletter: A skriver den ikke ind igen', () => {
        const a = new ClassStore();
        const b = new ClassStore();
        const name = a.createClass('Alpha', csv).filename;
        tick();
        b._invalidateClassesCache();
        b.deleteClass(name);
        a._repairLostWrites();
        expect(byName('Alpha')).toBeUndefined();
    });

    it('A retter, B sletter bagefter: A skriver den ikke ind igen', () => {
        const a = new ClassStore();
        const b = new ClassStore();
        const name = a.createClass('Alpha', csv).filename;
        tick();
        editFirstCell(a, name, 'Alpha1');
        tick();
        b._invalidateClassesCache();
        b.deleteClass(name);
        a._repairLostWrites();
        expect(byName('Alpha')).toBeUndefined();
    });

    // 632. gennemsyn (frø 114 i tools/tur-to-faner.spec.ts): begge faner
    // slettede hver sin klasse på samme tid, og B's liste over sletninger
    // skrev A's mærke væk. B havde selv rettet i klassen og skrev den ind
    // igen, A fjernede den, og sådan frem og tilbage.
    it('to sletninger på samme tid: begge klasser bliver væk', () => {
        const a = new ClassStore();
        const b = new ClassStore();
        const alpha = b.createClass('Alpha', csv).filename;
        tick();
        const beta = b.createClass('Beta', csv).filename;
        tick();
        const marks = localStorage.getItem(RECENT_DELETES_KEY);
        a._invalidateClassesCache();
        a.deleteClass(alpha);
        tick();
        // B læste mærkerne, før A's sletning nåede frem
        if (marks === null) localStorage.removeItem(RECENT_DELETES_KEY);
        else localStorage.setItem(RECENT_DELETES_KEY, marks);
        b._invalidateClassesCache();
        b.deleteClass(beta);
        for (let i = 0; i < 3; i++) { tick(); b._repairLostWrites(); tick(); a._repairLostWrites(); }
        b._repairLostWrites();
        expect(list()).toEqual([]);
    });
});
