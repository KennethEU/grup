// students.js: eleverne. Række-id'er, kolonner, navne og opslag.

import { headerKey, nameParts, FULL_NAME_HEADERS } from './headerWords.js';

// ─── Elev-identitet ────────────────────────────────────────────────────────

/**
 * Navnet på det interne felt, der identificerer en elevrække.
 *
 * ÉT ledende underscore, så isInternalField() holder det ude af
 * Excel-eksporten, kolonnevælgerne og elevtabellen. Gruppemotoren får det
 * eksplicit tilføjet til sin CSV (se classStore).
 *
 * Identitet og visning er skilt ad: en tom celle eller to ens navne må ikke
 * gøre to elever til én. Lærerens valgte kolonne afgør kun, hvad der står på
 * gruppekortene.
 */
export const ROW_ID = '_rowId';

/**
 * Ældre _rowId'er er "r" efterfulgt af tal. Nye er "r-" efterfulgt af
 * tilfældige hextegn. Begge former skal genkendes og bevares.
 *
 * Nye id'er er 16 tegn (64 bit), ikke 128 bit. Et id står én gang pr. elev
 * PLUS én gang pr. medlem i hver gemt gruppe og hver af op til 50 sessioner.
 * For en fuld klasse (500 elever, 50 sessioner) fylder 64 bit 1802 KB mod
 * 2599 KB for 128 bit, og browserens kvote er cirka 5 MB for HELE appen.
 *
 * 64 bit er rigeligt: en ny elev må ikke arve id'et fra en SLETTET elev, der
 * stadig står i en aftale eller en gammel session (levende rækker er dækket
 * af `reserved` nedenfor). Selv 5.000 elever giver under 1 ud af 10^12 for
 * et sammenfald.
 *
 * Id'er på 32 tegn findes også i gemte data og er lige så gyldige, derfor
 * intervallet {16,32}.
 *
 * Bruges til at kende forskel på et ID og et NAVN. Et id må aldrig stå på et
 * gruppekort, en udskrift eller i en kopieret liste. Det er kun en nøgle.
 */
export const ROW_ID_PATTERN = /^(?:r\d+|r-[a-f0-9]{16,32})$/;

/** Antal tilfældige bytes i et nyt _rowId: 8 bytes = 16 hextegn = 64 bit. */
const ROW_ID_BYTES = 8;

/**
 * Et unikt id til en gemt session eller kørsel.
 *
 * crypto.randomUUID findes kun i en sikker kontekst (https, localhost).
 * getRandomValues virker overalt og er reserven.
 */
export function newUuid() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Kolonnerne i elevrækkerne: nøglerne fra ALLE rækker, i den rækkefølge de
 * først optræder (første række bestemmer rækkefølgen, andre lægger kun til).
 *
 * Ikke bare `Object.keys(data[0])`: mangler den første elev en nøgle (fx i en
 * håndredigeret backup), må kolonnen ikke forsvinde fra gem og motor.
 */
export function columnsOfRows(rows) {
    const seen = new Set();
    const out = [];
    for (const row of (Array.isArray(rows) ? rows : [])) {
        if (!row || typeof row !== 'object') continue;
        for (const key of Object.keys(row)) {
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(key);
        }
    }
    return out;
}

/**
 * Er feltet et internt UI-felt på en elevrække?
 *
 * ÉT ledende underscore (`_excluded`, `_rowId`) = internt: det må hverken ud i
 * lærerens Excel-eksport, kolonnevælgerne eller elevtabellen. TO underscores
 * (`__MatrixSource__`) er derimod et ægte grupperings-input og bliver.
 *
 * Bor her, fordi både motor-stien og eksport-stien skal svare det samme.
 */
export function isInternalField(key) {
    return typeof key === 'string' && key.startsWith('_') && !key.startsWith('__');
}

/**
 * Kolonnerne, læreren skal SE: i elevlisten, i menuerne, i regelbyggeren.
 *
 * IKKE det samme spørgsmål som `isInternalField()`. `__MatrixSource__` er et
 * ægte grupperings-input, som skal med i motorens CSV og overleve et gem.
 * Men det er programmets eget mærke, og læreren skal hverken kunne slette
 * det, kategorisere efter det eller lægge en regel på det. Matrixdannelsen
 * har i forvejen sin egen hårde Fordel-regel på kolonnen.
 *
 * Brug denne funktion frem for `isInternalField()` i alt, læreren ser, ellers
 * siver `__MatrixSource__` ud i menuerne.
 */
export function teacherColumns(columns) {
    if (!Array.isArray(columns)) return [];
    return columns.filter(c => typeof c === 'string'
        && !isInternalField(c)
        && !c.startsWith('__'));
}

/**
 * Giv hver række et _rowId, hvis den mangler et eller har et, der allerede er
 * brugt (sker, når en række kopieres). Idempotent: kald den så tit du vil.
 *
 * Nye id'er er tilfældige, så en ny elev aldrig arver en slettet elevs aftaler
 * eller plads i gemte grupper. Tilfældige id'er kræver ingen separat tæller,
 * der kan gå tabt ved fortryd, backup eller genindlæsning.
 *
 * @returns {number} hvor mange rækker der fik tildelt et nyt id
 */
export function ensureRowIds(data) {
    if (!Array.isArray(data)) return 0;

    const reserved = new Set(data.map(row => row && row[ROW_ID]));

    let added = 0;
    const seen = new Set();
    for (const row of data) {
        if (!row || typeof row !== 'object') continue;
        const v = row[ROW_ID];
        if (typeof v === 'string' && ROW_ID_PATTERN.test(v) && !seen.has(v)) {
            seen.add(v);
            continue;
        }
        let id;
        do {
            // getRandomValues virker også på HTTP; randomUUID kræver HTTPS.
            const bytes = crypto.getRandomValues(new Uint8Array(ROW_ID_BYTES));
            id = `r-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
        } while (reserved.has(id));
        row[ROW_ID] = id;
        reserved.add(id);
        seen.add(id);
        added++;
    }
    return added;
}

/**
 * Oversæt navne-referencer i en klasse uden _rowId.
 *
 * I sådanne data er lærerens valgte kolonne identiteten, så alt, der peger på
 * en elev (undgåelser, gemte grupper, låste grupper), er navne-strenge. De
 * oversættes til _rowId, som motoren regner i.
 *
 * Kaldes ved hver klasse-indlæsning og er idempotent: er alle referencer
 * allerede _rowId'er, laver den ingenting.
 *
 * To ens navne fordeles på forskellige elevrækker i rækkefølge inden for
 * hvert gruppesæt. Deres oprindelige indbyrdes placering kan ikke udledes
 * bagudrettet; _rowId fjerner den tvetydighed for nye fordelinger.
 *
 * @param {Object|Array} cls  klassen (eller bare dens elevrækker)
 * @param {string} oldIdCol   kolonnen, der var identiteten; udledes hvis tom
 * @param {Object} refs       { separations, togetherGroups, preferGroups, groupSets }
 *                            der skal oversættes
 * @returns {{ rowIdsAdded: number, refsRemapped: number }}
 */
export function migrateRefsToRowIds(cls, oldIdCol, refs = {}) {
    const data = Array.isArray(cls) ? cls : (cls && cls.data);
    // Elevernes _rowId FØR ensureRowIds. Et id, appen ikke selv laver (fx
    // tallet 7 eller "R1" i en backup, der er rettet i hånden), får et nyt.
    // Grupper og aftaler peger stadig på det gamle, så de oversættes nedenfor.
    const idsBefore = Array.isArray(data) ? data.map(row => row && row[ROW_ID]) : [];
    const rowIdsAdded = ensureRowIds(data);

    // Uden en ID-kolonne kan navne-referencer ikke oversættes. Mangler
    // `id_column`, bruges den første synlige kolonne.
    if (!oldIdCol && cls && Array.isArray(cls.columns)) {
        oldIdCol = teacherColumns(cls.columns)[0];
    }
    if (!oldIdCol && Array.isArray(data) && data[0]) {
        oldIdCol = teacherColumns(Object.keys(data[0]))[0];
    }

    // Gammel værdi -> ALLE elever, der havde den, i rækkefølge. To elever med
    // samme navn står altså som to poster under samme nøgle.
    const rows = Array.isArray(data) ? data : [];
    const byOldValue = new Map();
    if (oldIdCol) {
        for (const row of rows) {
            if (!row) continue;
            const key = String(row[oldIdCol] ?? '').trim();
            if (!key) continue;
            if (!byOldValue.has(key)) byOldValue.set(key, []);
            byOldValue.get(key).push(row[ROW_ID]);
        }
    }
    const knownRowIds = new Set(rows.map(r => r && r[ROW_ID]));

    // Gammelt id -> nyt id, for de elever, der lige har fået et nyt
    // (450. gennemsyn). Før blev grupperne til spøgelser med navnet "7", og
    // alle aftaler pegede på elever, der ikke fandtes. Står det gamle id på
    // flere rækker, gælder det den første, som opslaget i findRowById().
    // Et gammelt id, som en anden elev stadig har, røres ikke: det er hendes.
    const replacedIds = new Map();
    rows.forEach((row, i) => {
        if (!row || typeof row !== 'object') return;
        const before = idsBefore[i];
        if (before == null || before === row[ROW_ID]) return;
        const key = String(before).trim();
        if (!key || knownRowIds.has(key) || replacedIds.has(key)) return;
        replacedIds.set(key, row[ROW_ID]);
    });

    let refsRemapped = 0;

    // Id'er uddeles fra en PULJE, én ad gangen. Står "Anna Hansen" to steder
    // inden for samme pulje, KAN det ikke være den samme Anna, så de får hver
    // sin, og ingen Anna står to steder eller forsvinder.
    const makePool = () => {
        const pool = new Map();
        for (const [k, ids] of byOldValue) pool.set(k, ids.slice());
        return pool;
    };

    // En reference, der ALLEREDE er et _rowId, lægger beslag på sin elev, så en
    // navne-reference et andet sted i puljen ikke uddeler den samme elev igen.
    const claim = (pool, rowId) => {
        for (const ids of pool.values()) {
            const i = ids.indexOf(rowId);
            if (i !== -1) { ids.splice(i, 1); return; }
        }
    };
    const claimAll = (pool, values) => {
        for (const v of values) {
            const s = memberIdStr(v);
            if (knownRowIds.has(s)) claim(pool, s);
            else if (replacedIds.has(s)) claim(pool, replacedIds.get(s));
        }
    };

    const translateOne = (pool, value) => {
        const v = memberIdStr(value);
        if (knownRowIds.has(v)) return v;              // allerede migreret
        if (replacedIds.has(v)) { refsRemapped++; return replacedIds.get(v); }
        const queue = pool.get(v);
        if (queue && queue.length > 0) { refsRemapped++; return queue.shift(); }
        // Flere referencer end elever med det navn, eller et ukendt navn:
        // eleven findes ikke længere og bliver et spøgelse.
        return v;
    };

    // Hver undgåelse er sin egen pulje: eleverne i ÉN undgåelse er forskellige,
    // men den samme elev må gerne optræde i flere undgåelser.
    for (const sep of [...(refs.separations || []), ...(refs.togetherGroups || []),
        ...(refs.preferGroups || [])]) {
        if (!sep || !Array.isArray(sep.ids)) continue;
        const pool = makePool();
        claimAll(pool, sep.ids);
        sep.ids = sep.ids.map(v => translateOne(pool, v));
    }

    // Hvert gruppesæt deler ÉN pulje på tværs af alle sine grupper, fordi
    // sættet er en opdeling: en elev sidder i præcis én gruppe. Stam- og
    // matrixgrupper er to uafhængige opdelinger og får derfor hver sin pulje.
    for (const groups of (refs.groupSets || [])) {
        if (!groups) continue;
        const pool = makePool();
        for (const g of groups) {
            if (g && Array.isArray(g.members)) claimAll(pool, g.members);
        }
        for (const g of groups) {
            if (!g || !Array.isArray(g.members)) continue;
            g.members = g.members.map(m => {
                const id = translateOne(pool, m);
                const isObject = typeof m === 'object' && m !== null;
                // Behold navnet, så en slettet elev stadig kan vises, men KUN
                // hvis det ER et navn. Et allerede migreret medlem er fx
                // strengen "r12", og et id må aldrig vises som navn.
                const rawName = String((isObject ? (m.name ?? m.id) : m) ?? '').trim();
                // Et gammelt id er heller ikke et navn ("7" må ikke stå på kortet).
                if (!rawName || ROW_ID_PATTERN.test(rawName) || replacedIds.has(rawName)) {
                    if (!isObject) return id;           // ren streng forbliver ren streng
                    const { name, ...rest } = m;      // det ubrugelige navn ryger ud
                    return { ...rest, id };
                }
                return { ...(isObject ? m : {}), id, name: rawName };
            });
        }
    }

    return { rowIdsAdded, refsRemapped };
}

/** Vises når en elev ikke har nogen værdi i visningskolonnen. */
export const UNNAMED_STUDENT = '(uden navn)';

/** Normalisér et gruppemedlem (id-streng eller {id, name}) til en trimmet id-streng. */
export function memberIdStr(m) {
    return String(typeof m === 'object' && m !== null ? (m.id ?? m.name ?? '') : m).trim();
}

/**
 * Slå én elevrække op på dens _rowId.
 *
 * ÉT sted, fordi `memberDisplayName()` og `isMemberAbsent()` skal finde
 * nøjagtig den samme række. Ellers kan et navn og et fraværs-flueben handle
 * om hver sin elev.
 *
 * `byId` er et FÆRDIGT opslagskort (se `studentById` i lookups.js). Uden det
 * gennemløbes hele elevlisten pr. opslag, og gruppekortene spørger flere gange
 * pr. elev pr. gentegning. Kortet bygges med FØRSTE række pr. id, præcis som
 * `.find()`, så to elever med samme _rowId opfører sig ens begge veje.
 */
function findRowById(rows, id, byId) {
    if (byId) return byId.get(id) || undefined;
    const list = Array.isArray(rows) ? rows : [];
    return list.find(s => s && String(s[ROW_ID] ?? '').trim() === id);
}

/**
 * Sortér elev-id'er efter den rækkefølge, eleverne står i på ELEVLISTEN.
 *
 * Id'erne er tilfældige, så en sortering på selve id'et ville give en
 * tilfældig rækkefølge i banneret, i Aftaler-vinduet og i konflikt-beskederne.
 * Rækkefølgen på skærmen skal aldrig hvile på, hvordan en nøgle ser ud.
 *
 * Ukendte id'er (en slettet elev, der stadig står i en gammel aftale) lægges
 * bagest i den orden, de kom i.
 *
 * @param {string[]} ids
 * @param {Array} data   klassens elevrækker
 * @returns {string[]} en ny liste; input røres ikke
 */
export function orderIdsByRow(ids, data) {
    const list = Array.isArray(ids) ? ids : [];
    const rows = Array.isArray(data) ? data : [];
    const at = new Map();
    rows.forEach((s, i) => {
        const id = s && String(s[ROW_ID] ?? '').trim();
        if (id && !at.has(id)) at.set(id, i);
    });
    return [...list].sort((a, b) => {
        const ai = at.has(a) ? at.get(a) : Infinity;
        const bi = at.has(b) ? at.get(b) : Infinity;
        if (ai !== bi) return ai - bi;
        return 0;   // begge ukendte: bevar deres indbyrdes orden
    });
}

/**
 * Byg opslagskortet fra en elevliste. Bruges af `lookups.js` (Vue-computed)
 * og af JS-modulerne, der selv slår mange medlemmer op i træk.
 */
export function buildStudentIndex(data) {
    const map = new Map();
    const rows = Array.isArray(data) ? data : [];
    for (const s of rows) {
        if (!s) continue;
        const id = String(s[ROW_ID] ?? '').trim();
        // Første række vinder, samme svar som `.find()` ved dublet-id'er.
        if (id && !map.has(id)) map.set(id, s);
    }
    return map;
}

/**
 * En navne-funktion til mange opslag i træk: (id) → navnet, som
 * `memberDisplayName()` giver det. Opslagskortet bygges ved første kald og
 * kun én gang. Bruges, hvor en besked kan nævne hele holdet (fx "Opdel: 150
 * elever har ikke udfyldt …"), så hvert navn ikke gennemløber hele listen.
 * Nævner beskeden ingen, bygges intet kort.
 *
 * @param {Array}  data           klassens elevrækker
 * @param {string} displayColumn  lærerens valgte kolonne
 */
export function nameLookup(data, displayColumn) {
    let byId = null;
    return (id) => {
        if (!byId) byId = buildStudentIndex(data);
        return memberDisplayName(id, data, displayColumn, byId);
    };
}

/**
 * Navnet der skal STÅ på et gruppemedlem.
 *
 * Medlemmer bæres rundt som _rowId, så navnet slås op i klassen via lærerens
 * valgte visningskolonne. Findes eleven ikke længere (spøgelse), bruges det
 * navn, medlemmet fik med, da gruppen blev dannet. En ren id-streng har intet
 * navn med og falder igennem til UNNAMED_STUDENT.
 *
 * Ren funktion (ingen state-import), så den kan bruges fra både
 * Vue-komponenter og JS-modulerne uden cirkulære imports.
 *
 * @param {string|Object} m         medlemmet
 * @param {Array}  data             klassens elevrækker
 * @param {string} displayColumn    lærerens valgte kolonne
 * @param {Map}    [byId]           færdigt opslagskort, se findRowById()
 */
export function memberDisplayName(m, data, displayColumn, byId) {
    const id = memberIdStr(m);
    const student = findRowById(data, id, byId);

    if (student && displayColumn) {
        const val = String(student[displayColumn] ?? '').trim();
        if (val) return val;
    }
    if (!student) {
        // Objekt-medlemmer bærer navnet med fra da gruppen blev dannet.
        // Ligner det gemte "navn" et _rowId, ER det ikke et navn (ældre data
        // kan bære id'et som sit eget navn).
        const stored = (typeof m === 'object' && m !== null) ? String(m.name ?? '').trim() : '';
        if (stored && !ROW_ID_PATTERN.test(stored)) return stored;
        // Ren streng, der IKKE ligner et _rowId: en umigreret reference, hvor
        // værdien selv er navnet. Vis den, så navnet ikke tabes.
        if (id && !ROW_ID_PATTERN.test(id)) return id;
    }
    return UNNAMED_STUDENT;
}

/**
 * Er medlemmet en elev, der ikke er i klassen længere (et spøgelse)?
 *
 * Slet i elevlisten og Erstat elevlisten lader eleven stå i grupperne som
 * `{ id, name, isGhost }` (forslag W1), så kortet kan vise navnet. Men på
 * udskriften, Vis for klassen og i Kopiér/Excel må eleven ikke stå, som om
 * eleven stadig går i klassen. Alle udgange spørger HER.
 *
 * Kun objekt-medlemmer med `isGhost` og uden række. En ren streng uden række
 * er en umigreret navnereference, ikke en udmeldt elev. Fortrydes sletningen,
 * findes rækken igen, og medlemmet er en almindelig elev.
 *
 * @param {string|Object} m   medlemmet
 * @param {Array}  data       klassens elevrækker
 * @param {Map}    [byId]     færdigt opslagskort, se findRowById()
 * @returns {boolean}
 */
export function isMemberGone(m, data, byId) {
    if (!(typeof m === 'object' && m !== null && m.isGhost)) return false;
    return !findRowById(data, memberIdStr(m), byId);
}

/**
 * Er dette gruppemedlem markeret fraværende i elevlisten?
 *
 * "Fraværende" har to indgange: papirkurven på gruppekortet og "Til
 * stede"-fluebenet i elevlisten. Kun papirkurven fjerner eleven fra gruppen.
 * Derfor spørger gruppekortet, udskriften og den kopierede liste HER, så de
 * svarer det samme.
 *
 * Et spøgelse (medlem, hvis elevrække er slettet) er IKKE fraværende. Det er
 * en anden tilstand med sin egen markering.
 *
 * Ren funktion (ingen state-import), af samme grund som memberDisplayName.
 *
 * @param {string|Object} m     medlemmet
 * @param {Array}  data         klassens elevrækker
 * @param {Map}    [byId]       færdigt opslagskort, se findRowById()
 * @returns {boolean}
 */
export function isMemberAbsent(m, data, byId) {
    const id = memberIdStr(m);
    const student = findRowById(data, id, byId);
    return !!(student && student._excluded);
}

/**
 * Fjern kolonner, der er HELT tomme: både overskrift og alle celler.
 *
 * Excel gemmer et "brugt område", der ofte er langt bredere end de faktiske
 * data. sheet_to_csv skriver hele området ud, så en elevliste med 3 kolonner
 * kommer ind som "Navn,Køn,Emne,,,,,,,,,". Uden oprydning ville de tomme
 * felter blive til kolonner, der hedder "Uden navn", "Uden navn_2" osv. Det samme sker, når
 * man kopierer et helt kolonneudvalg (A:L) fra Excel.
 *
 * En kolonne med en overskrift, men uden data, røres IKKE. Den er bevidst
 * (læreren vil udfylde den senere). Kun kolonner uden ét eneste tegn ryger.
 *
 * @param {string[][]} rows  Output fra parseCSV
 * @returns {{ rows: string[][], removed: number }}
 */
export function stripEmptyColumns(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return { rows: [], removed: 0 };

    let maxCols = 0;
    for (const r of rows) if (r.length > maxCols) maxCols = r.length;

    // Find de kolonne-indeks, der har mindst ét ikke-tomt felt et sted.
    const keep = [];
    for (let c = 0; c < maxCols; c++) {
        let hasContent = false;
        for (const r of rows) {
            const cell = r[c];
            if (cell !== undefined && cell !== null && String(cell).trim() !== '') {
                hasContent = true;
                break;
            }
        }
        if (hasContent) keep.push(c);
    }

    const removed = maxCols - keep.length;
    if (removed === 0) return { rows, removed: 0 };

    return {
        rows: rows.map(r => keep.map(c => (r[c] !== undefined ? r[c] : ''))),
        removed,
    };
}

/**
 * Gør de fjernede elever til spøgelser i grupperne: `{ id, name, isGhost }`,
 * samme form som Historik og "Tidligere kørsler" bruger (withFrozenNames i
 * runHistory.js). Uden det står en slettet eller udmeldt elev som "(uden
 * navn)" på de grupper, der allerede er dannet, for et medlem er en ren
 * `_rowId`, og rækken med navnet er væk (forslag W1, Kenneth 12/12 2026).
 *
 * `memberIdStr()` svarer det samme for de to former, så låse, opslag og
 * motoren er upåvirkede. Et medlem, der allerede er et objekt, får navnet
 * sat, hvis det mangler. Ren funktion: grupperne kopieres, kun når noget
 * ændres.
 *
 * @param {Array|null} groups   gruppesættet (stam eller matrix)
 * @param {Map<string,string>} names  id → navn på de fjernede elever
 * @returns {{ groups: Array|null, changed: boolean }}
 */
export function ghostRemovedMembers(groups, names) {
    if (!Array.isArray(groups) || !names || names.size === 0) return { groups, changed: false };
    let changed = false;
    const out = groups.map(g => {
        if (!g || !Array.isArray(g.members)) return g;
        let touched = false;
        const members = g.members.map(m => {
            const id = memberIdStr(m);
            if (!id || !names.has(id)) return m;
            if (typeof m === 'object' && m !== null && m.isGhost && m.name) return m;
            touched = true;
            const name = names.get(id) || (typeof m === 'object' && m !== null ? m.name : '') || UNNAMED_STUDENT;
            return { id, name, isGhost: true, _ghost: true };
        });
        if (!touched) return g;
        changed = true;
        return { ...g, members };
    });
    return { groups: changed ? out : groups, changed };
}

// ─── Vis-kolonnen ved en ny klasse ────────────────────────────────────────

// Kolonnenavne, der betyder elevens navn. Små bogstaver.
// Ordlisten står i headerWords.js (FULL_NAME_HEADERS).
const NAME_HEADERS = FULL_NAME_HEADERS;

// En celle, der kun er et løbenummer: "1", "12." eller "3)".
const RUNNING_NUMBER = /^\d{1,4}[.)]?$/;

/** Er cellerne løbenumre, der tæller op med én ad gangen (1, 2, 3 …)? */
export function isNumberColumn(cells) {
    const list = cells.map(c => String(c ?? '').trim());
    if (!list.length || !list.every(v => RUNNING_NUMBER.test(v))) return false;
    const numbers = list.map(v => parseInt(v, 10));
    return numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1);
}

/**
 * Hvilken kolonne skal gruppekortene vise, når en klasse oprettes? (Kritisk
 * gennemgang 2.20.) Før var det altid den første, så "Nr. | Navn" gav kort
 * med tal.
 *
 *  1. en kolonne, der hedder Navn, Elev eller lignende;
 *  2. ellers Fornavn, når klassen har både Fornavn og Efternavn, også når
 *     Efternavn står først (462. gennemsyn; før stod efternavnene alene på
 *     gruppekortene);
 *  3. ellers den første kolonne, hvor mindst halvdelen af de udfyldte celler
 *     ikke er et løbenummer;
 *  4. ellers den første kolonne.
 *
 * @param {string[]} headers
 * @param {object[]} rows
 * @returns {string|undefined}
 */
export function pickDisplayColumn(headers, rows) {
    const cols = (Array.isArray(headers) ? headers : []).filter(h => typeof h === 'string' && h && !isInternalField(h));
    if (!cols.length) return undefined;
    const byName = cols.find(c => NAME_HEADERS.has(headerKey(c)));
    if (byName) return byName;
    const parts = nameParts(cols);
    if (parts) return parts.first;
    const list = Array.isArray(rows) ? rows : [];
    const textual = cols.find(c => {
        const filled = list.map(r => String(r?.[c] ?? '').trim()).filter(Boolean);
        if (!filled.length) return false;
        const numbers = filled.filter(v => RUNNING_NUMBER.test(v)).length;
        return numbers * 2 <= filled.length;
    });
    return textual || cols[0];
}
