// csv.js: læsning af indsat tekst og CSV, skilletegn og felter.

import { HEADER_WORDS } from './headerWords.js';

/** Så mange linjer læses for at gætte skilletegnet. */
const SAMPLE_LINES = 20;

/**
 * Gæt skilletegnet: tabulator, semikolon eller komma.
 *
 * Det tegn, der står på FLEST linjer, vinder, ikke det, der står flest
 * gange. Kommaet er også decimaltegn og står i navne skrevet "Hansen, Anne".
 * En kopi fra Excel med "Hansen, Anne<tab>7,5" har to kommaer og én
 * tabulator pr. linje, og tæller man tegn, bliver kommaet skilletegnet og
 * hver elev delt forkert (256. gennemsyn). Ved lighed vinder tabulator, så
 * semikolon, så komma: tabulator kommer kun fra et regneark, og dansk Excel
 * bruger ';' som skilletegn og ',' som decimaltegn ("Anders;7,5").
 *
 * Der læses op til SAMPLE_LINES linjer, ikke kun den første. En titel over
 * en liste fra Excel har intet skilletegn, så rækkerne under titlen skal
 * bestemme. Tegn inde i en citeret celle tæller ikke, og en citeret celle
 * over flere linjer er én linje.
 *
 * Giver null (intet skilletegn), når teksten er én kolonne med navne skrevet
 * "Efternavn, Fornavn" (isSurnameFirstList).
 *
 * Linjerne skal være skilt med '\n'. parseCSV gør '\r\n' og '\r' til '\n',
 * før den spørger her.
 */
export function detectDelimiter(text) {
    const linesWith = { '\t': 0, ';': 0, ',': 0 };
    let seen = new Set();
    let lines = 0;
    let inQ = false;
    let atCellStart = true; // kun et " i starten af en celle åbner citering
    const endLine = () => {
        seen.forEach(d => { linesWith[d]++; });
        seen = new Set();
        lines++;
        atCellStart = true;
    };
    for (let i = 0; i < text.length && lines < SAMPLE_LINES; i++) {
        const ch = text[i];
        if (ch === '"' && (inQ || atCellStart)) {
            if (inQ && text[i + 1] === '"') { i++; continue; }
            inQ = !inQ;
            atCellStart = false;
        } else if (!inQ) {
            if (ch === '\n') { endLine(); continue; }
            if (ch === ',' || ch === ';' || ch === '\t') {
                seen.add(ch);
                atCellStart = true;
            } else if (ch !== ' ' && ch !== '\r') atCellStart = false;
        }
    }
    if (lines < SAMPLE_LINES) endLine(); // sidste linje uden linjeskift

    if (linesWith['\t'] > 0 && linesWith['\t'] >= linesWith[';'] && linesWith['\t'] >= linesWith[',']) return '\t';
    if (linesWith[';'] > 0 && linesWith[';'] >= linesWith[',']) return ';';
    // Kommaet ville vinde. Men er det en enkelt kolonne med navne skrevet
    // "Efternavn, Fornavn", er der intet skilletegn (266. gennemsyn).
    if (linesWith['\t'] === 0 && linesWith[';'] === 0 && isSurnameFirstList(text)) return null;
    return ',';
}

/** Mindst så mange linjer med "Efternavn, Fornavn", før kommaet ikke deler. */
const MIN_NAME_LINES = 6;

/**
 * Er teksten én kolonne med navne skrevet "Efternavn, Fornavn"?
 *
 * Kopierer læreren en navnekolonne fra Excel ("Hansen, Anne" på hver linje),
 * står der kun ét komma pr. linje, og listen blev før til to kolonner:
 * Navn "Hansen" og Info 1 "Anne". Et regneark sætter ikke anførselstegn om
 * kommaet på udklipsholderen, så kommaet ligner et skilletegn.
 *
 * Reglen er snæver, for en rigtig CSV med to kolonner skal stadig deles.
 * Alle linjer med indhold i de første SAMPLE_LINES skal opfylde:
 *  - højst ét komma, og efter kommaet et mellemrum (en CSV-fil skriver
 *    "Anna,Pige"; et navn skrives "Hansen, Anne")
 *  - ingen cifre (en linje uden komma, fx titlen "2bx", må gerne) og
 *    ingen anførselstegn
 *  - ingen celle er et kendt kolonnenavn ("Efternavn, Fornavn" øverst er en
 *    rigtig liste med to kolonner; "Navn" alene øverst er fint)
 * Og der skal være mindst MIN_NAME_LINES linjer med komma, og de fleste
 * linjer skal have et. Værdierne efter kommaet må ikke gå igen: står der
 * "Spansk", "Tysk" og "Fransk" igen og igen, er det en kolonne og ikke
 * fornavne (mindst tre fjerdedele forskellige). En kort liste (under
 * MIN_NAME_LINES) deles som før; dér kan reglen ikke se forskel.
 *
 * Gælder både indsæt og en .csv-fil (begge går gennem parseCSV). En Excel-fil
 * går gennem SheetJS, som selv citerer "Hansen, Anne", så den rammes aldrig.
 */
export function isSurnameFirstList(text) {
    const lines = [];
    for (const raw of String(text ?? '').split('\n')) {
        const line = raw.trim();
        if (line === '') continue;
        lines.push(line);
        if (lines.length >= SAMPLE_LINES) break;
    }
    const after = [];
    for (const line of lines) {
        if (line.includes('"')) return false;
        const parts = line.split(',');
        if (parts.length > 2) return false;
        if (parts.length === 1) continue; // fx "Navn" eller en titel ("2bx") alene
        if (/[0-9]/.test(line)) return false;
        if (parts.some(p => HEADER_WORDS.has(p.trim().toLowerCase()))) return false;
        const [surname, first] = parts;
        if (!/^\s/.test(first) || surname.trim() === '' || first.trim() === '') return false;
        after.push(first.trim().toLowerCase());
    }
    if (after.length < MIN_NAME_LINES || after.length * 2 < lines.length) return false;
    return new Set(after).size * 4 >= after.length * 3;
}

/**
 * Excels "sep=X"-linje øverst i en CSV: X er skilletegnet. Et byte-mærke
 * (BOM) foran og anførselstegn om linjen ("sep=,") tillades, og store
 * bogstaver også. X er ét tegn, men aldrig et mellemrum, et linjeskift eller
 * et anførselstegn. Linjen skal stå alene (mellemrum bagefter er i orden).
 */
const SEP_LINE = /^﻿?[ \t]*"?sep=([^\n "])"?[ \t]*(?:\n|$)/i;

/**
 * Læs en hel CSV-tekst til en liste af rækker (lister af celler).
 *
 * Går teksten igennem tegn for tegn, så linjeskift inde i citerede felter
 * ikke deler en række i to. Det kræver RFC 4180, og det er almindeligt i
 * Excel-eksporter, hvor Info-celler indeholder linjeskift.
 */
export function parseCSV(text) {
    if (!text || !text.trim()) return [];

    // Alle linjeskift bliver til '\n' før alt andet. Windows skriver '\r\n',
    // og Excel til Mac gemmer "CSV (Macintosh)" med '\r' alene. Uden denne
    // linje blev sådan en fil til ÉN elev med sammenklistrede celler
    // ("KønAnna"), fordi '\r' blev sprunget over og aldrig delte linjerne
    // (305. gennemsyn). Også gættet på skilletegnet læser linjer.
    text = text.replace(/\r\n?/g, '\n');

    // Excel forstår en første linje "sep=;" (eller "sep=," eller "sep=" og en
    // tabulator) som "filens skilletegn er dette tegn", og nogle programmer
    // skriver den øverst i en CSV, så Excel åbner filen rigtigt. Linjen er
    // ikke en del af listen. Før blev den til en elev, der hed "sep=", eller
    // en titel-advarsel om en linje, læreren aldrig har set i Excel
    // (307. gennemsyn). Nu bestemmer den skilletegnet og forsvinder stille.
    const sepLine = SEP_LINE.exec(text);
    if (sepLine) {
        text = text.slice(sepLine[0].length);
        if (!text.trim()) return [];
    }

    // null: én kolonne uden skilletegn ("Efternavn, Fornavn"); intet tegn er lig null.
    const delimiter = sepLine ? sepLine[1] : detectDelimiter(text);

    // Gennemløb så hele teksten.
    const rows = [];
    let row = [];
    let current = '';
    let inQuotes = false;
    let cellWasQuoted = false;
    let rowHasContent = false;

    const pushCell = () => {
        const cell = cellWasQuoted ? current : current.trim();
        row.push(cell);
        // En tom men citeret celle ("") tæller som indhold, så rækken bevares.
        // En celle med kun mellemrum uden citering bliver tom efter trim og
        // må ikke holde rækken i live.
        if (cell.length > 0 || cellWasQuoted) rowHasContent = true;
        current = '';
        cellWasQuoted = false;
    };
    const pushRow = () => {
        pushCell();
        if (rowHasContent) rows.push(row);
        row = [];
        rowHasContent = false;
    };

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                current += ch;
            }
        } else {
            // Kun et anførselstegn i starten af en celle åbner citeret
            // tilstand. Ét enkelt " midt i et navn ("5" skærm") ville ellers
            // sluge resten af filen ind i én celle.
            if (ch === '"' && !cellWasQuoted && current.trim() === '') {
                inQuotes = true;
                cellWasQuoted = true;
                current = '';
            } else if (ch === delimiter) {
                pushCell();
            } else if (ch === '\n') {
                pushRow();
            } else {
                current += ch;
            }
        }
    }
    // Sidste række, hvis filen ikke sluttede med linjeskift
    if (current.length > 0 || row.length > 0 || cellWasQuoted) {
        pushRow();
    }
    // En citeret celle, der aldrig blev lukket, har slugt resten af filen.
    // Resultatet er stadig en liste, men importen kan læse flaget og advare
    // læreren.
    Object.defineProperty(rows, 'unclosedQuote', { value: inQuotes, enumerable: false });
    return rows;
}

/**
 * Afkod en tekstfil (en .csv) med det tegnsæt, den faktisk er gemt i.
 *
 * `file.text()` afkoder altid som UTF-8. Det er rigtigt for de fleste filer,
 * men Excel på Windows gemmer "CSV (kommasepareret)" i ANSI (windows-1252),
 * og dér er æ, ø og å enkelte bytes, der ikke findes i UTF-8. Så ville
 * "Søren Kjærgård" stå som "S?ren Kj?rg?rd" hele vejen til gruppekortene og
 * udskriften.
 *
 * Fremgangsmåden er sikker, fordi UTF-8 er selvkontrollerende: er filen
 * gyldig UTF-8, vinder den altid (streng afkodning uden fejl). Først når den
 * strenge afkodning fejler, ved vi, at filen ikke er UTF-8. Så er
 * windows-1252 det oplagte gæt for en dansk Excel-fil, MED én undtagelse:
 *
 * Excel til Mac gemmer "CSV (Macintosh)" med '\r' alene som linjeskift og i
 * Mac-tegnsættet (Mac Roman). Dér er æ, ø og å bytes, windows-1252 læser som
 * "¾", "¿" og "Œ" ("Ida Krøll" blev "Ida Kr¿ll"). En fil, der har '\r' og
 * slet ingen '\n', kommer fra en Mac (Windows skriver altid '\r\n'), så
 * den læses som Mac-tekst (305. gennemsyn). Bygget ud fra formatets
 * beskrivelse; ikke prøvet med en fil fra en rigtig Excel til Mac.
 *
 * @param {ArrayBuffer|Uint8Array} buf
 * @returns {{ text: string, note: string|null }}
 */
export function decodeTextFile(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);

    // UTF-16 har et byte-mærke forrest. Excels "Unicode-tekst" gemmer sådan,
    // og den ville ellers blive læst som windows-1252 og give volapyk.
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) {
        return { text: new TextDecoder('utf-16le').decode(bytes), note: null };
    }
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) {
        return { text: new TextDecoder('utf-16be').decode(bytes), note: null };
    }

    try {
        // fatal: true → kaster i stedet for at sætte "?" ind.
        // (ignoreBOM er som standard false, så et UTF-8-BOM fjernes selv.)
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), note: null };
    } catch (e) {
        if (bytes.includes(0x0D) && !bytes.includes(0x0A)) {
            try {
                return {
                    text: new TextDecoder('macintosh').decode(bytes),
                    note: 'Filen var ikke gemt som UTF-8. Den blev læst som Mac-tekst, ' +
                        'som Excel til Mac bruger til "CSV (Macintosh)". Tjek lige at æ, ø og å ' +
                        'ser rigtige ud i elevlisten.',
                };
            } catch (e2) {
                // En browser uden Mac-tegnsættet læser den som windows-1252 nedenfor.
            }
        }
        return {
            text: new TextDecoder('windows-1252').decode(bytes),
            note: 'Filen var ikke gemt som UTF-8. Den blev læst som Windows-ANSI, ' +
                'som Excel bruger til "CSV (kommasepareret)". Tjek lige at æ, ø og å ' +
                'ser rigtige ud i elevlisten.',
        };
    }
}
