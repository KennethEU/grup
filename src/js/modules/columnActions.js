// columnActions.js: kolonnerne i elevlisten. Omdøb, slet, flyt, og navne
// der ikke duer.
//
// Et kolonnenavn står mange steder: i `columns`, i hver elevrække, i reglerne,
// i de skjulte kolonner, i sorteringen, i rangeringen (`columnOrders` og
// `scaleNotes`) og i visningskolonnen. Indgrebene ligger her, så der er ét sted at læse, hvad
// der skal følge med. Glemmes visningskolonnen, står grupperne med "(uden navn)".

import { teacherColumns } from './students.js';
import { nfc } from './cells.js';

/**
 * Navne programmet holder for sig selv. Ét ledende underscore er et internt
 * felt (`_rowId`, `_excluded`, se isInternalField() i students.js). To er
 * programmets egne skjulte kolonner (`__MatrixSource__`, `__Rang:…__`).
 * Begge slags skjules af teacherColumns(). Se validateColumnName().
 */
const RESERVED_PREFIX_RE = /^_/;

/**
 * Duer navnet som kolonnenavn?
 *
 * @param {string} raw          navnet læreren har skrevet
 * @param {string[]} columns    klassens nuværende kolonner
 * @param {string} [self]       kolonnen der omdøbes (må gerne "kollidere" med sig selv)
 * @returns {{ok: boolean, name?: string, error?: string}} `error` er lærervendt
 */
export function validateColumnName(raw, columns, self = null) {
    // nfc() som i importen: et usynligt tegn i et navn, der er sat ind, gav
    // ellers to kolonner, der så ens ud på skærmen (581. gennemsyn).
    const name = nfc(raw).trim();

    if (!name) {
        return { ok: false, error: 'Kolonnen skal have et navn.' };
    }

    // Et ledende underscore er programmets mærke for interne felter. En
    // kolonne med det navn forsvinder fra elevlisten, eksporten og motorens
    // input, og teacherColumns() skjuler alt med "__" foran. Læreren kunne
    // hverken se eller fjerne den, og "__MatrixSource__" ville skrive oven i
    // matrixdannelsens input. Programmet navngiver aldrig sine egne kolonner
    // gennem denne funktion, så svaret er nej til alle navne med "_" foran.
    // Importen gør det samme (normalizeImportHeaders i importData.js).
    if (RESERVED_PREFIX_RE.test(name)) {
        const suggestion = name.replace(/^_+/, '').trim();
        return {
            ok: false,
            error: `Et kolonnenavn må ikke begynde med "_". Det bruger programmet til sine egne felter.` +
                (suggestion ? ` Prøv fx "${suggestion}".` : '')
        };
    }

    const list = Array.isArray(columns) ? columns : [];
    if (name !== self && list.includes(name)) {
        return { ok: false, error: `Kolonnen "${name}" findes allerede.` };
    }

    return { ok: true, name };
}

/**
 * Et kolonnenavn, der ikke findes i forvejen: `base`, ellers "base 2",
 * "base 3" … "Gem som kolonne" foreslår det, når vinduet åbner.
 *
 * Et standardvalg må ikke kunne skrive oven i sidste uges kolonne. Læreren
 * kan stadig skrive det gamle navn selv og overskrive.
 *
 * "Findes" betyder det samme som i vinduets advarsel og i
 * validateColumnName: præcis samme navn i `columns`.
 *
 * @param {string} base
 * @param {string[]} columns
 * @returns {string}
 */
export function freeColumnName(base, columns) {
    const list = Array.isArray(columns) ? columns : [];
    if (!list.includes(base)) return base;
    for (let n = 2; ; n++) {
        const name = `${base} ${n}`;
        if (!list.includes(name)) return name;
    }
}

/**
 * Reglerne i kørselshistorikken (runHistory.js). De ligger der som kopier.
 *
 * Hver kørsel i fanens historik har sin egen kopi af reglerne, og
 * `state._lastRunInputs` (det input, grupperne på skærmen blev dannet med)
 * har én til. Kopierne skal følge med et omdøb eller en sletning. Ellers
 * kommer en regel tilbage på en kolonne, der ikke findes, når læreren henter
 * en kørsel med "Ja, tag alt med". `_lastRunInputs` er lige så vigtig som
 * listen, for næste kørsel lægges i historikken med den.
 *
 * Kun kørsler fra denne klasse (`classFile`). `ui` er `state` i appen; i
 * testene er det et lille objekt uden historik, så alt er valgfrit.
 *
 * @param {object} cls
 * @param {object} ui
 * @param {(list: object[]) => object[]} change  får en regelliste, giver den nye
 */
function forEachRunRuleList(cls, ui, change) {
    if (!ui) return;
    const holders = [];
    const runs = Array.isArray(ui._runHistory) ? ui._runHistory : [];
    for (const run of runs) {
        if (run && run.classFile === (cls.filename || null)) holders.push(run);
    }
    if (ui._lastRunInputs && typeof ui._lastRunInputs === 'object') holders.push(ui._lastRunInputs);
    for (const holder of holders) {
        for (const key of ['rules', 'matrixRules']) {
            if (Array.isArray(holder[key])) holder[key] = change(holder[key]);
        }
    }
}

/**
 * Omdøb ÉN nøgle i et rækkeobjekt uden at flytte den bagerst.
 *
 * `row[nyt] = row[gammelt]; delete row[gammelt]` flytter nøglen bagest i
 * objektet. `updateClass()` udleder den gemte kolonnerækkefølge af den første
 * rækkes nøgler (`columnsOfRows(data)`), så kolonnen ville hoppe ud til højre
 * ved næste genindlæsning. Derfor skrives nøglerne fra og med den omdøbte
 * forfra igen, i samme rækkefølge som før.
 *
 * Rækkeobjektet genbruges (ingen ny reference), så markeringer, Vue-keys og
 * åbne vinduer stadig peger på den samme elev.
 */
function renameKeyInPlace(row, oldKey, newKey) {
    const keys = Object.keys(row);
    const at = keys.indexOf(oldKey);
    if (at === -1) return;

    const tail = keys.slice(at).map(k => [k === oldKey ? newKey : k, row[k]]);
    for (const k of keys.slice(at)) delete row[k];
    for (const [k, v] of tail) row[k] = v;
}

/**
 * Omdøb en kolonne, og tag alt det med, der peger på den.
 *
 * @param {object} cls      klassen (`state.currentClass`)
 * @param {object} ui       UI-tilstanden (`state`). Læses og skrives på
 *                          `displayColumn`, `idColumn` og `sortState.col`
 * @param {string} oldName
 * @param {string} rawName  lærerens nye navn (trimmes)
 * @returns {{ok: boolean, error?: string, name?: string,
 *            rulesMoved?: number, orderMoved?: boolean, displayMoved?: boolean}}
 */
export function renameColumn(cls, ui, oldName, rawName) {
    if (!cls || !Array.isArray(cls.columns)) {
        return { ok: false, error: 'Ingen klasse er åben.' };
    }

    const check = validateColumnName(rawName, cls.columns, oldName);
    if (!check.ok) return check;

    const name = check.name;
    if (name === oldName) return { ok: true, name, rulesMoved: 0, orderMoved: false, displayMoved: false };

    const at = cls.columns.indexOf(oldName);
    if (at === -1) return { ok: false, error: `Kolonnen "${oldName}" findes ikke.` };

    cls.columns[at] = name;

    if (Array.isArray(cls.data)) {
        cls.data.forEach(row => { if (row) renameKeyInPlace(row, oldName, name); });
    }

    // Reglerne peger på kolonnen ved navn (`column`). Feltet hedder
    // `attribute` på vej ned i motoren, se generation.js.
    let rulesMoved = 0;
    for (const key of ['rules', 'matrixRules']) {
        const arr = cls[key];
        if (!Array.isArray(arr)) continue;
        for (const r of arr) {
            if (r && r.column === oldName) { r.column = name; rulesMoved++; }
        }
    }

    // Rangeringen beskriver kolonnen (Lav < Middel < Høj). Følger den ikke med,
    // holder "Ensartede"/"Balancér" op med at virke, og en forældreløs post
    // bliver liggende i klassen og i backuppen.
    let orderMoved = false;
    const orders = cls.columnOrders;
    if (orders && typeof orders === 'object'
        && Object.prototype.hasOwnProperty.call(orders, oldName)) {
        orders[name] = orders[oldName];
        delete orders[oldName];
        orderMoved = true;
    }
    // Noterne om skalaen (Uden for skalaen, Kategorisér) følger med af samme grund.
    const notes = cls.scaleNotes;
    if (notes && typeof notes === 'object' && Object.hasOwn(notes, oldName)) {
        notes[name] = notes[oldName];
        delete notes[oldName];
    }

    if (Array.isArray(cls.hiddenColumns)) {
        const hi = cls.hiddenColumns.indexOf(oldName);
        if (hi !== -1) cls.hiddenColumns[hi] = name;
    }

    // Kørselshistorikken har sin egen kopi af reglerne (se forEachRunRuleList).
    forEachRunRuleList(cls, ui, (list) => {
        for (const r of list) {
            if (r && r.column === oldName) r.column = name;
        }
        return list;
    });

    let displayMoved = false;
    if (ui) {
        if (ui.sortState && ui.sortState.col === oldName) ui.sortState.col = name;

        // Identiteten er `_rowId`, men `idColumn` læses stadig mange steder,
        // så den holdes i sync.
        if (ui.idColumn === oldName) ui.idColumn = name;

        // Står visningskolonnen tilbage på det gamle navn, står hvert medlem
        // på gruppekort, i undgåelser, historik, udskrift og eksport som
        // "(uden navn)".
        if (ui.displayColumn === oldName) {
            ui.displayColumn = name;
            displayMoved = true;
        }
    }

    return { ok: true, name, rulesMoved, orderMoved, displayMoved };
}

/**
 * Rens kolonnenavnene i en klasse fra før importen gjorde det (nfc i
 * cells.js), og tag alt det med, der peger på dem. Kaldes, når klassen åbnes.
 *
 * Stod kolonnen som "Køn" med et usynligt tegn, kendte "Erstat elevlisten"
 * den ikke: listens "Køn" "findes ikke i klassen", og de nye elever fik tomme
 * celler (581. gennemsyn).
 *
 * Findes det rensede navn i forvejen (også hvis det kun står på en
 * elevrække), røres ingen af de to: så ville den ene kolonnes celler gå tabt.
 *
 * `ui` er null i renameColumn: skærmen kan stadig stå med den forrige klasses
 * Vis-kolonne. Klassens egen (`id_column`) flyttes her.
 *
 * @returns {number} hvor mange navne, der blev rettet (0 = intet at gemme)
 */
export function normalizeColumnNames(cls) {
    let changed = 0;
    for (const old of teacherColumns(cls?.columns)) {
        if (nfc(old) === old) continue;
        const clean = nfc(old).trim();
        if (Array.isArray(cls.data) && cls.data.some(row => row && Object.hasOwn(row, clean))) continue;
        const res = renameColumn(cls, null, old, clean);
        if (!res.ok) continue;
        if (cls.id_column === old) cls.id_column = res.name;
        changed++;
    }
    return changed;
}

/**
 * Slet en kolonne, og ryd op efter alt der pegede på den. Ligger her af
 * samme grund som `renameColumn()`.
 *
 * Den sidste kolonne kan ikke slettes. Uden kolonner er `displayColumn` '',
 * og hver elev står som "(uden navn)" på gruppekort, i udskrift og eksport.
 * En indsat navneliste har kun én kolonne, og vinduet rydder fortrydstakken
 * ved en sletning, så der ville ikke være nogen vej tilbage. Derfor svarer
 * funktionen nej med en begrundelse. Læreren kan omdøbe kolonnen eller lave
 * en ny først.
 *
 * @param {object} cls   klassen (`state.currentClass`)
 * @param {object} ui    UI-tilstanden (`state`): `displayColumn`, `sortState`
 * @param {string} colName
 * @returns {{ok: boolean, error?: string, rulesRemoved?: number,
 *            displayMoved?: string|null}}
 */
export function deleteColumn(cls, ui, colName) {
    if (!cls || !Array.isArray(cls.columns)) {
        return { ok: false, error: 'Ingen klasse er åben.' };
    }

    const at = cls.columns.indexOf(colName);
    if (at === -1) return { ok: false, error: `Kolonnen "${colName}" findes ikke.` };

    // movableColumns() er lærerens egne kolonner. Den holder både interne
    // felter og `__MatrixSource__` ude. Matrix-inputtet kan ikke vise navne,
    // så det redder ikke en klasse fra at ende uden kolonner.
    const own = movableColumns(cls.columns);
    if (own.length <= 1 && own.includes(colName)) {
        return {
            ok: false,
            error: `"${colName}" er klassens eneste kolonne, og den kan ikke slettes. `
                + `Så ville hver eneste elev stå som "(uden navn)" på gruppekortene, `
                + `i udskriften og i eksporten. Lav en ny kolonne først, eller omdøb denne.`
        };
    }

    cls.columns.splice(at, 1);
    if (Array.isArray(cls.data)) {
        // `if (row)` som i renameColumn(): en enkelt ødelagt række må ikke
        // vælte sletningen midtvejs og efterlade kolonnen på resten.
        cls.data.forEach(row => { if (row) delete row[colName]; });
    }

    // En regel på en slettet kolonne peger på ingenting og fjernes med den.
    let rulesRemoved = 0;
    for (const key of ['rules', 'matrixRules']) {
        const arr = cls[key];
        if (!Array.isArray(arr)) continue;
        const before = arr.length;
        cls[key] = arr.filter(r => !(r && r.column === colName));
        rulesRemoved += before - cls[key].length;
    }
    // Også i kørselshistorikkens kopi, så reglen ikke kommer tilbage med
    // "Ja, tag alt med".
    forEachRunRuleList(cls, ui, (list) => list.filter(r => !(r && r.column === colName)));

    // Rangeringen ryger med, så en ny kolonne med samme navn ikke arver en
    // rækkefølge, læreren aldrig har valgt.
    if (cls.columnOrders
        && Object.prototype.hasOwnProperty.call(cls.columnOrders, colName)) {
        delete cls.columnOrders[colName];
    }
    if (cls.scaleNotes && typeof cls.scaleNotes === 'object'
        && Object.hasOwn(cls.scaleNotes, colName)) {
        delete cls.scaleNotes[colName];
    }

    if (Array.isArray(cls.hiddenColumns)) {
        cls.hiddenColumns = cls.hiddenColumns.filter(c => c !== colName);
    }

    let displayMoved = null;
    if (ui) {
        if (ui.sortState && ui.sortState.col === colName) ui.sortState.col = null;
        if (ui.displayColumn === colName) {
            // Der er altid en tilbage. Det sikrer værnet ovenfor.
            ui.displayColumn = movableColumns(cls.columns)[0] || '';
            displayMoved = ui.displayColumn;
        }
    }

    return { ok: true, rulesRemoved, displayMoved };
}

/**
 * Kolonner, der kan flyttes af læreren.
 *
 * Interne felter (`_rowId`, `_excluded`) og `__MatrixSource__` (programmets
 * input til matrixdannelsen) bliver liggende på rækken, men står ikke i
 * listen, man trækker rundt i.
 *
 * @param {string[]} columns
 * @returns {string[]}
 */
export function movableColumns(columns) {
    // Samme spørgsmål som "hvad skal læreren se", se students.js.
    return teacherColumns(columns);
}

/**
 * Flyt kolonnerne om i elevlisten.
 *
 * Det er ikke nok at sortere `cls.columns`. Den gemte rækkefølge udledes ved
 * hver gemning af nøglerne i den første elevrække (`columnsOfRows(data)` i
 * `updateClass()`, classStore.js). Samme fælde som i `renameKeyInPlace()`.
 * Derfor skrives nøglerne om i hver række. Rækkeobjektet genbruges, så alt
 * der peger på eleven, stadig peger på den samme elev.
 *
 * Intet peger på en kolonnes plads. Regler, `columnOrders`, `hiddenColumns`,
 * `displayColumn` og `sortState.col` slår op på navn og er upåvirkede.
 *
 * @param {object} cls          klassen (`state.currentClass`)
 * @param {string[]} newOrder   de flytbare kolonner i den ønskede rækkefølge
 * @returns {{ok: boolean, error?: string, changed?: boolean}}
 */
export function reorderColumns(cls, newOrder) {
    if (!cls || !Array.isArray(cls.columns)) {
        return { ok: false, error: 'Ingen klasse er åben.' };
    }
    if (!Array.isArray(newOrder)) {
        return { ok: false, error: 'Rækkefølgen kunne ikke læses.' };
    }

    const movable = movableColumns(cls.columns);

    // Skal være nøjagtig de samme navne. En delvis liste ville tabe kolonner
    // ved næste gemning, og dubletter ville lade én kolonne æde en anden.
    const isPermutation = newOrder.length === movable.length
        && new Set(newOrder).size === newOrder.length
        && newOrder.every(c => movable.includes(c));
    if (!isPermutation) {
        return { ok: false, error: 'Rækkefølgen passer ikke til klassens kolonner.' };
    }

    const unchanged = newOrder.every((c, i) => c === movable[i]);
    if (unchanged) return { ok: true, changed: false };

    // Kolonner, læreren ikke ser, beholder deres indbyrdes orden og lægges bagest.
    const rest = cls.columns.filter(c => !movable.includes(c));
    cls.columns = [...newOrder, ...rest];

    if (Array.isArray(cls.data)) {
        for (const row of cls.data) {
            if (row) reorderKeysInPlace(row, newOrder);
        }
    }

    return { ok: true, changed: true };
}

/**
 * Skriv én rækkes nøgler om, så de flytbare står i `order`.
 *
 * Kun de nøgler, rækken faktisk har, flyttes. En importeret række kan mangle
 * en celle helt. Tvang vi hele `order` ned over den, fik den nøgler med
 * `undefined`, og tomme felter ville tælle som udfyldte.
 *
 * Nøgler der ikke er med i `order` (interne felter, `__MatrixSource__`)
 * beholder deres indbyrdes rækkefølge og lægges bagest.
 */
function reorderKeysInPlace(row, order) {
    const currentKeys = Object.keys(row);
    const ordered = order.filter(k => Object.prototype.hasOwnProperty.call(row, k));
    const trailing = currentKeys.filter(k => !order.includes(k));

    const entries = [...ordered, ...trailing].map(k => [k, row[k]]);
    for (const k of currentKeys) delete row[k];
    for (const [k, v] of entries) row[k] = v;
}
