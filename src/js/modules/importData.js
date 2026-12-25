import { parseCSV, stripListMarkers, decodeTextFile } from './csv.js';
import { stripEmptyColumns, pickDisplayColumn, isNumberColumn } from './students.js';
import { nfc, cellNumber, sameNameShown, sameNameKey } from './cells.js';
import { readLectio, extractLectioNames } from './lectio.js';
import { endSentence } from './nameList.js';
import {
    hasKnownHeader, introLineCount, isTitleOverNames, joinTwoHeaderRows, withoutEmptyPlaces,
    nameColumnsOf, repeatedNameHeader, noteLinesBelow, studentsAboveHeader, looksLikeWholeName,
} from './listEdges.js';
import { HEADER_WORDS, classHeadingName, headerKey, isClassHeading, isHeaderWord, isNameHeaderWithNote, nameParts } from './headerWords.js';

// Importdata må hverken overskrive nabokolonner eller styre appens interne felter.
export function normalizeImportHeaders(headers) {
    const originals = headers.map(value => String(value ?? '').trim() || 'Uden navn');
    const bases = originals.map(name => name.startsWith('_') ? `Kolonne ${name}` : name);
    const reserved = new Set(bases);
    const used = new Set();
    return bases.map(base => {
        let name = base;
        let suffix = 2;
        // Reservér også navne længere henne i filen: A,A,A_2 må ikke miste A_2.
        while (used.has(name)) {
            do { name = `${base}_${suffix++}`; } while (reserved.has(name));
        }
        used.add(name);
        return name;
    });
}

// Har cellen indhold? Samme regel overalt i importen: en formateret tom
// celle (t:'z'), en celle med kun mellemrum og en manglende celle er tomme.
// En formel tæller kun som indhold, når filen ikke har gemt dens resultat.
// Er resultatet tom tekst (=HVIS(A2="";"";"A") trukket ned under listen), er
// cellen tom for læreren. Før blev et ark med sådan en formel i 1.000 rækker
// afvist som for stort (gennemgang 22/12 2026).
function hasContent(cell) {
    return Boolean(cell) && cell.t !== 'z'
        && (String(cell.v ?? '').trim() !== '' || (Boolean(cell.f) && cell.v === undefined));
}

export function sheetDataCells(sheet) {
    if (!sheet) return [];
    return Object.entries(sheet).filter(([key, cell]) =>
        /^[A-Z]+[1-9]\d*$/.test(key) && hasContent(cell));
}

/**
 * Flettede celler. "2a" flettet ned over ti elever i Klasse-kolonnen står i
 * Excel ud for alle ti, men filen gemmer kun værdien i den øverste celle.
 * Derfor skrives værdien ned i hver række, fletningen dækker, så klassen
 * viser det, læreren ser i Excel.
 *
 * Reglerne (hver har sin test i importData.test.js):
 *   - kun NEDAD i fletningens første kolonne. En titel flettet hen over
 *     A1:D1 skal blive ÉN celle, ellers ligner den ikke en titel længere;
 *   - kun i rækker, der har andet indhold. En tom skillelinje inde i en
 *     fletning må ikke blive til en elev uden navn;
 *   - aldrig oven i en celle med indhold;
 *   - ikke en fletning, der starter i arkets øverste linje med indhold, og
 *     ikke et kendt kolonnenavn (HEADER_WORDS). Dér står titlen eller
 *     kolonnenavnene, og "Navn" flettet ned over to linjer med kolonnenavne
 *     ville ellers blive en elev, der hedder "Navn", også under en titel.
 *
 * Arbejder på en KOPI med Excels egne adresser (før compactImportSheet
 * flytter dem). Arket selv røres ikke, så hiddenSheetParts tæller på originalen.
 * @returns {{ sheet: object, filled: number }} filled: antal udfyldte celler
 */
export function fillMergedCells(sheet, utils) {
    const merges = Array.isArray(sheet?.['!merges']) ? sheet['!merges'] : [];
    if (!merges.length) return { sheet, filled: 0 };
    const rowsWithData = new Set(sheetDataCells(sheet).map(([key]) => utils.decode_cell(key).r));
    // En løkke, ikke Math.min(...rækker): et kæmpe ark ville sprænge
    // argumentlisten, før compactImportSheet når at sige "for mange rækker".
    let topRow = Infinity;
    for (const r of rowsWithData) if (r < topRow) topRow = r;
    const copy = { ...sheet };
    let filled = 0;
    for (const merge of merges) {
        const { s, e } = merge || {};
        if (!s || !e || e.r <= s.r || s.r <= topRow) continue;
        const source = sheet[utils.encode_cell(s)];
        if (!hasContent(source)) continue;
        // Et kendt kolonnenavn ("Navn" flettet over to linjer med
        // kolonnenavne under en titel) skrives aldrig ned: det er ingen
        // elevværdi, og linjen under ville blive en elev, der hedder "Navn".
        if (isHeaderWord(source.v)) continue;
        for (let r = s.r + 1; r <= e.r; r++) {
            const key = utils.encode_cell({ r, c: s.c });
            if (!rowsWithData.has(r) || hasContent(copy[key])) continue;
            // Kopien af cellen beholder type og talformat (en dato forbliver
            // en dansk dato), men ikke formlen, kun resultatet.
            const { f, F, ...value } = source;
            copy[key] = value;
            filled++;
        }
    }
    return { sheet: copy, filled };
}

/** Beskeden til læreren om udfyldte flettede celler, eller null. */
export function mergedCellsNote(filled) {
    if (!(filled > 0)) return null;
    return `${filled} ${filled === 1 ? 'celle var' : 'celler var'} flettet sammen med cellen ovenover i Excel. ` +
        'Værdien fra den flettede celle er sat ind hos hver elev, den dækker, sådan som det ser ud i Excel.';
}

// !ref er kun Excels brugte område. Byg et kompakt ark af de faktiske celler,
// så både tomme mellemrum og formatering langt ude i arket er gratis i CSV-leddet.
// Cellerne bevares med type, talformat og formelresultat; kun adresserne flyttes.
export function compactImportSheet(sheet, utils, maxRows) {
    const cells = sheetDataCells(sheet).map(([key, cell]) => ({ ...utils.decode_cell(key), cell }));
    const rows = [...new Set(cells.map(entry => entry.r))].sort((a, b) => a - b);
    const columns = [...new Set(cells.map(entry => entry.c))].sort((a, b) => a - b);
    if (rows.length > maxRows) {
        // Intet loft-tal i beskeden: maxRows har plads til en titel og
        // kolonnenavne, så "Maks 502" ville se ud som 502 elever.
        // Et ark med hele årgangen, filtreret til én klasse, ser kort ud i
        // Excel, så siges det, hvor mange af rækkerne læreren ikke kan se.
        const hidden = hiddenSheetParts(sheet, utils).rows;
        const hiddenPart = hidden > 0 ? ` (heraf ${hidden} skjult eller filtreret fra i Excel, og de tæller med)` : '';
        throw new Error(`Arket har ${rows.length} rækker med indhold${hiddenPart}. Det er flere, end en klasse kan have. Del filen op i én fil pr. klasse.`);
    }
    if (!rows.length) throw new Error('Arket indeholder ingen data.');
    const rowIndex = new Map(rows.map((value, index) => [value, index]));
    const columnIndex = new Map(columns.map((value, index) => [value, index]));
    const compact = {};
    for (const { r, c, cell } of cells) {
        compact[utils.encode_cell({ r: rowIndex.get(r), c: columnIndex.get(c) })] = cell;
    }
    compact['!ref'] = utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: columns.length - 1 } });
    return compact;
}

// De filer, importen tager imod (2.21 i den kritiske gennemgang 12/12 2026).
// Regneark (.xlsx, .xls, .ods) læses af SheetJS. Tekst (.csv, .tsv og .txt,
// som Excel gemmer som "Unicode-tekst") læses af parseCSV, som selv finder
// skilletegnet. .json er en backup. Før blev .txt, .tsv og .ods afvist.
export const SHEET_EXTENSIONS = Object.freeze(['xlsx', 'xls', 'ods']);
export const IMPORT_FILE = /\.(xlsx|xls|ods|csv|tsv|txt|json)$/i;

// Sådan læses en Excel-fil (XLSX.read). Talcellerne skrives bagefter af
// cellText ud fra værdien, ikke formatet. dateNF: Excels indbyggede datoformat
// (nr. 14) følger computerens sprog, så en dansk lærer ser 15-01-2008 i
// Excel. Uden dateNF skriver SheetJS den amerikanske "1/15/08" ind i klassen.
// Ét sted, så importen og testene læser ens.
//
// cellStyles: uden den læser SheetJS ikke, hvilke rækker og kolonner der er
// skjult i en .xlsx (!rows/!cols), og et filter i Excel skjuler netop rækker.
// Den slår også "stubs" til (formaterede tomme celler som t:'z'), men dem
// springer sheetDataCells over. 40.000 formaterede tomme celler koster ca.
// 7 MB og ingen mærkbar tid.
export const XLSX_READ_OPTIONS = Object.freeze({ type: 'array', dateNF: 'dd-mm-yyyy', cellStyles: true });

// Tekstformater, SheetJS selv skal læse (SYLK, RTF og DIF), kendt på starten.
// SYLK starter med "ID;P…", men det gør en CSV med kolonnerne "ID;Personnavn"
// også. Derfor skal næste linje også være en SYLK-linje ("B;Y4;X3").
const SHEETJS_TEXT_FORMATS = /^(?:ID;P[^\r\n]*[\r\n]+[A-Z]{1,2};[A-Z]|\{\\rtf|TABLE\r?\n)/;

/**
 * Er filen i virkeligheden tekst eller en HTML-tabel, selv om den hedder .xls?
 *
 * Mange systemers "Eksportér til Excel" laver ingen rigtig Excel-fil, men en
 * HTML-tabel eller en CSV med endelsen .xls. Excel åbner den alligevel (med en
 * advarsel). SheetJS gætter på cellerne i sådan en fil med AMERIKANSKE regler:
 * "7,5" blev til 75, "05-01-2008" til en anden dato, og æøå i en CSV til
 * volapyk, uden et ord (618. gennemsyn).
 *
 * En rigtig regnearksfil er enten en zip ("PK", .xlsx og .ods) eller binær (den
 * gamle .xls), og den har styretegn, som tekst aldrig har. Excels "XML-regneark
 * 2003" er XML med talværdier og læses fint af SheetJS.
 *
 * @returns {{ kind: 'html'|'text', text: string, note: string|null } | null}
 *          null: en rigtig regnearksfil
 */
function disguisedSheet(bytes) {
    if (bytes[0] === 0x50 && bytes[1] === 0x4B) return null; // "PK": zip
    if (bytes[0] === 0xD0 && bytes[1] === 0xCF) return null; // den gamle .xls
    const { text: decoded, note } = decodeTextFile(bytes);
    const text = decoded.trimStart();
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x08\x0E-\x1F]/.test(text) || SHEETJS_TEXT_FORMATS.test(text)) return null;
    if (text.startsWith('<')) {
        const table = text.search(/<table[\s>]/i);
        if (table === -1 || /<(?:\w+:)?Workbook[\s>]/.test(text)) return null;
        // Fra første tabel: SheetJS afviser en side, der starter med <?xml …?>.
        return { kind: 'html', text: text.slice(table), note };
    }
    return { kind: 'text', text: decoded, note };
}

/**
 * Læs en regnearksfil (SHEET_EXTENSIONS). Importen (ImportSection.vue) og
 * testene bruger begge denne.
 *
 * Svaret er enten arbejdsbogen (`wb`) eller, når filen kun er tekst med
 * endelsen .xls, teksten (`text`), som så læses præcis som en .csv. Kan filen
 * ikke læses, kastes en dansk begrundelse; SheetJS' egen er på engelsk.
 *
 * @param {ArrayBuffer} buffer
 * @param {object} XLSX  SheetJS (hentes først, når den skal bruges)
 * @returns {{ wb?: object, text?: string, note?: string|null }}
 */
export function readSheetFile(buffer, XLSX) {
    const disguised = disguisedSheet(new Uint8Array(buffer));
    if (disguised?.kind === 'text') return { text: disguised.text, note: disguised.note };
    try {
        if (disguised) {
            // raw: cellerne bliver stående som den tekst, der står i tabellen.
            return { wb: XLSX.read(disguised.text, { ...XLSX_READ_OPTIONS, type: 'string', raw: true }) };
        }
        return { wb: XLSX.read(buffer, XLSX_READ_OPTIONS) };
    } catch (err) {
        console.error(err);
        throw new Error(/password/i.test(String(err?.message))
            ? 'filen er beskyttet med en adgangskode. Åbn den i Excel, fjern adgangskoden, og importér den igen. ' +
                'Du kan også kopiere eleverne i Excel og sætte dem ind under "Indsæt tekst / Excel".'
            : 'filen kunne ikke læses som et regneark. Den kan være beskadiget eller beskyttet med en adgangskode. ' +
                'Kan du åbne den i Excel, så kopiér eleverne dér, og sæt dem ind under "Indsæt tekst / Excel".');
    }
}

/**
 * Hvor mange rækker og kolonner MED INDHOLD er skjult i Excel? Et filter
 * (fx hele årgangen filtreret til én klasse), en sammenklappet gruppe og en
 * skjult række gemmes alle som en skjult række. Importen tager dem med (at
 * springe dem over kunne æde elever, læreren har skjult af andre grunde),
 * men siger det (hiddenSheetNote). Tælles på det ORIGINALE ark, før
 * compactImportSheet flytter adresserne. En tom skjult række tæller ikke.
 * @returns {{ rows: number, columns: string[] }} columns: Excels bogstaver
 */
export function hiddenSheetParts(sheet, utils) {
    const hiddenRows = new Set();
    const hiddenColumns = new Set();
    const rowInfo = Array.isArray(sheet?.['!rows']) ? sheet['!rows'] : [];
    const colInfo = Array.isArray(sheet?.['!cols']) ? sheet['!cols'] : [];
    for (const [key] of sheetDataCells(sheet)) {
        const { r, c } = utils.decode_cell(key);
        if (rowInfo[r]?.hidden) hiddenRows.add(r);
        if (colInfo[c]?.hidden) hiddenColumns.add(c);
    }
    return {
        rows: hiddenRows.size,
        columns: [...hiddenColumns].sort((a, b) => a - b).map(c => utils.encode_col(c)),
    };
}

/** Beskeden til læreren om skjulte rækker og kolonner, eller null. */
export function hiddenSheetNote(sheet, utils) {
    const { rows, columns } = hiddenSheetParts(sheet, utils);
    const parts = [];
    if (rows > 0) {
        parts.push(`${rows} ${rows === 1 ? 'række' : 'rækker'} var skjult eller filtreret fra i Excel ` +
            `og kom alligevel med i klassen. Skulle ${rows === 1 ? 'den' : 'de'} ikke med, så slet ` +
            `${rows === 1 ? 'den' : 'dem'} i Excel og importér filen igen, eller slet ${rows === 1 ? 'eleven' : 'eleverne'} i elevlisten.`);
    }
    if (columns.length > 0) {
        const list = columns.length === 1 ? `Kolonne ${columns[0]}` : `Kolonnerne ${columns.slice(0, -1).join(', ')} og ${columns.at(-1)}`;
        parts.push(`${list} var skjult i Excel og kom alligevel med. Skulle ` +
            `${columns.length === 1 ? 'den' : 'de'} ikke med, så slet ${columns.length === 1 ? 'den' : 'dem'} ` +
            'i elevlisten (eller skjul indholdet med højreklik på kolonnenavnet).');
    }
    return parts.length ? parts.join(' ') : null;
}

// ── Skjult i en .ods (LibreOffice) ──
// SheetJS læser ikke, hvad der er skjult i en .ods: et skjult ark, en skjult
// eller filtreret række og en skjult kolonne kommer ud præcis som synlige.
// Så ville sheetsToOffer tilbyde et skjult opslagsark, og hiddenSheetNote
// tie om en årgang, der er filtreret til én klasse (390. gennemsyn).
// Derfor læses filens content.xml her, og det skjulte skrives ind i de
// samme felter, SheetJS bruger for en .xlsx (Workbook.Sheets[i].Hidden,
// !rows[r].hidden og !cols[c].hidden). Så siger importen det samme for begge.

// Afkod de fem faste XML-tegn i et attributværdi.
function xmlText(value) {
    return String(value ?? '').replace(/&(lt|gt|quot|apos|amp);/g, (m, name) =>
        ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[name]);
}

// Værdien af én attribut i et XML-tag, fx attr(tag, 'table:name').
function xmlAttr(tag, name) {
    const match = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
    return match ? xmlText(match[1]) : null;
}

/**
 * Hvad er skjult i en .ods? Læser content.xml som tekst (kun de tags, der
 * betyder noget) og tæller rækker og kolonner, som SheetJS gør: hver
 * <table:table-row> rykker number-rows-repeated rækker frem, også inde i en
 * gruppe eller i kolonnenavne-rækkerne. "collapse" (skjult eller
 * sammenklappet) og "filter" (filtreret fra) er begge skjult.
 *
 * @param {string} xml  content.xml
 * @returns {{ hidden: boolean, rows: number[][], columns: number[][] }[]}
 *          ét element pr. ark i filens rækkefølge (samme som SheetNames);
 *          rows og columns er intervaller [fra, til] med til ikke medregnet
 */
export function odsHiddenParts(xml) {
    const text = String(xml ?? '').replace(/<!--[\s\S]*?-->/g, '');
    // Tabel-stilene, der skjuler et ark: <style:style style:name="ta2"
    // style:family="table"> med <style:table-properties table:display="false"/>.
    const hiddenStyles = new Set();
    // Et selvlukkende <style:style …/> har ingen krop og springes over: ellers
    // strakte "kroppen" sig til den næste stils slut-tag og slugte den stil.
    for (const [, open, body] of text.matchAll(/(<style:style\b(?:[^>]*[^/>])?>)([\s\S]*?)<\/style:style>/g)) {
        if (xmlAttr(open, 'style:family') !== 'table') continue;
        if (/<style:table-properties\b[^>]*\stable:display="false"/.test(body)) {
            hiddenStyles.add(xmlAttr(open, 'style:name'));
        }
    }
    const sheets = [];
    let sheet = null;
    let row = -1;
    let rowRepeat = 1;
    let column = 0;
    // (?=[\s/>]): "table" må ikke ramme <table:table-row> eller <table:table-cell>.
    const tags = /<(\/?)table:(table|table-row|table-column)(?=[\s/>])([^>]*?)(\/?)>/g;
    for (const [tag, closing, kind, , selfClosing] of text.matchAll(tags)) {
        if (kind === 'table') {
            if (closing) { sheet = null; continue; }
            if (selfClosing) continue;
            sheet = { hidden: hiddenStyles.has(xmlAttr(tag, 'table:style-name')), rows: [], columns: [] };
            sheets.push(sheet);
            row = -1;
            rowRepeat = 1;
            column = 0;
            continue;
        }
        if (!sheet) continue;
        const visibility = xmlAttr(tag, 'table:visibility');
        const hidden = visibility === 'collapse' || visibility === 'filter';
        if (kind === 'table-column') {
            if (closing) continue;
            const repeat = Math.max(1, parseInt(xmlAttr(tag, 'table:number-columns-repeated') || '1', 10) || 1);
            if (hidden) sheet.columns.push([column, column + repeat]);
            column += repeat;
            continue;
        }
        // table-row: samme tælling som SheetJS (rækken rykker frem ved
        // slut-tagget), så rækkenumrene passer til arkets celler.
        if (closing) { row += rowRepeat; rowRepeat = 1; continue; }
        if (row === -1) row = 0;
        rowRepeat = Math.max(1, parseInt(xmlAttr(tag, 'table:number-rows-repeated') || '1', 10) || 1);
        if (hidden) sheet.rows.push([row, row + rowRepeat]);
    }
    return sheets;
}

/**
 * Skriv det skjulte fra odsHiddenParts ind i arbejdsbogen, i de felter
 * sheetsToOffer og hiddenSheetParts læser. Kun rækker og kolonner med
 * indhold markeres: LibreOffice gemmer arkets resterende million rækker som
 * én gentaget række, og den kan godt være skjult.
 */
export function markOdsHidden(wb, parts, utils) {
    const names = wb?.SheetNames || [];
    if (!Array.isArray(parts) || parts.length !== names.length) return;
    wb.Workbook = wb.Workbook || {};
    wb.Workbook.Sheets = wb.Workbook.Sheets || [];
    names.forEach((name, index) => {
        const part = parts[index];
        const sheet = wb.Sheets?.[name];
        if (!part || !sheet) return;
        if (part.hidden) wb.Workbook.Sheets[index] = { ...(wb.Workbook.Sheets[index] || {}), name, Hidden: 1 };
        if (!part.rows.length && !part.columns.length) return;
        const cells = sheetDataCells(sheet).map(([key]) => utils.decode_cell(key));
        // Intervallerne foldes ud til et sæt, men kun op til den sidste
        // række og kolonne med indhold. Et filter giver ét interval pr.
        // skjult række, og et opslag pr. celle skal ikke gennemløbe dem alle.
        const expand = (ranges, last) => {
            const set = new Set();
            for (const [from, to] of ranges) for (let n = from; n < Math.min(to, last + 1); n++) set.add(n);
            return set;
        };
        let lastRow = -1;
        let lastColumn = -1;
        for (const { r, c } of cells) {
            if (r > lastRow) lastRow = r;
            if (c > lastColumn) lastColumn = c;
        }
        const hiddenRows = expand(part.rows, lastRow);
        const hiddenColumns = expand(part.columns, lastColumn);
        for (const { r, c } of cells) {
            if (hiddenRows.has(r)) {
                if (!Array.isArray(sheet['!rows'])) sheet['!rows'] = [];
                sheet['!rows'][r] = { ...(sheet['!rows'][r] || {}), hidden: true };
            }
            if (hiddenColumns.has(c)) {
                if (!Array.isArray(sheet['!cols'])) sheet['!cols'] = [];
                sheet['!cols'][c] = { ...(sheet['!cols'][c] || {}), hidden: true };
            }
        }
    });
}

/**
 * content.xml fra en .ods, som tekst, eller null. CFB er SheetJS' zip-læser
 * (XLSX.CFB), så ingen ny afhængighed.
 */
export function odsContentXml(buffer, CFB) {
    try {
        const zip = CFB.read(new Uint8Array(buffer), { type: 'array' });
        const file = CFB.find(zip, 'content.xml');
        return file?.content ? new TextDecoder('utf-8').decode(new Uint8Array(file.content)) : null;
    } catch {
        return null;
    }
}

/**
 * De ark, importen tilbyder: ark med data, som læreren kan se i Excel. Et
 * skjult ark (fx en opslagsliste) tilbydes ikke. Er der KUN skjulte ark med
 * data, tilbydes de alligevel. Hellere det end "ingen data".
 */
export function sheetsToOffer(wb) {
    const names = wb?.SheetNames || [];
    // Workbook.Sheets står i samme rækkefølge som SheetNames. Slå op på
    // pladsen, ikke på navnet: ikke alle filtyper giver arkets navn med.
    const meta = wb?.Workbook?.Sheets || [];
    const hidden = new Set(names.filter((name, index) => Boolean(meta[index]?.Hidden)));
    const withData = names.filter(name => sheetDataCells(wb.Sheets[name]).length > 0);
    const visible = withData.filter(name => !hidden.has(name));
    return visible.length ? visible : withData;
}

/**
 * Klassens navn, når læreren har valgt ét ark i en fil med flere. Hedder
 * arket som en klasse ("2b"), får klassen arkets navn. Før fik alle klasser
 * fra årgangens fil filens navn: "Årgang 2026", "Årgang 2026 (2)" … og intet
 * viste, hvem der var 2b (603. gennemsyn). Et ark som "Elever" eller "Ark1"
 * siger mindre end filnavnet og bruges ikke. Et navn, læreren selv har
 * skrevet i feltet, vinder altid (kalderen spørger kun, når hun ikke har).
 *
 * @returns {string|null} navnet, eller null: brug filnavnet
 */
export function classNameFromSheet(sheetName) {
    const name = String(sheetName ?? '').replace(/\s+/g, ' ').trim();
    return isClassHeading(name) ? name : null;
}

/**
 * Klassernes navne, når læreren har valgt ark i en fil med flere (603.). Ét
 * ark: arkets navn, hvis det er en klasse, ellers filens, eller det, læreren
 * selv har skrevet. Flere ark: hvert ark skal kunne kendes, så her står arkets
 * navn altid i klassens: "2a", eller "Årgang 2026 Hold 1".
 *
 * @param {string[]} chosen   de valgte ark
 * @param {string} baseName   filnavnet uden endelse, eller lærerens eget navn
 * @param {boolean} typed     har læreren selv skrevet navnet?
 * @returns {string[]} et navn pr. ark, i samme rækkefølge
 */
export function classNamesForSheets(chosen, baseName, typed) {
    return chosen.map(sheet => (typed ? null : classNameFromSheet(sheet))
        || (chosen.length > 1 ? `${baseName} ${String(sheet).replace(/\s+/g, ' ').trim()}` : baseName));
}

// Plads over eleverne i et ark: en titel OG kolonnenavne ('auto' springer en
// titel over). Det præcise loft på antal elever står i readClassText; loftet
// i compactImportSheet er kun et værn mod kæmpe ark.
export const SHEET_ROWS_ABOVE_STUDENTS = 2;

/**
 * Et Excel-ark som den tekst, readClassText læser: kun de faktiske celler
 * (compactImportSheet), uden tomme rækker. Importen (ImportSection.vue) og
 * testene bruger begge denne, så testene prøver præcis importens vej.
 */
export function sheetToImportCsv(sheet, utils, maxStudents) {
    return sheetToImport(sheet, utils, maxStudents).csv;
}

/**
 * Som sheetToImportCsv, men siger også, hvor mange flettede celler der er
 * udfyldt (fillMergedCells), og hvor mange fejlceller der er sat ind som
 * tomme. Importen skal sige det til læreren, for en fil har intet udsnit.
 * Fletningerne udfyldes FØR compactImportSheet, for !merges har Excels
 * egne adresser.
 *
 * Fejlceller (t:'e'): en formel, der ikke kunne regnes ud, fx et LOPSLAG,
 * der ikke fandt eleven, eller et MIDDEL over tomme celler. SheetJS giver
 * den engelske kode ("#N/A", "#DIV/0!"), som en dansk lærer ikke kender fra
 * sin Excel ("#I/T", "#DIVISION/0!"). Som tekst ville alle elever med "#N/A"
 * blive samlet af Klyng som én værdi, og en talkolonne fik tekst. Derfor
 * bliver cellen tom (530. gennemsyn). Kun fil-vejen: indsat tekst har et
 * udsnit, hvor læreren ser værdien, og "#I/T" i ren tekst kan ikke skelnes
 * sikkert fra en tekst, læreren selv har skrevet. En .ods fra en dansk
 * LibreOffice giver kun nogle fejl som t:'e' (#DIV/0!); "#NAVN?" kommer
 * som tekst og bliver stående.
 *
 * `date1904`: arbejdsbogens datoer tælles fra 1904 (usesDate1904).
 * @returns {{ csv: string, mergedFilled: number, errorCells: number }}
 */
export function sheetToImport(sheet, utils, maxStudents, date1904 = false) {
    const merged = fillMergedCells(sheet, utils);
    const compact = compactImportSheet(merged.sheet, utils, maxStudents + SHEET_ROWS_ABOVE_STUDENTS);
    // Talcellerne skrives ud fra deres værdi, ikke deres format (cellText).
    // Kopier, så den oprindelige celle (og arket) er urørt.
    const cells = {};
    let errorCells = 0;
    // Er cellens række en sumlinje ("Gennemsnit  #DIV/0!")? Så bliver fejlen
    // stående, for readClassText springer linjen over. Med en tom celle stod
    // "Gennemsnit" alene og blev en elev (629. gennemsyn).
    const width = utils.decode_range(compact['!ref']).e.c + 1;
    const inSummaryRow = (key) => {
        const { r } = utils.decode_cell(key);
        const row = Array.from({ length: width }, (_, c) => {
            const cell = compact[utils.encode_cell({ r, c })];
            return cell?.t === 'e' ? cell.w ?? '#N/A' : cell ? cellText(cell, date1904) : '';
        });
        return summaryRowLabel(row) !== null;
    };
    for (const [key, cell] of Object.entries(compact)) {
        if (key.startsWith('!')) cells[key] = cell;
        else if (cell?.t === 'e' && inSummaryRow(key)) { const text = cell.w ?? '#N/A'; cells[key] = { t: 's', v: text, w: text }; }
        else if (cell?.t === 'e') { cells[key] = { t: 's', v: '', w: '' }; errorCells++; }
        // En sandt/falsk-celle bliver til tekst: SheetJS skriver ellers selv TRUE.
        else if (cell?.t === 'b') { const text = cellText(cell); cells[key] = { t: 's', v: text, w: text }; }
        else cells[key] = cell?.t !== 'n' ? cell : { ...cell, w: cellText(cell, date1904) };
    }
    // "sep=," øverst: teksten er skrevet med komma, og det siges til
    // parseCSV (csv.js), som så ikke gætter. SheetJS citerer kun celler med
    // komma, anførselstegn eller linjeskift. Et semikolon eller en tabulator i
    // en celle står uciteret, og gættet (detectDelimiter) lod dem vinde: et ark
    // med én kolonne ("Anna; 1g") eller med et ";" på hver linje blev delt i
    // to kolonner uden et ord (542. gennemsyn). Linjen forsvinder i parseCSV.
    const csv = utils.sheet_to_csv(cells, { blankrows: false });
    return { csv: 'sep=,\n' + csv, mergedFilled: merged.filled, errorCells };
}

/**
 * Tæller arbejdsbogen datoer fra 1904? Det gjorde Excel til Mac før 2011, og
 * en gammel skabelon beholder det. Uden dette blev hver dato fire år og en dag
 * for tidlig (618. gennemsyn).
 */
export function usesDate1904(wb) {
    return Boolean(wb?.Workbook?.WBProps?.date1904);
}

/** Beskeden til læreren om fejlceller, der er sat ind som tomme, eller null. */
export function errorCellsNote(count) {
    if (!(count > 0)) return null;
    return `${count} ${count === 1 ? 'celle' : 'celler'} viste en fejl i Excel (fx #I/T eller #DIVISION/0!, ` +
        `fra en formel, der ikke kunne regnes ud) og er sat ind som ${count === 1 ? 'tom' : 'tomme'}. ` +
        'Skal værdierne med, så ret formlerne i Excel og importér filen igen.';
}

// Formatets egne tegn, uden tekst i anførselstegn, "\x" og [farve]/[$-406].
function bareFormat(format) {
    return String(format ?? '')
        .replace(/"[^"]*"/g, '')
        .replace(/\\./g, '')
        .replace(/\[[^\]]*\]/g, '');
}

/**
 * Er Excel-formatet et dato- eller tidsformat? Et format som "dd-mm-yyyy",
 * "d. mmm yyyy" eller "hh:mm". Tekst i anførselstegn, "\x" og [farve] eller
 * [$-406] tæller ikke med. "General", "#,##0" og "0%" har ingen af bogstaverne.
 */
export function isDateFormat(format) {
    const f = bareFormat(format);
    if (/^general$/i.test(f.trim())) return false;
    return /[ymdhs]/i.test(f);
}

// Viser formatet kun tid og ingen dato ("hh:mm", "[h]:mm", "mm:ss")?
// "mmm" alene er en måned og altså en dato.
function isTimeOnlyFormat(format) {
    return !/[yd]/i.test(bareFormat(format)) && (/[hs]/i.test(bareFormat(format)) || isElapsedHours(format));
}

// "[h]:mm": timer i alt. 30 timer vises som "30:00", ikke som "06:00".
function isElapsedHours(format) {
    return /\[h+\]/i.test(String(format ?? ''));
}

// To cifre: 5 → "05".
const two = (n) => String(n).padStart(2, '0');

/**
 * En dato eller et klokkeslæt fra Excels serienummer, som en dansk lærer
 * skriver det: "15-01-2008", "08:30" eller "15-01-2008 08:30". Excel tæller
 * dage fra 30-12-1899 (med 1900-fejlen, som kun rammer datoer før marts 1900).
 *
 * Viser formatet kun tid, kommer der aldrig en dato: 30 timers fravær
 * ("[h]:mm") blev før til "31-12-1899 06:00" (627. gennemsyn).
 *
 * @returns {string} '' når cellen ikke kan skrives sådan (så bruges Excels tekst)
 */
function serialDateText(serial, format) {
    if (serial < 0) return '';
    // Hele sekunder først: et tal med regnestøj lige under midnat hører til
    // næste dag, som Excel viser det.
    const seconds = Math.round(serial * 86400);
    const day = Math.floor(seconds / 86400);
    const minutes = Math.floor((seconds - day * 86400) / 60);
    const clock = (hours) => `${two(hours)}:${two(minutes % 60)}`;
    const elapsed = isElapsedHours(format);
    const showsHours = elapsed || /h/i.test(bareFormat(format));
    if (isTimeOnlyFormat(format)) {
        if (!showsHours) return ''; // "mm:ss"
        return clock(Math.floor(minutes / 60) + (elapsed ? day * 24 : 0));
    }
    const parts = [];
    if (day >= 1) {
        const d = new Date(Date.UTC(1899, 11, 30) + day * 86400000);
        parts.push(`${two(d.getUTCDate())}-${two(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`);
    }
    // Klokkeslættet kun, når formatet viser timer.
    if (showsHours && (minutes > 0 || day < 1)) parts.push(clock(Math.floor(minutes / 60)));
    return parts.join(' ');
}

/**
 * Teksten for en talcelle fra Excel (2.5 i den kritiske gennemgang 12/12 2026).
 *
 * Før blev arket skrevet med cellens format (`w`). 1250 med formatet "#,##0"
 * blev "1,250", som appen læser som 1,25, og 0,125 med "0%" blev teksten
 * "13%". Nu skrives tal ud fra værdien (`v`) med dansk decimalkomma: "1250",
 * "0,125", "7,5". En formel giver sit gemte resultat, uden regnestøj
 * (0,30000000000000004 bliver 0,3).
 *
 * Undtagelser:
 *  - en dato eller et klokkeslæt skrives som en dansk dato ("15-01-2008"),
 *    også fra en .ods, hvor SheetJS ellers skriver den amerikanske "1/15/08";
 *  - sandt/falsk (også Excels afkrydsningsfelter) skrives SAND og FALSK, som
 *    en dansk Excel viser og kopierer det. SheetJS giver TRUE og FALSE;
 *  - foranstillede nuller fra formatet ("00": 2 vises som "02") bliver
 *    stående, for det er samme tal, og læreren ser "02" i Excel.
 */
export function cellText(cell, date1904 = false) {
    const v = cell?.v;
    const w = cell?.w;
    if (cell?.t === 'b') return v ? 'SAND' : 'FALSK';
    if (typeof v !== 'number' || !Number.isFinite(v)) return w ?? String(v ?? '');
    if (isDateFormat(cell.z)) {
        // 1462 dage mellem de to måder at tælle på. Et klokkeslæt eller et antal
        // timer er det samme i begge.
        const shift = date1904 && v >= 1 && !isTimeOnlyFormat(cell.z) ? 1462 : 0;
        return serialDateText(v + shift, cell.z) || w || '';
    }
    if (typeof w === 'string' && /^\d+$/.test(w) && Number(w) === v) return w;
    const text = String(Number(v.toPrecision(15)));
    // Meget store eller små tal ("1e+21"): så hellere Excels egen tekst.
    if (/e/i.test(text)) return w ?? text;
    return text.replace('.', ',');
}

/**
 * En stille note til udsnittet "Sådan bliver klassen", når to eller flere
 * elever har samme navn i navnekolonnen (første kolonne), ellers ''.
 * Motoren og aftalerne holder dem adskilt, men læreren ser bare samme navn to
 * gange: i Aftaler, på gruppekortene og i udskriften. Noten beder om et
 * mellemnavn eller et forbogstav, før klassen oprettes ((248), Kenneth 6/12
 * 2026). Navnene sammenlignes som i restoreGroups.normalizeName: samme
 * tegnform, mellemrum foldet og uden forskel på store og små bogstaver.
 * Noten viser stavemåden fra den første elev med navnet.
 *
 *
 * Har klassen Fornavn og Efternavn i hver sin kolonne (`columns`), og står
 * Vis-kolonnen på en af dem, sammenlignes de fulde navne. "Emil Hansen" og
 * "Emil Berg" hedder ikke det samme, og før bad noten læreren skrive et
 * mellemnavn ved dem (462. gennemsyn). De står dog ens på gruppekortene, så
 * noten peger i stedet på Kort navn, der giver "Emil H." og "Emil B.".
 *
 * @param {object[]} rows     elevrækkerne fra readClassText
 * @param {string}   column   navnekolonnen
 * @param {string[]} [columns] klassens kolonner (readClassText's headers)
 */
const MAX_SAME_NAMES_IN_NOTE = 3;
export function sameNameNote(rows, column, columns) {
    const advice = 'Skriv fx et mellemnavn eller et forbogstav, så du kan kende dem fra hinanden.';
    const parts = nameParts(columns);
    if (parts && (column === parts.first || column === parts.last)) {
        const fullName = (row) => parts.parts.map(c => sameNameShown(row?.[c])).filter(Boolean).join(' ');
        const full = sameNames(rows, fullName);
        if (full.length) return sameNamesText(full, advice);
        const shown = sameNames(rows, row => row?.[column]);
        if (!shown.length) return '';
        const hint = `De står ens på gruppekortene. Vælg "+ Lav kort navn (fornavn)" under "Vis:" i elevlisten, så får de et bogstav fra ${column === parts.first ? 'efternavnet' : 'fornavnet'} med.`;
        if (shown.length === 1) return `${shown[0].count} elever hedder ${shown[0].shown} i "${column}". ${hint}`;
        return `Nogle elever har samme ${column === parts.first ? 'fornavn' : 'efternavn'}: ${sameNamesList(shown)}. ${hint}`;
    }
    const same = sameNames(rows, row => row?.[column]);
    return same.length ? sameNamesText(same, advice) : '';
}

// Navnene, der står mere end én gang: `{ shown, count }` i listens rækkefølge.
function sameNames(rows, nameOf) {
    const byKey = new Map();
    for (const row of rows || []) {
        const shown = sameNameShown(nameOf(row));
        if (!shown) continue;
        const key = sameNameKey(shown);
        const entry = byKey.get(key);
        if (entry) entry.count++;
        else byKey.set(key, { shown, count: 1 });
    }
    return [...byKey.values()].filter(e => e.count > 1);
}

// "A (2), B (3) og 2 navne mere". Også noten over grupperne (sameNameGroups.js).
export function sameNamesList(same) {
    const parts = same.slice(0, MAX_SAME_NAMES_IN_NOTE).map(e => `${e.shown} (${e.count})`);
    const rest = same.length - parts.length;
    if (rest > 0) parts.push(rest === 1 ? '1 navn mere' : `${rest} navne mere`);
    return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} og ${parts[parts.length - 1]}`;
}

function sameNamesText(same, advice) {
    if (same.length === 1) return `${same[0].count} elever hedder ${endSentence(same[0].shown)} ${advice}`;
    return `Nogle elever har samme navn: ${sameNamesList(same)}. ${advice}`;
}

/**
 * Er første kolonne løbenumre og anden kolonne navne, i en liste uden
 * kolonnenavne? Numrene skal tælle op med én ad gangen, og næsten alle værdier
 * i anden kolonne skal være tekst og forskellige. Så rammes en anonym liste
 * ("1  Pige", "2  Dreng") ikke: dér er numrene elevernes navne.
 */
function numberedNames(rows) {
    if (rows.length < 3) return false;
    if (!isNumberColumn(rows.map(r => r[0]))) return false;
    const names = rows.map(r => String(r[1] ?? '').trim()).filter(Boolean);
    const words = names.filter(n => /\p{L}{2}/u.test(n));
    return names.length * 10 >= rows.length * 8 && words.length === names.length
        && new Set(names.map(n => n.toLowerCase())).size * 10 >= names.length * 8;
}

// Cellerne i en kolonne, uden de tomme.
function filledCells(rows, col) {
    return rows.map(r => String(r[col] ?? '').trim()).filter(Boolean);
}

// Hvor stor en del af værdierne er forskellige (0 til 1)?
function distinctShare(values) {
    return values.length ? new Set(values.map(v => v.toLowerCase())).size / values.length : 0;
}

// Er første kolonne løbenumre, evt. forfra ved hver klasse?
function hasRowNumbers(rows) {
    const cells = rows.map(r => r[0]);
    return isNumberColumn(cells) || numbersPerClass(cells);
}

/**
 * Er cellerne numre, der tæller op og starter forfra ved hver klasse
 * (1, 2, 3 … 1, 2, 3 …)? Mindst tre elever pr. klasse i snit, så en kolonne
 * med niveauer (1, 2, 1, 1) ikke rammes. Én klasse: se isNumberColumn.
 */
function numbersPerClass(cells) {
    const starts = [];
    cells.forEach((c, i) => { if (/^1[.)]?$/.test(String(c ?? '').trim())) starts.push(i); });
    if (starts[0] !== 0 || starts.length * 3 > cells.length) return false;
    return starts.every((from, i) => isNumberColumn(cells.slice(from, starts[i + 1])));
}

/**
 * Hvilken kolonne har navnene i en liste UDEN kolonnenavne? Næsten altid den
 * første. Men står klassen først ("2a  Anna Holm" for en hel årgang), hed
 * alle på gruppekortene "2a" (601. gennemsyn). Derfor den første senere
 * kolonne, der ligner navne, når første kolonne enten er
 *   - få værdier, der går igen (højst en fjerdedel er forskellige), eller
 *   - løbenumre ("1  2a  Anna Holm"), også når de starter forfra ved hver klasse.
 * Ligner navne: udfyldt på næsten alle linjer, bogstaver uden tal og @, og
 * for det meste forskellige. Fornavne går igen på en årgang, så dér er mere
 * end halvdelen nok; ved løbenumre kræves 80 %, for i en anonym liste
 * ("1  Pige  Odense") er numrene selv elevernes navne.
 * Er intet tydeligt, er det den første kolonne.
 */
function nameColumnIndex(rows, maxCols) {
    if (rows.length < 4) return 0;
    const first = filledCells(rows, 0);
    const numbered = hasRowNumbers(rows);
    if (!numbered && (first.length < 4 || distinctShare(first) > 0.25)) return 0;
    for (let col = 1; col < maxCols; col++) {
        const values = filledCells(rows, col);
        if (values.length < rows.length * 0.8) continue;
        const wordy = values.filter(v => /\p{L}{2}/u.test(v) && !/[\d@]/.test(v)).length;
        const share = distinctShare(values);
        if (wordy >= values.length * 0.9 && (numbered ? share >= 0.8 : share > 0.5)) return col;
    }
    return 0;
}

/**
 * Klassenavne, der står alene på en linje over klassens elever ("2a" over
 * Anna, Bo …, "2b" over Clara …). Før blev de elever, der hed "2a" og "2b",
 * uden et ord (601. gennemsyn). Svaret er linjernes pladser. Kravene:
 *   - "2a" er linjens eneste udfyldte celle og står i listens første kolonne;
 *   - teksten er ikke også en værdi ud for andre elever (så er linjen en elev
 *     uden navn);
 *   - der står elever under den;
 *   - der er mindst dobbelt så mange andre linjer, så en anonym liste
 *     ("1a", "1b", "1c") ikke rammes.
 */
function classHeadingRows(rows) {
    const text = (c) => String(c ?? '').trim();
    const firstFilled = rows.map(r => r.findIndex(c => text(c) !== ''));
    // Ikke Math.min(...): et kæmpe ark giver for mange argumenter.
    const left = firstFilled.reduce((min, i) => (i >= 0 && i < min ? i : min), Infinity);
    const alone = (r) => r.filter(c => text(c) !== '').length === 1;
    const values = new Set(rows.filter(r => !alone(r)).map(r => text(r[left]).toLowerCase()));
    const isHeading = rows.map((r, i) => firstFilled[i] === left && isClassHeading(r[left])
        && alone(r) && !values.has(text(r[left]).toLowerCase()));
    const lastStudent = isHeading.lastIndexOf(false);
    const found = new Set();
    isHeading.forEach((yes, i) => { if (yes && i < lastStudent) found.add(i); });
    return found.size * 2 <= rows.length - found.size ? found : new Set();
}

// Kolonnen, importen selv laver, når klasserne står under hinanden (601.).
const CLASS_COLUMN = 'Klasse';

/**
 * Hvilken klasse står hver linje under? "2a" over Anna og Bo, "2b" over Clara
 * giver Anna og Bo "2a" og Clara "2b" (601., Kenneths ja 25/12 2026). Linjer
 * over det første klassenavn får intet.
 *
 * @param {string[][]} rows        alle linjer
 * @param {Set<number>} headingRows klassenavnenes pladser (classHeadingRows)
 * @returns {Map<string[], string>|null} linje til klasse. Null, når der er
 *          færre end to forskellige klasser: så siger kolonnen ingenting
 */
function classOfRows(rows, headingRows) {
    const spelling = new Map();   // "2A" og "2a" er samme klasse, skrevet som første gang
    const classOf = new Map();
    let current = null;
    rows.forEach((row, i) => {
        if (headingRows.has(i)) {
            const name = classHeadingName(row.find(c => String(c ?? '').trim() !== ''));
            const key = name.toLowerCase();
            if (!spelling.has(key)) spelling.set(key, name);
            current = spelling.get(key);
        } else if (current !== null) classOf.set(row, current);
    });
    return spelling.size >= 2 ? classOf : null;
}

/**
 * Hvor mange EKSTRA titellinjer står der over den titel, isTitleLine finder
 * ("Årgang 2.g" over "Samfundsfag" over "Navn  Køn")? Højst to, hver med én
 * udfyldt celle, og kun når der står rigtige kolonnenavne under dem. Før blev
 * begge titler OG "Navn" elever uden et ord (601. gennemsyn).
 */
function extraTitleLines(rows) {
    for (let extra = 1; extra <= 2; extra++) {
        const top = rows[extra - 1]?.map(c => String(c ?? '').trim()).filter(Boolean) ?? [];
        if (top.length !== 1 || HEADER_WORDS.has(top[0].toLowerCase())) return 0;
        if (isTitleLine(rows.slice(extra))) return extra;
    }
    return 0;
}

/**
 * Ligner ALLE kolonner fulde navne? Så står flere klasser nok ved siden af
 * hinanden, og hver linje blev til én elev med de andres navne som celler.
 * Mindst to ord med stort begyndelsesbogstav, så Fornavn | Efternavn ikke
 * rammes. Kun til en advarsel (601. gennemsyn).
 */
function onlyFullNameColumns(rows, maxCols) {
    if (maxCols < 2 || rows.length < 3) return false;
    for (let col = 0; col < maxCols; col++) {
        const values = filledCells(rows, col);
        const names = values.filter(v => /^\p{Lu}[\p{L}'.-]*(?:\s+\p{L}[\p{L}'.-]*){1,5}$/u.test(v)).length;
        if (values.length < 2 || names < values.length * 0.8 || distinctShare(values) < 0.8) return false;
    }
    return true;
}

/**
 * Læs en indsat tekst eller en CSV-fil som en klasse: kolonnenavne, rækker og
 * advarsler, uden at gemme noget. createClass() (classStore.js) gemmer det,
 * denne funktion giver, og importens udsnit ("Sådan bliver klassen" i
 * ImportSection.vue) viser det, mens læreren indsætter. Samme funktion, så
 * udsnittet aldrig kan vise noget andet end det, der bliver oprettet.
 * Rækkerne har endnu ingen _rowId (createClass giver dem det).
 *
 * @param {string} csvContent
 * @param {boolean|'auto'} hasHeaders  er første linje kolonnenavne? 'auto':
 *                              afgør det selv (looksLikeHeaderRow). Det bruger
 *                              importen; true/false bruges kun i testene
 * @param {number} maxRows      højst så mange elever (MAX_ROWS_PER_CLASS)
 * @returns {{ error: string } | { headers: string[], data: object[], warnings: string[], infoWarnings: string[], usedHeaders: boolean, firstColumnHeaders: string[]|null }}
 */
export function readClassText(csvContent, hasHeaders, maxRows) {
    // RFC 4180-parser: klarer citerede felter over flere linjer,
    // skilletegn inde i felter og dobbelte anførselstegn.
    // NFC før alt andet: "å" skrevet som a + ring (typisk kopieret ud af
    // en PDF) gemmes som det ene tegn, et dansk tastatur skriver. Ellers
    // bliver "Århus" og "Århus" to værdier i hver regel og hver liste.
    // nfc() fjerner også usynlige tegn.
    const allParsed = parseCSV(nfc(csvContent));
    if (allParsed.length === 0) return { error: 'Tom fil' };

    // "2a" alene på en linje over klassens elever er ikke en elev
    // (classHeadingRows). Før listetegnene, for "1.", "2." … starter tit
    // forfra under hver klasse. En titel lige over kolonnenavnene bliver
    // stående: den tager isTitleLine nedenfor, som også siger det.
    const headingRows = hasHeaders === 'auto' ? classHeadingRows(allParsed) : new Set();
    // Før titlen tages ud: "2a" over "Navn  Køn" er både en titel og klassen
    // for eleverne under den.
    const classOfParsed = classOfRows(allParsed, headingRows);
    const headingNames = [...headingRows].map(i => allParsed[i].map(c => String(c ?? '').trim()).find(Boolean));
    if (headingRows.has(0) && isTitleLine(allParsed)) headingRows.delete(0);
    const classHeadings = [...headingRows].map(i => allParsed[i].map(c => String(c ?? '').trim()).find(Boolean));
    const rawParsed = headingRows.size ? allParsed.filter((_, i) => !headingRows.has(i)) : allParsed;

    // En liste kopieret fra Word: "1.\tAne Bo" eller "•\tAne Bo" på næsten
    // alle linjer. Listetegnet er ikke en kolonne og fjernes (stripListMarkers
    // i csv.js). Det siges i en advarsel nedenfor.
    const listMarks = stripListMarkers(rawParsed);
    const parsed = listMarks.rows;
    Object.defineProperty(parsed, 'unclosedQuote', { value: allParsed.unclosedQuote, enumerable: false });

    // Excel-filer har næsten altid et "brugt område", der er bredere end
    // dataene, med en stribe navnløse tomme kolonner. De fjernes FØR
    // overskrifterne udledes, så en tom kolonne længst til venstre ikke
    // bliver navnekolonnen.
    const stripped = stripEmptyColumns(parsed);
    const emptyColumnsRemoved = stripped.removed;
    let rows = stripped.rows;
    if (rows.length === 0 || rows[0].length === 0) return { error: 'Tom fil' };
    // Klassen følger linjen, mens titler, sumlinjer og tomme pladser tages ud
    // nedenfor. Linjerne er kopier nu, men står i samme rækkefølge.
    const classOf = new Map(classOfParsed ? rows.map((r, i) => [r, classOfParsed.get(listMarks.from[i]) ?? '']) : []);

    // Afgør selv, om første linje er kolonnenavne: et flueben, programmet
    // selv kan regne ud, kan kun ødelægge noget. En titel over listen
    // ("Klasse 2bx elevliste" over "Navn  Køn  Niveau") springes over først,
    // men kun når linjen under den tydeligt er
    // kolonnenavne (isTitleLine), så en elev aldrig forsvinder.
    // Kun kolonnenavne og ingen elever (fx en tom skabelon, eller kun
    // overskriftslinjen er kopieret): før blev "Navn" en elev, der hed
    // "Navn", i stilhed, og med en titel over blev det to falske elever.
    if (hasHeaders === 'auto') {
        const onlyHeaders = headerRowsOnly(rows);
        if (onlyHeaders) {
            return { error: `Listen har kun kolonnenavne (${onlyHeaders}) og ingen elever. Sæt eleverne ind under kolonnenavnene.` };
        }
    }

    const usesAuto = hasHeaders === 'auto';
    let titleLine = null;
    let extraTitles = [];   // titler over titlen (extraTitleLines)
    // Sumlinjer ØVERST ("Gennemsnit  8,25" over eller lige under
    // kolonnenavnene). Før blev de elever uden et ord, og stod en over
    // kolonnenavnene, blev "Navn" også en elev (568. gennemsyn). Se
    // summaryRowLabel; samme krav som nederst.
    const topSummaryLabels = [];
    // Linjer over kolonnenavnene med mere end én celle ("Klasse  2b") og en
    // titel over bare navne ("2b samfundsfag"). Se listEdges.js.
    let introLines = [];
    let joinedHeaders = false;   // kolonnenavnene stod på to linjer
    // Linjer over kolonnenavnene, der nok er elever (studentsAboveHeader). De
    // kommer med som de første elever, og en advarsel siger det.
    let studentsAbove = [];
    // Første linje er kolonnenavne ud fra et gæt (tal under tekst, værdier
    // der går igen) og ikke et kendt kolonnenavn: så kan det være en elev,
    // der er blevet til kolonnenavne. Det siges i en advarsel nedenfor.
    let guessedHeaders = false;
    if (hasHeaders === 'auto') {
        // Over kolonnenavnene springes sumlinjer kun over, når linjen under
        // dem har et rigtigt kolonnenavn (hasKnownHeader), som ved en titel.
        // Flere sumlinjer i træk ("I alt" over "Antal elever") tæller sammen.
        const skipTopSummaries = () => {
            let count = 0;
            while (count < rows.length && summaryRowLabel(rows[count]) !== null) count++;
            if (count === 0 || rows.length - count < 2 || !hasKnownHeader(rows[count], rows.slice(count + 1))) return;
            for (let i = 0; i < count; i++) topSummaryLabels.push(summaryRowLabel(rows[i]));
            rows = rows.slice(count);
        };
        skipTopSummaries();
        const extra = extraTitleLines(rows);
        if (extra > 0) {
            extraTitles = rows.slice(0, extra).map(r => r.map(c => String(c ?? '').trim()).find(Boolean));
            rows = rows.slice(extra);
        }
        // En titel kan også stå over sumlinjerne ("2x Samfundsfag" over
        // "Gennemsnit  8,25" over kolonnenavnene). Så ses titlen med
        // kolonnenavnene lige under, som isTitleLine kræver. Før blev både
        // titlen, sumlinjen og "Navn" elever uden et ord (569. gennemsyn).
        let belowTitle = 1;
        while (belowTitle < rows.length && summaryRowLabel(rows[belowTitle]) !== null) belowTitle++;
        if (isTitleLine([rows[0], ...rows.slice(belowTitle)])) {
            titleLine = String(rows[0].find(c => String(c ?? '').trim() !== '') ?? '').trim();
            rows = rows.slice(1);
            skipTopSummaries();
        }
        const introCount = introLineCount(rows) || (titleLine === null && isTitleOverNames(rows) ? 1 : 0);
        const intro = rows.slice(0, introCount);
        const lineText = (r) => r.map(c => String(c ?? '').trim()).filter(Boolean).join(' ');
        rows = rows.slice(introCount);
        const joined = joinTwoHeaderRows(rows);
        if (joined) {
            rows = [joined, ...rows.slice(2)];
            joinedHeaders = true;
        }
        const above = studentsAboveHeader(intro, rows[0]);
        studentsAbove = above.map(lineText);
        introLines = intro.filter(r => !above.includes(r)).map(lineText);
        if (above.length > 0) rows = [rows[0], ...above, ...rows.slice(1)];
        const reason = headerRowReason(rows);
        guessedHeaders = reason === 'guessed';
        hasHeaders = reason !== null;
    }
    // parsed følger rows (tomme kolonner fjernet, ikke rækker). De målinger,
    // der bruger parsed nedenfor, skal starte samme sted.
    const skip = topSummaryLabels.length + extraTitles.length + (titleLine === null ? 0 : 1)
        + introLines.length + studentsAbove.length + (joinedHeaders ? 1 : 0);

    // Find den bredeste række, så kolonner ikke tabes tavst, når en
    // senere række har flere celler end den første.
    let maxCols = 0;
    for (const r of rows) if (r.length > maxCols) maxCols = r.length;

    let headers;
    let dataRows;
    // Er navnene ikke i første kolonne: kolonnenavnene, som de var før 601.
    // (første kolonne Navn). Kun til Erstat elevlisten (bestReplacePlan).
    let firstColumnHeaders = null;
    // Kopier af kolonnenavnene (og af titlen) længere nede, der er sprunget
    // over. Se repeatedHeaderRow.
    let repeatedRows = 0;
    // Tomme pladser i skemaet: et nummer uden navn (withoutEmptyPlaces).
    let emptyPlaces = 0;
    if (hasHeaders) {
        headers = rows[0].slice();
        dataRows = rows.slice(1);
        const before = dataRows.length;
        const titles = titleLine === null ? [] : [...extraTitles, titleLine];
        dataRows = dataRows.filter((r, i, all) => !repeatedHeaderRow(rows[0], titles, all, i));
        repeatedRows = before - dataRows.length;
    } else {
        // En nummereret liste ("1", "Asta Prøve", "Pige"): numrene hedder Nr,
        // og navnene hedder Navn. Før fik numrene navnet "Navn", og
        // gruppekortene viste 1, 2, 3 (gennemgang 22/12 2026).
        // Står navnene længere henne ("2a", "Asta Prøve"), hedder den kolonne
        // Navn, og resten Info 1, Info 2 … (nameColumnIndex).
        // Tomme pladser nederst ("25" til "35" uden navn) tages ud først, ellers
        // ligner kolonne to ikke navne, og alle hedder 1, 2, 3 på gruppekortene.
        const people = hasRowNumbers(rows) ? rows.filter(r => r.slice(1).some(c => String(c ?? '').trim() !== '')) : rows;
        if (people.length < rows.length && (numberedNames(people) || nameColumnIndex(people, maxCols) > 0)) {
            emptyPlaces = rows.length - people.length;
            rows = people;
        }
        const nameCol = numberedNames(rows) ? 1 : nameColumnIndex(rows, maxCols);
        const numbered = nameCol > 0 && hasRowNumbers(rows);
        headers = [];
        for (let i = 0, info = 1; i < maxCols; i++) {
            headers.push(i === nameCol ? 'Navn' : numbered && i === 0 ? 'Nr' : `Info ${info++}`);
        }
        if (nameCol > 0) firstColumnHeaders = headers.map((_, i) => (i === 0 ? 'Navn' : `Info ${i}`));
        dataRows = rows;
    }

    // En sumlinje nederst ("Gennemsnit" eller "I alt" med kun tal ved siden
    // af), som et Excel-ark tit har under listen. Før blev den en elev, og
    // udsnittet viste den ikke ("… og 1 elev mere"). Se summaryRowLabel.
    // Lige under kolonnenavnene (eller øverst i en liste uden) gælder det
    // samme som nederst (568. gennemsyn).
    while (dataRows.length > 1) {
        const label = summaryRowLabel(dataRows[0]);
        if (label === null) break;
        topSummaryLabels.push(label);
        dataRows = dataRows.slice(1);
    }
    const summaryLabels = [];
    while (dataRows.length > 1) {
        const label = summaryRowLabel(dataRows[dataRows.length - 1]);
        if (label === null) break;
        summaryLabels.unshift(label);
        dataRows = dataRows.slice(0, -1);
    }
    if (usesAuto && hasHeaders) {
        const people = withoutEmptyPlaces(dataRows, nameColumnsOf(headers), cells => isNumberColumn(cells) || numbersPerClass(cells));
        if (people.length === 0) return { error: 'Listen har ingen navne. Skriv elevernes navne ind, og prøv igen.' };
        emptyPlaces = dataRows.length - people.length;
        dataRows = people;
    }

    // Fyld overskrifterne op til den bredeste række, så ekstra celler overlever.
    while (headers.length < maxCols) headers.push(`Info ${headers.length}`);

    // Excel/CSV-overskrifter er brugerdata, aldrig interne programfelter.
    const originalHeaders = headers;
    headers = normalizeImportHeaders(headers);
    const renamedHeaders = headers.filter((header, index) => header !== String(originalHeaders[index] ?? '').trim());

    // Klassenavnene over eleverne bliver til en kolonne (601.). Har listen
    // allerede en Klasse-kolonne, er den lærerens egen, og så laves ingen.
    const classColumn = classOf.size > 0 && !headers.some(h => headerKey(h) === headerKey(CLASS_COLUMN));
    if (classColumn) {
        headers = [...headers, CLASS_COLUMN];
        if (firstColumnHeaders) firstColumnHeaders = [...firstColumnHeaders, CLASS_COLUMN];
    }

    if (dataRows.length > maxRows) {
        return { error: `For mange rækker (${dataRows.length}). Maks ${maxRows} elever pr. klasse.` };
    }

    const data = dataRows.map(cols => {
        const row = {};
        headers.forEach((h, idx) => {
            row[h] = cols[idx] !== undefined ? cols[idx] : '';
        });
        if (classColumn) row[CLASS_COLUMN] = classOf.get(cols) ?? '';
        return row;
    });

    // Advarsler der ikke stopper importen, men vises, så læreren kan
    // rette data lige efter.
    const warnings = [];
    // De advarsler, der kun fortæller, hvad importen selv har ordnet, og som
    // læreren ikke skal gøre noget ved. De står OGSÅ i `warnings`. Beskeden
    // efter en fil-import sætter dem sidst (importReceipt.js).
    const infoWarnings = [];
    const inform = (text) => { warnings.push(text); infoWarnings.push(text); };
    if (parsed.unclosedQuote) {
        warnings.push('Filen har et anførselstegn (") i starten af en celle, der aldrig bliver lukket. ' +
            'Alt efter det blev læst som én lang celle, så der mangler sandsynligvis elever. Ret tegnet i filen og importér igen.');
    }
    if (listMarks.numbered) {
        inform(`Tallet foran ${listMarks.stripped} navne er fjernet ("${listMarks.mark}" og så videre). Det er listens nummer, ikke en del af navnet.`);
    } else if (listMarks.stripped > 0) {
        inform(`Listetegnet ("${listMarks.mark}") foran ${listMarks.stripped} linjer er fjernet. ` +
            'Listen ligner en punktliste eller en nummereret liste fra Word, og tegnet er ikke en del af navnet. ' +
            'Er det en rigtig kolonne, så skriv "Nr" øverst i den.');
    }
    // "Mvh Hanne" under en liste fra en mail bliver en elev, for det kan være en.
    // Læreren skal selv se efter, så det er en rigtig advarsel (647. gennemsyn).
    // Kun de linjer, der stadig er elever: en sumlinje er allerede taget ud.
    const lastNames = dataRows.slice(-listMarks.below.length).map(r => String(r[0] ?? '').trim());
    const below = listMarks.below.filter(name => name && lastNames.includes(name));
    if (below.length > 0) {
        const shown = below.map(name => `"${name}"`).join(' og ');
        warnings.push(below.length === 1
            ? `Linjen ${shown} nederst har ikke samme tegn foran som resten af listen, men er taget med som elev. Er det ikke en elev, så slet linjen.`
            : `Linjerne ${shown} nederst har ikke samme tegn foran som resten af listen, men er taget med som elever. Er de ikke elever, så slet linjerne.`);
    }
    if (renamedHeaders.length) {
        inform(`Kolonnenavne blev omdøbt for at bevare alle data og undgå interne feltnavne: ${renamedHeaders.join(', ')}.`);
    }

    // Titlen, gættede kolonnenavne, gentagne kolonnenavne og fjernede tomme
    // kolonner siges højt, ellers tror læreren, at der mangler noget.
    if (classColumn) {
        const names = [...new Set(data.map(r => r[CLASS_COLUMN]).filter(Boolean))];
        inform(`Klassenavnene over eleverne (${names.slice(0, 5).map(n => `"${n}"`).join(', ')}${names.length > 5 ? ' …' : ''}) ` +
            `er sat ind i kolonnen "${CLASS_COLUMN}" ud for hver elev. Du kan bruge den i en regel.`);
        // En titel over det hele ("Årgang 2026" over "2a") er også med her, når
        // listen ingen kolonnenavne har. Derfor nævnes linjerne, og begge udveje
        // står der (654. gennemsyn).
        const above = dataRows.filter(r => !classOf.get(r))
            .map(r => r.map(c => String(c ?? '').trim()).filter(Boolean).join(' '));
        if (above.length > 0) {
            const shown = above.slice(0, 3).map(l => `"${l}"`).join(', ') + (above.length > 3 ? ' …' : '');
            warnings.push(above.length === 1
                ? `Linjen ${shown} står over det første klassenavn og er taget med som elev uden klasse. ` +
                    'Er det en titel, så slet linjen. Er det en elev, så skriv en linje med klassen over.'
                : `${above.length} linjer (${shown}) står over det første klassenavn og er taget med som elever uden klasse. ` +
                    'Er de titler, så slet linjerne. Er de elever, så skriv en linje med klassen over dem.');
        }
    } else if (classHeadings.length > 0) {
        const shown = classHeadings.slice(0, 5).map(l => `"${l}"`).join(', ') + (classHeadings.length > 5 ? ' …' : '');
        inform((classHeadings.length === 1
            ? `Linjen ${shown} er sprunget over: den ligner et klassenavn over eleverne, ikke en elev. `
            : `${classHeadings.length} linjer (${shown}) er sprunget over: de ligner klassenavne over eleverne, ikke elever. `)
            + 'Vil du bruge klassen i en regel, så skriv den i en kolonne ud for hver elev.');
    }
    // "Kim Dahl" alene over "Navn  Køn" er enten en titel (lærerens navn) eller en
    // ny elev, skrevet øverst i feltet. Den springes over, men læreren skal selv
    // se efter, så det er en rigtig advarsel (651. gennemsyn).
    const nameTitles = titleLine === null ? [] : [...extraTitles, titleLine].filter(looksLikeWholeName);
    if (nameTitles.length > 0) {
        const shown = nameTitles.map(t => `"${t}"`).join(' og ');
        warnings.push(nameTitles.length === 1
            ? `Linjen ${shown} over kolonnenavnene er sprunget over. Er det en elev, så flyt navnet ned under kolonnenavnene.`
            : `Linjerne ${shown} over kolonnenavnene er sprunget over. Er det elever, så flyt navnene ned under kolonnenavnene.`);
        const others = [...extraTitles, titleLine].filter(t => !nameTitles.includes(t)).map(t => `"${t}"`).join(' og ');
        if (others) inform(`Også ${others} er sprunget over: det ligner en titel over listen.`);
    } else if (extraTitles.length > 0) {
        const shown = [...extraTitles, titleLine].map(t => `"${t}"`).join(', ');
        inform(`De første ${extraTitles.length + 1} linjer (${shown}) er sprunget over: de ligner titler over ` +
            `listen, og kolonnenavnene står under dem.`);
    } else if (titleLine !== null && !(classColumn && headingNames.includes(titleLine))) {
        inform(`Første linje ("${titleLine}") er sprunget over: den ligner en titel over ` +
            `listen, og kolonnenavnene står under den.`);
    }
    if (studentsAbove.length > 0) {
        const shown = studentsAbove.map(l => `"${l}"`).join(', ');
        warnings.push(studentsAbove.length === 1
            ? `Linjen ${shown} står over kolonnenavnene, men er taget med som elev. Er det ikke en elev, så slet linjen.`
            : `Linjerne ${shown} står over kolonnenavnene, men er taget med som elever. Er de ikke elever, så slet linjerne.`);
    }
    if (introLines.length > 0) {
        const shown = introLines.map(l => `"${l}"`).join(', ');
        inform(introLines.length === 1
            ? `Linjen ${shown} øverst er sprunget over: den ligner en titel over listen, ikke en elev.`
            : `Linjerne ${shown} øverst er sprunget over: de ligner titler over listen, ikke elever.`);
    }
    if (joinedHeaders) {
        inform(`Kolonnenavnene står på to linjer og er sat sammen til: ${headers.filter(Boolean).join(', ')}.`);
    }
    if (emptyPlaces > 0) {
        inform(emptyPlaces === 1
            ? '1 linje uden navn er sprunget over: den ligner en tom plads i skemaet, ikke en elev.'
            : `${emptyPlaces} linjer uden navn er sprunget over: de ligner tomme pladser i skemaet, ikke elever.`);
    }
    const noteLines = usesAuto ? noteLinesBelow(dataRows).filter(l => !below.includes(l)) : [];
    if (noteLines.length > 0) {
        const shown = noteLines.map(l => `"${l}"`).join(' og ');
        warnings.push(noteLines.length === 1
            ? `Linjen ${shown} nederst ligner en note, men er taget med som elev. Er det ikke en elev, så slet linjen.`
            : `Linjerne ${shown} nederst ligner noter, men er taget med som elever. Er de ikke elever, så slet linjerne.`);
    }
    if (topSummaryLabels.length > 0) {
        const shown = topSummaryLabels.map(l => `"${l}"`).join(' og ');
        inform(topSummaryLabels.length === 1
            ? `Linjen ${shown} øverst er sprunget over: den ligner en sumlinje over listen, ikke en elev.`
            : `Linjerne ${shown} øverst er sprunget over: de ligner sumlinjer over listen, ikke elever.`);
    }
    if (summaryLabels.length > 0) {
        const shown = summaryLabels.map(l => `"${l}"`).join(' og ');
        inform(summaryLabels.length === 1
            ? `Sidste linje (${shown}) er sprunget over: den ligner en sumlinje under listen, ikke en elev.`
            : `De sidste ${summaryLabels.length} linjer (${shown}) er sprunget over: de ligner sumlinjer under listen, ikke elever.`);
    }
    if (guessedHeaders) {
        // Især for en fil, som intet udsnit har: ellers forsvinder eleven i
        // stilhed, og elevens værdier står som kolonnenavne. Udvejen er den
        // samme som i udsnittet: "Navn" øverst gør første linje til
        // kolonnenavne, så linjen under er en elev.
        const cells = rows[0].map(c => String(c ?? '').trim()).filter(Boolean);
        const shown = cells.slice(0, 3).map(c => `"${c}"`).join(', ') + (cells.length > 3 ? ' …' : '');
        warnings.push(`Første linje (${shown}) er læst som kolonnenavne, ikke som en elev. ` +
            `Er den en elev, så skriv en ny første linje med "Navn" i første kolonne.`);
    }
    if (repeatedRows > 0) {
        inform(`${repeatedRows === 1 ? '1 linje' : `${repeatedRows} linjer`} længere nede ` +
            `${repeatedRows === 1 ? 'var en kopi' : 'var kopier'} af kolonnenavnene${titleLine !== null ? ' eller titlen' : ''} ` +
            `(fx fordi listen er sat sammen af flere sider) og er sprunget over. De er ikke elever.`);
    }
    if (emptyColumnsRemoved > 0) {
        inform(`${emptyColumnsRemoved} helt ${emptyColumnsRemoved === 1 ? 'tom kolonne' : 'tomme kolonner'} blev sprunget over ved importen. ` +
            `Det er normalt for Excel-filer og betyder ikke at der mangler data.`);
    }

    // Overskriftsrækken har ÉN udfyldt celle, mens resten af arket har
    // flere. Det er mønstret for en titel-linje ("Klasse 1a elevliste")
    // øverst i et Excel-ark: så bliver titlen læst som
    // kolonnenavne, den rigtige overskriftsrække bliver til en "elev",
    // og alle kolonner hedder "Info 1", "Info 2" …
    //
    // Der advares kun, der rettes ikke automatisk. En fil, hvor kun
    // første kolonne HAR en overskrift ser strukturelt fuldstændig
    // ens ud, og at springe linjen over dér ville æde en rigtig elev.
    if (hasHeaders && maxCols >= 2 && rows.length > 2) {
        const filled = (r) => r.filter(c => String(c ?? '').trim() !== '').length;
        const bodyWithSeveral = rows.slice(1).filter(r => filled(r) >= 2).length;
        const title = String(rows[0].find(c => String(c ?? '').trim() !== '') ?? '').trim();
        // "Navn" alene øverst er udvejen, udsnittet og advarslen ovenfor
        // anbefaler, ikke en titel. Ellers ville advarslen bede læreren slette
        // den linje, hun lige er blevet bedt om at skrive.
        if (filled(rows[0]) === 1 && bodyWithSeveral >= 2 && !isHeaderWord(title) && !isNameHeaderWithNote(title)) {
            warnings.push(`Bemærk: første linje ("${title}") har kun én udfyldt celle, mens ` +
                `resten af arket har flere kolonner. Er det en overskrift over regnearket ` +
                `og ikke kolonnenavne, så er kolonnerne læst forkert. Slet linjen i filen ` +
                `og importér igen.`);
        }
    }

    // Tomme celler i visningskolonnen. Ingen fejl: hver elev har sit eget
    // _rowId, så gruppedannelsen kører uanset. Men
    // eleven ville stå uden navn på gruppekortet, så det er værd at
    // nævne. Dubletter nævnes IKKE: to elever må gerne hedde det samme.
    // Kolonnen er den, gruppekortene viser (Navn), ikke altid den første: med
    // "Nr. | Navn" var de tomme navne ellers uden advarsel.
    const displayCol = pickDisplayColumn(headers, data) ?? headers[0];
    let blankNames = 0;
    for (const row of data) {
        if (String(row[displayCol] ?? '').trim() === '') blankNames++;
    }
    if (blankNames > 0) {
        warnings.push(blankNames === 1
            ? `Bemærk: 1 række har ingen værdi i "${displayCol}" og vil stå uden navn i grupperne.`
            : `Bemærk: ${blankNames} rækker har ingen værdi i "${displayCol}" og vil stå uden navn i grupperne.`);
    }

    // Hele listen står på én linje: "Anna Holm, Bo Jensen, Carl Berg" fra en
    // mail, eller en række kopieret vandret i Excel. Hver linje er en elev,
    // så det blev ÉN elev med en kolonne pr. navn, og udsnittet viste kun
    // "1 elev" uden at sige hvorfor (544. gennemsyn). Kun en advarsel: en
    // klasse med én elev kan ikke deles i grupper, så den skader aldrig.
    // Mindst tre udfyldte celler, så "Hansen, Anne" alene ikke rammes, og
    // kun uden kolonnenavne (med "Navn, Køn" øverst er det en rigtig elev).
    if (!hasHeaders && data.length === 1) {
        const filledCells = dataRows[0].filter(c => String(c ?? '').trim() !== '').length;
        if (filledCells >= 3) {
            warnings.push(`Listen er læst som 1 elev med ${filledCells} kolonner, for hver linje er en elev. ` +
                'Står eleverne på én linje med komma imellem, så sæt hver elev på sin egen linje.');
        }
    }

    // Flere klasser ved siden af hinanden i arket (onlyFullNameColumns).
    if (!hasHeaders && onlyFullNameColumns(dataRows, maxCols)) {
        warnings.push(`Alle ${maxCols} kolonner ligner navne, men hver linje er læst som 1 elev. ` +
            'Står klasserne ved siden af hinanden, så sæt dem under hinanden i én kolonne.');
    }

    const twice = hasHeaders ? repeatedNameHeader(originalHeaders) : null;
    if (twice) {
        warnings.push(`Kolonnen "${twice}" står der to gange, og hver linje er læst som 1 elev. ` +
            'Står klasserne ved siden af hinanden, så sæt dem under hinanden.');
    }

    // Uens rækker: nogle rækker har FLERE celler end overskriften.
    // Næsten altid et komma brugt både som skilletegn OG som decimal
    // (fx "7,5"), som tavst deler karakterer ud i ekstra kolonner.
    // Måles på `parsed` (FØR tomme kolonner blev fjernet): stripEmptyColumns
    // gør alle rækker lige lange, så en måling på `rows` ville aldrig give udslag.
    // Undtagelse: "Navn" alene øverst er udvejen (se ovenfor) over en liste
    // med flere kolonner. Så er de ekstra celler netop "Info 1", "Info 2" …
    // og ikke et komma i et decimaltal.
    const loneHeaderWord = (r) => {
        const cells = (r || []).map(c => String(c ?? '').trim()).filter(Boolean);
        return cells.length === 1 && (isHeaderWord(cells[0]) || isNameHeaderWithNote(cells[0]));
    };
    if (hasHeaders && !loneHeaderWord(parsed[skip])) {
        const headerCount = parsed[skip].length;
        // Kun celler med indhold: et skilletegn til sidst på hver linje
        // ("Anna;Pige;") er ingen ekstra kolonne (629. gennemsyn).
        const ragged = parsed.slice(skip + 1)
            .filter(r => r.slice(headerCount).some(c => String(c ?? '').trim() !== '')).length;
        if (ragged > 0) {
            warnings.push(`Bemærk: ${ragged} ${ragged === 1 ? 'række har' : 'rækker har'} flere ` +
                `kolonner end overskrifterne. Det sker ofte når komma bruges både som ` +
                `skilletegn OG i decimaltal (fx "7,5"). Prøv at gemme filen med semikolon (;) ` +
                `som skilletegn. Så bevares decimaltallene.`);
        }
    }

    return { headers, data, warnings, infoWarnings, usedHeaders: !!hasHeaders, firstColumnHeaders };
}

// HEADER_WORDS (ord, der kun står øverst i en kolonne) bor i headerWords.js,
// så lectio.js også kan bruge dem uden at importere denne fil.


/**
 * Er rækken en kopi af kolonnenavnene (eller af titlen) midt i listen?
 *
 * En liste kopieret fra flere sider, eller to lister sat efter hinanden, har
 * kolonnenavnene igen midt i ("Navn  Køn" efter Ce). Den linje er ingen elev,
 * og som elev ville den give en regel på Køn en tredje værdi.
 *
 * Kun en NØJAGTIG kopi (alle celler ens, store/små bogstaver og mellemrum
 * ligegyldige), og kun når kolonnenavnene har et kendt kolonnenavn
 * (HEADER_WORDS). Så er de ikke gættet, og ingen elev hedder "Navn" med
 * køn "Køn". En titel springes kun over, når den står lige over en kopi af
 * kolonnenavnene, ligesom øverst, og er den samme som titlen øverst bortset
 * fra tallene (sidetal, dato).
 *
 * Stod der flere titler øverst, springes de også over her, men kun når de
 * står i samme rækkefølge lige over kopien af kolonnenavnene (601. gennemsyn).
 *
 * @param {string[]} header     kolonnenavnene (første række)
 * @param {string[]} titles     titlerne, der blev sprunget over øverst
 * @param {string[][]} rows     rækkerne under kolonnenavnene
 * @param {number} index        rækken, der måske er en kopi
 */
function repeatedHeaderRow(header, titles, rows, index) {
    const norm = c => String(c ?? '').trim().toLowerCase();
    const key = r => {
        const cells = (r || []).map(norm);
        while (cells.length && cells[cells.length - 1] === '') cells.pop();
        return cells.join('\u0000');
    };
    if (!header.some(isHeaderWord)) return false;
    const topKey = key(header);
    if (key(rows[index]) === topKey) return true;
    // Titlen på næste side må have et andet sidetal eller en anden dato
    // ("2bx side 1" øverst, "2bx side 2" længere nede). Derfor sammenlignes
    // uden cifre, men stadig med HELE titlen, så en elev, der står alene med
    // sit navn lige over kolonnenavnene, aldrig forsvinder.
    const withoutDigits = t => t.replace(/\d+/g, '#');
    const isTitle = (row, title) => {
        const filled = (row || []).map(norm).filter(Boolean);
        return filled.length === 1 && withoutDigits(filled[0]) === withoutDigits(norm(title));
    };
    // Er rækken titel nr. t, skal resten af titlerne og kolonnenavnene følge.
    return titles.some((_, t) => {
        const rest = titles.slice(t);
        const below = rows[index + rest.length];
        return below !== undefined && key(below) === topKey
            && rest.every((title, j) => isTitle(rows[index + j], title));
    });
}

// En fejl i en celle, på dansk eller engelsk: "#DIVISION/0!", "#I/T", "#NAME?".
const EXCEL_ERROR = /^#[A-ZÆØÅ/0]+[!?]?$/;

// Ord, der står forrest i en sumlinje under en liste. Små bogstaver.
const SUMMARY_WORDS = new Set([
    'gennemsnit', 'gns', 'gns.', 'snit', 'i alt', 'ialt', 'total', 'totalt', 'sum',
    'antal', 'middel', 'middelværdi', 'median', 'average', 'mean',
]);

// Ord efter sum-ordet, som aldrig er et navn, heller ikke med stort bogstav:
// "Antal Elever", "Gennemsnit Klassen", "Total Point". Små bogstaver.
const SUMMARY_FOLLOW_WORDS = new Set([
    'elever', 'elev', 'klassen', 'klasse', 'karakter', 'karakterer', 'point', 'fravær', 'students',
]);

/**
 * Starter teksten med et sum-ord? Enten er HELE cellen ordet ("I alt:"), eller
 * ordet står forrest og efterfølges af et ord med lille begyndelsesbogstav,
 * et tal eller en parentes: "Antal elever", "Gennemsnit for klassen",
 * "I alt (28)". Et stort bogstav efter ordet er et navn ("Sum Jensen"), og
 * så er det en elev. Før talte kun det hele ord, så "Antal elever" nederst
 * blev en elev, og løkken i readClassText stoppede dér, så "Gennemsnit"
 * lige over også blev en elev (564. gennemsyn).
 *
 * Alle slags mellemrum tæller som ét almindeligt mellemrum: en celle kopieret
 * fra en webside har tit et hårdt mellemrum ("Antal\u00a0elever"). Et kolon
 * lige efter ordet tæller også ("Gennemsnit: 2.x") (565. gennemsyn).
 * Et kendt ord med stort bogstav tæller også ("Antal Elever", se
 * SUMMARY_FOLLOW_WORDS); før blev det en elev uden et ord (567. gennemsyn).
 */
function startsWithSummaryWord(text) {
    const cell = text.replace(/\s+/g, ' ').trim().replace(/:$/, '').trim();
    const lower = cell.toLowerCase();
    if (SUMMARY_WORDS.has(lower)) return true;
    for (const word of SUMMARY_WORDS) {
        const prefix = [word + ' ', word + ': '].find(p => lower.startsWith(p));
        if (!prefix) continue;
        const rest = cell.slice(prefix.length).trim();
        // Første tegn efter ordet: et stort bogstav betyder et navn.
        if (rest && rest[0] === rest[0].toLowerCase()) return true;
        // Undtagen et kendt ord, som intet navn er ("Antal Elever"): Excel
        // giver tit hvert ord stort bogstav (567. gennemsyn).
        const next = rest.toLowerCase().split(/[\s:(]/)[0].replace(/[.:]$/, '');
        if (SUMMARY_FOLLOW_WORDS.has(next)) return true;
    }
    return false;
}

/**
 * Er rækken en sumlinje under listen? Svaret er ordet forrest ("Gennemsnit"),
 * eller null. Alle tre krav skal holde, så en elev aldrig forsvinder:
 *
 *   1. den første udfyldte celle er et sum-ord (SUMMARY_WORDS), evt.
 *      med kolon efter ("I alt:") eller med små ord efter ("Antal elever",
 *      se startsWithSummaryWord);
 *   2. mindst én anden celle er udfyldt (eller tallet står i samme celle, se nedenfor);
 *   3. alle de andre udfyldte celler er tal (cellNumber, så "6,5" er et tal),
 *      evt. med %-tegn: "Gennemsnit  5,0%" under en fraværskolonne blev før
 *      en elev (627. gennemsyn). Kun her; reglerne læser stadig "5,0%" som tekst.
 *
 * En fejl tæller også som et tal: "Gennemsnit  #DIVISION/0!" står under en
 * karakterkolonne, der ikke er udfyldt endnu (629. gennemsyn).
 *
 * Står det hele i én celle ("I alt: 28", "Antal elever: 28" under en liste med
 * bare navne), skal cellen have et ciffer i sig. Før blev den en elev, der hed
 * "I alt: 28" (602. gennemsyn).
 *
 * "Total  M  7" har et køn og er en elev. Et navn alene er altid en elev.
 * readClassText kalder den på de nederste og de øverste rækker (over og
 * lige under kolonnenavnene, 568. gennemsyn) og lader altid mindst én elev
 * blive.
 *
 * @param {string[]} row
 * @returns {string|null}
 */
function summaryRowLabel(row) {
    const filled = (row || []).map(c => String(c ?? '').trim()).filter(Boolean);
    if (filled.length === 0 || !startsWithSummaryWord(filled[0])) return null;
    if (filled.length === 1 && !/\d/.test(filled[0])) return null;
    if (!filled.slice(1).every(c => cellNumber(c.replace(/\s*%$/, '')) !== null || EXCEL_ERROR.test(c))) return null;
    return filled[0];
}

/**
 * Er listen KUN kolonnenavne, evt. med en titel over? Så er der ingen elever.
 * Kolonnenavnene er den sidste linje, og dens første udfyldte celle skal være
 * et kendt kolonnenavn (HEADER_WORDS: "Navn", "Elev", "Nr" …). Navnekolonnen
 * står først, og en elev hedder aldrig "Navn", så en klasse med én elev
 * ("Anna Holm  Student") rammes ikke. En titel er én udfyldt celle, der ikke
 * selv er et kolonnenavn.
 *
 * @param {string[][]} rows rækkerne (tomme kolonner fjernet)
 * @returns {string|null} kolonnenavnene til beskeden, eller null
 */
function headerRowsOnly(rows) {
    const filled = (r) => (r || []).map(c => String(c ?? '').trim()).filter(Boolean);
    if (rows.length === 0 || rows.length > 2) return null;
    if (rows.length === 2) {
        const top = filled(rows[0]);
        if (top.length !== 1 || HEADER_WORDS.has(top[0].toLowerCase())) return null;
    }
    const header = filled(rows[rows.length - 1]);
    if (!header.length || !isHeaderWord(header[0])) return null;
    return header.slice(0, 3).join(', ') + (header.length > 3 ? ' …' : '');
}

/**
 * Er første række en titel over listen? Én udfyldt celle, og rækken under
 * har mindst to udfyldte celler, hvoraf én er et kolonnenavn (hasKnownHeader).
 * Kun da springes den over. En fil, hvor kun første kolonne har et
 * kolonnenavn ("Navn" alene øverst), har "Navn" i FØRSTE række og rammes ikke.
 */
function isTitleLine(rows) {
    if (rows.length < 3) return false;
    const filled = (r) => r.map(c => String(c ?? '').trim()).filter(Boolean);
    const top = filled(rows[0]);
    const next = filled(rows[1]);
    // Linjen under skal have et RIGTIGT kolonnenavn (hasKnownHeader): er
    // "Student" en værdi, der går igen i kolonnen, er linjen under en elev,
    // og så er den øverste ikke en titel, men også en elev.
    return top.length === 1 && !HEADER_WORDS.has(top[0].toLowerCase())
        && next.length >= 2 && hasKnownHeader(rows[1], rows.slice(2));
}

/**
 * Er første række kolonnenavne? Importen spørger ikke læreren. Udsnittet "Sådan bliver klassen" viser, hvad der er
 * valgt, og hvordan det rettes. Første række er kolonnenavne, når:
 *
 *   1. en celle er et ord, der kun står øverst i en kolonne ("Navn", "Køn",
 *      "Klasse" …) og ikke går igen i kolonnen nedenunder. Det er også
 *      udvejen, når reglen tager fejl: skriv "Navn" øverst, så er linjen
 *      kolonnenavne;
 *   2. en kolonne har tal i resten, men ikke øverst ("Karakter" over 7, 10, 4);
 *   3. en kolonne har få værdier, der går igen, og den øverste er ikke én af
 *      dem ("Køn" over Pige, Dreng, Pige …).
 *
 * 2 og 3 gælder kun, når ingen anden kolonne viser, at første linje er en
 * elev (modbeviset i headerRowReason nedenfor).
 *
 * En liste med bare navne har ingen af delene: navnene går ikke igen og er
 * ikke tal, så første linje er en elev. Én linje alene er altid en elev.
 *
 * @param {string[][]} rows rækkerne, som parseCSV giver dem (tomme kolonner fjernet)
 * @returns {boolean}
 */
export function looksLikeHeaderRow(rows) {
    return headerRowReason(rows) !== null;
}

/**
 * Hvorfor er første række kolonnenavne? 'known' (et kendt kolonnenavn),
 * 'guessed' (regel 2 eller 3) eller null (første række er en elev).
 *
 * MODBEVISET VINDER OVER GÆTTET. En liste uden kolonnenavne, hvor første
 * elev har en værdi, ingen andre har ("Anna Holm  Pige  Spansk" over
 * Tysk/Fransk), ville ellers miste eleven til kolonnenavnene. Men "Pige" går
 * igen i Køn-kolonnen nedenunder, og et kolonnenavn er aldrig en af
 * kolonnens egne værdier. Derfor er en kolonne et modbevis, når der står:
 *   - øverst et tal i en kolonne, der ellers er tal, eller
 *   - øverst en af de værdier, der går igen i kolonnen.
 * Et kendt kolonnenavn (regel 1) vinder over alt, for det er udvejen, men kun når ordet ikke selv står i kolonnen nedenunder (hasKnownHeader).
 *
 * Et modbevis kan ikke findes, når første elev er den eneste med en
 * afvigende værdi, og ingen anden kolonne siger noget ("Anna  Fritaget" over
 * karakterer). Derfor 'guessed': readClassText advarer så og siger udvejen.
 */
function headerRowReason(rows) {
    if (!Array.isArray(rows) || rows.length < 2) return null;
    const first = rows[0].map(c => String(c ?? '').trim());
    const body = rows.slice(1);
    if (hasKnownHeader(rows[0], body)) return 'known';

    const columns = [];
    for (let col = 0; col < first.length; col++) {
        const head = first[col];
        if (!head) continue;
        const values = [];
        for (const r of body) {
            const v = String(r[col] ?? '').trim();
            if (v) values.push(v);
        }
        if (values.length < 3) continue;
        const mostlyNumbers = values.filter(v => cellNumber(v) !== null).length >= values.length * 0.8;
        const distinct = new Set(values.map(v => v.toLowerCase()));
        columns.push({
            headIsNumber: cellNumber(head) !== null,
            mostlyNumbers,
            repeating: distinct.size <= values.length / 2,
            headRepeats: distinct.has(head.toLowerCase()),
        });
    }
    // Modbeviset: første linje ligner resten af kolonnen.
    if (columns.some(c => (c.headIsNumber && c.mostlyNumbers) || (c.repeating && c.headRepeats))) return null;
    // 2. Tal under en tekst. 3. Få værdier, der går igen, og den øverste er ikke én af dem.
    if (columns.some(c => (!c.headIsNumber && c.mostlyNumbers) || (c.repeating && !c.headRepeats))) return 'guessed';
    return null;
}

/**
 * Hvad sker der med en indsat tekst? Er den fra Lectio, importeres kun
 * navnene (extractLectioNames) uden kolonnenavne, så kolonnen hedder "Navn".
 * Ellers bruges teksten, som den er, og om første linje er kolonnenavne,
 * afgøres af looksLikeHeaderRow ('auto').
 *
 * Både udsnittet i importen og "Opret klasse" (ImportSection.vue) spørger
 * her, så de ikke kan være uenige om, hvad der importeres.
 *
 * @param {string} rawText    det indsatte
 * @returns {{ lectio: { names: string[], skipped: number } | null, content: string, hasHeaders: false | 'auto' }}
 */
export function planPaste(rawText) {
    const lectio = readLectio(rawText);
    return lectio
        ? { lectio, content: extractLectioNames(rawText), hasHeaders: false }
        : { lectio: null, content: String(rawText ?? ''), hasHeaders: 'auto' };
}
