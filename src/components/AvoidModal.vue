<script setup>
// Aftale-vinduet med tre faner: "Gerne med én af", "Skal sammen" og undgåelser.
// Gerne med én af står først, fordi den bruges mest (Kenneth 2/12 2026). Det er en
// selvstændig komponent, der v-if'es ude fra, så useModalFocus følger
// vinduets livscyklus: Escape lukker, fokus flyttes ind, og Tab bliver i
// vinduet.
import { computed, nextTick, ref } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import AvoidTab from './views/AvoidTab.vue';
import { reactiveState } from '../js/modules/reactiveState.js';

const emit = defineEmits(['close']);

const overlayRef = ref(null);
const togetherTabRef = ref(null);
const separateTabRef = ref(null);
const preferTabRef = ref(null);

// Fanen står i state, så den, der åbner vinduet, bestemmer, hvilken slags aftale
// læreren kigger på. Den overlever ikke et klasseskift (se classMemory.js).
const TABS = ['prefer', 'together', 'separate'];
const activeTab = computed({
    get: () => (TABS.includes(reactiveState.agreementTab) ? reactiveState.agreementTab : 'prefer'),
    set: (v) => { reactiveState.agreementTab = v; }
});
const togetherCount = computed(() => reactiveState.currentClass?.togetherGroups?.length || 0);
const preferCount = computed(() => reactiveState.currentClass?.preferGroups?.length || 0);
const separationCount = computed(() => reactiveState.currentClass?.separations?.length || 0);

// Piletaster mellem fanerne, som en fanerække skal kunne. Uden dem er
// role="tablist" et løfte, tastaturet ikke kan indfri. Venstre og højre går
// rundt mellem de tre faner. Home og End går til den første og den sidste.
function moveTab(step) {
    selectTab(TABS[(TABS.indexOf(activeTab.value) + step + TABS.length) % TABS.length]);
}
function selectTab(next) {
    activeTab.value = next;
    const refs = { together: togetherTabRef, prefer: preferTabRef, separate: separateTabRef };
    nextTick(() => refs[next].value?.focus());
}

const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
    <div ref="overlayRef" class="avoid-modal-backdrop" role="dialog" aria-modal="true"
         aria-labelledby="dlg-aftaler" @click.self="onBackdropClick">
        <div class="avoid-modal">
            <div class="avoid-modal-header">
                <h3 class="avoid-modal-title" id="dlg-aftaler">Aftaler</h3>
                <button class="avoid-modal-close" aria-label="Luk" @click="$emit('close')">&times;</button>
            </div>
            <div class="agreement-tabs" role="tablist" aria-label="Aftaletyper"
                 @keydown.left.prevent="moveTab(-1)" @keydown.right.prevent="moveTab(1)"
                 @keydown.home.prevent="selectTab(TABS[0])" @keydown.end.prevent="selectTab(TABS[TABS.length - 1])">
                <button
                    ref="preferTabRef"
                    id="tab-prefer"
                    class="agreement-tab"
                    :class="{ 'agreement-tab--active': activeTab === 'prefer' }"
                    type="button"
                    role="tab"
                    aria-controls="panel-aftaler"
                    :aria-selected="activeTab === 'prefer'"
                    :tabindex="activeTab === 'prefer' ? 0 : -1"
                    @click="activeTab = 'prefer'"
                >
                    Gerne med én af
                    <span v-if="preferCount" class="agreement-count">{{ preferCount }}</span>
                </button>
                <button
                    ref="togetherTabRef"
                    id="tab-together"
                    class="agreement-tab"
                    :class="{ 'agreement-tab--active': activeTab === 'together' }"
                    type="button"
                    role="tab"
                    aria-controls="panel-aftaler"
                    :aria-selected="activeTab === 'together'"
                    :tabindex="activeTab === 'together' ? 0 : -1"
                    @click="activeTab = 'together'"
                >
                    Skal sammen
                    <span v-if="togetherCount" class="agreement-count">{{ togetherCount }}</span>
                </button>
                <button
                    ref="separateTabRef"
                    id="tab-separate"
                    class="agreement-tab agreement-tab--conflict"
                    :class="{ 'agreement-tab--active': activeTab === 'separate' }"
                    type="button"
                    role="tab"
                    aria-controls="panel-aftaler"
                    :aria-selected="activeTab === 'separate'"
                    :tabindex="activeTab === 'separate' ? 0 : -1"
                    @click="activeTab = 'separate'"
                >
                    Undgå hinanden
                    <span v-if="separationCount" class="agreement-count">{{ separationCount }}</span>
                </button>
            </div>
            <div class="avoid-modal-body" id="panel-aftaler" role="tabpanel"
                 :aria-labelledby="`tab-${activeTab}`">
                <AvoidTab v-if="activeTab === 'together'" together />
                <AvoidTab v-else-if="activeTab === 'prefer'" prefer />
                <AvoidTab v-else />
            </div>
        </div>
    </div>
</template>

<style scoped>
/* Lodret midt på skærmen som de andre vinduer */
.avoid-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 2000;
    display: flex;
    justify-content: center;
    align-items: center;
    padding-block: 24px;
    box-sizing: border-box;
    overflow-y: auto;
}

/* Vinduets eget skelet. Skallen (mørklægningen, papiret, titlens mono-etiket
   og krydset) deler det med de andre vinduer i screens/vinduer.css, under
   html.grup (0,2,1). `.avoid-modal-backdrop` foran gør reglerne her til
   (0,3,0), så de vinder over skallen, hvor de skal (fx padding 0 på
   vinduet og margin 0 på titlen). */
.avoid-modal-backdrop .avoid-modal {
    padding: 0;
    inline-size: 90%;
    max-inline-size: 640px;
}
.avoid-modal-backdrop .avoid-modal-header {
    padding: 20px 24px 4px 28px;
    border-block-end: none;
}
.avoid-modal-backdrop .avoid-modal-title { margin: 0; }
.avoid-modal-backdrop .avoid-modal-close {
    position: static;
    inset-block-start: auto;
    inset-inline-end: auto;
}
.avoid-modal-backdrop .agreement-tabs {
    padding-inline: 28px;
    border-block-end: 1px solid var(--rule);
}
.avoid-modal-backdrop .agreement-tab {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink-3);
}
.avoid-modal-backdrop .agreement-tab:first-child { padding-inline-start: 0; }
.avoid-modal-backdrop .agreement-tab:hover { color: var(--ink); }
/* Én aktiv stil for alle tre faner: ink-tekst og ink-streg, som Gendans faner. */
.avoid-modal-backdrop .agreement-tab--active {
    color: var(--ink);
    border-block-end-color: var(--ink);
}
.avoid-modal-backdrop .agreement-count {
    background: transparent;
    padding-inline: 0;
    font: 500 11px var(--mono, 'JetBrains Mono', ui-monospace, Menlo, monospace);
    color: var(--ink-3);
}
.avoid-modal-backdrop .avoid-modal-body {
    padding: 16px 28px 24px;
    color: var(--ink-2);
}

.avoid-modal {
    max-block-size: min(70dvh, calc(100dvh - 88px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.avoid-modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.avoid-modal-close {
    transition-property: var(--ctl-transition);
    transition-duration: 0.15s;
}

.avoid-modal-body {
    overflow-y: auto;
}

.agreement-tabs {
    display: flex;
    gap: 4px;
    padding-block: 8px 0;
}

.agreement-tab {
    display: inline-flex;
    align-items: center;
    min-block-size: 40px;
    gap: 6px;
    padding-block: 0;
    padding-inline: 10px;
    border: 0;
    border-block-end: 2px solid transparent;
    background: transparent;
    cursor: pointer;
}

.agreement-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 18px;
    min-block-size: 18px;
    border-radius: 9999px;
}

/* Ind- og ud-toningen. <Transition> står i ModalsRoot, men klasserne lander
   på DETTE vindues rod-element, så reglerne skal bo her: en scoped regel i
   forælderen når ikke ind til .avoid-modal inde i komponenten. */
.modal-fade-enter-active,
.modal-fade-leave-active {
    transition: opacity 0.2s ease;
}

.modal-fade-enter-active .avoid-modal,
.modal-fade-leave-active .avoid-modal {
    transition: transform 0.2s ease, opacity 0.2s ease;
}

.modal-fade-enter-from,
.modal-fade-leave-to {
    opacity: 0;
}

.modal-fade-enter-from .avoid-modal,
.modal-fade-leave-to .avoid-modal {
    transform: scale(0.95);
    opacity: 0;
}
</style>
