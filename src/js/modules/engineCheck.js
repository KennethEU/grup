// engineCheck.js: motoren tjekker opsætningen i en tråd for sig,
// hver gang opskriften ændres, så advarslerne står klar, før læreren trykker Dan grupper.

import { ref, computed, watch } from 'vue';
import { state } from './state.js';
import { checkForNewBuild, honestAboutSaving, NEW_BUILD_MESSAGE } from './newBuild.js';
import { unreadableMessage, APP_OWNED_CODES } from './engineAnswer.js';
import { currentEngineInput, defaultWorker } from './engineInput.js';
import { outsideScalePlain } from './columnOrders.js';

// check() kører i sin egen, vedvarende tråd (engine-worker.js), ikke på
// siden (se forklaringen øverst i engine-worker.js). Hver gang det input, appen
// ville sende, ændrer sig, sendes det dertil. Svaret lander i checkAnswer.
// Under 1 ms selv for 286 elever, så svaret er der et øjeblik efter.
const checkAnswer = ref(null);   // { id, input, answer }

let checkWorker = null;

let checkSeq = 0;

// Der er lagt en ny udgave op, og tråd-filen findes ikke længere. En fane,
// der blev åbnet før en deploy uden en åben klasse, har aldrig startet
// tjek-tråden, og den gamle tråd-fil er slettet (rsync --delete). Så kommer
// én besked om at genindlæse, og ingen nye forsøg. Ellers ville opskriften se
// "ren" ud uden motorens advarsler. Er der ikke en ny udgave (fx et kort
// netværksudfald), prøves der igen. Tjekket står bag alle motorens
// advarsler, så det må ikke give op af sig selv.
let checkWorkerGone = false;

// Fejler tråden af en anden grund end en ny udgave, prøves der igen af sig
// selv efter 2, 4 og 8 sekunder. En lærer, der bare kigger, rører intet, så
// tjekket må ikke vente på næste ændring. Derefter prøves der ved næste ændring.
export const CHECK_RETRY_MS = 2000;

export const CHECK_MAX_RETRIES = 3;

let checkRetries = 0;      // nye forsøg i træk uden et svar imellem

let checkRetryTimer = null;

function scheduleCheckRetry() {
    if (checkWorkerGone || checkRetryTimer || checkRetries >= CHECK_MAX_RETRIES) return;
    const delay = CHECK_RETRY_MS * 2 ** checkRetries;
    checkRetries++;
    checkRetryTimer = setTimeout(() => {
        checkRetryTimer = null;
        if (checkWorkerGone) return;
        sendCheck(checkKey.value);
    }, delay);
}

/** Tjek-tråden fejlede: er det, fordi en ny udgave er lagt op? Ellers et nyt forsøg. */
function onCheckWorkerFailed() {
    const check = checkForNewBuild();
    // Ingen bygget udgave at sammenligne med (udvikling): bare prøv igen.
    if (!check) { scheduleCheckRetry(); return; }
    check.then((isNew) => {
        if (checkWorkerGone) return;
        if (!isNew) { scheduleCheckRetry(); return; }
        checkWorkerGone = true;
        clearTimeout(checkRetryTimer);
        checkRetryTimer = null;
        window.notifyError?.(honestAboutSaving(NEW_BUILD_MESSAGE));
    });
}

function ensureCheckWorker() {
    if (checkWorker || checkWorkerGone || typeof Worker === 'undefined') return checkWorker;
    try {
        checkWorker = defaultWorker();
        checkWorker.onmessage = (e) => {
            const m = e.data || {};
            if (m.type !== 'checked') return;
            checkRetries = 0;   // tråden virker
            if (m.id === checkSeq) checkAnswer.value = { ...pendingCheck, answer: m.answer };
        };
        checkWorker.onerror = (e) => {
            console.error('[Gruppemotor] check()-tråden fejlede:', e && e.message ? e.message : e);
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            try { checkWorker.terminate(); } catch { /* væk i forvejen */ }
            checkWorker = null;
            checkAnswer.value = null;
            onCheckWorkerFailed();
        };
        // Et svar, der ikke kunne pakkes ud. Tråden lever videre. Hellere
        // ingen advarsler end gamle, og et nyt forsøg.
        checkWorker.onmessageerror = () => {
            console.error('[Gruppemotor] check()-trådens svar kunne ikke læses.');
            checkAnswer.value = null;
            scheduleCheckRetry();
        };
    } catch (e) {
        console.error('[Gruppemotor] check() kunne ikke startes:', e);
        checkWorker = null;
    }
    return checkWorker;
}

let pendingCheck = null;

// Eksporteret: prøvekørslen (trialRun.js) regner på præcis samme input.
export const checkInput = computed(() => currentEngineInput(state.activeView === 'matrix'));

// Klassens filnavn er en del af nøglen. En kopi af en klasse (fx en backup
// lagt ind som ny klasse) har de samme elev-id'er og dermed samme input.
// Uden filnavnet ville skiftet til kopien ikke sende noget, og opskriften
// ville stå uden motorens advarsler.
//
// Værdierne uden for skalaen (Ranger, 430. gennemsyn) kommer også med som
// tredje led, når der er nogen: de ændrer ikke input, men hvilke af motorens
// noter der vises (outsideScalePlain i columnOrders.js). sendCheck læser kun
// andet led.
const checkKey = computed(() => {
    if (!checkInput.value) return '';
    const key = [state.currentClass?.filename ?? null, checkInput.value];
    const outside = outsideScalePlain(checkInput.value);
    if (outside) key.push(outside);
    return JSON.stringify(key);
});

/** Send opskriften, som den står nu, til tjek-tråden. Fra watch'en og fra et nyt forsøg. */
function sendCheck(key) {
    if (!key) { checkAnswer.value = null; return; }
    const worker = ensureCheckWorker();
    if (!worker) return;
    // Klassen og visningen kommer med, så et svar om én klasse aldrig vises
    // i en anden (læreren skifter klasse, før svaret er der).
    pendingCheck = { id: ++checkSeq, input: checkInput.value, filename: state.currentClass?.filename ?? null, isMatrix: state.activeView === 'matrix' };
    try {
        worker.postMessage({ type: 'check', id: checkSeq, input: JSON.parse(key)[1] });
    } catch (e) {
        console.error('[Gruppemotor] check() kunne ikke sendes:', e);
    }
}
watch(checkKey, sendCheck, { immediate: true });

/**
 * Motorens beskeder om opsætningen lige nu, eller null (intet at tjekke,
 * svaret er ikke kommet endnu, eller check() fejlede). Er opskriften lige
 * ændret, står det forrige svar, til det nye er der (et øjeblik).
 *
 * Svar: { input, status, messages }, beskederne uden APP_OWNED_CODES.
 */
export const engineCheck = computed(() => {
    if (!checkInput.value) return null;
    const got = checkAnswer.value;
    if (!got || got.filename !== (state.currentClass?.filename ?? null) || got.isMatrix !== (state.activeView === 'matrix')) return null;
    const answer = got.answer;
    // "unsupported" (fx "invalid-input": en størrelse uden for 1 til 999):
    // ingen advarsler her. Trykker læreren Dan grupper, siger motoren, hvad
    // der skal rettes.
    if (!answer || answer.status === 'error' || answer.status === 'unsupported' || !Array.isArray(answer.messages)) return null;
    // En besked, der ikke kan læses, ville kaste i hints.js (inde i en
    // computed) og give det røde fejlbanner ved hver ændring af opskriften.
    // Så hellere ingen advarsler før kørslen. Dan grupper siger stadig fra.
    if (answer.messages.some(unreadableMessage)) {
        console.error('[Gruppemotor] check() svarede med en besked, der ikke kunne læses.');
        return null;
    }
    return {
        input: got.input,
        status: answer.status,
        messages: answer.messages.filter(m => !APP_OWNED_CODES.has(m.code)),
    };
});
