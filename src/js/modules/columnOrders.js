// columnOrders.js: lærerens rangering af tekstkolonner (fx Lav < Mellem < Høj), og sortering efter den.
import { ownCell, valueKey, compareCellValues, cellIsNumber } from './cells.js';
import { RULE_TYPES } from './ruleTypes.js';
import { columnsOfRows, ROW_ID } from './students.js';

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
 * @param {Array}  [outside] værdierne, der stod uden for skalaen (scaleNotes)
 * @returns {'restored'|'other-class'|'column-gone'|'replaced'}
 */
export function restoreRemovedRanking(cls, filename, col, steps, outside = []) {
    if (!cls || cls.filename !== filename) return 'other-class';
    if (!Array.isArray(cls.columns) || !cls.columns.includes(col)) return 'column-gone';
    const orders = cls.columnOrders;
    if (orders && typeof orders === 'object' && Object.hasOwn(orders, col)) return 'replaced';
    if (!orders || typeof orders !== 'object' || Array.isArray(orders)) cls.columnOrders = {};
    cls.columnOrders[col] = [...steps];
    // Værdierne uden for skalaen hørte til rangeringen og kommer med tilbage
    // (430. gennemsyn). Ellers ville Ranger foreslå dem som nye værdier.
    if (Array.isArray(outside) && outside.length) setScaleNote(cls, col, 'outside', outside);
    return 'restored';
}

// ─── Forslaget, når Ranger åbner (424. og 428. gennemsyn) ───────────────────

/**
 * Skalaer, programmet kender, lavest først. "Meget …" lægges uden om
 * endepunkterne (knownScales nedenfor), så "Meget lav" står før "Lav" og
 * "Meget høj" efter "Høj".
 *
 * "Middel" og "Mellem" står hver i to skalaer. Derfor kan et ord ikke slås op
 * til én skala. Kolonnen bruger en skala, når ÉN skala rummer alle dens kendte
 * ord (scaleOrder).
 */
const SCALE_WORDS = Object.freeze([
    ['Lav', 'Middel', 'Høj'],
    ['Lav', 'Mellem', 'Høj'],
    ['Svag', 'Middel', 'Stærk'],
    ['Lille', 'Mellem', 'Stor'],
]);

/** Store og små bogstaver og mellemrum er ligegyldige: "Meget  Lav" = "meget lav". */
function scaleKey(v) {
    return valueKey(v).replace(/\s+/g, '');
}

// Hver skala som nøgler i rækkefølge, med "meget" uden om endepunkterne.
const KNOWN_SCALES = SCALE_WORDS.map(words => {
    const keys = words.map(scaleKey);
    return [`meget${keys[0]}`, ...keys, `meget${keys[keys.length - 1]}`];
});
const KNOWN_WORDS = new Set(KNOWN_SCALES.flat());

/** Dansk alfabetisk, med tal i tal-orden ("4" før "10"). Se uniqueValues i ColumnOrderModal.vue. */
export function alphabetical(values) {
    return [...values].sort((a, b) => String(a).localeCompare(String(b), 'da', { numeric: true }));
}

/**
 * Værdierne i en kendt skalas rækkefølge, eller null.
 *
 * Kun når mindst to af værdierne er kendte skalaord, og ÉN skala rummer dem
 * alle. "Lav, Middel, Høj" og "Lav, Høj" giver en skala. "Lav, Mellem,
 * Middel, Høj" gør ikke: to skalaer blandet sammen, så programmet ikke kan
 * vide, hvad læreren mener. Ukendte værdier (fx "Andet") står nederst i
 * alfabetisk orden. suggestOrder flytter dem uden for skalaen.
 *
 * @param {string[]} values  kolonnens værdier, én pr. valueKey
 * @returns {string[]|null}
 */
export function scaleOrder(values) {
    const list = Array.isArray(values) ? values : [];
    const known = list.filter(v => KNOWN_WORDS.has(scaleKey(v)));
    if (known.length < 2) return null;
    const scale = KNOWN_SCALES.find(keys => known.every(v => keys.includes(scaleKey(v))));
    if (!scale) return null;
    const unknown = list.filter(v => !KNOWN_WORDS.has(scaleKey(v)));
    const sortedKnown = [...known].sort((a, b) => scale.indexOf(scaleKey(a)) - scale.indexOf(scaleKey(b)));
    return [...sortedKnown, ...alphabetical(unknown)];
}

/**
 * Værdierne i Kategorisér-reglernes rækkefølge, eller null.
 *
 * `categories` er kategoriernes navne i den rækkefølge, læreren skrev
 * reglerne (CategoryModal gemmer dem i `scaleNotes[kolonne].categories`).
 * Værdier, der ikke er en kategori (restværdien "Andet", eller noget læreren
 * har skrevet i cellerne siden), står nederst i alfabetisk orden. En kategori,
 * ingen elev har længere, kommer ikke med: forslaget viser kun det, der står
 * i kolonnen, som det alfabetiske gør.
 *
 * @param {string[]} values      kolonnens værdier, én pr. valueKey
 * @param {string[]} categories  reglernes navne, i reglernes rækkefølge
 * @returns {string[]|null}  null, når ingen værdi er en kategori
 */
export function categoryOrder(values, categories) {
    const list = Array.isArray(values) ? values : [];
    if (!Array.isArray(categories) || categories.length === 0) return null;
    const byKey = new Map(list.map(v => [valueKey(v), v]));
    const picked = [];
    const used = new Set();
    for (const c of categories) {
        const key = valueKey(c);
        if (!byKey.has(key) || used.has(key)) continue;
        used.add(key);
        picked.push(byKey.get(key));
    }
    if (picked.length === 0) return null;
    return [...picked, ...alphabetical(list.filter(v => !used.has(valueKey(v))))];
}

/**
 * Rækkefølgen, Ranger foreslår for en kolonne uden gemt rangering.
 *
 * Trykker læreren bare "Gem rækkefølge", er forslaget det, motoren regner
 * med. Alfabetisk gav "Høj, Lav, Middel", og Balancér, Ensartede og Saml
 * regnede så med Lav i midten. Derfor, i den rækkefølge:
 * 1. en kolonne lavet med Kategorisér: reglernes rækkefølge (categoryOrder);
 * 2. kendte skalaord: skalaens rækkefølge (scaleOrder);
 * 3. ellers alfabetisk.
 *
 * En kolonne, hvor de fleste værdier er tal (fx Karakter med "Fritaget"), får
 * tallene i tal-orden og teksten uden for skalaen. Alfabetisk stod
 * "Fritaget" efter 12 som det højeste trin (525. gennemsyn).
 *
 * Ukendte værdier (fx "Andet" eller "Ved ikke" ved siden af en kendt skala
 * eller Kategorisérs kategorier) foreslås UDEN FOR skalaen (`outside`).
 * Nederst på skalaen ville de være det højeste trin, så "Andet" regnedes
 * over "Høj", hvis læreren bare trykkede Gem (Kenneth 18/12 2026). Uden for
 * skalaen regnes de som en tom celle. Kun når mindst to værdier bliver på
 * skalaen: ellers var der intet at gemme, og de står nederst som før.
 *
 * @param {string[]} values  kolonnens værdier, én pr. valueKey
 * @param {{ categories?: string[] }} [notes]  kolonnens scaleNotes
 * @returns {{ order: string[], outside: string[], source: 'categories'|'scale'|'alphabetical' }}
 */
export function suggestOrder(values, notes = {}) {
    const fromCategories = categoryOrder(values, notes?.categories);
    if (fromCategories) {
        const keys = new Set(notes.categories.map(valueKey));
        return { ...splitUnknown(fromCategories, v => keys.has(valueKey(v))), source: 'categories' };
    }
    const fromScale = scaleOrder(values);
    if (fromScale) {
        return { ...splitUnknown(fromScale, v => KNOWN_WORDS.has(scaleKey(v))), source: 'scale' };
    }
    const sorted = alphabetical(Array.isArray(values) ? values : []);
    // Flertallet af værdierne skal være tal, som i columnIsNumeric (cells.js).
    const numbers = sorted.filter(v => cellIsNumber(v)).length;
    if (numbers >= 2 && numbers > sorted.length - numbers) {
        return { ...splitUnknown(sorted, v => cellIsNumber(v)), source: 'alphabetical' };
    }
    return { order: sorted, outside: [], source: 'alphabetical' };
}

/** Del et forslag i de kendte værdier (skalaen) og de ukendte (uden for). */
function splitUnknown(order, isKnown) {
    const known = order.filter(isKnown);
    if (known.length < 2) return { order, outside: [] };
    return { order: known, outside: order.filter(v => !isKnown(v)) };
}

// ─── Noter om skalaen pr. kolonne (`scaleNotes`, 428. og 430. gennemsyn) ─────

/**
 * Klassens noter om en kolonnes skala. Gemmes som
 * `class.scaleNotes = { "Niveau": { outside: ["Andet"], categories: [...] } }`:
 *
 * - `outside`: værdier, læreren har sat "Uden for skalaen" i Ranger. De står
 *   IKKE i `columnOrders`, så motoren regner dem som en tom celle. Noten
 *   husker, at det var et valg, så Ranger ikke sætter dem ind igen som "nye"
 *   værdier, og motorens note om værdier uden for rækkefølgen ikke vises for
 *   dem (onlyOutsideScale).
 * - `categories`: kategoriernes navne i Kategorisér-reglernes rækkefølge, når
 *   kolonnen er lavet med Kategorisér. Ranger foreslår den rækkefølge.
 *
 * Et eget felt, som `columnOrders`, og af samme grund: det beskriver
 * kolonnen, ikke kørslen.
 *
 * @returns {{ outside: string[], categories: string[] }}  altid lister
 */
export function scaleNotesFor(cls, col) {
    const all = cls?.scaleNotes;
    const own = (all && typeof all === 'object' && !Array.isArray(all) && Object.hasOwn(all, col)) ? all[col] : null;
    const list = (key) => (own && typeof own === 'object' && Array.isArray(own[key])) ? rankSteps(own[key]) : [];
    return { outside: list('outside'), categories: list('categories') };
}

/**
 * Sæt (eller fjern) én liste i en kolonnes noter. En tom liste fjerner
 * nøglen, og en kolonne uden noter fjernes helt, så klassen ikke bærer tomme
 * poster rundt.
 */
export function setScaleNote(cls, col, key, values) {
    if (!cls || !col) return;
    const steps = rankSteps(values);
    let all = cls.scaleNotes;
    if (!all || typeof all !== 'object' || Array.isArray(all)) {
        if (steps.length === 0) return;
        all = cls.scaleNotes = {};
    }
    const own = (Object.hasOwn(all, col) && all[col] && typeof all[col] === 'object' && !Array.isArray(all[col]))
        ? { ...all[col] } : {};
    if (steps.length) own[key] = steps;
    else delete own[key];
    if (Object.keys(own).length) all[col] = own;
    else if (Object.hasOwn(all, col)) delete all[col];
}

/**
 * Er motorens note om værdier uden for rækkefølgen kun om værdier, læreren
 * selv har sat uden for skalaen? Så skal den ikke vises: læreren har valgt
 * det, og noten ville skælde ud over et valg.
 *
 * Afgøres på eleverne, ikke på `values`: motoren sender højst tre værdier.
 * Står blot én elev med en anden værdi (fx en efternøler med et nyt ord),
 * vises noten, som motoren skrev den.
 *
 * Afhænger af motorens kode 'unranked-values' (motor/engine/messages.js).
 *
 * @param {object} msg    motorens besked
 * @param {object} input  inputtet, beskeden er svar på
 * @param {Object<string, Set<string>>} outsideByColumn  kolonne → valueKey'er uden for skalaen
 */
export function onlyOutsideScale(msg, input, outsideByColumn) {
    if (!msg || msg.code !== 'unranked-values' || !outsideByColumn) return false;
    const rule = Number.isInteger(msg.rule) ? input?.rules?.[msg.rule] : null;
    const col = msg.column || rule?.column || '';
    const keys = Object.hasOwn(outsideByColumn, col) ? outsideByColumn[col] : null;
    if (!keys || keys.size === 0) return false;
    const ids = Array.isArray(msg.students) ? msg.students : [];
    if (ids.length === 0) {
        const values = Array.isArray(msg.values) ? msg.values : [];
        return values.length > 0 && values.every(v => keys.has(valueKey(v)));
    }
    const byId = new Map((input?.students || []).map(s => [String(s?.[ROW_ID] ?? ''), s]));
    return ids.every(id => {
        const row = byId.get(String(id));
        return !!row && keys.has(valueKey(ownCell(row, col)));
    });
}

/**
 * Hvilke værdier er sat uden for skalaen i inputtets rangerede kolonner?
 * Holdes uden for input (som ruleSources i engineInput.js), så motoren kun
 * får kontraktens felter. Sættes af buildEngineInput, læses af
 * coveredByRecipeHint (engineAnswer.js).
 */
export const outsideScaleOf = new WeakMap();

/**
 * Værdierne uden for skalaen i et input, som almindelige, sorterede lister
 * ({ kolonne: [valueKey, …] }), eller null, når der ingen er.
 *
 * Til nøglerne for "samme input" (checkKey i engineCheck.js og
 * inputFingerprint i engineRun.js). Tager læreren en NY værdi ud af skalaen,
 * er rækkefølgen, motoren får, præcis den samme som før (værdien stod aldrig
 * i den). Uden noterne i nøglen sendtes intet nyt tjek, og motorens note om
 * værdien blev stående, til noget andet ændrede sig. null, når der ingen er,
 * så nøglen for en klasse uden noter er præcis som før.
 */
export function outsideScalePlain(input) {
    const byCol = input ? outsideScaleOf.get(input) : null;
    if (!byCol) return null;
    const cols = Object.keys(byCol).sort();
    if (cols.length === 0) return null;
    const out = {};
    for (const col of cols) out[col] = [...byCol[col]].sort();
    return out;
}
