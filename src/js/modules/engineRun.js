// engineRun.js: kontakten til gruppemotoren (motor/engine/).
//
// generation.js kalder tryEngine() herunder. Kan motoren ikke
// danne grupperne (opsætningen kan ikke bruges, den fejler, går i stå eller
// svarer noget, der bryder kontrakten), står grupperne på skærmen urørte, og
// læreren får en rolig besked om hvorfor. En time må aldrig gå i stå.
//
// Formatet ind og ud er kontrakten i docs/grupper-js-motor-kontrakt.md. Ændres
// noget her, skal kontrakten følge med (og omvendt).
//
// Motoren ligger i motor/engine/ (med egne tests og dommer, se
// docs/grupper.md). Et svar med grupper lægges på skærmen af landAnswer() herunder:
// numre, emner, gem, historik, afspilning. Stop beholder den foreløbig bedste
// deling (kontraktens afsnit 5).

import { ref, computed, markRaw, reactive } from 'vue';
import { state } from './state.js';
import { classStore } from './classStore.js';
import * as storage from './storage.js';
import { saveTopicsOrSettle } from './topicSettle.js';
import * as replay from './replay.js';
import { pushRun, markClean, provideLastRunState } from './runHistory.js';
import { beginRun, announce, commitRun, setupNotices } from './setupNotices.js';
import { ruleMarks } from './ruleMarks.js';
import { checkForNewBuild, honestAboutSaving, NEW_BUILD_MESSAGE } from './newBuild.js';
import { ROW_ID, memberIdStr, migrateRefsToRowIds, orderIdsByRow } from './students.js';
import { messageName } from './lookups.js';
import { namesText } from './nameList.js';
import { notificationState, notificationActions } from './notificationState.js';
import { groupDisplayName, groupSetFingerprint, groupCountText, LATECOMER_PLACED, LATECOMER_BROKEN, DISSOLVED } from './groups.js';
import { matrixOrigins, matrixSourceById, lockedMatrixDuplicates, unlockMatrixGroups, unlockedMatrixText } from './matrix.js';
import { contractProblem, fillMessageText, coveredByRecipeHint, isTogetherStop, isResultNote, noteKeys, severityOf, dedupeAnswerMessages, attemptsText, APP_OWNED_CODES, ruleAnchorFor } from './engineAnswer.js';
import { groupNumberOf, ruleSources, judgedAgreements, engineInputNow, currentEngineInput, defaultWorker } from './engineInput.js';
import { outsideScalePlain } from './columnOrders.js';
import { skippedRuleTypes, skippedRuleText } from './recipe.js';

/** Så længe må motoren tie (ingen fremgang, intet svar), før den regnes for gået i stå. */
export const SILENCE_LIMIT_MS = 20000;

/**
 * Så længe ventes der på motorens svar efter Stop. Kontrakten lover ca. 1
 * sekund; dobbelt så meget, før tråden afbrydes og grupperne bliver stående.
 */
export const STOP_WAIT_MS = 2500;

// ─── Svaret til appens form (rene funktioner, testet uden browser) ──────────

/**
 * Numrene til de nye grupper: de ledige 1, 2, 3 … i svarets rækkefølge, uden
 * om de låste gruppers numre (kontraktens afsnit 3.3).
 */
export function freeNumbers(count, lockedNumbers) {
    const taken = new Set(lockedNumbers);
    const out = [];
    let n = 1;
    while (out.length < count) {
        if (!taken.has(n)) out.push(n);
        n++;
    }
    return out;
}

// ─── Hvad blev opfyldt? (mærker i opskriften) ──────────────────────────────

/**
 * Sidste kørsels mærker pr. visning (ruleMarks.js): pr. regel og for
 * aftalerne, plus aftrykket af det input og de grupper, de hører til.
 */
export const lastRunStatus = reactive({ standard: null, matrix: null });

/** Input'et uden budget og frø: det, der afgør, hvad motoren svarede. */
export function inputFingerprint(input) {
    if (!input) return '';
    const { budget, seed, lockedGroups, ...rest } = input;
    // Hvilken af klassens regler hver regel i input kom fra: en regel uden
    // kolonne (eller Adskil uden værdi) sendes ikke, så sletter læreren den
    // bagefter, er input det samme, men mærkerne ville sidde én linje forkert.
    rest.sources = ruleSources.get(input) || null;
    // Aftalerne, mærket måler på (også dem med låste elever, som input ikke
    // har): en ny undgåelse i en låst gruppe gør det gamle mærke forkert.
    rest.judged = judgedAgreements.get(input) || null;
    // Et låst grupper-emne, motoren selv har givet (lockedTopics), ændrer
    // input bagefter uden at ændre grupperne eller reglerne: emnet tæller ikke.
    // Heller ikke splitValues, som kun sendes, til gruppen har fået emnet (592.).
    //
    // Elevernes rækkefølge i et kort tæller heller ikke: en låst gruppe eller
    // en stamgruppe (matrixens kilde) er de samme elever, uanset hvem der står
    // øverst. Ellers ville matrixens mærker og noter forsvinde, når læreren
    // trækker en elev op eller ned i et stamkort. Kun aftrykket sorteres.
    // Motoren får input, som det er.
    const sorted = (members) => [...(members || [])].sort();
    rest.lockedGroups = (lockedGroups || []).map(({ topic, splitValues, members, ...g }) => ({ ...g, members: sorted(members) }));  // eslint-disable-line no-unused-vars
    if (rest.matrix) {
        // Med "Én fra hver stamgruppe" ser motoren ikke stamgruppernes emner
        // (task.js: kilden er gruppen), så et nyt emne på en stamgruppe
        // ændrer ikke matrixen. Med "Én fra hvert emne" er emnet kilden.
        const byGroup = rest.matrix.source === 'homeGroup';
        rest.matrix = {
            ...rest.matrix,
            homeGroups: (rest.matrix.homeGroups || []).map(h => ({
                ...h, members: sorted(h.members), topic: byGroup ? null : h.topic,
            })),
        };
    }
    // Værdier, læreren har sat uden for skalaen (430. gennemsyn). Ikke en del
    // af input, men af hvad noterne siger. Kun når der er nogen, så aftrykket
    // for alle andre klasser er som før (outsideScalePlain i columnOrders.js).
    const outside = outsideScalePlain(input);
    if (outside) rest.outsideScale = outside;
    return JSON.stringify(rest);
}

/**
 * Mærkerne for sidste kørsel, kun mens de passer til det, der står: samme
 * input, som appen ville sende nu (regler, rækkefølge, aftaler, størrelse,
 * cellerne i reglernes kolonner, fravær, låste grupper), og samme grupper
 * (en elev flyttet i hånden gør resultatet til et andet). Ellers null: et
 * flueben ved en regel, kørslen ikke havde, er værre end intet. Noterne om
 * resultatet følger samme regel (shownLastNotes). Strengere end
 * lastRunApplies, som ikke ser flytninger i hånden.
 */
export function runStatusFor(isMatrix) {
    const status = lastRunStatus[isMatrix ? 'matrix' : 'standard'];
    if (!status) return null;
    if (!groupsAreFromLastRun(isMatrix)) return null;
    // Samme svar som lastRunApplies og fra samme computed, så input ikke
    // bygges forfra for hver, der spørger (mærkerne i RecipeRules og aftalerne
    // i RecipePanel).
    if (!lastRunApplies(isMatrix)) return null;
    return status;
}

/**
 * Står grupperne, som sidste kørsel gav dem? Nej, når en elev er flyttet i
 * hånden, og ja igen, når eleven er flyttet tilbage. Rækkefølgen i et kort,
 * emnet og låsen tæller ikke (groupSetFingerprint i groups.js).
 *
 * Mærkerne ved reglerne og noterne om resultatet spørger begge her, så
 * opskriften aldrig fjerner fluebenet og lader "grupperne er så lige, som
 * klassen tillader" stå (580., Kenneths ja 22/12 2026).
 */
function groupsAreFromLastRun(isMatrix) {
    const status = lastRunStatus[isMatrix ? 'matrix' : 'standard'];
    const groups = (isMatrix ? state.storedMatrixGroups : state.storedStandardGroups) || [];
    return !!status && groupSetFingerprint(groups) === status.groups;
}

/**
 * Handler "Sidste dannelse" stadig om det, appen ville sende nu? Samme input
 * som kørslen fik (regler, celler i reglernes kolonner, fravær, låste
 * grupper, aftaler, størrelse), men uden at se på, om en elev er flyttet i
 * hånden bagefter (det ændrer ikke, hvad tjekket før kørslen siger).
 *
 * Bruges, når et resultat fra sidste kørsel skal skjule en advarsel fra
 * tjekket (engineCheckHints i hints.js), og det er også dette svar, der
 * afgør noterne under "Sidste dannelse" (lastRunApplies nedenfor regner det
 * én gang pr. ændring). Låser læreren to grupper efter kørslen, er der færre
 * grupper til de samme elever: tjekkets nye advarsel ("8 elever skal
 * adskilles, men der er kun 2 grupper") må ikke skjules af det gamle
 * resultat om samme regel. Reglernes numre i input kan også være rykket (en
 * Adskil, hvis værdi nu kun står i en låst gruppe, sendes ikke), så pladsen
 * "regel 0" kan være en helt anden regel end ved kørslen.
 */
export function lastRunInputIsCurrent(isMatrix) {
    const status = lastRunStatus[isMatrix ? 'matrix' : 'standard'];
    if (!status) return false;
    return inputFingerprint(currentEngineInput(isMatrix, status.skipTogether)) === status.input;
}

// ─── Gælder sidste kørsel stadig? Ét svar for hele appen ────────────────────
// Noterne fra sidste dannelse, prøvekørslen, skjulningen af tjekkets
// advarsler og bjælkens tælling spørger alle her, så de ikke kan være uenige.
//
// Sidste kørsel gælder, så længe appen ville sende motoren præcis det
// input, kørslen fik. Så står noterne i stakken, og prøvekørslen holder
// pause. Ellers er noterne væk, og prøvekørslen går i gang. Det er hinandens
// modsætninger, så der aldrig står to svar på samme spørgsmål.
//
// En flytning i hånden ændrer ikke, hvad der skal dannes (stamgrupper i
// matrix undtaget: de er en del af matrixens input). Kørslen gælder derfor
// stadig, og prøvekørslen holder pause, men mærkerne og noterne om netop de
// grupper, kørslen gav, går væk (groupsAreFromLastRun). Regnes som computed,
// så motorens input kun bygges én gang pr. ændring, uanset hvor mange der
// spørger.
const lastRunCurrent = {
    standard: computed(() => lastRunInputIsCurrent(false)),
    matrix: computed(() => lastRunInputIsCurrent(true)),
};

/** Gælder sidste kørsel i visningen stadig for det, der står nu? */
export function lastRunApplies(isMatrix) {
    return lastRunCurrent[isMatrix ? 'matrix' : 'standard'].value;
}

/**
 * Noterne fra sidste dannelse, men kun mens kørslen stadig gælder
 * (lastRunApplies). Ellers en tom liste: de handler om noget andet end det,
 * der skal dannes nu.
 *
 * Er en elev flyttet i hånden, vises noterne om resultatet ("2 par ender i
 * samme gruppe (Gruppe 3)", note.result) ikke, for de handler om grupper, der
 * ikke står der længere. Noterne om klassen og reglerne bliver. De skjules
 * kun og slettes ikke: flyttes eleven tilbage, passer de igen.
 */
export function shownLastNotes(isMatrix) {
    const list = setupNotices.last[isMatrix ? 'matrix' : 'standard'] || [];
    if (!list.length || !lastRunApplies(isMatrix)) return [];
    // En regel uden kolonne er ikke med i input, så fjerner læreren den, er
    // kørslen stadig den samme. Noten om den skal væk alligevel (543.).
    const skipped = new Set(rulesWithoutColumn(isMatrix).map(skippedKey));
    const untouched = groupsAreFromLastRun(isMatrix);
    return list.filter(n => (untouched || !n.result)
        && !(n.keys || []).some(k => k.startsWith(SKIPPED_KEY) && !skipped.has(k)));
}

// Noten "Fordel mangler en kolonne og er sprunget over" (landAnswer): nøglen
// siger, hvilken regeltype den handler om.
const SKIPPED_KEY = 'skipped:';
const skippedKey = (type) => SKIPPED_KEY + type;
function rulesWithoutColumn(isMatrix) {
    const cls = state.currentClass;
    return skippedRuleTypes(isMatrix ? cls?.matrixRules : cls?.rules, isMatrix);
}

/**
 * Motorens afspilning (kontraktens afsnit 3.6) som afspillerens optagelse (replay.js).
 * Kun det vindende forsøg. Et bytte er et par; en Skal sammen-blok er ét
 * billede med flere par; en flytning uden makker er en flytte-hændelse
 * (b = null, målgruppen som niende felt). "Ryst" (effect "worse") er det,
 * afspilleren kalder "gør det værre med vilje".
 */
export function playbackToRecording(playback, input) {
    if (!playback || !Array.isArray(playback.attempts) || !playback.attempts.length) return null;
    const best = playback.attempts[playback.best || 0] || playback.attempts[0];
    if (!best || !Array.isArray(best.deal) || !Array.isArray(best.groups)) return null;
    const ruleText = (i) => {
        const r = Number.isInteger(i) ? input.rules[i] : null;
        return r ? `${r.type}:${r.column}` : null;
    };
    const kindOf = (effect) => (effect === 'worse' ? replay.KIND_UPHILL : replay.KIND_IMPROVE);
    const seed = best.groups.map(() => []);
    for (const [id, g] of best.deal) if (seed[g]) seed[g].push(id);
    const events = [];
    for (const step of best.moves || []) {
        const kind = kindOf(step.effect);
        const rule = ruleText(step.rule);
        if (Array.isArray(step.swap)) {
            events.push([step.swap[0], step.swap[1], kind, null, null, null, rule]);
        } else if (Array.isArray(step.swaps) && step.swaps.length) {
            const [first, ...rest] = step.swaps;
            events.push([first[0], first[1], kind, null, null, null, rule, rest]);
        } else if (step.move !== undefined && Number.isInteger(step.to)) {
            events.push([step.move, null, kind, null, null, null, rule, [], step.to]);
        }
    }
    return {
        best_run_index: 0,
        runs: [{
            seed,
            deal: best.deal.map(([id, g]) => [id, g]),
            events,
            // Motorens grupper: afspilningen tegner hvert billede i deres
            // rækkefølge (orderByFinal i replay.js).
            final: best.groups.map(g => g.slice()),
            // Slutningen er lagt sammen til ét spring (for mange trin).
            merged: !!best.cut,
        }],
    };
}

// ─── Motorens tråd ──────────────────────────────────────────────────────────

/**
 * Kørslen lige nu, til skærmen: overlayets fremgang og Stop-knappen.
 * `progress` er kontraktens fremgang uden `best` (den kan være stor).
 */
export const engineRunState = ref({ active: false, progress: null, stopping: false });

/**
 * En umulig Skal sammen fra motoren: alle blokkenes elever og teksten.
 * hints.js viser den i stedet for sin egen Skal sammen-advarsel, og knappen
 * "Dan grupper uden aftalen" fjerner alle blokkene på én gang.
 */
export const engineTogetherStop = ref(null);

/**
 * Gælder motorens Skal sammen-stop stadig for det, der står nu?
 *
 * Stoppet er et øjebliksbillede fra kørslen. Fjerner læreren bagefter det,
 * der stod i vejen (Adskil-reglen, undgåelsen, låsen), eller aftalen selv,
 * må den røde advarsel med "Dan grupper uden aftalen" ikke blive stående, for
 * et klik ville tilsidesætte en aftale, der nu godt kan holdes.
 * Samme prøve som lastRunInputIsCurrent: kun mens input er det samme som ved
 * stoppet (med de samme aftaler sprunget over). Er det stadig umuligt, siger
 * tjekket det i opskriften, og næste Dan grupper stopper igen.
 */
export function togetherStopApplies(stop) {
    if (!stop || !stop.input) return false;
    return inputFingerprint(currentEngineInput(false, stop.skipTogether || [])) === stop.input;
}

let current = null;   // { worker, finish, stop } for kørslen i gang

// ─── Kørslens tråd genbruges ────────────────────────────────────────────────
// Tråden lægges til side efter et rigtigt svar og bruges igen næste gang.
// Det sparer ikke målbar hukommelse, men én ledig tråd er billig, og
// deploy-tjekket i `tryEngine()` bygger på det (docs/grupper.md, "Kørslens
// tråd genbruges").
//
// Det er sikkert, fordi motoren intet husker mellem to kørsler: engine-worker
// nulstiller sit eneste flag (`cancelled`) ved hver 'run', og motorens egne
// hjælpetråde (motor/engine/solve.js) startes og lukkes inde i hver kørsel.
// Gik noget galt (fejl, tavshed, Stop uden svar, en ny kørsel midt i en
// gammel), lukkes tråden. Den kan være låst fast midt i et forsøg.
let idle = null;   // { key, worker }: en ledig tråd fra en tidligere kørsel

// Hvilken fabrik tråden kom fra. Testene giver hver kørsel sin egen falske
// fabrik (eller udskifter `Worker`); en tråd må aldrig gå videre til en anden.
function factoryKey(makeWorker) {
    return makeWorker === defaultWorker && typeof Worker !== 'undefined' ? Worker : makeWorker;
}

function takeWorker(makeWorker) {
    const key = factoryKey(makeWorker);
    if (idle && idle.key === key) {
        const { worker } = idle;
        idle = null;
        return worker;
    }
    dropIdleEngineWorker();
    return makeWorker();
}

/** Står der en ledig tråd fra en tidligere kørsel? */
export function hasIdleEngineWorker() {
    return !!idle;
}

/** Luk den ledige tråd (hvis der er en). Til testene, og når en anden fabrik overtager. */
export function dropIdleEngineWorker() {
    if (!idle) return;
    try { idle.worker.terminate(); } catch { /* væk i forvejen */ }
    idle = null;
}

let runSeq = 0;   // kørslens nummer: tråden sender det med tilbage

/**
 * Kør motoren i sin egen tråd. Svarer altid (aldrig en hængende
 * promise):
 *   { kind: 'answer', answer }        motoren svarede (også "stopped" efter Stop;
 *                                     så står der også afterStop: true)
 *   { kind: 'failed', reason }        kastede, gik i stå, eller kunne ikke starte
 *   { kind: 'cancelled' }             afbrudt uden svar (Stop uden svar i tide)
 */
export function runEngine(input, { onProgress, makeWorker = defaultWorker, silenceMs = SILENCE_LIMIT_MS, stopWaitMs = STOP_WAIT_MS } = {}) {
    abortEngine();
    return new Promise((resolve) => {
        let worker;
        let timer = null;
        let done = false;
        let stopping = false;
        const runId = ++runSeq;

        // `reusable`: tråden svarede rent og står nu ledig. Den lægges til
        // side til næste kørsel. Alt andet lukker den.
        const finish = (result, reusable = false) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (worker && reusable) {
                worker.onmessage = null;
                worker.onerror = null;
                worker.onmessageerror = null;
                dropIdleEngineWorker();
                idle = { key: factoryKey(makeWorker), worker };
            } else {
                try { worker && worker.terminate(); } catch { /* allerede væk */ }
            }
            if (current && current.worker === worker) current = null;
            resolve(result);
        };
        // Vagten: hvert livstegn skubber tidsgrænsen. En stor klasse må tage
        // tid, så længe motoren viser, at den arbejder (kontraktens afsnit 4).
        const keepAlive = () => {
            if (stopping) return;
            clearTimeout(timer);
            timer = setTimeout(() => finish({ kind: 'failed', reason: 'den svarede ikke' }), silenceMs);
        };
        // Stop: motoren skal svare med den foreløbig bedste. Kommer der intet
        // i tide, afbrydes tråden, og grupperne på skærmen bliver stående.
        const stop = () => {
            if (done || stopping) return;
            stopping = true;
            clearTimeout(timer);
            try { worker.postMessage({ type: 'cancel' }); } catch { /* væk i forvejen */ }
            timer = setTimeout(() => finish({ kind: 'cancelled' }), stopWaitMs);
        };

        // Kunne tråd-filen hentes? En ny tråd, der ikke kan hentes (netudfald,
        // 404, en import, der fejler), giver onerror et almindeligt Event uden
        // tekst i Chromium, Firefox og WebKit. Kode, der kaster, giver et
        // ErrorEvent med tekst. Så får læreren ikke "Den stødte på en fejl" ved
        // et netudfald. Kun en ny tråd, der endnu intet har sagt, tæller: en
        // genbrugt tråd eller en, der har sendt fremgang, er hentet.
        const reused = !!idle && idle.key === factoryKey(makeWorker);
        let heard = false;

        try {
            worker = takeWorker(makeWorker);
        } catch (e) {
            finish({ kind: 'failed', reason: 'den kunne ikke startes' });
            return;
        }
        current = { worker, finish, stop };

        worker.onmessage = (e) => {
            heard = true;
            const m = e.data || {};
            // En besked fra en tidligere kørsel i samme tråd hører ikke til
            // her. (Tråden sender altid nummeret med; testenes falske tråde
            // sender ingenting, derfor kun når det er der.)
            if (m.id !== undefined && m.id !== runId) return;
            if (m.type === 'progress') {
                keepAlive();
                try { onProgress && onProgress(m.progress); } catch { /* skærmen må ikke vælte motoren */ }
            } else if (m.type === 'answer') {
                finish(stopping ? { kind: 'answer', answer: m.answer, afterStop: true } : { kind: 'answer', answer: m.answer }, true);
            } else if (m.type === 'crash') {
                console.error('[Gruppemotor] Fejl:', m.message);
                finish(stopping ? { kind: 'cancelled' } : { kind: 'failed', reason: 'den stødte på en fejl' });
            }
        };
        worker.onerror = (e) => {
            console.error('[Gruppemotor] Tråden fejlede:', e && e.message ? e.message : e);
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            const notFetched = !reused && !heard && !(e && typeof e.message === 'string' && e.message);
            if (stopping) finish({ kind: 'cancelled' });
            else if (notFetched) finish({ kind: 'failed', reason: 'den kunne ikke hentes', unreachable: true });
            else finish({ kind: 'failed', reason: 'den stødte på en fejl' });
        };
        // Et svar, der ikke kunne pakkes ud. Kunne det være svaret, er det
        // tabt, så tråden lukkes som ved en fejl i stedet for at vente på
        // SILENCE_LIMIT_MS.
        worker.onmessageerror = () => {
            console.error('[Gruppemotor] Trådens besked kunne ikke læses.');
            finish(stopping ? { kind: 'cancelled' } : { kind: 'failed', reason: 'den stødte på en fejl' });
        };

        keepAlive();
        // Kan input ikke sendes (fx noget, der ikke kan kopieres til en tråd),
        // kaster postMessage. Fanges her, så løftet altid svarer, og vagten og
        // `current` ikke bliver hængende.
        try {
            worker.postMessage({ type: 'run', id: runId, input });
        } catch (e) {
            console.error('[Gruppemotor] Input kunne ikke sendes til tråden:', e);
            finish({ kind: 'failed', reason: 'den kunne ikke startes' });
        }
    });
}

/** Kører motoren lige nu? */
export function isEngineRunning() {
    return !!current;
}

/**
 * Læreren trykkede Stop: bed motoren om den foreløbig bedste deling. Svaret
 * lander gennem tryEngine() som en almindelig dannelse.
 */
export function stopEngine() {
    if (!current) return false;
    current.stop();
    engineRunState.value = { ...engineRunState.value, stopping: true };
    return true;
}

/** Afbryd uden at vente (en ny kørsel, eller appen skal videre). */
export function abortEngine() {
    if (!current) return false;
    const { worker, finish } = current;
    current = null;
    try { worker.postMessage({ type: 'cancel' }); } catch { /* væk i forvejen */ }
    finish({ kind: 'cancelled' });
    return true;
}

// ─── Indgangen fra generation.js ────────────────────────────────────────────

/** Beskeden når læreren har stoppet, og grupperne på skærmen bliver stående. */
export const STOPPED_TEXT = 'Gruppedannelsen blev stoppet. Dine nuværende grupper er urørte.';

/** Motorens tråd-fil kunne ikke hentes, og der er ingen ny udgave (et netudfald). */
export const UNREACHABLE_TEXT = 'Grupperne kunne ikke dannes: motoren kunne ikke hentes. '
    + 'Dine nuværende grupper er urørte. Tjek forbindelsen, og prøv igen.';

/** Matrix uden stamgrupper: der er intet at fordele på tværs af. */
export const NEED_HOME_GROUPS ='Du skal danne stamgrupper først. Matrixgrupper dannes på tværs af stamgrupperne.';

let runCounter = 0;

/**
 * Hvorfor er der intet at sende til motoren? (buildEngineInput gav null.)
 */
function nothingToSendText(isMatrix, overrideSettings, viewGroups) {
    if (isMatrix && !(state.storedStandardGroups || []).length) {
        return NEED_HOME_GROUPS;
    }
    const locked = viewGroups.filter(g => g && g.locked);
    const lockedIds = new Set(locked.flatMap(g => (g.members || []).map(memberIdStr)));
    const free = (state.currentClass.data || []).filter(r => !r._excluded && !lockedIds.has(String(r[ROW_ID])));
    if (!free.length) {
        return locked.length
            ? 'Alle elever er i låste grupper. Der er ingen nye grupper at danne.'
            : 'Ingen elever er til stede. Alle er markeret fraværende eller fjernet. Tilføj eller gendan elever for at danne grupper.';
    }
    const settings = (isMatrix ? state.currentClass.matrixSettings : state.currentClass.settings) || {};
    const asked = parseInt((overrideSettings ? overrideSettings.target : settings.groupTarget) || 0, 10) || 0;
    return `Du har låst ${groupCountText(locked.length)}, men beder om ${groupCountText(asked)} i alt. `
        + 'Hæv antallet, eller lås en gruppe op.';
}

/** Grupperne blev ikke dannet: en rolig besked, og alt står, som det stod. */
function stopWithoutGroups(text, { error = false } = {}) {
    state.isGenerating = false;
    state.activeJobId = null;
    (error ? window.notifyError : window.notifyInfo)?.(text);
    return 'done';
}

/**
 * Dan grupperne med motoren (motor/engine). Svarer altid 'done': grupper
 * lagt, umulig, stoppet, kasseret, eller ikke dannet med en besked, hvor
 * grupperne på skærmen står urørte, og intet skridt lægges i historikken.
 */
export async function tryEngine(isMatrix, overrideSettings = null, options = {}) {
    if (!state.currentClass) return 'done';

    // Identiteten sikres, før låse, aftaler og matrix-kilder læses.
    migrateRefsToRowIds(
        state.currentClass,
        state.currentClass.id_column || state.displayColumn,
        {
            separations: state.currentClass.separations,
            togetherGroups: state.currentClass.togetherGroups,
            preferGroups: state.currentClass.preferGroups,
            groupSets: [state.storedStandardGroups, state.storedMatrixGroups],
        }
    );

    const viewGroups = (isMatrix ? state.storedMatrixGroups : state.storedStandardGroups) || [];
    const input = engineInputNow(isMatrix, { overrideSettings, skipTogether: options.skipTogether || [] });
    // Intet at sende: sig hvorfor.
    if (!input) return stopWithoutGroups(nothingToSendText(isMatrix, overrideSettings, viewGroups));
    // Til e2e og udviklerkonsollen: præcis det, motoren fik (fx reglernes rækkefølge).
    // engineStats nulstilles samtidig, så et tal fra forrige kørsel ikke står
    // der, når denne ender uden svar. En kørsel, der stopper før (intet at
    // sende), rører ikke engineStats.
    if (typeof window !== 'undefined' && window.appDebug) {
        window.appDebug.engineInput = input;
        window.appDebug.engineStats = null;
    }

    const myId = `next-${++runCounter}`;
    state.isGenerating = true;
    state.activeJobId = myId;
    // En afspilning må ikke køre oven på en ny kørsel,
    // og bemærkningerne samles i en kladde, til resultatet lander.
    replay.stop();
    beginRun(isMatrix ? 'matrix' : 'standard');
    // Skal sammen-stoppet fra sidste kørsel skjules, mens denne kører (så
    // "Dan grupper uden aftalen" ikke kan trykkes to gange). Lander der ingen
    // grupper (motoren fejlede, svarede ikke, eller læreren stoppede), lægges
    // det tilbage nedenfor: grupperne står urørte, og så gør advarslen og
    // dens knap også. togetherStopApplies afgør stadig, om den vises.
    const stopBefore = isMatrix ? null : engineTogetherStop.value;
    if (!isMatrix) engineTogetherStop.value = null;
    engineRunState.value = { active: true, progress: null, stopping: false };

    const originFilename = state.currentClass.filename;
    const lockedGroups = viewGroups.filter(g => g && g.locked);

    // Genbruges en tråd fra en tidligere kørsel, hentes motorens fil ikke
    // igen, og så opdager fanen ikke en deploy på, at filen er væk
    // (rsync --delete, se fejlvejen nedenfor). Motorens hjælpetråde ville
    // fejle i stilhed, og motoren fra den gamle udgave regne videre på én kerne. Derfor
    // spørges der samtidig (uden at vente) om en ny udgave, som fejlvejen gør.
    const buildCheck = hasIdleEngineWorker() ? checkForNewBuild() : null;

    let result;
    try {
        result = await runEngine(input, {
            onProgress: (p) => {
                if (state.activeJobId !== myId || !p) return;
                const { best, ...rest } = p; // eslint-disable-line no-unused-vars
                engineRunState.value = { ...engineRunState.value, progress: rest };
            },
        });
    } finally {
        engineRunState.value = { active: false, progress: null, stopping: false };
    }

    // Ny udgave på serveren: den gamle tråd skal ikke bruges igen (næste
    // kørsel henter filen og går fejlvejen). Grupperne fra denne kørsel
    // lander som normalt. Beskeden kommer kun her, når kørslen lykkedes.
    // Fejlvejen siger den selv.
    if (buildCheck) {
        buildCheck.then((isNew) => {
            if (!isNew) return;
            dropIdleEngineWorker();
            if (result.kind === 'answer') window.notifyError?.(honestAboutSaving(NEW_BUILD_MESSAGE));
        });
    }

    const stoppedByTeacher = result.kind === 'cancelled' || result.afterStop === true
        || (result.kind === 'answer' && result.answer && result.answer.status === 'stopped');

    // En nyere kørsel er sat i gang: intet må lande, og intet må falde tilbage.
    if (state.activeJobId !== myId) return 'done';

    // Klasseskift undervejs: resultatet må kun lande i den klasse, det kom fra.
    if ((state.currentClass && state.currentClass.filename) !== originFilename) {
        state.isGenerating = false;
        state.activeJobId = null;
        // Er klassen slettet (fx i en anden fane), har læreren ikke skiftet
        // noget, og sletningen er allerede sagt (warnClassDeletedElsewhere).
        const stillThere = classStore.getClasses().some(c => c.filename === originFilename);
        if (result.kind === 'answer' && stillThere) {
            window.notifyInfo?.('Du skiftede klasse, mens grupperne blev dannet. Resultatet er kasseret, '
                + 'så det ikke lander i en anden klasse.');
        }
        return 'done';
    }

    // Herfra: står grupperne urørte, står Skal sammen-stoppet også (se
    // stopBefore ovenfor). Kun i samme klasse og kun for denne kørsel.
    const nothingLanded = (text, opts) => {
        if (stopBefore && !engineTogetherStop.value) engineTogetherStop.value = stopBefore;
        return stopWithoutGroups(text, opts);
    };

    // Stop uden en hel deling: grupperne på skærmen bliver stående. Også et
    // tomt svar efter Stop (derfor ?.).
    // Et "impossible"-svar efter Stop ender også her: læreren bad om at
    // stoppe, og advarslen kommer igen ved næste Dan grupper.
    if (result.kind === 'cancelled' || (stoppedByTeacher && result.answer?.groups == null)) {
        return nothingLanded(STOPPED_TEXT);
    }

    // Hvad gik galt? `setup`: motoren siger, at opsætningen ikke kan bruges
    // ("unsupported", fx en størrelse uden for 1 til 999). Dens tekst siger, hvad
    // der skal rettes. Ellers en fejl (motoren fejlede, svarede ikke, eller
    // svaret brød kontrakten).
    let reason = null;
    let setup = false;
    const answer = result.kind === 'answer' ? (result.answer || {}) : null;
    // Til e2e: alle svar, også "impossible" og "unsupported", der aldrig når
    // landAnswer. Så kan en test, der kræver "ikke ok", se, at motoren blev
    // spurgt.
    if (result.kind === 'answer' && result.answer) recordStats(result.answer);
    if (result.kind === 'failed') {
        // Er der lagt en ny udgave op, mens fanen stod åben, er den gamle
        // motor-fil væk fra serveren (rsync --delete), og hvert tryk ville
        // fejle igen. Så er beskeden "genindlæs", ikke "prøv igen".
        const newBuild = checkForNewBuild();
        const isNewBuild = newBuild ? await newBuild : false;
        // Hentningen ovenfor kan tage tid, og imens står overlayet med en
        // Stop-knap (motoren er allerede færdig, så Stop nulstiller det hele
        // i cancelGeneration). Har læreren trykket Stop og måske startet en
        // ny kørsel, må denne kørsel ikke røre tilstanden mere. Ellers ville
        // den slukke den nye kørsels overlay. Kun beskeden om en ny udgave er
        // stadig sand.
        if (state.activeJobId !== myId) {
            if (isNewBuild) window.notifyError?.(honestAboutSaving(NEW_BUILD_MESSAGE));
            return 'done';
        }
        if (isNewBuild) return nothingLanded(honestAboutSaving(NEW_BUILD_MESSAGE), { error: true });
        // Tråd-filen kunne ikke hentes, og der er ingen ny udgave: det er
        // forbindelsen. Næste tryk henter filen igen (i alle tre
        // browsere, e2e dan_efter_udfald), så "prøv igen" er rigtigt her.
        if (result.unreachable) {
            return nothingLanded(UNREACHABLE_TEXT, { error: true });
        }
        reason = result.reason;
    } else {
        const problem = contractProblem(input, answer);
        if (problem) {
            reason = problem;
        } else if (answer.status === 'unsupported' || answer.status === 'error') {
            if (answer.status === 'error') console.error('[Gruppemotor] Svarede med en fejl:', answer.reason, answer.detail || '');
            const text = answer.reason && answer.reason.text;
            reason = (typeof text === 'string' && text.trim()) || 'opsætningen kunne ikke bruges';
            setup = answer.status === 'unsupported';
        }
    }

    // Læreren trykkede Stop, og motorens svar kan ikke lægges på skærmen (en
    // fejl, eller det bryder kontrakten): så er det et Stop uden en deling.
    if (reason && stoppedByTeacher) {
        return nothingLanded(STOPPED_TEXT);
    }

    // Ingen grupper at lægge: grupperne på skærmen står, som de stod, og
    // historikken får intet skridt (pushRun kaldes kun i landAnswer).
    if (reason) {
        const sentence = reason.charAt(0).toUpperCase() + reason.slice(1).replace(/\.$/, '');
        if (setup) return nothingLanded(`Grupperne blev ikke dannet. ${sentence}. Dine nuværende grupper er urørte.`);
        return nothingLanded(`Grupperne kunne ikke dannes: ${sentence}. Dine nuværende grupper er urørte. `
            + 'Prøv igen, og genindlæs siden, hvis det sker igen.', { error: true });
    }

    state.isGenerating = false;
    state.activeJobId = null;

    if (answer.status === 'impossible') {
        showImpossible(answer, input, isMatrix, options.skipTogether || []);
        return 'done';
    }

    landAnswer(answer, input, { isMatrix, lockedGroups, skipTogether: options.skipTogether || [] });
    // Nu ER grupperne dannet. En besked fra forrige tryk om, at de ikke blev
    // det, står ellers i 8 sek. ved siden af de nye grupper (340. gennemsyn).
    // Det samme for efternøler-vinduets kvittering og advarsel: de nævner
    // de gamle grupper ved navn ("Liva Dam bliver i Gruppe 4"), og eleven
    // står nu et andet sted (549. gennemsyn).
    for (const n of [...notificationState.notifications]) {
        if (n.message === NOT_FORMED_SEE_WARNING
            || (n.type === 'success' && (n.message.startsWith(LATECOMER_PLACED) || n.message.includes(DISSOLVED)))
            || (n.type === 'info' && n.message.startsWith(LATECOMER_BROKEN))) {
            notificationActions.remove(n.id);
        }
    }
    // "Dan grupper uden aftalen": siges først nu, hvor grupperne faktisk er dannet.
    const skipped = options.skipTogether || [];
    if (skipped.length) {
        // I elevlistens rækkefølge, som advarslen, der tilbød knappen. Id'erne
        // kommer sorteret som tekst (hints.js), og det er en tilfældig orden.
        const fill = namers([]);
        const inRowOrder = fill.order(skipped.map(String));
        window.notifyInfo?.(`Aftalen for ${namesText(inRowOrder.map(fill.studentName))} er tilsidesat i denne kørsel. `
            + 'Den gælder stadig, næste gang du trykker Dan grupper.');
        if (!isMatrix) engineTogetherStop.value = null;
    }
    if (answer.status === 'stopped') {
        window.notifyInfo?.('Gruppedannelsen blev stoppet. Grupperne er de bedste, motoren nåede at finde.');
    }
    return 'done';
}

/** Navne til beskederne: elever efter visningskolonnen, grupper efter nummer. */
function namers(groupNames) {
    return {
        // Ved ens navne står det, der skiller dem ad: "Emil Hansen (Dreng, 4)"
        // (messageName i lookups.js). Opslaget går gennem de fælles kort
        // (studentById), ikke et gennemløb af elevlisten pr. navn.
        studentName: messageName,
        groupName: (i) => (groupNames[i] ? groupDisplayName(groupNames[i]) : null),
        // {elever} i elevlistens rækkefølge (fillMessageText i engineAnswer.js).
        order: (ids) => orderIdsByRow(ids, state.currentClass?.data),
    };
}

/** Beskeden, når motoren stopper på en umulig Skal sammen (fjernes, når grupper lander). */
const NOT_FORMED_SEE_WARNING = 'Grupperne blev ikke dannet. Se den røde advarsel over grupperne.';

/**
 * "Umulig": grupperne bliver stående, og læreren får at vide hvorfor. Skal
 * sammen-beskederne samles i én advarsel over grupperne med knappen "Dan
 * grupper uden aftalen", der fjerner alle de umulige blokke på én gang.
 */
function showImpossible(answer, input, isMatrix, skipTogether = []) {
    const fill = namers([]);
    const messages = answer.messages || [];
    const together = messages.filter(isTogetherStop);
    const others = messages.filter(m => !isTogetherStop(m));
    if (together.length && !isMatrix) {
        const ids = [...new Set(together.flatMap(m => m.students || []))];
        engineTogetherStop.value = {
            // Klassen, advarslen hører til: et klasseskift gør den forældet.
            filename: state.currentClass?.filename || null,
            ids,
            text: together.map(m => fillMessageText(m, fill)).join(' '),
            // Opsætningen, stoppet gælder for (se togetherStopApplies).
            input: inputFingerprint(input),
            skipTogether: [...skipTogether],
        };
        window.notifyInfo?.(NOT_FORMED_SEE_WARNING);
    }
    if (others.length || !together.length) {
        const text = (others.length ? others : messages).map(m => fillMessageText(m, fill)).join('\n')
            || 'Grupperne kunne ikke dannes med denne opsætning.';
        window.notifyError?.(text);
    }
}

/**
 * Læg et svar med grupper på skærmen: pushRun før overskrivningen, numre
 * uden om de låste, bemærkninger, emner, optagelse efter emnerne, gem og
 * "rent" aftryk.
 *
 * Alt, der kan kaste på et skævt svar (beskederne, afspilningen), regnes ud
 * før pushRun(). Kaster det, fanger executeGeneration det, og grupperne står
 * urørte. Så må intet fra dette svar være lagt i historikken eller under
 * "Sidste dannelse".
 */
function landAnswer(answer, input, { isMatrix, lockedGroups, skipTogether = [] }) {
    const numbers = freeNumbers(answer.groups.length, input.lockedGroups.map(g => g.number));
    const newGroups = answer.groups.map((g, i) => ({
        name: `Group ${numbers[i]}`,
        members: g.members.slice(),
    }));
    const groupNames = newGroups.map(g => g.name);

    // Bemærkningerne under "Sidste dannelse", de røde først (motoren sorterer).
    const fill = namers(groupNames);
    let hintIds = [];
    try { hintIds = recipeHintIds(); } catch { /* uden hints: vis alt */ }
    // Samme sag kun én gang (resultatet frem for varslet), appens egne
    // knap-beskeder ikke to gange, og rød kun for det, der skal rettes.
    const notes = [];
    const sources = ruleSources.get(input) || [];
    for (const m of dedupeAnswerMessages(answer.messages)) {
        if (APP_OWNED_CODES.has(m.code)) continue;
        if (coveredByRecipeHint(m, input, hintIds)) continue;
        const type = severityOf(m, answer.status);
        notes.push([fillMessageText(m, fill), type, noteKeys(m), isResultNote(m),
            type !== 'error' && ruleAnchorFor(m, sources) !== undefined]);
    }

    // Regler uden kolonne fik motoren aldrig. Sig det, ellers tror læreren, at
    // reglen blev brugt (543.).
    for (const type of rulesWithoutColumn(isMatrix)) {
        notes.push([skippedRuleText(type), 'info', [skippedKey(type)], false, false]);
    }

    // En afspilning, der ikke kan læses, må ikke koste læreren grupperne:
    // så lander de bare uden afspilning (kontrakten tillader playback: null).
    let recording = null;
    try {
        recording = playbackToRecording(answer.playback, input);
    } catch (e) {
        console.error('[Gruppemotor] Afspilningen kunne ikke læses:', e);
    }

    // Mærkerne i opskriften (hvad blev opfyldt), også regnet ud før pushRun.
    const marks = ruleMarks(input, answer, ruleSources.get(input), severityOf, judgedAgreements.get(input) || null);

    // En låst matrixgruppe dannes ikke om, så den kan have to fra samme kilde
    // (låst før stamgrupperne blev dannet om). Motoren ser kun de frie elever
    // og siger det ikke, så det siges her.
    if (isMatrix && input.matrix) {
        const text = lockedMatrixNote(input);
        if (text) notes.push([text, 'info', null, true]);
    }

    pushRun();
    for (const [text, type, keys, result, unavoidable] of notes) announce(text, type, keys, result, unavoidable);
    commitRun();

    const finalGroups = [...lockedGroups, ...newGroups];

    const runRecording = recording ? markRaw({
        data: recording,
        // Teksten "Forsøg 13 af 20 …" ved afspilningen (tom uden tal).
        attemptsText: attemptsText(answer.stats),
        groupNames,
        lockedGroups: lockedGroups.map(g => g.name),
    }) : null;
    const viewKey = isMatrix ? 'matrix' : 'standard';

    finalGroups.sort((a, b) => (groupNumberOf(a.name) ?? 999999) - (groupNumberOf(b.name) ?? 999999));

    // Emnerne. Emnekortet i lageret er det, alt andet læser emnerne fra:
    // kortet på skærmen (GroupCard), matrix-rundens kilder (topicFor), Vis
    // for klassen, eksporten og en genindlæsning (hydrateGroupTopics). Kan
    // det nye kort ikke skrives, står det forrige kort tilbage med de samme
    // gruppenavne ("Group 1" …). Reglen bor i saveTopicsOrSettle(): grupperne
    // får det emne, der faktisk står i lageret, og beskeden siger, hvad det
    // er (se landTopics.test.js).
    // Emnernes besked sendes først efter gruppernes gem nedenfor. Kan
    // grupperne heller ikke gemmes, og er stamgruppernes emner væk (også i
    // lageret), bliver de to beskeder til én (241): to røde beskeder om det samme gem
    // er svære at læse, og hver for sig siger de ikke, at de forrige
    // grupper også kommer frem uden emner efter en genindlæsning.
    let topicNote = null;
    let topicsGone = false;
    if (!isMatrix) {
        const hasTopics = (input.topics || []).length > 0;
        if (hasTopics) {
            newGroups.forEach((g, i) => { g.topic = answer.groups[i].topic || null; });
            const lockedTopics = answer.lockedTopics || {};
            for (const g of lockedGroups) {
                if (Object.prototype.hasOwnProperty.call(lockedTopics, String(g.name))) g.topic = lockedTopics[String(g.name)];
            }
        } else {
            finalGroups.forEach(g => { g.topic = null; });
        }
        const topicResult = saveTopicsOrSettle('S_', finalGroups);
        if (topicResult === 'cleared' && hasTopics) {
            topicsGone = true;
            topicNote = 'Lagerpladsen er fuld, så emnerne kunne ikke gemmes, og grupperne '
                + 'står uden emne. Slet en gammel session for at frigøre plads.';
        } else if (topicResult === 'stale') {
            topicNote = hasTopics
                ? 'Lagerpladsen er fuld, så de nye emner kunne ikke gemmes, og grupperne '
                    + 'står med emnerne fra forrige dannelse. Slet en gammel session '
                    + 'for at frigøre plads, og dan grupperne igen.'
                : 'Lagerpladsen er fuld, så de gamle gruppeemner kunne ikke fjernes, og de '
                    + 'står stadig på grupperne. Slet en gammel session for at frigøre '
                    + 'plads, og dan grupperne igen.';
        }
    } else {
        // Matrixgrupperne får ikke emner fra motoren, men emnekortet kan have
        // matrix-emner fra før (en hentet session, et emne valgt på et
        // matrixkort) under de samme navne. De ryddes, så de gamle emner ikke
        // står på de nye matrixgrupper. En låst matrixgruppe beholder sit emne.
        for (const g of newGroups) g.topic = null;
        for (const g of lockedGroups) g.topic = g.topic || storage.getTopic(g.name, 'M_') || null;
        const lockedHadTopic = lockedGroups.some(g => g.topic);
        const topicResult = saveTopicsOrSettle('M_', finalGroups);
        if (topicResult === 'stale') {
            topicNote = 'Lagerpladsen er fuld, så de gamle emner på matrixgrupperne kunne ikke '
                + 'fjernes, og de står stadig på grupperne. Slet en gammel session '
                + 'for at frigøre plads, og dan matrixgrupperne igen.';
        } else if (topicResult === 'cleared' && lockedHadTopic) {
            // Ikke topicsGone: kun de låste matrixgrupper har mistet deres
            // emne, og stamgruppernes emner er urørte. Så siger de to
            // beskeder hver sin ting og kommer begge.
            topicNote = 'Lagerpladsen er fuld, så emnerne på de låste matrixgrupper kunne ikke '
                + 'gemmes, og de står uden emne. Slet en gammel session for at frigøre plads.';
        }
    }

    state.lastRecording[viewKey] = runRecording;
    // Uden elevernes rækkefølge i kortet og uden emnet: en elev trukket op
    // eller ned i sin egen gruppe (withCardOrder i replay.js) eller et nyt
    // emne på et kort slår ikke afspilningen fra.
    state.lastRecordingFingerprint[viewKey] = runRecording ? groupSetFingerprint(finalGroups) : null;
    if (isMatrix) state.storedMatrixGroups = finalGroups;
    else state.storedStandardGroups = finalGroups;
    setRunStatus(viewKey, marks, input, finalGroups, skipTogether);
    // Nye stamgrupper gør matrixgrupperne forældede; nye matrixgrupper husker,
    // hvilke stamgrupper de blev dannet ud fra.
    state.matrixGroupsStale = !isMatrix;
    state.matrixSourceFingerprint = isMatrix ? matrixOrigins(state.storedStandardGroups, finalGroups,
        input?.matrix?.source === 'homeGroup' ? 'group' : 'topic') : null;
    // Nye stamgrupper: en låst matrixgruppe passer ikke længere og ophæves
    // (Kenneth 7/12 2026). Beskeden kommer efter gemmet nedenfor.
    const unlockedNote = isMatrix ? null
        : unlockedMatrixText(unlockMatrixGroups(state.storedMatrixGroups), { later: true });
    // Afviser browseren skrivningen (fuldt lager), står de nye grupper kun på
    // skærmen, og en genindlæsning henter de forrige frem. Det skal læreren
    // vide; den almene besked fra safeStorageSet siger ikke, hvad der er tabt,
    // og tier derfor her (quiet), så der ikke står to røde beskeder (238).
    // Samme besked-form som gendannelsen (restoreGroups.js) og en hentet
    // session (history.js), der allerede ser på svaret (236).
    if (storage.saveGroupsToStorage({ quiet: true }) === false) {
        storage.notifyGroupsNotSaved(topicsGone
            ? 'De nye grupper står på skærmen uden emner, men kunne ikke gemmes, fordi '
                + 'browserens lagerplads er fuld. Genindlæser du siden, kommer de forrige '
                + 'grupper frem igen, også uden emner. Slet en gammel session eller klasse '
                + 'for at frigøre plads, og dan grupperne igen.'
            : 'De nye grupper står på skærmen, men kunne ikke gemmes, fordi browserens '
                + 'lagerplads er fuld. Genindlæser du siden, kommer de forrige grupper '
                + 'frem igen. Slet en gammel session eller klasse for at frigøre plads, '
                + 'og dan grupperne igen.'
        );
        if (topicNote && !topicsGone) window.notifyError?.(topicNote);
    } else if (topicNote) {
        window.notifyError?.(topicNote);
    }
    if (unlockedNote) window.notifyInfo?.(unlockedNote);
    // Kun denne runde er dannet om. Det andet sæt beholder sit input.
    markClean(viewKey);

    logAnswer(answer, input);
}

/**
 * Noten om låste matrixgrupper med to elever fra samme kilde, eller null.
 * Kilderne er dem, motoren fik (input.matrix.homeGroups, samme emne-
 * stavemåde og samme medlemmer), og de låstes medlemmer er de mødte.
 * Eksporteret for testens skyld.
 */
export function lockedMatrixNote(input) {
    if (!input || !input.matrix || !(input.lockedGroups || []).length) return null;
    const byGroup = input.matrix.source === 'homeGroup';
    const sourceById = matrixSourceById(
        input.matrix.homeGroups.map(h => ({ name: h.id, topic: byGroup ? null : h.topic, members: h.members })),
        byGroup ? 'group' : 'topic',
    );
    const names = lockedMatrixDuplicates(
        input.lockedGroups.map(g => ({ name: g.id, members: g.members })),
        sourceById,
    ).map(groupDisplayName);
    if (!names.length) return null;
    const what = byGroup ? 'samme stamgruppe' : 'samme emne';
    const which = names.length === 1
        ? `Den låste matrixgruppe ${names[0]} har`
        : `De låste matrixgrupper ${names.slice(0, -1).join(', ')} og ${names[names.length - 1]} har`;
    return `${which} to eller flere elever fra ${what}. En låst gruppe dannes ikke om. `
        + 'Lås den op, og dan matrixen igen, hvis den også skal have én fra hver.';
}

/** Gem mærkerne for kørslen, der lige er landet (se runStatusFor). */
function setRunStatus(viewKey, marks, input, groups, skipTogether = []) {
    lastRunStatus[viewKey] = markRaw({
        input: inputFingerprint(input),
        groups: groupSetFingerprint(groups),
        // "Dan grupper uden aftalen": samme aftaler sprunget over, når det
        // nuværende input sammenlignes med kørslens.
        skipTogether: [...skipTogether],
        ...marks,
    });
}

// ─── En hentet kørsel får sine egne noter og mærker tilbage ─────────────────
// Kørselshistorikken (runHistory.js) lægger fordelingen på skærmen i stakken,
// før den skiftes ud. Med den gemmes også det, sidste dannelse sagde
// (noterne og mærkerne ved reglerne), så en hentet kørsel får sine egne
// noter tilbage.
//
// Kun i fanen (ligesom resten af historikken). Om de vises, afgør det samme
// svar som altid (lastRunApplies): passer opskriften ikke længere til
// kørslen (fx efter "Nej, kun grupperne" med en anden opskrift), står der
// intet, og prøvekørslen går i gang.

/** Sidste dannelses noter og mærker, som de står nu (til kørselshistorikken). */
function captureLastRun() {
    const copy = (list) => JSON.parse(JSON.stringify(list || []));
    return {
        notes: { standard: copy(setupNotices.last.standard), matrix: copy(setupNotices.last.matrix) },
        runNo: { ...setupNotices.lastRunNo },
        // Mærkerne er markRaw og skiftes altid ud hele (setRunStatus), så
        // de kan deles uden kopi.
        status: { standard: lastRunStatus.standard, matrix: lastRunStatus.matrix },
    };
}

/** Læg en hentet kørsels noter og mærker tilbage. false, hvis der ingen var. */
function restoreLastRun(saved) {
    if (!saved || !saved.notes) return false;
    for (const view of ['standard', 'matrix']) {
        setupNotices.last[view] = JSON.parse(JSON.stringify(saved.notes[view] || []));
        setupNotices.lastRunNo[view] = saved.runNo?.[view] ?? 0;
        lastRunStatus[view] = saved.status?.[view] || null;
    }
    return true;
}
provideLastRunState({ capture: captureLastRun, restore: restoreLastRun });

/** Opskriftens advarsler lige nu. Sat af hints.js (undgår en import-kreds). */
let recipeHintIds = () => [];

export function provideRecipeHintIds(fn) { recipeHintIds = fn; }

/** Opskriftens advarsler lige nu (tom liste, hvis hints.js ikke kan svare). */
export function currentRecipeHintIds() {
    try { return recipeHintIds(); } catch { return []; }
}

/** Til fejlsøgning og e2e: sidste svars status, og hvor mange forsøg og kerner det brugte. */
function recordStats(answer) {
    if (typeof window !== 'undefined' && window.appDebug) window.appDebug.engineStats = { status: answer.status, ...(answer.stats || {}) };
}

/** Oversigten i udviklerkonsollen (kun under udvikling). */
function logAnswer(answer, input) {
    if (!import.meta.env.DEV) return;
    const label = (r) => `${r.type} på ${r.column}`;
    console.log(`[Gruppemotor] ${answer.status}: ${answer.groups.length} grupper, `
        + `${answer.stats?.attempts ?? '?'} forsøg, ${answer.stats?.seconds ?? '?'} sek., ${answer.stats?.cores ?? 1} kerne(r)`);
    for (const line of answer.rules || []) {
        const rule = input.rules[line.rule];
        const met = line.met === null ? 'ikke målt' : line.met ? 'opfyldt' : 'ikke opfyldt';
        console.log(`  ${rule ? label(rule) : `regel ${line.rule}`}: ${met}`);
    }
}
