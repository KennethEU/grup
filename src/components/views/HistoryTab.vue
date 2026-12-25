<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { getHistory } from '../../js/modules/storage.js';
import { HISTORY_PREFIX } from '../../js/modules/storageKeys.js';
import { deleteSession, deleteSessions, restoreSession, renameSession } from '../../js/modules/history.js';
import { modalActions, modalState } from '../../js/modules/modalState.js';
import { UI_NAMES } from '../../js/modules/page.js';
import { topicText } from '../../js/modules/classShape.js';
import { retryFailedSave } from '../../js/modules/classActions.js';

import { FolderOpen, Eye, Pencil, RefreshCw, Trash2 } from 'lucide-vue-next';
import ConfirmModal from '../ConfirmModal.vue';
import PromptModal from '../PromptModal.vue';
import { useCloseOnReadOnly } from '../../composables/useCloseOnReadOnly.js';
import { onDeferredFlush } from '../../js/modules/classLock.js';

// Tilstand for de tre vinduer
const showRestoreConfirm = ref(false);
const restoreTarget = ref(null);
const showDeleteConfirm = ref(false);
const deleteTarget = ref(null);
// Rækkernes slet-knapper efter sessionens id, så fokus kan sættes på den
// række, der rykker op, når en session er slettet (se confirmDelete).
const deleteButtons = new Map();
// Selve listen (tabellen eller "Ingen gemte sessioner"). Fokus lander dér,
// når den sidste session er slettet.
const listRef = ref(null);
const showRenamePrompt = ref(false);
const renameTargetSession = ref(null);

const historyVersion = ref(0);

const historyDataReactive = computed(() => {
    // At læse historyVersion.value gør, at denne computed genberegnes, hver
    // gang tælleren øges. Værdien bruges ikke til andet. Det er alene en måde
    // at få Vue til at lytte.
    void historyVersion.value;
    if (!reactiveState.currentClass) return [];
    return getHistory();
});

const sortedHistoryReactive = computed(() => {
    // Nyeste først. En ulæselig dato giver `NaN` i sammenligningen, og så er
    // sorteringen ikke længere en sortering. Datoløse sessioner lægger sig
    // derfor nederst.
    const timeOf = (s) => {
        const t = new Date(s.date).getTime();
        return Number.isNaN(t) ? -Infinity : t;
    };
    return [...historyDataReactive.value].sort((a, b) => timeOf(b) - timeOf(a));
});

// Læs listen igen efter en ændring her i fanen (omdøb, slet).
function updateHistory() {
    historyVersion.value++;
}

// Læs listen igen, når en ANDEN fane har ændret klassens sessioner (gemt,
// omdøbt, slettet). Browseren sender kun `storage` til de andre faner, ikke
// til den, der skrev. Uden lytteren stod listen her uændret, til læreren
// skiftede fane, og "Gendan" på en session, der var slettet i den anden
// fane, gav bare "Kunne ikke hente session data!". `e.key` er null, når
// den anden fane har tømt hele lageret.
async function onForeignStorage(e) {
    const filename = reactiveState.currentClass?.filename;
    if (!filename) return;
    if (e.key !== null && e.key !== `${HISTORY_PREFIX}${filename}`) return;
    updateHistory();
    // Er sessionen bag et åbent vindue (Gendan, Slet, Omdøb, Forhåndsvisning)
    // slettet i den anden fane, lukkes vinduet. Ellers stod det klar til en
    // handling på noget, der ikke længere findes.
    const byId = new Map(sortedHistoryReactive.value.map(s => [s.id, s]));
    let closed = false;
    if (showRestoreConfirm.value && !byId.has(restoreTarget.value)) {
        showRestoreConfirm.value = false;
        restoreTarget.value = null;
        closed = true;
    }
    if (showDeleteConfirm.value && !byId.has(deleteTarget.value?.id)) {
        showDeleteConfirm.value = false;
        deleteTarget.value = null;
        closed = true;
    }
    if (showRenamePrompt.value && !byId.has(renameTargetSession.value?.id)) {
        showRenamePrompt.value = false;
        renameTargetSession.value = null;
        closed = true;
    }
    // Forhåndsvisningen har sessionen i hukommelsen, men "Gendan denne
    // session" henter den igen fra lageret og gav "Kunne ikke hente session
    // data!" (246. gennemsyn).
    if (modalState.showPreviewSession && !byId.has(modalState.previewSessionId)) {
        modalActions.closePreviewSession();
        closed = true;
    }
    // "Slet de valgte": er ingen af de valgte tilbage, er der intet at
    // bekræfte. Før stod der "Vil du slette 0 sessioner permanent ( og
    // undefined)?". Er nogle tilbage, følger tallet og navnene med, og det
    // er dem, der slettes.
    if (showBulkConfirm.value && selectedSessions.value.length === 0) {
        showBulkConfirm.value = false;
        closed = true;
    }
    // En session, der er omdøbt i den anden fane, skal stå med sit nye navn
    // i Slet-vinduet. Vinduerne holder rækkens objekt, ikke et opslag.
    if (deleteTarget.value && byId.has(deleteTarget.value.id)) {
        deleteTarget.value = byId.get(deleteTarget.value.id);
    }
    if (renameTargetSession.value && byId.has(renameTargetSession.value.id)) {
        renameTargetSession.value = byId.get(renameTargetSession.value.id);
    }
    // Vinduet giver fokus tilbage til knappen, der åbnede det. Den forsvandt
    // med rækken, og så stod fokus på <body>. Listen selv tager over.
    if (!closed) return;
    await nextTick();
    const active = document.activeElement;
    if (!active || active === document.body) listRef.value?.focus();
}
// Har fanen lige hængt, venter et gem på låseoversigten (deferWrite i
// classLock.js). Listen læses forfra, når køen er skrevet eller droppet, fordi
// en anden fane har taget klassen.
let stopFlushListen = null;
onMounted(() => {
    window.addEventListener('storage', onForeignStorage);
    stopFlushListen = onDeferredFlush(() => updateHistory());
});
onUnmounted(() => {
    window.removeEventListener('storage', onForeignStorage);
    stopFlushListen?.();
});

// ─── Slet de valgte (forslag 242, Kenneths ja 5/12 2026) ────────────────────
// Et flueben pr. session og én knap med én samlet bekræftelse. Det er til
// oprydning, fx når lagerpladsen er fuld, og der ligger 40 gamle sessioner.
const selectedIds = ref(new Set());
// Kun de valgte, der stadig står i listen. Listen kan ændre sig bag fanen
// (en anden klasse, en gendannet backup, den anden fane), og så skal et
// gammelt valg ikke slette noget, læreren ikke kan se.
const selectedSessions = computed(() =>
    sortedHistoryReactive.value.filter(s => selectedIds.value.has(s.id)));
const allSelected = computed(() => sortedHistoryReactive.value.length > 0
    && selectedSessions.value.length === sortedHistoryReactive.value.length);
const someSelected = computed(() => selectedSessions.value.length > 0 && !allSelected.value);
// Et nyt sæt hver gang, så Vue ser ændringen.
function toggleSelected(id, on) {
    const next = new Set(selectedIds.value);
    if (on) next.add(id); else next.delete(id);
    selectedIds.value = next;
}
function toggleAll(on) {
    selectedIds.value = on ? new Set(sortedHistoryReactive.value.map(s => s.id)) : new Set();
}
// "Vælg alle sessioner" i overskriftsrækken. Fokus lander dér efter Fravælg.
const selectAllBox = ref(null);
// Fravælg skjuler bjælken og dermed også sig selv, mens den har fokus. Så
// flytter browseren fokus til <body>, og med tastatur eller skærmlæser
// begynder læreren forfra øverst på siden. Fokus flyttes derfor til
// "Vælg alle sessioner", som er det næste i tabulatorrækkefølgen.
async function clearSelection() {
    toggleAll(false);
    await nextTick();
    selectAllBox.value?.focus();
}
// En anden klasse har sine egne sessioner: valget følger ikke med.
watch(() => reactiveState.currentClass?.filename, () => { selectedIds.value = new Set(); });

const showBulkConfirm = ref(false);
// Mister fanen låsen til klassen, lukkes Historiks fire vinduer
// (useCloseOnReadOnly.js).
useCloseOnReadOnly(showRestoreConfirm, showDeleteConfirm, showBulkConfirm, showRenamePrompt);
// Bekræftelsen nævner de valgte ved navn (forslag 247), fordi vinduet dækker
// listen: læreren skal kunne se, hvad der slettes, uden at lukke det.
// Højst tre navne, i listens rækkefølge; resten bliver "og 5 til".
const BULK_NAMES_SHOWN = 3;
const bulkMessage = computed(() => {
    const list = selectedSessions.value;
    // Vinduet lukkes, når ingen af de valgte er tilbage (onForeignStorage).
    // Indtil da må teksten ikke sige "( og undefined)".
    if (list.length === 0) return '';
    if (list.length === 1) return `Vil du slette sessionen "${sessionLabel(list[0])}" permanent? Den kan ikke hentes tilbage.`;
    const names = list.slice(0, BULK_NAMES_SHOWN).map(s => `"${sessionLabel(s)}"`);
    const rest = list.length - names.length;
    const named = rest > 0
        ? `${names.join(', ')} og ${rest} til`
        : `${names.slice(0, -1).join(', ')} og ${names[names.length - 1]}`;
    return `Vil du slette ${list.length} sessioner permanent (${named})? De kan ikke hentes tilbage.`;
});
const bulkButton = ref(null);

async function confirmBulkDelete() {
    showBulkConfirm.value = false;
    const ids = selectedSessions.value.map(s => s.id);
    if (!ids.length) return;
    // Pladsen i listen for den øverste af de valgte: fokus skal derhen bagefter.
    const index = sortedHistoryReactive.value.findIndex(s => ids.includes(s.id));
    if (deleteSessions(ids) === false) {
        window.notifyError?.(
            'Kunne ikke slette sessionerne, fordi browserens lagerplads er fuld. ' +
            'Prøv at slette en gammel klasse først.'
        );
        updateHistory();
        await nextTick();
        bulkButton.value?.focus();
        return;
    }
    selectedIds.value = new Set();
    updateHistory();
    // Sletningen gav plads: gem det, der ikke kunne gemmes (retryFailedSave).
    retryFailedSave();
    // Fokus som ved én sletning: den række, der nu står på den øverste
    // slettede plads, ellers den nederste, ellers listen selv.
    await nextTick();
    const rows = sortedHistoryReactive.value;
    const next = rows.length ? rows[Math.min(Math.max(index, 0), rows.length - 1)] : null;
    const target = (next && deleteButtons.get(next.id)) || listRef.value;
    target?.focus();
}

// Datoen kan være ulæselig: `storage.saveHistory()` beholder bevidst en
// session med en dato, den ikke kan tolke (en ulæselig dato er ikke det samme
// som "for gammel"), og en importeret backup kan bære en med ind. Så skal
// tabellen ikke skrive "Invalid Date" ud til læreren.
function isValidDate(dateStr) {
    const d = new Date(dateStr);
    return Number.isNaN(d.getTime()) ? null : d;
}

// Ét formateringsobjekt pr. slags i stedet for et nyt ved hver række og hver
// gentegning. Samme tekst som toLocaleDateString/-TimeString med de samme valg.
const DATE_FORMAT = new Intl.DateTimeFormat('da-DK', { day: 'numeric', month: 'short' });
const TIME_FORMAT = new Intl.DateTimeFormat('da-DK', { hour: '2-digit', minute: '2-digit' });

function formatDate(dateStr) {
    const d = isValidDate(dateStr);
    return d ? DATE_FORMAT.format(d) : '—';
}

function formatTime(dateStr) {
    const d = isValidDate(dateStr);
    return d ? TIME_FORMAT.format(d) : '—';
}

// Sessionens navn, som det kan vises. Navnet er lærerens tekst, men en
// håndrettet backup kan bære et tal, et objekt eller ingenting ind, og så
// skal der ikke stå "[object Object]". Kun visningen renses. Det gemte rører
// vi ikke, før læreren selv omdøber.
function sessionLabel(session) {
    return topicText(session?.name).trim() || 'Uden navn';
}

// Antal grupper i sessionens oversigt. Et tal (eller tal som tekst) vises;
// alt andet bliver 0, som når feltet mangler.
function groupCount(session) {
    const n = Number(session?.stats?.groupCount);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function typeLabel(type) {
    // Lærerens eget ord: stamgrupper og matrixgrupper (ikke "Stam"/"Runde 1")
    return type === 'WITH_MATRIX' ? 'Stamgrupper + matrixgrupper' : 'Stamgrupper';
}

function isMatrix(type) {
    return type === 'WITH_MATRIX';
}

function onPreview(sessionId) {
    modalActions.openPreviewSession(sessionId);
}

function onRestore(sessionId) {
    restoreTarget.value = sessionId;
    showRestoreConfirm.value = true;
}

// Sessionen nævnes ved navn, som i Slet: vinduet dækker listen, og sessioner
// fra samme dag ligner hinanden ("1. oktober" og "1. oktober (2)").
const restoreMessage = computed(() => {
    const session = sortedHistoryReactive.value.find(s => s.id === restoreTarget.value);
    const question = session ? `Vil du gendanne "${sessionLabel(session)}"? ` : '';
    // Uden grupper på skærmen er der intet at overskrive og intet at hente
    // tilbage (pushRun i runHistory.js lægger så heller intet i menuen).
    const hasGroups = !!(reactiveState.storedStandardGroups?.length || reactiveState.storedMatrixGroups?.length);
    if (!hasGroups) return `${question}Grupperne kommer frem på Grupper-fanen. Din elevliste bliver ikke ændret.`;
    return question
        + 'Det vil overskrive dine nuværende grupper (men ikke din elevliste). '
        + `Den fordeling, du står med nu, bliver lagt øverst i menuen "${UI_NAMES.runHistory}" `
        + 'nederst på Grupper-fanen, så du kan hente den tilbage.';
});

function confirmRestore() {
    const id = restoreTarget.value;
    showRestoreConfirm.value = false;
    restoreTarget.value = null;
    if (!id) return;
    // restoreSession skifter selv til gruppe-fanen, når det lykkes, ligesom
    // i PreviewSessionModal. En session, der ikke kunne hentes frem, skal ikke
    // sende læreren væk fra Historik efter fejlbeskeden.
    restoreSession(id);
}

function onRename(session) {
    renameTargetSession.value = session;
    showRenamePrompt.value = true;
}

function confirmRename(newName) {
    const session = renameTargetSession.value;
    showRenamePrompt.value = false;
    renameTargetSession.value = null;
    if (!session || !newName || newName === topicText(session.name)) return;
    // En afvist skrivning (fuld lagerplads) må ikke se ud som en succes: uden
    // beskeden stod det nye navn i tabellen, indtil siden blev genindlæst.
    const result = renameSession(session.id, newName);
    if (result === false) {
        window.notifyError?.(
            'Kunne ikke gemme det nye navn, fordi browserens lagerplads er fuld. ' +
            'Slet en gammel session eller klasse og prøv igen.'
        );
    } else if (result === 'expired') {
        // Sessionen var over 90 dage gammel og er luget ud (renameSession).
        window.notifyInfo?.(
            `Sessionen "${sessionLabel(session)}" er over 90 dage gammel og er derfor slettet. ` +
            'grup.dk gemmer ikke sessioner længere end 90 dage.'
        );
    }
    updateHistory();
}

function onDelete(session) {
    deleteTarget.value = session;
    showDeleteConfirm.value = true;
}

// Bekræftelsen nævner sessionen ved navn. Vinduet dækker listen, så læreren
// kan ikke se, hvilken række hun har trykket på.
const deleteMessage = computed(() => deleteTarget.value
    ? `Vil du slette sessionen "${sessionLabel(deleteTarget.value)}" permanent? Den kan ikke hentes tilbage.`
    : '');

async function confirmDelete() {
    const id = deleteTarget.value?.id;
    showDeleteConfirm.value = false;
    deleteTarget.value = null;
    if (!id) return;
    // Rækkens plads i listen, før den slettes: fokus skal derhen bagefter.
    const index = sortedHistoryReactive.value.findIndex(s => s.id === id);
    if (deleteSession(id) === false) {
        window.notifyError?.(
            'Kunne ikke slette sessionen, fordi browserens lagerplads er fuld. ' +
            'Prøv at slette en gammel klasse først.'
        );
    } else {
        // Sletningen gav plads: gem det, der ikke kunne gemmes (retryFailedSave).
        retryFailedSave();
    }
    updateHistory();
    // Fokus. Vinduet giver fokus tilbage til slet-knappen, men den forsvinder
    // med rækken, og så ville fokus stå på <body>, og læreren ville starte
    // forfra øverst på siden. Derfor får den række, der rykker op på pladsen
    // (eller den sidste, hvis det var den nederste), fokus på sin slet-knap.
    // Er listen tom, får listen selv fokus. Kunne sessionen ikke slettes, står
    // rækken der stadig, og den får fokus igen.
    await nextTick();
    const rows = sortedHistoryReactive.value;
    const next = rows.length ? rows[Math.min(Math.max(index, 0), rows.length - 1)] : null;
    const target = (next && deleteButtons.get(next.id)) || listRef.value;
    target?.focus();
}
</script>

<template>
    <div id="tab-history" class="tab-content">
        <div class="history-wrapper">
            <!-- Bjælken ses kun, når mindst én session er valgt. Antallet står
                 i knappen, så læreren kan se, hvor meget hun sletter.
                 Pladsen holdes, så længe der er sessioner (visibility, ikke
                 v-if): ellers rykkede hele listen én række ned ved det første
                 flueben, og lærerens næste klik ramte rækken over den, hun
                 sigtede på (195. gennemsyn). Skjult med visibility kan
                 bjælken hverken ses, fokuseres eller læses op. -->
            <div v-if="sortedHistoryReactive.length" class="history-top">
                <!-- Uden valg står grænserne på bjælkens plads. Sessionerne
                     slettes af sig selv, og før stod det kun på Privatliv, så
                     en lærer kunne tro, at de lå her hele skoleåret (605.). -->
                <p v-if="!selectedSessions.length" class="history-limits">
                    Historik gemmer højst 50 sessioner pr. klasse og sletter dem efter 90 dage.
                </p>
                <div class="history-bulk"
                     :class="{ 'is-idle': !selectedSessions.length }"
                     role="group"
                     aria-label="De valgte sessioner">
                    <span class="history-bulk__count">{{ selectedSessions.length }} valgt</span>
                    <button type="button" class="history-bulk__clear" @click="clearSelection">Fravælg</button>
                    <button ref="bulkButton" type="button" class="history-bulk__delete" @click="showBulkConfirm = true">
                        <Trash2 :size="14" />
                        Slet de valgte ({{ selectedSessions.length }})
                    </button>
                </div>
            </div>
            <!-- Tabellen er bygget af div'er (flex-kolonner), så rollerne skal
                 sættes i hånden. Ellers læser en skærmlæser først seks
                 overskrifter og derefter en strøm af værdier, uden at nogen af
                 delene hører sammen. Rollen sættes kun, når der er rækker: en
                 tom tabel med en forklarende tekst indeni er ikke en tabel. -->
            <div id="history-list-view"
                 ref="listRef"
                 tabindex="-1"
                 class="table-container"
                 :role="sortedHistoryReactive.length ? 'table' : null"
                 :aria-label="sortedHistoryReactive.length ? 'Gemte sessioner' : null">
                <div v-if="sortedHistoryReactive.length === 0" class="empty-state">
                    <FolderOpen :size="48" />
                    <strong>Ingen gemte sessioner</strong>
                    <span>Når du har dannet grupper, kan du gemme dem her ved at klikke på <strong>Gem</strong> nederst på Grupper-fanen. De slettes af sig selv efter 90 dage.</span>
                </div>
                <template v-else>
                    <div class="history-header" role="row">
                        <div class="col-select" role="columnheader">
                            <input ref="selectAllBox"
                                   type="checkbox"
                                   class="history-check"
                                   aria-label="Vælg alle sessioner"
                                   :checked="allSelected"
                                   :indeterminate="someSelected"
                                   @change="toggleAll($event.target.checked)">
                        </div>
                        <div class="col-date" role="columnheader">Dato</div>
                        <div class="col-time" role="columnheader">Tid</div>
                        <div class="col-name" role="columnheader">Navn</div>
                        <div class="col-type" role="columnheader">Type</div>
                        <div class="col-count" role="columnheader">Grupper</div>
                        <div class="col-actions" role="columnheader">Handling</div>
                    </div>

                    <TransitionGroup name="history-list" tag="div" role="rowgroup">
                        <div v-for="s in sortedHistoryReactive"
                             :key="s.id"
                             class="history-item-row"
                             role="row"
                             :class="{ 'is-selected': selectedIds.has(s.id) }">
                            <div class="col-select" role="cell">
                                <input type="checkbox"
                                       class="history-check"
                                       :aria-label="`Vælg ${sessionLabel(s)}`"
                                       :checked="selectedIds.has(s.id)"
                                       @change="toggleSelected(s.id, $event.target.checked)">
                            </div>
                            <div class="col-date cell-date" role="cell">{{ formatDate(s.date) }}</div>
                            <div class="col-time cell-time" role="cell">{{ formatTime(s.date) }}</div>
                            <div class="col-name cell-name" role="cell">{{ sessionLabel(s) }}</div>
                            <div class="col-type cell-type" role="cell" :class="{ 'is-matrix': isMatrix(s.type) }">{{ typeLabel(s.type) }}</div>
                            <div class="col-count cell-count" role="cell">{{ groupCount(s) }}</div>
                            <div class="col-actions cell-actions" role="cell">
                                <!-- Sessionens navn hører med i aria-label: uden det hører
                                     en skærmlæser bare "Omdøb session" tolv gange i træk
                                     uden at vide hvilken. Titlen er kort, fordi den
                                     vises som tooltip ved siden af navnet i rækken. -->
                                <button class="btn-icon" title="Forhåndsvisning" :aria-label="`Forhåndsvis ${sessionLabel(s)}`" @click="onPreview(s.id)"><Eye :size="14" /></button>
                                <button class="btn-icon" title="Omdøb" :aria-label="`Omdøb ${sessionLabel(s)}`" @click="onRename(s)"><Pencil :size="14" /></button>
                                <button class="btn-icon" title="Gendan" :aria-label="`Gendan ${sessionLabel(s)}`" @click="onRestore(s.id)"><RefreshCw :size="14" /></button>
                                <button class="btn-icon danger" title="Slet" :aria-label="`Slet ${sessionLabel(s)}`"
                                        :ref="el => { if (el) deleteButtons.set(s.id, el); else deleteButtons.delete(s.id); }"
                                        @click="onDelete(s)"><Trash2 :size="14" /></button>
                            </div>
                        </div>
                    </TransitionGroup>
                </template>
            </div>
        </div>
    </div>

    <!-- Vinduer -->
    <ConfirmModal
      v-if="showRestoreConfirm"
      title="Gendan session"
      :message="restoreMessage"
      confirm-text="Gendan"
      @confirm="confirmRestore"
      @cancel="showRestoreConfirm = false"
    />

    <ConfirmModal
      v-if="showDeleteConfirm"
      title="Slet session"
      :message="deleteMessage"
      confirm-text="Slet"
      variant="danger"
      @confirm="confirmDelete"
      @cancel="showDeleteConfirm = false"
    />

    <ConfirmModal
      v-if="showBulkConfirm"
      title="Slet sessioner"
      :message="bulkMessage"
      confirm-text="Slet"
      variant="danger"
      @confirm="confirmBulkDelete"
      @cancel="showBulkConfirm = false"
    />

    <PromptModal
      v-if="showRenamePrompt"
      title="Omdøb session"
      placeholder="Nyt navn"
      :initial-value="topicText(renameTargetSession?.name)"
      confirm-text="Omdøb"
      @confirm="confirmRename"
      @cancel="showRenamePrompt = false"
    />
</template>

<style scoped>
/* Opbygningen først (kolonnerne), derefter farver, streger og skrift.
   Farvereglerne stod til 6/12 2026 under html.grup i
   app/screens/historik-filer.css. De begynder med .history-wrapper og
   har derfor en klasse mere end opbygningen, så de vinder over den,
   ligesom før. */
.history-wrapper {
    margin: 0 auto;
}

.empty-state {
    text-align: center;
    padding-inline: 40px;
}

/* Tabellens overskriftsrække */
.history-header {
    display: flex;
    padding-block: 10px;
    text-transform: uppercase;
}

/* Bjælken og linjen om grænserne ligger i samme felt, oven i hinanden, så
   listen ikke rykker sig, når den ene afløser den anden. */
.history-top { display: grid; }
.history-top > * { grid-area: 1 / 1; }
/* Bjælken holder sin plads uden valg (se skabelonen) */
.history-bulk.is-idle { visibility: hidden; }

/* Kolonnebredder */
.col-select { inline-size: 20px; flex: none; display: flex; align-items: center; }
.col-date { inline-size: 100px; }
.col-time { inline-size: 60px; }
.col-name { flex: 1; }
.col-type { inline-size: 180px; }
.col-count { inline-size: 80px; text-align: right; }
.col-actions { inline-size: 140px; text-align: right; }

/* Rækkerne */
.history-item-row {
    display: flex;
    align-items: center;
    padding-block: 10px;
    transition: background 0.15s;
}

/* Cellerne */
.cell-date { font-size: var(--font-sm); }
.cell-name {
    font-size: var(--font-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding-inline-end: 10px;
}
.cell-actions { display: flex; justify-content: flex-end; }

/* ───────────── Farver, streger og skrift (Rolig) ───────────── */

/* Listen står direkte på papiret: ingen ramme, ingen baggrund, ingen skygge,
   ingen sløring. Hårlinjerne mellem rækkerne er det eneste, der deler den. */
.history-wrapper { max-inline-size: 960px; padding-block-start: 16px; }
.history-wrapper .table-container {
    background: transparent;
    backdrop-filter: none;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    overflow: visible;
}

/* Tom tilstand: ingen kasse, ikonet næsten usynligt, teksten i ink-skalaen */
.history-wrapper .empty-state {
    background: transparent;
    border: 0;
    box-shadow: none;
    padding-block: 96px;
    color: var(--ink-3);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
}
.history-wrapper .empty-state svg {
    color: var(--ink-4);
    margin-block-end: 10px;
    stroke-width: 1.5;
}
.history-wrapper .empty-state strong { color: var(--ink); font-size: 15px; font-weight: 600; }
.history-wrapper .empty-state span { color: var(--ink-3); font-size: 13px; line-height: 1.6; max-inline-size: 38ch; }
.history-wrapper .empty-state span strong { font-size: inherit; font-weight: 600; color: var(--ink-2); }

/* Overskrifter: mono-etiketter med en enkelt hårlinje under */
.history-wrapper .history-header {
    background: transparent;
    padding-inline: 12px;
    border-block-end: 1px solid var(--rule-2);
    font: 500 10px var(--mono);
    letter-spacing: 0.14em;
    color: var(--ink-3);
}

/* Overskrift og rækker har samme mellemrum mellem kolonnerne, så TID, TYPE og
   GRUPPER står lige over deres værdier */
.history-wrapper .history-header,
.history-wrapper .history-item-row { gap: 16px; }

/* Rækkerne: kun vandrette hårlinjer, ingen kort */
.history-wrapper .history-item-row {
    padding-inline: 12px;
    min-block-size: 52px;
    /* Rolig-temaet giver rækker (role=row) en ramme hele vejen rundt;
       nulstil og behold kun hårlinjen forneden */
    border: 0;
    border-radius: 0;
    border-block-end: 1px solid var(--rule);
    background: transparent;
}
.history-wrapper .history-item-row:hover { background: var(--paper-2); }

.history-wrapper .cell-date { color: var(--ink-2); font-weight: 500; }
.history-wrapper .cell-time { color: var(--ink-3); font-family: var(--mono); font-size: 12px; }
.history-wrapper .cell-name { color: var(--ink); font-weight: 600; }
.history-wrapper .cell-type { color: var(--ink-3); font: 500 11px var(--mono); letter-spacing: 0.04em; }
.history-wrapper .cell-type.is-matrix { color: var(--primary); }
.history-wrapper .cell-count { color: var(--ink-2); font-family: var(--mono); font-size: 12px; font-weight: 500; }

/* Handlingerne er stille ikoner i ink-3. Sletning bliver først rød, når man
   peger på den. */
.history-wrapper .cell-actions { gap: 2px; }
.history-wrapper .cell-actions .btn-icon {
    background: transparent;
    border: 0;
    box-shadow: none;
    color: var(--ink-3);
    /* Ikonerne er svage, til musen er over rækken. Stod før som
       .history-item-row .btn-icon i style.css (301. gennemsyn). */
    opacity: 0.6;
    transition: opacity 0.2s;
}
.history-wrapper .history-item-row:hover .cell-actions .btn-icon { opacity: 1; }
.history-wrapper .cell-actions .btn-icon:hover { background: var(--paper-3); color: var(--ink); }
.history-wrapper .cell-actions .btn-icon.danger { color: var(--ink-3); }
.history-wrapper .cell-actions .btn-icon.danger:hover {
    background: oklch(var(--color-error-lch, 0.55 0.2 27) / 10%);
    color: var(--color-error, oklch(0.55 0.2 27));
}

/* Slet de valgte: fluebenene i samme stille ink som eksportens klasseliste,
   en valgt række med papir-2 som ved musen, og bjælken over listen. Kun
   sletteknappen er rød, og først når man peger på den. */
.history-wrapper .history-check {
    accent-color: var(--ink-2);
    inline-size: 15px;
    block-size: 15px;
    margin: 0;
    cursor: pointer;
}
/* En valgt række skal kunne skelnes fra hover (som elevlistens valgte
   rækker, StudentTable.vue): en blå tone og en 2 px blå streg i venstre kant.
   Før var den samme papirtone som hover og næsten ikke til at se. */
.history-wrapper .history-item-row.is-selected,
.history-wrapper .history-item-row.is-selected:hover {
    background: oklch(var(--primary-lch) / 9%);
    box-shadow: inset 2px 0 0 var(--primary);
}
.history-wrapper .history-bulk {
    display: flex;
    align-items: center;
    gap: 12px;
    padding-block: 8px;
    padding-inline: 12px;
    margin-block-end: 8px;
    border: 1px solid var(--rule-2);
    border-radius: 8px;
    background: var(--paper-2);
}
.history-wrapper .history-limits {
    align-self: center;
    margin: 0;
    padding-inline: 12px;
    color: var(--ink-3);
    font-size: 13px;
}
.history-wrapper .history-bulk__count {
    color: var(--ink-2);
    font: 500 12px var(--mono);
    letter-spacing: 0.04em;
}
.history-wrapper .history-bulk__clear,
.history-wrapper .history-bulk__delete {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding-block: 6px;
    padding-inline: 10px;
    border: 1px solid var(--rule-2);
    border-radius: 6px;
    background: var(--paper);
    color: var(--ink-2);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
}
.history-wrapper .history-bulk__clear:hover { color: var(--ink); background: var(--paper-3); }
.history-wrapper .history-bulk__delete { margin-inline-start: auto; color: var(--ink); }
.history-wrapper .history-bulk__delete:hover {
    background: oklch(var(--color-error-lch, 0.55 0.2 27) / 10%);
    border-color: oklch(var(--color-error-lch, 0.55 0.2 27) / 40%);
    color: var(--color-error, oklch(0.55 0.2 27));
}
</style>
