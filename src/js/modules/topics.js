// topics.js — emnerne: samme emne uanset stavemåde, og hvor mange grupper emnerne kræver.
// (Delt ud af utils.js 30/11 2026. Al kode er flyttet uændret.)
import { nfc } from './cells.js';
import { plannedNewGroups } from './groups.js';

// ─── Sammenligning af emner ────────────────────────────────────────────────

/**
 * Er to emner ens? Sammenligner på `topicKey` (store/små bogstaver, mellemrum
 * i enderne og tegnformen for å/é er ligegyldige). Tomme er aldrig ens.
 * Brug den overalt, hvor emner sammenlignes, så forskelle i bogstaverne (fx
 * mellem det læreren skrev, og en gendannet session) ikke stille deler emnet i to.
 *
 * Før 13/11 2026 uden NFC: "Århus" tastet og "Århus" kopieret ud af en PDF
 * på en Mac (a + ring) var to emner her, men ét i matrix-tællingen (topicKey).
 */
export function eqTopic(a, b) {
    if (!a || !b) return false;
    const key = topicKey(a);
    return key !== '' && key === topicKey(b);
}

/**
 * Nøglen, to emner sammenlignes på: uden mellemrum i enderne, uden forskel på
 * store og små bogstaver og med ens tegn for é/å (NFC). Bruges, hvor emner
 * skal TÆLLES sammen (matrix-kilderne i buildEngineInput og fullMatrixInfo).
 */
export function topicKey(topic) {
    return nfc(String(topic ?? '').trim()).toLowerCase();
}

/**
 * Find `topic`s plads i `classTopics` efter `topicKey` (uden hensyn til
 * store/små bogstaver, mellemrum i enderne og tegnformen for å/é). Svarer -1,
 * hvis det ikke findes, eller emnet er tomt.
 *
 * Vigtigt for motoren: buildEngineInput sender en låst gruppes emne i KLASSENS
 * stavemåde (fundet her), og motoren sammenligner tegn for tegn. Uden NFC her
 * blev en låst gruppe med "Århus" (a + ring) regnet for at stå uden emne og
 * fik et nyt, selv om klassen havde "Århus".
 */
export function findTopicIndex(classTopics, topic) {
    if (!topic || !Array.isArray(classTopics)) return -1;
    const needle = topicKey(topic);
    if (!needle) return -1;
    for (let i = 0; i < classTopics.length; i++) {
        if (topicKey(classTopics[i] || '') === needle) return i;
    }
    return -1;
}

/**
 * Flet emner ind i klassens emneliste — uden hensyn til store og små bogstaver.
 *
 * Klassens egne emner beholder deres plads og stavemåde; nye kommer bagerst.
 * "Liberalisme" og "liberalisme" er ÉT emne, også når de begge står i
 * `incoming`: emnelisten runder gruppeantallet til et multiplum af antal
 * emner, så et emne for meget giver forkerte gruppestørrelser.
 *
 * Bruges af alle tre veje tilbage (kørselshistorik, gemt session, "Gendan
 * grupper"). De havde hver sin kopi, og kun den ene huskede de emner, den
 * selv lagde til.
 *
 * @returns {string[]} en NY liste
 */
export function mergeClassTopics(classTopics, incoming) {
    const merged = Array.isArray(classTopics) ? [...classTopics] : [];
    // topicKey (også NFC): ellers kom "Århus" (a + ring) fra en gendannet
    // session ind ved siden af klassens "Århus" — et emne for meget, og
    // gruppeantallet rundes til et forkert multiplum.
    const seen = new Set(merged.map(t => topicKey(t)));
    (incoming || []).forEach(t => {
        const trimmed = nfc(String(t ?? '').trim());
        const key = topicKey(trimmed);
        if (!trimmed || seen.has(key)) return;
        seen.add(key);
        merged.push(trimmed);
    });
    return merged;
}

/**
 * Emnet med KLASSENS stavemåde, hvis klassen har det — ellers uændret.
 *
 * Emnevælgeren på gruppekortet er en <select> med klassens emner som
 * valgmuligheder, og den matcher præcist: stod der "klima" på gruppen og
 * "Klima" i emnelisten, var vælgeren TOM, selvom gruppen havde et emne.
 */
export function classTopicSpelling(classTopics, topic) {
    const i = findTopicIndex(classTopics, topic);
    return i === -1 ? topic : classTopics[i];
}

/**
 * Hvad emnerne gør ved antallet af grupper, når læreren har valgt en
 * størrelse. Returnerer null, når der intet er at regne på (ingen emner eller
 * elever).
 *
 * Begge tal kommer fra plannedNewGroups ovenfor — altså fra motoren selv:
 * det rå antal er motorens tal UDEN emner, det justerede er tallet MED.
 * hints.js forklarer forskellen, og recipe.js (expectedNewGroups) viser det
 * justerede som skøn i opskriften.
 *
 * Motorens regler (spec. 4.4, Kenneths svar 40 og 41): totalen (med de låste)
 * rundes til et multiplum af antal emner — ned ved "én elev ekstra", op ved
 * "én elev mindre" — men kun når alle grupper bagefter holder lærerens
 * størrelse. Én undtagelse: giver "én elev mindre" færre grupper end emner,
 * får hvert emne alligevel én gruppe. Ved "én elev ekstra" bliver størrelsen
 * stående, og motoren skriver selv, at et emne ingen gruppe får.
 *
 * Ind:
 *   mode          'size' | 'number'
 *   sizeNum       ønsket gruppestørrelse (kun størrelses-tilstand)
 *   sizeMod       '+' | '-'                 (kun størrelses-tilstand)
 *   numberTarget  grupper i alt, låste iberegnet (kun antals-tilstand)
 *   studentCount  frie elever: uden låste grupper og uden fraværende
 *   poolSizes     de frie elever pr. Opdel-pulje (udeladt: én pulje)
 *   lockedCount   antal låste grupper
 *   topicCount    antal emner på klassen
 *
 * Ud: null, eller
 *   { naiveNew, adjustedNew,
 *     naiveTotal, adjustedTotal,
 *     naiveSizes, adjustedSizes,           (de nye gruppers størrelser)
 *     direction:  'up' | 'down' | 'none',
 *     didAdjust:  boolean }
 *   hvor *Total = *New + lockedCount.
 */
export function computeTopicAdjustedTarget({
    mode,
    sizeNum = 0,
    sizeMod = '',
    numberTarget = 0,
    studentCount = 0,
    poolSizes = null,
    lockedCount = 0,
    topicCount = 0,
}) {
    if (topicCount <= 0 || studentCount <= 0) return null;
    const common = {
        mode,
        target: mode === 'number' ? numberTarget : sizeNum,
        mod: sizeMod,
        poolSizes: Array.isArray(poolSizes) && poolSizes.length ? poolSizes : [studentCount],
        lockedCount,
    };
    const naive = plannedNewGroups({ ...common, topicCount: 0 });
    const adjusted = plannedNewGroups({ ...common, topicCount });
    if (!naive || !adjusted) return null;

    const naiveTotal = naive.newGroups + lockedCount;
    const adjustedTotal = adjusted.newGroups + lockedCount;
    let direction = 'none';
    if (adjustedTotal > naiveTotal) direction = 'up';
    else if (adjustedTotal < naiveTotal) direction = 'down';

    return {
        naiveNew: naive.newGroups,
        adjustedNew: adjusted.newGroups,
        naiveTotal,
        adjustedTotal,
        naiveSizes: naive.sizes,
        adjustedSizes: adjusted.sizes,
        direction,
        didAdjust: naiveTotal !== adjustedTotal,
    };
}

/**
 * Foreslå det næste multiplum af antallet af emner over lærerens valgte antal
 * grupper. Bruges ved "Antal grupper", når tallet ikke går op i antallet af
 * emner, så hvert emne får lige mange grupper.
 *
 * Svarer null, hvis numberTarget allerede er et multiplum, eller tallene er ugyldige.
 */
export function suggestTopicMultiple({ numberTarget, lockedCount = 0, topicCount }) {
    if (topicCount <= 0 || numberTarget <= 0) return null;
    if (numberTarget % topicCount === 0) return null;
    const nextMultiple = Math.ceil(numberTarget / topicCount) * topicCount;
    const nextNew = Math.max(1, nextMultiple - lockedCount);
    const minPerTopic = Math.floor(numberTarget / topicCount);
    return { nextMultiple, nextNew, minPerTopic };
}
