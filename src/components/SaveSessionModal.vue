<script setup>
import { ref, computed, onMounted } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import * as history from '../js/modules/history.js';
import { UI_NAMES } from '../js/modules/page.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';

const emit = defineEmits(['close']);

const sessionName = ref('');
const sessionType = ref('standard');

// "Matrixgrupper" kan kun vælges, når der ER en matrix, og den passer til
// stamgrupperne. En forældet matrix må ikke gemmes og senere komme tilbage
// som gyldig. saveCurrentSession() tjekker det samme: dér er beslutningen,
// her er det bare knappen.
//
// Flaget alene siger ikke, at der ER en gammel matrix: en stam-generering
// sætter det altid, også i en klasse, der aldrig har haft en. Uden tjekket
// ville læreren få at vide, at "matrixen er dannet ud fra dine forrige
// stamgrupper", om en matrix, der ikke findes.
const hasMatrix = computed(() =>
    Array.isArray(state.storedMatrixGroups) && state.storedMatrixGroups.length > 0);
const matrixStale = computed(() => hasMatrix.value && !!state.matrixGroupsStale);
const matrixAvailable = computed(() => hasMatrix.value && !state.matrixGroupsStale);

// Et standardnavn at starte med
onMounted(() => {
    const date = new Date().toLocaleDateString('da-DK', { day: 'numeric', month: 'long' });
    const className = state.currentClass ? state.currentClass.name : 'Session';
    // Komma, ikke " - ": UI-tekst har ingen tankestreger, og en bindestreg
    // med mellemrum læses som én.
    sessionName.value = `${className}, ${date}`;
    // Står læreren i Matrix, er det matrixen, hun kigger på og vil gemme.
    // "Matrixgrupper" gemmer stamgrupperne med, så intet går tabt ved at
    // vælge den. Kun når matrixen kan gemmes (matrixAvailable).
    if (state.activeView === 'matrix' && matrixAvailable.value) {
        sessionType.value = 'matrix';
    }
});

// Sætningen om de sessioner, udrensningen tog, eller ingenting. Højst tre
// navne, som "Slet de valgte" i Historik.
const PRUNE_REASON = 'fordi Historik højst gemmer 50 sessioner pr. klasse og ingen over 90 dage.';
function prunedNote(names) {
    const list = Array.isArray(names) ? names : [];
    if (list.length === 0) return '';
    if (list.length === 1) return ` Den ældste session, "${list[0]}", er slettet, ${PRUNE_REASON}`;
    const shown = list.slice(0, 3).map(n => `"${n}"`);
    const rest = list.length - shown.length;
    const named = rest > 0
        ? `${shown.join(', ')} og ${rest} til`
        : `${shown.slice(0, -1).join(', ')} og ${shown[shown.length - 1]}`;
    return ` ${list.length} ældre sessioner (${named}) er slettet, ${PRUNE_REASON}`;
}

const save = () => {
    const name = sessionName.value.trim() || "Uden navn";
    const isMatrix = sessionType.value === 'matrix';

    // Giver null, når gemningen fejlede (fx fuldt lager). Så har history.js
    // allerede vist en fejlbesked, og vi må hverken melde succes eller gå til
    // en session, der ikke blev gemt.
    const saved = history.saveCurrentSession(name, isMatrix);
    if (!saved) {
        return;
    }

    // Læreren bliver på Grupper (forslag 285). Efter et gem vil hun typisk
    // vise grupperne for klassen eller skrive dem ud, og kvitteringen siger,
    // hvor sessionen ligger. Før skiftede vi selv til Historik.

    // `saved.name`, ikke det skrevne navn: findes navnet i forvejen, får
    // sessionen et tal bag ("Uge 34 (2)"), og kvitteringen skal nævne det
    // navn, læreren skal lede efter i Historik.
    // Lugede lofterne en ældre session ud (saveCurrentSession), siges det her
    // i samme kvittering. Før forsvandt den ældste uden et ord (386.).
    if (window.notifySuccess) {
        window.notifySuccess(`Session "${saved.name}" gemt i historikken!` + prunedNote(saved.prunedNames));
    }

    emit('close');
};

// Enter i navnefeltet gemmer, som i Omdøb (PromptModal.vue). .prevent i
// skabelonen af samme grund som dér: ellers lukker vinduet, fokus springer
// tilbage til knappen, og samme Enter åbner vinduet igen.

// Fokus ind i vinduet ved åbning, fanget mens det er åbent, og tilbage
// til den knap, der åbnede det, ved luk. Se useModalFocus.js.
const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-gem-session" @click.self="onBackdropClick">
    <div class="modal-content">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">&times;</button>
      
      <h2 id="dlg-gem-session">Gem session</h2>
      
      <div class="form-group">
          <label for="gs-navn">Navn på session</label>
          <input
            id="gs-navn"
            v-model="sessionName"
            type="text"
            class="full-width"
            autofocus
            @keydown.enter.prevent="save"
          >
      </div>

      <!-- Valget vises kun, når klassen HAR en matrix (også en forældet, så
           læreren får forklaringen). Uden matrix er der kun stamgrupperne at
           gemme, og en grå knap med "ingen matrixgrupper endnu" er bare støj
           for den lærer, der aldrig bruger matrix. -->
      <div v-if="hasMatrix" class="form-group">
          <!-- role=radiogroup + aria-labelledby: man hører spørgsmålet, når
               man lander på den første valgmulighed. En løs <label> uden en
               kontrol at pege på springes over. -->
          <!-- Etiketterne siger, hvad der faktisk gemmes (572. gennemsyn):
               "matrix" gemmer stamgrupperne med (saveCurrentSession), og
               Historik kalder det "Stamgrupper + matrixgrupper". Før stod der
               "Stamgrupper (Runde 1)" og "Matrixgrupper (Runde 2)", så en
               lærer kunne tro, at hun skulle gemme to gange for at få begge. -->
          <p id="gs-type" class="field-heading">Hvad vil du gemme?</p>

          <div class="radio-group" role="radiogroup" aria-labelledby="gs-type">
              <label class="radio-option">
                  <input type="radio" name="sessionstype" v-model="sessionType" value="standard">
                  <span class="radio-label">
                      Kun <strong>stamgrupperne</strong>
                  </span>
              </label>

              <label class="radio-option" :class="{ disabled: !matrixAvailable }">
                  <input
                    type="radio"
                    name="sessionstype"
                    v-model="sessionType"
                    value="matrix"
                    :disabled="!matrixAvailable"
                    :aria-describedby="matrixAvailable ? null : 'gs-matrix-note'"
                  >
                  <span class="radio-label">
                      <strong>Stamgrupperne og matrixgrupperne</strong>
                      <span v-if="matrixStale" id="gs-matrix-note" class="radio-note">
                          Matrixen er dannet ud fra dine forrige stamgrupper. Gå til {{ UI_NAMES.matrix }}, og tryk {{ UI_NAMES.generateMatrix }}.
                      </span>
                  </span>
              </label>
          </div>
      </div>

      <div class="actions">
          <button class="btn secondary" @click="$emit('close')">Annuller</button>
          <button class="btn primary" @click="save">Gem session</button>
      </div>

    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset-block-start: 0;
  inset-inline-start: 0;
  inline-size: 100%;
  block-size: 100%;
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 2000;
}

.modal-content {
  inline-size: 90%;
  max-inline-size: 450px;
  position: relative;
}

h2 { margin: 0 0 16px 0; font-size: 16px; font-weight: 700; color: var(--text-heading); }

.form-group {
    margin-block-end: 16px;
}

.form-group > label,
.form-group > .field-heading {
    margin-block: 0;
    display: block;
    font-weight: 700;
    margin-block-end: 5px;
    color: var(--text-muted);
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
}

.full-width {
    inline-size: 100%;
    block-size: 34px;
    padding: 0 10px;
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    font-size: 12px;
    font-weight: 600;
    box-sizing: border-box;
    background: var(--bg-select-option);
    color: var(--text-main);
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.full-width:hover { border-color: var(--primary); background: var(--bg-surface); }
.full-width:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-light);
}

.radio-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

/* Valgene er linjer med en hårlinje imellem, ikke kasser (den rolige stil) */
.radio-option {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 2px;
    background: transparent;
    border: none;
    border-block-end: 1px solid var(--rule);
    border-radius: 0;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.radio-option:last-child { border-block-end: none; }

.radio-option:hover {
    background: var(--paper-2);
    border-color: var(--rule);
    box-shadow: none;
}

/* Radioknappen i ink, ikke blå: blåt er forbeholdt hovedhandlingen */
.radio-option input[type="radio"] {
    accent-color: var(--ink);
    inline-size: 15px;
    block-size: 15px;
}

.radio-label { font-size: 13px; font-weight: 600; color: var(--ink); }
.radio-label strong { font-weight: 700; }

/* Et valg, der ikke kan tages, skal se sådan ud og sige hvorfor lige under. */
.radio-option.disabled { cursor: not-allowed; }
.radio-option.disabled:hover { background: transparent; border-color: var(--rule); box-shadow: none; }
.radio-option.disabled strong { opacity: 0.55; }
/* Appens label-stil sætter versaler og spærring på alt i en label: fint til
   "STAMGRUPPER", ulæseligt til en hel sætning. Forklaringen skrives normalt. */
.radio-note {
    display: block;
    margin-block-start: 2px;
    font-size: 11px;
    font-weight: 500;
    line-height: 1.4;
    text-transform: none;
    letter-spacing: normal;
    color: var(--ink-3);
}

.actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-block-start: 20px;
}

.btn {
    block-size: 34px;
    padding: 0 18px;
    border-radius: 8px;
    border: none;
    font-weight: 600;
    cursor: pointer;
    font-size: 12px;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.btn.primary { background: var(--primary); color: var(--text-on-primary); }
.btn.primary:hover { background: var(--primary-hover); }

.btn.secondary { background: var(--bg-surface); color: var(--text-muted); border: 1px solid var(--border-subtle); }
.btn.secondary:hover { background: var(--bg-select-option); color: var(--text-main); border-color: var(--border-strong); }
</style>
