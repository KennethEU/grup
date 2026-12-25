<script setup>
import { ref, onMounted } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import * as history from '../js/modules/history.js';
import { groupDisplayName } from '../js/modules/groups.js';
import { topicText } from '../js/modules/classShape.js';

const props = defineProps({
    sessionId: { type: String, required: true }
});

const emit = defineEmits(['close']);

const sessionName = ref('');
const standardGroups = ref([]);
const matrixGroups = ref([]);
const loadError = ref(false);

onMounted(() => {
    const data = history.loadSessionForPreview(props.sessionId);
    if (!data) {
        loadError.value = true;
        if (window.notifyError) window.notifyError('Kunne ikke indlæse sessionen.');
        return;
    }

    // Et navn, der ikke er tekst (fra en håndrettet backup), må ikke blive
    // til "[object Object]" i overskriften. Se sessionLabel i HistoryTab.vue.
    sessionName.value = topicText(data.name).trim() || 'Session';
    standardGroups.value = data.standard || [];
    matrixGroups.value = data.matrix || [];
});

function doRestore() {
    emit('close');
    // restoreSession skifter selv til gruppe-fanen, når det lykkes. Vinduet
    // skifter ikke fanen, så en session, der ikke kunne læses, ikke sender
    // læreren til en uændret fordeling.
    history.restoreSession(props.sessionId);
}

function formatGroupName(name) {
    return groupDisplayName(name);
}

// Medlemmerne fra loadSessionForPreview er { name, isGhost }-objekter.
// Hjælperne tåler også en almindelig streng.
function getMemberName(m) {
    if (typeof m === 'object' && m !== null) return m.name || m.id || '';
    return String(m);
}

function isGhostMember(m) {
    return typeof m === 'object' && m !== null && m.isGhost === true;
}

// Fokus ind i vinduet ved åbning, fanget mens det er åbent, og tilbage
// til den knap, der åbnede det, ved luk. Se useModalFocus.js.
const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-forhaandsvis dlg-forhaandsvis-navn" @click.self="onBackdropClick">
    <div class="modal-content preview-modal">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">&times;</button>
      <!-- Titlen er kun etiketten. Sessionens navn står under i den
           skrivemåde, læreren selv gav det: appen sætter titler med
           store bogstaver, og "2.c samfundsfag" ville blive "2.C SAMFUNDSFAG". -->
      <h2 style="margin-block-start:0;" id="dlg-forhaandsvis">Forhåndsvisning</h2>
      <p class="preview-name" id="dlg-forhaandsvis-navn">{{ sessionName }}</p>

      <div v-if="loadError" class="error-state">
        Kunne ikke indlæse sessionen.
      </div>

      <div v-else class="preview-body">
        <!-- Stamgrupper -->
        <div v-if="standardGroups.length > 0" class="section">
          <h3>Stamgrupper</h3>
          <div class="group-grid">
            <div v-for="g in standardGroups" :key="g.name" class="group-card">
              <div class="card-header">
                <h4>{{ formatGroupName(g.name) }}</h4>
                <span v-if="g.topic" class="topic-badge">{{ g.topic }}</span>
              </div>
              <ul>
                <li v-for="(m, i) in g.members" :key="getMemberName(m) + '-' + i">
                  <span>{{ getMemberName(m) }}</span>
                  <!-- Ghost = elev, der ikke længere er i klassen -->
                  <span v-if="isGhostMember(m)" class="ghost-tag">(ikke i klassen)</span>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <p v-else style="color: var(--text-muted); font-style:italic;">Ingen stamgrupper i denne session.</p>

        <!-- Matrixgrupper -->
        <div v-if="matrixGroups.length > 0" class="section">
          <h3>Matrixgrupper</h3>
          <div class="group-grid">
            <div v-for="g in matrixGroups" :key="g.name" class="group-card">
              <div class="card-header">
                <h4>{{ formatGroupName(g.name) }}</h4>
                <span v-if="g.topic" class="topic-badge">{{ g.topic }}</span>
              </div>
              <ul>
                <li v-for="(m, i) in g.members" :key="getMemberName(m) + '-' + i">
                  <span>{{ getMemberName(m) }}</span>
                  <!-- Ghost = elev, der ikke længere er i klassen -->
                  <span v-if="isGhostMember(m)" class="ghost-tag">(ikke i klassen)</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      <div class="actions">
        <button class="btn secondary" @click="$emit('close')">Luk</button>
        <!-- Kunne sessionen ikke læses, kan den heller ikke gendannes, og
             knappen vises ikke. -->
        <button v-if="!loadError" class="btn primary" @click="doRestore">Gendan denne session</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
  position: fixed; inset-block-start: 0; inset-inline-start: 0; inline-size: 100%; block-size: 100%; display: flex; justify-content: center; align-items: center;
  z-index: 2000;
}
.preview-modal {
  background: var(--bg-modal); backdrop-filter: var(--glass-blur-heavy); padding: 32px; border-radius: var(--radius-lg);
  inline-size: 90vw; max-inline-size: 1200px; max-block-size: 85vh;
  display: flex; flex-direction: column;
  position: relative; box-shadow: var(--shadow-float), var(--glass-inset);
  border: 1px solid var(--border-medium); color: var(--text-main);
}
.preview-name { margin: 0 0 16px; font-size: 16px; font-weight: 600; color: var(--text-heading, var(--text-main)); }
.preview-body {
  flex: 1; overflow-y: auto; padding: 10px;
  background: var(--bg-surface); border: 1px solid var(--border-medium); border-radius: 8px;
  margin-block-end: 20px;
}

.section { margin-block-end: 25px; }
.section h3 {
  border-block-end: 1px solid var(--border-medium); padding-block-end: 8px; margin-block-end: 12px;
}

.group-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
}

.group-card {
  background: var(--bg-surface); border: 1px solid var(--border-medium); border-radius: 8px;
  overflow: hidden;
}
/* Kortene her kan ikke trækkes i. De globale regler for gruppekort
   (style.css) løfter kortet ved hover, toner navnet og viser en "tag fat"-
   markør; det lover noget, forhåndsvisningen ikke kan. */
.group-card:hover {
  transform: none; background: var(--bg-surface); border-color: var(--border-medium);
}

.card-header {
  /* Kan emnet ikke stå ved siden af "Gruppe 1", får det sin egen linje under
     (648.). Ellers blev et langt ord delt midt i. */
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px;
  background: var(--bg-surface); border-block-end: 1px solid var(--border-medium);
  padding: 6px 10px;
}

.card-header h4 {
  margin: 0; padding: 0; background: none; border: none;
  font-size: 0.85rem; font-weight: 600;
}

.topic-badge {
  font-size: 0.75rem; color: var(--text-muted);
  background: var(--bg-surface-hover); padding: 2px 6px; border-radius: 4px;
  min-inline-size: 0; overflow-wrap: anywhere;
}

.group-card ul {
  list-style: none; padding: 4px 0; margin: 0;
}

.group-card li {
  padding: 2px 10px; font-size: 0.8rem; color: var(--text-main);
  display: flex; align-items: center;
}
.group-card li,
.group-card li:active { cursor: default; }
.group-card li:hover { background: transparent; }

/* Et langt navn går over to linjer, som på gruppekortene. Klippes det med
   "…", kan to elever med samme begyndelse ikke kendes fra hinanden. */
.group-card li span:not(.ghost-tag) {
  min-inline-size: 0; overflow-wrap: anywhere;
}

/* Dæmpet "(ikke i klassen)" ved elever, der ikke findes i klassen længere (ingen emoji, jf. projektets regel) */
.ghost-tag {
  margin-inline-start: 6px; font-size: 0.7rem; font-style: italic; color: var(--text-muted);
  flex-shrink: 0;
}

.error-state {
  color: var(--color-error); padding: 20px; text-align: center;
}

.actions { display: flex; justify-content: flex-end; gap: 10px; }
.btn { block-size: 34px; padding: 0 20px; border-radius: 8px; border: none; font-weight: 600; cursor: pointer; font-size: 12px; }
.btn.primary { background: var(--primary); color: var(--text-on-primary); }
.btn.primary:hover { background: var(--primary-hover); }
.btn.secondary { background: var(--bg-surface); color: var(--text-muted); }
.btn.secondary:hover { background: var(--bg-surface-hover); }
</style>
