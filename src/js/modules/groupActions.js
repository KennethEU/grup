// groupActions.js: knapperne over grupperne. Dan, lås alle, kopiér, gem som
// kolonne, skift visning, tilføj og slet en gruppe.

import { state } from './state.js';
import * as storage from './storage.js';
import { buildGroupTable, matrixAvailability, STALE_MATRIX_MESSAGE } from './groupExport.js';
import { autoSave } from './classActions.js';
import { modalActions } from './modalState.js';
import { handleGenerate as _handleGenerate, generateMatrixGroups } from './generation.js';
import { cancelPickUp } from '../../composables/useDragDrop.js';
import { UI_NAMES } from './page.js';

export function handleGenerate() {
    _handleGenerate();
}

export function handleGlobalLock() {
    const isMatrix = state.activeView === 'matrix';
    const groups = isMatrix ? state.storedMatrixGroups : state.storedStandardGroups;

    if (!groups || groups.length === 0) return;

    const allLocked = groups.every(g => g.locked);
    const newState = !allLocked;

    groups.forEach(g => g.locked = newState);

    storage.saveGroupsToStorage();
}

/**
 * Byg den tekst der lægges i udklipsholderen.
 *
 * Ligger her og ikke i CopyOptionsModal, fordi stam- og matrix-kopiering
 * skal skrive de samme navne (visningsnavne, aldrig interne _rowId'er).
 *
 * @param {boolean} isMatrix        matrix- eller stamgrupper
 * @param {boolean} includeSource   sæt elevens stamgruppe i parentes (kun matrix)
 * @returns {string|null}           teksten, eller null hvis der ingen grupper er
 */
export function buildGroupsClipboardText(isMatrix, includeSource = false) {
    // Hvad der står om hver gruppe (navne, emne, kilde, fravær) bestemmes
    // af buildGroupTable() i groupExport.js. Del-menuens Excel-filer lægges
    // ud fra den samme tabel. Formatet her læses tilbage af "Gendan"
    // (restoreGroups.js) og må ikke ændres.
    const table = buildGroupTable(isMatrix, includeSource);
    if (!table) return null;

    let text = '';
    table.forEach(g => {
        text += `${g.heading}\n`;
        g.members.forEach(line => { text += `${line}\n`; });
        text += '\n';
    });

    return text;
}

/** Læg teksten i udklipsholderen og kvittér over for læreren. */
export function writeGroupsToClipboard(text) {
    // navigator.clipboard findes ikke i en usikker kontekst (http, en
    // fil-URL, en ældre browser). Kaldet ville så kaste en TypeError, før
    // der er et løfte at fange fejlen på, og læreren ville ikke få en besked.
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        if (window.notifyError) window.notifyError(
            'Browseren vil ikke give adgang til udklipsholderen her. ' +
            'Brug "Del" → "Udskriv" og kopiér derfra, eller åbn siden via https.'
        );
        return Promise.resolve(false);
    }

    return navigator.clipboard.writeText(text).then(() => {
        if (window.notifySuccess) window.notifySuccess("Grupper kopieret til udklipsholder!");
        return true;
    }).catch(err => {
        console.error('Kunne ikke kopiere:', err);
        if (window.notifyError) window.notifyError("Fejl ved kopiering.");
        return false;
    });
}

/**
 * Står læreren i matrix-visningen med en forældet matrix? Så siges det, og
 * svaret er true. Kaldestedet skal så lade være med at tage den med ud.
 *
 * Matrixen blev dannet ud fra de forrige stamgrupper. Udskriften, Excel,
 * Del-menuen, "Vis for klassen" og Historik udelader den, og "Kopiér" og
 * "Gem som kolonne" bruger denne vagt. Med "Inkludér kilde i parentes" slås
 * kilden op i de nuværende stamgrupper, så eleverne ville få en stamgruppe,
 * de ikke kom fra.
 */
export function staleMatrixBlocked() {
    if (state.activeView !== 'matrix') return false;
    if (matrixAvailability() !== 'stale') return false;
    if (window.notifyInfo) window.notifyInfo(STALE_MATRIX_MESSAGE);
    return true;
}

export function copyGroupsToClipboard() {
    const isMatrix = state.activeView === 'matrix';

    if (staleMatrixBlocked()) return;

    if (isMatrix) {
        modalActions.openCopyOptions();
        return;
    }

    const text = buildGroupsClipboardText(false);
    if (text === null) {
        if (window.notifyInfo) window.notifyInfo("Ingen grupper at kopiere.");
        return;
    }

    writeGroupsToClipboard(text);
}

export function setViewMode(mode) {
    if (mode === state.activeView) return;

    // En markeret elev hører til det gruppesæt, eleven blev markeret i. Bliver
    // markeringen stående efter skiftet, står læreren i Matrix med et bånd om
    // en elev fra stamgrupperne, og "Flyt hertil" ville ramme forbi.
    cancelPickUp();

    if (state.currentClass) autoSave();

    state.activeView = mode === 'matrix' ? 'matrix' : 'standard';

    if (state.currentClass) {
        if (!state.currentClass.settings) state.currentClass.settings = {};
        if (!state.currentClass.matrixSettings) state.currentClass.matrixSettings = {};
        if (!state.currentClass.rules) state.currentClass.rules = [];
        if (!state.currentClass.matrixRules) state.currentClass.matrixRules = [];
    }

    // En FORÆLDET matrix dannes på ny, så snart læreren går til Matrix-runde
    // (Kenneth 7/12 2026): stamgrupperne er dannet om eller gendannet, og den
    // gamle matrix passer ikke længere. Låsene er allerede ophævet
    // (unlockMatrixGroups). Kun når der FINDES en matrix: flaget er også sat
    // efter den allerførste stamrunde, og dér er der ingen matrix at forny,
    // så opskriftens vindue åbner, og læreren trykker selv "Dan
    // matrixgrupper" (sådan har det været siden 2/11). Små ændringer
    // (flytninger, efternølere, fravær) sætter ikke flaget og danner intet.
    // Kan matrixen ikke dannes, står den gamle med beskeden "Dan matrixen
    // igen" (matrixStaleHint i hints.js).
    if (state.activeView === 'matrix' && state.matrixGroupsStale && !state.isGenerating
        && Array.isArray(state.storedMatrixGroups) && state.storedMatrixGroups.length
        && Array.isArray(state.storedStandardGroups) && state.storedStandardGroups.length) {
        // En gammel fane: en anden fane har gemt nyere grupper i klassen. En
        // ny matrix her ville blive gemt oven i dem, og læreren har kun skiftet
        // visning (262. gennemsyn). Så dannes intet; først hentes de nye
        // grupper. Er den anden fanes matrix også forældet, dannes den på ny
        // ved næste skift, eller med "Dan matrixen igen".
        const filename = state.currentClass?.filename;
        if (storage.foreignGroupsWaiting()) {
            window.notifyError?.(
                'Grupperne er ændret i en anden fane, så matrixgrupperne her dannes ikke på ny af sig selv. '
                + 'Hent de nye grupper først.',
                { label: 'Hent de nye grupper', run: () => storage.adoptForeignGroups(filename) });
            return;
        }
        window.notifyInfo?.('Stamgrupperne er nye, så matrixgrupperne dannes på ny ud fra dem.');
        generateMatrixGroups();
    }
}

export function toggleTags() {
    state.showGroupTags = !state.showGroupTags;
}

export function handleSaveAsColumn() {
    // Grupperne i den fane, der er fremme. Det er dem, vinduet gemmer
    // (SaveColumnModal.vue).
    const isMatrix = state.activeView === 'matrix';
    const groups = isMatrix ? state.storedMatrixGroups : state.storedStandardGroups;
    if (!state.currentClass || !Array.isArray(groups) || groups.length === 0) {
        if (window.notifyInfo) window.notifyInfo(isMatrix
            ? `Tryk ${UI_NAMES.generateMatrix} først, så der er matrixgrupper at gemme.`
            : `Tryk ${UI_NAMES.generate} først, så der er stamgrupper at gemme.`);
        return;
    }
    if (staleMatrixBlocked()) return;
    modalActions.openSaveColumn();
}

/**
 * Tilføj en ny, tom gruppe til det aktuelle gruppesæt.
 * Finder det næste ledige gruppenummer (fx "Group 6") og sætter den ind.
 */
export function addEmptyGroup() {
    const isMatrix = state.activeView === 'matrix';
    const groups = isMatrix ? state.storedMatrixGroups : state.storedStandardGroups;
    if (!groups) return;

    let maxNum = 0;
    groups.forEach(g => {
        const m = g.name.match(/^Group\s*(\d+)$/i);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    });

    const newName = `Group ${maxNum + 1}`;
    // Fjern et forældet emne i localStorage fra en tidligere session med samme gruppenavn
    storage.saveTopic(newName, null, isMatrix ? 'M_' : 'S_');
    const newGroup = { name: newName, members: [], locked: false, topic: null };
    groups.push(newGroup);

    if (isMatrix) state.storedMatrixGroups = [...groups];
    else state.storedStandardGroups = [...groups];

    // En gruppe mere gør gruppenøglen længere, så et fuldt lager kan afvise
    // netop dette gem. Så står gruppen kun på skærmen og er væk efter en
    // genindlæsning. Det siger beskeden, i stedet for den almene (237).
    if (storage.saveGroupsToStorage({ quiet: true }) === false) {
        storage.notifyGroupsNotSaved(
            'Den nye gruppe står på skærmen, men kunne ikke gemmes. Browserens '
            + 'lagerplads er fuld. Genindlæser du siden, er den væk igen. Slet en '
            + 'gammel session eller klasse for at frigøre plads, og tilføj gruppen igen.'
        );
    }
    autoSave();
}

/**
 * Slet en bestemt gruppe ud fra navnet. Kun tilladt, når gruppen er tom og
 * ulåst.
 *
 * Låsen gælder også her, som i resten af gruppekortet (`moveMember()`,
 * `excludeMember()` og `pickUpMember()` i useDragDrop.js). En låst, tom
 * gruppe er en plads, læreren har sat af (fx til en efternøler), og Dan
 * grupper regner de låste grupper med i antallet.
 *
 * Reglen står her og ikke kun i skabelonen: knappen er affordancen, det her
 * er beslutningen, og et fremtidigt kaldested skal ikke kunne gå udenom.
 */
export function deleteGroup(groupName) {
    const isMatrix = state.activeView === 'matrix';
    const groups = isMatrix ? state.storedMatrixGroups : state.storedStandardGroups;
    if (!groups) return;

    const idx = groups.findIndex(g => g.name === groupName);
    if (idx === -1) return;
    if (groups[idx].locked) return;             // Sikring: slet aldrig en låst gruppe
    if (groups[idx].members.length > 0) return; // Sikring: slet aldrig en gruppe med elever

    groups.splice(idx, 1);

    if (isMatrix) state.storedMatrixGroups = [...groups];
    else state.storedStandardGroups = [...groups];

    storage.saveGroupsToStorage();
    autoSave();
}
