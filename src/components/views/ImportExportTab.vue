<script setup>
import { computed, ref, watch, onMounted, nextTick } from 'vue';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { Upload, Download } from 'lucide-vue-next';
import ImportSection from './ImportSection.vue';
import ExportSection from './ExportSection.vue';
import UnreadableCopyNotice from './UnreadableCopyNotice.vue';

const activeSubTab = computed({
    get: () => reactiveState.importViewTab,
    set: (v) => { reactiveState.importViewTab = v; }
});

// Markeringen, der glider hen under den valgte knap
const pillGroupRef = ref(null);
function updateIndicator() {
    const el = pillGroupRef.value;
    if (!el) return;
    const active = el.querySelector('.pill-btn.active');
    const indicator = el.querySelector('.slide-indicator');
    if (!active || !indicator) return;
    const cRect = el.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    indicator.style.width = `${aRect.width}px`;
    indicator.style.height = `${aRect.height}px`;
    indicator.style.transform = `translateX(${aRect.left - cRect.left - 2}px)`;
    indicator.style.opacity = '1';
}
watch(activeSubTab, () => nextTick(() => requestAnimationFrame(updateIndicator)));

// Den gemte kopi er slettet, og boksen er væk med sin "Slet den"-knap. Vinduet
// giver fokus tilbage til knappen, men den findes ikke mere, så fokus ville
// stå på <body>. Fokus går i stedet til den valgte fane lige over.
async function focusAfterCopyDeleted() {
    await nextTick();
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return;
    pillGroupRef.value?.querySelector('.pill-btn.active')?.focus();
}
onMounted(() => nextTick(() => requestAnimationFrame(updateIndicator)));
</script>

<template>
    <div id="view-import-export" class="content-view">
        <!-- Værktøjslinjen, der bliver stående øverst (samme mønster som elevlisten) -->
        <div class="ie-header-sticky">
            <div class="header-inner">
                <div class="settings-panel ribbon">
                    <div class="ribbon-content">
                        <div class="ribbon-zone">
                            <div class="ribbon-group">
                                <!-- aria-pressed: ellers lyder "Importer" og
                                     "Eksporter" ens for en skærmlæser, uanset
                                     hvilken der er markeret. Samme mønster som
                                     båndet i Grupper. Se begrundelsen dér for,
                                     hvorfor det ikke er en role=radiogroup. -->
                                <div class="pill-group" ref="pillGroupRef" role="group" aria-label="Import &amp; backup">
                                    <span class="slide-indicator"></span>
                                    <button class="pill-btn" :class="{ active: activeSubTab === 'import' }" :aria-pressed="activeSubTab === 'import'" @click="activeSubTab = 'import'" title="Importér data fra fil eller indsæt tekst">
                                        <Upload :size="13" /><span>Importér</span>
                                    </button>
                                    <button class="pill-btn" :class="{ active: activeSubTab === 'export' }" :aria-pressed="activeSubTab === 'export'" @click="activeSubTab = 'export'" title="Eksportér klasser som backup eller fil">
                                        <Download :size="13" /><span>Eksportér</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- Fanernes indhold -->
        <div class="tab-content-wrapper">
            <!-- Kun når en ulæselig klasseliste ligger gemt til side: står over
                 begge faner, så læreren ser den, uanset hvor hun lander. -->
            <UnreadableCopyNotice @deleted="focusAfterCopyDeleted" />
            <div v-if="activeSubTab === 'import'" key="import" class="tab-content">
                <ImportSection />
            </div>
            <div v-else-if="activeSubTab === 'export'" key="export" class="tab-content">
                <ExportSection />
            </div>
        </div>
    </div>
</template>

<style scoped>
/* ── Hovedet, der bliver stående øverst ── */
.ie-header-sticky {
    position: sticky;
    inset-block-start: 0;
    z-index: 100;
}

.header-inner {
    max-inline-size: 1400px;
    margin: 0 auto;
    display: flex;
    justify-content: center;
    padding: 0 24px;
}

/* ── Båndet: nulstiller de fælles .settings-panel-regler ── */
.settings-panel {
    display: flex;
    justify-content: center;
    min-block-size: 44px;
    margin: 0;
    padding: 0;
}

.ribbon-content {
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: 100%;
    gap: 12px;
}

.ribbon-zone {
    display: flex;
    align-items: center;
}

.ribbon-group {
    display: flex;
    align-items: center;
    gap: 6px;
}

/* ── Skifteren med den glidende markering ── */
.pill-group {
    position: relative;
    display: inline-flex;
    border: 1px solid var(--border-subtle);
    border-radius: 100px;
    padding: 2px;
    block-size: 32px;
    box-sizing: border-box;
    background: var(--bg-pill);
}

.slide-indicator {
    position: absolute;
    inset-block-start: 2px;
    inset-inline-start: 2px;
    background: var(--primary);
    border-radius: 100px;
    box-shadow: 0 2px 8px var(--primary-glow);
    transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1),
                width 0.3s cubic-bezier(0.4, 0, 0.2, 1),
                opacity 0.15s ease;
    z-index: 0;
    pointer-events: none;
    opacity: 0;
}

.pill-btn {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 16px;
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    border-radius: 100px;
    transition: color 0.25s ease;
    white-space: nowrap;
}

.pill-btn:hover:not(.active) {
    color: var(--text-main);
}

.pill-btn.active {
    color: var(--text-on-primary);
    font-weight: 800;
}

/* ── Indholdet ── */
/* Ingen overflow her: siden ruller i .main-content, og en rulleramme imellem
   ville holde "Opret klasse" fra at stå fast nederst (ImportSection.vue, 645.). */
.tab-content-wrapper {
    flex: 1;
    padding: 24px;
    background: transparent;
}

.tab-content {
    max-inline-size: 900px;
    margin: 0 auto;
    background: transparent;
    box-shadow: none;
    padding: 0;
}

/* ───────────── Farver, streger og skrift (Rolig) ─────────────
   Stod til 6/12 2026 under html.grup i app/screens/historik-filer.css og er
   flyttet hertil uændret. Reglerne begynder med .ie-header-sticky eller #view-import-export og har derfor en
   klasse mere end opbygningen ovenfor, så de vinder over den, ligesom før.
   De skal stå sidst, så de også vinder, hvor der er lige mange klasser. */

/* Kun hovednavigationen er blå. Undervælgeren er ink-tekst med ink-streg og
   har intet bånd i fuld bredde: båndet har sidens papirfarve, og hårlinjen
   ligger kun under selve vælgeren, i samme læsebredde som indholdet (960 px). */
.ie-header-sticky {
    background: var(--paper-2);
    backdrop-filter: none;
    box-shadow: none;
    border-block-end: 0;
}
/* border-box: 960 px indhold + 2 × 24 px polstring, så fanerne flugter med
   indholdet under (tab-content-wrapper har samme 24 px) */
.ie-header-sticky .header-inner {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: calc(960px + 48px);
    justify-content: flex-start;
}
/* Båndets indre bokse er midtstillede i den almindelige udgave. Her fylder de
   bredden og står til venstre, så fanerne flugter med indholdet nedenunder */
.ie-header-sticky .settings-panel,
.ie-header-sticky .ribbon-content,
.ie-header-sticky .ribbon-zone,
.ie-header-sticky .ribbon-group {
    inline-size: 100%;
    justify-content: flex-start;
}
.ie-header-sticky .settings-panel { min-block-size: 0; background: transparent; border: 0; box-shadow: none; }

/* Piller bliver til tekst med en understregning under den valgte. Glideren
   (.slide-indicator) sættes med JS i inline-styles og er en blå pille. Den
   skjules, så den ikke ligger bag teksten. */
.ie-header-sticky .pill-group {
    background: transparent;
    border: 0;
    border-block-end: 1px solid var(--rule);
    border-radius: 0;
    padding: 0;
    block-size: auto;
    gap: 4px;
    inline-size: 100%;
}
.ie-header-sticky .slide-indicator { display: none; }
.ie-header-sticky .pill-btn {
    padding: 12px 14px 10px;
    background: transparent;
    border-radius: 0;
    border-block-end: 2px solid transparent;
    margin-block-end: -1px;
    color: var(--ink-3);
    font-size: 13px;
    font-weight: 500;
}
/* Ikonerne i ink-3, også i den valgte fane */
.ie-header-sticky .pill-btn svg { color: var(--ink-3); }
.ie-header-sticky .pill-btn:hover:not(.active) { color: var(--ink); }
/* `!important` fordi rolig-tema.css tvinger blå tekst på .pill-btn.active
   med !important (til de segmenterede vælgere i Grupper) */
.ie-header-sticky .pill-btn.active {
    color: var(--ink) !important;
    font-weight: 600;
    border-block-end-color: var(--ink);
}

#view-import-export .tab-content-wrapper { padding-block-start: 32px; }

/* Én læsebredde (960 px, midtstillet) for Historik, Import & backup og
   infosiderne */
#view-import-export .tab-content { max-inline-size: 960px; }
</style>
