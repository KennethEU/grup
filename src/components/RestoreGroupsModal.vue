<script setup>
// Gendan grupper: to indgange, én forhåndsvisning, én anvend-knap.
//
// Al logikken bor i restoreGroups.js, hvor den er dækket af unit-tests.
// Det her vindue tegner planen og lader læreren rette de steder, hvor
// programmet ikke må gætte: et navn, der passer på to elever, og et navn, der
// ikke findes i klassen.
import { ref, computed, watch, onMounted } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { memberDisplayName, buildStudentIndex } from '../js/modules/students.js';
// Elevnavne med semikolon imellem, når et navn selv har et komma (nameList.js).
import { joinNames } from '../js/modules/nameList.js';
import * as rg from '../js/modules/restoreGroups.js';
import { shownRows } from '../js/modules/columnOrders.js';
import { sameNameDetailById } from '../js/modules/lookups.js';

const props = defineProps({
    startTab: { type: String, default: 'text' }
});
const emit = defineEmits(['close']);

const tab = ref('text');
const rawText = ref('');
const textError = ref('');
const orphans = ref([]);
// Udskriftens matrixgrupper står under stamgrupperne og læses ikke.
const skippedMatrix = ref(false);
const column = ref('');
const markAbsent = ref(true);

// Grupperne som de er slået op i klassen. Items redigeres direkte herfra
// (rowId og action), og planen nedenfor regner sig selv om.
const resolution = ref(null);

const data = computed(() => state.currentClass?.data || []);
const displayColumn = computed(() =>
    state.displayColumn || state.currentClass?.columns?.[0] || '');

// ── Fane 2: kandidatkolonnerne ──
const candidates = computed(() =>
    rg.candidateColumns(data.value, state.currentClass?.columns || [], displayColumn.value));
const selectedCandidate = computed(() =>
    candidates.value.find(c => c.column === column.value) || null);

// ── Planen ──
const plan = computed(() => {
    if (!resolution.value) return null;
    return rg.buildPlan({
        groups: resolution.value.groups,
        data: data.value,
        displayColumn: displayColumn.value,
        markAbsent: markAbsent.value,
        existingGroups: state.storedStandardGroups || [],
        classTopics: state.currentClass?.topics || []
    });
});

// Ét opslagskort pr. elevliste: nameOf kaldes for hver elev i de tre lister
// herunder, og uden kortet gennemløb hvert kald hele klassen.
// Ved ens navne står det, der skiller dem ad, som i listen over usikre
// navne: "Emil Hansen (Dreng, 4)" (sameNameDetailById i lookups.js).
const studentIndex = computed(() => buildStudentIndex(data.value));
const nameOf = (rowId) => {
    const name = memberDisplayName(rowId, data.value, displayColumn.value, studentIndex.value);
    const detail = sameNameDetailById.value.get(String(rowId ?? '').trim());
    return detail ? `${name} (${detail})` : name;
};

const ambiguousItems = computed(() => flatten(it => it.status === 'ambiguous'));

// Valget "Ingen af dem: tilføj som ny elev" i "Hvem er hvem?". Værdien kan
// ikke være et elev-id (de har ingen mellemrum).
const ADD_NEW = 'tilføj ny';
const ambiguousValue = (it) => (it.action === 'add' ? ADD_NEW : (it.rowId ?? ''));
function chooseAmbiguous(it, value) {
    if (value === ADD_NEW) {
        it.action = 'add';
        it.rowId = null;
    } else {
        it.action = 'bind';
        it.rowId = value || null;
    }
}
// "Spring navnet over" af og på igen: tilbage til det, der var valgt.
// rowId bliver stående under skip, men "tilføj som ny elev" står kun i
// action. Uden det blev "Ingen af dem" til "Vælg elev …", og knappen var
// spærret igen (471. gennemsyn).
function skipAmbiguous(it, skip) {
    if (skip) {
        it.addBeforeSkip = it.action === 'add';
        it.action = 'skip';
    } else {
        it.action = it.addBeforeSkip ? 'add' : 'bind';
    }
}
const unmatchedItems = computed(() => flatten(it => it.status === 'unmatched'));

function flatten(pred) {
    if (!resolution.value) return [];
    const out = [];
    resolution.value.groups.forEach(g => {
        (g.items || []).forEach(it => { if (pred(it)) out.push({ it, groupNo: g.number }); });
    });
    return out;
}

const absentNames = computed(() => (plan.value?.willBeAbsent || []).map(nameOf));
const presentNames = computed(() => (plan.value?.willBePresent || []).map(nameOf));
// Står på listen med "(fraværende)": placeres i gruppen, men forbliver væk.
const stayAbsentNames = computed(() => (plan.value?.willStayAbsent || []).map(nameOf));

const canRestore = computed(() => !!plan.value && plan.value.blocking.length === 0);

// ── Læs kilden ──

function readText() {
    orphans.value = [];
    skippedMatrix.value = false;
    const res = rg.parseGroupsText(rawText.value);
    if (res.error) {
        textError.value = res.error;
        resolution.value = null;
        return;
    }
    textError.value = '';
    orphans.value = res.orphans;
    skippedMatrix.value = !!res.skippedMatrix;
    // Klassens emner: et emne på sin egen linje under overskriften (som i
    // udskriften) bliver gruppens emne og ikke en ny elev.
    resolution.value = rg.resolveTextGroups(res.groups, data.value, displayColumn.value,
        state.currentClass?.topics || [],
        { columns: state.currentClass?.columns, hiddenColumns: state.currentClass?.hiddenColumns,
            // "nr. 3 i elevlisten" tælles, som elevlisten står (sorteret).
            order: shownRows(state.currentClass, state.sortState) });
}

function readColumn() {
    if (!column.value) { resolution.value = null; return; }
    resolution.value = rg.parseGroupsColumn(column.value, data.value);
}

// Kun når kolonne-fanen faktisk er fremme. Ellers ville `onMounted`s forvalg
// af kolonnen vise en forhåndsvisning, mens læreren står på tekst-fanen med
// et tomt felt.
watch(column, () => { if (tab.value === 'column') readColumn(); });

watch(tab, (t) => {
    resolution.value = null;
    textError.value = '';
    orphans.value = [];
    skippedMatrix.value = false;
    if (t === 'column') readColumn();
});

// Skriver læreren videre i feltet, passer den gamle oplæsning ikke længere.
// Det gælder også fejlen: den handlede om teksten, før den blev rettet, og
// feltet skal ikke blive ved med at hedde ugyldigt (aria-invalid).
watch(rawText, () => {
    if (tab.value !== 'text') return;
    if (resolution.value) resolution.value = null;
    textError.value = '';
});

function restore() {
    if (!canRestore.value) return;
    if (rg.applyPlan(plan.value)) emit('close');
}

onMounted(() => {
    if (!state.currentClass) { emit('close'); return; }
    column.value = rg.bestCandidateColumn(candidates.value);
    tab.value = props.startTab === 'column' && candidates.value.length > 0 ? 'column' : 'text';
    if (tab.value === 'column') readColumn();
});

const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-restore" @click.self="onBackdropClick">
    <div class="modal-content">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">&times;</button>

      <h2 id="dlg-restore">Gendan grupper</h2>
      <p class="subtitle">
        Hent en gruppeopdeling du har brugt før, enten fra en liste du har
        kopieret, eller fra en kolonne du har gemt i elevlisten.
      </p>

      <!-- aria-pressed: hvilken af de to kilder der er valgt, ses ikke kun i farven. -->
      <div class="tabs" role="group" aria-label="Hent grupperne fra">
        <button :class="{ active: tab === 'text' }" :aria-pressed="tab === 'text'" @click="tab = 'text'">Fra tekst</button>
        <button :class="{ active: tab === 'column' }" :aria-pressed="tab === 'column'" @click="tab = 'column'">Fra kolonne</button>
      </div>

      <div class="scroll-body">
        <!-- ── Trin 1: kilden ── -->
        <div v-if="tab === 'text'" class="form-group">
          <label for="rg-text">Indsæt listen</label>
          <textarea id="rg-text" v-model="rawText" class="paste-area" rows="8"
                    :aria-invalid="textError ? 'true' : undefined"
                    :aria-describedby="textError ? 'rg-text-fejl' : undefined"
                    placeholder="Gruppe 1&#10;Emma Hansen&#10;Oliver Nielsen&#10;&#10;Gruppe 2&#10;Ida Pedersen"></textarea>
          <!-- Fejlen kommer efter et tryk på "Læs listen", og fokus bliver på
               knappen. Uden live-regionen hørte en skærmlæser intet. -->
          <div aria-live="polite">
            <p v-if="textError" id="rg-text-fejl" class="error-box">{{ textError }}</p>
          </div>
          <button class="btn ghost read-list-btn" @click="readText" :disabled="!rawText.trim()">Læs listen</button>
        </div>

        <div v-else class="form-group">
          <label for="rg-col">Kolonne</label>
          <select v-if="candidates.length" id="rg-col" v-model="column" class="full-width">
            <option v-for="c in candidates" :key="c.column" :value="c.column">
              {{ c.column }}: {{ c.groups }} {{ c.groups === 1 ? 'gruppe' : 'grupper' }}, {{ c.students }} {{ c.students === 1 ? 'elev' : 'elever' }} ({{ joinNames(c.sample) }} …)
            </option>
          </select>
          <p v-if="selectedCandidate && selectedCandidate.blank > 0" class="section-note">
            {{ selectedCandidate.blank }}
            {{ selectedCandidate.blank === 1 ? 'elev har' : 'elever har' }} en tom celle i
            "{{ column }}" og kommer ikke i nogen gruppe.
          </p>
          <p v-if="!candidates.length" class="note">
            Ingen af kolonnerne i elevlisten ligner en gruppekolonne. Gem en
            gruppeopdeling med "Gem som kolonne" først.
          </p>
        </div>

        <!-- ── Trin 2: forhåndsvisningen ── -->
        <!-- Live-region, der altid står der: forhåndsvisningen dukker op under
             knappen, mens fokus bliver på "Læs listen" (eller i kolonnevalget).
             Opsummeringen siges højt, også når tallene ændrer sig. -->
        <div aria-live="polite">
          <div v-if="plan" class="preview-head">
            <strong>{{ plan.groups.length }}</strong>
            {{ plan.groups.length === 1 ? 'gruppe' : 'grupper' }} med
            <strong>{{ plan.memberCount }}</strong>
            {{ plan.memberCount === 1 ? 'elev' : 'elever' }}.
            <template v-if="plan.replaces.count > 0">
              {{ plan.replaces.count }} nuværende
              {{ plan.replaces.count === 1 ? 'gruppe' : 'grupper' }} erstattes<template
                v-if="plan.replaces.lockedNames.length">, heraf {{ plan.replaces.lockedNames.length === 1 ? 'én låst' : 'låste' }}:
                {{ plan.replaces.lockedNames.join(', ') }}</template>.
            </template>
          </div>
        </div>

        <template v-if="plan">

          <p v-if="plan.newTopics.length" class="note">
            {{ plan.newTopics.length === 1 ? 'Emnet' : 'Emnerne' }}
            "{{ plan.newTopics.join('", "') }}" tilføjes til klassens emneliste.
            Så tæller de med, når antallet af grupper regnes ud næste gang.
          </p>

          <p v-if="plan.mostlyUnknown" class="error-box">
            {{ plan.newStudents.length }} af {{ plan.memberCount }} navne står
            ikke i "{{ state.currentClass?.name || state.currentClass?.filename }}". Er det den rigtige
            klasse? Trykker du videre, oprettes de som nye elever<template
              v-if="markAbsent && absentNames.length">, og resten af klassen markeres fraværende</template>.
          </p>

          <p v-if="plan.mergedNumbers.length" class="note">
            {{ plan.mergedNumbers.length === 1 ? 'Gruppe' : 'Grupperne' }}
            {{ plan.mergedNumbers.join(', ') }} stod mere end ét sted i listen
            og er slået sammen.
          </p>

          <p v-if="plan.emptyGroups.length" class="note">
            {{ plan.emptyGroups.length === 1 ? 'Gruppe' : 'Grupperne' }}
            {{ plan.emptyGroups.join(', ') }} står på listen uden elever og bliver
            {{ plan.emptyGroups.length === 1 ? 'et tomt kort' : 'tomme kort' }}.
          </p>

          <p v-if="orphans.length" class="note">
            {{ orphans.length }} {{ orphans.length === 1 ? 'linje stod' : 'linjer stod' }}
            før den første gruppeoverskrift og kom ikke med:
            {{ joinNames(orphans.slice(0, 3)) }}<span v-if="orphans.length > 3"> …</span>
          </p>

          <p v-if="skippedMatrix" class="note">
            Matrixgrupperne nederst i teksten er ikke læst. Gendan henter kun
            stamgrupperne.
          </p>

          <!-- Hvem er hvem? Programmet gætter aldrig her. -->
          <section v-if="ambiguousItems.length" class="section">
            <p class="field-heading">Hvem er hvem?</p>
            <p class="section-note">
              Navnet passer på flere elever. Vælg, hvem det er. Programmet må ikke gætte.
            </p>
            <div v-for="(row, i) in ambiguousItems" :key="'amb' + i" class="row">
              <div :id="'rg-amb-' + i" class="row-name">{{ row.it.raw }} <span class="muted">· Gruppe {{ row.groupNo }}</span></div>
              <!-- Sidste valg: ingen af dem. "Emil" alene kan være en ny elev,
                   når klassen har Emil Hansen og Emil Berg (470. gennemsyn).
                   Valget står i action, ikke i rowId (chooseAmbiguous). -->
              <select :value="ambiguousValue(row.it)" class="full-width" :aria-label="`Hvilken elev er \u201d${row.it.raw}\u201d?`" :disabled="row.it.action === 'skip'"
                      @change="chooseAmbiguous(row.it, $event.target.value)">
                <option value="">Vælg elev …</option>
                <option v-for="c in row.it.candidates" :key="c.rowId" :value="c.rowId">
                  {{ c.label }} ({{ c.detail }})
                </option>
                <option :value="ADD_NEW">Ingen af dem: tilføj som ny elev</option>
              </select>
              <!-- Uden den her ville knappen være død, hvis ingen af de to
                   elever er den rigtige. -->
              <!-- Står der flere navne, hedder alle afkrydsningerne "Spring
                   navnet over". aria-describedby siger hvilket navn. -->
              <label class="choice skip-line">
                <input type="checkbox"
                       :aria-describedby="'rg-amb-' + i"
                       :checked="row.it.action === 'skip'"
                       @change="skipAmbiguous(row.it, $event.target.checked)">
                <span>Spring navnet over</span>
              </label>
            </div>
          </section>

          <!-- Navne, der ikke findes i klassen -->
          <section v-if="unmatchedItems.length" class="section">
            <p class="field-heading">Se efter her</p>
            <p class="section-note">
              De her navne står ikke i klassen. En ny elev får kun sit navn.
              De øvrige kolonner er tomme, og reglerne kan ikke måle på eleven.
            </p>
            <div v-for="(row, i) in unmatchedItems" :key="'unm' + i" class="row">
              <!-- "ikke i klassen": eleven var slettet, da listen blev kopieret,
                   og findes ikke nu. Derfor står "Spring over" valgt
                   (resolveTextGroups i restoreGroups.js). -->
              <div :id="'rg-unm-' + i" class="row-name">{{ row.it.raw }} <span class="muted">· Gruppe {{ row.groupNo }}<template v-if="row.it.gone"> · ikke i klassen</template></span></div>
              <!-- Radiogruppen får navnet fra rækken. Ellers hed hver række
                   bare "Tilføj som ny elev", "Spring over", uden at sige for
                   hvilket navn. -->
              <div class="choices" role="radiogroup" :aria-labelledby="'rg-unm-' + i">
                <label v-if="row.it.suggestion" class="choice">
                  <input type="radio" :name="'ukendt-' + i" :value="'bind'" v-model="row.it.action">
                  <span>Er det <strong>{{ row.it.suggestion.label }}</strong>?</span>
                </label>
                <label class="choice">
                  <input type="radio" :name="'ukendt-' + i" :value="'add'" v-model="row.it.action">
                  <span>Tilføj som ny elev</span>
                </label>
                <label class="choice">
                  <input type="radio" :name="'ukendt-' + i" :value="'skip'" v-model="row.it.action">
                  <span>Spring over</span>
                </label>
              </div>
            </div>
          </section>

          <!-- Fravær -->
          <section class="section">
            <p class="field-heading">Fravær</p>
            <label class="checkline">
              <input type="checkbox" v-model="markAbsent">
              <span>
                Markér de elever der ikke står på listen som fraværende
                <template v-if="absentNames.length">({{ absentNames.length }})</template>
              </span>
            </label>
            <p v-if="markAbsent && absentNames.length" class="section-note">
              {{ joinNames(absentNames) }}
            </p>
            <p v-if="markAbsent && presentNames.length" class="section-note">
              {{ presentNames.length }}
              {{ presentNames.length === 1 ? 'elev der stod fraværende, sættes' : 'elever der stod fraværende, sættes' }}
              til stede: {{ joinNames(presentNames) }}
            </p>
            <p v-if="markAbsent && stayAbsentNames.length" class="section-note">
              {{ stayAbsentNames.length }}
              {{ stayAbsentNames.length === 1 ? 'elev står' : 'elever står' }}
              med "(fraværende)" på listen. {{ stayAbsentNames.length === 1 ? 'Eleven' : 'De' }} placeres i gruppen og markeres
              fraværende: {{ joinNames(stayAbsentNames) }}
            </p>
          </section>

        </template>

        <!-- Det, der står i vejen for at gendanne. Fast live-region, så det
             siges højt, når det dukker op eller ændrer sig, og Gendan-knappen
             peger på det, så det også høres ved den gråtonede knap. -->
        <div aria-live="polite">
          <div v-if="plan && plan.blocking.length" id="rg-blokerer" class="error-box">
            <div v-for="(b, i) in plan.blocking" :key="'blk' + i">{{ b }}</div>
          </div>
        </div>
      </div>

      <!-- ── Trin 3 ── -->
      <div class="modal-single-action">
        <button class="btn secondary" @click="$emit('close')">Annuller</button>
        <button class="btn primary full-width" :disabled="!canRestore"
                :aria-describedby="plan && plan.blocking.length ? 'rg-blokerer' : undefined"
                @click="restore">
          <template v-if="plan">
            Gendan {{ plan.groups.length }} {{ plan.groups.length === 1 ? 'gruppe' : 'grupper' }}
          </template>
          <template v-else>Gendan grupper</template>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
  position: fixed; inset-block-start: 0; inset-inline-start: 0; inline-size: 100%; block-size: 100%; display: flex; justify-content: center; align-items: center;
  z-index: 2000;
}
.modal-content {
  box-sizing: border-box;
  inline-size: 90%; max-inline-size: 560px; position: relative;
  max-block-size: 88vh; display: flex; flex-direction: column;
}
h2 { margin: 0 0 2px 0; font-size: 16px; font-weight: 700; color: var(--text-heading); }
.subtitle { margin: 0 0 16px 0; color: var(--text-muted); font-size: 12px; line-height: 1.5; }

/* Kun indholdet ruller. Overskrift, faner og knappen bliver stående. */
.scroll-body { overflow-y: auto; flex: 1; min-block-size: 0; margin-block-end: 16px; }
/* Resten må ikke krympe. Ellers klemmes "Gendan grupper"-knappen på en lav
   skærm eller med 150 % zoom, mens listen ovenover har plads at rulle af. */
.modal-content > :not(.scroll-body) { flex-shrink: 0; }

/* Fanerne: tekst med understregning, som Aftalers faner. Ink, ikke blå:
   blåt er forbeholdt hovedhandlingen og den øverste fane. (Stod før som
   html.grup-regler i vinduer.css, 268. gennemsyn.) */
.tabs {
  display: flex; gap: 4px; margin-block-end: 16px;
  padding-inline-start: 0; /* den globale .tabs har 16 px indrykning */
  border-block-end: 1px solid var(--rule);
}
.tabs button {
  flex: 0 0 auto; block-size: 36px; padding-inline: 12px; margin-block-end: -1px;
  border: none; border-block-end: 2px solid transparent; border-radius: 0;
  background: transparent; color: var(--ink-3);
  cursor: pointer; font-size: 12px; font-weight: 600;
  transition-property: var(--ctl-transition); transition-duration: 0.2s;
}
/* Første fane i flugt med resten af teksten */
.tabs button:first-child { padding-inline-start: 0; }
.tabs button:hover { color: var(--ink); }
.tabs button.active { color: var(--ink); border-block-end-color: var(--ink); }

.form-group { margin-block-end: 16px; }
.form-group > label, .section > label,
.form-group > .field-heading, .section > .field-heading {
    margin-block: 0;
  display: block; font-weight: 700; margin-block-end: 5px; color: var(--text-muted);
  font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase;
}
.full-width {
  inline-size: 100%; block-size: 34px; padding: 0 10px; border: 1px solid var(--border-subtle);
  border-radius: 8px; font-size: 12px; font-weight: 600; box-sizing: border-box;
  background: var(--bg-select-option); color: var(--text-main); transition-property: var(--ctl-transition); transition-duration: 0.2s;
}
.full-width:hover { border-color: var(--primary); background: var(--bg-surface); }
.full-width:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 2px var(--primary-light); }

/* Tekstfeltet stod før som overtrumfning under html.grup i vinduer.css; det
   bruges kun her (300. gennemsyn). Fokus er den blå kant. */
.paste-area {
  inline-size: 100%; box-sizing: border-box; padding: 10px; border-radius: 8px;
  border: 1px solid var(--rule-2); background: var(--paper);
  color: var(--ink); font-size: 13px; font-weight: 500; line-height: 1.5; resize: vertical;
  margin-block-end: 8px; font-family: inherit;
}
.paste-area:hover { border-color: var(--ink-4); background: var(--paper); }
.paste-area:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px oklch(var(--primary-lch) / 14%); }

/* Opsummeringen og blokkene pr. elev er linjer med hårlinje, ikke kasser */
.preview-head {
  padding: 10px 2px; font-size: 12px; line-height: 1.6;
  border-block-end: 1px solid var(--rule); margin-block-end: 12px;
}
.section { margin-block-end: 16px; }
.section-note { margin: 4px 0 8px 0; font-size: 11px; line-height: 1.5; color: var(--ink-3); }

.row {
  padding-block: 10px; margin-block-end: 6px;
  border-block-end: 1px solid var(--rule);
}
.row-name { font-size: 13px; font-weight: 700; margin-block-end: 6px; color: var(--ink); }
.muted { color: var(--text-muted); font-weight: 500; }
.choices { display: flex; flex-direction: column; gap: 4px; }
.choice, .checkline {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  font-size: 12px; font-weight: 600; color: var(--text-main);
}
/* "Markér de elever …" i Fravær er en sætning ved et afkrydsningsfelt, ikke
   en etiket. Vælgeren skal slå vinduer.css' etiket-regel for
   `.section > label` (mono og versaler), derfor .modal-content foran. */
.modal-content .section > label.checkline {
  font-family: inherit; font-size: 13px; font-weight: 400;
  letter-spacing: normal; text-transform: none; color: var(--ink-2);
}
.choice input, .checkline input { accent-color: var(--primary); inline-size: 15px; block-size: 15px; }
.skip-line { margin-block-start: 6px; }
select:disabled { opacity: 0.5; }

.note {
  margin: 0 0 12px 0; padding: 10px 12px; border-radius: 8px; font-size: 11px; line-height: 1.5;
  background: var(--color-warning-bg); border: 1px solid var(--color-warning-border);
  color: var(--text-main);
}
/* Fejlen er en linje med en rød stribe til venstre, ingen flade, som noterne
   i de andre vinduer (stod før under html.grup i vinduer.css; 300. gennemsyn) */
.error-box {
  margin: 0 0 12px 0; padding-block: 2px; padding-inline: 12px 0;
  font-size: 12px; line-height: 1.5; white-space: pre-line;
  background: transparent; border: none; border-inline-start: 2px solid var(--color-error);
  border-radius: 0; color: var(--ink-2);
}

.btn {
  block-size: 34px; padding: 0 18px; border-radius: 8px; border: none;
  font-weight: 600; cursor: pointer; font-size: 12px; transition-property: var(--ctl-transition); transition-duration: 0.2s;
}
.btn.primary { background: var(--primary); color: var(--text-on-primary); }
.btn.primary:hover:not(:disabled) { background: var(--primary-hover); }
.btn.ghost {
  background: var(--bg-surface); color: var(--text-main); border: 1px solid var(--border-subtle);
}
.btn.ghost:hover:not(:disabled) { border-color: var(--primary); }
/* "Læs listen" er en sekundær handling: blød flade, ingen ramme */
.btn.ghost.read-list-btn { background: var(--paper-3); border: none; color: var(--ink); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
/* Annuller står ved siden af hovedknappen: lille og stille, mens hovedknappen
   tager resten af bredden. (vinduer.css overtager bunden.) */
.modal-single-action { display: flex; align-items: center; gap: 8px; }
.modal-single-action .btn.primary { flex: 1; inline-size: auto; }
</style>
