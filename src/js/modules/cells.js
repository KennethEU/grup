// cells.js — cellerne: samme stavemåde, tal (komma er to ting) og sortering.
// (Delt ud af utils.js 30/11 2026. Al kode er flyttet uændret.)
import { parseNumber } from '../../../motor/engine/values.js';
import { isInternalField, teacherColumns } from './students.js';

/**
 * Den form en celles tekst gemmes i.
 *
 * Det samme bogstav kan skrives på to måder: "å" som ÉT tegn, eller som "a"
 * efterfulgt af en kombinerende ring. De ser ens ud på skærmen, men for
 * computeren er "Århus" og "Århus" to forskellige ord. Den anden form kommer
 * typisk med tekst, der er kopieret ud af en PDF på en Mac. NFC vælger den
 * første form — den et dansk tastatur selv skriver.
 */
export function nfc(text) {
    return String(text ?? '').normalize('NFC');
}

/**
 * Gem alle tekst-celler i klassen i NFC-form (se `nfc()`). Til klasser, der
 * blev importeret før 2026-09-24, hvor "å" kunne stå som a + ring. Kun
 * lærerens egne celler røres — interne felter (`_rowId`, `_excluded`) og
 * kolonnenavnene står, som de står: et kolonnenavn bruges også af regler,
 * skjulte kolonner og rækkefølger, og de peger alle på det samme navn.
 *
 * Retter rækkerne på stedet og returnerer, hvor mange celler der blev ændret
 * (0 på en klasse, der allerede er i orden — så kalderen ved, om der skal gemmes).
 */
export function normalizeCellText(data) {
    let changed = 0;
    for (const row of (Array.isArray(data) ? data : [])) {
        if (!row || typeof row !== 'object') continue;
        for (const key of Object.keys(row)) {
            const v = row[key];
            if (typeof v !== 'string' || isInternalField(key)) continue;
            const fixed = v.normalize('NFC');
            if (fixed !== v) { row[key] = fixed; changed++; }
        }
    }
    return changed;
}

/**
 * Elevens celle i kolonnen — men KUN hvis rækken selv har den.
 *
 * `row[kolonne]` spørger også objektets arv. Hedder kolonnen "constructor",
 * "toString" eller "valueOf" (navne ethvert JavaScript-objekt har), og
 * mangler cellen på rækken, svarer `row[kolonne]` med en indbygget funktion
 * i stedet for ingenting — og den blev til teksten
 * "function Object() { [native code] }", som om eleven havde skrevet det.
 * Svarer `null` for en manglende celle.
 */
export function ownCell(row, col) {
    if (!row || typeof row !== 'object') return null;
    return Object.hasOwn(row, col) ? row[col] : null;
}

/**
 * Giv hver elevrække en tom celle i de kolonner, den mangler.
 *
 * Alt, der i dag skriver en række (import, "+ Kolonne", ny elev,
 * "Gem som kolonne", "Kategorisér"), skriver en celle i HVER kolonne. Men en
 * klasse gemt af en ældre udgave, eller en håndredigeret backup, kan have
 * rækker, hvor en celle mangler helt. Det er normalt ligegyldigt (en manglende
 * celle og en tom celle læses ens) — undtagen i en kolonne med et navn,
 * JavaScript selv bruger (se ownCell). Kaldes, når klassen åbnes, så hullerne
 * er væk ét sted, i stedet for at hvert eneste læsested skal huske det.
 *
 * Kun lærerens egne kolonner (teacherColumns). Programmets skjulte kolonner
 * (`__MatrixSource__`, `__Rang:…__`) opfindes ikke på rækker uden dem.
 *
 * Kolonnerne må ikke flytte sig: den gemte rækkefølge læses af rækkernes
 * nøgler (columnsOfRows, første række først). En række MED huller skrives
 * derfor om i kolonnelistens rækkefølge, og andre nøgler (`_rowId`,
 * `_excluded`, skjulte kolonner) lægges bagest i deres egen rækkefølge.
 * Rækker uden huller røres ikke.
 *
 * @returns {number} hvor mange celler der blev tilføjet (0 = intet at gemme)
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
 * En kolonnes værdier, ÉN pr. `valueKey()`, i den stavemåde der står flest
 * gange (lige mange: den alfabetisk første). Kortet går fra nøgle til
 * stavemåde. Tomme celler er ikke en værdi og kommer ikke med.
 *
 * Bruges af motorens ensretning (classStore) OG af rullelisterne i regel-
 * rækken og "Kategoriser" — så det læreren vælger, er præcis den stavemåde
 * motoren får. Før havde hver sin kopi af beregningen.
 */
export function canonicalSpellings(rows, col) {
    const groups = new Map();   // nøgle -> Map<stavemåde, antal>
    for (const row of (Array.isArray(rows) ? rows : [])) {
        // Kun en celle rækken SELV har (se ownCell). Ellers tilbød rullelisten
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
 * Er cellen et tal? Motorens EGEN tolkning (`parseNumber` i
 * motor/engine/values.js, spec. 3.2): kun cifre, evt. fortegn og højst ét
 * decimaltegn (komma eller punktum). "7,5" og "7.5" er 7,5; "7 dage", "nan",
 * "0x1A" og "1.000,5" er tekst.
 *
 * Til 13/11 2026 havde appen sin egen læsning her (fra tiden med Python-
 * motoren), og de to var uenige to steder: appen læste "1e3" som 1000
 * (motoren: tekst), og motoren læser "- 5" som -5 (appen: tekst). Så kunne
 * gruppekortets snit, sorteringen og advarslerne regne en celle med, som
 * motoren placerede frit, og omvendt. Nu er der én definition.
 */
export function cellIsNumber(raw) {
    return cellNumber(raw) !== null;
}

/**
 * Cellens TALVÆRDI — eller `null`, hvis den ikke er et tal.
 *
 * Samme tolkning som `cellIsNumber()` ovenfor; de deler krop, så de to aldrig
 * kan sige hver sit om den samme celle. Brug den overalt hvor en celleværdi
 * skal regnes på, og brug ALDRIG `parseFloat()` direkte:
 *
 *   parseFloat("7,5")  → 7      (kommaet stopper læsningen)
 *   parseFloat("7 dage") → 7    (resten smides væk)
 *   cellNumber("7,5")  → 7.5
 *   cellNumber("7 dage") → null
 *
 * Netop `parseFloat` stod på gruppekortets snit-udregning, og på en dansk
 * karakterkolonne (7,5 · 2,5) viste kortet 4,5, hvor motoren havde balanceret
 * på 5,0 — se `GroupCard.vue`.
 */
export function cellNumber(raw) {
    return parseNumber(raw);
}

/**
 * Sorteringsnøglens sammenligning af to celler — tal som tal, tekst som tekst.
 *
 * Elevtabellen sorterede før med `parseFloat`, og den læser en celle på en
 * TREDJE måde end resten af appen: den standser ved det første tegn der ikke
 * kan være et tal, og beholder det den nåede. "20 99 99 99" og "20 11 11 11"
 * blev derfor begge til tallet 20, sammenligningen svarede "ens", og de to
 * rækker blev stående i den rækkefølge de tilfældigvis stod i. En
 * telefonkolonne så altså sorteret ud uden at være det — og en lærer der
 * leder efter et nummer, leder i en liste hun tror er ordnet.
 *
 * `cellNumber()` siger nej til hele cellen i stedet, og så falder den
 * igennem til collatoren, som med `numeric: true` sorterer "20 11 11 11" før
 * "20 99 99 99". Det er samme rettelse som gruppekortets snit fik (se
 * `GroupCard.vue`) — dér var det "7,5", der blev læst som 7.
 *
 * Collatoren skal blive: uden tal-grenen ville "7,5" komme EFTER "7,25"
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
 * Hvor mange af de UDFYLDTE celler i kolonnen er tal?
 *
 * Tomme celler tælles ikke med — "ikke udfyldt" er sin egen tilstand.
 *
 * @returns {{numeric: number, filled: number, examples: string[]}}
 *          `examples` er op til tre udfyldte værdier, der IKKE er tal.
 */
export function columnNumericStats(rows, col) {
    const out = { numeric: 0, filled: 0, examples: [] };
    if (!col || !Array.isArray(rows)) return out;
    for (const r of rows) {
        const text = String((r || {})[col] ?? '').trim();
        if (text === '') continue;
        out.filled++;
        if (cellIsNumber(text)) out.numeric++;
        // FORSKELLIGE eksempler: står der "ukendt" i 18 celler, hjælper det
        // ingen at få det at vide tre gange.
        else if (out.examples.length < 3 && !out.examples.includes(text)) out.examples.push(text);
    }
    return out;
}

/**
 * Kan kolonnen bære en TAL-regel — er FLERTALLET af værdierne tal?
 *
 * Flertallet, ikke "mindst én": da spørgsmålet var "er der mindst ÉN celle
 * med et tal?", kunne én enkelt celle
 * med "3" i stedet for "Middel" slukke både advarslen og knappen "Ranger værdierne…"
 * for hele klassen.
 */
export function columnIsNumeric(rows, col) {
    const { numeric, filled } = columnNumericStats(rows, col);
    return filled > 0 && numeric * 2 > filled;
}
