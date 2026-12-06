// topicSettle.js: skriv gruppernes emner, og lad grupperne have det, der
// FAKTISK står i lageret, også når lageret er fuldt.
//
// Emnekortet (grupdk_topics_<fil>) er den kilde, næsten alt læser emnerne
// fra: matrix-rundens kilder, eksporten, Vis for klassen, udskriften, en
// genindlæsning (hydrateGroupTopics) og en session, der gemmes bagefter.
// Kan det nye kort ikke skrives, står det FORRIGE kort tilbage med de samme
// gruppenavne. Grupperne må derfor ikke beholde emner, lageret ikke har.
//
// Reglen: prøv det nye kort. Går det ikke, så fjern de gamle emner i stedet
// (en MINDRE skrivning, som plejer at gå). Går heller ikke det, får grupperne
// emnerne fra lageret. Kalderen vælger beskeden ud fra svaret. Bruges af
// landingen (engineRun.js), Hent session (history.js) og Gendan grupper
// (restoreGroups.js).
//
// Skrivningerne her er tavse (quiet): alle tre kaldere siger selv, hvad der
// er sket med emnerne ('cleared' eller 'stale'). Ellers stod den almene
// "lagerplads er fuld" ved siden af, så Dan grupper med emner og fuldt lager
// gav tre røde beskeder (målt 5/12 2026, 238). Svaret 'cleared' uden besked
// betyder, at grupperne alligevel ikke skulle have emner, så intet er tabt.
import { replaceTopicsForPrefix, hydrateGroupTopics } from './storage.js';

/**
 * @param {'S_'|'M_'} prefix stamgrupper eller matrix
 * @param {Array<{name: string, topic?: string|null}>} groups grupperne med de
 *   emner, de SKAL have. Rettes på stedet, hvis emnerne ikke kunne gemmes.
 * @returns {'saved'|'cleared'|'stale'}
 *   'saved'   emnerne er gemt, som grupperne har dem
 *   'cleared' de kunne ikke gemmes, og grupperne står nu uden emne, ligesom i lageret
 *   'stale'   heller ikke det gik, og grupperne har emnerne fra lageret (de forrige)
 */
export function saveTopicsOrSettle(prefix, groups) {
    const list = Array.isArray(groups) ? groups : [];
    if (replaceTopicsForPrefix(prefix, list, { quiet: true }) !== false) return 'saved';
    if (replaceTopicsForPrefix(prefix, [], { quiet: true }) !== false) {
        list.forEach(g => { if (g) g.topic = null; });
        return 'cleared';
    }
    hydrateGroupTopics(list, prefix);
    // Er kortet ulæseligt, læses det som tomt. Så står grupperne reelt uden
    // emne, og beskeden må ikke tale om "de forrige emner".
    return list.some(g => g && g.topic) ? 'stale' : 'cleared';
}
