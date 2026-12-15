// topics.js: emnerne. Samme emne uanset stavemåde, og hvor mange grupper emnerne kræver.
import { nfc } from './cells.js';
import { plannedNewGroups } from './groups.js';
import { stripMarkBeforeTab, stripBulletSpace, isBulletOnly } from './csv.js';

// ─── Sammenligning af emner ────────────────────────────────────────────────

/**
 * Er to emner ens? Sammenligner på `topicKey` (store/små bogstaver, mellemrum
 * i enderne og tegnformen for å/é er ligegyldige). Tomme er aldrig ens.
 * Brug den overalt, hvor emner sammenlignes, så forskelle i bogstaverne (fx
 * mellem det læreren skrev, og en gendannet session) ikke stille deler emnet i to.
 * NFC gør "Århus" tastet og "Århus" kopieret ud af en PDF på en Mac (a + ring)
 * til ét emne, som i matrix-tællingen.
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
 * stavemåde (fundet her), og motoren sammenligner tegn for tegn. Derfor NFC,
 * så en låst gruppe med "Århus" (a + ring) ikke regnes for at stå uden emne.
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
 * Flet emner ind i klassens emneliste uden hensyn til store og små bogstaver.
 *
 * Klassens egne emner beholder deres plads og stavemåde. Nye kommer bagerst.
 * "Liberalisme" og "liberalisme" er ÉT emne, også når de begge står i
 * `incoming`: emnelisten runder gruppeantallet til et multiplum af antal
 * emner, så et emne for meget giver forkerte gruppestørrelser.
 *
 * Bruges af alle tre veje tilbage (kørselshistorik, gemt session, "Gendan
 * grupper"), så de fletter ens.
 *
 * @returns {string[]} en NY liste
 */
export function mergeClassTopics(classTopics, incoming) {
    const merged = Array.isArray(classTopics) ? [...classTopics] : [];
    // topicKey (også NFC), så "Århus" (a + ring) fra en gendannet session
    // ikke kommer ind ved siden af klassens "Århus" som et emne for meget.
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
 * Emnet med KLASSENS stavemåde, hvis klassen har det. Ellers uændret.
 *
 * Emnevælgeren på gruppekortet er en <select> med klassens emner som
 * valgmuligheder, og den matcher præcist: står der "klima" på gruppen og
 * "Klima" i emnelisten, er vælgeren TOM, selvom gruppen har et emne.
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
 * Begge tal kommer fra plannedNewGroups (groups.js), altså fra motoren selv:
 * det rå antal er motorens tal UDEN emner, det justerede er tallet MED.
 * hints.js forklarer forskellen, og recipe.js (expectedNewGroups) viser det
 * justerede som skøn i opskriften.
 *
 * Motorens regler (spec. 4.4, Kenneths svar 40 og 41): totalen (med de låste)
 * rundes til et multiplum af antal emner (ned ved "én elev ekstra", op ved
 * "én elev mindre"), men kun når alle grupper bagefter holder lærerens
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
 * `minPerTopic` er det lave tal, og `fewTopics` er, hvor mange emner der får det.
 */
export function suggestTopicMultiple({ numberTarget, lockedCount = 0, topicCount }) {
    if (topicCount <= 0 || numberTarget <= 0) return null;
    if (numberTarget % topicCount === 0) return null;
    const nextMultiple = Math.ceil(numberTarget / topicCount) * topicCount;
    const nextNew = Math.max(1, nextMultiple - lockedCount);
    const minPerTopic = Math.floor(numberTarget / topicCount);
    // Så mange emner får det lave tal. Resten (numberTarget % topicCount)
    // får én gruppe mere. 7 grupper og 3 emner: to emner får 2.
    const fewTopics = topicCount - (numberTarget % topicCount);
    return { nextMultiple, nextNew, minPerTopic, fewTopics };
}

// ─── En indsat emneliste ───────────────────────────────────────────────────

// Listetegnene står i csv.js (stripMarkBeforeTab og stripBulletSpace), så
// klasselisten og emnelisten genkender de samme tegn.

/**
 * Del en indsat tekst op i emner: ét pr. linje (forslag 306). Tabulator
 * tæller også som skillelinje (en række kopieret fra Excel), MEN et listetegn
 * eller et listenummer foran en tabulator er kun listens opstilling: Word
 * kopierer en punktliste som "•\tKlima" og en nummereret liste som
 * "1.\tKlima". Uden dette blev "•", "1." og "2." selv til emner, og et emne
 * for meget giver forkerte gruppestørrelser. Et punkttegn med mellemrum
 * ("• Klima", "- Klima") fjernes også, men ikke et tal med mellemrum: "2.
 * verdenskrig" er et emne. Tomme stykker springes over.
 *
 * @param {string} text den indsatte tekst
 * @returns {string[]} emnerne i rækkefølge (dubletter fjernes ikke her)
 */
export function splitTopicList(text) {
    const out = [];
    for (const line of String(text ?? '').split(/\r\n|\r|\n/)) {
        for (const cell of stripMarkBeforeTab(line).split('\t')) {
            const topic = stripBulletSpace(cell).trim();
            // Et stykke, der kun er et listetegn (fx en tom punktlinje), er intet emne.
            if (topic && !isBulletOnly(topic)) out.push(topic);
        }
    }
    return out;
}

/**
 * Følger emnerne Opdel? (413., Kenneths ja 15/12 2026.) Motoren giver en ny
 * gruppe sine elevers Opdel-værdi som emne, når værdien står på emnelisten
 * (`splitTopic` i motor/engine/topics.js). Så får emnerne IKKE lige mange
 * grupper: det afgør eleverne. Beskederne om "lige mange grupper pr. emne"
 * tier derfor, når mindst ét emne står som værdi i en Opdel-kolonne.
 *
 * @param {object} cls  klassen (rules, data, topics)
 * @returns {boolean}
 */
export function topicsFollowSplit(cls) {
    const topics = (cls?.topics || []).map(topicKey).filter(Boolean);
    if (!topics.length) return false;
    const columns = (cls?.rules || []).filter(r => r?.type === 'aggregate' && r.column).map(r => r.column);
    if (!columns.length) return false;
    const wanted = new Set(topics);
    return (cls.data || []).some(row => columns.some(col => wanted.has(topicKey(row?.[col]))));
}
