// replaceList.js: "Erstat elevlisten" (forslag 341, Kenneths valg 11/12 2026).
//
// Læreren får en ny klasseliste fra Lectio (nye elever, nogle udmeldt) og vil
// beholde klassen: opskriften, rangeringen, emnerne, aftalerne og Historik.
// Før kunne en ny liste kun blive en ny klasse, og alt det var væk.
//
// Kernen er `_rowId`. Grupper, aftaler, matrixgrupper og gemte sessioner
// peger alle på elevens `_rowId`. En elev, der bliver, skal derfor beholde
// SIN række (samme objekt, samme `_rowId`, samme celler og fravær). Ellers
// mister hun i stilhed sin gruppe og sine aftaler.
//
// Eleverne parres på navnet i klassens navnekolonne: Vis-kolonnen, som
// elevlisten viser forrest og gruppekortene bruger (id_column). Uden en
// gyldig Vis-kolonne den første kolonne, læreren ser, som ved oprettelsen.
// I listen parres på kolonnen med samme navn, ellers et navneord, ellers den
// første kolonne (listNameColumn).
// Navnene sammenlignes som "ens navne" i importen (sameNameKey: samme
// tegnform, mellemrum foldet, uden forskel på store og små bogstaver).
//
// Har klassen navnet delt i flere kolonner (fx Fornavn og Efternavn), og har
// listen de samme kolonner, parres på dem alle (nameKeyColumns). Før blev der
// kun parret på Vis-kolonnen: gik Emil Hansen ud og kom Emil Berg ind,
// blev Emil Hansen stående, og Emil Berg kom aldrig med, uden at udsnittet
// sagde noget (458. gennemsyn).
//
// Et navn, der står i BÅDE klassen og listen og mindst ét af stederne mere
// end én gang, parres ikke. Vi ville gætte på, hvilken "Emil Hansen" der er
// hvem, og et forkert gæt flytter aftaler og celler over på den anden. Så
// siges det, og listen kan ikke bruges, før navnene er skilt ad
// (`ambiguous`). Står et navn to gange på kun den ene side, er der intet at
// gætte: to ens nye elever kommer begge til, to ens udmeldte forsvinder begge.
//
// Står "Vis:" på "Kort navn" (shortNames.js), parres der på kolonnen, de
// korte navne er lavet ud fra (fx Navn), ikke på "Emil". Før blev ingen
// genkendt mod en liste med fulde navne, og de nye fik hele navnet i
// "Kort navn" og en tom "Navn". Nu får de navnet i Navn og et kort navn
// regnet ud for hele klassen, så en ny Emil kan skilles fra en gammel
// (459. gennemsyn).
//
// Planen er ren: den ændrer intet. `applyReplacePlan` bygger den nye liste.

import { sameNameKey, sameNameShown } from './cells.js';
import { teacherColumns } from './students.js';
import { nameParts } from './headerWords.js';
import { SHORT_NAME_COLUMN, pickShortNameInput, shortNames, splitIntoParts, givenFirst } from './shortNames.js';

/**
 * Hvad sker der, hvis klassens elevliste erstattes af den indsatte?
 *
 * @param {object[]} classRows   klassens elevrækker (state.currentClass.data)
 * @param {string[]} classColumns klassens kolonner (state.currentClass.columns)
 * @param {{ headers: string[], data: object[] }} read  den indsatte liste (readClassText)
 * @param {string} [displayColumn]  klassens Vis-kolonne (state.displayColumn)
 * @returns {{
 *   nameColumn: string,
 *   listName: string,      listens kolonne, der parres på (listNameColumn)
 *   kept: object[],        klassens rækker, der bliver (i listens rækkefølge)
 *   added: object[],       listens rækker for de nye elever
 *   removed: object[],     klassens rækker, der forsvinder
 *   ambiguous: string[],   navne, der står mere end én gang (stavet som første gang)
 *   blank: number,         linjer i listen uden navn (springes over)
 *   order: Array<{ kept?: object, added?: object }>,  den nye liste i listens rækkefølge
 *   sharedColumns: string[],  listens kolonner, klassen også har (udfylder de nye elever)
 * } | { error: string }}
 */
export function planReplaceList(classRows, classColumns, read, displayColumn) {
    const visible = teacherColumns(classColumns);
    const rows = Array.isArray(classRows) ? classRows.filter(r => r && typeof r === 'object') : [];
    const nameColumn = visible.includes(displayColumn) ? displayColumn : visible[0];
    if (!nameColumn) return { error: 'Klassen har ingen kolonner at sammenligne navnene i.' };
    // "Kort navn" under Vis: par på kolonnen med de fulde navne i stedet.
    // Er listen selv korte navne ("Emil", "Ida"), genkendes flere på "Kort
    // navn", og så bruges den udgave, som før 459.
    const shortName = shortNameSource(visible, rows, nameColumn);
    let best;
    if (!shortName) best = planOn(rows, classColumns, visible, read, nameColumn, null);
    else {
        const full = planOn(rows, classColumns, visible, read, shortName.first, shortName);
        const short = planOn(rows, classColumns, visible, read, nameColumn, null);
        best = (full.error || (!short.error && short.kept.length > full.kept.length)) ? short : full;
    }
    // Fornavn og Efternavn i klassen, fulde navne i listen (fx fra Lectio):
    // par på det samlede navn, når det genkender flere (460. gennemsyn).
    const joined = joinedNameColumns(visible, read?.headers);
    if (!joined) return best;
    const alt = planOn(rows, classColumns, visible, read, nameColumn === SHORT_NAME_COLUMN ? joined.first : nameColumn,
        shortName, joined);
    // Et navn, der står to gange, er også genkendt: så skal læreren se det.
    const found = (p) => p.kept.length + p.ambiguous.length;
    if (alt.error || (!best.error && found(alt) <= found(best))) return best;
    return alt;
}

// Planen med `nameColumn` som klassens navnekolonne (se planReplaceList).
// `joined` (joinedNameColumns): klassens navnedele samles til ét navn og
// parres med listens fulde navn.
function planOn(rows, classColumns, visible, read, nameColumn, shortName, joined = null) {
    const listName = listNameColumn(read?.headers, joined ? '' : nameColumn);
    if (!listName) return { error: 'Listen har ingen navne.' };

    const listRows = Array.isArray(read.data) ? read.data : [];

    // Kolonnerne, der parres på: navnekolonnen og de navnedele, begge sider har.
    const { classKeys, listKeys } = joined
        ? { classKeys: joined.parts, listKeys: [listName] }
        : nameKeyColumns(visible, nameColumn, read?.headers, listName);
    const classKey = joined
        ? (row) => sameNameKey(rowName(row, classKeys))
        : (row) => rowNameKey(row, classKeys);
    const listKey = joined
        ? (row) => sameNameKey(givenFirst(row?.[listName]))
        : (row) => rowNameKey(row, listKeys);

    // Navnene på hver side, talt op.
    const classByKey = new Map();
    for (const row of rows) {
        const key = classKey(row);
        if (!key) continue;
        const list = classByKey.get(key) || [];
        list.push(row);
        classByKey.set(key, list);
    }
    const listCount = new Map();
    let blank = 0;
    for (const row of listRows) {
        const key = listKey(row);
        if (!key) { blank++; continue; }
        listCount.set(key, (listCount.get(key) || 0) + 1);
    }

    // Navne, der står mere end én gang på en af siderne.
    const ambiguousKeys = new Set();
    for (const [key, list] of classByKey) {
        if (listCount.has(key) && (list.length > 1 || listCount.get(key) > 1)) ambiguousKeys.add(key);
    }
    const ambiguous = [];
    const shownFor = (key) => {
        const fromClass = classByKey.get(key)?.[0];
        if (fromClass) return sameNameShown(rowName(fromClass, classKeys));
        const fromList = listRows.find(r => listKey(r) === key);
        return sameNameShown(rowName(fromList, listKeys));
    };
    for (const key of ambiguousKeys) ambiguous.push(shownFor(key));

    const kept = [];
    const added = [];
    const order = [];
    const used = new Set();
    for (const row of listRows) {
        const key = listKey(row);
        if (!key) continue;
        const match = classByKey.get(key);
        if (match && match.length === 1 && !ambiguousKeys.has(key)) {
            kept.push(match[0]);
            used.add(match[0]);
            order.push({ kept: match[0] });
        } else {
            added.push(row);
            order.push({ added: row });
        }
    }
    // En elev uden navn i klassen kan ikke findes i listen og forsvinder.
    const removed = rows.filter(r => !used.has(r));

    const teacherCols = new Set(teacherColumns(classColumns));
    // Alle listens kolonner undtagen dem, der parres på (den står ikke altid
    // først). En navnedel som "efternavn" mod klassens "Efternavn" er parret
    // uden forskel på store og små bogstaver og kommer med (applyReplacePlan).
    const listCols = (read.headers || []).filter(c => c && !listKeys.includes(c));
    const sharedColumns = listCols.filter(c => teacherCols.has(c));
    // Listens kolonner, klassen ikke har (fx "køn" mod klassens "Køn"). De
    // bruges ikke, og det skal læreren kunne se, før hun trykker.
    const unusedColumns = listCols.filter(c => !teacherCols.has(c));
    // Klassens kolonner, listen ikke har: dem får de nye tomme. "Kort navn"
    // regnes ud, når de korte navne laves ud fra navnekolonnen.
    const shortNameColumn = shortName && !sharedColumns.includes(SHORT_NAME_COLUMN) ? SHORT_NAME_COLUMN : null;
    const emptyColumns = [...teacherCols].filter(c => !classKeys.includes(c) && !sharedColumns.includes(c)
        && c !== shortNameColumn);

    return { nameColumn, listName, classKeys, listKeys, kept, added, removed, ambiguous, blank, order, sharedColumns, unusedColumns, emptyColumns,
        shortNameColumn, shortNameInput: shortNameColumn ? shortName : null, splitName: joined };
}

// Klassens kolonner med Fornavn, Mellemnavn og Efternavn, når listen ingen
// af dem har (460. gennemsyn). Så står listens navne hele ("Emil Hansen"),
// og de parres med klassens dele samlet. Null, når klassen ikke har både et
// fornavn og et efternavn, eller listen selv har en af dem.
export function joinedNameColumns(classVisible, listHeaders) {
    const parts = nameParts(classVisible || []);
    if (!parts) return null;
    const key = (c) => String(c ?? '').trim().toLowerCase();
    const list = (Array.isArray(listHeaders) ? listHeaders : []).map(key);
    if (list.some(h => NAME_PART_WORDS.has(h))) return null;
    return parts;
}

/**
 * Står "Vis:" på "Kort navn", hvilken kolonne er de korte navne så lavet
 * ud fra? Samme valg som knappen "Lav kort navn" (pickShortNameInput), men
 * uden "Kort navn" selv, der også ligner navne. Null, når Vis ikke er
 * "Kort navn", eller ingen anden kolonne ligner navne.
 *
 * @returns {{first: string, last: string, source: string|function}|null}
 */
function shortNameSource(visible, rows, nameColumn) {
    if (nameColumn !== SHORT_NAME_COLUMN) return null;
    const others = visible.filter(c => c !== SHORT_NAME_COLUMN);
    return pickShortNameInput(others, rows, undefined) || null;
}

// Kolonnenavne, der er en DEL af navnet. Små bogstaver. Fornavn er med, for
// Vis-kolonnen kan være Efternavn.
const NAME_PART_WORDS = new Set([
    'fornavn', 'fornavne', 'mellemnavn', 'mellemnavne', 'efternavn', 'efternavne',
    'first name', 'firstname', 'given name', 'middle name', 'last name', 'lastname',
    'surname', 'family name',
]);

/**
 * Hvilke kolonner udgør navnet, når eleverne parres? Altid navnekolonnen
 * (klassens Vis-kolonne mod listens listNameColumn). Dertil hver af klassens
 * kolonner med et navnedel-ord (Efternavn, Mellemnavn …), som listen også har
 * (uden forskel på store og små bogstaver). Har kun den ene side efternavnet,
 * parres der som før på navnekolonnen alene.
 *
 * @returns {{ classKeys: string[], listKeys: string[] }} lige lange, parvis
 */
export function nameKeyColumns(classVisible, nameColumn, listHeaders, listName) {
    const key = (c) => String(c ?? '').trim().toLowerCase();
    const listCols = Array.isArray(listHeaders) ? listHeaders.filter(Boolean) : [];
    const classKeys = [nameColumn];
    const listKeys = [listName];
    for (const c of classVisible || []) {
        if (c === nameColumn || !NAME_PART_WORDS.has(key(c))) continue;
        const inList = listCols.find(h => h !== listName && key(h) === key(c));
        if (!inList) continue;
        classKeys.push(c);
        listKeys.push(inList);
    }
    return { classKeys, listKeys };
}

// Navnet i en række ud fra kolonnerne, fx "Emil Hansen" ud fra Fornavn og
// Efternavn. Til udsnittet og til nøglen.
export function rowName(row, columns) {
    return (columns || []).map(c => String(row?.[c] ?? '').trim()).filter(Boolean).join(' ');
}

// Nøglen, der parres på. Tom, når navnekolonnen (den første) er tom: så har
// rækken intet navn, også selv om efternavnet står der.
function rowNameKey(row, columns) {
    if (!sameNameKey(row?.[columns[0]] ?? '')) return '';
    return columns.map(c => sameNameKey(row?.[c] ?? '')).join('\u0001');
}

// Kolonnenavne, der betyder elevens navn. Små bogstaver.
const NAME_WORDS = new Set([
    'navn', 'navne', 'fulde navn', 'elevnavn', 'elevens navn', 'elev', 'elever',
    'name', 'full name', 'student', 'student name',
]);

/**
 * Hvilken af listens kolonner skal parres med klassens navnekolonne? (2.9 i
 * den kritiske gennemgang 12/12 2026.)
 *
 * Før var det altid listens første kolonne. En liste med "Nr., Navn, Køn"
 * blev parret på "1", "2", "3", og ingen elev blev genkendt. Nu:
 *  1. listens kolonne med samme navn som klassens navnekolonne (uden forskel
 *     på store og små bogstaver og mellemrum omkring);
 *  2. ellers den første kolonne med et kendt navneord (Navn, Elev, Fulde navn …);
 *  3. først derefter listens første kolonne.
 *
 * @param {string[]} headers   listens kolonnenavne
 * @param {string}   nameColumn klassens navnekolonne
 * @returns {string|undefined}
 */
export function listNameColumn(headers, nameColumn) {
    const cols = Array.isArray(headers) ? headers.filter(Boolean) : [];
    const key = (c) => String(c ?? '').trim().toLowerCase();
    const wanted = key(nameColumn);
    return (wanted && cols.find(c => key(c) === wanted))
        || cols.find(c => NAME_WORDS.has(key(c)))
        || cols[0];
}

// "Karakter" / "Køn og Karakter" / "Køn, Karakter og Sprog".
function columnsText(cols) {
    const quoted = cols.map(c => `"${c}"`);
    if (quoted.length <= 1) return quoted[0] || '';
    return `${quoted.slice(0, -1).join(', ')} og ${quoted[quoted.length - 1]}`;
}

/**
 * Hvad sker der med cellerne? Sætningerne i udsnittet under planen.
 *
 * Før stod der "Nye elever får tomme celler undtagen i Køn, Karakter, …",
 * også når listen havde alle klassens kolonner. Og en lærer, der satte en
 * ny liste ind med nye karakterer, fik ikke at vide, at de, der bliver,
 * beholder deres egne (planen bruger kun listens celler til de nye).
 *
 * @returns {string[]} sætninger, i den rækkefølge de skal stå
 */
export function replaceCellsNote(plan) {
    const out = [];
    const shared = plan.sharedColumns || [];
    const empty = plan.emptyColumns || [];
    const unused = plan.unusedColumns || [];
    if (plan.kept?.length) {
        out.push(shared.length
            ? 'De, der bliver, beholder deres egne celler, grupper og aftaler, også hvor listen siger noget andet.'
            : 'De, der bliver, beholder deres celler, grupper og aftaler.');
    }
    if (plan.added?.length) {
        // Får de nye et kort navn, og har klassen ingen andre kolonner, er
        // der ingen tomme celler at nævne.
        // Listens fulde navn deles (460. gennemsyn): det skal læreren kunne
        // tjekke, før hun trykker, fx ved et dobbelt efternavn.
        if (plan.splitName) out.push(`Nye elever får det sidste ord i navnet i "${plan.splitName.last}" og resten i "${plan.splitName.first}"`
            + `${plan.splitName.middle ? ` og "${plan.splitName.middle}"` : ''}.`);
        if (plan.shortNameColumn) out.push(`Nye elever får et kort navn i "${plan.shortNameColumn}" ud fra navnet.`);
        if (!shared.length) {
            if (empty.length || !plan.shortNameColumn) out.push('Nye elever får tomme celler.');
        } else if (!empty.length) out.push(`Nye elever får listens celler i ${columnsText(shared)}.`);
        else out.push(`Nye elever får listens celler i ${columnsText(shared)} og tomme celler i resten.`);
    }
    if (unused.length) {
        out.push(unused.length === 1
            ? `Kolonnen ${columnsText(unused)} i listen findes ikke i klassen og kommer ikke med.`
            : `Kolonnerne ${columnsText(unused)} i listen findes ikke i klassen og kommer ikke med.`);
    }
    return out;
}

/**
 * Den nye elevliste ud fra planen. De, der bliver, er deres egne rækker
 * (samme objekt), de nye får tomme celler i klassens kolonner, navnet i
 * navnekolonnen og listens celler i de kolonner, klassen også har. De får
 * deres `_rowId` af kalderen (ensureRowIds).
 *
 * @returns {object[]}
 */
export function applyReplacePlan(plan, classColumns) {
    const cols = Array.isArray(classColumns) ? classColumns : [];
    const data = plan.order.map(step => {
        if (step.kept) return step.kept;
        const src = step.added;
        const row = {};
        for (const c of cols) row[c] = '';
        if (plan.splitName) {
            // Listens fulde navn fordelt på klassens Fornavn og Efternavn (460.).
            Object.assign(row, splitIntoParts(src[plan.listName], plan.splitName));
            for (const c of plan.sharedColumns) row[c] = src[c] ?? '';
            return row;
        }
        row[plan.nameColumn] = String(src[plan.listName] ?? '').trim();
        // De andre navnedele (fx Efternavn), parret uden forskel på store og små bogstaver.
        const classKeys = plan.classKeys || [];
        const listKeys = plan.listKeys || [];
        for (let i = 1; i < classKeys.length; i++) row[classKeys[i]] = String(src[listKeys[i]] ?? '').trim();
        for (const c of plan.sharedColumns) row[c] = src[c] ?? '';
        return row;
    });
    fillNewShortNames(plan, data);
    return data;
}

// "Kort navn" til de nye elever (459. gennemsyn). Regnet for hele klassen,
// så en ny Emil får et bogstav fra efternavnet, hvis der er en Emil i
// forvejen. Kun de nye: de, der bliver, beholder deres celle, også en tom.
function fillNewShortNames(plan, data) {
    const target = plan.shortNameColumn;
    const input = plan.shortNameInput;
    if (!target || !input) return;
    const fullName = typeof input.source === 'function' ? input.source : (r => r[input.source]);
    const shorts = shortNames(data.map(r => String(fullName(r) ?? '')));
    const kept = new Set(plan.kept);
    data.forEach((r, i) => {
        if (kept.has(r) || String(r[target] ?? '').trim()) return;
        r[target] = shorts[i];
    });
}

/**
 * Den indsatte tekst med hver linje som ét felt: "Hansen, Bo" bliver ét navn
 * i stedet for to kolonner. En navneliste fra Excel med "Efternavn, Fornavn"
 * i én kolonne indeholder ingen tabulator, så importen læser kommaet som
 * skilletegn, og navnet ville blive delt. Kalderen læser begge udgaver og
 * bruger den, hvor flest elever genkendes. Kun når teksten ingen tabulator
 * har: med tabulator er kolonnerne lærerens egne.
 *
 * @returns {string|null} teksten som én kolonne, eller null, når den har tabulator eller intet komma
 */
export function wholeLinesCsv(text) {
    const t = String(text ?? '');
    if (t.includes('\t') || !t.includes(',')) return null;
    return t.split(/\r\n|\r|\n/)
        .map(line => (line.trim() ? `"${line.replace(/"/g, '""')}"` : ''))
        .join('\n');
}
