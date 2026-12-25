// engineAnswer.js: motorens svar. Om det holder kontrakten, og hvordan
// beskederne i det vises, sorteres og slås sammen.

import { toRaw } from 'vue';
import { ROW_ID } from './students.js';
import { onlyOutsideScale, outsideScaleOf } from './columnOrders.js';
import { joinNames, namesText } from './nameList.js';
import { studentsKey } from '../../../motor/engine/message-key.js';

/**
 * Kan en besked fra motoren ikke læses? Beskederne læses af issueKey
 * (`values` og `students` lægges sammen med join), fillMessageText og
 * hints.js. En besked, der ikke er et objekt, eller hvis lister ikke er
 * lister, ville kaste dér. Bruges både på svaret (contractProblem) og på
 * check() (engineCheck).
 */
export function unreadableMessage(m) {
    return !m || typeof m !== 'object'
        || (m.students != null && !Array.isArray(m.students))
        || (m.values != null && !Array.isArray(m.values));
}

/**
 * Bryder svaret kontrakten? Svarer en kort dansk forklaring, eller null.
 * Kun "ok"- og "stopped"-svar med grupper tjekkes (kontraktens afsnit 3.3).
 */
export function contractProblem(input, answer) {
    if (!answer || typeof answer !== 'object') return 'svaret var tomt';
    if (!['ok', 'impossible', 'unsupported', 'error', 'stopped'].includes(answer.status)) return 'svaret havde ingen gyldig status';
    // "stopped" uden en hel deling er gyldigt (kontraktens afsnit 5).
    if (answer.status === 'stopped' && answer.groups == null) return null;
    // Beskederne læses ved "ok", "stopped" og "impossible" (landAnswer og
    // showImpossible). En besked, der ikke er et objekt, eller hvis elever ikke
    // er en liste, ville kaste dér, og ved "impossible" efter at overlayet er
    // slukket. Så hellere en kontrakt-grund med en læsbar besked.
    if (answer.status !== 'error' && answer.status !== 'unsupported' && answer.messages != null) {
        if (!Array.isArray(answer.messages) || answer.messages.some(unreadableMessage)) {
            return 'svaret havde en besked, der ikke kunne læses';
        }
    }
    if (answer.status !== 'ok' && answer.status !== 'stopped') return null;
    if (!Array.isArray(answer.groups) || answer.groups.length === 0) return 'svaret havde ingen grupper';
    const expected = new Set(input.students.map(s => s[ROW_ID]));
    const seen = new Set();
    for (const g of answer.groups) {
        const members = g && Array.isArray(g.members) ? g.members : null;
        if (!members || members.length === 0) return 'svaret havde en tom gruppe';
        for (const id of members) {
            if (!expected.has(id)) return 'svaret nævnte en ukendt elev';
            if (seen.has(id)) return 'en elev stod i to grupper';
            seen.add(id);
        }
    }
    if (seen.size !== expected.size) return 'en elev manglede i grupperne';
    // Én linje pr. regel i input (afsnit 3.5): mærkerne i opskriften læses
    // herfra, og et skævt svar må ikke kaste, efter at grupperne er skrevet.
    // Præcis én linje pr. regel: en tom liste, to linjer for samme regel eller
    // ingen liste, når input har regler, gav før mærker, der manglede eller
    // var tilfældige (kritisk gennemgang 15/12, F21).
    const ruleCount = (input.rules || []).length;
    if (answer.rules != null || ruleCount > 0) {
        const bad = (r) => !r || typeof r !== 'object' || !Number.isInteger(r.rule) || r.rule < 0 || r.rule >= ruleCount
            || !(r.met === true || r.met === false || r.met === null);
        if (!Array.isArray(answer.rules) || answer.rules.some(bad)) return 'svaret havde en regel-linje, der ikke kunne læses';
        if (answer.rules.length !== ruleCount || new Set(answer.rules.map(r => r.rule)).size !== ruleCount) {
            return 'svaret havde ikke én regel-linje pr. regel';
        }
    }
    return null;
}

/**
 * En beskeds tekst med navne: `{elever}` → elevernes navne, `{gruppe:N}` →
 * navnet på gruppe N i svaret ("Gruppe 3"). Motoren kender ingen navne.
 */
export function fillMessageText(msg, { studentName, groupName, order = (ids) => ids }) {
    const text = String(msg.text || '');
    // Navnene slås kun op, når teksten har en plads til dem. "1 elev har en
    // værdi i …, der ikke er et tal" og lignende bærer alle eleverne med i
    // `students` (til mærkerne og nøglen), men nævner dem ikke.
    // `order` (valgfri) stiller {elever} i elevlistens rækkefølge. Motoren
    // sender en Skal sammen i aftalernes rækkefølge, og så stod "Skal sammen
    // samler 7 elever (…)" i en anden orden end advarslen over grupperne og
    // kvitteringen bagefter (422. gennemsyn). {elev} og {andre} røres ikke:
    // i Gerne med én af er den første hovedpersonen.
    const names = text.includes('{elever}')
        ? shortNameList(order([...(msg.students || [])]).map(studentName).filter(Boolean))
        : '';
    // Gerne med én af: {elev} er hovedpersonen (den første i students) og
    // {andre} er makkerne, bundet sammen med "eller".
    const [first, ...rest] = msg.students || [];
    const one = text.includes('{elev}') ? studentName(first) : '';
    const others = text.includes('{andre}') ? orList(rest.map(studentName).filter(Boolean)) : '';
    return text
        .split('{elev}').join(one || 'eleven')
        .split('{andre}').join(others || 'de andre')
        .split('{elever}').join(names || 'eleverne')
        .replace(/\{gruppe:(\d+)\}/g, (_, n) => groupName(parseInt(n, 10)) || `gruppe ${parseInt(n, 10) + 1}`);
}

// En besked kan nævne hele holdet (fx "Opdel på …: 150 elever har ikke
// udfyldt … ({elever})"), og 150 navne kan ingen læse i en besked. Op til
// NAMES_ALL navne står alle; ellers de første NAMES_SHOWN og "og N mere"
// (aldrig "og 1 mere"). Tallet står i forvejen i teksten, og cellerne ses i
// elevlisten. Samme form som appens egne advarsler i hints.js.
const NAMES_ALL = 10;
const NAMES_SHOWN = 8;
function shortNameList(names) {
    if (names.length <= NAMES_ALL) return joinNames(names);
    return `${joinNames(names.slice(0, NAMES_SHOWN))} og ${names.length - NAMES_SHOWN} mere`;
}

/** "Bo", "Bo eller Sara", "Bo, Sara eller Ali". */
function orList(names) {
    return namesText(names, 'eller');
}

/**
 * Har opskriften allerede sagt det samme før kørslen? Så skal motorens
 * besked ikke stå to gange. Sammenligningen sker på kode, regel og kolonne,
 * ikke på teksten. Det gælder kun "cellerne er ikke tal".
 *
 * Samme vej tier også noten om værdier, læreren har sat uden for skalaen
 * (se første linje i funktionen). Alle tre steder, motorens beskeder vises
 * (opskriftens tjek, prøvekørslen og "Sidste dannelse"), går gennem her.
 */
export function coveredByRecipeHint(msg, input, hintIds) {
    // Værdier, læreren selv har sat "Uden for skalaen" i Ranger: motorens
    // note om dem ("… som ikke står i rækkefølgen …") er et valg, ikke noget
    // at rette, og vises ingen steder (430. gennemsyn, onlyOutsideScale i
    // columnOrders.js). toRaw: opskriften sender svaret fra en ref (proxy),
    // og WeakMap'en kender kun det rå input.
    if (onlyOutsideScale(msg, input, outsideScaleOf.get(toRaw(input)))) return true;
    const rule = Number.isInteger(msg.rule) ? input.rules[msg.rule] : null;
    if (msg.code !== 'non-numeric-cells' || !rule) return false;
    const col = msg.column || rule.column || null;
    // Hele kolonnenavnet: ellers skjulte advarslen om "Snit gammel" motorens
    // note om "Snit" (gennemgang 22/12 2026).
    return hintIds.some(id => id.startsWith('hint:non-numeric:') && id.endsWith(`:${rule.type}:${col}`));
}

// ─── Én sag, én besked, og hvornår den er rød ───────────────────────────────
//
// Efter kontrakten (afsnit 9.3): nøglen for "samme forhold" er
// code + rule + pool + values + students
// (sorteret, men Gerne med én af med hovedpersonen først, se studentsKey i
// motor/engine/message-key.js), og farven følger beskedens `type`. Motoren sender aldrig samme
// nøgle to gange i ét svar eller ét check.

/**
 * Nøglen for "samme sag": en besked før kørslen (check) og en efter (run)
 * med samme nøgle handler om det samme, og appen viser den én gang. Fx kommer
 * "Højst én fra hvert emne kan ikke lade sig gøre med 6 matrixgrupper …"
 * både fra check() og fra svaret med samme nøgle.
 */
export function issueKey(msg) {
    return [
        msg?.code ?? '', msg?.rule ?? '', msg?.pool ?? '',
        (msg?.values || []).join('|'), studentsKey(msg || {}),
    ].join('~');
}

/**
 * Regelnummeret og eleverne læst ud af en nøgle fra issueKey. Bruges af
 * advarslen om Skal sammen (togetherRuleCostHint i hints.js), der ikke skal
 * gentage det, noten efter kørslen har sagt om de samme elever. Den står her,
 * så den følger med, når nøglen får en ny form: 616. skiftede elevernes del fra
 * "r1,r2" til studentsKey, og så kom advarslen igen ved siden af noten (617.).
 *
 * @returns {{ rule: number, students: string[] }}
 */
export function issueKeyParts(key) {
    const text = String(key ?? '');
    let students = [];
    try {
        students = JSON.parse(text.slice(text.lastIndexOf('~') + 1));
    } catch { /* ikke en nøgle fra issueKey */ }
    const rule = text.split('~')[1];
    return { rule: rule ? Number(rule) : -1, students: Array.isArray(students) ? students : [] };
}

/**
 * Beskeder før kørslen om en regel (eller aftale), som resultatet efter
 * kørslen afløser: advarslerne om det, der ikke kan opfyldes, og noten om et
 * Skal sammen-par, Adskil alligevel må lade stå sammen.
 */
const WARNING_CODES = new Set(['separate-unavoidable', 'cluster-unavoidable', 'avoid-unavoidable', 'prefer-unavoidable', 'together-separate-pair']);

/**
 * En Skal sammen-blok, der stopper dannelsen (rød, med "Dan grupper uden
 * aftalen")? Alle together-…-koder er "impossible", undtagen noten
 * together-separate-pair, som er blå og ikke stopper noget.
 */
export function isTogetherStop(msg) {
    return String(msg?.code || '').startsWith('together-') && msg?.type === 'impossible';
}

/**
 * Pladsen for en regels resultat: én pr. regel og pulje, for Undgå hinanden
 * én pr. aftale og pulje. check() sender advarslen ("8 elever skal
 * adskilles, men der er kun 7 grupper …", rødt), og svaret sender i stedet
 * resultatet ("to ender i samme gruppe … Det kunne ikke undgås", blåt). De to
 * har ikke samme nøgle (kode, værdier og elever er forskellige), så uden
 * pladsen ville advarslen stå rødt i opskriften ved siden af resultatet.
 * Den eneste afvigelse fra kontraktens nøgle. null for alt andet.
 */
export function resultSlot(msg) {
    const code = msg?.code;
    const rule = Number.isInteger(msg?.rule) ? msg.rule : null;
    const students = msg?.students || [];
    // Undgå hinanden og Gerne med én af: pladsen er aftalens elever.
    const avoid = code === 'avoid-unavoidable' || code === 'prefer-unavoidable'
        || (code === 'rule-not-met' && rule === null && students.length > 0);
    if (!WARNING_CODES.has(code) && code !== 'rule-not-met') return null;
    if (rule === null && !avoid) return null;      // fx matrix-kilderne
    return ['slot', rule ?? '', msg?.pool ?? '', avoid ? studentsKey(msg) : ''].join('~');
}

/**
 * Er beskeden en advarsel, som et resultat på samme plads har afløst?
 * Fordels "kan ikke gå helt lige op" før kørslen har samme kode som
 * resultatet ("rule-not-met"). Før havde de også samme nøgle, men nævner
 * resultatet en Skal sammen-blok (eleverne står i nøglen, 506. gennemsyn),
 * er nøglerne forskellige, og så er det pladsen, der afgør det.
 */
export function replacedByResult(msg, keys) {
    const ruleNote = msg?.code === 'rule-not-met' && Number.isInteger(msg?.rule);
    return (WARNING_CODES.has(msg?.code) || ruleNote) && keys.has(resultSlot(msg));
}

/**
 * Handler beskeden i et svar efter kørslen om netop de grupper, kørslen gav
 * ("Adskil på "Køn": 2 par ender i samme gruppe (Gruppe 3)")? Det gør
 * "rule-not-met" altid dér: motorens postRunMessages laver dem, og varslet
 * før kørslen med samme kode ("Fordel … kan ikke gå helt lige op") sendes
 * ikke med i svaret (engine.js). Alt andet handler om opsætningen. Sådan en
 * note fjernes, når fordelingen skiftes ud (forgetRunResults i setupNotices.js).
 */
export function isResultNote(msg) {
    return msg?.code === 'rule-not-met';
}

/** Nøglerne, en note i "Sidste dannelse" husker: sin egen og sin plads. */
export function noteKeys(msg) {
    return [issueKey(msg), resultSlot(msg)].filter(Boolean);
}

/**
 * Rød ('error') kun for det, læreren skal rette: en opsætning, der ikke kan
 * dannes (status "impossible"), og en regel, læreren selv har sat, som ikke
 * kan opfyldes med klassen (type "impossible"). To regler, der trækker hver
 * sin vej ("conflict"), er ingen fejl. De giver bare hinanden mindre plads og
 * er blå som alt andet ("note"): 'info'.
 */
export function severityOf(msg, answerStatus = 'ok') {
    if (answerStatus === 'impossible') return 'error';
    return msg?.type === 'impossible' ? 'error' : 'info';
}

/**
 * Samme nøgle kun én gang i ét svar. Kontrakten lover, at motoren aldrig
 * sender det; skulle det ske, står den sidste.
 */
export function dedupeAnswerMessages(messages) {
    const list = messages || [];
    const last = new Map(list.map((m, i) => [issueKey(m), i]));
    return list.filter((m, i) => last.get(issueKey(m)) === i);
}

/**
 * Teksten "Forsøg 13 af 20 … 9 andre forsøg endte lige så godt."
 * Motorens tal for, hvilket forsøg grupperne kommer fra (kontraktens afsnit
 * 3.7, stats.winner og stats.sameAsWinner). Tom tekst, når tallene mangler,
 * fx når Stop kom, før noget forsøg var færdigt.
 */
export function attemptsText(stats) {
    const winner = stats?.winner;
    const attempts = stats?.attempts;
    if (!Number.isInteger(winner) || winner < 1 || !Number.isInteger(attempts) || attempts < winner) return '';
    let text = `Forsøg ${winner} af ${attempts} var det bedste.`;
    const same = stats.sameAsWinner;
    if (Number.isInteger(same) && same > 0) {
        text += same === 1 ? ' 1 andet forsøg endte lige så godt.' : ` ${same} andre forsøg endte lige så godt.`;
    }
    return text;
}

/**
 * Koder, som appen selv siger med en knap (og derfor beholder sin egen
 * besked for): motorens udgave vises ikke, hverken før eller efter kørslen.
 *   text-only-column        → "… gør ingenting" med "Ranger værdierne…"
 *   topic-rounding          → emne-afrundingen med knapper til antallet
 *   fewer-groups-than-asked → "flere grupper end elever" ved måltallet
 */
// "Fordel på X kan ikke gå helt lige op" står ved reglens linje som et lille
// i i stedet for i stakken over opskriften. Mange af dem ville skubbe
// opskriften ned, og de beder ikke læreren om noget: det er bare
// regnestykket (3 elever på 4 grupper). Kun den slags: en blå
// note, motoren selv kalder uundgåelig, om én bestemt regel. Kan reglens
// linje ikke findes (sources mangler), bliver beskeden i stakken, så den
// aldrig forsvinder helt. Før kørslen gælder det tjekket og prøvekørslen.
// Efter kørslen står noten i stakken (den nævner grupperne, og mærket i
// margenen siger "det bedst mulige"), men tæller ikke som en advarsel i
// bjælken (countsAsWarning i recipe.js).
export const ANCHOR_RULE = 'rule:';
export function ruleAnchorFor(m, sources) {
    if (!m || m.code !== 'rule-not-met' || m.unavoidable !== true || !Number.isInteger(m.rule)) return undefined;
    const at = (sources || [])[m.rule];
    return Number.isInteger(at) ? ANCHOR_RULE + at : undefined;
}

export const APP_OWNED_CODES = new Set(['text-only-column', 'topic-rounding', 'fewer-groups-than-asked']);
