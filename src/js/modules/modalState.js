import { reactive } from 'vue';
import { state } from './state.js';

// Hvad der skal ske, når Ranger-vinduet lukker, hvis opskriften åbnede det
// (RecipeRules.vue, "Ranger" ud for en kolonne). En funktion, så den står
// uden for den reaktive tilstand. Får `true`, hvis rækkefølgen blev gemt.
let columnOrderDone = null;

/**
 * Åbn opskriften igen, når et vindue, den selv åbnede, lukker (Ranger og
 * Aftaler). Udskudt: lukkes vinduet med Escape, ville browserens egen
 * Escape-håndtering ellers lukke opskriften igen i samme øjeblik.
 */
export function reopenRecipeSoon() {
    setTimeout(() => {
        window.dispatchEvent(new CustomEvent('recipe-dialog:request', { detail: { open: true } }));
    }, 0);
}

export const modalState = reactive({
    showCategory: false,
    showSaveSession: false,
    showLatecomer: false,
    showSaveColumn: false,
    showDeleteColumn: false,
    showCopyOptions: false,
    showPreviewSession: false,
    previewSessionId: '',
    showColumnOrder: false,
    // Kolonnen der skal rangeres. Sættes når vinduet åbnes fra en advarsel om
    // netop den kolonne. Ellers tomt, og læreren vælger selv.
    columnOrderColumn: '',
    // Rækkefølgen på SPALTERNE i elevlisten. Ikke det samme som
    // showColumnOrder ovenfor, der handler om værdierne inde i én kolonne.
    showColumnLayout: false,
    showRestoreGroups: false,
    // Hvilken fane "Gendan grupper" åbner på. Tom-tilstanden i gruppepanelet
    // åbner direkte på 'column', fordi der ER ingen grupper at kopiere endnu.
    restoreGroupsTab: 'text',
    // Åbnede opskriften Aftaler-vinduet? Så skal opskriften åbne igen, når
    // Aftaler lukkes. Ellers står læreren på siden uden den, hun kom fra.
    agreementsReturnToRecipe: false,
    // "Gerne med én af": de markerede elever, læreren vælger hovedpersonen
    // blandt (PreferModal.vue).
    showPreferChoice: false,
    preferChoiceIds: []
});

export const modalActions = {
    openCategory: () => { modalState.showCategory = true; },
    closeCategory: () => { modalState.showCategory = false; },

    openSaveSession: () => { modalState.showSaveSession = true; },
    closeSaveSession: () => { modalState.showSaveSession = false; },

    openLatecomer: () => { modalState.showLatecomer = true; },
    closeLatecomer: () => { modalState.showLatecomer = false; },

    openSaveColumn: () => { modalState.showSaveColumn = true; },
    closeSaveColumn: () => { modalState.showSaveColumn = false; },

    openDeleteColumn: () => { modalState.showDeleteColumn = true; },
    closeDeleteColumn: () => { modalState.showDeleteColumn = false; },

    openCopyOptions: () => { modalState.showCopyOptions = true; },
    closeCopyOptions: () => { modalState.showCopyOptions = false; },

    openPreviewSession: (sessionId) => {
        modalState.previewSessionId = sessionId;
        modalState.showPreviewSession = true;
    },
    closePreviewSession: () => { modalState.showPreviewSession = false; },

    openRestoreGroups: (tab = 'text') => {
        modalState.restoreGroupsTab = tab === 'column' ? 'column' : 'text';
        modalState.showRestoreGroups = true;
    },
    closeRestoreGroups: () => { modalState.showRestoreGroups = false; },

    openPreferChoice: (ids = []) => {
        modalState.preferChoiceIds = [...ids];
        modalState.showPreferChoice = true;
    },
    closePreferChoice: () => { modalState.showPreferChoice = false; },

    openColumnLayout: () => { modalState.showColumnLayout = true; },
    closeColumnLayout: () => { modalState.showColumnLayout = false; },

    openColumnOrder: (column = '', onDone = null) => {
        modalState.columnOrderColumn = column || '';
        columnOrderDone = typeof onDone === 'function' ? onDone : null;
        modalState.showColumnOrder = true;
    },
    // `saved`: true, når læreren trykkede "Gem rækkefølge" (ColumnOrderModal
    // sender det med). Annuller, krydset og Escape giver false.
    closeColumnOrder: (saved = false) => {
        modalState.showColumnOrder = false;
        const done = columnOrderDone;
        columnOrderDone = null;
        done?.(saved === true);
    },

    // Aftaler-vinduet er ÉT vindue med to faner. Begge menupunkter skal føre
    // derhen. Tilstanden står i state (ikke modalState), fordi classMemory
    // nulstiller den ved klasseskift.
    //
    // `highlight` er elev-id'er: de aftaler, der rører dem, markeres og rulles
    // frem. Bruges af advarslen over grupperne ("Vis aftalen"), så læreren ikke
    // selv skal lede efter den aftale, advarslen handler om. Undgå hinanden og
    // Gerne med én af markeres på aftalens egen nøgle (avoidKey og preferKey i
    // ruleMarks.js), ikke på eleverne.
    openAgreements: (tab = 'together', highlight = [], returnToRecipe = false) => {
        modalState.agreementsReturnToRecipe = returnToRecipe;
        state.agreementTab = ['separate', 'prefer'].includes(tab) ? tab : 'together';
        state.agreementHighlight = [...highlight].map(id => String(id).trim());
        state.agreementShowNewest = false;
        state.showAgreementsModal = true;
    },

    // Luk alle vinduerne i ModalsRoot på én gang. Bruges, når browserens
    // Tilbage/Frem skifter fane (AppTopbar's onPopState): knappen, et swipe og
    // Alt+← sender intet tryk ind i siden, så vinduet ville ellers blive
    // stående over den nye fane.
    //
    // Aftaler lukkes HER og ikke gennem closeAgreements() i ModalsRoot: kom
    // læreren fra opskriften, åbner den opskriften igen bagefter, og så ville
    // Tilbage ende med opskriften i stedet for den side, læreren bad om.
    closeAll: () => {
        for (const key of Object.keys(modalState)) {
            if (key.startsWith('show')) modalState[key] = false;
        }
        modalState.agreementsReturnToRecipe = false;
        // Samme grund for Ranger-vinduet: opskriften skal ikke åbne igen.
        columnOrderDone = null;
        state.showAgreementsModal = false;
        state.agreementHighlight = [];
    }
};
