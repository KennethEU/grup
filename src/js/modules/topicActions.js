// topicActions.js: klassens emner. Tilføj, fjern og ryd (bruges af
// opskriftens emne-ord, RecipeTopics.vue). Emnerne fordeles på grupperne,
// når de dannes.
import { reactiveState } from './reactiveState.js';
import { autoSave } from './classActions.js';
import { clearTopics, saveTopic, saveGroupsToStorage } from './storage.js';
import { eqTopic, mergeClassTopics, classTopicSpelling } from './topics.js';
import { nfc } from './cells.js';

/** Opret emne-listen på klassen, når den mangler. */
export function ensureTopicsArray() {
    if (reactiveState.currentClass && !Array.isArray(reactiveState.currentClass.topics)) {
        reactiveState.currentClass.topics = [];
    }
}

/**
 * Tilføj et emne. Findes det allerede (uanset store/små bogstaver), sker der
 * intet. Returnerer true, når emnet blev tilføjet.
 */
export function addClassTopic(text) {
    if (!reactiveState.currentClass) return false;
    ensureTopicsArray();
    // NFC: et emne kopieret ud af en PDF på en Mac (å som a + ring) gemmes
    // som det, et dansk tastatur skriver, ligesom cellerne (normalizeCellText).
    const v = nfc(String(text || '').trim());
    if (!v) return false;
    const topics = reactiveState.currentClass.topics;
    // eqTopic, ikke t.toLowerCase(): et tal i listen (kun muligt fra en
    // håndredigeret backup) ville få sammenligningen til at kaste.
    if (topics.some(t => eqTopic(t, v))) return false;
    topics.push(v);
    // Står emnet allerede på et kort som "EU", og skrives det her som "eu",
    // får kortet listens stavemåde nu, og ikke først, når klassen åbnes igen
    // (628. gennemsyn).
    alignGroupTopics(topics);
    autoSave();
    return true;
}

/**
 * En stamgruppe, hvis emne er samme emne som et i `topics` med en anden
 * stavemåde, får listens. Emnekortet skrives FØRST (saveTopic). Lykkes det
 * ikke, står gruppen, som den stod.
 *
 * @returns {{ changed: boolean, allSaved: boolean }}
 */
function alignGroupTopics(topics) {
    let changed = false;
    let allSaved = true;
    for (const g of reactiveState.storedStandardGroups || []) {
        if (!g || typeof g.topic !== 'string' || !g.topic) continue;
        const spelled = String(classTopicSpelling(topics, g.topic));
        if (spelled === g.topic) continue;
        if (saveTopic(g.name, spelled, 'S_') === false) { allSaved = false; continue; }
        g.topic = spelled;
        changed = true;
    }
    if (changed) saveGroupsToStorage();
    return { changed, allSaved };
}

/**
 * Oprydning, når klassen åbnes: klassens emneliste uden dubletter, og
 * stamgruppernes emner med listens stavemåde.
 *
 * Motoren tæller emnerne, som listen står (buildEngineInput), og sammenligner
 * tegn for tegn. "Århus" tastet og "Århus" kopieret ud af en PDF på en Mac
 * (å som a + ring), eller "EU" og "eu" fra en håndrettet backup, ville være
 * to emner, og gruppeantallet ville blive rundet til et multiplum af ét emne
 * for meget.
 *
 * Hvad den gør:
 *   1. Listen flettes med sig selv (mergeClassTopics): første stavemåde
 *      vinder, alt gemmes i NFC, tomme og dubletter falder væk. Intet emne
 *      forsvinder, kun en anden stavemåde af et emne, der står der i forvejen.
 *   2. En stamgruppe, hvis emne er samme emne med en anden stavemåde, får
 *      listens (alignGroupTopics). Ellers ville en låst gruppe have et
 *      emne, listen ikke har.
 *
 * Idempotent: på en klasse i orden ændres intet, og der skrives ingenting.
 * Klassen selv gemmes af selectClass' autoSave (kun hvis noget er ændret).
 * Matrixgruppernes emner hører ikke til listen og røres ikke.
 *
 * @returns {boolean} true, hvis noget blev rettet
 */
export function tidyClassTopics() {
    const cls = reactiveState.currentClass;
    if (!cls || !Array.isArray(cls.topics)) return false;
    const tidy = mergeClassTopics([], cls.topics);
    // Grupperne FØRST, mod den ryddede liste. Kan en gruppes emne ikke
    // skrives (fuldt lager), beholdes listen, som den var, så gruppens
    // stavemåde stadig står på listen. Næste åbning prøver igen.
    const { changed: groupsChanged, allSaved } = alignGroupTopics(tidy);
    let listChanged = false;
    if (allSaved && (tidy.length !== cls.topics.length || tidy.some((t, i) => t !== cls.topics[i]))) {
        cls.topics = tidy;
        listChanged = true;
    }
    return groupsChanged || listChanged;
}

export function removeClassTopic(index) {
    const topics = reactiveState.currentClass?.topics;
    if (!Array.isArray(topics) || index < 0 || index >= topics.length) return;
    const [removed] = topics.splice(index, 1);
    autoSave();
    // Fjernes det sidste emne, ryddes gruppernes emner med det samme, så
    // gruppekortene holder op med at vise emner, uden at der skal dannes nye grupper.
    if (topics.length === 0) { wipeGroupTopics(); return; }
    // Ellers kun på de grupper, der har netop det emne. Før var vælgeren på
    // kortet tom, men emnet stod stadig på Vis for klassen og udskriften
    // (628. gennemsyn). Emnekortet skrives først, som i alignGroupTopics.
    let changed = false;
    for (const g of reactiveState.storedStandardGroups || []) {
        if (!g || !eqTopic(g.topic, removed)) continue;
        if (saveTopic(g.name, null, 'S_') === false) continue;
        g.topic = null;
        changed = true;
    }
    if (changed) saveGroupsToStorage();
}

export function clearClassTopics() {
    if (!reactiveState.currentClass) return;
    reactiveState.currentClass.topics = [];
    autoSave();
    wipeGroupTopics();
}

// Ryd gruppernes emner. clearTopics() rydder emnekortet, grupperne i
// hukommelsen og de gemte grupper i ét hug.
//
// Hentes en gemt session bagefter, kommer dens emner med tilbage i klassens
// liste og grupperne. Det er bevidst: en session har sin egen emneopsætning.
//
// Svaret SKAL ses på. clearTopics() rører ikke grupperne, hvis emnekortet
// ikke kunne skrives (fuld lagerplads, Safari i privat browsing). Så står
// listen tom, mens gruppekortene stadig bærer emnerne. Beskeden gives kun,
// når grupperne faktisk HAR emner tilbage.
function wipeGroupTopics() {
    if (clearTopics('S_') !== false) return;
    if (!(reactiveState.storedStandardGroups || []).some(g => g && g.topic)) return;
    window.notifyError?.(
        'Emnerne er fjernet fra listen, men grupperne har stadig deres emne på. '
        + 'Browserens lagerplads er fuld. Emnerne forsvinder fra grupperne, næste '
        + 'gang du danner grupper. Slet en gammel session eller klasse for at frigøre plads.'
    );
}
