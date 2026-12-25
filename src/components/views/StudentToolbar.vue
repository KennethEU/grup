<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { vPopupMenu } from '../../composables/vPopupMenu.js';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { pushUndo, discardLastUndoIfUnchanged, undoAddColumn, undo, redo, canUndo, canRedo } from '../../js/modules/state.js';
import { teacherColumns, orderIdsByRow } from '../../js/modules/students.js';
import { messageName } from '../../js/modules/lookups.js';
import { fewNamesText } from '../../js/modules/nameList.js';
import { fillShortNames, pickShortNameInput, shortNameInputFrom, SHORT_NAME_COLUMN } from '../../js/modules/shortNames.js';
import { validateColumnName } from '../../js/modules/columnActions.js';
import { modalActions } from '../../js/modules/modalState.js';
import * as classActions from '../../js/modules/classActions.js';
import { autoSave, saveAndConfirm } from '../../js/modules/classActions.js';
import { Eye, EyeOff, Zap, Ban, UserPlus, ListPlus, Trash2, ChevronDown, ArrowDownWideNarrow, Columns3, Link2, Handshake, Undo2, Redo2, Shuffle } from 'lucide-vue-next';
import PromptModal from '../PromptModal.vue';
import ShortNameModal from '../ShortNameModal.vue';
import { useCloseOnReadOnly } from '../../composables/useCloseOnReadOnly.js';

const showAddColPrompt = ref(false);
const showAgreementMenu = ref(false);
const agreementMenuRef = ref(null);
const togetherItemRef = ref(null);
const separateItemRef = ref(null);
const preferItemRef = ref(null);

const columns = computed(() =>
    teacherColumns(reactiveState.currentClass?.columns));

const hasSelection = computed(() => {
    return reactiveState.selectedForAction.size >= 2;
});
// Hvor mange der er markeret, står på knappen: "Lav aftale (2)" (422.). En
// markeret elev kan stå uden for skærmen, og så tager næste aftale hende med,
// uden at læreren ser det.
const selectedCount = computed(() => reactiveState.selectedForAction.size);
// Og hvem det er, øverst i menuen under knappen (640., Kenneths ja 25/12 2026):
// i en lang liste står de to elever tit langt fra hinanden. messageName skiller
// to med samme navn ad. Regnes kun, mens menuen er åben.
const selectedNames = computed(() => (showAgreementMenu.value
    ? fewNamesText(orderIdsByRow(classActions.selectedStudentIds(), reactiveState.currentClass?.data).map(messageName))
    : ''));

const agreementCount = computed(() => {
    const cls = reactiveState.currentClass;
    return (cls?.separations?.length || 0) + (cls?.togetherGroups?.length || 0) + (cls?.preferGroups?.length || 0);
});

const hasHiddenColumns = computed(() => {
    return reactiveState.currentClass?.hiddenColumns?.length > 0;
});

function toggleHiddenContent() {
    reactiveState.showHiddenContent = !reactiveState.showHiddenContent;
}

// "Vis:"-kolonnen ligger i reactiveState, så vælgeren skriver direkte dertil
// (StudentTable og gruppekortene læser den samme sted fra).
//
// Valget gemmes med det samme (autoSave skriver det som klassens
// `id_column`, også i hukommelsen). Elevlistens side tegnes forfra efter
// Hjælp eller Import & backup og sætter Vis-kolonnen ud fra klassens
// `id_column`, så et valg, der kun stod på skærmen, ville forsvinde.
// Det sidste valg i "Vis:" er en handling, ikke en kolonne: Kort navn.
// Værdien kan ikke være et kolonnenavn (et tegn, ingen kan skrive).
const SHORT_NAME_ACTION = '\u0000kort-navn';
const hasShortNameColumn = computed(() => columns.value.includes(SHORT_NAME_COLUMN));

function onDisplayColumnChange(e) {
    if (e.target.value === SHORT_NAME_ACTION) {
        // Vælgeren står på den kolonne, der vises, til handlingen har sat en ny.
        e.target.value = reactiveState.displayColumn;
        onShortNames();
        return;
    }
    reactiveState.displayColumn = e.target.value;
    autoSave();
}

// Ranger værdier: "Ensartede" og "Balancér" kan kun arbejde med tal. Har
// læreren et niveau skrevet Lav/Middel/Høj, er det her, hun fortæller
// programmet rækkefølgen. Anden indgang er handlingsknappen på advarslen om
// netop dét (HintsStack). Den er den vigtigste, men den kræver, at fejlen
// allerede er sket.
function onRankValues() {
    modalActions.openColumnOrder('');
}

// Kort navn (Kenneths ønske 13/12 2026): en kolonne med fornavnet, og et
// bogstav fra efternavnet, når to har samme fornavn ("Emil H."). Valget står
// nederst i "Vis:" (ikke som en knap: værktøjslinjen skal kunne stå på én
// række ved 1.024 px, e2e/vaerktoejslinje_bredde.spec.ts). Kilden er
// kolonnen under "Vis:". Trykkes der igen (fx efter nye elever), fyldes kun
// de tomme celler, så lærerens egne rettelser ("Anne Marie") bliver stående.
// Bagefter står "Vis:" på den nye kolonne, så kortene viser de korte navne.
//
// Først et vindue (ShortNameModal) med programmets gæt valgt og en
// forhåndsvisning, så læreren kan vælge en anden kolonne, eller Fornavn og
// Efternavn hver for sig, før noget ændres (Kenneth 13/12 2026).
const shortNameDialog = ref(null);
// Mister fanen låsen til klassen, lukkes "Ny kolonne" og "Kort navn"
// (useCloseOnReadOnly.js).
useCloseOnReadOnly(showAddColPrompt, shortNameDialog);

function shortNameColumns(cls) {
    return teacherColumns(cls.columns).filter(c => c !== SHORT_NAME_COLUMN);
}

function onShortNames() {
    const cls = reactiveState.currentClass;
    if (!cls || !Array.isArray(cls.data) || !Array.isArray(cls.columns)) return;
    const others = shortNameColumns(cls);
    if (!others.length) {
        window.notifyError?.('Elevlisten har ingen kolonner at lave korte navne ud fra.');
        return;
    }
    // Står "Vis:" på noget, der ikke ligner navne (fx et ID-felt eller
    // Køn), gætter pickShortNameInput selv navnekolonnen, og har klassen
    // Fornavn og Efternavn i hver sin kolonne, foreslås de sammen.
    const guess = pickShortNameInput(others, cls.data, reactiveState.displayColumn);
    shortNameDialog.value = {
        columns: others,
        rows: cls.data,
        first: guess?.first || others[0],
        last: guess?.last || '',
        exists: cls.columns.includes(SHORT_NAME_COLUMN),
    };
}

function confirmShortNames({ first, last, overwrite = false }) {
    shortNameDialog.value = null;
    const cls = reactiveState.currentClass;
    if (!cls || !Array.isArray(cls.data) || !Array.isArray(cls.columns)) return;
    const target = SHORT_NAME_COLUMN;
    const input = shortNameInputFrom(shortNameColumns(cls), first, last);
    if (!input) return;
    const exists = cls.columns.includes(target);
    if (exists) {
        pushUndo();
    } else {
        // Lige efter navnekolonnen. Fortryd-billederne får kolonnen med,
        // når cellerne er fyldt (undoAddColumn nedenfor, som ved Kategoriser).
        cls.columns.splice(cls.columns.indexOf(input.after) + 1, 0, target);
    }
    const filled = fillShortNames(cls.data, input.source, target, { overwrite });
    if (!exists) {
        // En elev uden navn får intet kort navn, men skal have cellen som de andre.
        cls.data.forEach(r => { if (r && r[target] === undefined) r[target] = ''; });
        undoAddColumn(target, cls.data);
    } else {
        // Havde alle allerede et kort navn, er intet ændret, og billedet fra
        // pushUndo smides væk igen (557.).
        discardLastUndoIfUnchanged();
    }
    reactiveState.displayColumn = target;
    if (!exists) {
        saveAndConfirm(`Kolonnen "${target}" er lavet ud fra "${input.label}", og gruppekortene viser den nu. `
            + 'Skal en elev hedde noget andet, fx "Anne Marie", så ret elevens celle.');
    } else if (filled > 0) {
        saveAndConfirm(overwrite
            ? `${filled === 1 ? '1 celle' : `${filled} celler`} i "${target}" er lavet forfra ud fra "${input.label}". Du kan fortryde med Ctrl+Z.`
            : `${filled === 1 ? '1 tom celle' : `${filled} tomme celler`} i "${target}" er udfyldt. Dine egne rettelser er ikke rørt.`);
    } else {
        // Intet er ændret i cellerne, men visningskolonnen kan være skiftet.
        autoSave();
        window.notifyInfo?.(`Alle elever har allerede et kort navn. Ret en celle i "${target}", hvis et navn skal være anderledes.`);
    }
}

function onCategorize() {
    modalActions.openCategory();
}

function onSeparate() {
    if (!reactiveState.currentClass) return;
    classActions.handleSeparateAction();
}

// Fanerne i Aftaler, i den rækkefølge de står, og listen hver fane viser.
const TAB_LISTS = [['prefer', 'preferGroups'], ['together', 'togetherGroups'], ['separate', 'separations']];

function openAgreementModal() {
    showAgreementMenu.value = false;
    // Samme fane som sidst, men uden en markering fra en tidligere advarsel.
    // Er den fane tom, og har en anden aftaler, åbnes den første med aftaler.
    // Ellers åbner en klasse med kun Skal sammen på den tomme Gerne-fane.
    const cls = reactiveState.currentClass;
    const count = (key) => (cls?.[key] || []).length;
    let tab = reactiveState.agreementTab;
    const current = TAB_LISTS.find(([name]) => name === tab);
    if (!current || count(current[1]) === 0) {
        tab = TAB_LISTS.find(([, key]) => count(key) > 0)?.[0] || 'prefer';
    }
    modalActions.openAgreements(tab);
}

function toggleAgreementMenu() {
    if (!hasSelection.value) return;
    showAgreementMenu.value = !showAgreementMenu.value;
    // role="menu" lover tastaturbetjening. Fokus skal derfor flytte ind i
    // menuen, ellers står læreren stadig på knappen med en åben menu foran sig.
    if (showAgreementMenu.value) nextTick(() => preferItemRef.value?.focus());
}

// Pil op og ned går rundt mellem de tre menupunkter.
function moveAgreementMenu(step) {
    const items = [preferItemRef, togetherItemRef, separateItemRef];
    const at = items.findIndex(item => item.value === document.activeElement);
    items[(at + step + items.length) % items.length].value?.focus();
}

function chooseAgreement(type) {
    showAgreementMenu.value = false;
    // Menupunktet forsvinder under fingeren, og markøren falder på gulvet.
    // Aftale-vinduet, der åbner bagefter, kan heller ikke rette op på det:
    // det husker knappen, der havde fokus, da det åbnede, og den findes ikke
    // længere. Så Escape ud af vinduet ville også lande på gulvet.
    //
    // "Lav aftale"-knappen kan ikke tage imod: handlingen rydder markeringen,
    // og så er knappen slukket og kan ikke få fokus. "Aftaler" ved siden af
    // kan altid bruges, og den åbner det samme vindue. Så det er den, markøren
    // får, både når vinduet åbner, og når en konflikt gør, at det ikke gør.
    document.getElementById('together-list-btn')?.focus();
    if (type === 'together') {
        classActions.handleTogetherAction();
    } else if (type === 'prefer') {
        // Læreren vælger hovedpersonen i et lille vindue (PreferModal.vue).
        const ids = classActions.selectedStudentIds();
        if (ids.length < 2) { window.notifyInfo?.('Vælg mindst 2 elever.'); return; }
        modalActions.openPreferChoice(ids);
    } else {
        onSeparate();
    }
}

function closeAgreementMenuOnOutsideClick(event) {
    if (agreementMenuRef.value && !agreementMenuRef.value.contains(event.target)) {
        showAgreementMenu.value = false;
    }
}

function closeAgreementMenuOnEscape(event) {
    if (event.key !== 'Escape' || !showAgreementMenu.value) return;
    showAgreementMenu.value = false;
    // Tilbage til knappen, som Escape i en menu skal.
    document.getElementById('create-agreement-btn')?.focus();
}

onMounted(() => {
    document.addEventListener('pointerdown', closeAgreementMenuOnOutsideClick);
    document.addEventListener('keydown', closeAgreementMenuOnEscape);
});

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', closeAgreementMenuOnOutsideClick);
    document.removeEventListener('keydown', closeAgreementMenuOnEscape);
});

function onAddRow() {
    pushUndo();
    const rowId = classActions.handleAddRow();
    // Markøren går til den nye elevs første celle, så læreren kan skrive navnet
    // med det samme. Før blev fokus på knappen, og et mellemrum eller Enter i
    // navnet trykkede "Elev" igen: "Ali Khan" gav tre tomme elever.
    if (rowId == null) return;
    nextTick(() => {
        const row = [...document.querySelectorAll('#table-container tr[data-row-id]')]
            .find(tr => tr.dataset.rowId === String(rowId));
        row?.querySelector('td.cell-data[contenteditable="true"]')?.focus();
    });
}

function onAddCol() {
    showAddColPrompt.value = true;
}

function confirmAddCol(name) {
    showAddColPrompt.value = false;
    if (!name || !reactiveState.currentClass) return;

    const check = validateColumnName(name, reactiveState.currentClass.columns);
    if (!check.ok) {
        if (window.notifyError) window.notifyError(check.error);
        return;
    }

    reactiveState.currentClass.columns.push(check.name);
    reactiveState.currentClass.data.forEach(row => row[check.name] = "");
    // Ikke pushUndo: selve kolonnen kan ikke fortrydes. Men billederne på
    // fortryd-stakken får kolonnen med, så alt før den stadig kan fortrydes
    // (fund 2.11, se undoAddColumn i state.js). Før blev stakken tømt.
    undoAddColumn(check.name, reactiveState.currentClass.data);
    autoSave();
}

// Fortryd og Gentag: samme stak som genvejen (Ctrl+Z / ⌘ Z) i main.js. Så
// behøver læreren ikke kende genvejen, selv om flere beskeder lover, at noget
// kan fortrydes. Knapperne er slukket, når der intet er.
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
const undoKey = isMac ? '⌘ Z' : 'Ctrl Z';
const redoKey = isMac ? '⌘ Shift Z' : 'Ctrl Y';
const undoAvailable = computed(() => canUndo());
const redoAvailable = computed(() => canRedo());

function onUndo() {
    if (undo()) autoSave();
}

function onRedo() {
    if (redo()) autoSave();
}

function onDeleteCol() {
    modalActions.openDeleteColumn();
}

function onColumnLayout() {
    modalActions.openColumnLayout();
}

</script>

<template>
    <div class="settings-panel ribbon">
        <div class="ribbon-content">
            <!-- Zone 1: visning og data -->
            <div class="ribbon-zone">
                <div class="ribbon-group">
                    <!-- "Vis:"-vælgeren, der ligner regel-menuen -->
                    <div class="id-selector-wrapper">
                        <label class="id-drawer-btn" for="id-column-select" title="Vælg hvilken kolonne der skal stå på gruppekortene, fx Navn. Den behøver hverken være unik eller udfyldt. Nederst: lav en kolonne med kun fornavnet.">
                            <span class="id-label">Vis:</span>
                            <span class="id-value">{{ reactiveState.displayColumn }}</span>
                            <ChevronDown :size="14" class="id-chevron" />
                        </label>
                        <select id="id-column-select" class="id-native-select" :value="reactiveState.displayColumn" @change="onDisplayColumnChange">
                            <option v-for="col in columns" :key="col" class="column-option" :value="col">{{ col }}</option>
                            <option disabled value="">──────────</option>
                            <option :value="SHORT_NAME_ACTION">{{ hasShortNameColumn ? '+ Udfyld tomme korte navne' : '+ Lav kort navn (fornavn)' }}</option>
                        </select>
                    </div>

                    <span class="inline-sep"></span>

                    <!-- Kolonneværktøjer og elev-aftaler deler samme ramme. -->
                    <div class="pill-group">
                        <button class="pill-btn" id="cat-btn" @click="onCategorize" title="Opret en ny kategoriseret kolonne ud fra eksisterende data">
                            <Zap :size="13" />
                            <span>Kategoriser</span>
                        </button>
                        <button class="pill-btn" id="rank-btn" @click="onRankValues" title="Giv en tekstkolonne en rækkefølge (fx Lav, Middel, Høj), så Ensartede og Balancér kan bruge den">
                            <ArrowDownWideNarrow :size="13" />
                            <span>Ranger</span>
                        </button>
                        <!-- Eget ikon, så listeknappen ikke ligner handlingen
                             ved siden af. -->
                        <button class="pill-btn" id="together-list-btn" @click="openAgreementModal" title="Vis og administrer alle aftaler">
                            <Handshake :size="13" /><span>Aftaler</span>
                            <span v-if="agreementCount" class="avoid-badge">{{ agreementCount }}</span>
                        </button>
                    </div>
                    <!-- Knappen står altid. Før to elever er markeret, er den slukket (aria-disabled
                         i stedet for disabled, så tooltippen stadig fortæller hvorfor). -->
                    <div ref="agreementMenuRef" class="agreement-action">
                        <button
                            class="ribbon-btn"
                            id="create-agreement-btn"
                            type="button"
                            aria-haspopup="menu"
                            :aria-expanded="showAgreementMenu"
                            :aria-disabled="!hasSelection"
                            :class="{ 'is-inactive': !hasSelection }"
                            @click="toggleAgreementMenu"
                            :title="hasSelection ? 'Lav en aftale for de markerede elever' : 'Markér mindst to elever'"
                        >
                            <Link2 :size="13" />
                            <span>Lav aftale<template v-if="selectedCount"> ({{ selectedCount }})</template></span>
                            <ChevronDown :size="13" :class="{ 'menu-chevron-open': showAgreementMenu }" />
                        </button>
                        <div v-if="showAgreementMenu && hasSelection" class="agreement-menu" v-popup-menu role="menu"
                             @keydown.down.prevent="moveAgreementMenu(1)" @keydown.up.prevent="moveAgreementMenu(-1)">
                            <p class="agreement-menu-names">{{ selectedNames }}</p>
                            <button ref="preferItemRef" class="agreement-menu-btn" type="button" role="menuitem" @click="chooseAgreement('prefer')">
                                <Shuffle :size="15" />
                                <span>
                                    <strong>Gerne med én af</strong>
                                    <small>Helst med en af de andre</small>
                                </span>
                            </button>
                            <button ref="togetherItemRef" class="agreement-menu-btn" type="button" role="menuitem" @click="chooseAgreement('together')">
                                <Link2 :size="15" />
                                <span>
                                    <strong>Skal sammen</strong>
                                    <small>Hold eleverne samlet</small>
                                </span>
                            </button>
                            <button ref="separateItemRef" class="agreement-menu-btn agreement-menu-btn--conflict" type="button" role="menuitem" @click="chooseAgreement('separate')">
                                <Ban :size="15" />
                                <span>
                                    <strong>Undgå hinanden</strong>
                                    <small>Hold eleverne adskilt</small>
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Zone 2: rækker og kolonner -->
            <div class="ribbon-zone actions-zone">
                <div class="ribbon-group">
                    <!-- Fortryd/Gentag. aria-disabled frem for disabled (som "Lav aftale"),
                         så tooltippen stadig siger, hvorfor knappen er slukket. -->
                    <div class="pill-group">
                        <button class="pill-btn" id="undo-btn" type="button"
                                :aria-disabled="!undoAvailable" :class="{ 'is-inactive': !undoAvailable }"
                                @click="onUndo"
                                :title="undoAvailable ? `Fortryd den seneste ændring i elevlisten (${undoKey})` : 'Der er intet at fortryde'">
                            <Undo2 :size="13" />
                            <span>Fortryd</span>
                        </button>
                        <button class="pill-btn" id="redo-btn" type="button"
                                :aria-disabled="!redoAvailable" :class="{ 'is-inactive': !redoAvailable }"
                                @click="onRedo"
                                :title="redoAvailable ? `Gentag det, du lige fortrød (${redoKey})` : 'Der er intet at gentage'">
                            <Redo2 :size="13" />
                            <span>Gentag</span>
                        </button>
                    </div>

                    <!-- Elev + Kolonne: én pillegruppe (begge tilføjer noget) -->
                    <div class="pill-group">
                        <button class="pill-btn" id="add-row-btn" @click="onAddRow" title="Tilføj en ny tom elev øverst i listen">
                            <UserPlus :size="13" />
                            <span>Elev</span>
                        </button>
                        <button class="pill-btn" id="add-col-btn" @click="onAddCol" title="Tilføj en ny kolonne til elevlisten">
                            <ListPlus :size="13" />
                            <span>Kolonne</span>
                        </button>
                        <button class="pill-btn" id="col-layout-btn" @click="onColumnLayout" title="Bestem hvilken rækkefølge kolonnerne står i. Rækkefølgen følger med til Excel">
                            <Columns3 :size="13" />
                            <span>Flyt</span>
                        </button>
                    </div>

                    <!-- Slet: står alene, fordi den sletter -->
                    <button class="ribbon-btn danger" id="del-col-btn" @click="onDeleteCol" title="Slet en kolonne fra elevlisten">
                        <Trash2 :size="13" />
                        <span>Slet kolonne</span>
                    </button>

                    <!-- Vis/skjul skjulte kolonner, kun når der er nogen -->
                    <Transition name="pill-fade">
                        <button v-if="hasHiddenColumns" class="ribbon-btn" @click="toggleHiddenContent" :title="reactiveState.showHiddenContent ? 'Skjul kolonneindhold igen' : 'Vis skjult kolonneindhold'">
                            <EyeOff v-if="reactiveState.showHiddenContent" :size="13" />
                            <Eye v-else :size="13" />
                            <span>{{ reactiveState.showHiddenContent ? 'Skjul' : 'Vis skjult' }}</span>
                        </button>
                    </Transition>
                </div>
            </div>
        </div>
    </div>

    <!-- Vinduer -->
    <PromptModal
      v-if="showAddColPrompt"
      title="Ny kolonne"
      placeholder="Navn på kolonne"
      confirm-text="Opret"
      @confirm="confirmAddCol"
      @cancel="showAddColPrompt = false"
    />
    <ShortNameModal
      v-if="shortNameDialog"
      :columns="shortNameDialog.columns"
      :rows="shortNameDialog.rows"
      :target="SHORT_NAME_COLUMN"
      :initial-first="shortNameDialog.first"
      :initial-last="shortNameDialog.last"
      :exists="shortNameDialog.exists"
      @confirm="confirmShortNames"
      @cancel="shortNameDialog = null"
    />
</template>

<style scoped>
/* === Båndet over elevlisten === */
.settings-panel {
    display: flex;
    align-items: center;
    padding: 0;
    margin: 0;
    min-block-size: 44px;
    background: transparent;
    inline-size: 100%;
}

.ribbon-content {
    display: flex;
    justify-content: space-between;
    align-items: center;
    inline-size: 100%;
    max-inline-size: 1400px;
    margin: 0 auto;
    padding: 0;
}

.ribbon-zone {
    padding: 2px 0;
    display: flex;
    justify-content: center;
    align-items: center;
    flex-shrink: 0;
}

.ribbon-group {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 8px;
}

/* Skillestreg */
.inline-sep {
    inline-size: 1px;
    block-size: 16px;
    background: var(--border-subtle);
    margin: 0 4px;
    opacity: 0.3;
}

/* === Pillegruppe (knapper, der hører sammen) === */
.pill-group {
    display: flex;
    align-items: center;
    background: var(--bg-pill);
    border: 1px solid var(--border-subtle);
    border-radius: 100px;
    padding: 2px;
    block-size: 32px;
    box-sizing: border-box;
    gap: 2px;
}

/* === "Vis:"-vælgeren, der ligner regel-menuen === */
.id-selector-wrapper {
    position: relative;
    display: inline-flex;
}

.id-drawer-btn {
    block-size: 30px;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    background: var(--bg-pill);
    border: 1px solid var(--border-subtle);
    border-radius: 100px;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.02em;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.25s;
    transition-timing-function: cubic-bezier(0.25, 0.8, 0.25, 1);
}

.id-drawer-btn:hover {
    background: var(--bg-surface-hover);
    border-color: var(--border-strong);
    color: var(--text-main);
}

/* Selve vælgeren er usynlig (opacity 0), så dens egen fokusramme ses heller
   ikke. Tastaturfokus på den lægger derfor rammen om den synlige pille. */
.id-selector-wrapper:has(.id-native-select:focus-visible) .id-drawer-btn {
    outline: 2px solid var(--primary);
    outline-offset: 1px;
}

.id-label {
    color: var(--text-muted);
}

.id-value {
    color: var(--text-main);
    font-weight: 800;
}

.id-chevron {
    color: var(--text-muted);
    opacity: 0.6;
}

/* Den skjulte native select ligger oven på teksten, til klik og tilgængelighed */
.id-native-select {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    opacity: 0;
    cursor: pointer;
    font-size: 13px;
}

/* === Knapperne i en pillegruppe === */
.pill-btn {
    flex: 1;
    block-size: 100%;
    padding: 0 14px;
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    border-radius: 100px;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
    transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
    white-space: nowrap;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
}

.pill-btn:hover {
    color: var(--text-main);
    background: var(--surface-tint-hover);
}

/* === Knapper, der står alene === */
.ribbon-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 14px;
    block-size: 32px;
    border: 1px solid transparent;
    border-radius: 100px;
    background: transparent;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
    transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
    white-space: nowrap;
}

.ribbon-btn:hover {
    color: var(--text-main);
    background: var(--bg-surface-hover);
    border-color: var(--border-medium);
}

.agreement-action .ribbon-btn.is-inactive,
.pill-btn.is-inactive {
    opacity: 0.45;
    cursor: not-allowed;
}

/* En slukket Fortryd/Gentag skal ikke lyse op, som om den kunne trykkes */
.pill-btn.is-inactive:hover {
    color: var(--text-muted);
    background: transparent;
}
.agreement-action {
    position: relative;
}

.agreement-menu {
    position: absolute;
    inset-block-start: calc(100% + 8px);
    inset-inline-start: 0;
    z-index: 20;
    min-inline-size: 224px;
    padding-block: 6px;
    padding-inline: 6px;
    background: var(--bg-surface, oklch(1 0 0));
    border: 1px solid var(--border-medium);
    border-radius: var(--radius-md, 12px);
    box-shadow: var(--shadow-float, 0 8px 24px oklch(0 0 0 / 12%));
}

/* Hvem aftalen gælder. Et langt navn brydes, så menuen ikke bliver bredere. */
.agreement-menu-names {
    max-inline-size: 260px;
    margin: 0;
    padding-block: 6px 8px;
    padding-inline: 10px;
    border-block-end: 1px solid var(--border-medium);
    margin-block-end: 6px;
    color: var(--text-main);
    font-size: 12px;
    line-height: 1.4;
    overflow-wrap: anywhere;
}

.agreement-menu-btn {
    display: flex;
    align-items: center;
    inline-size: 100%;
    min-block-size: 44px;
    gap: 10px;
    padding-block: 8px;
    padding-inline: 10px;
    border: 0;
    border-radius: var(--radius-sm, 6px);
    background: transparent;
    color: var(--text-main);
    text-align: start;
    cursor: pointer;
}

.agreement-menu-btn:hover,
.agreement-menu-btn:focus-visible {
    background: var(--bg-surface-hover);
}

.agreement-menu-btn span {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
}

.agreement-menu-btn strong {
    font-size: 11px;
    font-weight: 700;
}

.agreement-menu-btn small {
    color: var(--text-muted);
    font-size: 10px;
}

.agreement-menu-btn--conflict {
    color: var(--color-warning);
}

.agreement-menu-btn--conflict small {
    color: var(--color-warning);
}

.menu-chevron-open {
    transform: rotate(180deg);
}

/* Fare-farve */
.ribbon-btn.danger {
    color: var(--color-error);
    border-color: var(--color-error-border);
    background: var(--color-error-bg);
}

.ribbon-btn.danger:hover {
    background: var(--color-error-hover);
}

/* === Overgang for knapper, der kommer og går === */
.pill-fade-enter-active,
.pill-fade-leave-active {
    transition: opacity 0.2s, transform 0.2s;
}

.pill-fade-enter-from,
.pill-fade-leave-to {
    opacity: 0;
    transform: scale(0.9);
}

/* === Tælleren på Aftaler === */
.avoid-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 16px;
    block-size: 16px;
    padding: 0 4px;
    border-radius: 9999px;
    background: var(--color-warning-light, oklch(0.80 0.16 75 / 15%));
    color: var(--color-warning, oklch(0.65 0.16 75));
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
}

/* === Smalle vinduer === */
@media (max-width: 1000px) {
    .ribbon-content {
        flex-direction: column;
        align-items: center;
        gap: 12px;
    }
}

/* Telefon: rækkerne er bredere end skærmen. Centreret ville den første blive
   skåret af i venstre kant, hvor man ikke kan rulle hen. Derfor brydes
   knapperne over på flere linjer fra venstre. */
@media (max-width: 700px) {
    .ribbon-content { align-items: stretch; gap: 4px; }
    .ribbon-zone { justify-content: flex-start; flex-shrink: 1; min-inline-size: 0; }
    .ribbon-group { flex-wrap: wrap; row-gap: 4px; }
}

/* Den kompakte 32 px form er en visuel størrelse. På touch-enheder skal
   markeringshandlingen stadig kunne rammes med mindst 44 px. */
@media (pointer: coarse) {
    #create-agreement-btn {
        min-block-size: 44px;
    }
}

/* ---------- Den rolige værktøjslinje ----------
   Ingen piller med baggrund og ramme: knapperne er stille tekst med ikon.
   Reglerne stod før i elevliste.css under html.grup (0,n,1). Her står
   `.students-header-sticky .settings-panel` foran, så de bliver (0,n+1,0)
   og vinder både over komponentens egne regler ovenfor og over rolig-temaets
   html[data-theme="rolig"]-regler (fx .pill-btn:not(.active):hover, 0,4,1),
   uden !important. .students-header-sticky ligger i StudentsTab.vue, der
   også sætter bjælkens luft til siderne. */
.students-header-sticky .settings-panel { min-block-size: 48px; }
/* Ingen største bredde: bjælken flugter med tabellen under den */
.students-header-sticky .settings-panel .ribbon-content {
    max-inline-size: none;
    margin-inline: 0;
    /* Bryd hellere end at skære af. Zonerne kan ikke skrumpe, og bjælken har
       ingen rulning, så knapperne kunne ellers havne uden for vinduet. Højre
       zone rykker ned på en række for sig, venstrestillet under "VIS:", når
       den ikke kan være der. */
    flex-wrap: wrap;
    column-gap: 16px;
}
.students-header-sticky .settings-panel .ribbon-group { gap: 2px; }
.students-header-sticky .settings-panel .pill-group {
    background: transparent;
    border: 0;
    border-radius: 0;
    padding: 0;
    gap: 2px;
    block-size: auto;
}
.students-header-sticky .settings-panel .pill-btn,
.students-header-sticky .settings-panel .ribbon-btn,
.students-header-sticky .settings-panel .id-drawer-btn {
    /* 36 px / radius 8: samme højde som knapperne i bjælken og vinduerne */
    block-size: 36px;
    padding-inline: 10px;
    background: transparent;
    border: 0;
    border-radius: var(--radius-md);
    color: var(--ink-2);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0;
    /* Ingen glidende overgange: tekstknapper skal bare skifte farve */
    transition: none;
}
.students-header-sticky .settings-panel .pill-btn:hover,
.students-header-sticky .settings-panel .ribbon-btn:hover,
.students-header-sticky .settings-panel .id-drawer-btn:hover {
    background: var(--paper-3);
    color: var(--ink);
    border-color: transparent;
}
.students-header-sticky .settings-panel .id-label {
    font: 500 10px var(--mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-3);
}
.students-header-sticky .settings-panel .id-value {
    color: var(--ink);
    font-weight: 600;
    /* Et langt kolonnenavn skubber ellers resten af bjælken ned på en ny
       række. Hele navnet står i listen, når vælgeren åbnes. */
    max-inline-size: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.students-header-sticky .settings-panel .id-chevron { color: var(--ink-4); opacity: 1; }
.students-header-sticky .settings-panel .inline-sep { background: var(--rule-2); opacity: 1; margin-inline: 8px; }
/* Under 1.200 px rykker knapperne tættere (10 → 6 px luft), så hele bjælken
   kan være på én række ved 1.024 px med "Aftaler N" og "Vis skjult".
   StudentsTab.vue flytter kanten med (22 → 26 px). */
@media (max-width: 1199px) {
    .students-header-sticky .settings-panel .pill-btn,
    .students-header-sticky .settings-panel .ribbon-btn,
    .students-header-sticky .settings-panel .id-drawer-btn { padding-inline: 6px; }
}
/* Slet: stille tekst, rød først når musen er over. Destruktivt står sidst */
.students-header-sticky .settings-panel .ribbon-btn.danger {
    background: transparent;
    border: 0;
    color: var(--ink-3);
}
.students-header-sticky .settings-panel .ribbon-btn.danger:hover {
    background: oklch(var(--color-error-lch) / 8%);
    color: var(--color-error);
}
/* Aftale-mærket: et tal, ikke en farveflade */
.students-header-sticky .settings-panel .avoid-badge {
    background: transparent;
    color: var(--ink-3);
    font: 500 11px var(--mono);
    min-inline-size: 0;
    padding-inline: 2px;
}
</style>
