// cells.js: cellerne. Samme stavemåde, tal (komma er to ting) og sortering.
import { parseNumber } from '../../../motor/engine/values.js';
import { isInternalField, teacherColumns, ROW_ID, buildStudentIndex } from './students.js';

/**
 * Den form, en celles tekst gemmes i.
 *
 * Det samme bogstav kan skrives på to måder: "å" som ét tegn, eller som "a"
 * efterfulgt af en kombinerende ring. De ser ens ud på skærmen, men for
 * computeren er "Århus" og "Århus" to forskellige ord. Den anden form kommer
 * typisk med tekst, der er kopieret ud af en PDF på en Mac. NFC vælger den
 * første form, den et dansk tastatur selv skriver.
 *
 * Tegn, læreren ikke kan se, fjernes også: nulbredde-mellemrum, bløde
 * bindestreger og BOM. Et hårdt mellemrum bliver til et almindeligt. De
 * følger med, når en liste kopieres fra en webside eller et dokument, og
 * "Dreng" med et usynligt tegn bagefter blev en værdi for sig i hver regel.
 *
 * Det står HER og ikke kun i importen, så listen, cellerne og navneopslagene
 * er enige. Rensede kun importen, kendte "Erstat elevlisten" og Gendan ikke
 * eleverne i en klasse, der var lavet før: alle blev fjernet og kom ind igen
 * som nye, uden grupper og aftaler (577. gennemsyn).
 */
export function nfc(text) {
    return String(text ?? '').normalize('NFC')
        .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')
        .replace(/[\u00A0\u202F]/g, ' ');
}

// Elementer, der står på deres egen linje eller i deres egen celle. Mellem dem
// skal der et mellemrum, ellers bliver "Anna" og "Bo" til "AnnaBo".
const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'CAPTION', 'DD', 'DIV', 'DL', 'DT',
    'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR',
    'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT',
    'TH', 'THEAD', 'TR', 'UL',
]);
// Elementer, hvis tekst aldrig er noget, læreren har set i cellen.
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);

/**
 * Teksten i en celle i elevlisten, når der er kommet formatering ind i den.
 *
 * Cellerne er contenteditable. Indsæt er ren tekst (onCellPaste), men
 * formatering kan stadig komme ind ad andre veje: Ctrl+B gør teksten fed, og
 * tekst trukket ind fra en anden side eller et regneark kommer som HTML, fx
 * to afsnit eller en lille tabel. textContent ville lime blokkene sammen
 * ("AnnaBo") og tage teksten i en <style> med.
 *
 * Her bliver hver blok og hvert linjeskift til ét mellemrum, og tabulator og
 * linjeskift i teksten også, som når man sætter ind (onCellPaste). Der bruges
 * ikke innerText: den giver teksten, som den ser ud, og en formatering med
 * store bogstaver ville så blive gemt som STORE bogstaver.
 */
export function cellTextOf(element) {
    const parts = [];
    const walk = (node) => {
        for (const child of node.childNodes) {
            if (child.nodeType === 3) {
                parts.push(child.data);
            } else if (child.nodeType === 1) {
                const tag = child.tagName.toUpperCase();
                if (SKIP_TAGS.has(tag)) continue;
                const block = BLOCK_TAGS.has(tag);
                if (block) parts.push(' ');
                walk(child);
                if (block) parts.push(' ');
            }
        }
    };
    walk(element);
    return parts.join('').replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

/**
 * Gem alle tekst-celler i klassen i den form, `nfc()` giver, til klasser, hvor
 * "å" står som a + ring, eller hvor en celle har usynlige tegn. Kun lærerens
 * egne celler røres. Interne felter (`_rowId`, `_excluded`) står, som de står.
 * Kolonnenavnene renses for sig (normalizeColumnNames i columnActions.js):
 * regler, skjulte kolonner og rækkefølger peger på dem og skal følge med.
 *
 * Retter rækkerne på stedet og returnerer, hvor mange celler der blev ændret
 * (0 på en klasse, der allerede er i orden, så kalderen ved, om der skal gemmes).
 */
export function normalizeCellText(data) {
    let changed = 0;
    for (const row of (Array.isArray(data) ? data : [])) {
        if (!row || typeof row !== 'object') continue;
        for (const key of Object.keys(row)) {
            const v = row[key];
            if (typeof v !== 'string' || isInternalField(key)) continue;
            const fixed = nfc(v);
            if (fixed !== v) { row[key] = fixed; changed++; }
        }
    }
    return changed;
}

/**
 * Elevens celle i kolonnen, men kun hvis rækken selv har den.
 *
 * `row[kolonne]` spørger også objektets arv. Hedder kolonnen "constructor",
 * "toString" eller "valueOf" (navne, ethvert JavaScript-objekt har), og
 * mangler cellen på rækken, svarer `row[kolonne]` med en indbygget funktion,
 * der bliver til teksten "function Object() { [native code] }".
 * Svarer `null` for en manglende celle.
 */
export function ownCell(row, col) {
    if (!row || typeof row !== 'object') return null;
    return Object.hasOwn(row, col) ? row[col] : null;
}

/**
 * Giv hver elevrække en tom celle i de kolonner, den mangler.
 *
 * Alt, der skriver en række (import, "+ Kolonne", ny elev,
 * "Gem som kolonne", "Kategorisér"), skriver en celle i hver kolonne. Men en
 * håndredigeret backup kan have rækker, hvor en celle mangler helt. Det er
 * normalt ligegyldigt (en manglende celle og en tom celle læses ens),
 * undtagen i en kolonne med et navn,
 * JavaScript selv bruger (se ownCell). Kaldes, når klassen åbnes, så hullerne
 * er væk ét sted, i stedet for at hvert eneste læsested skal huske det.
 *
 * Kun lærerens egne kolonner (teacherColumns). Programmets skjulte kolonner
 * (`__MatrixSource__`, `__Rang:…__`) opfindes ikke på rækker uden dem.
 *
 * Kolonnerne må ikke flytte sig: den gemte rækkefølge læses af rækkernes
 * nøgler (columnsOfRows, første række først). En række med huller skrives
 * derfor om i kolonnelistens rækkefølge, og andre nøgler (`_rowId`,
 * `_excluded`, skjulte kolonner) lægges bagest i deres egen rækkefølge.
 * Rækker uden huller røres ikke.
 *
 * @returns {number} hvor mange celler, der blev tilføjet (0 = intet at gemme)
 */
export function fillMissingCells(data, columns) {
    const cols = teacherColumns(Array.isArray(columns) ? columns : []);
    if (!Array.isArray(data) || cols.length === 0) return 0;
    let filled = 0;
    for (const row of data) {
        if (!row || typeof row !== 'object') continue;
        const missing = cols.filter(c => !Object.hasOwn(row, c));
        if (missing.length === 0) continue;
        const entries = cols.map(c => [c, Object.hasOwn(row, c) ? row[c] : '']);
        const colSet = new Set(cols);
        const rest = Object.keys(row).filter(k => !colSet.has(k)).map(k => [k, row[k]]);
        for (const k of Object.keys(row)) delete row[k];
        for (const [k, v] of [...entries, ...rest]) row[k] = v;
        filled += missing.length;
    }
    return filled;
}

/**
 * Nøglen to celleværdier sammenlignes på: uden mellemrum i enderne, samme
 * tegnform (se `nfc()`) og uden forskel på store og små bogstaver. "Dreng",
 * " dreng " og "Åse"/"Åse" bliver hver ét.
 */
export function valueKey(raw) {
    return nfc(raw).trim().toLowerCase();
}

/**
 * En kolonnes værdier, én pr. `valueKey()`, i den stavemåde, der står flest
 * gange (lige mange: den alfabetisk første). Kortet går fra nøgle til
 * stavemåde. Tomme celler er ikke en værdi og kommer ikke med.
 *
 * Bruges af motorens ensretning (classStore) og af rullelisterne i regel-
 * rækken og "Kategoriser", så det, læreren vælger, er præcis den stavemåde,
 * motoren får.
 */
export function canonicalSpellings(rows, col) {
    const groups = new Map();   // nøgle -> Map<stavemåde, antal>
    for (const row of (Array.isArray(rows) ? rows : [])) {
        // Kun en celle, rækken selv har (se ownCell). Ellers tilbyder rullelisten
        // "function Object() { [native code] }" i en kolonne kaldt "constructor".
        const raw = ownCell(row, col);
        if (raw == null) continue;
        const spelling = nfc(raw).trim();
        if (spelling === '') continue;
        const key = spelling.toLowerCase();
        if (!groups.has(key)) groups.set(key, new Map());
        const counts = groups.get(key);
        counts.set(spelling, (counts.get(spelling) || 0) + 1);
    }
    const out = new Map();
    for (const [key, counts] of groups) {
        const entries = [...counts.entries()];
        entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'da'));
        out.set(key, entries[0][0]);
    }
    return out;
}

/**
 * Er cellen et tal? Motorens egen tolkning (`parseNumber` i
 * motor/engine/values.js, spec. 3.2): kun cifre, evt. fortegn og højst ét
 * decimaltegn (komma eller punktum). "7,5" og "7.5" er 7,5. "7 dage", "nan",
 * "0x1A" og "1.000,5" er tekst.
 *
 * Appen og motoren deler én definition, så gruppekortets snit, sorteringen
 * og advarslerne regner med præcis de celler, motoren regner med.
 */
export function cellIsNumber(raw) {
    return cellNumber(raw) !== null;
}

/**
 * Cellens talværdi, eller `null`, hvis den ikke er et tal.
 *
 * Samme tolkning som `cellIsNumber()` ovenfor. De deler krop, så de to aldrig
 * kan sige hver sit om den samme celle. Brug den overalt, hvor en celleværdi
 * skal regnes på, og brug aldrig `parseFloat()` direkte:
 *
 *   parseFloat("7,5")  → 7      (kommaet stopper læsningen)
 *   parseFloat("7 dage") → 7    (resten smides væk)
 *   cellNumber("7,5")  → 7.5
 *   cellNumber("7 dage") → null
 */
export function cellNumber(raw) {
    return parseNumber(raw);
}

/**
 * Cellen, som den skal stå i Excel-eksporten: et tal som et rigtigt tal,
 * alt andet som det står (kritisk gennemgang 2.22, 13/12 2026).
 *
 * Før blev "12" skrevet som teksten "12", så Excel sorterede 10, 12, 2, 4, 7,
 * og SUM gav 0. Nu bliver en celle et tal, når tallet skrives præcis som
 * cellen ud fra værdien: "12", "-3", "7,5" og "7.5" bliver tal. Det er den
 * samme tekst, importen skriver for en talcelle (`cellText` i
 * importData.js), så en eksporteret fil kan lægges ind igen og give de
 * samme celler.
 *
 * "7.5" bliver også tallet 7,5, og dansk Excel viser "7,5" (punktum bliver
 * til komma, samme tal for motoren).
 *
 * Bliver som tekst, fordi læreren ellers ville se noget andet i Excel:
 *  - "02" og "007" (foranstillet nul, fx karakteren 02 eller et elevnummer),
 *  - "7,50", "+3", "1 000" og "-0" (tallet ville miste sin skrivemåde),
 *  - over 11 tegn, fx et elevnummer på 12 cifre (Excels standardformat viser
 *    kun 11 tegn og ville skrive 123456789012 som "1,23457E+11").
 */
const EXCEL_GENERAL_MAX_CHARS = 11;
export function cellForExcel(raw) {
    // Et objekt kan kun komme fra en backup, der ikke er lavet af appen.
    // Excel-biblioteket ville tage det for en færdig celle, også med en
    // formel i. Kun teksten i den skrives (gennemgang 22/12 2026).
    if (raw && typeof raw === 'object') return ['string', 'number', 'boolean'].includes(typeof raw.v) ? String(raw.v) : '';
    if (typeof raw !== 'string') return raw;
    const value = cellNumber(raw);
    if (value === null) return raw;
    const text = raw.trim().replace('.', ',');
    if (text.length > EXCEL_GENERAL_MAX_CHARS) return raw;
    const canonical = String(value).replace('.', ',');
    return canonical === text ? value : raw;
}

/**
 * Sorteringsnøglens sammenligning af to celler: tal som tal, tekst som tekst.
 *
 * `cellNumber()` siger nej til hele cellen "20 99 99 99" (et telefonnummer),
 * og så falder den igennem til collatoren, som med `numeric: true` sorterer
 * "20 11 11 11" før "20 99 99 99". `parseFloat` ville læse begge som 20 og
 * lade rækkerne stå i tilfældig orden.
 *
 * Collatoren skal blive: uden tal-grenen ville "7,5" komme efter "7,25"
 * (collatoren sammenligner 5 med 25), og på karakterskalaen ville "02" komme
 * før "-3".
 *
 * Rækkefølgen (stigende) er: tal først i talrækkefølge, derefter tekst i
 * dansk alfabetisk orden. Tomme celler er ikke tal og lander forrest.
 */
const cellCollator = new Intl.Collator('da', { numeric: true });

export function compareCellValues(a, b) {
    const numA = cellNumber(a);
    const numB = cellNumber(b);
    if (numA !== null && numB !== null) return numA - numB;
    return cellCollator.compare(String(a ?? ''), String(b ?? ''));
}

/**
 * Hvor mange af de udfyldte celler i kolonnen er tal?
 *
 * Tomme celler tælles ikke med. "Ikke udfyldt" er sin egen tilstand.
 *
 * @returns {{numeric: number, filled: number, examples: string[]}}
 *          `examples` er op til tre udfyldte værdier, der ikke er tal.
 */
export function columnNumericStats(rows, col) {
    const out = { numeric: 0, filled: 0, examples: [] };
    if (!col || !Array.isArray(rows)) return out;
    for (const r of rows) {
        const text = String((r || {})[col] ?? '').trim();
        if (text === '') continue;
        out.filled++;
        if (cellIsNumber(text)) out.numeric++;
        // Forskellige eksempler: står der "ukendt" i 18 celler, hjælper det
        // ingen at få det at vide tre gange.
        else if (out.examples.length < 3 && !out.examples.includes(text)) out.examples.push(text);
    }
    return out;
}

/**
 * Kan kolonnen bære en tal-regel? Er flertallet af værdierne tal?
 *
 * Flertallet, ikke "mindst én", så én enkelt celle med "3" i stedet for
 * "Middel" ikke slukker både advarslen og knappen "Ranger værdierne…" for
 * hele klassen.
 */
export function columnIsNumeric(rows, col) {
    const { numeric, filled } = columnNumericStats(rows, col);
    return filled > 0 && numeric * 2 > filled;
}

/**
 * Står kolonnen med procenter, fx "3,5%" (495. gennemsyn, 18/12 2026)?
 *
 * Kopierer læreren en fraværskolonne fra Excel eller Lectio, kommer cellerne
 * som teksten "3,5%", og motoren regner kun en celle med cifre som et tal
 * (`parseNumber` i motor/engine/values.js). Så kan Balancér og Ensartede
 * ikke bruge kolonnen. Før sagde opskriften "alle har hver sin værdi", hvad
 * der er netop det, Balancér skal bruge. Nu kan beskederne sige, at det er
 * %-tegnet. Flertallet af de udfyldte celler, som i columnIsNumeric.
 */
const PERCENT_PATTERN = /^[+-]?\s*(\d+([.,]\d*)?|[.,]\d+)\s*%$/;
export function columnIsPercent(rows, col) {
    if (!col || !Array.isArray(rows)) return false;
    let filled = 0;
    let percent = 0;
    for (const r of rows) {
        const text = String((r || {})[col] ?? '').trim();
        if (text === '') continue;
        filled++;
        if (PERCENT_PATTERN.test(text)) percent++;
    }
    return filled > 0 && percent * 2 > filled;
}

/**
 * Hvornår er to navne "det samme navn"? Samme tegnform, mellemrum foldet,
 * store og små bogstaver ens. Ét sted, så noten ved importen (sameNameNote
 * i importData.js) og "Vis for klassen" (ClassShow.vue, forslag 239) aldrig
 * er uenige. Tomt navn: ''.
 */
export function sameNameShown(value) {
    return nfc(value).replace(/\s+/g, ' ').trim();
}
export function sameNameKey(value) {
    return sameNameShown(value).toLocaleLowerCase('da-DK');
}

/** Højst så mange celler i den tekst, der skiller to ens navne ad. */
const MAX_DETAIL_CELLS = 3;
/** En længere celle (fx en bemærkning) bruges ikke til at skille dem ad. */
const MAX_DETAIL_LENGTH = 20;

/**
 * Det, der skiller elever med samme navn ad, hvor læreren skal vælge eller
 * genkende en af dem (Gendan, "Gerne med én af", Aftaler, efternølere).
 *
 * Elevens andre celler, som læreren kender fra elevlisten: "Dreng, 4, Lav",
 * højst tre, i elevlistens kolonnerækkefølge. Skjulte kolonner (højreklik på
 * en overskrift) tæller ikke med: læreren har skjult dem, fordi klassen kan se
 * skærmen. Er de tre celler ens, bruges de kolonner, hvor eleverne er
 * forskellige: er to hold samlet i én klasse, står holdet tit længst til højre
 * ("2a" og "2b", 607. gennemsyn). Er der ingen, står pladsen i
 * elevlisten i stedet: "nr. 3 i elevlisten", talt i den rækkefølge, læreren
 * ser listen (`opts.order`, sorteret som i elevlisten). Uden `opts.order`
 * tælles i klassens egen rækkefølge.
 *
 * @param {string[]} rowIds          eleverne, der skal skilles ad
 * @param {object[]} data            klassens elevrækker
 * @param {string}   displayColumn   navnekolonnen, som ikke er med i teksten
 * @param {object}   [opts]
 * @param {string[]} [opts.columns]        klassens kolonner (ellers rækkens egne felter)
 * @param {string[]} [opts.hiddenColumns]  kolonner, hvis indhold er skjult
 * @param {object[]} [opts.order]          elevrækkerne, som elevlisten viser dem
 * @returns {string[]} én tekst pr. elev, i samme rækkefølge som rowIds
 */
export function sameNameDetailTexts(rowIds, data, displayColumn, opts = {}) {
    const rows = Array.isArray(data) ? data : [];
    const hidden = new Set(Array.isArray(opts.hiddenColumns) ? opts.hiddenColumns : []);
    const position = new Map();
    // Pladsen tælles, som læreren ser elevlisten: er den sorteret efter
    // karakter, er "nr. 3" den tredje række på skærmen, ikke i importen.
    const shown = Array.isArray(opts.order) ? opts.order : rows;
    shown.forEach((r, i) => {
        const id = String(r?.[ROW_ID] ?? '').trim();
        if (id && !position.has(id)) position.set(id, i + 1);
    });
    const rowOf = opts.byId || buildStudentIndex(rows);
    const cell = (row, c) => String(row?.[c] ?? '').trim();
    const columnsOf = (row) => teacherColumns(Array.isArray(opts.columns) ? opts.columns : Object.keys(row || {}))
        .filter(c => c !== displayColumn && !hidden.has(c));
    const twins = rowIds.map(id => rowOf.get(id));
    // Kun brugbart, hvis hver elev får sin egen tekst.
    const allDiffer = (texts) => texts.every(t => t) && new Set(texts).size === texts.length;

    const first = twins.map(row => columnsOf(row).map(c => cell(row, c)).filter(Boolean)
        .slice(0, MAX_DETAIL_CELLS).join(', '));
    if (allDiffer(first)) return first;

    // De første celler er ens: prøv kolonnerne, hvor eleverne er forskellige.
    // Alle skal have noget dér, ellers ville "7" kunne komme fra hver sin kolonne.
    const apart = columnsOf(twins[0]).filter(c => {
        const values = twins.map(row => cell(row, c));
        return values.every(v => v && v.length <= MAX_DETAIL_LENGTH) && new Set(values).size > 1;
    }).slice(0, MAX_DETAIL_CELLS);
    const other = twins.map(row => apart.map(c => cell(row, c)).join(', '));
    if (allDiffer(other)) return other;

    return rowIds.map(id => `nr. ${position.get(id) ?? '?'} i elevlisten`);
}

/**
 * Alle klassens elever, hvis navn går igen, med teksten, der skiller dem ad
 * (se sameNameDetailTexts). Bygget over HELE klassen, ikke kun eleverne i et
 * vindue: så står samme Emil Hansen med samme tekst overalt, også i en
 * aftale, hvor den anden Emil ikke er med. Navne sammenlignes som i noten ved
 * importen (sameNameKey).
 *
 * @returns {Map<string, string>} _rowId → tekst; tomt, når ingen navne går igen
 */
export function sameNameDetails(data, displayColumn, opts = {}) {
    const rows = Array.isArray(data) ? data : [];
    const result = new Map();
    if (!displayColumn) return result;
    const byKey = new Map();
    for (const r of rows) {
        const id = String(r?.[ROW_ID] ?? '').trim();
        const key = sameNameKey(r?.[displayColumn]);
        if (!id || !key) continue;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(id);
    }
    const byId = buildStudentIndex(rows);
    for (const ids of byKey.values()) {
        if (ids.length < 2) continue;
        const texts = sameNameDetailTexts(ids, rows, displayColumn, { ...opts, byId });
        ids.forEach((id, i) => result.set(id, texts[i]));
    }
    return result;
}
