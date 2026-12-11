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
// Eleverne parres på navnet i klassens navnekolonne (den første kolonne,
// læreren ser, som ved oprettelsen) og den indsatte listes første kolonne.
// Navnene sammenlignes som "ens navne" i importen (sameNameKey: samme
// tegnform, mellemrum foldet, uden forskel på store og små bogstaver).
//
// Et navn, der står mere end én gang i klassen ELLER i listen, parres ikke.
// Vi ville gætte på, hvilken "Emil Hansen" der er hvem, og et forkert gæt
// flytter aftaler og celler over på den anden. Så siges det, og listen kan
// ikke bruges, før navnene er skilt ad (`ambiguous`).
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
 * @returns {{
 *   nameColumn: string,
 *   kept: object[],        klassens rækker, der bliver (i listens rækkefølge)
 *   added: object[],       listens rækker for de nye elever
 *   removed: object[],     klassens rækker, der forsvinder
 *   ambiguous: string[],   navne, der står mere end én gang (stavet som første gang)
 *   blank: number,         linjer i listen uden navn (springes over)
 *   order: Array<{ kept?: object, added?: object }>,  den nye liste i listens rækkefølge
 *   sharedColumns: string[],  listens kolonner, klassen også har (udfylder de nye elever)
 * } | { error: string }}
 */
export function planReplaceList(classRows, classColumns, read) {
    const nameColumn = teacherColumns(classColumns)[0];
    if (!nameColumn) return { error: 'Klassen har ingen kolonner at sammenligne navnene i.' };
    const listName = read?.headers?.[0];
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
    for (const [key, list] of classByKey) if (list.length > 1) ambiguousKeys.add(key);
    for (const [key, n] of listCount) if (n > 1) ambiguousKeys.add(key);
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
    const sharedColumns = (read.headers || []).slice(1).filter(c => teacherCols.has(c));

    return { nameColumn, listName, kept, added, removed, ambiguous, blank, order, sharedColumns };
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
