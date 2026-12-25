// storage.js: lagring i localStorage.
// Skriver via safeStorageSet i classStore.js (tåler fuld lagerplads).
// Rydder i historikken, så den ikke vokser uden grænse.

import { state } from './state.js';
// safeStorageSet bor i classStore.js; her hedder den bare safeSave.
import { safeStorageSet as safeSave } from './classStore.js';
import { debounce } from './utils.js';
import { newUuid } from './students.js';
import { writeBlocked, deferWrite, pendingValue, isClassReadOnly } from './classLock.js';
import { storageRead, storageWrite } from './safeStorage.js';

// Læs en nøgle, som den står, når fanens kø af udsatte skrivninger er skrevet
// (deferWrite i classLock.js). Til de læsninger, der følger lige efter et
// gem: Historik efter et omdøb, emnekortet før næste emne skrives.
function readStorage(key) {
    const pending = pendingValue(key);
    return pending !== undefined ? pending : localStorage.getItem(key);
}
import { mergeClassTopics } from './topics.js';
import { isRecord, isStoredGroups, tidyTopicMap, giveUsableGroupNames } from './classShape.js';
import {
    CLASSES_KEY, GROUPS_PREFIX, TOPICS_PREFIX, HISTORY_PREFIX, SESSION_PREFIX,
    LAST_CLASS_KEY, LAST_CLASS_INDEX_KEY, UNREADABLE_CLASSES_KEY,
} from './storageKeys.js';
// runHistory.js importerer også storage.js. Ringen er ufarlig: ingen af de to
// bruger den anden, før en funktion kaldes (kun adoptForeignGroups gør).
import { pushRun } from './runHistory.js';
import * as replay from './replay.js';
import { forgetRunResults } from './setupNotices.js';
import { notificationState, notificationActions } from './notificationState.js';

/** Højst så mange gemte sessioner beholdes pr. klasse */
const MAX_HISTORY_SESSIONS = 50;

/** Ældste alder (i dage) før en session luges ud automatisk */
const MAX_HISTORY_AGE_DAYS = 90;

// --- TOPICS ---

// Cachen bruges kun til læsning. Skrivninger henter altid det senest gemte
// kort, fordi en anden fanes storage-hændelse kan vente i hændelseskøen.
let _topicMapCache = null;
let _topicMapCacheKey = null;

function _topicStorageKey() {
    if (!state.currentClass || !state.currentClass.filename) return null;
    return `${TOPICS_PREFIX}${state.currentClass.filename}`;
}

function _invalidateTopicCache() {
    _topicMapCache = null;
    _topicMapCacheKey = null;
}

// Har læreren appen åben i to faner, skriver de i det SAMME localStorage.
// Emnekortet gemmes under ét: `saveTopic()` læser hele kortet, sætter én
// nøgle og skriver det HELE tilbage. Lytteren nulstiller cachen, når en anden
// fane skriver, så et forældet kort ikke skriver den anden fanes emne væk.
// Skrivninger læser desuden direkte fra lageret, fordi hændelsen kan vente
// i køen, når læreren gemmer.
if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('storage', (e) => {
        // e.key er null når en anden fane har kaldt localStorage.clear().
        if (!e.key || e.key.startsWith(TOPICS_PREFIX)) _invalidateTopicCache();
        _noticeForeignGroups(e);
        _adoptForeignTopics(e);
    });
}

/**
 * Har den ANDEN fane rettet et emne i den klasse, vi står i?
 *
 * Emnekortet læses frisk overalt, hvor emnerne skrives ud (Vis for klassen,
 * eksporten), men gruppekortene og en ny dannelse bruger gruppernes egen
 * kopi (`g.topic`). Uden det her viste fanen det gamle emne, og en ny
 * dannelse sendte det gamle emne med for en låst gruppe og skrev den anden
 * fanes valg væk i lageret (296. gennemsyn, 9/12 2026).
 *
 * Grupperne får derfor emnerne fra kortet, ligesom ved en genindlæsning.
 * Intet af lærerens arbejde her går tabt: et emne gemmes, mens hun skriver,
 * og feltet, hun står i, røres ikke (topicEditing i useGroupTopic.js).
 *
 * KUN når fanen viser de samme grupper som lageret. Gruppenavnene ("Group 1")
 * genbruges ved hver dannelse, og den anden fane skriver emnekortet FØR
 * grupperne. Har den dannet nye grupper, hører emnerne til dem, og så venter
 * de på "Hent de nye grupper" (adoptForeignGroups henter også emnerne).
 *
 * Skriver aldrig selv: et gem her ville sende en hændelse tilbage til den
 * anden fane og så fremdeles.
 */
let _adoptTopicsTimer = null;

function _adoptForeignTopics(e) {
    const filename = state.currentClass?.filename;
    if (!filename) return;
    // e.key er null efter localStorage.clear() og efter Tilbage fra
    // hurtig-cachen (checkStorageAfterRestore): alt kan være ændret.
    if (e.key !== null && e.key !== `${TOPICS_PREFIX}${filename}`) return;
    // Vent lidt, før der ses efter. Den anden fane skriver emnekortet og
    // grupperne lige efter hinanden, men hændelserne kommer hver for sig, og
    // Chromium viser denne fane den nye gruppenøgle først, når dens hændelse
    // er kommet. Uden pausen lignede nye grupper de gamle, og de gamle kort
    // fik de nye gruppers emner (målt i to_faner_emner.spec.ts).
    clearTimeout(_adoptTopicsTimer);
    _adoptTopicsTimer = setTimeout(() => {
        _adoptTopicsTimer = null;
        _adoptTopicsNow(filename);
    }, 150);
}

function _adoptTopicsNow(filename) {
    if (state.currentClass?.filename !== filename) return;
    let raw = null;
    try { raw = localStorage.getItem(`${GROUPS_PREFIX}${filename}`); } catch { return; }
    if (raw === null || !_sameGroupsAsShown(raw)) return;
    if (state.storedStandardGroups) hydrateGroupTopics(state.storedStandardGroups, 'S_');
    if (state.storedMatrixGroups) hydrateGroupTopics(state.storedMatrixGroups, 'M_');
    schedulePopulateDatalist();
}

// Pr. klasse: den fordeling (hvem står hvor), vi sidst har sagt til om, at
// en anden fane har gemt. Filnavn → _memberLists(...) af den anden fanes grupper
// (elever og låse).
const _foreignGroupsWarned = new Map();

// Pr. klasse: de røde beskeder om en anden fane, der er vist her. De fjernes,
// når klassen er læst forfra (forgetForeignNotices).
const _foreignNotices = new Map();

/** Vis en besked om en anden fanes ændring i klassen, og husk den. */
export function notifyForeign(filename, msg, action) {
    if (!_foreignNotices.has(filename)) _foreignNotices.set(filename, new Set());
    _foreignNotices.get(filename).add(msg);
    if (typeof window !== 'undefined' && window.notifyError) window.notifyError(msg, action);
    else console.warn(msg);
}

/**
 * Klassen er lige læst forfra fra lageret, så skærmen viser det nyeste.
 * Beskeder om, at den viser noget gammelt, passer ikke længere. Før stod
 * "Genindlæs siden, før du retter noget" stadig efter "Arbejd her i stedet",
 * ved siden af "Du kan rette i klassen her nu" (587. gennemsyn).
 * Kaldes fra selectClass i useClasses.js, når grupperne også er hentet.
 */
export function forgetForeignNotices(filename) {
    _foreignGroupsWarned.delete(filename);
    _foreignRosterWarned.delete(filename);
    const messages = _foreignNotices.get(filename);
    if (!messages) return;
    _foreignNotices.delete(filename);
    for (const n of [...notificationState.notifications]) {
        if (n.type === 'error' && messages.has(n.message)) notificationActions.remove(n.id);
    }
}

/**
 * Har en anden fane ændret klassen, siden den blev læst her? Så skal et valg
 * af klassen i menuen læse den forfra (pickClass i useClasses.js).
 */
export function hasForeignChanges(filename) {
    return _foreignGroupsWarned.has(filename) || _foreignRosterWarned.has(filename)
        || _foreignNotices.has(filename);
}

/**
 * Har den ANDEN fane dannet grupper i den klasse, vi står i?
 *
 * `grupdk_groups_<fil>` skrives under ét, uden et tidsstempel. Har læreren
 * samme klasse åben i to faner, danner grupper i fane A og flytter bagefter en
 * elev i fane B, skriver B's gem kørslen fra A væk.
 *
 * Storage-hændelsen fyres KUN i de andre faner, aldrig i den, der skrev. Den
 * kan altså ikke give falsk alarm på fanens egne skrivninger, og der skal
 * intet læses, hver gang grupperne gemmes.
 *
 * Skærmen rettes ikke af sig selv, for det ville rive lærerens arbejde væk
 * midt i en time. Hun får beskeden og en knap, "Hent de nye grupper".
 *
 * Beskeden kommer igen, når den anden fane gemmer en ANDEN fordeling end den,
 * der sidst blev sagt til om (hvem står hvor, og hvilke grupper er låst).
 * Gemninger ved hvert emne giver ikke en ny besked. Står beskeden stadig på skærmen, springer notificationState
 * dubletten over.
 */
function _noticeForeignGroups(e) {
    if (!e.key || !e.key.startsWith(GROUPS_PREFIX)) return;
    // newValue er null, når nøglen blev SLETTET. Det er en klasse-sletning,
    // og den har sin egen besked (AppTopbar lukker klassen).
    if (e.newValue === null) return;
    if (!state.currentClass || !state.currentClass.filename) return;
    if (e.key !== `${GROUPS_PREFIX}${state.currentClass.filename}`) return;
    // Samme fordeling som den, vi sidst sagde til om: intet nyt at sige.
    let incoming;
    try { incoming = _incomingMemberLists(e.newValue); } catch { incoming = null; }
    if (incoming !== null && _foreignGroupsWarned.get(state.currentClass.filename) === incoming) return;
    // Viser fanen allerede de samme grupper, er der intet at sige. Den anden
    // fane gemmer flere gange pr. kørsel, og efter "Hent de nye grupper" skal
    // beskeden ikke komme straks igen. Det koster ét JSON.parse, kun i de
    // ANDRE faner og kun for denne klasse.
    // Glem samtidig, hvad der sidst blev sagt til om: ændrer den anden fane
    // grupperne tilbage til netop den fordeling, er det nyt igen.
    if (_sameGroupsAsShown(e.newValue)) { _foreignGroupsWarned.delete(state.currentClass.filename); return; }
    _foreignGroupsWarned.set(state.currentClass.filename, incoming);

    const filename = state.currentClass.filename;
    const displayName = state.currentClass.name || filename;
    const msg = `Grupperne i "${displayName}" er lige blevet ændret i en anden fane.\n\n`
        // En fane, der kun kan se klassen (fanelåsen), kan ikke skrive noget
        // væk, så dér advares der ikke om det (587. gennemsyn).
        + (isClassReadOnly(filename)
            ? 'Det du ser her, er ikke det nyeste.'
            : 'Det du ser her, er ikke det nyeste, og flytter du en elev nu, '
                + 'skriver du den anden fanes grupper væk.');
    notifyForeign(filename, msg, { label: 'Hent de nye grupper', run: () => adoptForeignGroups(filename) });
}

// --- TILBAGE-KNAPPEN (browserens hurtig-cache, "bfcache") ---
//
// Går læreren til en anden side i SAMME fane og trykker Tilbage, kan
// browseren vise siden fra hukommelsen (`pageshow` med `persisted === true`,
// set i Firefox; motorens tråde forhindrer det ikke). Mens siden ligger dér,
// får den INGEN storage-hændelser, heller ikke bagefter. Så ville en anden
// fanes nye grupper blive skrevet væk ved næste træk her.
//
// Derfor huskes, hvad der stod i lageret, da siden blev gemt væk, og der ses
// efter, når den kommer frem igen. Er det ændret, kan det KUN være en anden
// fane: en side i hurtig-cachen kører ingen kode.
//
// Ikke ved hver `visibilitychange`: dér ville et mislykket gem i fanen selv
// (fuldt lager) give en falsk "ændret i en anden fane". Her sammenlignes
// lageret med sig selv før og efter.

/** Det, der stod under klassens gruppenøgle, da siden blev gemt væk. */
let _groupsAtHide = null;

/**
 * Siden gemmes væk (eller lukkes). Kaldes fra main.js EFTER
 * flushPendingWrites(), så fanens egen sidste skrivning er med i billedet.
 */
export function rememberStorageAtHide() {
    _groupsAtHide = null;
    if (!state.currentClass || !state.currentClass.filename) return;
    const key = `${GROUPS_PREFIX}${state.currentClass.filename}`;
    try { _groupsAtHide = { key, raw: localStorage.getItem(key) }; } catch { /* låst lager */ }
}

/**
 * Siden er kommet frem igen. Gør kun noget, når den kom fra hurtig-cachen
 * (`persisted`). En almindelig indlæsning læser alt forfra alligevel.
 *
 * De hændelser, siden gik glip af, sendes gennem de SAMME lyttere som en
 * rigtig hændelse, så der ikke er en ekstra vej at holde ens:
 *  - én med `key: null` ("alt kan være ændret"): klasselisten og emnerne
 *    læses forfra, og AppTopbar ser efter, om klassen er slettet imens.
 *  - én for gruppenøglen, hvis den er ændret: _noticeForeignGroups() afgør
 *    som altid, om der er noget at sige (fx ikke, hvis skærmen allerede viser
 *    de samme grupper).
 */
export function checkStorageAfterRestore(e) {
    if (!e || !e.persisted) return;
    const seen = _groupsAtHide;
    _groupsAtHide = null;
    const send = (init) => {
        try { window.dispatchEvent(new StorageEvent('storage', init)); }
        catch { /* gamle browsere uden StorageEvent-konstruktør */ }
    };
    send({ key: null, newValue: null });
    if (!seen || !state.currentClass || `${GROUPS_PREFIX}${state.currentClass.filename}` !== seen.key) return;
    let raw;
    try { raw = localStorage.getItem(seen.key); } catch { return; }
    if (raw !== null && raw !== seen.raw) send({ key: seen.key, newValue: raw, oldValue: seen.raw });
}

/**
 * Venter en anden fanes grupper på at blive hentet i den åbne klasse?
 *
 * Sand, når beskeden "ændret i en anden fane" er givet (og hverken denne
 * fane har gemt eller hentet siden), OG lageret stadig viser noget andet end
 * skærmen. Bruges, før fanen gemmer noget, læreren ikke selv har bedt om:
 * et skift til Matrix-runde danner en forældet matrix på ny (setViewMode i
 * groupActions.js), og i en gammel fane ville det skrive den anden fanes
 * grupper væk (262. gennemsyn).
 *
 * Kun en ANDEN fanes skrivning tæller. Har fanens eget gem fejlet (fuldt
 * lager), viser lageret også noget andet end skærmen, men så har
 * saveGroupsToStorage() glemt beskeden, og svaret er false.
 */
export function foreignGroupsWaiting() {
    const filename = state.currentClass?.filename;
    if (!filename || !_foreignGroupsWarned.has(filename)) return false;
    let raw = null;
    try { raw = localStorage.getItem(`${GROUPS_PREFIX}${filename}`); } catch { return false; }
    return raw !== null && !_sameGroupsAsShown(raw);
}

// Hvem står i hvilken gruppe, og hvilke grupper er låst. Det, der afgør, om
// grupperne er de samme. Låsen er med (269. gennemsyn, 8/12 2026): låste
// læreren en gruppe i den anden fane uden at flytte nogen, sagde denne fane
// intet, og næste lås eller emne her skrev låsen væk uden en lyd. Kun et
// rigtigt `true` låser (som loadGroupsFromStorage), så false og en manglende
// lås er det samme. Emner er ikke med: de ligger i emnekortet, og en anden
// fanes emner hentes ind uden en besked (_adoptForeignTopics).
function _memberLists(groups) {
    return JSON.stringify((groups || []).map(g => [(g && g.members) || [], !!g && g.locked === true]));
}

// Stamgrupper og matrix under ét, så de kan sammenlignes som én tekst.
// Kaster ved ulæselig JSON. Kalderen afgør, hvad det betyder.
function _incomingMemberLists(newValue) {
    const saved = JSON.parse(newValue);
    return _memberLists(saved?.standard) + '|' + _memberLists(saved?.matrix);
}

function _sameGroupsAsShown(newValue) {
    try {
        const saved = JSON.parse(newValue);
        return _memberLists(saved?.standard) === _memberLists(state.storedStandardGroups)
            && _memberLists(saved?.matrix) === _memberLists(state.storedMatrixGroups);
    } catch {
        return false;
    }
}

/**
 * "Hent de nye grupper": læs grupperne, den anden fane har gemt, ind her.
 *
 * Lageret ER allerede det nyeste (den anden fane skrev det), så grupperne
 * hentes som når klassen åbnes (selectClass i useClasses.js). Er læreren
 * skiftet til en anden klasse, før hun trykkede, hentes intet.
 *
 * Alt, hvad der beskriver grupperne på skærmen og kun lever i hukommelsen,
 * skal bagefter se ud som efter en genindlæsning (samme prøve som i
 * classMemory.js). Skiftet går gennem pushRun() som en ny kørsel:
 *   - pushRun() lægger DENNE fanes grupper i kørselsmenuen, så et klik for
 *     meget kan fortrydes, og slipper en markeret elev.
 *   - Aftrykket af de stamgrupper, matrixen blev dannet ud fra, glemmes. Den
 *     anden fanes matrix hører til DENS stamgrupper. Ukendt = null = intet hint.
 *   - Optagelsen og en igangværende afspilning hører til denne fanes kørsel.
 *   - Aftrykket af sidste kørsel glemmes, så kørselsmenuen ikke kalder de
 *     hentede grupper "rørt i hånden".
 * Kendt rest: emnekortet læses fra lageret, så kørslen, pushRun() lægger til
 * side, får den anden fanes emner med, hvis den har skrevet nogen.
 *
 * Bagefter kommer beskeden igen, hvis den anden fane ændrer dem endnu en gang
 * (det gør den også uden "Hent"; se _noticeForeignGroups).
 * @returns {boolean} true, hvis grupperne blev hentet
 */
export function adoptForeignGroups(filename) {
    const notify = (kind, msg) => {
        if (typeof window !== 'undefined' && window[kind]) window[kind](msg);
    };
    // Beskeden bliver stående, når læreren åbner en anden klasse (fejl ryddes
    // kun med krydset). Intet er tabt: åbnes klassen igen, læses de sidst
    // gemte grupper fra lageret (selectClass i useClasses.js). Det får
    // læreren at vide.
    if (!state.currentClass || state.currentClass.filename !== filename) {
        notify('notifyInfo', 'Beskeden handlede om en klasse, der ikke er åben længere. '
            + 'Åbn klassen igen: den viser de grupper, der sidst blev gemt.');
        return false;
    }
    _foreignGroupsWarned.delete(filename);
    // Har læreren flyttet en elev HER efter beskeden, står denne fanes grupper
    // i lageret igen. Så er der intet nyt at hente.
    let raw = null;
    try { raw = localStorage.getItem(`${GROUPS_PREFIX}${filename}`); } catch { /* låst lager */ }
    if (!raw || _sameGroupsAsShown(raw)) {
        // En fane, der kun kan se klassen, har ikke selv gemt noget. Dér er
        // grupperne ens, fordi den anden fane er gået tilbage til dem.
        notify('notifyInfo', isClassReadOnly(filename)
            ? 'Der er ingen nyere grupper at hente: du ser allerede de nyeste.'
            : 'Der er ingen nyere grupper at hente: grupperne her er gemt '
                + 'efter den anden fanes. Den anden fanes grupper står stadig i den anden fane.');
        return false;
    }
    const saved = loadGroupsFromStorage();
    if (!saved) return false;
    // Peger de nye grupper på elever, fanen ikke kender, er klassen selv også
    // ændret dér (en elev tilføjet, eller en backup gendannet oven i). Så ville
    // gruppekortene vise elevens tekniske id i stedet for navnet, og næste gem
    // her ville gemme grupper med elever, klassen ikke har (267. gennemsyn).
    // Kun en genindlæsning henter både eleverne og grupperne.
    if (groupsHaveUnknownMembers(saved, state.currentClass.data)) {
        warnRosterChangedElsewhere(filename, state.currentClass.name);
        return false;
    }

    replay.stop();
    state.previewRunIndex = null;
    pushRun();
    // Noterne om sidste kørsels RESULTAT handler ikke om grupperne herefter
    // (forgetRunResults i setupNotices.js).
    forgetRunResults(['standard', 'matrix']);

    // Den anden fane kan også have skrevet emner; cachen må ikke vise de gamle.
    _invalidateTopicCache();
    if (saved.standard) hydrateGroupTopics(saved.standard, 'S_');
    if (saved.matrix) hydrateGroupTopics(saved.matrix, 'M_');
    state.storedStandardGroups = saved.standard || null;
    state.storedMatrixGroups = saved.matrix || null;
    state.matrixGroupsStale = !!(saved.matrixStale
        && Array.isArray(saved.matrix) && saved.matrix.length > 0);
    state.matrixSourceFingerprint = null;
    state._lastGeneratedFingerprint = null;
    state._lastRunInputs = null;
    state.lastRecording = { standard: null, matrix: null };
    state.lastRecordingFingerprint = { standard: null, matrix: null };
    populateDatalistFromStorage();
    notify('notifySuccess', 'De nye grupper er hentet.');
    return true;
}

/**
 * Står der en elev i grupperne, som ikke findes i `rows`?
 * `saved` er grupperne fra lageret ({ standard, matrix }).
 */
export function groupsHaveUnknownMembers(saved, rows) {
    if (!saved || !Array.isArray(rows)) return false;
    const known = new Set(rows.map(r => r && r._rowId));
    for (const key of ['standard', 'matrix']) {
        const groups = Array.isArray(saved[key]) ? saved[key] : [];
        for (const g of groups) {
            const members = Array.isArray(g && g.members) ? g.members : [];
            // En udmeldt elev bliver stående på kortet som et objekt med
            // isGhost (forslag W1). Hun er ikke ukendt. Før afviste "Hent de
            // nye grupper" altid en klasse med en udmeldt elev.
            if (members.some(m => !(m && m.isGhost) && !known.has(m && typeof m === 'object' ? m.id : m))) return true;
        }
    }
    return false;
}

/**
 * Elevsættet som én tekst: de sorterede `_rowId`'er. null, hvis en række
 * mangler sit id (en klasse fra en ældre udgave, der ikke er gemt med id'er
 * endnu). Så kan sættet ikke sammenlignes.
 */
export function rosterSignature(rows) {
    if (!Array.isArray(rows)) return null;
    const ids = [];
    for (const r of rows) {
        if (!r || typeof r._rowId !== 'string') return null;
        ids.push(r._rowId);
    }
    return ids.sort().join('\n');
}

// Pr. klasse: det elevsæt i lageret, vi sidst har sagt til om.
const _foreignRosterWarned = new Map();

/**
 * Har en anden fane ændret, HVILKE elever klassen på skærmen har?
 *
 * Kaldes af storage-lytteren i useClasses.js, når klasselisten er ændret i en
 * anden fane. En rettet celle dér giver ingen besked her (gemmet advarer selv,
 * se _checkForeignEdit i classStore.js). Men er der kommet elever til eller
 * ud, eller er en backup gendannet oven i klassen, viser fanen her en gammel
 * elevliste. Retter læreren så en celle her, skriver gemmet den gamle liste
 * tilbage, og gendannelsen er væk, uden at noget sagde det før bagefter
 * (267. gennemsyn). Derfor siges det nu, med en knap til at genindlæse.
 */
export function noticeForeignRoster(storedRows, restoredStamp = null) {
    const open = state.currentClass;
    if (!open || !open.filename) return;
    // En gendannelse oven i klassen (restoredElsewhere i classStore.js) siges
    // altid, også når backuppen har de samme elever.
    if (restoredStamp) {
        const key = `gendannet ${restoredStamp}`;
        if (_foreignRosterWarned.get(open.filename) === key) return;
        _foreignRosterWarned.set(open.filename, key);
        warnRosterChangedElsewhere(open.filename, open.name, { restored: true });
        return;
    }
    const stored = rosterSignature(storedRows);
    const mine = rosterSignature(open.data);
    if (stored === null || mine === null) return;
    if (stored === mine) { _foreignRosterWarned.delete(open.filename); return; }
    if (_foreignRosterWarned.get(open.filename) === stored) return;
    _foreignRosterWarned.set(open.filename, stored);
    warnRosterChangedElsewhere(open.filename, open.name);
}

/** Beskeden om, at klassens elever er ændret i en anden fane. */
function warnRosterChangedElsewhere(filename, name, { restored = false } = {}) {
    const what = restored
        ? `"${name || filename}" er gendannet fra en backup i en anden fane.`
        : `Eleverne i "${name || filename}" er ændret i en anden fane, fx en ny elev eller en gendannet backup.`;
    const msg = what + '\n\n'
        + (isClassReadOnly(filename)
            ? 'Det du ser her, er en gammel udgave. Genindlæs siden for at se den nye.'
            : 'Det du ser her, er en gammel udgave. Genindlæs siden, før du retter noget, '
                + 'ellers skriver du den anden fanes udgave væk.');
    const action = { label: 'Genindlæs siden', run: () => { if (typeof location !== 'undefined') location.reload(); } };
    notifyForeign(filename, msg, action);
}

let topicReadWarningKey = null;

function getTopicMap(forWrite = false) {
    const key = _topicStorageKey();
    if (!key) return forWrite ? null : {};
    if (!forWrite && _topicMapCache !== null && _topicMapCacheKey === key) return _topicMapCache;
    try {
        const raw = readStorage(key);
        // Et emne, der er et tal, bliver til tekst (tidyTopicMap i
        // classShape.js). Næste skrivning gemmer det som tekst.
        const map = tidyTopicMap(raw === null ? {} : JSON.parse(raw));
        if (!map) {
            throw new Error('Invalid topic map');
        }
        _topicMapCache = map;
        _topicMapCacheKey = key;
        topicReadWarningKey = null;
        // Skrivninger arbejder på en kopi, så en afvist skrivning hverken
        // ændrer læsecachen eller sniger sig med i næste vellykkede gem.
        return forWrite ? { ...map } : map;
    } catch (e) {
        _invalidateTopicCache();
        if (topicReadWarningKey !== key) {
            topicReadWarningKey = key;
            console.error('[Storage] Emnerne kunne ikke læses:', e);
            const message = 'De gemte gruppeemner kunne ikke læses. Dine emneændringer '
                + 'kan derfor ikke gemmes. De gamle data er bevaret. Prøv at genindlæse '
                + 'siden, eller gendan klassen fra en backup under "Import & backup".';
            if (typeof window !== 'undefined' && window.notifyError) window.notifyError(message);
        }
        // En manglende nøgle er et tomt kort; en ulæselig nøgle er IKKE.
        // Læsere kan fortsætte, men ændringer skal afvises uden overskrivning.
        return forWrite ? null : {};
    }
}

/**
 * Læs hele emne-kortet for klassen ({ 'S_Group 1': 'Liberalisme', ... }).
 * Bruges af kørselshistorikken, som gemmer og gendanner kortet under ét,
 * fordi emnerne hører til den kørsel, de blev dannet sammen med.
 */
export function readTopicMap() {
    return { ...getTopicMap() };
}

/**
 * Overskriv hele emne-kortet på én gang.
 *
 * Cachen SKAL nulstilles. `getTopicMap()` husker kortet mellem kald, og ellers
 * ville næste getTopic() servere de gamle emner.
 *
 * `quiet: true`: kalderen siger selv, hvad der er tabt (se saveGroupsToStorage).
 *
 * @returns {boolean} false hvis skrivningen blev afvist (fuld lagerplads)
 */
export function replaceTopicMap(map, { quiet = false } = {}) {
    const key = _topicStorageKey();
    if (!key) return false;
    const ok = safeSave(key, JSON.stringify(map || {}), { quiet });
    _invalidateTopicCache();
    return ok !== false;
}

export function getTopic(id, typePrefix) {
    const map = getTopicMap();
    return map[`${typePrefix}${id}`] || null;
}

/**
 * Beskeden, når lageret afviser et emne, læreren har skrevet på et
 * gruppekort. Emnet står så hverken i lageret eller på gruppen, og feltet
 * viser det gemte igen (useGroupTopic.js). Der er altså intet, der venter
 * på at blive gemt: læreren skal skrive emnet igen.
 *
 * Før kom den almene "lagerplads er fuld" (STORAGE_FULL_GENERAL). Den fjernes
 * kun, når noget faktisk bliver gemt bagefter (retryFailedSave), og et
 * afvist emne venter ikke. Så blev den stående efter oprydningen, også når
 * emnet var skrevet igen og gemt, og kunne få læreren til at slette mere
 * (328. og 330. gennemsyn). Denne besked fjernes, når et afvist emne er
 * skrevet igen og gemt.
 */
export const TOPIC_NOT_SAVED = 'Browserens lagerplads er fuld, så emnet kunne ikke gemmes. '
    + 'Slet gamle sessioner i Historik-fanen eller klasser, du ikke bruger længere '
    + '(gem en backup først), og skriv emnet igen.';

// De emner (nøglen i lageret + gruppen), som lageret har afvist fra et kort.
// Beskeden fjernes først, når ét af dem er skrevet igen og gemt. Et tømt
// emne eller en anden gruppes emne kan gå igennem, selv om lageret stadig er
// fuldt (et mindre kort fylder mindre), og må ikke fjerne den.
const _rejectedCardTopics = new Set();

/**
 * Gem ét gruppeemne, eller slet det hvis værdien er tom.
 * Returnerer false ved læse- eller skrivefejl. Kalderen må først opdatere
 * gruppens kopi af emnet efter et vellykket gem.
 *
 * `fromCard: true`: læreren har selv skrevet eller valgt emnet på et
 * gruppekort. Et afvist gem giver så TOPIC_NOT_SAVED i stedet for den almene
 * besked, og beskeden fjernes, når et afvist emne er skrevet igen og gemt.
 */
export function saveTopic(id, topic, typePrefix, { fromCard = false } = {}) {
    const key = _topicStorageKey();
    if (!key) return false;

    const mapKey = `${typePrefix}${id}`;
    const map = getTopicMap(true);
    if (map === null) return false;

    if (topic) {
        map[mapKey] = topic;
    } else {
        delete map[mapKey];
    }

    const ok = safeSave(key, JSON.stringify(map), { quiet: fromCard });
    _invalidateTopicCache();
    if (fromCard) {
        const rejectedKey = `${key}|${mapKey}`;
        if (ok === false) {
            _rejectedCardTopics.add(rejectedKey);
            if (typeof window !== 'undefined' && window.notifyError) window.notifyError(TOPIC_NOT_SAVED);
            else console.error(TOPIC_NOT_SAVED);
        } else if (topic && _rejectedCardTopics.has(rejectedKey)) {
            // Et afvist emne er skrevet igen og gemt: der er plads, og
            // læreren har gjort, hvad beskeden bad om. De andre kort viser
            // selv, om deres emne står der.
            _rejectedCardTopics.clear();
            for (const n of [...notificationState.notifications]) {
                if (n.type === 'error' && n.message === TOPIC_NOT_SAVED) notificationActions.remove(n.id);
            }
        }
    }

    // Saml opdateringen af emneforslag, mens læreren taster.
    schedulePopulateDatalist();

    return ok !== false; // safeStorageSet svarer true|false; undefined tæller som lykket
}

function _populateDatalistNow() {
    const map = getTopicMap();
    let datalist = document.getElementById('topics-datalist');
    if (!datalist) {
        datalist = document.createElement('datalist');
        datalist.id = 'topics-datalist';
        document.body.appendChild(datalist);
    }

    const topics = new Set();
    Object.keys(map).forEach(key => {
        if (key.startsWith('S_') && map[key]) {
            topics.add(map[key]);
        }
    });

    datalist.innerHTML = '';
    topics.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t;
        datalist.appendChild(opt);
    });
}

// 250 ms: hurtigt nok til, at forslagene er opdateret, før læreren kigger på
// feltet, og langsomt nok til at samle hurtige rettelser i ét kald.
const schedulePopulateDatalist = debounce(_populateDatalistNow, 250);

export function populateDatalistFromStorage() {
    // Den offentlige indgang er synkron til de kald, der kører én gang ved
    // opstart (fx ClassView). Skrivevejene herinde bruger den samlede version.
    _populateDatalistNow();
}

/**
 * Samme opdatering, men samlet sammen.
 *
 * `<datalist>`'en er ÉT element i body, delt af alle gruppekort. Samles
 * kaldene, bygges den én gang i stedet for én gang pr. kort. De 250 ms er
 * usynlige: feltet skal klikkes på, før listen kan bruges.
 */
export function refreshTopicDatalistSoon() {
    schedulePopulateDatalist();
}

// --- GROUPS ---

/**
 * Gem den åbne klasses grupper.
 *
 * `quiet: true`: kalderen giver selv beskeden, hvis lageret er fuldt, og
 * siger, hvad der er tabt. Så kommer den almene besked ikke også (238).
 *
 * @param {{ quiet?: boolean }} [options]
 * @returns {boolean} true, hvis grupperne blev gemt
 */
export function saveGroupsToStorage({ quiet = false } = {}) {
    if (!state.currentClass || !state.currentClass.filename) return false;
    const data = {
        standard: state.storedStandardGroups,
        matrix: state.storedMatrixGroups,
        // "Matrixen skal dannes forfra" skal overleve en genindlæsning, så den
        // gamle matrix ikke vises som gyldig. Læses igen i selectClass()
        // (useClasses.js).
        matrixStale: !!state.matrixGroupsStale,
    };
    const filename = state.currentClass.filename;
    // Nu står DENNE fanes grupper i lageret. Gemmer den anden fane bagefter
    // den fordeling, der sidst blev sagt til om, skal beskeden kunne komme igen.
    _foreignGroupsWarned.delete(filename);
    const ok = safeSave(`${GROUPS_PREFIX}${filename}`, JSON.stringify(data), { quiet }) !== false;
    if (ok) _unsavedGroups = null;
    else if (_unsavedGroups?.filename !== filename) _unsavedGroups = { filename, messages: new Set() };
    return ok;
}

// --- GRUPPER, DER IKKE KUNNE GEMMES (fuldt lager) ---
//
// Afviser lageret grupperne, står de kun på skærmen. Gør læreren plads
// (sletter en klasse eller sessioner i Historik), gemmes de igen af
// retryFailedSave() i classActions.js. Før gemte den kun klassen: grupperne
// fra Dan grupper eller et træk var væk ved næste genindlæsning, og den
// grønne kvittering sagde alligevel "gemt nu" (326. gennemsyn).
//
// `messages`: de røde beskeder, der siger, at netop disse grupper ikke er
// gemt ("… dan grupperne igen"). De fjernes, når grupperne ER gemt, ellers
// beder de læreren gøre noget om, der allerede er i orden.

/** { filename, messages: Set } eller null. */
let _unsavedGroups = null;

/**
 * Sig, at grupperne ikke kunne gemmes. Som window.notifyError, men beskeden
 * huskes, så den kan fjernes, når grupperne bliver gemt (retryUnsavedGroups).
 * Kald den lige efter et saveGroupsToStorage(), der svarede false.
 */
export function notifyGroupsNotSaved(message) {
    if (_unsavedGroups) _unsavedGroups.messages.add(message);
    if (typeof window !== 'undefined' && window.notifyError) window.notifyError(message);
    else console.error(message);
}

/**
 * Prøv at gemme grupper, som lageret afviste. Svarer
 *  - `{ state: 'none' }`: intet venter (eller fanen har skiftet klasse siden),
 *  - `{ state: 'saved', messages }`: gemt nu; `messages` er de røde beskeder,
 *    der kan fjernes,
 *  - `{ state: 'failed' }`: stadig ikke gemt.
 *
 * Venter en anden fanes grupper på at blive hentet (foreignGroupsWaiting),
 * skrives intet: lageret har den andens nyere grupper, og dem ville et gem
 * herfra skrive væk. Det tæller som 'failed', så beskederne bliver stående.
 */
/**
 * Venter den åbne klasses grupper på et nyt forsøg (afvist af et fuldt
 * lager)? Kun et opslag, skriver intet (hasRejectedSave i classActions.js).
 */
export function hasUnsavedGroups() {
    return !!_unsavedGroups && _unsavedGroups.filename === state.currentClass?.filename;
}

export function retryUnsavedGroups() {
    const pending = _unsavedGroups;
    if (!pending || pending.filename !== state.currentClass?.filename) return { state: 'none' };
    if (foreignGroupsWaiting()) return { state: 'failed' };
    // Stille: står lageret stadig fuldt, er der allerede sagt til.
    if (!saveGroupsToStorage({ quiet: true })) return { state: 'failed' };
    return { state: 'saved', messages: [...pending.messages] };
}

export function loadGroupsFromStorage() {
    // Grupperne på skærmen læses forfra (klasseskift, en anden fanes grupper
    // hentet). Det, der ikke kunne gemmes, er dermed ikke længere fanens, og
    // retryUnsavedGroups() må ikke skrive de læste grupper tilbage som nye.
    _unsavedGroups = null;
    if (!state.currentClass || !state.currentClass.filename) return null;
    try {
        const str = readStorage(`${GROUPS_PREFIX}${state.currentClass.filename}`);
        const saved = str ? JSON.parse(str) : null;
        // En forkert form behandles som en ulæselig nøgle: ingen grupper. Så
        // kan en gruppe, der er `null`, eller en elevliste, der er tekst, ikke
        // vælte åbningen af klassen (classShape.js).
        if (!isStoredGroups(saved)) {
            console.error('Group Storage Error: gemte grupper har ikke den forventede form');
            return null;
        }
        // Navnet er gruppens identitet (kortenes key, træk-og-slip, emnekortet).
        // To grupper med samme navn eller en uden navn (kun muligt fra en
        // håndrettet backup) får et ledigt "Group N" (classShape.js). Gemmes,
        // næste gang grupperne gemmes.
        if (saved) {
            giveUsableGroupNames(saved.standard);
            giveUsableGroupNames(saved.matrix);
            // Kun et rigtigt `true` låser, som når en session hentes frem
            // (restoreSession i history.js). Teksten "false" fra en håndrettet
            // backup låste ellers gruppen, og "Dan grupper" lod den stå
            // (227. gennemsyn). Appen selv gemmer altid true eller false.
            [saved.standard, saved.matrix].forEach(list => {
                if (Array.isArray(list)) list.forEach(g => { if ('locked' in g) g.locked = g.locked === true; });
            });
        }
        return saved;
    } catch (e) { console.error("Group Storage Error", e); return null; }
}

// --- MISC ---
// Den åbne klasse huskes to steder. Fanens eget lager (sessionStorage) er det,
// F5 skal bruge: med 2.a i én fane og 3.b i en anden åbnede F5 før den klasse,
// der sidst blev valgt i nogen af dem, og så stod fanen skrivebeskyttet i den
// anden fanes klasse (600. gennemsyn). Browserens fælles lager bruges af en ny fane.
export function saveLastClassFilename(filename) {
    storageWrite('sessionStorage', LAST_CLASS_KEY, filename);
    safeSave(LAST_CLASS_KEY, filename);
}

/** Filnavnene, der skal prøves: fanens egen klasse først, så browserens. */
export function lastClassFilenames() {
    return [storageRead('sessionStorage', LAST_CLASS_KEY), storageRead('localStorage', LAST_CLASS_KEY)]
        .filter(Boolean);
}

// Reserve: den sidste klasse som løbenummer i stedet for filnavn.
export function saveLastClassIndex(index) {
    safeSave(LAST_CLASS_INDEX_KEY, String(index));
}

export function getLastClassIndex() {
    return parseInt(localStorage.getItem(LAST_CLASS_INDEX_KEY) || '0');
}

// --- HISTORY ---

/**
 * De to lofter over en klasses gemte sessioner, som ren funktion: højst
 * MAX_HISTORY_SESSIONS stykker, og ingen ældre end MAX_HISTORY_AGE_DAYS.
 *
 * Egen funktion, fordi gendannelse fra backup skal håndhæve PRÆCIS de samme
 * to lofter (writeClassExtras()).
 *
 * @returns {{ kept: Array, dropped: Array }} `dropped` er dem, der ryger ud;
 *   kaldstedet afgør, om deres payload skal slettes (saveHistory) eller
 *   aldrig skrives (writeClassExtras).
 */
export function pruneHistoryMeta(historyMetaArray) {
    const entries = (Array.isArray(historyMetaArray) ? historyMetaArray : [])
        .filter(e => e && typeof e === 'object' && !Array.isArray(e));

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - MAX_HISTORY_AGE_DAYS);

    let kept = entries.filter(entry => {
        if (!entry.date) return true;
        const t = new Date(entry.date).getTime();
        // En ulæselig dato er ikke det samme som "for gammel": en Invalid
        // Date ville ellers give `false` og smide sessionen ud.
        if (Number.isNaN(t)) return true;
        return t >= cutoff.getTime();
    });

    // Loft på antallet. Der sorteres KUN, når loftet er ramt, så listen ikke
    // bytter rækkefølge ved hver skrivning.
    if (kept.length > MAX_HISTORY_SESSIONS) {
        // En ulæselig eller manglende dato tæller som NYESTE (samme valg som
        // aldersfilteret: den smides ikke ud). Med NaN i sammenligningen er
        // rækkefølgen udefineret, og en frisk session kunne ryge.
        const when = (e) => {
            const t = new Date(e.date).getTime();
            return Number.isNaN(t) ? Infinity : t;
        };
        kept.sort((a, b) => {
            const wa = when(a), wb = when(b);
            return wa === wb ? 0 : (wb > wa ? 1 : -1);
        });
        kept = kept.slice(0, MAX_HISTORY_SESSIONS);
    }

    const keptSet = new Set(kept);
    return { kept, dropped: entries.filter(e => !keptSet.has(e)) };
}

/**
 * Gem listen over gemte sessioner for den aktuelle klasse.
 * Luger automatisk ud ud over de to lofter (se pruneHistoryMeta).
 *
 * @param {Array} historyMetaArray
 * @param {{ quiet?: boolean }} [options] `quiet: true`, når kalderen selv
 *   siger, hvad der ikke blev gemt (se safeStorageSet). Ellers fik læreren
 *   to røde beskeder om det samme (319. gennemsyn).
 * @returns {boolean} false hvis skrivningen blev afvist (fuld lagerplads).
 *   Kaldstederne SKAL forgrene sig på svaret, så en fejlet skrivning ikke
 *   ser ud som en succes.
 */
export function saveHistory(historyMetaArray, { quiet = false } = {}) {
    if (!state.currentClass || !state.currentClass.filename) return false;

    const { kept, dropped } = pruneHistoryMeta(historyMetaArray);

    // Listen FØRST. Afvises skrivningen (fuldt lager), står den gamle liste
    // og alle dens sessioner urørt.
    if (safeSave(`${HISTORY_PREFIX}${state.currentClass.filename}`, JSON.stringify(kept), { quiet }) === false) {
        return false;
    }

    // Slet payloaden for de sessioner, udrensningen lige har luget ud, både
    // efter alder og antal, så de ikke fylder usynligt i lageret. Men kun,
    // hvis ingen anden klasse også har sessionen (sessionUsedElsewhere).
    dropped.forEach(entry => {
        if (entry.id && !sessionUsedElsewhere(entry.id)) deleteSessionPayload(entry.id);
    });
    return true;
}

/**
 * Nævner en ANDEN klasses historik denne session?
 *
 * Nøglen `grupdk_session_<id>` er fælles for alle klasser, og en kopi
 * ("3.b (kopi)") kan have en historik med de samme id'er som originalen.
 * En session, der slettes i kopien, må ikke forsvinde fra originalen. Samme
 * værn som i cleanupClassStorage().
 *
 * @returns {boolean} true også, hvis en anden liste ikke kan læses. Så ved
 *   vi ikke, hvad den nævner, og intet må slettes.
 */
export function sessionUsedElsewhere(sessionId) {
    const skip = state.currentClass && state.currentClass.filename
        ? `${HISTORY_PREFIX}${state.currentClass.filename}` : null;
    const { ids } = sessionIdsInHistories(skip);
    return !ids || ids.has(sessionKeyId(sessionId));
}

/**
 * En sessions id, som den står i nøglen `grupdk_session_<id>`: altid tekst.
 *
 * Appen giver altid tekst-id'er (newUuid), men en liste rettet i hånden kan
 * have et tal. Nøglen bliver den samme ("grupdk_session_5"), men et Set
 * skelner 5 fra "5". Uden denne funktion kaldte oprydningen ved opstart
 * sessionen forældreløs, slettede dens indhold og fjernede linjen
 * (227. gennemsyn). Alle sæt af session-id'er bruger den.
 */
function sessionKeyId(id) {
    return String(id);
}

export function getHistory() {
    if (!state.currentClass || !state.currentClass.filename) return [];
    try {
        const str = readStorage(`${HISTORY_PREFIX}${state.currentClass.filename}`);
        const parsed = str ? JSON.parse(str) : [];
        // Gyldig JSON er ikke nødvendigvis en liste. Et objekt eller null
        // giver det samme som ulæselig JSON: en tom liste.
        return Array.isArray(parsed) ? parsed.filter(e => e && typeof e === 'object') : [];
    } catch (e) { console.error("History Error", e); return []; }
}

// Payload (den tunge del af en session gemmes for sig)
export function saveSessionPayload(sessionObj, { quiet = false } = {}) {
    if (!sessionObj.id) return false;
    // Skrivebeskyttet fane (classLock.js): sessionerne ejes af den anden fane.
    if (writeBlocked()) return true;
    // Har fanen lige hængt, venter skrivningen på låseoversigten (deferWrite).
    const sessionJson = JSON.stringify(sessionObj);
    if (deferWrite(state.currentClass?.filename, () => saveSessionPayload(sessionObj, { quiet }),
        { key: `${SESSION_PREFIX}${sessionObj.id}`, value: sessionJson })) return true;
    // Svaret sendes videre, så kaldstedet kan undgå en "spøgelses"-linje i
    // historikken (listen gemt, men indholdet tabt), når lageret er fuldt.
    // `quiet` som i saveHistory: kalderen siger selv, hvad der ikke blev gemt.
    return safeSave(`${SESSION_PREFIX}${sessionObj.id}`, sessionJson, { quiet });
}

export function loadSessionPayload(sessionId) {
    try {
        const str = readStorage(`${SESSION_PREFIX}${sessionId}`);
        return str ? JSON.parse(str) : null;
    } catch (e) { return null; }
}

export function deleteSessionPayload(sessionId) {
    if (writeBlocked()) return;
    if (deferWrite(state.currentClass?.filename, () => deleteSessionPayload(sessionId),
        { key: `${SESSION_PREFIX}${sessionId}`, value: null })) return;
    localStorage.removeItem(`${SESSION_PREFIX}${sessionId}`);
}

// --- CLASS DELETION CLEANUP ---

/**
 * Fjern ALT i localStorage, der hører til en klasse (filnavn).
 * Kaldes, når en klasse slettes, så der ikke bliver forældreløse data.
 */
export function cleanupClassStorage(filename) {
    if (!filename) return;

    // 1. Emner
    localStorage.removeItem(`${TOPICS_PREFIX}${filename}`);
    _invalidateTopicCache();

    // 2. Grupper
    localStorage.removeItem(`${GROUPS_PREFIX}${filename}`);

    // 3. Historik og sessionernes payloads, men kun dem, ingen anden klasses
    //    historik nævner. Nøglen `grupdk_session_<id>` er fælles for alle
    //    klasser, og en kopi ("3.b (kopi)") kan have de samme id'er som
    //    originalen.
    const historyKey = `${HISTORY_PREFIX}${filename}`;
    try {
        const history = JSON.parse(localStorage.getItem(historyKey));
        if (Array.isArray(history)) {
            const elsewhere = sessionIdsInHistories(historyKey);
            history.forEach(entry => {
                if (entry && entry.id && elsewhere.ids && !elsewhere.ids.has(sessionKeyId(entry.id))) {
                    localStorage.removeItem(`${SESSION_PREFIX}${entry.id}`);
                }
            });
        }
    } catch (e) {
        console.error("Cleanup history parse error:", e);
    }
    localStorage.removeItem(historyKey);
}

/**
 * Alle session-id'er, som historik-listerne nævner, undtagen listen under
 * `skipKey`. `ids` er null, hvis bare én liste ikke kunne læses: så ved vi
 * ikke, hvad den kendte, og intet må slettes ud fra svaret.
 */
function sessionIdsInHistories(skipKey) {
    const ids = new Set();
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || key === skipKey || !key.startsWith(HISTORY_PREFIX)) continue;
        try {
            const list = JSON.parse(localStorage.getItem(key));
            if (Array.isArray(list)) list.forEach(e => e && e.id && ids.add(sessionKeyId(e.id)));
            else if (list != null) return { ids: null };
        } catch (e) {
            return { ids: null };
        }
    }
    return { ids };
}

// --- GAMLE SESSIONER I KLASSER, DER IKKE BRUGES ---

/**
 * Hold løftet om "højst 50 pr. klasse, ingen ældre end 90 dage" for ALLE
 * klasser, også dem, læreren ikke har åbnet længe.
 *
 * saveHistory() rydder kun i den klasse, der gemmes i. Uden denne funktion
 * ville en klasse, der aldrig blev rørt igen, beholde sine sessioner med
 * elevernes navne, selvom GDPR-siden og privatlivspolitikken siger
 * "højst 90 dage".
 *
 * Kører ved opstart. Det er de samme to lofter (pruneHistoryMeta), så intet
 * forsvinder, som ikke var forsvundet ved klassens næste gem.
 *
 * Forsigtigheden er den samme som i oprydningen af slettede klasser:
 *  - ligger der en ulæselig klasseliste til side, ryddes intet (læreren er
 *    måske midt i at redde sine klasser);
 *  - en ulæselig historik-liste røres ikke;
 *  - en payload slettes kun, hvis ingen anden liste stadig nævner den.
 *
 * @returns {number} antal sessioner der blev luget ud
 */
export function pruneStaleHistories() {
    if (unreadableListKept()) return 0;

    // Først alle lister, så de id'er, der bliver STÅENDE, er kendt, før
    // noget slettes.
    const plans = [];
    const keptIds = new Set();
    let unreadable = false;
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(HISTORY_PREFIX)) continue;
        const raw = localStorage.getItem(key);
        let list;
        try {
            list = JSON.parse(raw);
        } catch (e) {
            unreadable = true;
            continue;
        }
        if (!Array.isArray(list)) {
            if (list != null) unreadable = true;
            continue;
        }
        const { kept, dropped } = pruneHistoryMeta(list);
        kept.forEach(e => e.id && keptIds.add(sessionKeyId(e.id)));
        if (dropped.length > 0) plans.push({ key, raw, kept, dropped });
    }

    let removed = 0;
    plans.forEach(({ key, raw, kept, dropped }) => {
        // Har en anden fane gemt en session i klassen, siden listen blev
        // læst, ville denne udgave skrive den væk. Så ventes til næste gang.
        if (localStorage.getItem(key) !== raw) return;
        // Listen FØRST. Afvises skrivningen (fuldt lager), står både listen
        // og sessionerne, som de stod, og der prøves igen ved næste opstart.
        if (safeSave(key, JSON.stringify(kept)) === false) return;
        removed += dropped.length;
        // Kunne en anden liste ikke læses, ved vi ikke, om den nævner
        // sessionen. Så bliver payloaden liggende (som i cleanupOrphanedPayloads).
        if (unreadable) return;
        dropped.forEach(e => {
            if (e.id && !keptIds.has(sessionKeyId(e.id))) deleteSessionPayload(e.id);
        });
    });
    if (removed > 0) {
        console.log(`[Storage] Lugede ${removed} gemt(e) session(er) ud (over 90 dage eller ud over de 50 nyeste).`);
    }
    return removed;
}

// --- TOPIC PRUNING ---

/**
 * Skriv emnerne for ÉT prefix ned i ÉN skrivning, og ryd samtidig ud i de
 * emner, der ikke længere har en gruppe.
 *
 * Emnekortet er ÉN nøgle i lageret. `saveTopic()` i en løkke over grupperne
 * ville give N skrivninger, og hver af dem kan blive AFVIST for sig (fuld
 * kvote, Safari i privat browsing). Så ville kortet stå halvskrevet. Med én
 * skrivning findes kun to udfald, hele det nye kort eller det gamle urørt,
 * og ét svar at forgrene sig på.
 *
 * Udrensningen er med her, fordi en skrivning mere bagefter kunne fejle alene.
 *
 * @param {string} prefix 'S_' (stamgrupper) eller 'M_' (matrix)
 * @param {Array<{name: string, topic?: string|null}>} groups grupperne som de
 *   ser ud NU. Emner for gruppenavne der ikke står på listen, fjernes.
 * @param {{ quiet?: boolean }} [options] `quiet: true`, når kalderen selv
 *   siger, hvad der er tabt (saveTopicsOrSettle i topicSettle.js).
 * @returns {boolean} false hvis skrivningen blev afvist
 */
export function replaceTopicsForPrefix(prefix, groups, { quiet = false } = {}) {
    const key = _topicStorageKey();
    if (!key) return false;

    const map = getTopicMap(true);
    if (map === null) return false;
    const next = {};

    // Behold alt, der hører til det ANDET prefix: stamgruppernes og matrixens
    // emner ligger i samme kort.
    Object.keys(map).forEach(k => {
        if (!k.startsWith(prefix)) next[k] = map[k];
    });

    (groups || []).forEach(g => {
        if (!g || !g.name) return;
        const topic = (g.topic === null || g.topic === undefined) ? '' : String(g.topic).trim();
        if (topic) next[`${prefix}${g.name}`] = topic;
    });

    const ok = safeSave(key, JSON.stringify(next), { quiet });
    _invalidateTopicCache();
    schedulePopulateDatalist();
    return ok !== false;
}

/**
 * Ryd emner i én visning: først emnekortet, dernæst grupperne i hukommelsen
 * og deres gemte kopi. Ved genindlæsning vinder emnekortet, også hvis den
 * anden skrivning blev afvist.
 * @param {string} prefix 'S_' (stamgrupper) eller 'M_' (matrix)
 */
export function clearTopics(prefix) {
    if (!state.currentClass || !state.currentClass.filename) return false;

    // Gem emnekortet FØRST. Afvises det, beholder både skærmen og de gemte
    // grupper deres emner, så en fejlet sletning ikke ligner en gennemført.
    if (replaceTopicsForPrefix(prefix, []) === false) return false;

    const groups = prefix === 'M_' ? state.storedMatrixGroups : state.storedStandardGroups;
    let allOk = true;
    if (Array.isArray(groups)) {
        groups.forEach(g => { g.topic = null; });
        if (saveGroupsToStorage() === false) allOk = false;
    }

    _populateDatalistNow();
    return allOk;
}

// --- FORÆLDRELØSE KLASSE-NØGLER ---

/**
 * Ligger der en ulæselig klasseliste til side (classStore._keepUnreadableCopy)?
 * Så ved vi ikke, hvilke klasser den kendte, og oprydningen ved opstart må
 * ikke kalde nogen af dem forældreløse. Den nye liste kan være en enkelt
 * gendannet klasse, mens grupperne og historikken for resten stadig ligger her.
 */
function unreadableListKept() {
    try {
        return localStorage.getItem(UNREADABLE_CLASSES_KEY) !== null;
    } catch (e) {
        return true;
    }
}

/**
 * Den ulæselige klasseliste, der er lagt til side, som rå tekst. null, når
 * der ingen er (eller lageret ikke kan læses).
 *
 * Boksen "En klasseliste, der ikke kunne læses" under Import & backup viser
 * sig kun, når der er noget her (UnreadableCopyNotice.vue).
 */
export function unreadableCopy() {
    try {
        return localStorage.getItem(UNREADABLE_CLASSES_KEY);
    } catch (e) {
        return null;
    }
}

/**
 * Slet den ulæselige kopi. Kun når læreren selv beder om det i boksen.
 *
 * Kopien indeholder elevnavne for alle klasserne dengang, også dem, læreren
 * siden har slettet, og så længe den findes, rydder opstarten ikke op efter
 * slettede klasser og gamle sessioner (unreadableListKept ovenfor). Appen
 * sletter den derfor aldrig selv: det er lærerens sidste vej til de gamle
 * klasser. Næste opstart rydder op som normalt.
 *
 * @returns {boolean} true, hvis kopien er væk
 */
export function deleteUnreadableCopy() {
    try {
        localStorage.removeItem(UNREADABLE_CLASSES_KEY);
        return localStorage.getItem(UNREADABLE_CLASSES_KEY) === null;
    } catch (e) {
        return false;
    }
}

/**
 * Ryd data der hører til en klasse, som ikke findes længere.
 *
 * En klasse fylder fire slags nøgler: `grupdk_groups_<fil>`,
 * `grupdk_topics_<fil>`, `grupdk_history_<fil>` og en
 * `grupdk_session_<id>` pr. gemt session. `cleanupClassStorage()` fjerner
 * dem alle, når læreren sletter klassen. Men en anden fane kan skrive en
 * gruppe eller et emne ned igen EFTER oprydningen, og så ligger elevernes
 * navne tilbage under en slettet klasse. Det lover GDPR-siden ikke sker.
 *
 * Kører ved opstart. Sammenligner med klasselisten og rydder resten.
 *
 * Der ryddes KUN, hvis klasselisten kunne læses OG faktisk står i lageret.
 * Findes nøglen slet ikke, mens der ligger klasse-nøgler, er listen gået
 * tabt, ikke klasserne. Det er den situation, hvor
 * `_warnClassesUnreadable()` beder læreren om ikke at lukke fanen, og hvor
 * grupperne og historikken er det eneste, der er tilbage af hendes arbejde.
 *
 * @returns {number} antal klasser der blev ryddet efter
 */
export function cleanupOrphanedClassData() {
    if (unreadableListKept()) return 0;
    let known;
    try {
        const raw = localStorage.getItem(CLASSES_KEY);
        if (raw === null) return 0;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return 0;
        known = new Set(parsed.map(c => c && c.filename).filter(Boolean));
    } catch (e) {
        console.error('[Storage] Klasselisten kunne ikke læses — rydder ikke op.', e);
        return 0;
    }

    const PREFIXES = [GROUPS_PREFIX, TOPICS_PREFIX, HISTORY_PREFIX];
    const orphans = new Set();
    // Sletningen sker EFTER gennemløbet. At fjerne en nøgle midt i
    // `key(i)`-løkken flytter de øvrige og springer poster over.
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const prefix = PREFIXES.find(p => key.startsWith(p));
        if (!prefix) continue;
        const filename = key.slice(prefix.length);
        if (filename && !known.has(filename)) orphans.add(filename);
    }

    // cleanupClassStorage() tager alle fire slags nøgler for én klasse,
    // også de gemte sessioners payloads, som historik-listen peger på.
    orphans.forEach(filename => cleanupClassStorage(filename));
    if (orphans.size > 0) {
        console.log(`[Storage] Ryddede data efter ${orphans.size} slettet(e) klasse(r).`);
    }
    return orphans.size;
}

// --- ORPHANED SESSION PAYLOAD CLEANUP ---

/**
 * Ryd op i de to måder en gemt session kan gå i stykker på.
 *
 * 1. PAYLOAD UDEN LISTE: en session, som ingen historik-liste kender. Ren
 *    spildplads, så den slettes.
 * 2. LISTE UDEN PAYLOAD: en linje i historikken, hvis data er væk. Den kan
 *    ikke gendannes og svarer "Kunne ikke hente session data!". Linjen
 *    fjernes, så listen kun viser sessioner, der faktisk kan hentes.
 *
 * Ét gennemløb over nøglelisten (`localStorage.key(i)`), som kan være flere
 * hundrede poster lang. Trin 2 læser kun historik-nøglerne igen, én pr. klasse.
 *
 * En `grupdk_session_<id>`-nøgle siger ikke selv, hvilken klasse den hører
 * til. Den kan kun kaldes forældreløs, hvis ALLE historik-lister blev læst.
 * Kan bare én ikke læses, slettes ingen payloads.
 *
 * @returns {number} Antal forældreløse payloads der blev slettet
 */
export function cleanupOrphanedPayloads() {
    const knownIds = new Set();
    const sessionKeys = [];
    const historyKeys = [];
    let unreadableHistory = false;

    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (key.startsWith(HISTORY_PREFIX)) {
            historyKeys.push(key);
            try {
                const history = JSON.parse(localStorage.getItem(key));
                if (Array.isArray(history)) {
                    history.forEach(entry => {
                        if (entry && entry.id) knownIds.add(sessionKeyId(entry.id));
                    });
                } else if (history != null) {
                    // Læsbar JSON, men ikke en liste, så indholdet er ukendt.
                    // `null` (tom nøgle) er bare "ingen sessioner" og spærrer
                    // ikke for oprydningen.
                    unreadableHistory = true;
                }
            } catch (e) {
                console.error('[Storage] Ulæselig historik-liste:', key, e);
                unreadableHistory = true;
            }
        } else if (key.startsWith(SESSION_PREFIX)) {
            sessionKeys.push(key);
        }
    }

    // 1. Payloads uden en liste der kender dem.
    let removed = 0;
    if (!unreadableHistory) {
        sessionKeys.forEach(key => {
            const sessionId = key.slice(SESSION_PREFIX.length);
            if (!knownIds.has(sessionId)) {
                localStorage.removeItem(key);
                removed++;
            }
        });
        if (removed > 0) {
            console.log(`[Storage] Ryddede ${removed} forældreløs(e) session-payload(s).`);
        }
    }

    // 2. Liste-linjer, hvis payload er væk. Uafhængig af punkt 1: her læses
    //    hver enkelt liste for sig, så en ulæselig liste ét sted ikke
    //    forhindrer oprydningen af en anden klasses døde linjer.
    const liveIds = new Set(sessionKeys.map(k => k.slice(SESSION_PREFIX.length)));
    historyKeys.forEach(key => {
        let history;
        try {
            history = JSON.parse(localStorage.getItem(key));
        } catch (e) { return; }
        if (!Array.isArray(history)) return;
        // Kun linjer, der HAR et id, men hvis payload er væk, fjernes. En linje
        // helt uden id kan heller ikke gendannes, men slettes ikke her.
        const keptSet = history.filter(e => !e || !e.id || liveIds.has(sessionKeyId(e.id)));
        if (keptSet.length === history.length) return;
        // Skrivningen kan afvises (fuld lagerplads). Så bliver de døde linjer
        // stående til næste gang. Oprydningen må ikke stoppe opstarten.
        if (safeSave(key, JSON.stringify(keptSet)) !== false) {
            console.log(`[Storage] Fjernede ${history.length - keptSet.length} død(e) linje(r) fra ${key}.`);
        }
    });

    return removed;
}

// --- TOPIC LIST MIGRATION ---

/**
 * Læs de eksisterende emner pr. gruppe for den aktuelle klasse og returnér en
 * liste uden dubletter. Bruges til at danne klassens emneliste ud fra
 * emnerne pr. gruppe.
 * @returns {string[]} Unikke emnenavne i vilkårlig rækkefølge
 */
export function deriveClassTopicsFromGroupTopics() {
    if (!state.currentClass || !state.currentClass.filename) return [];
    const map = getTopicMap();
    const stamTopics = Object.keys(map)
        .filter(key => key.startsWith('S_'))
        .map(key => map[key])
        .filter(v => v && typeof v === 'string');
    // Dubletter findes uden hensyn til store og små bogstaver (første
    // stavemåde vinder), så "Liberalisme" og "liberalisme" ikke bliver to.
    return mergeClassTopics([], stamTopics);
}

// --- GROUP TOPIC HYDRATION ---

/**
 * Sæt hver gruppes emne ind fra emnekortet (`grupdk_topics_<fil>`).
 * Emnekortet vinder over emnet i de gemte grupper: mangler et emne dér, er
 * gruppen "uden emne". Så kan en mislykket clearTopics() ikke lade gamle
 * emner overleve i grupperne og komme tilbage ved næste genindlæsning.
 *
 * Alle skriveveje (saveTopic og g.topic = X) holder de to ens, så det er
 * sikkert at lade emnekortet vinde.
 *
 * @param {Array} groups - listen af gruppe-objekter
 * @param {string} prefix - 'S_' eller 'M_'
 */
export function hydrateGroupTopics(groups, prefix) {
    if (!groups || !Array.isArray(groups)) return;

    const map = getTopicMap();
    groups.forEach(g => {
        const key = `${prefix}${g.name}`;
        const storedTopic = map[key];
        const trimmed = (storedTopic && typeof storedTopic === 'string') ? storedTopic.trim() : '';
        g.topic = trimmed.length > 0 ? trimmed : null;
    });
}

// --- BACKUP: DET DER LIGGER UDEN FOR KLASSE-OBJEKTET ---
//
// En klasse gemmes IKKE ét sted. `grupdk_classes` holder elevrækkerne,
// reglerne og indstillingerne, mens grupperne, emnekortet og de gemte
// sessioner ligger i deres egne nøgler pr. klasse:
//
//   grupdk_groups_<filnavn>   grupperne som de står lige nu
//   grupdk_topics_<filnavn>   emne pr. gruppe ({ 'S_Group 1': 'Liberalisme' })
//   grupdk_history_<filnavn>  listen over gemte sessioner
//   grupdk_session_<id>       den enkelte sessions indhold
//
// Backup-filen skal have dem alle med, for der findes ingen server med en
// kopi. De to funktioner her læser og skriver netop de nøgler, med FILNAVN
// som argument: en backup rører klasser, der ikke er åbne.
//
// isRecord, isStoredGroups og tidyTopicMap bor i classShape.js, så læsningen,
// gendannelsens skrivning og indlæsningen af en klasse kræver PRÆCIS samme form.

/**
 * Læs klassens grupper, emner og historik til backup. Manglende nøgler er
 * normale for en ny klasse. Ulæselige nøgler er derimod et tab, som kalderen
 * skal nævne, selv om resten af klassen stadig kan reddes i filen.
 */
export function readClassExtras(filename) {
    const failed = new Set();
    const read = (key, fallback, label, valid) => {
        try {
            const raw = localStorage.getItem(key);
            if (raw === null) return fallback;
            const value = JSON.parse(raw);
            if (valid(value)) return value;
        } catch (e) {
            console.error('[Storage] Kunne ikke læse', key, e);
        }
        failed.add(label);
        return fallback;
    };
    const groups = read(`${GROUPS_PREFIX}${filename}`, null, 'grupper', isStoredGroups);
    // Samme rensning som når klassen åbnes (getTopicMap), så backuppen har
    // de emner, appen viser. Et ulæseligt kort mangler og nævnes, som før.
    const topicsRaw = read(`${TOPICS_PREFIX}${filename}`, {}, 'emner', v => tidyTopicMap(v) !== null);
    const groupTopics = tidyTopicMap(topicsRaw);
    const historyRaw = read(`${HISTORY_PREFIX}${filename}`, [], 'historik', Array.isArray);
    const history = historyRaw.filter(entry => {
        if (isRecord(entry) && entry.id) return true;
        failed.add('historik');
        return false;
    });

    // Id'er fra ældre backup-filer kan også hedde __proto__ eller constructor.
    // Et opslag uden prototype bevarer dem som almindelige egne nøgler.
    const sessions = Object.create(null);
    history.forEach(entry => {
        const payload = read(`${SESSION_PREFIX}${entry.id}`, null, 'historik', isRecord);
        if (payload) sessions[entry.id] = payload;
        else failed.add('historik');
    });

    return { groups, groupTopics, history, sessions, failed: [...failed] };
}

/**
 * Skriv de samme nøgler tilbage efter en gendannelse.
 *
 * Sessionerne får NYE id'er. Nøglen `grupdk_session_<id>` er global på
 * tværs af klasser, så en gendannelse med de gamle id'er kunne overskrive en
 * session, der hører til en anden klasse, fx når backuppen lægges ind under
 * et nyt filnavn ("_gendannet_"), og begge klasser findes samtidig.
 *
 * Skrivningen er "så meget som muligt": grupperne er vigtigere end
 * historikken, så de skrives først. Løber lagerpladsen tør undervejs,
 * fortæller returværdien, hvad der ikke nåede med, så en halv gendannelse
 * ikke kvitteres som en hel.
 *
 * Sessionerne skrives NYESTE FØRST (writeSessions), så det er de nyeste, der
 * kommer med, når pladsen slipper op. Gendannes flere klasser, kalder
 * restoreBackup() selv writeSessions() med dem alle, så de deler pladsen.
 *
 * @returns {{written: string[], failed: string[], prunedSessions: number,
 *   sessionsRestored: number, sessionsMissing: number}}
 *   hvilke dele der kom med, hvor mange sessioner de to lofter lugede væk,
 *   og hvor mange af de resterende der kom ind hhv. ikke kom ind
 */
export function writeClassExtras(filename, extras) {
    const written = [];
    const failed = [];
    if (!filename || !extras || typeof extras !== 'object') {
        return { written, failed, prunedSessions: 0, sessionsRestored: 0, sessionsMissing: 0, storageFull: false };
    }

    // Skrivningerne her er stille (quiet): gendannelsens kvittering siger selv,
    // hvad der mangler, og med `storageFull` også, at pladsen slap op. Ellers
    // fik læreren den almene røde "lagerplads er fuld"-besked oven i
    // kvitteringen om det samme (som i 238). Målt 6/12 kl. 17: en backup med
    // 5 klasser à 150 elever og 50 sessioner i et lager, der allerede var
    // halvt fyldt.
    let storageFull = false;
    const write = (key, text) => {
        if (safeSave(key, text, { quiet: true }) !== false) return true;
        storageFull = true;
        return false;
    };
    const put = (key, value, label) => {
        if (write(key, JSON.stringify(value)) === false) failed.push(label);
        else written.push(label);
    };

    // Grupper og emner skrives kun, når de har den form, appen selv kan læse
    // (classShape.js). Ellers kunne en backup med `{ standard: "abc" }` give
    // en klasse, der ikke kan åbnes. Delen lades ude, og 'grupper'/'emner' i
    // `failed` giver kvitteringens "Bemærk".
    if (extras.groups != null) {
        if (isStoredGroups(extras.groups)) put(`${GROUPS_PREFIX}${filename}`, extras.groups, 'grupper');
        else failed.push('grupper');
    }

    if (extras.groupTopics != null) {
        // Samme rensning som ved læsningen (tidyTopicMap): et emne, der er et
        // tal, bliver tekst, i stedet for at hele kortet lades ude.
        const tidyTopics = tidyTopicMap(extras.groupTopics);
        if (tidyTopics) {
            put(`${TOPICS_PREFIX}${filename}`, tidyTopics, 'emner');
            // Cachen kan holde et emnekort fra den klasse, der lå her før.
            _invalidateTopicCache();
        } else {
            failed.push('emner');
        }
    }

    // Uden historik skrives intet, og så er alle tal 0.
    const sessions = writeSessions([{ filename, history: extras.history, sessions: extras.sessions }])[0];
    written.push(...sessions.written);
    failed.push(...sessions.failed);
    storageFull ||= sessions.storageFull;

    // Historikken kan have lagt sig i begge lister (nogle sessioner skrevet,
    // andre ikke). Delvist = ikke lykkedes.
    const failedParts = [...new Set(failed)];
    return {
        written: [...new Set(written)].filter(l => !failedParts.includes(l)),
        failed: failedParts,
        prunedSessions: sessions.prunedSessions,
        sessionsRestored: sessions.sessionsRestored,
        sessionsMissing: sessions.sessionsMissing,
        storageFull
    };
}

/**
 * Skriv de gemte sessioner for én eller flere gendannede klasser.
 *
 * Er der ikke plads til alle, deles pladsen: først hver klasses nyeste
 * session, så hver klasses næstnyeste og så videre. Før fik de første klasser
 * i filen alle deres sessioner og de sidste ingen (608. gennemsyn). En klasse,
 * der ikke er brugt i nogle uger, får altså også sine nyeste med.
 *
 * Hver session skrives i to skridt: indholdet, og derefter klassens liste med
 * den nye linje. Kommer linjen ikke ind, fjernes indholdet igen med det samme.
 * Så passer liste og indhold sammen hele vejen, og andre sessioner røres ikke.
 *
 * @param {Array<{filename: string, history: *, sessions: *}>} classes
 * @returns {Array<{written: string[], failed: string[], prunedSessions: number,
 *   sessionsRestored: number, sessionsMissing: number, storageFull: boolean}>}
 *   ét svar pr. klasse, i samme rækkefølge
 */
export function writeSessions(classes) {
    const results = [];
    const queue = [];
    // En ulæselig dato tæller som nyest, som i pruneHistoryMeta().
    const when = (e) => {
        const t = new Date(e.date).getTime();
        return Number.isNaN(t) ? Infinity : t;
    };

    classes.forEach(({ filename, history, sessions }) => {
        const result = { written: [], failed: [], prunedSessions: 0, sessionsRestored: 0, sessionsMissing: 0, storageFull: false };
        results.push(result);
        if (history == null) return;
        if (!Array.isArray(history)) {
            result.failed.push('historik');
            return;
        }
        // De samme to lofter (50 sessioner, 90 dage), som saveHistory()
        // håndhæver, så en gammel eller håndredigeret backup ikke fylder
        // lageret med sessioner, appen selv ville have luget ud. Det sker FØR
        // skrivningen: de tunge objekter skal slet ikke i lageret.
        const { kept, dropped } = pruneHistoryMeta(history);
        result.prunedSessions = dropped.length;
        if (kept.length + dropped.length !== history.length) result.failed.push('historik');

        // Den nye id pr. linje i listen, kun for de sessioner, der kom ind.
        const target = { filename, kept, newIds: new Map(), result,
            sessions: isRecord(sessions) ? sessions : {} };
        // Nyeste først. Ved samme tid vinder den, der står bagerst.
        // Forskellen er NaN for to uden læsbar dato, og så afgør pladsen det.
        kept.map((entry, index) => ({ entry, index }))
            .sort((a, b) => (when(b.entry) - when(a.entry)) || (b.index - a.index))
            .forEach(({ entry }, rank) => queue.push({ target, entry, rank }));
    });

    // Sorteringen er stabil: inden for samme tur kommer klasserne i filens orden.
    queue.sort((a, b) => a.rank - b.rank);
    queue.forEach(({ target, entry }) => {
        const { filename, kept, newIds, sessions, result } = target;
        // Stille (quiet): gendannelsens kvittering siger selv, hvad der mangler.
        const write = (key, value) => {
            if (safeSave(key, JSON.stringify(value), { quiet: true }) !== false) return true;
            result.storageFull = true;
            return false;
        };
        const payload = entry.id && Object.hasOwn(sessions, entry.id) ? sessions[entry.id] : null;
        // Uden indhold er sessionen en blindgyde i listen ("Kunne ikke
        // hente session data!"). Så hellere udelade den helt.
        if (!isRecord(payload)) {
            result.sessionsMissing++;
            return;
        }
        // En anden fane har taget klassen med magt midt i gendannelsen. Så
        // skrives intet i den, og kvitteringen skal sige, at sessionen mangler.
        if (writeBlocked(filename)) {
            result.sessionsMissing++;
            return;
        }
        const newId = newUuid();
        if (!write(`${SESSION_PREFIX}${newId}`, { ...payload, id: newId })) {
            result.sessionsMissing++;
            return;
        }
        newIds.set(entry, newId);
        // Listen gemmes i sin egen rækkefølge, ikke nyeste først.
        const list = kept.filter(e => newIds.has(e)).map(e => ({ ...e, id: newIds.get(e) }));
        if (write(`${HISTORY_PREFIX}${filename}`, list)) {
            result.sessionsRestored++;
            return;
        }
        newIds.delete(entry);
        result.sessionsMissing++;
        // Fjernes direkte, ikke med deleteSessionPayload(): dens værn ser på
        // den klasse, fanen VISER, og sprang over, når en anden fane havde
        // låsen til den (538. gennemsyn). Indholdet er vores eget, skrevet
        // lige før, og klassen holdes af gendannelsen (claimClassForWrite).
        try { localStorage.removeItem(`${SESSION_PREFIX}${newId}`); } catch (e) { console.error(e); }
    });

    results.forEach(result => {
        if (result.sessionsRestored > 0) result.written.push('historik');
        if (result.sessionsMissing > 0) result.failed.push('historik');
    });
    return results;
}
