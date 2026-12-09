<script setup>
// "Gerne med én af": læreren har markeret mindst to elever og vælger her,
// hvem af dem aftalen handler om (hovedpersonen). De andre bliver makkerne.
// Hovedpersonen kommer helst i gruppe med mindst én af dem, men det er ikke et
// krav, og hvem af makkerne det bliver, kan skifte fra gang til gang.
import { computed, ref } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { modalState } from '../js/modules/modalState.js';
import { memberDisplayName } from '../js/modules/students.js';
import { namesText } from '../js/modules/nameList.js';
import { handlePreferAction } from '../js/modules/classActions.js';
import { sameNameDetailById } from '../js/modules/lookups.js';

const emit = defineEmits(['close']);

// De markerede elever, i elevlistens rækkefølge (sat, da vinduet blev åbnet).
const students = computed(() => (modalState.preferChoiceIds || []).map(id => ({
    id,
    name: memberDisplayName(id, state.currentClass?.data || [], state.displayColumn),
    // To elever med samme navn skal kunne skilles ad i valget.
    detail: sameNameDetailById.value.get(id) || '',
})));

const main = ref('');

// I sætningen under valget står detaljen med, så "Emil Hansen kommer helst i
// gruppe med Emil Hansen" ikke kan læses på to måder.
const withDetail = (s) => (s.detail ? `${s.name} (${s.detail})` : s.name);
const others = computed(() => students.value.filter(s => s.id !== main.value).map(withDetail));
const mainLabel = computed(() => {
    const s = students.value.find(x => x.id === main.value);
    return s ? withDetail(s) : '';
});

function orList(names) {
    return namesText(names, 'eller');
}

function save() {
    if (!main.value) return;
    // Vinduet lukkes først: handlingen åbner selv Aftaler-vinduet bagefter.
    emit('close');
    handlePreferAction(main.value, modalState.preferChoiceIds || []);
}

const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-gerne" @click.self="onBackdropClick">
    <div class="modal-content" style="max-inline-size: 460px;">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">&times;</button>
      <h2 id="dlg-gerne">Gerne med én af</h2>
      <p class="subtitle">
        Hvem skal helst i gruppe med mindst én af de andre? Det er ikke et krav,
        og hvem af de andre det bliver, kan skifte fra gang til gang.
      </p>

      <div class="choice-list" role="radiogroup" aria-labelledby="dlg-gerne">
        <label v-for="s in students" :key="s.id" class="radio-option">
          <input type="radio" name="gerne-hovedperson" :value="s.id" v-model="main">
          <span>{{ s.name }}<span v-if="s.detail" class="name-detail"> ({{ s.detail }})</span></span>
        </label>
      </div>

      <p v-if="main" class="preview">
        <strong>{{ mainLabel }}</strong>
        kommer helst i gruppe med {{ orList(others) }}.
      </p>

      <div class="modal-single-action">
        <button class="btn secondary" @click="$emit('close')">Annuller</button>
        <button class="btn primary" :disabled="!main" @click="save">Lav aftalen</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
  position: fixed; inset-block-start: 0; inset-inline-start: 0; inline-size: 100%; block-size: 100%; display: flex; justify-content: center; align-items: center;
  z-index: 2000;
}
.modal-content { inline-size: 90%; position: relative; }
h2 { margin: 0 0 2px 0; font-size: 16px; font-weight: 700; color: var(--text-heading); }
.subtitle { margin: 0 0 14px 0; color: var(--text-muted); font-size: 12px; line-height: 1.5; }
.choice-list { max-block-size: 300px; overflow-y: auto; margin-block-end: 12px; }
/* Valgene er linjer med en hårlinje imellem, ikke kasser (den rolige stil) */
.radio-option {
  display: flex; align-items: center; gap: 10px; margin-block-end: 6px; cursor: pointer;
  padding: 8px 2px; background: transparent; border: none; border-block-end: 1px solid var(--rule); border-radius: 0;
  transition-property: var(--ctl-transition);
  transition-duration: 0.2s;
}
.radio-option:last-child { border-block-end: none; }
.radio-option:hover { background: var(--paper-2); border-color: var(--rule); box-shadow: none; }
/* Radioknappen i ink, ikke blå: blåt er forbeholdt hovedhandlingen */
.radio-option input[type="radio"] { accent-color: var(--ink); inline-size: 15px; block-size: 15px; }
.radio-option span { font-size: 12px; font-weight: 600; color: var(--text-main); }
/* Det, der skiller to ens navne ad: "(Dreng, 4, Lav)" */
.radio-option .name-detail { font-weight: 400; color: var(--text-muted); }
.preview { margin: 0 0 14px 0; font-size: 12px; line-height: 1.5; color: var(--text-main); }
.modal-single-action { display: flex; align-items: center; gap: 8px; }
.modal-single-action .btn.primary { flex: 1; inline-size: auto; }
</style>
