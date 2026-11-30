// students.js — eleverne: række-id'er, kolonner, navne og opslag.
// (Delt ud af utils.js 30/11 2026. Al kode er flyttet uændret.)

// ─── Elev-identitet ────────────────────────────────────────────────────────

/**
 * Navnet på det interne felt der identificerer en elevrække.
 *
 * ÉT ledende underscore, så isInternalField() automatisk holder det ude af
 * Excel-eksporten, af kolonnevælgerne og af elevtabellen. Gruppemotoren har
 * brug for det og får det eksplicit tilføjet til sin CSV (se classStore).
 *
 * Hvorfor overhovedet: før var lærerens valgte kolonne BÅDE identitet og
 * visning. Det gjorde en tom celle fatal (rækken kunne ikke refereres) og to
 * ens navne til én elev. De to roller er nu skilt ad — det her er identiteten,
 * og lærerens valg er kun et spørgsmål om hvad der står på gruppekortene.
 */
export const ROW_ID = '_rowId';

/**
 * Gamle _rowId'er er "r" efterfulgt af tal. Nye er "r-" efterfulgt af
 * tilfældige hextegn. Begge former skal genkendes og bevares.
 *
 * Længden er 16 tegn (64 bit) og ikke 128 bit, som det først blev skrevet.
 * Et id fylder nemlig ikke ét sted, men ét pr. elev PLUS ét pr. medlem i
 * hver gemt gruppe, hver matrixgruppe og hver af de op til 50 sessioner i
 * historikken. Målt på en fuld klasse (500 elever, 50 sessioner med både
 * stam- og matrixgrupper): sekventielle id'er fylder 1094 KB, 128 bit fylder
 * 2599 KB og 64 bit 1802 KB. Browserens kvote er ~5 MB for HELE appen, og
 * der er ingen server at lægge resten på — de 800 KB er en klasse mere.
 *
 * 64 bit er rigeligt til det, tilfældigheden skal: en ny elev må ikke arve
 * et id, en SLETTET elev stadig står med i en aftale eller en gammel session
 * (levende rækker er dækket af `reserved` nedenfor). Selv 5.000 elever over
 * en klasses levetid giver under 1 ud af 10^12 for et sammenfald.
 *
 * Intervallet {16,32} står der, fordi 32-tegns-id'er nåede at blive udstedt
 * af en enkelt bygning. De er lige så gyldige — de skal bare ikke laves flere af.
 *
 * Bruges til at kende forskel på et ID og et NAVN. Et id må aldrig stå på et
 * gruppekort, en udskrift eller i en kopieret liste — det er kun en nøgle.
 */
export const ROW_ID_PATTERN = /^(?:r\d+|r-[a-f0-9]{16,32})$/;

/** Antal tilfældige bytes i et nyt _rowId — 8 bytes = 16 hextegn = 64 bit. */
const ROW_ID_BYTES = 8;

/**
 * Et unikt id til en gemt session eller kørsel.
 *
 * crypto.randomUUID findes kun i en sikker kontekst (https, localhost); på en
 * skoleserver uden https ville det kaste, og "Gem session" ville dø uden
 * forklaring. getRandomValues virker overalt.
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
 * Kolonnerne i elevrækkerne — nøglerne fra ALLE rækker, i den rækkefølge de
 * først optræder (første række bestemmer rækkefølgen, andre lægger kun til).
 *
 * Før stod `Object.keys(data[0])` fire steder: ved gem (updateClass), i
 * CSV'en til motoren, i ensretningen af store/små bogstaver og ved
 * indlæsning. Manglede den første elev en nøgle — en ældre klasse eller en
 * håndredigeret backup — forsvandt kolonnen fra kolonnelisten ved næste gem
 * og nåede aldrig motoren, mens cellerne lå usynligt i de andre rækker.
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
 * Bor her — og ikke i classStore.js — fordi både motor-stien og eksport-stien
 * skal svare det samme på spørgsmålet.
 */
export function isInternalField(key) {
    return typeof key === 'string' && key.startsWith('_') && !key.startsWith('__');
}

/**
 * Kolonnerne læreren skal SE — i elevlisten, i menuerne, i regelbyggeren.
 *
 * IKKE det samme spørgsmål som `isInternalField()`, og forskellen er hele
 * grunden til at funktionen findes. `__MatrixSource__` er ikke et internt
 * felt: det er et ægte grupperings-input, som skal med i motorens CSV og
 * overleve et gem. Men det er programmets eget mærke, ikke en kolonne læreren
 * har lavet, og hun skal hverken kunne slette det, kategorisere efter det
 * eller lægge en regel på det — matrixdannelsen har i forvejen sin egen hårde
 * Fordel-regel på kolonnen, og en regel mere ville trække i den modsatte
 * retning.
 *
 * Reglen stod før skrevet i hånden som `!c.startsWith('_')` seks steder. Den
 * er rigtig, men den LIGNER en fejl — den næste der rydder op, retter den til
 * `isInternalField()`, og så siver `__MatrixSource__` ud i lærerens menuer.
 * Derfor ét navn i stedet.
 */
export function teacherColumns(columns) {
    if (!Array.isArray(columns)) return [];
    return columns.filter(c => typeof c === 'string'
        && !isInternalField(c)
        && !c.startsWith('__'));
}

/**
 * Giv hver række et _rowId hvis den mangler et — eller har et der allerede er
 * brugt (sker når en række kopieres). Idempotent: kald den så tit du vil.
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
 * Migrér en klasse gemt FØR _rowId fandtes.
 *
 * Dengang var lærerens valgte kolonne selve identiteten, så alt der peger på
 * en elev — undgåelser, gemte grupper, låste grupper — indeholder navne-
 * strenge. De skal oversættes til _rowId, ellers matcher de ingenting når
 * motoren nu regner i _rowId.
 *
 * Kaldes ved hver klasse-indlæsning og er idempotent: er alle referencer
 * allerede _rowId'er, laver den ingenting.
 *
 * To ens navne fordeles på forskellige elevrækker i rækkefølge inden for
 * hvert gruppesæt. Deres oprindelige indbyrdes placering kan ikke udledes
 * bagudrettet; _rowId fjerner den tvetydighed for nye fordelinger.
 *
 * @param {Object|Array} cls  klassen (eller bare dens elevrækker)
 * @param {string} oldIdCol   kolonnen der var identitet før; udledes hvis tom
 * @param {Object} refs       { separations, groupSets } der skal oversættes
 * @returns {{ rowIdsAdded: number, refsRemapped: number }}
 */
export function migrateRefsToRowIds(cls, oldIdCol, refs = {}) {
    const data = Array.isArray(cls) ? cls : (cls && cls.data);
    const rowIdsAdded = ensureRowIds(data);

    // Uden en gammel ID-kolonne kan navne-referencer ikke oversættes. De ældste
    // klasser fik aldrig `id_column` skrevet ned; dengang faldt appen tilbage
    // på den første synlige kolonne, så det gør vi også her.
    if (!oldIdCol && cls && Array.isArray(cls.columns)) {
        oldIdCol = teacherColumns(cls.columns)[0];
    }
    if (!oldIdCol && Array.isArray(data) && data[0]) {
        oldIdCol = teacherColumns(Object.keys(data[0]))[0];
    }

    // Gammel værdi -> ALLE elever der havde den, i rækkefølge. To elever med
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

    let refsRemapped = 0;

    // Id'er uddeles fra en PULJE, én ad gangen. Står "Anna Hansen" to steder
    // inden for samme pulje, KAN det ikke være den samme Anna — så de får hver
    // sin. Uden det pegede begge referencer på den første Anna: hun stod to
    // steder på én gang, og den anden Anna forsvandt ud af alle grupper.
    const makePool = () => {
        const pool = new Map();
        for (const [k, ids] of byOldValue) pool.set(k, ids.slice());
        return pool;
    };

    // En reference der ALLEREDE er et _rowId lægger beslag på sin elev, så en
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
        }
    };

    const translateOne = (pool, value) => {
        const v = memberIdStr(value);
        if (knownRowIds.has(v)) return v;              // allerede migreret
        const queue = pool.get(v);
        if (queue && queue.length > 0) { refsRemapped++; return queue.shift(); }
        // Flere referencer end elever med det navn, eller et ukendt navn:
        // eleven findes ikke længere → bliver et spøgelse, som før.
        return v;
    };

    // Hver undgåelse er sin egen pulje: eleverne i ÉN undgåelse er forskellige,
    // men den samme elev må gerne optræde i flere undgåelser.
    for (const sep of [...(refs.separations || []), ...(refs.togetherGroups || [])]) {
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
                // Behold navnet fra dengang, så en slettet elev stadig kan
                // vises — men KUN hvis det ER et navn. Et medlem der allerede
                // er migreret, er strengen "r12", og den blev sat som navn på
                // sig selv. Blev eleven siden slettet, havde kortet ikke andet
                // at vise frem, og læreren fik "r12" at se på gruppekortet, på
                // udskriften og i den kopierede liste. Id'er er til opslag —
                // aldrig til at læse.
                const rawName = String((isObject ? (m.name ?? m.id) : m) ?? '').trim();
                if (!rawName || ROW_ID_PATTERN.test(rawName)) {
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
 * nøjagtig den samme række — ellers kan et navn og et fraværs-flueben komme
 * til at handle om hver sin elev.
 *
 * `byId` er et FÆRDIGT opslagskort (se `studentById` i lookups.js). Uden det
 * gennemløbes hele elevlisten pr. opslag, og gruppekortene spørger seks gange
 * pr. elev pr. gennemtegning — ved 300 elever blev det målbart (48,5 ms for at
 * tegne alle kort om). Kortet skal bygges med FØRSTE række pr. id, præcis som
 * `.find()` gør, så to elever med samme _rowId opfører sig ens begge veje.
 */
function findRowById(rows, id, byId) {
    if (byId) return byId.get(id) || undefined;
    const list = Array.isArray(rows) ? rows : [];
    return list.find(s => s && String(s[ROW_ID] ?? '').trim() === id);
}

/**
 * Sortér elev-id'er efter den rækkefølge, eleverne står i på ELEVLISTEN.
 *
 * HVORFOR: en undgåelse og en Skal sammen-aftale gemte deres id'er
 * `.sort()`et — altså alfabetisk på selve id'et. Så længe id'erne var "r1",
 * "r2", … faldt den sortering tilfældigvis sammen med rækkefølgen i listen,
 * og beskederne læste "Anna og Bo". Med tilfældige id'er er den sammenhæng
 * væk, og de samme to elever kunne stå "Bo og Anna" i dag og omvendt i
 * morgen — i banneret om en brudt undgåelse, i Aftaler-vinduet og i
 * konflikt-beskederne.
 *
 * Rækkefølgen på skærmen skal aldrig hvile på, hvordan en nøgle ser ud.
 * Ukendte id'er (en slettet elev, der stadig står i en gammel aftale) lægges
 * bagest i den orden, de kom i — de skal med, bare ikke forrest.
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
 * og af de gamle JS-moduler, der selv slår mange medlemmer op i træk.
 */
export function buildStudentIndex(data) {
    const map = new Map();
    const rows = Array.isArray(data) ? data : [];
    for (const s of rows) {
        if (!s) continue;
        const id = String(s[ROW_ID] ?? '').trim();
        // Første række vinder — samme svar som `.find()` ved dublet-id'er.
        if (id && !map.has(id)) map.set(id, s);
    }
    return map;
}

/**
 * En navne-funktion til mange opslag i træk: (id) → navnet, som
 * `memberDisplayName()` giver det. Opslagskortet bygges FØRST ved første
 * kald, og kun én gang. Bruges, hvor en besked kan nævne hele holdet (fx
 * "Opdel: 150 elever har ikke udfyldt …"): uden kortet gennemløb hvert navn
 * hele den reaktive elevliste, så beskeden kostede kvadratet på holdets
 * størrelse (219. tematik, 181. gennemsyn). Nævner beskeden ingen, bygges
 * intet kort.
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
 * navn medlemmet fik med sig, dengang gruppen blev dannet — en ren id-streng
 * har intet navn med og falder derfor igennem til UNNAMED_STUDENT.
 *
 * Ren funktion (ingen state-import) så den kan bruges fra både Vue-komponenter
 * og de gamle JS-moduler uden cirkulære imports.
 *
 * @param {string|Object} m         medlemmet
 * @param {Array}  data             klassens elevrækker
 * @param {string} displayColumn    lærerens valgte kolonne
 * @param {Map}    [byId]           færdigt opslagskort — se findRowById()
 */
export function memberDisplayName(m, data, displayColumn, byId) {
    const id = memberIdStr(m);
    const student = findRowById(data, id, byId);

    if (student && displayColumn) {
        const val = String(student[displayColumn] ?? '').trim();
        if (val) return val;
    }
    if (!student) {
        // Objekt-medlemmer bærer navnet med fra dengang gruppen blev dannet.
        // Ligner det gemte "navn" et _rowId, ER det ikke et navn — ældre data
        // kan bære id'et som sit eget navn, og så stod der "r12" på kortet.
        const stored = (typeof m === 'object' && m !== null) ? String(m.name ?? '').trim() : '';
        if (stored && !ROW_ID_PATTERN.test(stored)) return stored;
        // Ren streng der IKKE ligner et _rowId: en umigreret reference, hvor
        // værdien selv var navnet. Vis den frem for at tabe navnet på gulvet.
        if (id && !ROW_ID_PATTERN.test(id)) return id;
    }
    return UNNAMED_STUDENT;
}

/**
 * Er dette gruppemedlem markeret fraværende i elevlisten?
 *
 * "Fraværende" har to indgange i appen — papirkurven på gruppekortet og
 * "Til stede"-fluebenet i elevlisten — men kun papirkurven fjerner eleven fra
 * gruppen. Sætter læreren fluebenet, bliver eleven stående på gruppekortet,
 * på udskriften og i den kopierede liste, som var hun der. Derfor spørger
 * alle tre visningssteder nu HER, så de svarer det samme.
 *
 * Et spøgelse (medlem hvis elevrække er slettet) er IKKE fraværende — det er
 * en anden tilstand med sin egen markering, og rækken findes ikke at spørge.
 *
 * Ren funktion (ingen state-import), af samme grund som memberDisplayName.
 *
 * @param {string|Object} m     medlemmet
 * @param {Array}  data         klassens elevrækker
 * @param {Map}    [byId]       færdigt opslagskort — se findRowById()
 * @returns {boolean}
 */
export function isMemberAbsent(m, data, byId) {
    const id = memberIdStr(m);
    const student = findRowById(data, id, byId);
    return !!(student && student._excluded);
}

/**
 * Fjern kolonner der er HELT tomme — både overskrift og alle celler.
 *
 * Excel gemmer et "brugt område" der ofte er langt bredere end de faktiske
 * data (celler man har skrevet i og slettet igen, eller hele kolonner der er
 * blevet formateret). sheet_to_csv skriver hele det område ud, så en elevliste
 * med 3 kolonner kommer ind som "Navn,Køn,Emne,,,,,,,,," — og de tomme felter
 * blev til kolonner der hed "Uden navn", "Uden navn_2" osv. Det samme sker når
 * man kopierer et helt kolonneudvalg (A:L) fra Excel og indsætter det.
 *
 * En kolonne med en overskrift men uden data røres IKKE — den er bevidst
 * (læreren vil udfylde den senere). Kun kolonner uden ét eneste tegn ryger.
 *
 * @param {string[][]} rows  Output fra parseCSV
 * @returns {{ rows: string[][], removed: number }}
 */
export function stripEmptyColumns(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return { rows: [], removed: 0 };

    let maxCols = 0;
    for (const r of rows) if (r.length > maxCols) maxCols = r.length;

    // Find de kolonne-indeks der har mindst ét ikke-tomt felt et sted.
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
