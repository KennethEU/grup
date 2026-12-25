// setupNotices.js: bemærkninger om opsætningen står i gruppeopskriften.
//
// Det meste, gruppedannelsen fortæller, handler om klassen og reglerne
// ('Fordel på "Køn" kan ikke gå helt op …', "Matrix begrænses af emnet …").
// Som beskeder (toasts) ville de komme ved hvert tryk på Dan grupper. Derfor
// står de i stakken under opskriftens linjer sammen med de andre advarsler
// (lastRunHints i hints.js) og tælles med i bjælkens "N advarsler". De står
// der, mens det, der skal dannes, er det samme som sidst (lastRunApplies i
// engineRun.js).
//
// Hukommelsen er kun i fanen. Den ryddes ved klasseskift (classMemory.js) og
// ved en genindlæsning: tomt er præcis det, læreren ville have efter F5.
//
// En kørsel ad gangen: bemærkningerne samles i en kladde og bliver først til
// "sidste dannelse", når resultatet lander (commitRun). Stoppes kørslen eller
// fejler den, står grupperne og dermed bemærkningerne uændret.

import { reactive } from 'vue';

export const setupNotices = reactive({
    /**
     * Alt, sidste gruppedannelse havde at sige om opsætningen, pr. visning:
     * [{ text, type }]. Står i opskriftens stak (lastRunHints i hints.js).
     */
    last: { standard: [], matrix: [] },
    /**
     * Kørslens nummer pr. visning, talt op ved hver commitRun. Indgår i
     * stakkens id'er, så en note, læreren har lukket med krydset, kommer
     * igen ved næste dannelse, også når teksten er den samme.
     */
    lastRunNo: { standard: 0, matrix: 0 },
    // Om noterne gælder endnu, afgør lastRunApplies i engineRun.js ud fra
    // motorens input.
});

let pendingView = 'standard';

// Tælleren bag lastRunNo. Går kun opad, også over klasseskift og når en
// hentet kørsel får sit gamle nummer tilbage. Så deler to kørsler aldrig et
// nummer, og et lukket kryds rammer aldrig en anden kørsel.
let runCounter = 0;

const seen = new Set();   // `${type}\u0000${text}`, kun varsler (announceOnce)
let pending = null;       // kladden for den kørsel, der er i gang

const keyOf = (text, type) => `${type}\u0000${text}`;

/** En gruppedannelse går i gang: saml bemærkningerne i en kladde. */
export function beginRun(view = 'standard') {
    pending = [];
    pendingView = view === 'matrix' ? 'matrix' : 'standard';
}

/** Resultatet er landet: kladden bliver "sidste dannelse". */
export function commitRun() {
    setupNotices.last[pendingView] = pending || [];
    setupNotices.lastRunNo[pendingView] = ++runCounter;
    pending = null;
}

/**
 * En bemærkning om opsætningen: den lægges i kladden (eller, uden en kørsel i
 * gang, direkte i "sidste dannelse"). Samme tekst står der kun én gang.
 * `type` er 'info' (blå) eller 'error' (rød: reglerne kan ikke opfyldes).
 */
export function announce(text, type = 'info', keys = null, result = false, unavoidable = false) {
    const list = pending || setupNotices.last[pendingView];
    const same = list.find(n => n.text === text && n.type === type);
    if (same) {
        if (result) same.result = true;
        // Samme tekst to gange (fx samme regel sat ind to gange i opskriften):
        // den står kun én gang, men husker begge sagers nøgler. Ellers står
        // motorens røde varsel om regel nummer to i opskriften ved siden af
        // resultatet.
        if (keys && keys.length) same.keys = [...new Set([...(same.keys || []), ...keys])];
        return;
    }
    // `keys`: motorens nøgler for "samme sag" (noteKeys i engineAnswer.js),
    // så opskriften kan skjule motorens varsel om en sag, sidste dannelse
    // allerede har resultatet af.
    const note = keys && keys.length ? { text, type, keys } : { text, type };
    // `result`: noten handler om netop de grupper, kørslen gav ("2 par ender i
    // samme gruppe (Gruppe 3)"), ikke om opsætningen. Se forgetRunResults().
    if (result) note.result = true;
    // `unavoidable`: motoren siger selv, at det ikke kunne undgås, og noten
    // handler om én regel (ruleAnchorFor i engineAnswer.js). Står i stakken,
    // men tæller ikke i bjælkens "1 advarsel" (countsAsWarning i recipe.js).
    if (unavoidable) note.unavoidable = true;
    list.push(note);
}

/**
 * Hele fordelingen er skiftet ud uden en ny kørsel: en gemt session
 * gendannet, grupper sat ind fra en liste (Gendan grupper) eller hentet fra
 * en anden fane. En tidligere kørsel fra kørselshistorikken får sine egne
 * noter tilbage i stedet (restoreLastRun i engineRun.js). Kun et snapshot
 * uden noter falder tilbage hertil.
 *
 * Noterne om resultatet ("2 par ender i samme gruppe (Gruppe 3)") handler så
 * om grupper, der ikke står på skærmen længere, og fjernes. Noterne om
 * opsætningen gælder stadig og bliver stående. En flytning i hånden sletter
 * dem ikke, men shownLastNotes (engineRun.js) skjuler dem, til eleven er
 * flyttet tilbage.
 *
 * @param {string[]} views  de visninger, hvis grupper er skiftet ud
 */
export function forgetRunResults(views = ['standard', 'matrix']) {
    for (const view of views) {
        const list = setupNotices.last[view] || [];
        if (list.some(n => n.result)) setupNotices.last[view] = list.filter(n => !n.result);
    }
}

/**
 * Vis beskeden, hvis den er ny, ellers ingenting. Til et varsel før
 * kørslen ("Der kan gå op mod et halvt minut …"), ikke en bemærkning om
 * resultatet: i "Sidste dannelse" ville det stå efter en kørsel, der allerede
 * er færdig. Det er derfor stadig en besked, men kun én gang pr. klasse: på
 * et stort hold kommer varslet ellers ved hvert eneste tryk.
 */
export function announceOnce(text, type = 'info') {
    const key = keyOf(text, type);
    if (seen.has(key)) return;
    seen.add(key);
    if (type === 'error') window.notifyError?.(text);
    else window.notifyInfo?.(text);
}

/** Klasseskift: den nye klasse har ikke set noget endnu. */
export function clearSetupNotices() {
    seen.clear();
    pending = null;
    setupNotices.last = { standard: [], matrix: [] };
    // lastRunNo nulstilles ikke: et id fra den forrige klasse må ikke kunne
    // genbruges af den nye klasses første kørsel (lukket med krydset).
}
