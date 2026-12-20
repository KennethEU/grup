<script setup>
// Grupper-fanen: opskriftens bjælke øverst, grupperne nedenunder.
//
// Opsætningen står i opskriften (RecipePanel). Resten er fælles komponenter:
// gruppekortene med træk-og-slip, lås, fravær, efternøler og bjælken i bunden
// (GroupResultsPanel), beskederne over grupperne (HintsStack) og alle vinduer.
//
// Matrix-runden (runde 2) har sin egen opskrift (MatrixRecipePanel).
import { computed, ref, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { debounce } from '../../js/modules/utils.js';
import { lockStillHeld } from '../../js/modules/classLock.js';
import GroupResultsPanel from '../views/GroupResultsPanel.vue';
import HintsStack from '../HintsStack.vue';
import { isRecipeHint } from '../../js/modules/recipe.js';
import { handleGenerate } from '../../js/modules/generation.js';
import * as groupActions from '../../js/modules/groupActions.js';
import * as classActions from '../../js/modules/classActions.js';
import RecipePanel from './RecipePanel.vue';
import MatrixRecipePanel from './MatrixRecipePanel.vue';
import ClassShow from './ClassShow.vue';
import RecipeGuide from './RecipeGuide.vue';

const props = defineProps({
    idColumn: { type: String, required: true }
});

const isMatrix = computed(() => reactiveState.activeView === 'matrix');
const showingClass = ref(false);

// ── Antal kolonner i gruppenettet ──────────────────────────────────────────
// Med `auto-fill` kan få grupper stå klemt i venstre side af en bred skærm,
// eller én gruppe stå alene på sidste række. Her måles bredden, og antallet af
// kolonner vælges, så sidste række bliver så fuld som muligt. Vi vælger ikke
// under halvdelen af det, der kan være plads til (så 7 grupper ikke bliver til
// én lang søjle), og ved lige gode valg vinder det største antal.
const MIN_COL = 280;   // px, mindstebredden på en kolonne
const COL_GAP = 36;    // px, samme mellemrum som i CSS nedenfor
const root = ref(null);
const groupCount = computed(() => {
    const list = isMatrix.value ? reactiveState.storedMatrixGroups : reactiveState.storedStandardGroups;
    return Array.isArray(list) ? list.length : 0;
});
const hasGroups = computed(() => groupCount.value > 0);

function pickColumns(width, n) {
    const fit = Math.max(1, Math.floor((width + COL_GAP) / (MIN_COL + COL_GAP)));
    if (n <= 1) return 1;
    const most = Math.min(fit, n);
    const least = Math.min(most, Math.max(fit > 1 ? 2 : 1, Math.ceil(fit / 2)));
    let best = most, bestGap = Infinity;
    for (let c = most; c >= least; c--) {
        const gap = (c - (n % c)) % c; // tomme pladser på sidste række
        if (gap < bestGap) { best = c; bestGap = gap; }
    }
    return best;
}
function updateColumns() {
    const el = root.value;
    if (!el) return;
    // Nettets egen bredde (uden sidens kanter): målt på nettet, når det findes
    const grid = el.querySelector('.group-grid');
    const width = grid ? grid.clientWidth : el.clientWidth;
    if (width > 0) el.style.setProperty('--group-cols', String(pickColumns(width, groupCount.value)));
}
let resizeObserver = null;
onMounted(() => {
    updateColumns();
    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(updateColumns);
        resizeObserver.observe(root.value);
    }
});
onUnmounted(() => resizeObserver?.disconnect());
// Nettet kommer først med de første grupper, og antallet ændres med tilføj/slet
watch([groupCount, isMatrix], () => nextTick(updateColumns));

function onSwitchView(mode) {
    groupActions.setViewMode(mode);
}

/**
 * Skriv opskriftens indstillinger på klassen. Giver true, hvis noget faktisk
 * blev ændret.
 *
 * Tal og tekst regnes ens: nogle klasser har gruppestørrelsen gemt som
 * tekst ("4"), mens feltet giver et tal (4). Ellers ville et klik i feltet
 * gemme klassen, og med samme klasse åben i to faner ville den gamle fane
 * skrive sin udgave over den nye fanes rettelser (e2e/to_faner.spec.ts).
 */
function sameSettings(a, b) {
    if (!a || !b) return false;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
        if (String(a[k] ?? '') !== String(b[k] ?? '')) return false;
    }
    return true;
}

function saveSettings(settings) {
    if (!reactiveState.currentClass) return false;
    const settingsKey = isMatrix.value ? 'matrixSettings' : 'settings';
    const saved = {
        groupMode: settings.groupMode,
        groupTarget: settings.groupTarget,
        groupMod: settings.groupMod
    };
    if (settings.matrixStrategy) saved.matrixStrategy = settings.matrixStrategy;
    if (settings.matrixRepresentationType) saved.matrixRepresentationType = settings.matrixRepresentationType;
    if (sameSettings(reactiveState.currentClass[settingsKey], saved)) return false;
    reactiveState.currentClass[settingsKey] = saved;
    return true;
}

function onGenerate(settings) {
    saveSettings({
        groupMode: settings.mode,
        groupTarget: settings.target,
        groupMod: settings.mod,
        matrixStrategy: settings.matrixStrategy,
        matrixRepresentationType: settings.matrixRepresentationType,
    });
    handleGenerate({
        mode: settings.mode,
        target: settings.target,
        mod: settings.mod,
        matrixStrategy: settings.matrixStrategy,
        matrixRepresentationType: settings.matrixRepresentationType
    });
}

// Mange klik i træk bliver til ét gem.
// gate: skriv ikke, hvis en anden fane har taget låsen imens (476.).
const debouncedAutoSave = debounce(() => {
    classActions.autoSave();
}, 1000, { gate: lockStillHeld });
// Indtil gemmet er sket, findes ændringen KUN i hukommelsen. Meld det til, så
// et klasseskift (flushPendingEdits) og en lukket fane (flushPendingWrites)
// når at gemme det i den rigtige klasse, og gem det, når fanen forlades.
const unregisterPending = classActions.registerPendingWrite(debouncedAutoSave.flush);
// onUnmounted, ikke onBeforeUnmount: opskriften (et barn) sender sine
// ventende indstillinger i SIN onBeforeUnmount, som kører efter forælderens,
// og det sætter netop dette gem i gang.
onUnmounted(() => {
    debouncedAutoSave.flush();
    unregisterPending();
});

function onRulesChanged() {
    debouncedAutoSave();
}

function onSettingsChanged(settings) {
    // Intet nyt (fx et klik i feltet og videre): intet gem.
    if (saveSettings(settings)) debouncedAutoSave();
}

// Over grupperne står kun det, der handler om de dannede grupper. Advarsler om
// opsætningen står i gruppeopskriften. Se isRecipeHint i recipe.js.
const isResultHint = (h) => !isRecipeHint(h);
</script>

<template>
    <div id="tab-groups" class="tab-content groups-tab-content groups-grid" ref="root">
        <component :is="isMatrix ? MatrixRecipePanel : RecipePanel"
            :id-column="idColumn"
            :has-groups="hasGroups"
            @generate="onGenerate"
            @rulesChanged="onRulesChanged"
            @settingsChanged="onSettingsChanged"
            @switchView="onSwitchView"
            @showClass="showingClass = true"
        >
            <!-- Bemærkningerne fra sidste dannelse står i stakken i opskriftens vindue (lastRunHints i hints.js). -->
            <HintsStack :filter="isResultHint" />
            <div class="groups-scroll-content">
                <GroupResultsPanel
                    :is-matrix="isMatrix"
                    :id-column="idColumn"
                />
            </div>
        </component>

        <ClassShow v-if="showingClass" @close="showingClass = false" />

        <!-- Den korte første-gangs-guide til opskriften (kommer én gang, "Vis guide" i bjælken henter den igen) -->
        <RecipeGuide :has-groups="hasGroups" />
    </div>
</template>
