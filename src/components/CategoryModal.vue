<script setup>
import { computed, nextTick, ref, watch, onMounted } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { saveAndConfirm } from '../js/modules/classActions.js';
import { pushUndo, discardLastUndoIfUnchanged, undoAddColumn } from '../js/modules/state.js';
import { teacherColumns } from '../js/modules/students.js';
import { canonicalSpellings, nfc, ownCell, valueKey } from '../js/modules/cells.js';
import { validateColumnName } from '../js/modules/columnActions.js';
import { setScaleNote } from '../js/modules/columnOrders.js';

const emit = defineEmits(['close']);

const columns = ref([]);
const sourceCol = ref('');
const newColName = ref('');
// `values` er en LISTE af valgte celleværdier, ikke en kommasepareret streng.
// En celleværdi kan selv indeholde et komma ("Ja, med støtte", karakteren
// "7,5"). Værdierne vælges blandt dem, der FAKTISK står i kildekolonnen, så
// kommaet er aldrig et skilletegn, og hun kan ikke skrive forkert.
const mappings = ref([
    { id: Date.now(), values: [], label: '' }
]);

// Samme faldgrube som i "Gem som kolonne": et navn, der allerede findes,
// betyder, at DEN kolonnes indhold bliver erstattet, og alt, der ikke rammer
// en kategori, bliver til "Andet". Skrives kildekolonnens eget navn, er
// originalværdierne væk. Advarslen står mens navnet skrives.
const willOverwrite = computed(() => {
    const n = nfc(newColName.value).trim();   // som validateColumnName
    return !!n && !!state.currentClass
        && Array.isArray(state.currentClass.columns)
        && state.currentClass.columns.includes(n);
});

onMounted(() => {
    if (state.currentClass && state.currentClass.columns) {
        columns.value = teacherColumns(state.currentClass.columns);
        // Udgangspunktet er første kolonne med få forskellige værdier (fx Køn).
        // Første kolonne er næsten altid Navn, og elevernes navne er
        // ubrugelige som kategori. Findes ingen, står vælgeren tom, og
        // læreren vælger selv.
        sourceCol.value = pickDefaultSource(columns.value);
    }
});

const MAX_DEFAULT_VALUES = 8;
function pickDefaultSource(cols) {
    const rows = state.currentClass?.data;
    const idColumn = state.currentClass?.id_column;
    for (const col of cols) {
        if (col === idColumn) continue;
        const distinct = canonicalSpellings(rows, col).size;
        if (distinct >= 2 && distinct <= MAX_DEFAULT_VALUES) return col;
    }
    return '';
}

const addMapping = () => {
    mappings.value.push({ id: Date.now() + Math.random(), values: [], label: '' });
};

const removeMapping = async (index) => {
    if (mappings.value.length > 1) {
        mappings.value.splice(index, 1);
    } else {
        // Ryd den sidste række i stedet for at fjerne den
        mappings.value[0].values = [];
        mappings.value[0].label = '';
    }
    // Krydset forsvinder med rækken, og fokus ville ende på <body>. Fokus går
    // til krydset i rækken, der rykker op, eller i den nye sidste række.
    await nextTick();
    const crosses = overlayRef.value?.querySelectorAll('.btn-icon.delete') || [];
    crosses[Math.min(index, crosses.length - 1)]?.focus();
};

// Kildekolonnens værdier, som de FAKTISK står i klassen.
//
// Store og små bogstaver foldes sammen (samme greb som opskriftens værdi-valg), og
// den hyppigste stavemåde vinder, så "Dreng" og "dreng" er ét valg, ikke to.
// Tomme celler er ikke en kategori og står derfor ikke på listen.
const valueOptions = computed(() => {
    const rows = state.currentClass?.data;
    if (!sourceCol.value || !Array.isArray(rows)) return [];
    return [...canonicalSpellings(rows, sourceCol.value).values()]
        .sort((a, b) => a.localeCompare(b, 'da', { numeric: true }));
});

// Skifter læreren kildekolonne, peger de valgte værdier på en kolonne, der
// ikke er der mere. De ryddes, ellers ville "Opret kolonne" ramme ingenting,
// uden at noget på skærmen røbede hvorfor.
watch(sourceCol, () => {
    mappings.value.forEach(m => { m.values = []; });
});

/** Er værdien allerede brugt i en ANDEN regelrække? Så kan den ikke vælges her. */
function takenElsewhere(value, index) {
    return mappings.value.some((m, i) => i !== index && m.values.includes(value));
}

function toggleValue(map, index, value) {
    if (takenElsewhere(value, index)) return;
    const at = map.values.indexOf(value);
    if (at === -1) map.values.push(value);
    else map.values.splice(at, 1);
}

const apply = () => {
    if (!state.currentClass) return;

    // Tom liste med vilje. Se willOverwrite: en eksisterende kolonne er et
    // valg her, et tomt eller internt "_"-navn er en fejl.
    const check = validateColumnName(newColName.value, []);
    if (!check.ok) {
        if (window.notifyInfo) window.notifyInfo(check.error);
        return;
    }
    const colName = check.name;

    if (!sourceCol.value) {
        window.notifyInfo?.('Vælg først den kolonne, du vil kategorisere efter.');
        return;
    }

    // En halvt udfyldt regelrække (værdier uden kategoriens navn) siges, før
    // noget skrives. Ellers ville hele kolonnen tavst blive "Andet".
    for (let i = 0; i < mappings.value.length; i++) {
        const m = mappings.value[i];
        const hasValues = m.values.length > 0;
        const label = m.label.trim();
        if (hasValues && !label) {
            window.notifyInfo?.(`Regel ${i + 1} mangler et navn på kategorien. Skriv det i feltet efter pilen.`);
            return;
        }
        if (label && !hasValues) {
            window.notifyInfo?.(`Regel ${i + 1} har ingen værdier. Klik de værdier, der skal hedde "${label}".`);
            return;
        }
    }

    // Regelrækkerne som små bogstaver, klar til sammenligning.
    const activeMappings = mappings.value
        .map(m => ({
            // Sammenligningen er stadig uden hensyn til store bogstaver:
            // listen viser ÉN stavemåde pr. værdi, men klassen kan have både
            // "Dreng" og "dreng" stående, og begge skal med.
            vals: m.values.map(valueKey).filter(Boolean),
            label: m.label.trim()
        }))
        .filter(m => m.label && m.vals.length > 0);

    if (activeMappings.length === 0) {
        window.notifyInfo?.('Klik mindst én værdi og skriv et navn på kategorien. Ellers bliver hele kolonnen "Andet".');
        return;
    }

    // 1. Kolonnen oprettes, hvis den ikke findes.
    const overwriting = state.currentClass.columns.includes(colName);
    let addedColumn = false;
    if (!overwriting) {
        state.currentClass.columns.push(colName);
        // Ny kolonne: billederne på fortryd-stakken får den med, når
        // værdierne er skrevet (undoAddColumn længere nede, fund 2.11).
        addedColumn = true;
    } else {
        // Overskrivning: skemaet er uændret, så fortryd kan bruges bagefter.
        pushUndo();
    }

    // 2. Hver elev får sin kategori.
    state.currentClass.data.forEach(student => {
        // valueKey: et tal 0 i cellen er en værdi, ikke en tom celle.
        // ownCell: kun en celle, rækken selv har, som i listen over værdier
        // (canonicalSpellings). Ellers læses en kolonne kaldt "constructor"
        // som JavaScripts egen funktion på en række, der mangler cellen.
        const sourceVal = valueKey(ownCell(student, sourceCol.value));

        // En tom celle betyder "ikke udfyldt", ikke en kategori (VIGTIG
        // invariant, se docs/grupper.md). Som "Andet" ville Fordel og Klyng
        // samle eleverne uden en værdi som en rigtig kategori. Tom ind, tom ud.
        if (sourceVal === '') {
            student[colName] = '';
            return;
        }

        // Første regel, værdien står i, giver kategorien. Ramte ingen regel: "Andet".
        const hit = activeMappings.find(m => m.vals.includes(sourceVal));
        student[colName] = hit ? hit.label : "Andet";
    });

    if (addedColumn) undoAddColumn(colName, state.currentClass.data);
    // Skrev overskrivningen præcis det, der stod, er der intet at fortryde,
    // og billedet fra pushUndo smides væk igen (557. gennemsyn).
    else discardLastUndoIfUnchanged();

    // Kategoriernes rækkefølge huskes til Ranger (428. gennemsyn). Skriver
    // læreren Lav, Middel, Høj som regel 1, 2 og 3, foreslår Ranger netop den
    // rækkefølge med "Andet" nederst, i stedet for den alfabetiske. Det er kun
    // et forslag: kolonnen er ikke rangeret, før læreren trykker "Gem
    // rækkefølge". rankSteps (i setScaleNote) tager samme navn én gang.
    setScaleNote(state.currentClass, colName, 'categories', activeMappings.map(m => m.label));

    // 3. Gem og luk. Den grønne kvittering venter på lagerets svar.
    saveAndConfirm(overwriting
        ? `Kolonnen '${colName}' er overskrevet.`
        : `Kolonne '${colName}' oprettet!`);
    emit('close');
};

// Fokus ind i vinduet ved åbning, fanget mens det er åbent, og tilbage
// til den knap, der åbnede det, ved luk. Se useModalFocus.js.
const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-kategoriser" @click.self="onBackdropClick">
    <div class="modal-content">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">&times;</button>
      
      <h2 id="dlg-kategoriser">Kategorisér data</h2>
      <p class="subtitle">Opret en ny kolonne baseret på værdier i en eksisterende.</p>
      
      <div class="row">
          <div class="form-group half">
              <label for="kat-kilde">Kildekolonne</label>
              <select id="kat-kilde" v-model="sourceCol" class="full-width">
                  <option value="" disabled>Vælg en kolonne</option>
                  <option v-for="col in columns" :key="col" :value="col">{{ col }}</option>
              </select>
          </div>

          <div class="form-group half">
              <label for="kat-navn">Navn på den nye kolonne</label>
              <input
                id="kat-navn"
                v-model="newColName"
                type="text"
                placeholder="F.eks. Niveau"
                class="full-width"
                :aria-describedby="willOverwrite ? 'kat-overskriv' : undefined"
                autofocus
              >
          </div>
      </div>

      <div class="mappings-section">
          <!-- Overskrift, ikke etiket: en <label> uden en kontrol at pege på
               er tom luft for en skærmlæser. -->
          <p class="field-heading">Regler (værdier &rarr; ny kategori)</p>
          <p class="field-hint">Klik de værdier, der skal samles under ét navn. Alt du ikke vælger, bliver til "Andet". Tomme celler forbliver tomme.</p>
          <div class="mapping-list">
              <div v-for="(map, index) in mappings" :key="map.id" class="mapping-row">
                  <div class="value-picker" role="group" :aria-label="`Regel ${index + 1}: værdier`">
                      <p v-if="!sourceCol" class="value-empty">
                        Vælg en kildekolonne, så vises dens værdier her.
                      </p>
                      <p v-else-if="valueOptions.length === 0" class="value-empty">
                        Der står ingen værdier i "{{ sourceCol }}".
                      </p>
                      <button
                        v-for="val in valueOptions"
                        :key="val"
                        type="button"
                        class="value-chip"
                        :class="{ picked: map.values.includes(val) }"
                        :disabled="takenElsewhere(val, index)"
                        :aria-pressed="map.values.includes(val)"
                        :title="takenElsewhere(val, index)
                            ? `\u201d${val}\u201d er allerede valgt i en anden regel`
                            : null"
                        @click="toggleValue(map, index, val)"
                      >{{ val }}</button>
                  </div>
                  <span class="arrow" aria-hidden="true">&rarr;</span>
                  <input
                    v-model="map.label"
                    type="text"
                    placeholder="Eks: Høj"
                    class="map-input label"
                    :aria-label="`Regel ${index + 1}: ny kategori`"
                  >
                  <!-- Ingen tabindex=-1: knappen skal kunne nås med tastaturet,
                       ellers kan en regelrække ikke fjernes uden mus. -->
                  <button
                    class="btn-icon delete"
                    @click="removeMapping(index)"
                    :title="`Fjern regel ${index + 1}`"
                    :aria-label="`Fjern regel ${index + 1}`"
                  >&times;</button>
              </div>
          </div>

          <button class="btn small dashed" @click="addMapping">+ Tilføj regel</button>
      </div>

      <!-- Advarslen dukker op, mens navnet skrives, langt fra feltet. Den
           faste live-region siger den højt, og feltet peger på den, så den
           også høres, når man går tilbage til feltet. Som i "Gem som kolonne". -->
      <div aria-live="polite">
        <p v-if="willOverwrite" id="kat-overskriv" class="overwrite-warning">
          Kolonnen "{{ newColName.trim() }}" findes allerede. Dens nuværende
          indhold bliver erstattet, og værdier der ikke rammer en regel, bliver
          til "Andet".
        </p>
      </div>

      <div class="actions">
          <button class="btn secondary" @click="$emit('close')">Annuller</button>
          <button class="btn primary" @click="apply">
            {{ willOverwrite ? `Overskriv "${newColName.trim()}"` : 'Opret kolonne' }}
          </button>
      </div>

    </div>
  </div>
</template>

<style scoped>
.overwrite-warning {
  margin: 0 0 12px 0; padding: 10px 12px; border-radius: 8px;
  background: var(--color-warning-bg); border: 1px solid var(--color-warning-border);
  color: var(--text-main); font-size: 12px; line-height: 1.5;
}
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
  max-inline-size: 600px;
  position: relative;
  max-block-size: 90vh;
  display: flex;
  flex-direction: column;
}

/* ── Typografi ── */
h2 {
    margin: 0 0 2px 0;
    font-size: 16px;
    font-weight: 700;
    color: var(--text-heading);
}

.subtitle {
    margin: 0 0 20px 0;
    color: var(--text-muted);
    font-size: 12px;
    line-height: 1.4;
}

/* ── Formularens opbygning ── */
.row {
    display: flex;
    gap: 12px;
    margin-block-end: 14px;
}
.half { flex: 1; }

.form-group { margin-block-end: 0; }
.form-group label {
    display: block;
    font-weight: 700;
    margin-block-end: 5px;
    color: var(--text-muted);
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
}

/* ── Felter og rullelister ── */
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
.full-width:hover {
    border-color: var(--primary);
    background: var(--bg-surface);
}
.full-width:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-light);
}

/* ── Oversættelserne ── */
.mappings-section {
    background: transparent;
    border: none;
    padding: 0;
    margin-block-end: 16px;
    overflow-y: auto;
    flex: 1;
}
/* Skrift, farve og versaler kommer fra vinduer.css' fælles etiket-regel
   (.field-heading), som alle vinduer deler. */
.mappings-section > .field-heading {
    display: block;
    margin: 0 0 8px 0;
}

.mapping-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-block-end: 6px;
}

/* Feltet "ny kategori": én hårlinje, grå kant under musen, blå ved fokus.
   Stod før som en overtrumfning under html.grup i vinduer.css (295. gennemsyn). */
.map-input {
    block-size: 36px;
    padding: 0 10px;
    border: 1px solid var(--rule-2);
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    background: var(--paper);
    color: var(--ink);
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.map-input:hover { border-color: var(--ink-4); background: var(--paper); }
.map-input:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 3px oklch(var(--primary-lch) / 14%);
}
.map-input.label { flex: 1; }

/* ── Værdivælgeren ──
   Ruller, når kolonnen har mange værdier: en klasseliste kan have 28
   forskellige navne, og de må ikke skubbe knapperne ud af vinduet.
   Ingen ramme og ingen flade: værdierne står direkte på papiret som tynde
   mærker. (Stod før som html.grup-regler i vinduer.css, 264. gennemsyn.) */
.value-picker {
    flex: 2;
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 4px;
    min-block-size: 34px;
    max-block-size: 96px;
    overflow-y: auto;
    padding: 0;
    border: none;
    border-radius: 8px;
    background: transparent;
}

.value-chip {
    border: 1px solid var(--rule-2);
    background: transparent;
    color: var(--ink-2);
    border-radius: 999px;
    padding: 3px 10px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.15s;
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
/* Hover er grå, ikke blå: blåt betyder valgt */
.value-chip:hover:not(:disabled) { border-color: var(--ink-4); color: var(--ink); }
/* Valgt = blå tekst på en svag blå tone (ikke fyldt blå) */
.value-chip.picked {
    background: oklch(var(--primary-lch) / 10%);
    border-color: transparent;
    color: var(--primary);
}
.value-chip:disabled { opacity: 0.35; cursor: not-allowed; }
.value-chip:focus-visible {
    outline: none;
    box-shadow: 0 0 0 2px var(--primary-light);
}

.value-empty {
    margin: 0;
    padding: 4px 6px;
    font-size: 11px;
    color: var(--text-muted);
}

.field-hint {
    margin: -4px 0 8px 0;
    font-size: 11px;
    color: var(--ink-3);
}

.arrow {
    color: var(--text-subtle);
    opacity: 0.5;
    font-size: 13px;
    font-weight: 800;
    flex-shrink: 0;
    -webkit-user-select: none;
    user-select: none;
}

/* Krydset, der fjerner en regel: gråt i ro, rødt ved hover uden flade.
   Stod før som en overtrumfning under html.grup i vinduer.css (291. gennemsyn). */
.btn-icon.delete {
    background: transparent;
    border: none;
    color: var(--ink-4);
    font-size: 1rem;
    cursor: pointer;
    inline-size: 24px;
    block-size: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 6px;
    flex-shrink: 0;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.btn-icon.delete:hover {
    background: transparent;
    color: var(--color-error);
}

/* "+ Tilføj regel" ligner opskriftens (.recipe__textbtn--accent): en blå
   tekstknap til venstre, ingen kasse i fuld bredde. `.modal-content` foran,
   så reglen slår vinduer.css' fælles `html.grup .modal-content .btn`
   (højde 36 px). Stod før under html.grup i vinduer.css (291. gennemsyn). */
.modal-content .btn.dashed {
    display: inline-flex;
    align-items: center;
    inline-size: auto;
    block-size: auto;
    margin-block-start: 2px;
    margin-inline-start: -8px;
    padding: 6px 8px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--primary);
    font-size: 13px;
    font-weight: 500;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.modal-content .btn.dashed:hover:not(:disabled) {
    background: var(--paper-3);
    color: var(--primary);
}

/* ── Knapperne ── */
.actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-block-start: auto;
    padding-block-start: 4px;
}

.btn {
    block-size: 34px;
    padding: 0 18px;
    border-radius: 8px;
    border: none;
    font-weight: 600;
    font-size: 12px;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.btn.primary { background: var(--primary); color: var(--text-on-primary); }
.btn.primary:hover { background: var(--primary-hover); }
.btn.secondary { background: var(--bg-surface); color: var(--text-muted); border: 1px solid var(--border-subtle); }
.btn.secondary:hover { background: var(--bg-select-option); color: var(--text-main); border-color: var(--border-strong); }

</style>
