// classLock.js: kun én fane ad gangen retter i en klasse.
//
// Kritisk gennemgang 12/12 2026, fund 2.1 og 2.2, Kenneths valg A. Før kunne
// to faner med samme klasse åben skrive oven i hinanden: fane B gemte hele
// klassen med sine gamle data, og en rettelse fra fane A forsvandt uden et
// ord. Advarslerne om "ændret i en anden fane" havde huller (2.2).
//
// Nu tager den fane, der åbner klassen, en lås i browseren
// (`navigator.locks`, findes i Safari fra 15.4, Firefox fra 96 og Chrome
// fra 69). En anden fane med samme klasse får ikke låsen. Den viser klassen,
// men kan ikke rette i den (`state.classReadOnly`), og et banner tilbyder
// "Arbejd her i stedet". Lukker den første fane, eller skifter den klasse,
// får den ventende fane låsen af sig selv, henter klassen igen og kan rette.
//
// "Arbejd her i stedet" beder først den anden fane om at gemme og give slip
// (BroadcastChannel). Svarer den ikke inden for et sekund (fx en frosset
// fane), tages låsen med magt (`steal`). Den fane, der mister låsen, holder
// op med at gemme med det samme og viser banneret.
//
// Mangler `navigator.locks` (en meget gammel browser), er alle faner frie som
// før. Advarslerne om en anden fane i storage.js og classStore.js bliver
// stående som et ekstra værn.

import { state } from './state.js';

const LOCK_PREFIX = 'grupdk-class-';
const CHANNEL = 'grupdk-class-lock';
const POLITE_WAIT_MS = 1000;

let heldFile = null;        // filnavnet, fanen har låsen til
let releaseHeld = null;     // slipper låsen (resolver låsens løfte)
let waitAbort = null;       // stopper en ventende anmodning
let onRegained = null;      // kaldes, når en ventende fane får låsen
let onLost = null;          // kaldes, når låsen tages fra fanen
let flushBeforeRelease = null; // gemmer det, der venter, før fanen giver slip
let channel = null;

const hasLocks = () => typeof navigator !== 'undefined'
    && !!(navigator.locks && typeof navigator.locks.request === 'function');

function lockName(filename) {
    return LOCK_PREFIX + filename;
}

/** Er klassen på skærmen kun til at se på i denne fane? */
export function isClassReadOnly(filename = state.currentClass?.filename) {
    return !!(state.classReadOnly && filename && filename === state.classReadOnlyFile);
}

function setReadOnly(filename) {
    state.classReadOnly = !!filename;
    state.classReadOnlyFile = filename || null;
}

/**
 * Hvad appen skal gøre, når låsen skifter hænder. Sættes én gang fra
 * useClasses.js: `regained` henter klassen igen fra lageret, `lost` dropper
 * det, der venter på at blive gemt, og `flush` gemmer det.
 */
export function setClassLockHandlers({ regained, lost, flush } = {}) {
    onRegained = regained || null;
    onLost = lost || null;
    flushBeforeRelease = flush || null;
}

function stopWaiting() {
    if (waitAbort) {
        waitAbort.abort();
        waitAbort = null;
    }
}

/** Slip låsen og en ventende anmodning (klasseskift, klassen lukket). */
export function releaseClassLock() {
    stopWaiting();
    if (releaseHeld) {
        const r = releaseHeld;
        releaseHeld = null;
        heldFile = null;
        r();
    }
    setReadOnly(null);
}

/**
 * Hold låsen, til `releaseHeld` kaldes. Tages den med magt fra en anden fane,
 * afvises løftet med AbortError: så bliver fanen skrivebeskyttet og stiller
 * sig i kø igen.
 */
function holdLock(filename, lock) {
    if (!lock) return null;
    heldFile = filename;
    return new Promise(resolve => { releaseHeld = resolve; });
}

/**
 * Fanen har fået låsen efter at have ventet. Skrivebeskyttelsen slippes
 * FØRST, når klassen er hentet igen fra lageret. Ellers kunne en udskudt
 * skrivning fra fanens gamle hukommelse nå at skrive oven i det, den anden
 * fane har gemt imens (selectClass starter med flushPendingEdits).
 */
async function takeOver(filename) {
    try {
        await onRegained?.(filename);
    } catch (e) {
        console.error('[classLock] Genindlæsning fejlede:', e);
    }
    if (heldFile === filename) setReadOnly(null);
}

function onHeldLockError(filename, err) {
    if (err && err.name === 'AbortError' && heldFile === filename) {
        // Låsen er taget af en anden fane ("Arbejd her i stedet").
        releaseHeld = null;
        heldFile = null;
        setReadOnly(filename);
        onLost?.(filename);
        waitForLock(filename);
    }
}

/**
 * Stil fanen i kø til låsen. Får den låsen (den anden fane er lukket eller har
 * skiftet klasse), hentes klassen igen, og fanen kan rette.
 */
function waitForLock(filename) {
    stopWaiting();
    const ac = new AbortController();
    waitAbort = ac;
    navigator.locks.request(lockName(filename), { signal: ac.signal }, async (lock) => {
        if (ac.signal.aborted || state.currentClass?.filename !== filename) return;
        waitAbort = null;
        const held = holdLock(filename, lock);
        // Hent det, den anden fane har gemt, før fanen må rette.
        await takeOver(filename);
        return held;
    }).catch(err => onHeldLockError(filename, err));
}

/**
 * Tag låsen til den klasse, der åbnes. Svarer, når det er afgjort, om fanen
 * kan rette (true) eller kun se (false).
 *
 * @param {string} filename
 * @returns {Promise<boolean>}
 */
export function lockClass(filename) {
    if (!filename) { releaseClassLock(); return Promise.resolve(true); }
    if (!hasLocks()) { setReadOnly(null); return Promise.resolve(true); }
    if (heldFile === filename && releaseHeld) return Promise.resolve(true);
    releaseClassLock();
    listen();
    return new Promise(resolveDecision => {
        navigator.locks.request(lockName(filename), { ifAvailable: true }, (lock) => {
            if (!lock) {
                setReadOnly(filename);
                resolveDecision(false);
                waitForLock(filename);
                return undefined;
            }
            const held = holdLock(filename, lock);
            setReadOnly(null);
            resolveDecision(true);
            return held;
        }).catch(err => {
            onHeldLockError(filename, err);
            resolveDecision(!state.classReadOnly);
        });
    });
}

/**
 * "Arbejd her i stedet": bed den anden fane om at gemme og give slip, og tag
 * låsen. Svarer den ikke inden for et sekund, tages låsen med magt.
 */
export async function workHere() {
    const filename = state.currentClass?.filename;
    if (!filename || !hasLocks() || !isClassReadOnly(filename)) return false;
    listen();
    channel?.postMessage({ type: 'release', filename });
    // Den ventende anmodning (waitForLock) får låsen, når den anden fane
    // giver slip. Gør den ikke det i tide, stjæles låsen.
    const got = await new Promise(resolve => {
        const t = setTimeout(() => resolve(false), POLITE_WAIT_MS);
        const check = setInterval(() => {
            if (heldFile === filename) { clearTimeout(t); clearInterval(check); resolve(true); }
        }, 50);
        setTimeout(() => clearInterval(check), POLITE_WAIT_MS + 10);
    });
    if (got) return true;
    stopWaiting();
    // Låsen holdes, så længe callback'ens løfte ikke er afgjort. Derfor
    // ventes der kun, til fanen HAR låsen og har hentet klassen, ikke på
    // selve request-kaldet (det ville vente, til låsen slippes igen).
    await new Promise(done => {
        navigator.locks.request(lockName(filename), { steal: true }, async (lock) => {
            const held = holdLock(filename, lock);
            await takeOver(filename);
            done();
            return held;
        }).catch(err => { onHeldLockError(filename, err); done(); });
    });
    return heldFile === filename;
}

/**
 * Skriv i en klasse, som denne fane ikke nødvendigvis har åben (gendannelse
 * fra backup med "Overskriv mine"). Har en anden fane klassen åben, svarer
 * den null: så må der ikke skrives, for den anden fane ville bagefter gemme
 * sin gamle udgave oven i (set i gennemsyn 369, 12/12 2026).
 *
 * Ellers svarer den en funktion, der slipper låsen igen, når skrivningen er
 * færdig. Holder fanen selv låsen (klassen er åben her), er der intet at
 * tage: Web Locks kan ikke tages to gange af samme fane.
 *
 * @param {string} filename
 * @returns {Promise<(() => void) | null>}
 */
export function claimClassForWrite(filename) {
    const noop = () => {};
    if (!filename || !hasLocks()) return Promise.resolve(noop);
    if (heldFile === filename && releaseHeld) return Promise.resolve(noop);
    return new Promise(resolveClaim => {
        navigator.locks.request(lockName(filename), { ifAvailable: true }, (lock) => {
            if (!lock) { resolveClaim(null); return undefined; }
            // Låsen holdes, til løftet her er afgjort, altså til kalderen
            // kalder den funktion, den får.
            return new Promise(release => resolveClaim(release));
        }).catch(err => {
            console.error('[classLock] Låsen til gendannelsen fejlede:', err);
            resolveClaim(null);
        });
    });
}

/** Lyt efter en anden fane, der beder om at få låsen. */
function listen() {
    if (channel || typeof BroadcastChannel === 'undefined') return;
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e) => {
        const msg = e.data || {};
        if (msg.type !== 'release' || !msg.filename || msg.filename !== heldFile) return;
        // Gem det, der venter, og giv slip. Fanen bliver skrivebeskyttet og
        // stiller sig i kø, så den får klassen igen, når den anden slipper.
        try { flushBeforeRelease?.(); } catch (err) { console.error('[classLock] Gem før slip fejlede:', err); }
        const filename = heldFile;
        const r = releaseHeld;
        releaseHeld = null;
        heldFile = null;
        setReadOnly(filename);
        onLost?.(filename);
        r?.();
        waitForLock(filename);
    };
}
