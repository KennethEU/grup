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
// Et navn, der står i BÅDE klassen og listen og mindst ét af stederne mere
// end én gang, parres ikke. Vi ville gætte på, hvilken "Emil Hansen" der er
// hvem, og et forkert gæt flytter aftaler og celler over på den anden. Så
// siges det, og listen kan ikke bruges, før navnene er skilt ad
// (`ambiguous`). Står et navn to gange på kun den ene side, er der intet at
// gætte: to ens nye elever kommer begge til, to ens udmeldte forsvinder begge.
//
// Planen er ren: den ændrer intet. `applyReplacePlan` bygger den nye liste.

import { sameNameKey, sameNameShown } from './cells.js';
import { teacherColumns } from './students.js';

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
    const nameColumn = visible.includes(displayColumn) ? displayColumn : visible[0];
    if (!nameColumn) return { error: 'Klassen har ingen kolonner at sammenligne navnene i.' };
    const listName = listNameColumn(read?.headers, nameColumn);
    if (!listName) return { error: 'Listen har ingen navne.' };

    const rows = Array.isArray(classRows) ? classRows.filter(r => r && typeof r === 'object') : [];
    const listRows = Array.isArray(read.data) ? read.data : [];

    // Navnene på hver side, talt op.
    const classByKey = new Map();
    for (const row of rows) {
        const key = sameNameKey(row[nameColumn] ?? '');
        if (!key) continue;
        const list = classByKey.get(key) || [];
        list.push(row);
        classByKey.set(key, list);
    }
    const listCount = new Map();
    let blank = 0;
    for (const row of listRows) {
        const key = sameNameKey(row?.[listName] ?? '');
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
        const fromClass = classByKey.get(key)?.[0]?.[nameColumn];
        if (fromClass !== undefined) return sameNameShown(fromClass);
        const fromList = listRows.find(r => sameNameKey(r?.[listName] ?? '') === key);
        return sameNameShown(fromList?.[listName] ?? '');
    };
    for (const key of ambiguousKeys) ambiguous.push(shownFor(key));

    const kept = [];
    const added = [];
    const order = [];
    const used = new Set();
    for (const row of listRows) {
        const key = sameNameKey(row?.[listName] ?? '');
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
    // Alle listens kolonner undtagen den, der parres på (den står ikke altid først).
    const listCols = (read.headers || []).filter(c => c && c !== listName);
    const sharedColumns = listCols.filter(c => teacherCols.has(c));
    // Listens kolonner, klassen ikke har (fx "køn" mod klassens "Køn"). De
    // bruges ikke, og det skal læreren kunne se, før hun trykker.
    const unusedColumns = listCols.filter(c => !teacherCols.has(c));
    // Klassens kolonner, listen ikke har: dem får de nye tomme.
    const emptyColumns = [...teacherCols].filter(c => c !== nameColumn && !sharedColumns.includes(c));

    return { nameColumn, listName, kept, added, removed, ambiguous, blank, order, sharedColumns, unusedColumns, emptyColumns };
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
        if (!shared.length) out.push('Nye elever får tomme celler.');
        else if (!empty.length) out.push(`Nye elever får listens celler i ${columnsText(shared)}.`);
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
    return plan.order.map(step => {
        if (step.kept) return step.kept;
        const src = step.added;
        const row = {};
        for (const c of cols) row[c] = '';
        row[plan.nameColumn] = String(src[plan.listName] ?? '').trim();
        for (const c of plan.sharedColumns) row[c] = src[c] ?? '';
        return row;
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
