/**
 * Vitest global setup
 * Provides a minimal browser-like environment for modules that expect window/DOM.
 */

// Polyfill crypto.randomUUID (not available in all jsdom versions)
if (typeof globalThis.crypto === 'undefined') {
    globalThis.crypto = {};
}
if (!globalThis.crypto.randomUUID) {
    globalThis.crypto.randomUUID = () =>
        'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
}

// Vitest 4 ships a stub localStorage that lacks clear()/key()/length.
// happy-dom does provide a real Storage implementation, but if vitest's
// stub wins (e.g. when --localstorage-file is auto-injected) we fall
// back to an in-memory polyfill so tests can run consistently.
function ensureWorkingLocalStorage() {
    try {
        if (typeof localStorage !== 'undefined'
            && typeof localStorage.clear === 'function') {
            return; // already working
        }
    } catch (_) { /* fall through */ }

    const store = new Map();
    const polyfill = {
        getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
        setItem: (k, v) => { store.set(String(k), String(v)); },
        removeItem: (k) => { store.delete(String(k)); },
        clear: () => { store.clear(); },
        key: (i) => Array.from(store.keys())[i] ?? null,
        get length() { return store.size; },
    };
    // Som browserens Storage: Object.keys(localStorage) giver de gemte
    // nøgler, ikke metodenavnene. Før gav den getItem, setItem … og intet
    // andet, så en test, der tog et øjebliksbillede af lageret med
    // Object.keys, sammenlignede to ens lister og kunne ikke fejle (473.
    // gennemsyn: classLock.test.js og persistence.test.js). Metoderne ligger
    // stadig på objektet selv, så vi.spyOn(localStorage, 'setItem') virker.
    const own = (p) => typeof p === 'string' && !(p in polyfill) && store.has(p);
    const storage = new Proxy(polyfill, {
        get: (target, p, receiver) => (own(p) ? store.get(p) : Reflect.get(target, p, receiver)),
        has: (target, p) => own(p) || Reflect.has(target, p),
        ownKeys: () => Array.from(store.keys()).filter(k => !(k in polyfill)),
        getOwnPropertyDescriptor: (target, p) => (own(p)
            ? { value: store.get(p), enumerable: true, configurable: true, writable: true }
            : Reflect.getOwnPropertyDescriptor(target, p)),
    });
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: storage,
    });
}
ensureWorkingLocalStorage();

beforeEach(() => {
    ensureWorkingLocalStorage();
    localStorage.clear();
});
