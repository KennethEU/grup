// state.js: appens fælles tilstand.
// Klassen og grupperne, fortryd/gentag i elevlisten og nogle UI-flag.
//
// `state` er pakket i Vues reactive(), så komponenterne og den øvrige kode
// deler SAMME reaktive proxy. Enhver ændring af `state.*` tegner skærmen om.

import { reactive, markRaw, toRaw } from 'vue';
import { ROW_ID } from './students.js';

/**
 * Klassens faner. ÉN liste, fordi en fane også kan komme UDEFRA: fra
 * sessionStorage efter en genindlæsning (selectClass i useClasses.js) og fra
 * browserens historik ved Tilbage/Frem (onPopState i useTopbarNav.js). Fjernes
 * eller omdøbes en fane ved en deploy, peger de gamle skridt på en fane, der
 * ikke findes, og klassevisningen ville stå tom (230. kandidat, 186. gennemsyn).
 */
export const CLASS_TABS = ['students', 'groups', 'history'];

/**
 * Appens visninger (App.vue `currentViewComponent`). Samme grund som
 * CLASS_TABS: visningen kommer også fra sessionStorage og browserens
 * historik. En ukendt visning viste Oversigt uden en markeret fane i
 * topbjælken, også med en klasse åben (232, 186. gennemsyn).
 */
export const NAV_VIEWS = ['dashboard', 'class', 'import', 'help', 'edu', 'gdpr'];

/** Så mange fortryd-trin gemmes højst */
const MAX_UNDO_STEPS = 50;

// Dyb kopi. structuredClone er 2-3 gange hurtigere end JSON-vejen, men kaster
// DataCloneError, hvis værdien indeholder en Vue-proxy (fx når et reaktivt
// array spredes med `[...arr]`). JSON-vejen er faldet tilbage, så fortryd
// stadig virker.
const deepClone = (v) => {
    if (typeof structuredClone === 'function') {
        try { return structuredClone(v); } catch { /* falder igennem */ }
    }
    return JSON.parse(JSON.stringify(v));
};

// Det rå objekt bag proxyen. Det eksporteres ikke, alt går gennem proxyen.
// _undoStack og _redoStack er pakket i markRaw(), så Vue ikke laver proxyer af
// hvert øjebliksbillede. Skærmen læser kun stakkene via canUndo()/canRedo().
const _rawState = {
    // Data
    currentClass: null,
    storedStandardGroups: null,
    storedMatrixGroups: null,

    // UI State
    lastClassIndex: 0,
    showGroupTags: false,
    showHiddenContent: false,
    sortState: { col: null, dir: 'asc' },
    groupMode: 'size',
    activeView: 'standard',
    navView: 'dashboard', // en af NAV_VIEWS ovenfor
    // Klassen er åben i en anden fane, som har låsen: her kan den kun ses
    // (classLock.js, fund 2.1). Filnavnet, så et klasseskift aldrig arver det.
    classReadOnly: false,
    classReadOnlyFile: null,
    classViewTab: 'students', // 'students', 'groups', 'history'
    // Ét vindue til begge slags aftaler; fanen siger hvilken der vises.
    showAgreementsModal: false,
    agreementTab: 'prefer', // 'prefer' | 'together' | 'separate' (Gerne med én af står først)
    // Elever (_rowId) hvis aftale(r) skal markeres, når vinduet åbnes fra en
    // advarsel ("Vis aftalen"). Tom = ingen markering.
    agreementHighlight: [],
    // Læreren har lige lavet en aftale: vinduet ruller den frem (den står
    // nederst i listen). AvoidTab bruger flaget én gang og nulstiller det.
    agreementShowNewest: false,
    importViewTab: 'import', // 'import', 'export'
    // Hvilken importform Import & backup skal åbne på ('drop' | 'paste'), når
    // læreren kommer fra en "Indsæt fra Excel"-genvej. ImportSection bruger den
    // én gang og nulstiller den, så et almindeligt besøg åbner på Upload.
    importModeRequest: null,
    // "Matrixen er dannet ud fra ANDRE stamgrupper og skal dannes forfra."
    // Gemmes med grupperne (saveGroupsToStorage), så det overlever en
    // genindlæsning. Den gamle matrix ligger stadig i storedMatrixGroups, og
    // uden flaget ville den blive vist, udskrevet og gemt som gyldig.
    matrixGroupsStale: false,
    // Aftryk af, hvilken stamgruppe hver elev i den NUVÆRENDE matrix kom fra
    // (matrixOrigins() i matrix.js). Driver hintet "stamgrupperne er ændret,
    // siden matrixen blev dannet". Kun i hukommelsen: efter en genindlæsning
    // ved vi ikke, hvor matrixen kom fra, og så vises intet hint.
    matrixSourceFingerprint: null,
    isGenerating: false,
    // Job-id'et for den gruppedannelse, der kører lige nu. Starter læreren en
    // ny (eller stopper), ignoreres det gamle jobs resultat, også hvis det
    // når frem senere. Så kan et sent svar ikke overskrive storedStandardGroups.
    activeJobId: null,

    // Elev-identiteten. Altid ROW_ID, som ikke svarer til nogen synlig kolonne.
    // Låse, undgåelser, historik og matrix læser feltet.
    idColumn: ROW_ID,

    // Kolonnen der VISES: på gruppekortene, i undgåelses-listen og i historik.
    // Læreren vælger den i "Vis:"-menuen, og den behøver ikke være unik eller
    // udfyldt. Gemmes i klassens `id_column`-felt.
    displayColumn: '',

    // De markerede elever (til "Lav aftale": undgåelser og Skal sammen)
    selectedForAction: new Set(),

    // Fortryd/gentag-stakkene til elevlisten. Rå (ikke reaktive), så Vue ikke
    // laver proxyer til 50 øjebliksbilleder, som intet på skærmen læser.
    _undoStack: markRaw([]),
    _redoStack: markRaw([]),
    // Stakkene er ikke reaktive. Tallet her tælles op ved HVER ændring af dem,
    // og canUndo()/canRedo() læser det, så knapperne "Fortryd" og "Gentag"
    // tænder og slukker af sig selv.
    undoVersion: 0,

    // Kørselshistorik: de seneste gruppedannelser i DENNE fane.
    // Kun i hukommelsen, så den aldrig fylder i browserens lager. markRaw af
    // samme grund som stakkene: UI'et læser listen gennem listRuns().
    _runHistory: markRaw([]),

    // Aftryk af grupperne som de sidst kom fra motoren (eller fra en
    // gendannet kørsel). Bruges til at opdage manuelle flytninger, så
    // "gå tilbage" kun spørger "er du sikker?", når der er noget at miste.
    _lastGeneratedFingerprint: null,

    // Regler og indstillinger som de var, da grupperne på skærmen blev dannet.
    // Gemmes ved hver generering, fordi kørselshistorikken først tager sit
    // øjebliksbillede ved den næste, og til den tid kan læreren have ændret dem.
    _lastRunInputs: null,

    // Hvilken tidligere kørsel der lige nu FORHÅNDSVISES på gruppekortene.
    // null = vis de rigtige grupper. Reaktiv (ikke markRaw), fordi kortene
    // skal tegne sig om, når den ændrer sig.
    previewRunIndex: null,

    // Optagelsen af den seneste gruppedannelse, som læreren kan afspille
    // (replay.js). Én pr. visning: en matrix-kørsel må ikke smide
    // stamgruppernes optagelse væk, og omvendt.
    //
    // Kun i hukommelsen. En optagelse fylder op mod to megabyte, og
    // browserens lager er begrænset. Efter en genindlæsning siger
    // afspilleren, at optagelsen er væk.
    lastRecording: { standard: null, matrix: null },
    // Aftryk af de grupper, hver optagelse hører til. Passer det ikke længere
    // (læreren har flyttet en elev i hånden), må afspilningen ikke starte:
    // den ville køre hen mod en placering, kortene ikke har.
    lastRecordingFingerprint: { standard: null, matrix: null },

    // Den igangværende afspilning. null = ingen. Afspilningen (replay.js) ejer
    // aldrig grupperne, den lægger sig kun oven på dem.
    replay: null,

};

// Den reaktive proxy. Vue-komponenterne og den øvrige kode importerer det
// samme objekt.
export const state = reactive(_rawState);

// Det seneste pushUndo: billedet og den gentag-stak, det tømte. Kun til
// discardLastUndo. Glemmes ved undo, redo og clearUndoHistory, hvor stakkene
// har flyttet sig.
let _lastPush = null;

// Ekstra handlinger knyttet til ét fortryd-trin (attachUndoHook). Nøglen er
// billedet på stakken. Når trinnet fortrydes eller gentages, flytter
// handlingen med over på det nye billede, så den også findes næste gang.
const _stepHooks = new WeakMap();

/**
 * Knyt en handling til det trin, pushUndo() lige har lagt på stakken.
 *
 * Fortryd-stakken gemmer kun elevrækkerne. Papirkurven ændrer også
 * grupperne, og uden en hook kom eleven tilbage som til stede, men uden
 * sin plads i gruppen (kritisk gennemgang 2.12). `afterUndo` lægger eleven
 * tilbage, `afterRedo` tager eleven ud igen.
 *
 * @param {{ afterUndo?: () => void, afterRedo?: () => void }} hook
 */
export function attachUndoHook(hook) {
    const top = state._undoStack[state._undoStack.length - 1];
    if (top && hook) _stepHooks.set(top, hook);
}

// Hvad gøres med elever, som et fortryd eller gentag tager ud af klassen?
// classActions.js sætter den (ghostRemovedStudents): de står videre på de
// dannede gruppekort med navn og spøgelses-mærke, som efter Slet. Uden den
// stod fx de nye elever fra "Erstat elevlisten" som "(uden navn)", når
// grupperne var dannet før Ctrl+Z (431. gennemsyn). En hook i stedet for en
// import, fordi classActions.js selv importerer state.js.
let _rowsGoneHandler = null;

/** @param {(rows: object[]) => void} fn  får de rækker, der forsvandt */
export function onRowsGone(fn) {
    _rowsGoneHandler = typeof fn === 'function' ? fn : null;
}

// Rækkerne i `before`, hvis `_rowId` ikke står i klassen nu.
function reportRowsGone(before) {
    if (!_rowsGoneHandler || !Array.isArray(before)) return;
    const now = new Set((state.currentClass?.data || [])
        .map(r => r && String(r[ROW_ID] ?? '').trim()).filter(Boolean));
    const gone = before.filter(r => {
        const id = r && String(r[ROW_ID] ?? '').trim();
        return id && !now.has(id);
    });
    if (!gone.length) return;
    try { _rowsGoneHandler(gone); } catch (e) { console.error('[fortryd] Spøgelserne kunne ikke sættes:', e); }
}

function runHook(hook, which) {
    try { hook?.[which]?.(); } catch (e) { console.error('[fortryd] Trinnets handling fejlede:', e); }
}

/**
 * Læg et øjebliksbillede af klassens data på fortryd-stakken.
 * Kaldes FØR en ændring, der skal kunne fortrydes.
 */
export function pushUndo() {
    if (!state.currentClass || !state.currentClass.data) return;

    // toRaw() pakker proxyen ud, så structuredClone ikke går gennem hver
    // getter. Hurtigere og uden bivirkninger.
    const snapshot = deepClone(toRaw(state.currentClass.data));
    rememberColumns(snapshot);
    state._undoStack.push(snapshot);

    if (state._undoStack.length > MAX_UNDO_STEPS) {
        state._undoStack.shift();
    }

    // En ny handling tømmer gentag-stakken. splice(0) i stedet for et nyt
    // array, så det stadig er det samme markRaw-array. Det, der blev tømt,
    // huskes sammen med billedet: smides billedet væk igen
    // (discardLastUndo, en celle-rettelse der endte uændret), var der ingen
    // ny handling, og gentag-stakken skal tilbage.
    _lastPush = { snapshot, redo: state._redoStack.splice(0) };
    state.undoVersion++;
}

// Kolonnernes rækkefølge, da billedet blev taget. Nøglen er billedet på
// stakken, som i _stepHooks.
//
// Rækkefølgen kan ikke læses af elevrækkerne. "Kort navn" sættes ind lige efter
// navnet i `columns`, men står bagest på rækkerne, og en kolonne med et tal som
// navn ("2025") står altid forrest på dem. Før blev kolonnerne sorteret efter
// rækkerne, og så flyttede ethvert Ctrl+Z "Kort navn" bagest (623. gennemsyn).
const _columnsOfImage = new WeakMap();

function rememberColumns(image) {
    const columns = state.currentClass?.columns;
    if (Array.isArray(columns)) _columnsOfImage.set(image, [...columns]);
}

/**
 * Sæt kolonnerne i den rækkefølge, de havde, da billedet blev taget, så en
 * flytning (Flyt kolonner) kan fortrydes og gentages.
 *
 * Der sorteres kun, ingen kolonner tilføjes eller fjernes. En kolonne, der er
 * kommet til siden billedet, bliver bagest, hvis den stod bagest, ellers lige
 * efter den kolonne, den står efter nu.
 */
function restoreColumnOrder(cls, image) {
    const saved = _columnsOfImage.get(image);
    if (!saved || !cls || !Array.isArray(cls.columns)) return;
    const current = cls.columns;
    const next = saved.filter(c => current.includes(c));
    current.forEach((c, i) => {
        if (next.includes(c)) return;
        const last = current.slice(i).every(other => !saved.includes(other));
        const at = last ? next.length : (i === 0 ? 0 : next.indexOf(current[i - 1]) + 1);
        next.splice(at, 0, c);
    });
    cls.columns = next;
}

/**
 * Smid markeringer af elever, der ikke er i klassen længere.
 *
 * Markeringen (`selectedForAction`) er en liste af `_rowId`. Den peger på
 * elever, ikke på rækker på skærmen, så et id bliver liggende, når eleven
 * forsvinder. Ellers bliver "Lav aftale"-knappen stående med for få elever,
 * og "Undgå hinanden" laver en aftale med døde id'er, som tælles i badget og
 * spærrer for den rigtige aftale.
 *
 * Kaldes hvert sted, elevrækker kan forsvinde: sletningen i elevlisten og
 * fortryd/gentag, som bytter hele listen ud.
 */
export function pruneSelection() {
    if (!state.selectedForAction || state.selectedForAction.size === 0) return;
    const rows = Array.isArray(state.currentClass?.data) ? state.currentClass.data : [];
    const known = new Set(rows.map(r => r && String(r[ROW_ID] ?? '').trim()).filter(Boolean));
    for (const id of [...state.selectedForAction]) {
        if (!known.has(String(id ?? '').trim())) state.selectedForAction.delete(id);
    }
}

/**
 * Fortryd den seneste ændring af klassens data.
 * @returns {boolean} true, hvis der blev fortrudt
 */
export function undo() {
    if (state._undoStack.length === 0 || !state.currentClass) return false;

    _lastPush = null;
    const redoImage = deepClone(toRaw(state.currentClass.data));
    rememberColumns(redoImage);
    state._redoStack.push(redoImage);
    const popped = state._undoStack.pop();
    state.currentClass.data = popped;
    restoreColumnOrder(state.currentClass, popped);
    pruneSelection();
    const hook = _stepHooks.get(popped);
    if (hook) {
        _stepHooks.set(redoImage, hook);
        runHook(hook, 'afterUndo');
    }
    // Efter trinnets egen handling: den kan selv have taget eleven ud.
    reportRowsGone(redoImage);
    state.undoVersion++;
    return true;
}

/**
 * Smid det øverste øjebliksbillede væk uden at lægge det tilbage.
 *
 * Til en celle i elevlisten, hvor læreren fortryder det, hun er ved at skrive.
 * Billedet blev taget ved første tastetryk, og klassens data er stadig urørt
 * (cellen skrives først ved blur), så et undo() ville bare bytte rækkerne ud
 * med en kopi af dem selv.
 */
export function discardLastUndo() {
    if (state._undoStack.length === 0) return;
    const dropped = state._undoStack.pop();
    // Var det billede det seneste pushUndo, og er gentag-stakken stadig tom,
    // får læreren det tilbage, hun kunne gentage før første tastetryk.
    // Ellers tømte et klik i en celle Gentag, selvom intet blev ændret.
    if (_lastPush && _lastPush.snapshot === dropped && state._redoStack.length === 0) {
        state._redoStack.push(..._lastPush.redo);
    }
    _lastPush = null;
    state.undoVersion++;
}

/**
 * Smid det seneste fortryd-billede væk, hvis handlingen endte uden ændring.
 *
 * Nogle handlinger tager billedet, før de ved, om noget ændres: Kort navn,
 * når alle allerede har et, og "Gem som kolonne" eller Kategorisér, der
 * skriver en kolonne over med præcis det, der stod. Uden dette fortrød
 * næste Ctrl+Z ingenting, og Gentag var tømt uden grund (557. gennemsyn,
 * samme fejl som efternøleren i 554.).
 *
 * Billedet sammenlignes med klassens data som JSON, altså kun elevrækkerne.
 * Kaldes derfor ikke efter en flytning af kolonner: rækkefølgen i `columns`
 * kan ikke altid ses på rækkerne (`_columnsOfImage`, 623. gennemsyn).
 * Kun det billede, det seneste pushUndo lagde, smides væk. Et trin med en
 * hook (papirkurven) må ikke komme her: hooken ændrer mere end elevrækkerne.
 *
 * @returns {boolean} true, hvis billedet blev smidt væk
 */
export function discardLastUndoIfUnchanged() {
    const top = state._undoStack[state._undoStack.length - 1];
    if (!_lastPush || !top || _lastPush.snapshot !== top || !state.currentClass) return false;
    if (_stepHooks.has(top)) return false;
    let same = false;
    try {
        same = JSON.stringify(top) === JSON.stringify(toRaw(state.currentClass.data));
    } catch {
        return false;
    }
    if (!same) return false;
    discardLastUndo();
    return true;
}

/**
 * Gentag det senest fortrudte.
 * @returns {boolean} true, hvis der blev gentaget
 */
export function redo() {
    if (state._redoStack.length === 0 || !state.currentClass) return false;

    _lastPush = null;
    const undoImage = deepClone(toRaw(state.currentClass.data));
    rememberColumns(undoImage);
    state._undoStack.push(undoImage);
    const popped = state._redoStack.pop();
    state.currentClass.data = popped;
    restoreColumnOrder(state.currentClass, popped);
    pruneSelection();
    const hook = _stepHooks.get(popped);
    if (hook) {
        _stepHooks.set(undoImage, hook);
        runHook(hook, 'afterRedo');
    }
    reportRowsGone(undoImage);
    state.undoVersion++;
    return true;
}

/**
 * Er tastetrykket fortryd- eller gentag-genvejen? Giver 'undo', 'redo' eller null.
 *
 * Bruges af BÅDE den globale lytter i main.js og cellerne i elevlisten, så de
 * to aldrig kan læse genvejen forskelligt.
 *
 * toLowerCase(), fordi `e.key` er det tegn, tasten skriver. Med Shift eller
 * Caps Lock er det et stort "Z", og Ctrl+Shift+Z (gentag i Windows, på
 * Chromebooks og i Firefox) skal også genkendes.
 */
export function undoShortcut(e) {
    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (!mod || e.altKey || typeof e.key !== 'string') return null;
    const key = e.key.toLowerCase();
    if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (key === 'y' && !e.shiftKey) return 'redo';
    return null;
}

/** Alle billeder, der kan blive lagt tilbage, også den gentag-stak, der lige blev tømt. */
function undoImages() {
    return [...state._undoStack, ...state._redoStack, ...(_lastPush ? _lastPush.redo : [])];
}

/**
 * Tilpas alle øjebliksbilleder på fortryd- og gentag-stakken til en ændring
 * af kolonnerne (kritisk gennemgang 12/12 2026, fund 2.11).
 *
 * Billederne er kun elevrækker. Før tømte en ny, omdøbt eller slettet kolonne
 * derfor hele stakken: et billede fra før ændringen passede ikke til
 * kolonnerne bagefter. Så kunne en elev, der var slettet ved en fejl, ikke
 * hentes tilbage, hvis læreren nåede at lave en kolonne imens. Nu rettes
 * billederne i stedet, så de passer til de nye kolonner. Selve
 * kolonneændringen kan stadig ikke fortrydes, men alt før den kan.
 *
 * @param {(row: object) => void} fn  retter én række i et billede
 */
function adaptUndoRows(fn) {
    for (const snap of undoImages()) {
        if (!Array.isArray(snap)) continue;
        for (const row of snap) if (row && typeof row === 'object') fn(row);
    }
    state.undoVersion++;
}

/**
 * En ny kolonne: billederne får den med de værdier, eleverne har nu, så et
 * senere Ctrl+Z ikke tømmer den nye kolonne. En elev, der kun findes i et
 * billede (slettet siden), får en tom celle.
 */
export function undoAddColumn(name, rows) {
    const now = new Map();
    for (const r of rows || []) if (r && r[ROW_ID] != null) now.set(String(r[ROW_ID]), r[name]);
    adaptUndoRows(row => {
        if (Object.prototype.hasOwnProperty.call(row, name)) return;
        const v = now.get(String(row[ROW_ID]));
        row[name] = v === undefined ? '' : v;
    });
}

/** Et omdøb: nøglen skifter navn på samme plads i hver række og i den huskede rækkefølge. */
export function undoRenameColumn(oldName, newName) {
    for (const image of undoImages()) {
        const saved = _columnsOfImage.get(image);
        if (saved) _columnsOfImage.set(image, saved.map(c => (c === oldName ? newName : c)));
    }
    adaptUndoRows(row => {
        const keys = Object.keys(row);
        const at = keys.indexOf(oldName);
        if (at === -1) return;
        const tail = keys.slice(at).map(k => [k === oldName ? newName : k, row[k]]);
        for (const k of keys.slice(at)) delete row[k];
        for (const [k, v] of tail) row[k] = v;
    });
}

/**
 * En slettet kolonne: den forsvinder også fra billederne og fra den huskede
 * rækkefølge, så en ny kolonne med samme navn ikke arver dens plads.
 */
export function undoDropColumn(name) {
    for (const image of undoImages()) {
        const saved = _columnsOfImage.get(image);
        if (saved) _columnsOfImage.set(image, saved.filter(c => c !== name));
    }
    adaptUndoRows(row => { delete row[name]; });
}

/**
 * Tøm fortryd/gentag-stakkene (fx når der skiftes klasse).
 */
export function clearUndoHistory() {
    _lastPush = null;
    state._undoStack.length = 0;
    state._redoStack.length = 0;
    state.undoVersion++;
}

// `state.undoVersion` læses først, så en computed() der kalder dem, regnes om,
// når stakkene ændrer sig (se undoVersion ovenfor).
export function canUndo() {
    return state.undoVersion >= 0 && state._undoStack.length > 0;
}

export function canRedo() {
    return state.undoVersion >= 0 && state._redoStack.length > 0;
}
