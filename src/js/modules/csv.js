// csv.js: læsning af indsat tekst og CSV, skilletegn og felter.

import { isHeaderWord } from './headerWords.js';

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
        if (parts.some(isHeaderWord)) return false;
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

// ─── Listetegn fra Word ────────────────────────────────────────────────────

// Et punkttegn. Word, Pages og LibreOffice sætter ofte et tegn fra
// symbolskriften ( U+F0B7,  U+F0A7) eller "o" og en tabulator foran hvert
// punkt, når en liste kopieres som ren tekst.
const BULLET = '[-•*·–—‣◦▪▫■□●○\\uF0B7\\uF0A7]';

// Et listetegn eller et listenummer: "•", "o", "1.", "2)", "a.", "iv)".
const LIST_MARK = `(?:${BULLET}|o|\\d{1,3}[.)]|[a-zA-Z][.)]|[ivxIVX]{1,4}[.)])`;

// Listetegnet foran en tabulator: sådan kopierer Word "1.\tKlima" og "•\tKlima".
const MARK_BEFORE_TAB = new RegExp(`^\\s*${LIST_MARK}\\t+`);
// Et punkttegn med mellemrum efter ("• Klima", "- Klima"). Aldrig et tal med
// mellemrum: "2. verdenskrig" er et emne.
const BULLET_SPACE = new RegExp(`^\\s*${BULLET}\\s+`);
// En hel celle, der kun er et listetegn.
const MARK_CELL = new RegExp(`^${LIST_MARK}$`);
const BULLET_ONLY = new RegExp(`^${BULLET}$`);

/** Fjern et listetegn og tabulatoren efter det forrest i en linje. */
export function stripMarkBeforeTab(line) {
    return String(line ?? '').replace(MARK_BEFORE_TAB, '');
}

/** Fjern et punkttegn og mellemrummet efter det forrest i en celle. */
export function stripBulletSpace(cell) {
    return String(cell ?? '').replace(BULLET_SPACE, '');
}

// Et listenummer med mellemrum foran et navn: "1. Anna Holm", "12) Bo Berg".
// Kun til elevnavne. Emnelisten rører det ikke: "2. verdenskrig" er et emne.
const NUMBER_SPACE = /^\s*(\d{1,3})[.)]\s+(?=.*\p{L})/u;

// De andre måder, et listenummer kan stå på: "1.Anna Holm", "1 Anna Holm" (en
// tabel fra en PDF) og "(1) Anna Holm". Navnet skal begynde med stort og have
// mindst to bogstaver, så "1.g", "2a" og "3 B" ikke er listenumre. Må kun
// bruges på en HEL liste (numbersAreMarks): alene kan tallet betyde noget.
const NUMBER_TIGHT = /^\s*\(?(\d{1,3})(?:[.)]\s*|\s+)(?=\p{Lu}[\p{L}'’])/u;

// Tallet og det, der følger efter, hvis navnet begynder med et listenummer.
function numberMatch(name) {
    const text = String(name ?? '');
    return NUMBER_SPACE.exec(text) || NUMBER_TIGHT.exec(text);
}

/** Navnet uden listenummeret, uanset hvordan nummeret er skrevet. */
export function stripListNumber(name) {
    return String(name ?? '').slice(numberMatch(name)?.[0].length ?? 0);
}

/**
 * Er tallene foran navnene listenumre og ikke en del af navnet? Ja, når det,
 * der står tilbage, for det meste er forskelligt. Er alle "1. g", eller hedder
 * eleverne "1. elev", "2. elev", er tallet selv det, der skiller dem ad.
 */
export function numbersAreMarks(names) {
    const rest = (names || []).filter(n => numberMatch(n))
        .map(n => stripListNumber(n).trim().toLowerCase());
    return rest.length > 0 && new Set(rest).size * 2 > rest.length;
}

// Tæller numrene op ned gennem listen? De må springe (en slettet elev) og
// starte forfra ved 1 (en ny klasse), men de fleste skal være én større.
function countsUp(names) {
    const numbers = names.map(n => Number(numberMatch(n)[1]));
    let steps = 0;
    for (let i = 1; i < numbers.length; i++) {
        if (numbers[i] === numbers[i - 1] + 1) steps++;
        else if (numbers[i] <= numbers[i - 1] && numbers[i] !== 1) return false;
    }
    return steps * 2 > numbers.length - 1;
}

/** Så mange linjer skal der til, før "1. Ane" læses som en nummereret liste. */
const MIN_NUMBERED = 3;

/** Er teksten kun et tomt listepunkt, "4." eller "•"? "4", "A." og "o" er ikke. */
export function isEmptyListItem(text) {
    return isBulletOnly(text) || /^\d{1,3}[.)]$/.test(String(text ?? ''));
}

/** Er teksten kun et punkttegn (fx en tom punktlinje)? */
export function isBulletOnly(text) {
    return BULLET_ONLY.test(String(text ?? ''));
}

/** Ord, der står øverst over en kolonne med numre. Så er numrene en rigtig kolonne. */
const NUMBER_HEADERS = new Set(['nr', 'nr.', 'nummer', 'no', 'no.', '#', 'løbenr', 'løbenr.']);

/** Så mange linjer uden listetegn tåles øverst: en titel og kolonnenavne. */
const MAX_UNMARKED = 2;

/** Så mange tåles nederst: afslutningen på en mail ("Mvh", "Hanne"). */
const MAX_UNMARKED_BELOW = 2;
/** Linjer nederst tåles kun, når så mange linjer har et listetegn. */
const MIN_MARKED_ABOVE = 3;

// Et listepunkt uden noget i: Word sætter tit et tomt "29." under listen.
const EMPTY_ITEM = new RegExp(`^(?:${LIST_MARK}|\\(?\\d{1,3}[.)]?)$`);

// "Nr. Navn" i én celle over "1. Anna Holm": kun "Navn" er kolonnenavnet.
const NUMBER_HEADER_WORD = /^(?:nr\.?|nummer|no\.?|#)\s+(?=\p{L})/iu;

/**
 * Fjern listetegn fra en klasseliste, der er kopieret fra Word (2.4 i den
 * kritiske gennemgang 12/12 2026).
 *
 * Word kopierer en nummereret liste som "1.\tAne Bo" og en punktliste som
 * "•\tAne Bo". Tabulatoren laver to kolonner, så eleven hed "1." eller "•",
 * og det rigtige navn havnede i "Info 1". Nu fjernes tegnet, men kun når
 * samme slags tegn står på næsten alle linjer: alle undtagen højst to
 * øverst (en titel og kolonnenavne) og højst to nederst (afslutningen på en
 * mail), og mindst to linjer i alt. En enkelt elev, der hedder "o", rører vi
 * ikke. Linjerne nederst bliver stående: de kan være elever. Før slog et
 * "Mvh Hanne" det hele fra, og eleverne hed "1.", "2." … (646. gennemsyn).
 * Et tomt listepunkt ("29." uden navn) tages ud.
 *
 * Et punkttegn med mellemrum ("• Ane Bo") fjernes fra første celle efter
 * samme regel. Det samme gør et tal med mellemrum ("1. Ane Bo", fra en mail
 * eller en PDF), når der er mindst tre, og de tæller op (645. gennemsyn), også
 * skrevet "1.Ane Bo", "1 Ane Bo" eller "(1) Ane Bo" (NUMBER_TIGHT).
 *
 * En rigtig kolonne med numre overlever: står der "Nr" (eller "Nr.",
 * "Nummer") øverst i første kolonne, eller har linjen øverst lige så mange
 * celler som listen, så har kolonnen et navn og er ikke et listetegn.
 *
 * @param {string[][]} rows  rækkerne fra parseCSV
 * @returns {{ rows: string[][], stripped: number, mark: string, below: string[], numbered?: boolean }}
 *   mark: det første fjernede tegn (til beskeden), '' når intet er fjernet
 *   numbered: tallet stod i samme celle som navnet ("1. Ane Bo")
 *   below: linjerne uden tegn under listen ("Mvh Hanne"), som bliver stående
 */
export function stripListMarkers(rows) {
    const none = { rows, from: rows, stripped: 0, mark: '', below: [] };
    if (!Array.isArray(rows) || rows.length < 2) return none;
    const first = (r) => String(r?.[0] ?? '').trim();

    // Tre slags: tegnet står alene i første celle (efter en tabulator), eller
    // et punkttegn eller et tal med mellemrum står forrest i første celle.
    const kinds = [
        { test: r => r.length >= 2 && MARK_CELL.test(first(r)), strip: r => r.slice(1) },
        { test: r => BULLET_SPACE.test(String(r?.[0] ?? '')) && stripBulletSpace(r[0]).trim() !== '',
            strip: r => [stripBulletSpace(r[0]).trim(), ...r.slice(1)] },
        { test: r => numberMatch(first(r)) !== null, strip: r => [stripListNumber(first(r)).trim(), ...r.slice(1)],
            isList: names => names.length >= MIN_NUMBERED && countsUp(names) && numbersAreMarks(names) },
    ];
    // Kun første celle har noget i sig.
    const isAlone = (r) => r.slice(1).every(c => String(c ?? '').trim() === '');
    const items = rows.filter(r => !(EMPTY_ITEM.test(first(r)) && isAlone(r)));
    for (const kind of kinds) {
        const marked = items.map(r => kind.test(r));
        const count = marked.filter(Boolean).length;
        if (count < 2) continue;
        // Linjerne med tegn skal stå samlet, med højst to linjer over og to under.
        const firstMarked = marked.indexOf(true);
        const below = items.length - firstMarked - count;
        if (firstMarked > MAX_UNMARKED || marked.lastIndexOf(true) !== firstMarked + count - 1) continue;
        if (below > 0 && (below > MAX_UNMARKED_BELOW || count < MIN_MARKED_ABOVE
            || !items.slice(firstMarked + count).every(isAlone))) continue;
        const markedNames = items.slice(firstMarked, firstMarked + count).map(first);
        if (kind.isList && !kind.isList(markedNames)) continue;
        // En rigtig kolonne med numre har et navn øverst.
        const top = items.slice(0, firstMarked);
        const width = items[firstMarked].length;
        if (top.some(r => NUMBER_HEADERS.has(first(r).toLowerCase()) || r.length >= width && kind === kinds[0])) continue;
        const numbered = kind === kinds[2];
        const plain = (r) => (numbered && NUMBER_HEADER_WORD.test(first(r))
            ? [first(r).replace(NUMBER_HEADER_WORD, ''), ...r.slice(1)] : r);
        return {
            rows: items.map((r, i) => (marked[i] ? kind.strip(r) : i < firstMarked ? plain(r) : r)),
            from: items,   // de samme linjer, som de stod (de tomme punkter er væk)
            stripped: count,
            mark: kind === kinds[0] ? markedNames[0]
                : kind === kinds[1] ? markedNames[0][0] : numberMatch(markedNames[0])[0].trim(),
            numbered,
            below: items.slice(firstMarked + count).map(first),
        };
    }
    return none;
}
