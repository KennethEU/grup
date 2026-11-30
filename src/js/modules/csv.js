// csv.js: læsning af indsat tekst og CSV, skilletegn og felter.

/**
 * Gæt skilletegnet ud fra en prøvelinje: tabulator, semikolon eller komma.
 */
export function detectDelimiter(line) {
    const tabCount = (line.match(/\t/g) || []).length;
    const semiCount = (line.match(/;/g) || []).length;
    const commaCount = (line.match(/,/g) || []).length;

    if (tabCount > commaCount && tabCount > semiCount) return '\t';
    // Ved lighed vinder semikolon. Dansk Excel bruger ';' som skilletegn og
    // ',' som decimaltegn, så "Anders;7,5" har ét af hvert, og komma ville
    // dele karakteren "7,5" forkert.
    if (semiCount >= commaCount && semiCount > 0) return ';';
    return ',';
}

/**
 * Læs en hel CSV-tekst til en liste af rækker (lister af celler).
 *
 * Går teksten igennem tegn for tegn, så linjeskift inde i citerede felter
 * ikke deler en række i to. Det kræver RFC 4180, og det er almindeligt i
 * Excel-eksporter, hvor Info-celler indeholder linjeskift.
 */
export function parseCSV(text) {
    if (!text || !text.trim()) return [];

    // Gæt skilletegnet ud fra de første linjer. Vi kan ikke dele på '\n' på
    // forhånd (det er netop det, vi vil undgå), så find linjeskiftene uden
    // for citering.
    //
    // Der tælles i op til SAMPLE_LINES linjer, ikke kun den første. En titel
    // over en liste fra Excel har intet skilletegn, så rækkerne under titlen
    // skal bestemme. Ellers ender hver række i én celle.
    const SAMPLE_LINES = 20;
    let linesSeen = 0;
    let firstLineEnd = -1;
    let inQ = false;
    let atCellStart = true; // kun et " i starten af en celle åbner citering
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '"' && (inQ || atCellStart)) {
            if (inQ && text[i + 1] === '"') { i++; continue; }
            inQ = !inQ;
            atCellStart = false;
        } else if (!inQ) {
            if (ch === '\n') {
                firstLineEnd = i;
                if (++linesSeen >= SAMPLE_LINES) break;
                atCellStart = true;
                continue;
            }
            if (ch === ',' || ch === ';' || ch === '\t') atCellStart = true;
            else if (ch !== ' ' && ch !== '\r') atCellStart = false;
        }
    }
    // Færre linjer end SAMPLE_LINES: hele teksten (også sidste linje uden
    // linjeskift). Ellers de første SAMPLE_LINES linjer.
    const sample = linesSeen < SAMPLE_LINES ? text : text.slice(0, firstLineEnd);
    const delimiter = detectDelimiter(sample);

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
            } else if (ch === '\r') {
                // ignoreres, linjeskift håndteres af '\n'-grenen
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
