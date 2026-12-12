// columnOrders.js: lærerens rangering af tekstkolonner (fx Lav < Mellem < Høj), og sortering efter den.
import { ownCell, valueKey, compareCellValues } from './cells.js';
import { RULE_TYPES } from './ruleTypes.js';
import { columnsOfRows } from './students.js';

/**
 * Elevlistens sortering af én kolonne (StudentTable.vue).
 *
 * Har læreren givet kolonnen en rækkefølge (fx Lav, Middel, Høj), sorteres
 * der efter den, ikke alfabetisk (Høj, Lav, Middel): listen viser kolonnen,
 * som grupperne bliver dannet på den. Samme prøve og samme trin som motorens
 * input (rankingAffectsColumn og rankSteps), så "er kolonnen rangeret?" ikke
 * kan betyde noget andet her. Værdier uden for rækkefølgen kommer efter
 * trinene (indbyrdes som compareCellValues), og tomme celler allersidst i
 * begge retninger, så de ikke står øverst, når man vender sorteringen.
 *
 * Uden rækkefølge: compareCellValues (tomme celler forrest ved stigende
 * sortering).
 *
 * @param {Array}  rows  - klassens rækker (kopieres; arrayet røres ikke)
 * @param {string} col   - kolonnen
 * @param {'asc'|'desc'} dir
 * @param {Array}  [order] - klassens rækkefølge for kolonnen (columnOrders[col])
 * @returns {Array} en ny, sorteret liste
 */
export function sortRowsByColumn(rows, col, dir, order) {
    const sign = dir === 'asc' ? 1 : -1;
    const sorted = rows.slice();
    if (!rankingAffectsColumn(rows, col, order)) {
        return sorted.sort((a, b) => sign * compareCellValues(ownCell(a, col), ownCell(b, col)));
    }
    const rankOf = new Map(rankSteps(order).map((v, i) => [valueKey(v), i]));
    // Hver række får én nøgle, før der sorteres: [gruppe, rang, tekst].
    // Gruppe 0 = et trin i rækkefølgen, 1 = en værdi uden for den, 2 = tom.
    const keys = new Map();
    for (const row of rows) {
        const text = String(ownCell(row, col) ?? '').trim();
        const rank = text === '' ? undefined : rankOf.get(valueKey(text));
        keys.set(row, text === '' ? [2, 0, ''] : rank === undefined ? [1, 0, text] : [0, rank, text]);
    }
    return sorted.sort((a, b) => {
        const ka = keys.get(a), kb = keys.get(b);
        if (ka[0] !== kb[0]) return ka[0] - kb[0];
        if (ka[0] === 0) return sign * (ka[1] - kb[1]);
        if (ka[0] === 1) return sign * compareCellValues(ka[2], kb[2]);
        return 0;
    });
}

/**
 * Er kolonnen rangeret på en måde, der rammer mindst én elev?
 *
 * Rækkefølgen skal have mindst to trin for at være en skala, og mindst én
 * elev skal have en værdi, der står i den. Ellers er rang-kolonnen tom hele
 * vejen ned, og reglen gør lige så lidt som uden rangering.
 * Sammenligningen er ufølsom for store/små bogstaver og mellemrum, samme regel
 * som applyColumnOrders nedenfor. Begge bruger valueKey(), som er motorens
 * egen nøgle (normalizeText i motor/engine/values.js).
 */
export function rankingAffectsColumn(rows, col, order) {
    const steps = rankSteps(order);
    // To trin, ikke to linjer: "Lav" og "lav" er samme trin for motoren, og
    // en skala med ét trin kan ingen regel bruge.
    if (steps.length < 2) return false;
    const seen = new Set(steps.map(valueKey));
    return (rows || []).some(s => seen.has(valueKey(ownCell(s, col))));
}

/**
 * Trinene i en rangering: hver værdi én gang (første vinder), uden tomme.
 *
 * Det ene sted, der afgør, hvad en gemt rækkefølge betyder. Motoren giver
 * rangen efter pladsen i den liste, den får (motor/engine/task.js), så en
 * dublet fra en håndrettet backup ("Lav", "lav", "Høj") ville give et hul i
 * skalaen. buildEngineInput sender derfor trinene, så motorens input,
 * advarslerne og placeringen (applyColumnOrders) tæller det samme.
 *
 * @returns {string[]} de oprindelige stavemåder, i lærerens rækkefølge
 */
export function rankSteps(order) {
    if (!Array.isArray(order)) return [];
    const seen = new Set();
    const steps = [];
    for (const v of order) {
        if (v == null) continue;
        const key = valueKey(v);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        steps.push(String(v));
    }
    return steps;
}

/**
 * Rækkefølgen på en tekstkolonne: "Lav < Middel < Høj".
 *
 * Kolonnen gemmes som `class.columnOrders = { "Aktivitetsniveau": ["Lav", …] }`.
 * Rangeringen beskriver kolonnen, ikke kørslen, og bor derfor som sit eget felt
 * på klassen. `runHistory.restoreSession()` erstatter `settings` i sin helhed,
 * så en rangering dér ville forsvinde, når læreren går tilbage til en
 * tidligere kørsel.
 */
export const RANK_PREFIX = '__Rang:';

const RANK_SUFFIX = '__';

/** De regler der kun kan arbejde med tal, plus "Saml", der bliver bedre af det. */
const RANKABLE_RULES = Object.freeze([
    RULE_TYPES.BALANCE,
    RULE_TYPES.MINIMIZEDIFF,
    RULE_TYPES.GROUP_SORT,
]);

function _rankColumnName(col, taken) {
    let name = `${RANK_PREFIX}${col}${RANK_SUFFIX}`;
    // Har læreren mod forventning en kolonne der hedder præcis det samme, må vi
    // ikke skrive oven i den. Så ville hendes egne data forsvinde ud af CSV'en.
    let n = 2;
    while (taken.has(name)) {
        name = `${RANK_PREFIX}${col}#${n}${RANK_SUFFIX}`;
        n++;
    }
    return name;
}

/**
 * Læg en skjult tal-kolonne ved siden af hver rangeret kolonne, og peg de
 * tal-regler der bruger den, over på den.
 *
 * **Hvorfor ved siden af og ikke i stedet for?** Erstattede vi Lav/Middel/Høj
 * med 1/2/3, ville beskederne sige "2" i stedet for "Middel", og at oversætte
 * tal tilbage til ord i fri prosa er skrøbeligt. Med en parallel kolonne står
 * tekstkolonnen urørt, og tilbage-oversættelsen skrumper til ét entydigt
 * kolonnenavn (`labelMap`).
 *
 * De kategoriske regler (Fordel, Klyng, Adskil, Opdel) bliver bevidst stående
 * på tekstkolonnen, så de bliver ved med at tale om "Middel".
 *
 * Rang-kolonnen laves kun for kolonner, der faktisk bruges af en tal-regel.
 * Ellers ville en gammel rangering på en kolonne, ingen regel rører, sende en
 * ekstra kolonne med i CSV'en uden at udrette noget.
 *
 * Opslaget er ufølsomt for store/små bogstaver og mellemrum, så rangeringen er
 * uafhængig af `canonicalizeCategoricalCasing()` og kan køre før eller efter
 * den uden at ændre resultat.
 *
 * @param {Array}  data    elevrækker (muteres aldrig, der returneres kopier)
 * @param {Array}  rules   regler i motor-form ({name, attribute}) eller UI-form
 *                         ({type, column}). Begge forstås
 * @param {Object} orders  { kolonne: [værdi, værdi, …] } nedefra og op
 * @returns {{data: Array, rules: Array, labelMap: Object, unranked: Array}}
 *          `labelMap` oversætter rang-kolonnenavn → lærerens kolonnenavn.
 *          `unranked` er [{ column, count, values }] for elever med en værdi,
 *          der ikke står i rangeringen. `values` er op til tre eksempler, så
 *          beskeden kan sige, hvad der mangler. En tom celle tæller ikke med:
 *          "ikke udfyldt" er sin egen tilstand, som motoren håndterer.
 */
export function applyColumnOrders(data, rules, orders) {
    const rows = Array.isArray(data) ? data : [];
    const rulesArr = Array.isArray(rules) ? rules : [];
    const unchanged = { data, rules, labelMap: {}, unranked: [] };

    if (!orders || typeof orders !== 'object' || Array.isArray(orders)) return unchanged;
    if (rows.length === 0 || rulesArr.length === 0) return unchanged;

    // Hvilke kolonner har både en rangering og en tal-regel, der peger på dem?
    const used = new Set();
    for (const r of rulesArr) {
        if (!r) continue;
        const type = String(r.name || r.type || '').toLowerCase();
        if (!RANKABLE_RULES.includes(type)) continue;
        const col = r.attribute || r.column || '';
        if (col) used.add(col);
    }
    if (used.size === 0) return unchanged;

    // Alle rækkers nøgler, ikke kun den førstes. Rækker kan have huller (se
    // columnsOfRows). En lærerkolonne, der først optræder i række to, skal
    // også være "taget", ellers kunne rang-kolonnen skrive oven i den.
    const taken = new Set(columnsOfRows(rows));
    const rankCols = Object.create(null);   // kolonne -> rang-kolonnenavn
    const lookups = Object.create(null);    // kolonne -> Map<småt, rang>
    const labelMap = Object.create(null);   // rang-kolonnenavn -> kolonne

    for (const col of used) {
        // Samme trin som motorens input (rankSteps): dubletter tæller én
        // gang, og en "rangering" med ét trin er ingen skala.
        const steps = rankSteps(orders[col]);
        if (steps.length < 2) continue;
        const lookup = new Map(steps.map((v, i) => [valueKey(v), i + 1]));

        const rankCol = _rankColumnName(col, taken);
        taken.add(rankCol);
        rankCols[col] = rankCol;
        lookups[col] = lookup;
        labelMap[rankCol] = col;
    }

    // Hvor mange elever rammer rangeringen, og hvor mange gør ikke? Tælles før
    // rang-kolonnerne skrives, fordi svaret afgør, om de overhovedet skal
    // skrives. En tom celle er hverken det ene eller det andet.
    const stats = Object.create(null);   // kolonne -> { ramt, count, values:Set }
    for (const col of Object.keys(rankCols)) {
        const s = { hit: 0, count: 0, values: new Set() };
        for (const row of rows) {
            // ownCell, som rankingAffectsColumn: en kolonne, der hedder
            // "constructor", må ikke læse en indbygget funktion som værdi.
            const raw = ownCell(row, col);
            const text = raw == null ? '' : String(raw).trim();
            if (text === '') continue;       // ikke udfyldt, ikke urangeret
            if (lookups[col].get(valueKey(text)) !== undefined) { s.hit++; continue; }
            s.count++;
            if (s.values.size < 3) s.values.add(text);
        }
        stats[col] = s;
    }

    // Urangerede elever siges højt, også når rangeringen bliver droppet
    // nedenfor. Det er netop dér, beskeden betyder mest.
    const unranked = Object.keys(stats)
        .filter(col => stats[col].count > 0)
        .map(col => ({ column: col, count: stats[col].count, values: [...stats[col].values] }));

    // En rangering, ingen elev rammer, droppes. En tom rang-kolonne ville få
    // motoren til at sige "ingen elever har en værdi", hvilket er forkert.
    // Bliver reglen på tekstkolonnen, får læreren motorens rigtige besked
    // ("kan kun arbejde med tal") oveni vores egen om de urangerede. Sker fx,
    // når klasselisten skiftes ud med en, der bruger andre ord.
    for (const col of Object.keys(rankCols)) {
        if (stats[col].hit > 0) continue;
        delete labelMap[rankCols[col]];
        delete rankCols[col];
    }

    const active = Object.keys(rankCols);
    if (active.length === 0) return { data, rules, labelMap: {}, unranked };

    // Skriv rang-kolonnerne. Rækkerne kopieres fladt. De deles med den
    // reaktive klasse-tilstand og må aldrig muteres (samme regel som
    // canonicalizeCategoricalCasing).
    const newData = rows.map(row => {
        const out = { ...row };
        for (const col of active) {
            const raw = ownCell(row, col);
            const text = raw == null ? '' : String(raw).trim();
            const rank = text === '' ? undefined : lookups[col].get(valueKey(text));
            // Tom celle eller en værdi uden for rangeringen (fx en efternøler
            // med et nyt niveau) bliver tom, ikke 0. Et nul er en helt egen
            // værdi, og så holder varians-straffen dem samlet i én gruppe for
            // sig. "Ikke udfyldt" håndterer motoren rigtigt.
            out[rankCols[col]] = rank === undefined ? '' : String(rank);
        }
        return out;
    });

    // Peg tal-reglerne over på rang-kolonnen. Regel-objekterne kopieres.
    //
    // `sourceAttribute` følger med, så motoren kan se, at reglen handler om
    // lærerens tekstkolonne. Motorens konflikt-tjek grupperer på kolonnenavnet
    // og skal kunne se, at "Saml" på `__Rang:Niveau__` og "Fordel" på `Niveau`
    // slås om den samme kolonne.
    const newRules = rulesArr.map(r => {
        if (!r) return r;
        const type = String(r.name || r.type || '').toLowerCase();
        if (!RANKABLE_RULES.includes(type)) return r;
        const col = r.attribute || r.column || '';
        const rankCol = rankCols[col];
        if (!rankCol) return r;
        const out = { ...r };
        if ('attribute' in out) out.attribute = rankCol;
        if ('column' in out) out.column = rankCol;
        out.sourceAttribute = col;
        return out;
    });

    return { data: newData, rules: newRules, labelMap, unranked };
}

/**
 * Elevrækkerne i den rækkefølge, elevlisten viser dem: sorteret efter den
 * kolonne, læreren har klikket på, ellers klassens egen rækkefølge. Ét sted,
 * så elevlisten og "nr. 3 i elevlisten" (ens navne) tæller ens.
 *
 * @param {object} cls        klassen (`data`, `columnOrders`)
 * @param {object} sortState  `{ col, dir }` fra state
 * @returns {object[]} selve `cls.data`, når der ikke er sorteret
 */
export function shownRows(cls, sortState) {
    const data = Array.isArray(cls?.data) ? cls.data : [];
    const col = sortState?.col;
    if (!col) return data;
    return sortRowsByColumn(data, col, sortState.dir, (cls.columnOrders || {})[col]);
}

/**
 * Læg en fjernet rangering tilbage ("Fortryd" i beskeden efter "Fjern
 * rangering", 360. gennemsyn).
 *
 * Fortryd-stakken (Ctrl+Z) gemmer kun elevrækkerne, ikke rangeringen, så
 * uden knappen var et fejlklik på "Fjern rangering" en rækkefølge, læreren
 * måtte sætte op igen fra hukommelsen.
 *
 * Lægges kun tilbage, når det stadig giver mening:
 * - samme klasse er åben (`filename`), ellers kunne en anden klasse arve
 *   rækkefølgen;
 * - kolonnen findes stadig (en slettet kolonne har mistet sin rangering med
 *   vilje, se deleteColumn i columnActions.js);
 * - læreren har ikke gemt en ny rangering af kolonnen imens. Den nye er
 *   hendes seneste valg og skrives ikke over.
 *
 * @param {object} cls       den åbne klasse (`state.currentClass`)
 * @param {string} filename  klassen, rangeringen blev fjernet fra
 * @param {string} col       kolonnen
 * @param {Array}  steps     den fjernede rækkefølge
 * @returns {'restored'|'other-class'|'column-gone'|'replaced'}
 */
export function restoreRemovedRanking(cls, filename, col, steps) {
    if (!cls || cls.filename !== filename) return 'other-class';
    if (!Array.isArray(cls.columns) || !cls.columns.includes(col)) return 'column-gone';
    const orders = cls.columnOrders;
    if (orders && typeof orders === 'object' && Object.hasOwn(orders, col)) return 'replaced';
    if (!orders || typeof orders !== 'object' || Array.isArray(orders)) cls.columnOrders = {};
    cls.columnOrders[col] = [...steps];
    return 'restored';
}
