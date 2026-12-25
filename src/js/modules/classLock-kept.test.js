// En anden fane beder pænt om klassen ("Arbejd her i stedet"), mens denne fane
// skriver en gendannelse i den (632. gennemsyn). Låsen må først gives videre,
// når skrivningen er færdig. Testen med magt står i classLock-restore.test.js.
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { state } from './state.js';
import { claimClassForWrite, lockClass, releaseClassLock, isClassReadOnly } from './classLock.js';

const channels = [];
class FakeChannel {
    constructor() { channels.push(this); }
    postMessage() {}
}
const ask = (filename, sentAt = Date.now()) =>
    channels.forEach(c => c.onmessage?.({ data: { type: 'release', filename, sentAt } }));

let held;
beforeEach(() => {
    held = new Set();
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    Object.defineProperty(navigator, 'locks', { configurable: true, value: {
        request(name, opts, cb) {
            if (held.has(name)) return opts?.ifAvailable ? Promise.resolve(cb(null)) : new Promise(() => {});
            held.add(name);
            return Promise.resolve(cb({ name })).finally(() => held.delete(name));
        },
    } });
    state.currentClass = { filename: 'a.csv' };
});
afterEach(() => {
    releaseClassLock();
    state.currentClass = null;
    delete navigator.locks;
    vi.unstubAllGlobals();
});

it('låsen gives først videre, når gendannelsen er færdig', async () => {
    await lockClass('a.csv');
    const release = await claimClassForWrite('a.csv');
    ask('a.csv');
    await Promise.resolve();
    expect(held.has('grupdk-class-a.csv')).toBe(true);
    expect(isClassReadOnly('a.csv')).toBe(false);
    await release();
    expect(isClassReadOnly('a.csv')).toBe(true);
    await vi.waitFor(() => expect(held.has('grupdk-class-a.csv')).toBe(false));
});

it('beder ingen om klassen, beholder fanen den', async () => {
    await lockClass('a.csv');
    const release = await claimClassForWrite('a.csv');
    await release();
    expect(held.has('grupdk-class-a.csv')).toBe(true);
    expect(isClassReadOnly('a.csv')).toBe(false);
    // Og bagefter svarer den med det samme igen.
    ask('a.csv');
    expect(isClassReadOnly('a.csv')).toBe(true);
});
