<script setup>
import { ref } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { buildGroupsClipboardText, writeGroupsToClipboard, staleMatrixBlocked } from '../js/modules/groupActions.js';

const emit = defineEmits(['close']);

const includeSource = ref(false);

function executeCopy() {
    // Vagten står også her, ikke kun på knappen: bliver matrixen forældet,
    // mens vinduet står åbent (en kørsel af stamgrupperne lander), skal den
    // gamle matrix stadig ikke i udklipsholderen.
    if (staleMatrixBlocked()) {
        emit('close');
        return;
    }
    // Teksten bygges af den DELTE funktion, så matrix-kopien viser de samme
    // navne som stamgruppe-kopien og gruppekortene.
    const text = buildGroupsClipboardText(
        state.activeView === 'matrix',
        includeSource.value
    );

    if (text === null) {
        if (window.notifyInfo) window.notifyInfo('Ingen grupper at kopiere.');
        emit('close');
        return;
    }

    writeGroupsToClipboard(text).then(ok => {
        // Modalen bliver stående ved fejl, så læreren kan prøve igen.
        if (ok) emit('close');
    });
}

// Fokus ind i vinduet ved åbning, fanget mens det er åbent, og tilbage
// til den knap, der åbnede det, ved luk. Se useModalFocus.js.
const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-kopier" @click.self="onBackdropClick">
    <div class="modal-content" style="max-inline-size: 450px;">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">&times;</button>

      <h2 id="dlg-kopier">Kopieringsindstillinger</h2>

      <p class="subtitle">Hvordan vil du kopiere navnene?</p>

      <div class="option-box">
        <label class="checkbox-label">
          <input type="checkbox" v-model="includeSource">
          <span class="checkbox-text">Inkludér kilde i parentes</span>
        </label>
        <div class="option-hint">
          F.eks.: "Peter (Grp 1 - Biologi)" i stedet for bare "Peter"
        </div>
      </div>

      <div class="actions">
        <button class="btn secondary" @click="$emit('close')">Annuller</button>
        <!-- autofocus: useModalFocus fokuserer ellers det første element, luk-krydset, og
             det fik en kraftig fokusring ved åbning. Hovedhandlingen er det naturlige sted. -->
        <button class="btn primary" autofocus @click="executeCopy">Kopiér nu</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
  position: fixed; inset-block-start: 0; inset-inline-start: 0; inline-size: 100%; block-size: 100%; display: flex; justify-content: center; align-items: center;
  z-index: 2000;
}
.modal-content { inline-size: 90%;
  position: relative;
}
h2 { margin: 0 0 2px 0; font-size: 16px; font-weight: 700; color: var(--text-heading); }
.subtitle { margin: 0 0 16px 0; color: var(--text-muted); font-size: 12px; }
/* Valget er en linje med en hårlinje under, ikke en kasse (den rolige stil) */
.option-box {
  margin-block-end: 20px; padding: 10px 2px; background: transparent;
  border: none; border-block-end: 1px solid var(--rule); border-radius: 0; box-shadow: none;
  transition-property: var(--ctl-transition); transition-duration: 0.2s;
}
.option-box:hover { background: var(--paper-2); border-color: var(--rule); box-shadow: none; }
.checkbox-label { display: flex; align-items: center; gap: 10px; cursor: pointer; }
/* Fluebenets farve (ink) kommer fra vinduer.css' fælles regel for alle vinduer. */
.checkbox-label input[type="checkbox"] { inline-size: 15px; block-size: 15px; }
/* Teksten og hjælpelinjen stod før som overtrumfninger under html.grup i
   vinduer.css; de bruges kun her (298. gennemsyn). */
.checkbox-text { font-weight: 600; font-size: 13px; color: var(--ink); }
.option-hint { margin-inline-start: 25px; margin-block-start: 4px; font-size: 11px; color: var(--ink-3); line-height: 1.4; }
.actions { display: flex; justify-content: flex-end; gap: 8px; }
.btn { block-size: 34px; padding: 0 18px; border-radius: 8px; border: none; font-weight: 600; cursor: pointer; font-size: 12px; transition-property: var(--ctl-transition); transition-duration: 0.2s; }
.btn.primary { background: var(--primary); color: var(--text-on-primary); }
.btn.primary:hover { background: var(--primary-hover); }
.btn.secondary { background: var(--bg-surface); color: var(--text-muted); border: 1px solid var(--border-subtle); }
.btn.secondary:hover { background: var(--bg-select-option); color: var(--text-main); border-color: var(--border-strong); }
</style>
