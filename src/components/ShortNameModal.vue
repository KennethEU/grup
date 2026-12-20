<script setup>
// ShortNameModal: vinduet til "Kort navn" (Kenneth 13/12 2026: "man skal
// kunne vælge selv, hvis man ikke er tilfreds med algoritmens valg").
//
// Programmets gæt står valgt fra start (pickShortNameInput). Læreren kan
// vælge en anden kolonne til fornavnet (eller hele navnet) og en kolonne til
// efternavnet, når de står hver for sig. Forhåndsvisningen viser de første
// elever med det korte navn, de får, før noget bliver ændret.
import { computed, ref, watch, onMounted } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import { useModalFocus, focusOnOpen } from '../composables/useModalFocus.js';
import { shortNameInputFrom, previewShortNames, looksLikeNames } from '../js/modules/shortNames.js';

const props = defineProps({
    columns: { type: Array, required: true },
    rows: { type: Array, required: true },
    target: { type: String, required: true },
    initialFirst: { type: String, default: '' },
    initialLast: { type: String, default: '' },
    exists: { type: Boolean, default: false },
});
const emit = defineEmits(['confirm', 'cancel']);

const firstCol = ref(props.initialFirst || props.columns[0] || '');
const lastCol = ref(props.initialLast || '');
// Findes kolonnen, fyldes kun tomme celler. Er den lavet ud fra en forkert
// kolonne, kan læreren lave alle forfra (rettelserne forsvinder; fortryd
// virker).
const overwrite = ref(false);
// Vælges efternavnets kolonne som fornavnets, forsvinder den fra listen
// "Efternavn fra", og feltet ville stå tomt. Så står der "Står i samme
// kolonne", som er det, programmet alligevel gør.
watch(firstCol, (c) => { if (lastCol.value === c) lastCol.value = ''; });

const input = computed(() => shortNameInputFrom(props.columns, firstCol.value, lastCol.value));
const preview = computed(() => previewShortNames(props.rows, input.value, props.target, 6, { overwrite: overwrite.value }));
// En blid advarsel, ikke en spærring: læreren har det sidste ord.
const notNames = computed(() => Boolean(firstCol.value) && !looksLikeNames(props.rows, firstCol.value));

function onConfirm() {
    if (input.value) emit('confirm', { first: input.value.first, last: input.value.last, overwrite: props.exists && overwrite.value });
}

const firstRef = ref(null);
onMounted(() => { if (firstRef.value) focusOnOpen(firstRef.value); });
const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('cancel') });
</script>

<template>
  <Teleport to="body">
    <Transition name="modal-fade">
      <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-short-name" @click.self="onBackdropClick">
        <div class="modal-content short-name-modal">
          <h2 id="dlg-short-name">Kort navn</h2>
          <p class="message">
            Gruppekortene viser fornavnet. Har to elever samme fornavn, kommer der
            bogstaver fra efternavnet med, fx "Emil H." og "Emil J.".
          </p>

          <label class="field">
            <span>Fornavn (eller hele navnet) fra</span>
            <span class="select-wrap">
              <select ref="firstRef" v-model="firstCol" class="select-field" data-testid="short-first">
                <option v-for="c in columns" :key="c" :value="c">{{ c }}</option>
              </select>
              <ChevronDown :size="14" class="chev" aria-hidden="true" />
            </span>
          </label>
          <label class="field">
            <span>Efternavn fra</span>
            <span class="select-wrap">
              <select v-model="lastCol" class="select-field" data-testid="short-last">
                <option value="">Står i samme kolonne</option>
                <option v-for="c in columns.filter(c => c !== firstCol)" :key="c" :value="c">{{ c }}</option>
              </select>
              <ChevronDown :size="14" class="chev" aria-hidden="true" />
            </span>
          </label>

          <p v-if="notNames" class="warning">Kolonnen "{{ firstCol }}" ligner ikke navne. Tjek forhåndsvisningen.</p>

          <div class="preview" data-testid="short-preview">
            <div class="preview-head">Sådan bliver det</div>
            <div v-for="(p, i) in preview" :key="i" class="preview-row">
              <span class="full">{{ p.full }}</span>
              <span class="arrow" aria-hidden="true">&rarr;</span>
              <span class="short">{{ p.short }}</span>
              <span v-if="p.kept" class="kept">beholdes</span>
            </div>
            <div v-if="!preview.length" class="preview-row empty">Ingen elever har et navn i kolonnen.</div>
          </div>
          <template v-if="exists">
            <label class="redo">
              <input v-model="overwrite" type="checkbox" data-testid="short-overwrite">
              <span>Lav alle korte navne forfra (også dem, du har rettet)</span>
            </label>
            <p v-if="!overwrite" class="message small">Kun tomme celler i "{{ target }}" bliver fyldt. Dine egne rettelser bliver stående.</p>
            <p v-else class="message small">Alle celler i "{{ target }}" bliver skrevet om. Du kan fortryde med Ctrl+Z.</p>
          </template>

          <div class="actions">
            <button class="btn secondary" @click="emit('cancel')">Annuller</button>
            <button class="btn primary" :disabled="!input || !preview.length" @click="onConfirm">
              {{ !exists ? 'Lav kolonnen' : overwrite ? 'Lav dem forfra' : 'Udfyld tomme celler' }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed; inset-block-start: 0; inset-inline-start: 0; inline-size: 100%; block-size: 100%;
  display: flex; justify-content: center; align-items: center;
  z-index: 2000;
}
.modal-content {
  inline-size: 90%; max-inline-size: 460px; position: relative;
  animation: modalPop 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes modalPop {
  from { opacity: 0; transform: scale(0.95) translateY(-8px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}
h2 { margin: 0 0 8px 0; font-size: 16px; font-weight: 700; color: var(--text-heading); }
.message { margin: 0 0 12px 0; font-size: 13px; color: var(--text-muted); line-height: 1.5; }
.message.small { font-size: 12px; margin-block-start: 8px; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-block-end: 8px; font-size: 13px; color: var(--ink); }
.select-wrap { position: relative; inline-size: 55%; display: flex; align-items: center; }
.select-wrap .chev { position: absolute; inset-inline-end: 10px; color: var(--text-muted); pointer-events: none; }
.select-field {
  inline-size: 100%; block-size: 32px; padding-block: 0; padding-inline: 8px 28px; cursor: pointer;
  border: 1px solid var(--rule-2); border-radius: 8px;
  font-size: 13px; background: var(--paper); color: var(--ink);
}
.select-field:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px oklch(var(--primary-lch) / 14%); }
.warning { margin: 4px 0 8px 0; font-size: 12px; color: var(--color-warning); }
.preview {
  margin-block-start: 8px; padding: 8px 12px;
  border: 1px solid var(--border-subtle); border-radius: 8px; background: var(--bg-surface);
}
.preview-head { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); margin-block-end: 4px; }
.preview-row { display: grid; grid-template-columns: 1fr auto 1fr 5.5em; align-items: baseline; gap: 8px; font-size: 13px; padding-block: 2px; }
.preview-row .full { color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview-row .arrow { color: var(--text-muted); }
.preview-row .short { font-weight: 600; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview-row .kept { text-align: end; }
.preview-row.empty { display: block; }
.preview-row .kept { font-size: 11px; color: var(--text-muted); }
.preview-row.empty { color: var(--text-muted); }
.redo { display: flex; align-items: center; gap: 8px; margin-block-start: 12px; font-size: 13px; color: var(--ink); cursor: pointer; }
.actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 16px; }
.btn {
  block-size: 34px; padding: 0 18px; border-radius: 8px; border: none;
  font-weight: 600; cursor: pointer; font-size: 12px; transition-property: var(--ctl-transition); transition-duration: 0.2s;
}
.btn.primary { background: var(--primary); color: var(--text-on-primary); }
.btn.primary:hover { background: var(--primary-hover); }
.btn.primary:disabled { opacity: 0.4; cursor: not-allowed; }
.btn.secondary { background: var(--bg-surface); color: var(--text-muted); border: 1px solid var(--border-subtle); }
.btn.secondary:hover { background: var(--bg-body); color: var(--text-main); border-color: var(--border-strong); }
.modal-fade-enter-active, .modal-fade-leave-active { transition: opacity 0.15s; }
.modal-fade-enter-from, .modal-fade-leave-to { opacity: 0; }
</style>
