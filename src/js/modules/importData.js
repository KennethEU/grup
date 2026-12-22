import { parseCSV, stripListMarkers } from './csv.js';
import { stripEmptyColumns, pickDisplayColumn, isNumberColumn } from './students.js';
import { nfc, cellNumber, sameNameShown, sameNameKey } from './cells.js';
import { readLectio, extractLectioNames } from './lectio.js';
import { HEADER_WORDS, nameParts } from './headerWords.js';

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
        if (HEADER_WORDS.has(String(source.v ?? '').trim().toLowerCase())) continue;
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
 * @returns {{ csv: string, mergedFilled: number, errorCells: number }}
 */
export function sheetToImport(sheet, utils, maxStudents) {
    const merged = fillMergedCells(sheet, utils);
    const compact = compactImportSheet(merged.sheet, utils, maxStudents + SHEET_ROWS_ABOVE_STUDENTS);
    // Talcellerne skrives ud fra deres værdi, ikke deres format (cellText).
    // Kopier, så den oprindelige celle (og arket) er urørt.
    const cells = {};
    let errorCells = 0;
    for (const [key, cell] of Object.entries(compact)) {
        if (key.startsWith('!')) cells[key] = cell;
        else if (cell?.t === 'e') { cells[key] = { t: 's', v: '', w: '' }; errorCells++; }
        else cells[key] = cell?.t !== 'n' ? cell : { ...cell, w: cellText(cell) };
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

/** Beskeden til læreren om fejlceller, der er sat ind som tomme, eller null. */
export function errorCellsNote(count) {
    if (!(count > 0)) return null;
    return `${count} ${count === 1 ? 'celle' : 'celler'} viste en fejl i Excel (fx #I/T eller #DIVISION/0!, ` +
        `fra en formel, der ikke kunne regnes ud) og er sat ind som ${count === 1 ? 'tom' : 'tomme'}. ` +
        'Skal værdierne med, så ret formlerne i Excel og importér filen igen.';
}

/**
 * Er Excel-formatet et dato- eller tidsformat? Et format som "dd-mm-yyyy",
 * "d. mmm yyyy" eller "hh:mm". Tekst i anførselstegn, "\x" og [farve] eller
 * [$-406] tæller ikke med. "General", "#,##0" og "0%" har ingen af bogstaverne.
 */
export function isDateFormat(format) {
    const f = String(format ?? '')
        .replace(/"[^"]*"/g, '')
        .replace(/\\./g, '')
        .replace(/\[[^\]]*\]/g, '');
    if (/^general$/i.test(f.trim())) return false;
    return /[ymdhs]/i.test(f);
}

// To cifre: 5 → "05".
const two = (n) => String(n).padStart(2, '0');

/**
 * En dato eller et klokkeslæt fra Excels serienummer, som en dansk lærer
 * skriver det: "15-01-2008", "08:30" eller "15-01-2008 08:30". Excel tæller
 * dage fra 30-12-1899 (med 1900-fejlen, som kun rammer datoer før marts 1900).
 */
function serialDateText(serial, format) {
    const day = Math.floor(serial);
    const minutes = Math.round((serial - day) * 24 * 60);
    const parts = [];
    if (day >= 1) {
        const d = new Date(Date.UTC(1899, 11, 30) + day * 86400000);
        parts.push(`${two(d.getUTCDate())}-${two(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`);
    }
    // Klokkeslættet kun, når formatet viser timer.
    if (/h/i.test(format) && (minutes > 0 || day < 1)) {
        parts.push(`${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`);
    }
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
 *  - foranstillede nuller fra formatet ("00": 2 vises som "02") bliver
 *    stående, for det er samme tal, og læreren ser "02" i Excel.
 */
export function cellText(cell) {
    const v = cell?.v;
    const w = cell?.w;
    if (typeof v !== 'number' || !Number.isFinite(v)) return w ?? String(v ?? '');
    if (isDateFormat(cell.z)) return serialDateText(v, cell.z) || w || '';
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
    if (same.length === 1) return `${same[0].count} elever hedder ${same[0].shown}. ${advice}`;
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
 * @returns {{ error: string } | { headers: string[], data: object[], warnings: string[], usedHeaders: boolean }}
 */
export function readClassText(csvContent, hasHeaders, maxRows) {
    // RFC 4180-parser: klarer citerede felter over flere linjer,
    // skilletegn inde i felter og dobbelte anførselstegn.
    // NFC før alt andet: "å" skrevet som a + ring (typisk kopieret ud af
    // en PDF) gemmes som det ene tegn, et dansk tastatur skriver. Ellers
    // bliver "Århus" og "Århus" to værdier i hver regel og hver liste.
    // nfc() fjerner også usynlige tegn.
    const rawParsed = parseCSV(nfc(csvContent));
    if (rawParsed.length === 0) return { error: 'Tom fil' };

    // En liste kopieret fra Word: "1.\tAne Bo" eller "•\tAne Bo" på næsten
    // alle linjer. Listetegnet er ikke en kolonne og fjernes (stripListMarkers
    // i csv.js). Det siges i en advarsel nedenfor.
    const listMarks = stripListMarkers(rawParsed);
    const parsed = listMarks.rows;
    Object.defineProperty(parsed, 'unclosedQuote', { value: rawParsed.unclosedQuote, enumerable: false });

    // Excel-filer har næsten altid et "brugt område", der er bredere end
    // dataene, med en stribe navnløse tomme kolonner. De fjernes FØR
    // overskrifterne udledes, så en tom kolonne længst til venstre ikke
    // bliver navnekolonnen.
    const stripped = stripEmptyColumns(parsed);
    const emptyColumnsRemoved = stripped.removed;
    let rows = stripped.rows;
    if (rows.length === 0 || rows[0].length === 0) return { error: 'Tom fil' };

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

    let titleLine = null;
    // Sumlinjer ØVERST ("Gennemsnit  8,25" over eller lige under
    // kolonnenavnene). Før blev de elever uden et ord, og stod en over
    // kolonnenavnene, blev "Navn" også en elev (568. gennemsyn). Se
    // summaryRowLabel; samme krav som nederst.
    const topSummaryLabels = [];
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
        const reason = headerRowReason(rows);
        guessedHeaders = reason === 'guessed';
        hasHeaders = reason !== null;
    }
    // parsed følger rows (tomme kolonner fjernet, ikke rækker). De målinger,
    // der bruger parsed nedenfor, skal starte samme sted.
    const skip = topSummaryLabels.length + (titleLine === null ? 0 : 1);

    // Find den bredeste række, så kolonner ikke tabes tavst, når en
    // senere række har flere celler end den første.
    let maxCols = 0;
    for (const r of rows) if (r.length > maxCols) maxCols = r.length;

    let headers;
    let dataRows;
    // Kopier af kolonnenavnene (og af titlen) længere nede, der er sprunget
    // over. Se repeatedHeaderRow.
    let repeatedRows = 0;
    if (hasHeaders) {
        headers = rows[0].slice();
        dataRows = rows.slice(1);
        const before = dataRows.length;
        dataRows = dataRows.filter((r, i) => !repeatedHeaderRow(rows[0], titleLine, r, dataRows[i + 1]));
        repeatedRows = before - dataRows.length;
    } else {
        // En nummereret liste ("1", "Asta Prøve", "Pige"): numrene hedder Nr,
        // og navnene hedder Navn. Før fik numrene navnet "Navn", og
        // gruppekortene viste 1, 2, 3 (gennemgang 22/12 2026).
        headers = numberedNames(rows) ? ['Nr', 'Navn'] : ['Navn'];
        const named = headers.length;
        for (let i = named; i < maxCols; i++) headers.push(`Info ${i - named + 1}`);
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

    // Fyld overskrifterne op til den bredeste række, så ekstra celler overlever.
    while (headers.length < maxCols) headers.push(`Info ${headers.length}`);

    // Excel/CSV-overskrifter er brugerdata, aldrig interne programfelter.
    const originalHeaders = headers;
    headers = normalizeImportHeaders(headers);
    const renamedHeaders = headers.filter((header, index) => header !== String(originalHeaders[index] ?? '').trim());

    if (dataRows.length > maxRows) {
        return { error: `For mange rækker (${dataRows.length}). Maks ${maxRows} elever pr. klasse.` };
    }

    const data = dataRows.map(cols => {
        const row = {};
        headers.forEach((h, idx) => {
            row[h] = cols[idx] !== undefined ? cols[idx] : '';
        });
        return row;
    });

    // Advarsler der ikke stopper importen, men vises, så læreren kan
    // rette data lige efter.
    const warnings = [];
    if (parsed.unclosedQuote) {
        warnings.push('Filen har et anførselstegn (") i starten af en celle, der aldrig bliver lukket. ' +
            'Alt efter det blev læst som én lang celle, så der mangler sandsynligvis elever. Ret tegnet i filen og importér igen.');
    }
    if (listMarks.stripped > 0) {
        warnings.push(`Listetegnet ("${listMarks.mark}") foran ${listMarks.stripped} linjer er fjernet. ` +
            'Listen ligner en punktliste eller en nummereret liste fra Word, og tegnet er ikke en del af navnet. ' +
            'Er det en rigtig kolonne, så skriv "Nr" øverst i den.');
    }
    if (renamedHeaders.length) {
        warnings.push(`Kolonnenavne blev omdøbt for at bevare alle data og undgå interne feltnavne: ${renamedHeaders.join(', ')}.`);
    }

    // Titlen, gættede kolonnenavne, gentagne kolonnenavne og fjernede tomme
    // kolonner siges højt, ellers tror læreren, at der mangler noget.
    if (titleLine !== null) {
        warnings.push(`Første linje ("${titleLine}") er sprunget over: den ligner en titel over ` +
            `listen, og kolonnenavnene står under den.`);
    }
    if (topSummaryLabels.length > 0) {
        const shown = topSummaryLabels.map(l => `"${l}"`).join(' og ');
        warnings.push(topSummaryLabels.length === 1
            ? `Linjen ${shown} øverst er sprunget over: den ligner en sumlinje over listen, ikke en elev.`
            : `Linjerne ${shown} øverst er sprunget over: de ligner sumlinjer over listen, ikke elever.`);
    }
    if (summaryLabels.length > 0) {
        const shown = summaryLabels.map(l => `"${l}"`).join(' og ');
        warnings.push(summaryLabels.length === 1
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
        warnings.push(`${repeatedRows === 1 ? '1 linje' : `${repeatedRows} linjer`} længere nede ` +
            `${repeatedRows === 1 ? 'var en kopi' : 'var kopier'} af kolonnenavnene${titleLine !== null ? ' eller titlen' : ''} ` +
            `(fx fordi listen er sat sammen af flere sider) og er sprunget over. De er ikke elever.`);
    }
    if (emptyColumnsRemoved > 0) {
        warnings.push(`${emptyColumnsRemoved} helt ${emptyColumnsRemoved === 1 ? 'tom kolonne' : 'tomme kolonner'} blev sprunget over ved importen. ` +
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
        if (filled(rows[0]) === 1 && bodyWithSeveral >= 2 && !HEADER_WORDS.has(title.toLowerCase())) {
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
        return cells.length === 1 && HEADER_WORDS.has(cells[0].toLowerCase());
    };
    if (hasHeaders && !loneHeaderWord(parsed[skip])) {
        const headerCount = parsed[skip].length;
        const ragged = parsed.slice(skip + 1).filter(r => r.length > headerCount).length;
        if (ragged > 0) {
            warnings.push(`Bemærk: ${ragged} ${ragged === 1 ? 'række har' : 'rækker har'} flere ` +
                `kolonner end overskrifterne. Det sker ofte når komma bruges både som ` +
                `skilletegn OG i decimaltal (fx "7,5"). Prøv at gemme filen med semikolon (;) ` +
                `som skilletegn. Så bevares decimaltallene.`);
        }
    }

    return { headers, data, warnings, usedHeaders: !!hasHeaders };
}

// HEADER_WORDS (ord, der kun står øverst i en kolonne) bor i headerWords.js,
// så lectio.js også kan bruge dem uden at importere denne fil.


/**
 * Har rækken et kendt kolonnenavn (HEADER_WORDS), som ikke er en af
 * kolonnens egne værdier?
 *
 * "Anna Holm  Student" over Kursist/Student/Kursist … er en elev: "Student"
 * står igen i kolonnen nedenunder, så det er en værdi, ikke kolonnens navn.
 *
 * En nøjagtig kopi af rækken længere nede tæller IKKE som modbevis: to
 * lister sat efter hinanden, eller en liste kopieret fra flere sider, har
 * kolonnenavnene igen midt i, og den skal beholde sine kolonnenavne. Udvejen "Navn" øverst rammes ikke: "Navn" står ikke blandt
 * navnene.
 *
 * @param {string[]} row   rækken, der måske er kolonnenavne
 * @param {string[][]} below rækkerne under den
 */
function hasKnownHeader(row, below) {
    const norm = c => String(c ?? '').trim().toLowerCase();
    const key = r => {
        const cells = (r || []).map(norm);
        while (cells.length && cells[cells.length - 1] === '') cells.pop();
        return cells.join('\u0000');
    };
    const rowKey = key(row);
    const others = below.filter(r => key(r) !== rowKey);
    return row.some((cell, col) => {
        const word = norm(cell);
        return HEADER_WORDS.has(word) && !others.some(r => norm(r[col]) === word);
    });
}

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
 * @param {string[]} header     kolonnenavnene (første række)
 * @param {string|null} title   titlen, der blev sprunget over øverst, eller null
 * @param {string[]} row        rækken, der måske er en kopi
 * @param {string[]|undefined} next rækken under den
 */
function repeatedHeaderRow(header, title, row, next) {
    const norm = c => String(c ?? '').trim().toLowerCase();
    const key = r => {
        const cells = (r || []).map(norm);
        while (cells.length && cells[cells.length - 1] === '') cells.pop();
        return cells.join('\u0000');
    };
    if (!header.some(c => HEADER_WORDS.has(norm(c)))) return false;
    const headerKey = key(header);
    if (key(row) === headerKey) return true;
    if (title === null || next === undefined || key(next) !== headerKey) return false;
    // Titlen på næste side må have et andet sidetal eller en anden dato
    // ("2bx side 1" øverst, "2bx side 2" længere nede). Derfor sammenlignes
    // uden cifre, men stadig med HELE titlen, så en elev, der står alene med
    // sit navn lige over kolonnenavnene, aldrig forsvinder.
    const filled = (row || []).map(norm).filter(Boolean);
    const withoutDigits = t => t.replace(/\d+/g, '#');
    return filled.length === 1 && withoutDigits(filled[0]) === withoutDigits(norm(title));
}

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
 *   2. mindst én anden celle er udfyldt;
 *   3. alle de andre udfyldte celler er tal (cellNumber, så "6,5" er et tal).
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
    if (filled.length < 2) return null;
    if (!startsWithSummaryWord(filled[0])) return null;
    if (!filled.slice(1).every(c => cellNumber(c) !== null)) return null;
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
    if (!header.length || !HEADER_WORDS.has(header[0].toLowerCase())) return null;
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
