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
import { LOCK_STOLEN_KEY } from './storageKeys.js';

const LOCK_PREFIX = 'grupdk-class-';
const CHANNEL = 'grupdk-class-lock';
const POLITE_WAIT_MS = 1000;
// En besked om at give slip, der er ældre end dette, besvares ikke (se listen).
const STALE_RELEASE_MS = 800;

let heldFile = null;        // filnavnet, fanen har låsen til
let releaseHeld = null;     // slipper låsen (resolver låsens løfte)
let waitAbort = null;       // stopper en ventende anmodning
let onRegained = null;      // kaldes, når en ventende fane får låsen
let onLost = null;          // kaldes, når låsen tages fra fanen
let flushBeforeRelease = null; // gemmer det, der venter, før fanen giver slip
let hasUnsaved = null;      // blev noget afvist, fordi lageret er fuldt?
let channel = null;
// Hvert lockClass() og releaseClassLock() tæller én op. Et svar fra browseren
// på en ældre anmodning er forældet og må hverken holde låsen eller gøre
// fanen skrivebeskyttet (se lockClass, 501. gennemsyn).
let lockRequest = 0;
let pendingLock = null;     // { filename, decision } mens svaret ventes

// Fanens eget tilfældige id. Bruges kun til at se, om det var en ANDEN fane,
// der tog låsen med magt (se writeBlocked).
const TAB_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);

const hasLocks = () => typeof navigator !== 'undefined'
    && !!(navigator.locks && typeof navigator.locks.request === 'function');

function lockName(filename) {
    return LOCK_PREFIX + filename;
}

/** Er klassen på skærmen kun til at se på i denne fane? */
export function isClassReadOnly(filename = state.currentClass?.filename) {
    return !!(state.classReadOnly && filename && filename === state.classReadOnlyFile);
}

/**
 * Må fanen ikke skrive i klassen? Det gælder en skrivebeskyttet fane, men
 * også en fane, der tror, den har låsen, mens en anden fane har taget den
 * med magt.
 *
 * Det sidste sker, når fanen har hængt over et sekund (en tung udregning, en
 * fane i dvale). Når den vågner, står flere ting i kø: besked om, at låsen
 * er taget, men også et udskudt gem (elevlistens debounce på 1 sek.). Kom
 * gemmet først, skrev fanen sin gamle udgave oven i det, den anden fane havde
 * rettet imens (475. gennemsyn, set i Firefox og WebKit). Den anden fane
 * skriver derfor i lageret, at den har taget låsen (`markStolen`), og
 * lageret spørger her før hver skrivning. Et lager er det eneste, faner kan
 * læse af hinanden med det samme.
 *
 * Kun lagerets værn bruger den. Skærmen (banneret) følger `isClassReadOnly`.
 */
export function writeBlocked(filename = state.currentClass?.filename) {
    if (isClassReadOnly(filename)) return true;
    if (!filename || heldFile !== filename) return false;
    const stolen = readStolen();
    return !!(stolen && stolen.filename === filename && stolen.by !== TAB_ID);
}

function readStolen() {
    try {
        const v = JSON.parse(localStorage.getItem(LOCK_STOLEN_KEY));
        return v && typeof v === 'object' ? v : null;
    } catch (e) {
        return null;
    }
}

/** Denne fane har taget låsen med magt: sig det til den, der mistede den. */
function markStolen(filename) {
    try {
        localStorage.setItem(LOCK_STOLEN_KEY, JSON.stringify({ filename, by: TAB_ID }));
    } catch (e) {
        // Fuldt lager: så må værnet i listen (STALE_RELEASE_MS) og
        // AbortError'en klare det alene.
    }
}

/**
 * Fanen har fået låsen. Står der, at en anden fane tog netop denne klasse,
 * er det gammelt (den fane har givet slip), så mærket fjernes. Ellers ville
 * fanen aldrig kunne gemme klassen igen.
 */
function forgetStolen(filename) {
    const stolen = readStolen();
    if (stolen && stolen.filename === filename && stolen.by !== TAB_ID) {
        try { localStorage.removeItem(LOCK_STOLEN_KEY); } catch (e) { /* intet at gøre */ }
    }
}

/**
 * Klassen er slettet: et mærke om, at en fane tog netop den klasse med magt,
 * fjernes, så filnavnet ikke bliver liggende i lageret (476. gennemsyn).
 * Kaldes kun fra sletningen (useClasses.js), ikke fra cleanupClassStorage:
 * den bruges også af gendannelsen, og der ville en fane, der har mistet
 * låsen, kunne fjerne sit eget værn og skrive oven i den anden fane.
 */
export function forgetStolenClass(filename) {
    const stolen = readStolen();
    if (filename && stolen && stolen.filename === filename) {
        try { localStorage.removeItem(LOCK_STOLEN_KEY); } catch (e) { /* intet at gøre */ }
    }
}

// Fanens eget navn i browserens låseoversigt. En lås med fanens id holdes,
// så længe fanen lever, og dens clientId er fanens (se lockStillHeld).
const SELF_LOCK = 'grupdk-tab-' + TAB_ID;
let ownClientId = null; // løfte om fanens clientId (eller null)

function ownClient() {
    if (!ownClientId) {
        ownClientId = new Promise(resolve => {
            navigator.locks.request(SELF_LOCK, async () => {
                try {
                    const snap = await navigator.locks.query();
                    resolve(snap.held.find(l => l.name === SELF_LOCK)?.clientId || null);
                } catch (e) {
                    resolve(null);
                }
                return new Promise(() => {}); // holdes, til fanen lukker
            }).catch(() => resolve(null));
        });
    }
    return ownClientId;
}

/**
 * Er låsen til klassen stadig fanens egen? Spørges af de udskudte gem
 * (debounce med `gate`), lige før de skriver.
 *
 * Hængte fanen over et sekund, kan en anden fane have taget låsen med magt.
 * Når fanen vågner, kan et udskudt gem køre, før fanen har hørt om det. I
 * Chromium og Firefox fanger mærket i lageret det (writeBlocked), men i
 * WebKit når lageret ikke frem mellem faner med det samme: gemmet så intet
 * mærke og skrev fanens gamle udgave oven i den anden fanes rettelser
 * (476. gennemsyn, rød 3 af 3 i WebKit). Browserens låseoversigt
 * (`navigator.locks.query`) ved det med det samme, i alle tre browsere.
 *
 * Svarer true med det samme, når der intet er at spørge om (ingen lås, ingen
 * Web Locks), ellers et løfte. Kan oversigten ikke læses, svares true, så et
 * gem aldrig tabes af den grund.
 */
export function lockStillHeld() {
    const filename = heldFile;
    if (!filename || !hasLocks() || typeof navigator.locks.query !== 'function') return true;
    return Promise.all([ownClient(), navigator.locks.query()]).then(([me, snap]) => {
        if (!me) return true;
        const entry = (snap.held || []).find(l => l.name === lockName(filename));
        return !!entry && entry.clientId === me;
    }, () => true);
}

// --- En fane, der lige har hængt (479. gennemsyn) ---
//
// lockStillHeld dækker kun de udskudte gem. Et klik, læreren gav, mens fanen
// hang, står også i kø, og dets gem er synkront (fx fraværsknappen, der
// kalder autoSave med det samme). I Chromium kom klikket før lagerets mærke
// fra den anden fane, så writeBlocked så intet, og fanen skrev sin gamle
// klasse oven i den anden fanes rettelser (3 af 3).
//
// Et hjerteslag noterer tiden fire gange i sekundet. Er der gået mere end
// WOKE_MS siden sidste slag, når fanen vil skrive, har den lige hængt (eller
// stået skjult, hvor browseren kun lader timere køre én gang i sekundet).
// Så skrives intet med det samme: skrivningen stilles i kø, låseoversigten
// spørges, og køen skrives i samme rækkefølge, hvis låsen stadig er fanens.
// Er den ikke, droppes køen, og klassen hentes forfra, når fanen får låsen
// igen (onLost). Skrivningen tabes altså aldrig, den kommer få ms senere.
//
// Grænsen er over et sekund, fordi en skjult fanes timere kører én gang i
// sekundet. Den anden fane venter 1 sek. (POLITE_WAIT_MS), før den tager
// låsen, og læreren skal derefter nå at rette noget, så en fane, der kan
// have mistet låsen, har hængt længere end grænsen.
const BEAT_MS = 250;
const WOKE_MS = 1500;
let lastBeat = Date.now();
let beatTimer = null;
let deferredWrites = null; // skrivninger, der venter på låseoversigten
let writeNowDepth = 0;     // > 0: skriv med det samme (writeNow)
// Hjerteslaget har selv set et hul. Efter et hæng kan dets egen timer køre
// før klikket i køen (set i WebKit, 1 af 5), og så lignede fanen en vågen
// fane. Mistanken står, til låseoversigten har svaret (deferWrite).
let wokeSuspect = false;
// Det, køen vil skrive, efter nøgle (null = slettes). En skrivning i kø er
// endnu ikke i lageret, men kalderen fik svaret "gemt". Uden dette læste
// Historik den gamle liste lige efter et omdøb, og et emne gemt i en løkke
// (læs kortet, sæt ét emne, skriv det hele) skrev det forriges emne væk,
// fordi hvert gem læste kortet fra før køen (481. gennemsyn). Læs derfor
// lageret gennem pendingValue.
const pendingByKey = new Map();
// Lyttere, der skal læse forfra, når køen er skrevet eller droppet.
const flushListeners = new Set();

function startHeartbeat() {
    if (beatTimer || typeof setInterval !== 'function') return;
    lastBeat = Date.now();
    beatTimer = setInterval(() => {
        const now = Date.now();
        if (now - lastBeat > WOKE_MS) wokeSuspect = true;
        lastBeat = now;
    }, BEAT_MS);
}

/**
 * Kør `fn`, uden at dens skrivninger stilles i kø. Til de gem, der ikke kan
 * vente: når fanen lukkes (pagehide, beforeunload), og når fanen giver låsen
 * videre efter en høflig besked. Der ville en kø først blive skrevet, efter
 * fanen er lukket eller låsen er givet væk, altså aldrig.
 */
export function writeNow(fn) {
    writeNowDepth++;
    try {
        return fn();
    } finally {
        writeNowDepth--;
    }
}

/**
 * Skal en skrivning i klassen vente, til låseoversigten har svaret? Svarer
 * true, når `write` er stillet i kø (kalderen skal så svare "gemt" og ikke
 * skrive selv), ellers false (skriv som altid).
 *
 * @param {string} filename  klassen, der skrives i
 * @param {() => void} write  skrivningen, som den køres igen senere
 */
export function deferWrite(filename, write, pending) {
    if (writeNowDepth > 0 || !filename || heldFile !== filename) return false;
    if (deferredWrites) {
        deferredWrites.push(write);
        if (pending) pendingByKey.set(pending.key, pending.value);
        return true;
    }
    if (!wokeSuspect && Date.now() - lastBeat <= WOKE_MS) return false;
    const answer = lockStillHeld();
    if (answer === true) { wokeSuspect = false; return false; }
    deferredWrites = [write];
    if (pending) pendingByKey.set(pending.key, pending.value);
    const done = (ok) => {
        const queue = deferredWrites || [];
        deferredWrites = null;
        // Lageret er sandheden igen: køen skrives nu, eller den droppes.
        pendingByKey.clear();
        // Fanen er vågen nu. Uden dette stillede køens egne skrivninger sig
        // i kø igen, hvis hjerteslaget ikke har nået at slå endnu.
        lastBeat = Date.now();
        wokeSuspect = false;
        if (ok) {
            for (const w of queue) {
                try { w(); } catch (e) { console.error('[classLock] Udsat skrivning fejlede:', e); }
            }
        }
        for (const cb of [...flushListeners]) {
            try { cb(ok); } catch (e) { console.error('[classLock] Lytter fejlede:', e); }
        }
    };
    answer.then(done, () => done(true));
    return true;
}

/**
 * Hvad står der under `key`, når køen er skrevet? `undefined`, når intet i
 * køen rører nøglen (læs så lageret), ellers teksten, eller null, hvis
 * nøglen slettes.
 */
export function pendingValue(key) {
    return pendingByKey.has(key) ? pendingByKey.get(key) : undefined;
}

/**
 * Kald `cb(ok)`, hver gang køen er skrevet (ok true) eller droppet, fordi en
 * anden fane har taget låsen (ok false). Til skærme, der viser noget fra
 * lageret (Historik). Svarer med en funktion, der stopper lytningen.
 */
export function onDeferredFlush(cb) {
    flushListeners.add(cb);
    return () => flushListeners.delete(cb);
}

/** Står der skrivninger i kø lige nu? Så kan en læsning vente (api.js). */
export function hasDeferredWrites() {
    return !!deferredWrites;
}

/**
 * Vent, til køen er skrevet eller droppet. Svarer med det samme, når intet
 * står i kø. Svaret er det samme som lytternes: true, når køen er skrevet,
 * false, når en anden fane har taget låsen.
 *
 * Til den, der læser hele klassen fra lageret lige efter et gem: backuppen
 * (retryFailedSave i classActions.js). En klasse i kø har ingen genvej som
 * pendingValue, for updateClass køres forfra med sine argumenter (483.
 * gennemsyn). Og til gendannelsen (restoreBackup i backup.js), der ellers
 * fik sin klasse skrevet over af køen bagefter (487. gennemsyn).
 */
export function deferredWritesSettled() {
    if (!deferredWrites) return Promise.resolve(true);
    return new Promise(resolve => {
        const stop = onDeferredFlush(ok => { stop(); resolve(ok); });
    });
}

function setReadOnly(filename) {
    state.classReadOnly = !!filename;
    state.classReadOnlyFile = filename || null;
}

/**
 * Hvad appen skal gøre, når låsen skifter hænder. Sættes én gang fra
 * useClasses.js: `regained` henter klassen igen fra lageret, `lost` dropper
 * det, der venter på at blive gemt, og `flush` gemmer det. `unsaved` svarer
 * med et løfte: true, når noget i klassen stadig kun står i hukommelsen, fordi
 * lageret er fuldt (se giveLockAway).
 */
export function setClassLockHandlers({ regained, lost, flush, unsaved } = {}) {
    onRegained = regained || null;
    onLost = lost || null;
    flushBeforeRelease = flush || null;
    hasUnsaved = unsaved || null;
}

function stopWaiting() {
    if (waitAbort) {
        waitAbort.abort();
        waitAbort = null;
    }
}

/**
 * Er det afgjort, om fanen kan rette i klassen? Sandt, når fanen har låsen,
 * eller når den er skrivebeskyttet. Falsk, når et svar blev forældet, fordi
 * en anden klasse blev lukket imens (releaseClassLock): så er låsen sluppet
 * igen, og der skal spørges forfra (loadSelectedClass i useClasses.js).
 */
export function classLockSettled(filename) {
    return !hasLocks() || heldFile === filename
        || (state.classReadOnly && state.classReadOnlyFile === filename);
}

/** Slip låsen og en ventende anmodning (klasseskift, klassen lukket). */
export function releaseClassLock() {
    // Et svar, der stadig er på vej, er forældet nu (se lockClass).
    lockRequest++;
    pendingLock = null;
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
    // Fanens clientId hentes nu, så det er klar, før et gem spørger.
    if (typeof navigator.locks.query === 'function') ownClient();
    startHeartbeat();
    forgetStolen(filename);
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
    // Samme klasse bedt om igen, før browseren har svaret: samme svar. En
    // anmodning mere ville finde låsen hos fanen selv og gøre fanen
    // skrivebeskyttet i sin egen klasse, i kø bag sig selv (501. gennemsyn).
    if (pendingLock && pendingLock.filename === filename) return pendingLock.decision;
    // Kunne fanen kun SE den klasse, der står på skærmen, må den heller ikke
    // rette i den, mens browseren svarer på låsen til den nye. Fanen har en
    // gammel udgave, og et klik i ventetiden skrev den oven i den anden fanes
    // rettelser (630. gennemsyn). Svaret nedenfor sætter mærket for den nye.
    const viewOnly = isClassReadOnly() ? state.classReadOnlyFile : null;
    releaseClassLock();
    if (viewOnly) setReadOnly(viewOnly);
    listen();
    const request = ++lockRequest;
    let answered = false;
    const decision = new Promise(resolveDecision => {
        navigator.locks.request(lockName(filename), { ifAvailable: true }, (lock) => {
            answered = true;
            if (request !== lockRequest) {
                // Et nyere klassevalg (eller en lukket klasse) kom imellem,
                // før browseren svarede. Uden dette holdt fanen låsen til den
                // forladte klasse, til fanen blev lukket, og en anden fane
                // kunne kun se den (501. gennemsyn). Returneres intet, slippes
                // låsen med det samme.
                resolveDecision(true);
                return undefined;
            }
            pendingLock = null;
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
            if (pendingLock?.decision === decision) pendingLock = null;
            // Browseren kunne slet ikke svare: så er fanen fri, som uden låse.
            if (!answered && request === lockRequest) setReadOnly(null);
            onHeldLockError(filename, err);
            resolveDecision(!state.classReadOnly);
        });
    });
    pendingLock = { filename, decision };
    return decision;
}

/**
 * "Arbejd her i stedet": bed den anden fane om at gemme og give slip, og tag
 * låsen. Svarer den ikke inden for et sekund, tages låsen med magt.
 *
 * Svarer true, når fanen fik klassen, og 'unsaved', når den anden fane
 * beholder den, fordi den har ændringer, der ikke kunne gemmes (giveLockAway).
 */
export async function workHere() {
    const filename = state.currentClass?.filename;
    if (!filename || !hasLocks() || !isClassReadOnly(filename)) return false;
    refusedFile = null;
    // Vælger læreren en anden klasse (eller lukker klassen), mens der
    // ventes, tæller lockClass/releaseClassLock op. Så må låsen ikke tages:
    // før tog fanen den forladte klasse fra den anden fane, holdt den, til
    // fanen blev lukket, og tabte låsen til den klasse, den viste (503.
    // gennemsyn).
    const request = lockRequest;
    const stillWanted = () => request === lockRequest && state.currentClass?.filename === filename;
    listen();
    channel?.postMessage({ type: 'release', filename, sentAt: Date.now() });
    // Den ventende anmodning (waitForLock) får låsen, når den anden fane
    // giver slip. Gør den ikke det i tide, stjæles låsen.
    const got = await new Promise(resolve => {
        const t = setTimeout(() => resolve(false), POLITE_WAIT_MS);
        const check = setInterval(() => {
            if (heldFile === filename) { clearTimeout(t); clearInterval(check); resolve(true); }
            else if (refusedFile === filename) { clearTimeout(t); clearInterval(check); resolve('unsaved'); }
        }, 50);
        setTimeout(() => clearInterval(check), POLITE_WAIT_MS + 10);
    });
    if (got) return got;
    if (!stillWanted()) return false;
    stopWaiting();
    // Låsen holdes, så længe callback'ens løfte ikke er afgjort. Derfor
    // ventes der kun, til fanen HAR låsen og har hentet klassen, ikke på
    // selve request-kaldet (det ville vente, til låsen slippes igen).
    await new Promise(done => {
        navigator.locks.request(lockName(filename), { steal: true }, async (lock) => {
            // Et klassevalg nåede imellem: slip låsen med det samme. Den
            // anden fane står i kø og får den straks igen.
            if (!stillWanted()) { done(); return undefined; }
            if (lock) markStolen(filename);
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
 * tage: Web Locks kan ikke tages to gange af samme fane. Beder en anden fane om
 * klassen imens ("Arbejd her i stedet"), får den først svar, når funktionen
 * kaldes. Ellers var låsen givet væk, før klassens gemte sessioner var skrevet
 * (de kommer til sidst), og Historik blev tom uden et ord (632. gennemsyn).
 *
 * Funktionen svarer med et løfte, der er afgjort, når browseren HAR sluppet
 * låsen. Vent på det. Ellers fandt lockClass() låsen optaget, når fanen
 * åbnede klassen lige efter, og fanen blev kort skrivebeskyttet i sin egen
 * klasse med "er åben i en anden fane" (605. gennemsyn).
 *
 * @param {string} filename
 * @returns {Promise<(() => (void|Promise<void>)) | null>}
 */
export function claimClassForWrite(filename) {
    const noop = () => {};
    if (!filename || !hasLocks()) return Promise.resolve(noop);
    if (heldFile === filename && releaseHeld) {
        keptForWrite = { filename, asked: null };
        return Promise.resolve(() => {
            if (keptForWrite?.filename !== filename) return;
            const { asked } = keptForWrite;
            keptForWrite = null;
            if (asked) giveLockAway(asked);
        });
    }
    return new Promise(resolveClaim => {
        // `freed` er afgjort, når låsen er sluppet (sådan svarer request()).
        const freed = navigator.locks.request(lockName(filename), { ifAvailable: true }, (lock) => {
            if (!lock) { resolveClaim(null); return undefined; }
            // Låsen holdes, til løftet her er afgjort, altså til kalderen
            // kalder den funktion, den får.
            return new Promise(letGo => resolveClaim(() => { letGo(); return freed; }));
        }).catch(err => {
            console.error('[classLock] Låsen til gendannelsen fejlede:', err);
            resolveClaim(null);
        });
    });
}

// Fanens egen klasse, mens en gendannelse skriver i den: { filename, asked }.
// `asked` er beskeden fra en anden fane, der har bedt om klassen imens.
let keptForWrite = null;

// Klassen, en anden fane har svaret nej til at give fra sig (se workHere).
let refusedFile = null;

/** Lyt efter en anden fane, der beder om at få låsen. */
function listen() {
    if (channel || typeof BroadcastChannel === 'undefined') return;
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e) => {
        const msg = e.data || {};
        if (msg.type === 'unsaved') { refusedFile = msg.filename || null; return; }
        if (msg.type !== 'release' || !msg.filename || msg.filename !== heldFile) return;
        if (keptForWrite?.filename === msg.filename) { keptForWrite.asked = msg; return; }
        giveLockAway(msg);
    };
}

/**
 * Gem, og giv klassen til den fane, der bad om den (se listen).
 *
 * Er lageret fuldt, så noget kun står i hukommelsen her, beholder fanen
 * klassen og siger det til den anden fane. Før blev låsen givet væk alligevel,
 * og ændringen var tabt (636. gennemsyn).
 */
async function giveLockAway(msg) {
    if (msg.filename !== heldFile) return;
    // En gammel besked kommer fra en fane, der allerede har taget låsen
    // med magt. Det sker, når denne fane har hængt (en tung udregning, en
    // fane i dvale): beskeden står i kø og kommer FØR besked om, at låsen
    // er taget. Gemte fanen så, skrev den sin gamle udgave oven i det, den
    // anden fane har rettet imens (475. gennemsyn). Så gemmes intet her;
    // fanen får at vide, at låsen er væk, lige efter (onHeldLockError).
    // Grænsen ligger under ventetiden, så et gem aldrig når at ske, efter
    // den anden fane er begyndt at tage låsen.
    const tooOld = () => typeof msg.sentAt === 'number' && Date.now() - msg.sentAt > STALE_RELEASE_MS;
    if (tooOld()) return;
    // Gem det, der venter, og giv slip. Fanen bliver skrivebeskyttet og
    // stiller sig i kø, så den får klassen igen, når den anden slipper.
    const flush = () => {
        try { writeNow(() => flushBeforeRelease?.()); } catch (err) { console.error('[classLock] Gem før slip fejlede:', err); }
    };
    flush();
    if (hasUnsaved) {
        let unsaved = false;
        try { unsaved = await hasUnsaved(); } catch (err) { console.error('[classLock] Kunne ikke se, om alt er gemt:', err); }
        // Imens kan fanen have sluppet klassen, eller en gendannelse er
        // begyndt at skrive i den (claimClassForWrite).
        if (msg.filename !== heldFile || !releaseHeld) return;
        if (keptForWrite?.filename === msg.filename) { keptForWrite.asked = msg; return; }
        if (unsaved) { channel?.postMessage({ type: 'unsaved', filename: msg.filename }); return; }
        if (tooOld()) return;
        // En ændring fra de få ms, der gik, skal med.
        flush();
    }
    const filename = heldFile;
    const r = releaseHeld;
    releaseHeld = null;
    heldFile = null;
    setReadOnly(filename);
    onLost?.(filename);
    r?.();
    waitForLock(filename);
}
