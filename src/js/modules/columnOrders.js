// columnOrders.js — lærerens rangering af tekstkolonner (fx Lav < Mellem < Høj), og sortering efter den.
// (Delt ud af utils.js 30/11 2026. Al kode er flyttet uændret.)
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
 * trinene (indbyrdes som compareCellValues), og tomme celler allersidst — i
 * begge retninger, så de ikke står øverst, når man vender sorteringen.
 * Forslag 97, Kenneth sagde ja 14/11 2026.
 *
 * Uden rækkefølge: compareCellValues som før (tomme celler forrest ved
 * stigende sortering).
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
 * (Flyttet hertil fra hints.js 26/10 2026, så opskriften bruger samme regel.)
 *
 * Er kolonnen rangeret PÅ EN MÅDE der rammer mindst én elev?
 *
 * Selve rækkefølgen skal have mindst to trin for at være en skala — og mindst
 * én elev skal have en værdi, der står i den. Ellers er rang-kolonnen tom hele
 * vejen ned, og reglen gør nøjagtig lige så lidt som uden rangering.
 * Sammenligningen er ufølsom for store/små bogstaver og mellemrum, samme regel
 * som applyColumnOrders i columnOrders.js — og begge bruger valueKey(), som er
 * motorens egen nøgle (normalizeText i motor/engine/values.js).
 */
export function rankingAffectsColumn(rows, col, order) {
    const steps = rankSteps(order);
    // To TRIN, ikke to linjer: "Lav" og "lav" er samme trin for motoren, og
    // en skala med ét trin kan ingen regel bruge.
    if (steps.length < 2) return false;
    const seen = new Set(steps.map(valueKey));
    return (rows || []).some(s => seen.has(valueKey(ownCell(s, col))));
}

/**
 * Trinene i en rangering: hver værdi ÉN gang (første vinder), uden tomme.
 *
 * Det ene sted, der afgør, hvad en gemt rækkefølge betyder. Motoren giver
 * rangen efter PLADSEN i den liste, den får (motor/engine/task.js), så en
 * dublet fra en håndrettet backup ("Lav", "lav", "Høj") ville give et hul i
 * skalaen (Lav 1, Høj 3), mens efternøler-placeringen (applyColumnOrders)
 * talte trin (Lav 1, Høj 2). Nu sender buildEngineInput trinene, og alle tre
 * steder — motorens input, advarslerne og placeringen — tæller det samme.
 * (Småting 77, 112. gennemsyn.)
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
 * Rækkefølgen på en tekstkolonne — "Lav < Middel < Høj".
 *
 * Kolonnen gemmes som `class.columnOrders = { "Aktivitetsniveau": ["Lav", …] }`.
 * Rangeringen beskriver KOLONNEN, ikke kørslen, og bor derfor som sit eget felt
 * på klassen — ikke i `settings`, som `runHistory.restoreSession()` erstatter i
 * sin helhed, når læreren går tilbage til en tidligere kørsel med indstillinger.
 * Havde den ligget dér, ville en rangering lavet EFTER den kørsel forsvinde
 * uden en lyd.
 */
export const RANK_PREFIX = '__Rang:';

const RANK_SUFFIX = '__';

/** De regler der kun kan arbejde med tal — plus "Saml", der bliver bedre af det. */
const RANKABLE_RULES = Object.freeze([
    RULE_TYPES.BALANCE,
    RULE_TYPES.MINIMIZEDIFF,
    RULE_TYPES.GROUP_SORT,
]);

function _rankColumnName(col, taken) {
    let name = `${RANK_PREFIX}${col}${RANK_SUFFIX}`;
    // Har læreren mod forventning en kolonne der hedder præcis det samme, må vi
    // ikke skrive oven i den — så ville hendes egne data forsvinde ud af CSV'en.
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
 * med 1/2/3, ville motoren virke — men de lærervendte beskeder ville
 * begynde at sige "2" i stedet for "Middel" (beskeder, der nævner en
 * kolonnes værdier). At oversætte tal tilbage til ord
 * inde i fri prosa er skrøbeligt. Med en parallel kolonne står tekstkolonnen
 * urørt, og ALLE de advarsler er rigtige af sig selv; tilbage-oversættelsen
 * skrumper til ét kolonnenavn, som er entydigt (`labelMap`).
 *
 * De kategoriske regler (Fordel, Klyng, Adskil, Opdel) bliver bevidst stående
 * på tekstkolonnen — de virker allerede, og de skal blive ved med at tale om
 * "Middel".
 *
 * Rang-kolonnen laves kun for kolonner der FAKTISK bruges af en tal-regel.
 * Ellers ville en gammel rangering på en kolonne, ingen regel rører, sende en
 * ekstra kolonne med i CSV'en uden at udrette noget.
 *
 * Opslaget er ufølsomt for store/små bogstaver og mellemrum, så rangeringen er
 * uafhængig af `canonicalizeCategoricalCasing()` og kan køre før eller efter
 * den uden at ændre resultat.
 *
 * @param {Array}  data    elevrækker (muteres ALDRIG — der returneres kopier)
 * @param {Array}  rules   regler i motor-form ({name, attribute}) eller UI-form
 *                         ({type, column}) — begge forstås
 * @param {Object} orders  { kolonne: [værdi, værdi, …] } nedefra og op
 * @returns {{data: Array, rules: Array, labelMap: Object, unranked: Array}}
 *          `labelMap` oversætter rang-kolonnenavn → lærerens kolonnenavn.
 *          `unranked` er [{ column, count, values }] for elever med en værdi,
 *          der ikke står i rangeringen — `values` er op til tre eksempler, så
 *          beskeden kan sige HVAD der mangler og ikke bare hvor mange. En TOM
 *          celle tæller ikke med: "ikke udfyldt" er sin egen tilstand, som
 *          motoren allerede håndterer rigtigt.
 */
export function applyColumnOrders(data, rules, orders) {
    const rows = Array.isArray(data) ? data : [];
    const rulesArr = Array.isArray(rules) ? rules : [];
    const unchanged = { data, rules, labelMap: {}, unranked: [] };

    if (!orders || typeof orders !== 'object' || Array.isArray(orders)) return unchanged;
    if (rows.length === 0 || rulesArr.length === 0) return unchanged;

    // Hvilke kolonner har både en rangering OG en tal-regel der peger på dem?
    const used = new Set();
    for (const r of rulesArr) {
        if (!r) continue;
        const type = String(r.name || r.type || '').toLowerCase();
        if (!RANKABLE_RULES.includes(type)) continue;
        const col = r.attribute || r.column || '';
        if (col) used.add(col);
    }
    if (used.size === 0) return unchanged;

    // Alle rækkers nøgler, ikke kun den førstes — rækker kan have huller (se
    // columnsOfRows). En lærerkolonne, der først optræder i række to, skal
    // også være "taget", ellers kunne rang-kolonnen skrive oven i den.
    const taken = new Set(columnsOfRows(rows));
    const rankCols = Object.create(null);   // kolonne -> rang-kolonnenavn
    const lookups = Object.create(null);    // kolonne -> Map<småt, rang>
    const labelMap = Object.create(null);   // rang-kolonnenavn -> kolonne

    for (const col of used) {
        // Samme trin som motorens input (rankSteps): dubletter tæller én
        // gang, og en "rangering" med ét trin er ingen skala. Før godtog
        // placeringen ét trin, mens motoren aldrig fik det (småting 77).
        const steps = rankSteps(orders[col]);
        if (steps.length < 2) continue;
        const lookup = new Map(steps.map((v, i) => [valueKey(v), i + 1]));

        const rankCol = _rankColumnName(col, taken);
        taken.add(rankCol);
        rankCols[col] = rankCol;
        lookups[col] = lookup;
        labelMap[rankCol] = col;
    }

    // Hvor mange elever RAMMER rangeringen, og hvor mange gør ikke? Tælles før
    // rang-kolonnerne skrives, fordi svaret afgør om de overhovedet skal
    // skrives. En tom celle er hverken det ene eller det andet.
    const stats = Object.create(null);   // kolonne -> { ramt, count, values:Set }
    for (const col of Object.keys(rankCols)) {
        const s = { hit: 0, count: 0, values: new Set() };
        for (const row of rows) {
            // ownCell, som rankingAffectsColumn: en kolonne, der hedder
            // "constructor", må ikke læse en indbygget funktion som værdi.
            const raw = ownCell(row, col);
            const text = raw == null ? '' : String(raw).trim();
            if (text === '') continue;       // ikke udfyldt — ikke urangeret
            if (lookups[col].get(valueKey(text)) !== undefined) { s.hit++; continue; }
            s.count++;
            if (s.values.size < 3) s.values.add(text);
        }
        stats[col] = s;
    }

    // Urangerede elever siges højt uanset hvad — også når rangeringen bliver
    // droppet nedenfor. Det er netop dér, beskeden betyder mest.
    const unranked = Object.keys(stats)
        .filter(col => stats[col].count > 0)
        .map(col => ({ column: col, count: stats[col].count, values: [...stats[col].values] }));

    // En rangering, INGEN elev rammer, er ikke en rangering. Skrev vi den
    // alligevel, blev rang-kolonnen tom hele vejen ned — og så siger motoren
    // "Reglen "Ensartede" på "Niveau" gør ingenting: ingen elever har en værdi
    // i den kolonne", hvilket er direkte forkert: de har alle sammen en værdi,
    // den står bare ikke i rangeringen. Lader vi i stedet reglen blive på
    // tekstkolonnen, får læreren motorens rigtige besked ("kan kun arbejde med
    // tal, og der står tekst i kolonnen") oveni vores egen om de urangerede.
    // Sker fx når klasselisten skiftes ud med en, der bruger andre ord.
    for (const col of Object.keys(rankCols)) {
        if (stats[col].hit > 0) continue;
        delete labelMap[rankCols[col]];
        delete rankCols[col];
    }

    const active = Object.keys(rankCols);
    if (active.length === 0) return { data, rules, labelMap: {}, unranked };

    // Skriv rang-kolonnerne. Rækkerne kopieres fladt — de deles med den
    // reaktive klasse-tilstand og må aldrig muteres (samme regel som
    // canonicalizeCategoricalCasing).
    const newData = rows.map(row => {
        const out = { ...row };
        for (const col of active) {
            const raw = ownCell(row, col);
            const text = raw == null ? '' : String(raw).trim();
            const rank = text === '' ? undefined : lookups[col].get(valueKey(text));
            // Tom celle ELLER en værdi uden for rangeringen (fx en efternøler
            // med et nyt niveau) bliver TOM — ikke 0.
            //
            // Målt, og modsat af hvad man skulle tro: et nul gør dem til en
            // helt egen værdi, og så holder varians-straffen dem SAMLET i én
            // gruppe for sig (0 ud af 20 kørsler blandede dem ind blandt de
            // øvrige, mod 21 med en tom celle). Det er præcis den "aktivt
            // spredt ud"-fejl, kodebasen tidligere har ryddet op i for tomme
            // celler. "Ikke udfyldt" er en tilstand begge motorer allerede
            // håndterer rigtigt.
            out[rankCols[col]] = rank === undefined ? '' : String(rank);
        }
        return out;
    });

    // Peg tal-reglerne over på rang-kolonnen. Regel-objekterne kopieres.
    //
    // `sourceAttribute` følger med: motoren skal kunne se, at reglen EGENTLIG
    // handler om lærerens tekstkolonne. Uden det stod "Saml" på
    // `__Rang:Niveau__` mens "Fordel" stod på `Niveau`, og motorens
    // konflikt-tjek — der grupperer på kolonnenavnet — kunne ikke se, at de to
    // regler slås om den samme kolonne. Advarslen forsvandt altså i det
    // øjeblik læreren rangerede.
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
