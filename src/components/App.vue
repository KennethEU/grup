<script setup>
import { computed, defineAsyncComponent, nextTick, onErrorCaptured, ref, watch } from 'vue';
import { reactiveState as state } from '../js/modules/reactiveState.js';

import AppTopbar from './AppTopbar.vue';
import ClassView from './views/ClassView.vue';
import DashboardView from './views/DashboardView.vue';
// Sjældent besøgte sider hentes som separate dele, først når de åbnes.
// Med en god forbindelse er delen klar, før der er brug for en spinner.
const HelpView = defineAsyncComponent(() => import('./HelpView.vue'));
const GdprView = defineAsyncComponent(() => import('./GdprView.vue'));
const EduGuideView = defineAsyncComponent(() => import('./EduGuideView.vue'));
const ImportExportTab = defineAsyncComponent(() => import('./views/ImportExportTab.vue'));
import ModalsRoot from './ModalsRoot.vue';
import ReadOnlyBanner from './app/ReadOnlyBanner.vue';
const SmallScreenNotice = defineAsyncComponent(() => import('./app/SmallScreenNotice.vue'));
// Telefonbeskeden ("Grupper er lavet til computer"): kun under 700 px, og
// kun til den lukkes (SmallScreenNotice gemmer det).
const showSmallScreenNotice = (() => {
    if (typeof window === 'undefined' || !window.matchMedia?.('(max-width: 700px)').matches) return false;
    try { return localStorage.getItem('grupper-smal-skaerm-set') !== '1'; } catch { return true; }
})();
import { TriangleAlert, X } from 'lucide-vue-next';
import { cancelGeneration } from '../js/modules/generation.js';
import { engineRunState } from '../js/modules/engineRun.js';
import { setBlockingOverlay, takeFocusFallback, isModalOpen } from '../composables/useModalFocus.js';

// Motoren fortæller undervejs, hvor langt den er. Linjen står kun, mens den kører.
const progressText = computed(() => {
    const p = engineRunState.value.progress;
    if (!p) return '';
    const parts = [];
    if (p.text) parts.push(p.text);
    if (p.rulesTotal > 0) parts.push(`${p.rulesMet} af ${p.rulesTotal} ${p.rulesTotal === 1 ? 'regel' : 'regler'} opfyldt`);
    if (p.atBestPossible) parts.push('så godt, som det kan blive');
    if (Number.isFinite(p.seconds)) parts.push(`${Math.round(p.seconds)} sek.`);
    return parts.join(' · ');
});
import { checkForNewBuild, honestAboutSaving, isChunkLoadError, PART_UNAVAILABLE_MESSAGE } from '../js/modules/newBuild.js';

// Fejlfanger: fejl, som ingen komponent fanger, vises i fejlbanneret.
const appError = ref(null);
onErrorCaptured((err, instance, info) => {
    console.error('[App] Uncaught error:', err, info);
    // En side (Hjælp, GDPR, vejledningen, Import & backup) kunne ikke hentes.
    // Browserens egen tekst ("Unable to preload CSS for …") siger læreren
    // intet. Er der kommet en ny udgave, melder newBuild.js det selv; ellers
    // er det forbindelsen.
    if (isChunkLoadError(err)) {
        (checkForNewBuild() || Promise.resolve(false)).then((isNew) => {
            if (!isNew) appError.value = honestAboutSaving(PART_UNAVAILABLE_MESSAGE);
        });
        return false;
    }
    appError.value = err.message || 'Ukendt fejl';
    // false stopper fejlen her.
    return false;
});

function dismissError() {
    appError.value = null;
}

function onCancelGeneration() {
    cancelGeneration();
}

// ─── Gruppedannelsen for en skærmlæser ──────────────────────────────────
// En kørsel på et stort hold kan tage ti sekunder eller mere. Overlayet er
// derfor en rigtig dialog, navngivet af sin egen tekst, og fokus flyttes til
// "Stop": så læses "Genererer grupper..., dialog, Stop, knap" op af sig selv,
// og udgangen er ét tastetryk væk. Resultatet meldes i feltet under. Det er
// ALTID i DOM'en, for et element, der indsættes samtidig med sin tekst, læses
// ofte op tomt (samme grund som .pick-status i GroupResultsPanel).
const generationDone = ref('');
const stopBtn = ref(null);
let focusBeforeGeneration = null;
// Reserven, hvis knappen, der startede kørslen, er væk bagefter (fx "Dan
// matrixen igen" i en advarsel, der forsvinder med kørslen). Se
// setFocusFallback i useModalFocus.js.
let focusFallbackAfterGeneration = null;

// Hvilke grupper stod der, da kørslen gik i gang? Se "Nye grupper?" nedenfor.
let groupsBeforeGeneration = null;
let classBeforeGeneration = null;

function shownGroups() {
    return state.activeView === 'matrix'
        ? state.storedMatrixGroups
        : state.storedStandardGroups;
}

watch(() => state.isGenerating, async (running) => {
    if (running) {
        generationDone.value = '';
        focusBeforeGeneration = document.activeElement;
        focusFallbackAfterGeneration = takeFocusFallback();
        groupsBeforeGeneration = shownGroups();
        classBeforeGeneration = state.currentClass?.filename || null;
        await nextTick();
        stopBtn.value?.focus();
        // Siden bagved er inert, mens laget står (skærmlæserens læsemarkør
        // går uden om Tab-fastholdelsen). Kun hvis kørslen ikke allerede er
        // slut, ellers ville siden blive hængende inert.
        if (state.isGenerating && stopBtn.value?.isConnected) {
            setBlockingOverlay(stopBtn.value.closest('.processing-overlay'));
        }
        return;
    }
    // FØR fokus gives tilbage nedenfor: knappen ligger i den inerte side
    setBlockingOverlay(null);

    // Fokus tilbage til knappen, der startede kørslen, men KUN hvis det stadig
    // står på "Stop". Har en skærmlæser eller browserens søgefelt flyttet
    // markøren undervejs, ville vi ellers rive den væk fra læreren.
    const takeFocusBack = !!stopBtn.value && document.activeElement === stopBtn.value;
    const back = focusBeforeGeneration;
    focusBeforeGeneration = null;
    const fallback = focusFallbackAfterGeneration;
    focusFallbackAfterGeneration = null;

    // NYE GRUPPER? Kun en kørsel, der lykkedes, lægger et NYT gruppesæt i
    // tilstanden (generation.js erstatter hele listen). En stoppet kørsel, en
    // motorfejl og et skift til en anden klasse efterlader også grupper på
    // skærmen. Derfor siges der kun noget, når listen er skiftet ud i den
    // samme klasse. Alt andet siger toasten selv (role=alert/status).
    const groups = shownGroups();
    const replaced = groups !== groupsBeforeGeneration
        && (state.currentClass?.filename || null) === classBeforeGeneration;
    groupsBeforeGeneration = null;
    classBeforeGeneration = null;
    const count = Array.isArray(groups) ? groups.length : 0;
    generationDone.value = replaced && count > 0
        ? `${count} ${state.activeView === 'matrix' ? (count === 1 ? 'matrixgruppe' : 'matrixgrupper') : (count === 1 ? 'gruppe' : 'grupper')} dannet.`
        : '';

    await nextTick();
    if (!takeFocusBack) return;
    if (back && back.isConnected && !back.disabled) back.focus();
    else if (fallback && !isModalOpen()) fallback();
});

// Klassen på skærmen ejes af en anden fane (classLock.js, fund 2.1). Kun i
// klassens egne visninger: Import & backup og Hjælp kan bruges som før.
const readOnlyHere = computed(() => state.classReadOnly && state.navView === 'class'
    && state.classReadOnlyFile === state.currentClass?.filename);

// Værnet i den skrivebeskyttede fane: klik, tastetryk, indsæt og træk i
// indholdet stoppes, før de når appen. Rulning med musen og tastaturets
// pile, PageUp/PageDown, Home og End virker. Ikke `inert`: Chromium lader
// så hverken musehjul eller pile rulle tabellen.
const mainEl = ref(null);
const BLOCKED = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
    'beforeinput', 'input', 'paste', 'cut', 'drop', 'dragstart', 'dragover', 'touchstart'];
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']);
function blockEvent(e) {
    if (e.type === 'keydown' && SCROLL_KEYS.has(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
}
function blockFocus(e) {
    // Fokus må ikke lande på et felt eller en knap; så kan intet rettes.
    if (e.target && e.target !== mainEl.value && typeof e.target.blur === 'function') e.target.blur();
}
// Genvejene på hele dokumentet (fortryd, gentag, Dan grupper) rammer klassen,
// uanset hvor fokus er. De stoppes også.
function blockShortcut(e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (!['z', 'y', 'enter'].includes(String(e.key).toLowerCase())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
}
watch(() => state.classReadOnly && state.classReadOnlyFile === state.currentClass?.filename, (on) => {
    if (on) document.addEventListener('keydown', blockShortcut, true);
    else document.removeEventListener('keydown', blockShortcut, true);
});
watch([readOnlyHere, mainEl], ([on, el], [, oldEl]) => {
    const prev = oldEl || el;
    if (prev) {
        for (const t of [...BLOCKED, 'keydown']) prev.removeEventListener(t, blockEvent, true);
        prev.removeEventListener('focusin', blockFocus, true);
    }
    if (on && el) {
        for (const t of [...BLOCKED, 'keydown']) el.addEventListener(t, blockEvent, true);
        el.addEventListener('focusin', blockFocus, true);
        if (el.contains(document.activeElement)) document.activeElement.blur();
    }
}, { flush: 'post' });

const currentViewComponent = computed(() => {
    switch (state.navView) {
        case 'class':
            return ClassView;
        case 'import':
            return ImportExportTab;
        case 'help': return HelpView;
        case 'edu': return EduGuideView;
        case 'gdpr': return GdprView;
        default:
            return DashboardView;
    }
});
</script>

<template>
  <div class="layout">
    <!-- Vinduer -->
    <ModalsRoot />

    <!-- Topbjælken -->
    <AppTopbar />

    <!-- Telefonbeskeden én gang -->
    <SmallScreenNotice v-if="showSmallScreenNotice" />

    <!-- Klassen er åben i en anden fane, som har låsen (classLock.js) -->
    <ReadOnlyBanner v-if="readOnlyHere" />

    <!-- Indholdet. Skrivebeskyttet: kan ses og rulles, ikke rettes. -->
    <main ref="mainEl" class="main-content" :class="{ 'is-readonly': readOnlyHere }">
        <component :is="currentViewComponent" :key="state.navView" />

        <!-- Fejlbanner -->
        <div v-if="appError" class="error-banner" role="alert">
            <span class="error-content"><TriangleAlert :size="16" /> Der opstod en fejl: {{ appError }}</span>
            <button @click="dismissError" class="error-dismiss" title="Luk"><X :size="16" /></button>
        </div>

        <!-- Lag mens grupperne dannes -->
        <!-- @keydown.tab: dialogen har præcis ÉN knap, og alt andet på siden
             ligger bag den slørede flade. Uden fastholdelsen tabber man ud i
             en side, man ikke kan se, og aria-modal="true" har allerede sagt
             til skærmlæseren, at resten ikke er der. -->
        <div v-if="state.isGenerating" class="processing-overlay"
             role="dialog" aria-modal="true" aria-labelledby="generation-title"
             @keydown.tab.prevent="stopBtn?.focus()">
            <div class="spinner"></div>
            <div class="processing-text" id="generation-title">{{ engineRunState.stopping ? 'Stopper …' : 'Danner grupper …' }}</div>
            <!-- Fremgangen fra motoren: læreren kan se, at der sker noget,
                 og stoppe, når grupperne er gode nok. -->
            <p v-if="engineRunState.active && progressText" class="processing-progress" role="status" aria-live="polite">{{ progressText }}</p>
            <!-- Udgangen. En kørsel kan tage minutter på et stort hold, og
                 uden den her knap er genindlæsning af fanen det eneste svar
                 på "jeg valgte forkert" og på en motor der er gået i stå. -->
            <button class="cancel-generation" ref="stopBtn" :disabled="engineRunState.stopping" @click="onCancelGeneration">{{ engineRunState.active ? 'Stop og behold de bedste' : 'Stop' }}</button>
        </div>

        <!-- Resultatet af kørslen, kun for skærmlæsere. Se kommentaren ved
             watch(isGenerating) ovenfor. -->
        <p class="visually-hidden" role="status" aria-live="polite">{{ generationDone }}</p>
    </main>
  </div>
</template>

<style scoped>
.layout {
    display: flex;
    flex-direction: column;
    /* dvh, ikke vh: ellers æder adresselinjen i iOS Safari 60-100 px af
       højden. 100 % i bredden, ikke 100vw, som med en rullebjælke bliver
       bredere end vinduet. */
    block-size: 100dvh;
    inline-size: 100%;
    overflow: hidden;
    background: var(--bg-body);
}

.main-content {
    flex: 1;
    overflow-y: auto;
    background: transparent;
    position: relative;
    background-image: radial-gradient(circle, var(--primary-bg-light) 1px, transparent 1px);
    background-size: 40px 40px;
}

/* Læses op, ses ikke. Ikke display:none og ikke hidden: begge dele tager
   teksten ud af skærmlæserens verden, og så melder den ingenting. */
.visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
}

/* FIXED, IKKE ABSOLUTE.
 *
 * `.main-content` ruller selv (`overflow-y: auto`). Med `position: absolute`
 * derinde ville `top: 0` være toppen af INDHOLDET, og en rullet side ville
 * lade elevtabellen ligge fri under overlayet. Læreren kunne så rette eller
 * slette elever, MENS motoren regner på listen, og "Stop" kunne rulle ud af
 * skærmen. `position: fixed` + `inset: 0` binder overlayet til skærmen: det
 * dækker alt, også topbaren, så `aria-modal="true"` taler sandt, og "Stop" er
 * altid at se.
 *
 * z-index 2500: over regel- og emneskufferne (2100/2200) og over vinduerne
 * (2000), men under indlæseren (9999) og notifikationerne (10000), som skal
 * kunne ses ovenpå. */
.processing-overlay {
    position: fixed;
    inset: 0;
    background: var(--border-subtle);
    backdrop-filter: blur(12px) saturate(160%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    z-index: 2500;
    animation: fade-in 0.3s ease-out;
}

/* Kun opaciteten animeres. Et animeret backdrop-filter tegner baggrunden
   om i hvert billede og gør rulning tung på telefoner og gamle Chromebooks. */
@keyframes fade-in {
    from { opacity: 0; }
    to { opacity: 1; }
}

.cancel-generation {
    margin-block-start: 24px;
    padding: 8px 22px;
    min-block-size: 44px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-muted);
    background: transparent;
    border: 1px solid var(--border-subtle);
    border-radius: 999px;
    cursor: pointer;
    transition: color 0.15s ease, border-color 0.15s ease;
}

.cancel-generation:hover {
    color: var(--text-main);
    border-color: var(--text-muted);
}

.processing-progress {
    margin-block: 10px 0;
    font: 500 12px var(--mono);
    color: var(--text-muted);
    text-align: center;
    max-inline-size: 36em;
}

.cancel-generation:disabled { opacity: 0.6; cursor: default; }

.processing-text {
    margin-block-start: 20px;
    font-size: 14px;
    font-weight: 700;
    color: var(--primary);
    letter-spacing: 0.5px;
    text-transform: uppercase;
    animation: text-pulse 1.5s ease-in-out infinite;
}

@keyframes text-pulse {
    0%, 100% { opacity: 0.6; transform: scale(0.98); }
    50% { opacity: 1; transform: scale(1); }
}

.spinner {
    inline-size: 48px;
    block-size: 48px;
    border: 3px solid var(--primary-light);
    border-block-start: 3px solid var(--primary);
    border-inline-end: 3px solid var(--primary);
    border-radius: 50%;
    animation: spin-premium 0.8s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    box-shadow: 0 0 15px var(--primary-border);
}

@keyframes spin-premium {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
}

.error-banner {
    /* Lige UNDER topbjælken og over siden. Topbjælken er sticky med z-index
       1000, så med top: 0 ville banneret ligge skjult bag den. Under bjælken
       og ikke oven på den, så klassevælger og menuer stadig kan nås, mens
       beskeden står. Modaler (2000) ligger over. */
    position: fixed;
    inset-block-start: var(--header-height);
    inset-inline-start: 0;
    inset-inline-end: 0;
    z-index: 1001;
    background: var(--color-error-bg);
    border-block-end: 2px solid var(--color-error-border);
    color: var(--color-error);
    padding: 10px 16px;
    font-size: 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    backdrop-filter: blur(12px);
}

.error-dismiss {
    background: none;
    border: none;
    color: var(--color-error);
    font-size: 16px;
    cursor: pointer;
    padding: 2px 6px;
}

.error-dismiss:hover {
    color: var(--color-error);
}
</style>
