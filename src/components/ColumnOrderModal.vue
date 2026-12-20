<script setup>
// Ranger værdierne i en tekstkolonne: "Lav < Middel < Høj".
//
// "Ensartede" og "Balancér" kan kun arbejde med tal, så på en tekstkolonne
// gør de ingenting. Fortæller læreren
// rækkefølgen, lægger generation.js en skjult tal-kolonne ved siden af og peger
// de tre tal-regler over på den (se applyColumnOrders i columnOrders.js).
//
// Rangeringen gemmes på klassen som `columnOrders`, ikke i `settings`, som
// bliver erstattet, når man går tilbage til en tidligere kørsel.
import { ref, computed, onMounted } from 'vue';
import { GripVertical, ChevronUp, ChevronDown, ArrowDownToLine, ArrowUpToLine } from 'lucide-vue-next';
import { useModalFocus } from '../composables/useModalFocus.js';
import { useReorderDrag, useReorderKeys } from '../composables/useReorderDrag.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { autoSave, saveAndConfirm } from '../js/modules/classActions.js';
import { isInternalField } from '../js/modules/students.js';
import { columnIsNumeric, ownCell, valueKey } from '../js/modules/cells.js';
import { rankSteps, restoreRemovedRanking, suggestOrder, scaleOrder, scaleNotesFor, setScaleNote, alphabetical } from '../js/modules/columnOrders.js';

const props = defineProps({
    // Kolonnen, der skal rangeres, hvis vinduet er åbnet fra en advarsel om
    // netop den. Tom = læreren vælger selv.
    column: { type: String, default: '' },
});
const emit = defineEmits(['close']);

// Flere end det, og listen er ikke til at overskue, og en kolonne med så
// mange forskellige værdier er sjældent en skala.
const MAX_VALUES = 12;

const columns = computed(() => {
    const cls = state.currentClass;
    if (!cls || !Array.isArray(cls.columns)) return [];
    return cls.columns.filter(c => !isInternalField(c) && c !== '__MatrixSource__');
});

const selectedColumn = ref('');
const order = ref([]);      // værdierne i den rækkefølge læreren vil have
// Værdier, læreren har sat "Uden for skalaen" (430. gennemsyn). De gemmes
// ikke i rangeringen, så motoren regner dem som en tom celle, men i
// `scaleNotes`, så de ikke kommer tilbage som nye værdier næste gang.
const outside = ref([]);
const overlayRef = ref(null);
const tooMany = ref(false);
const valueCount = ref(0);

/**
 * De værdier eleverne FAKTISK har i kolonnen, i den rækkefølge de foreslås i.
 *
 * `numeric: true` er ikke en detalje. Uden den sorterer localeCompare rent
 * alfabetisk, og karakterskalaen ville blive foreslået som
 * "00 → 02 → 10 → 12 → 4 → 7". Trykker læreren bare "Gem", har hun så
 * fortalt motoren, at 7 er den højeste karakter, og "Ensartede" optimerer
 * stille på en forvansket skala.
 */
function uniqueValues(col) {
    const set = new Map();   // småt -> lærerens egen stavemåde
    for (const s of (state.currentClass?.data || [])) {
        // ownCell: en kolonne kaldt "constructor" må ikke læses som
        // JavaScripts egen funktion på en række, der mangler cellen.
        const v = String(ownCell(s, col) ?? '').trim();
        if (v === '') continue;
        const key = valueKey(v);
        if (!set.has(key)) set.set(key, v);
    }
    return alphabetical(set.values());
}

/**
 * Er kolonnen allerede tal? Så har den ingen brug for en rangering.
 *
 * Reglerne kan bruge den, som den er, og en rangering ville gøre skade: den
 * erstatter de rigtige afstande med 1, 2, 3 …, så springet 02→4 og springet
 * 10→12 pludselig vejer det samme. Vinduet siger det.
 */
const columnHasNumbers = computed(() =>
    !!selectedColumn.value && columnIsNumeric(state.currentClass?.data || [], selectedColumn.value));

function load(col) {
    selectedColumn.value = col;
    order.value = [];
    outside.value = [];
    tooMany.value = false;
    valueCount.value = 0;
    if (!col) return;

    const found = uniqueValues(col);
    valueCount.value = found.length;
    if (found.length > MAX_VALUES) {
        tooMany.value = true;
        return;
    }

    // En gemt rangering er lærerens egen sortering og skal respekteres. Værdier
    // der er kommet til bagefter, lægges nederst frem for at forsvinde. Så kan
    // hun flytte dem på plads i stedet for at starte forfra.
    const saved = (state.currentClass?.columnOrders || {})[col];
    const notes = scaleNotesFor(state.currentClass, col);
    // Uden for skalaen: læreren har valgt det før. De står under stregen,
    // også når ingen elev har værdien lige nu, og er aldrig "nye".
    const outsideKeys = new Set(notes.outside.map(valueKey));
    if (Array.isArray(saved) && saved.length) {
        // rankSteps: samme værdi kun ÉN gang (første vinder), som motoren
        // får trinene. En rangering fra en håndredigeret backup kan have
        // "Lav" og "lav" som to trin, og dubletten ville give et hul i
        // skalaen (Lav 1, Høj 3) og listen to rækker med samme værdi.
        //
        // Et trin, som ingen elev har lige nu, bliver stående (358.
        // gennemsyn). Motoren regner stadig med det, så uden det ville
        // listens tal lyve (Høj stod som 2, motoren regnede 3), og et Gem
        // slettede trinnet: en senere efternøler med "Middel" blev tom.
        const known = rankSteps(saved);
        const seen = new Set(known.map(valueKey));
        const added = found.filter(v => !seen.has(valueKey(v)) && !outsideKeys.has(valueKey(v)));
        order.value = [...known, ...added];
        outside.value = notes.outside.filter(v => !seen.has(valueKey(v)));
    } else {
        // Intet gemt: et forslag. Kolonnen fra Kategorisér i reglernes
        // rækkefølge, kendte skalaord (Lav, Middel, Høj) i skalaens, ellers
        // alfabetisk (suggestOrder i columnOrders.js, 424. og 428. gennemsyn).
        // Trykker læreren bare "Gem", er det den rækkefølge, motoren får.
        // Ukendte værdier ved siden af en skala ("Andet", "Ved ikke") står
        // fra start uden for skalaen, ikke som det højeste trin.
        const suggestion = suggestOrder(found.filter(v => !outsideKeys.has(valueKey(v))), notes);
        order.value = suggestion.order;
        outside.value = [...notes.outside, ...suggestion.outside];
    }
}

/**
 * Sæt en værdi uden for skalaen (430. gennemsyn). Den gemmes ikke i
 * rangeringen, og elever med den regnes som en tom celle, fx "Andet" fra
 * Kategorisér eller "Ved ikke".
 */
function takeOut(i) {
    const [v] = order.value.splice(i, 1);
    if (v !== undefined) outside.value = [...outside.value, v];
}

/** Tag en værdi med på skalaen igen. Den lægges nederst (højeste trin), og læreren flytter den på plads. */
function takeBack(i) {
    const [v] = outside.value.splice(i, 1);
    if (v !== undefined) order.value = [...order.value, v];
}

// De værdier, mindst én elev har lige nu. Et gemt trin uden for den
// mængde står i listen med "ingen elever lige nu".
const presentKeys = computed(() =>
    new Set(selectedColumn.value ? uniqueValues(selectedColumn.value).map(valueKey) : []));

const hasSavedRanking = computed(() =>
    Array.isArray((state.currentClass?.columnOrders || {})[selectedColumn.value]));

// Træk-og-slip virker hverken på touch eller tastatur, så pilene er den
// primære vej.
//
// Listen SKUBBER undervejs (useReorderDrag), som gruppekortene gør, så man
// ser, hvor værdien lander, før man slipper.
const { draggedIndex, onDragStart, onDragOver, onDrop, onDragEnd } = useReorderDrag(order);
const { move, onHandleKey } = useReorderKeys(order, overlayRef);

function save() {
    const col = selectedColumn.value;
    if (!col || order.value.length < 2) return;
    if (!state.currentClass.columnOrders) state.currentClass.columnOrders = {};
    state.currentClass.columnOrders[col] = [...order.value];
    // Tom liste fjerner noten (setScaleNote).
    setScaleNote(state.currentClass, col, 'outside', outside.value);
    // Teksten bygges nu: vinduet lukker lige efter, før lageret svarer.
    const out = outside.value.length ? ` Uden for skalaen: ${outside.value.join(', ')}.` : '';
    saveAndConfirm(`"${col}" er nu rangeret: ${order.value.join(' → ')} (lavest først).${out}`);
    // true: rækkefølgen er gemt. Kom læreren fra opskriften, får reglen så
    // kolonnen (modalActions.closeColumnOrder).
    emit('close', true);
}

function remove() {
    const col = selectedColumn.value;
    const cls = state.currentClass;
    if (!col || !cls?.columnOrders) return;
    const removed = cls.columnOrders[col];
    const removedOutside = scaleNotesFor(cls, col).outside;
    const filename = cls.filename;
    delete cls.columnOrders[col];
    // Værdierne uden for skalaen hørte til rangeringen. Uden den er der
    // ingen skala at stå uden for. "Fortryd" lægger dem tilbage.
    setScaleNote(cls, col, 'outside', []);
    autoSave();
    // Ctrl+Z tager kun elevrækkerne tilbage, ikke rangeringen. Derfor har
    // beskeden sin egen "Fortryd" (360. gennemsyn).
    const msg = `Rangeringen af "${col}" er fjernet.`;
    if (window.notify && Array.isArray(removed)) {
        window.notify(msg, 'info', Math.max(10000, msg.length * 60), {
            label: 'Fortryd',
            run: () => undoRemove(filename, col, removed, removedOutside),
        });
    } else if (window.notifyInfo) {
        window.notifyInfo(msg);
    }
    emit('close');
}

function undoRemove(filename, col, steps, outsideSteps) {
    const res = restoreRemovedRanking(state.currentClass, filename, col, steps, outsideSteps);
    if (res === 'restored') {
        saveAndConfirm(`Rangeringen af "${col}" er tilbage: ${steps.join(' → ')} (lavest først).`);
    } else if (res === 'other-class') {
        window.notifyInfo?.('Rangeringen kan kun lægges tilbage i den klasse, den blev fjernet fra. Åbn den klasse og ranger kolonnen igen.');
    } else if (res === 'column-gone') {
        window.notifyInfo?.(`Kolonnen "${col}" findes ikke længere, så rangeringen kan ikke lægges tilbage.`);
    } else {
        window.notifyInfo?.(`"${col}" har fået en ny rangering imens. Den bliver stående.`);
    }
}

/**
 * Hvilken kolonne skal stå fremme, når vinduet åbner?
 *
 * Kommer læreren fra advarslen, er svaret givet. Kommer hun fra knappen i
 * elevlisten, er den første kolonne næsten altid navnekolonnen, og den kan
 * ikke rangeres. Derfor: en kolonne, der allerede ER rangeret, ellers den
 * første, der ligner en skala (kendte skalaord som Lav, Middel, Høj, se
 * scaleOrder i columnOrders.js, 424. gennemsyn), ellers den første, der
 * overhovedet KAN rangeres. Før åbnede vinduet på fx Køn.
 */
function bestStartColumn() {
    if (props.column && columns.value.includes(props.column)) return props.column;
    const orders = state.currentClass?.columnOrders || {};
    const ranked = columns.value.find(c => Array.isArray(orders[c]) && orders[c].length >= 2);
    if (ranked) return ranked;
    const canBeRanked = columns.value.filter(c => {
        const n = uniqueValues(c).length;
        return n >= 2 && n <= MAX_VALUES;
    });
    const scaleLike = canBeRanked.find(c => scaleOrder(uniqueValues(c)) !== null);
    if (scaleLike) return scaleLike;
    return canBeRanked[0] || columns.value[0] || '';
}

onMounted(() => {
    load(bestStartColumn());
});

const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-ranger" @click.self="onBackdropClick">
    <div class="modal-content">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">&times;</button>

      <h2 id="dlg-ranger">Ranger værdier</h2>
      <p class="subtitle">
        Fortæl programmet hvilken rækkefølge værdierne står i, fx Lav, Middel, Høj.
        Så kan reglerne <strong>Ensartede</strong>, <strong>Balancér</strong> og
        <strong>Saml</strong> bruge kolonnen. Uden en rækkefølge kan de ikke:
        de regner med tal.
      </p>

      <div class="form-group">
        <label for="order-col">Kolonne</label>
        <select id="order-col" class="full-width" :value="selectedColumn"
                @change="load($event.target.value)">
          <option v-for="col in columns" :key="col" :value="col">{{ col }}</option>
        </select>
      </div>

      <p v-if="tooMany" class="note">
        "{{ selectedColumn }}" har {{ valueCount }} forskellige værdier. Så mange kan
        ikke sættes i en rækkefølge her, og en kolonne med så mange værdier er
        sjældent en skala. Er det tal, virker reglerne allerede af sig selv.
      </p>

      <p v-else-if="order.length + outside.length < 2" class="note">
        "{{ selectedColumn }}" har
        {{ valueCount === 0 ? 'ingen udfyldte værdier' : 'kun én værdi' }}.
        Der er ikke noget at rangere.
      </p>

      <div v-else class="order-section">
        <!-- Advarsel OVER listen, ikke i stedet for den: "Gem rækkefølge" er
             stadig aktiv, så læreren skal kunne se den rækkefølge, der gemmes. -->
        <p v-if="columnHasNumbers && !hasSavedRanking" class="note note--warning">
          "{{ selectedColumn }}" indeholder allerede tal. <strong>Ensartede</strong>,
          <strong>Balancér</strong> og <strong>Saml</strong> kan bruge kolonnen som
          den er. Du behøver ikke rangere den. Gør du det alligevel, regner
          programmet med rækkefølgen 1, 2, 3 … i stedet for de rigtige tal, så
          springet fra 02 til 4 kommer til at veje det samme som springet fra
          10 til 12.
        </p>
        <p class="field-heading">Rækkefølge (øverst er lavest)</p>
        <!-- TransitionGroup: det er DEN, der får de øvrige rækker til at glide
             på plads, mens man trækker. -->
        <TransitionGroup tag="ul" name="reorder" class="order-list">
          <li v-for="(v, i) in order" :key="v"
              class="order-row"
              :class="{ dragging: draggedIndex === i }"
              @dragover="onDragOver(i, $event)"
              @drop="onDrop($event)">
            <button class="drag-handle" type="button" draggable="true"
                    :title="`Flyt &quot;${v}&quot;, eller brug pil op/ned`"
                    :aria-label="`Flyt ${v}`"
                    @dragstart="onDragStart(i, $event)"
                    @dragend="onDragEnd"
                    @keydown="onHandleKey(i, $event)">
              <GripVertical :size="13" />
            </button>
            <span class="rank">{{ i + 1 }}</span>
            <span class="col-name">{{ v }}</span>
            <span v-if="!presentKeys.has(valueKey(v))" class="absent">ingen elever lige nu</span>
            <button class="step" type="button" :disabled="i === 0"
                    :aria-label="`Flyt ${v} op`" @click="move(i, -1)">
              <ChevronUp :size="13" />
            </button>
            <button class="step" type="button" :disabled="i === order.length - 1"
                    :aria-label="`Flyt ${v} ned`" @click="move(i, 1)">
              <ChevronDown :size="13" />
            </button>
            <!-- Uden for skalaen (430. gennemsyn): fx "Andet" eller "Ved
                 ikke", som ikke er mere eller mindre end de andre. -->
            <button class="step take-out" type="button"
                    :title="`Tag &quot;${v}&quot; ud af skalaen`"
                    :aria-label="`Tag ${v} ud af skalaen`" @click="takeOut(i)">
              <ArrowDownToLine :size="13" />
            </button>
          </li>
        </TransitionGroup>
        <p v-if="order.length < 2" class="hint-line hint-line--warning">
          Der skal stå mindst to værdier på skalaen.
        </p>
        <p class="hint-line">Tallet er den værdi programmet regner med, og 1 er lavest.
          Elever med en værdi, der ikke står på skalaen, behandles som om feltet var tomt.</p>

        <template v-if="outside.length">
          <p class="outside-heading"><span>Uden for skalaen</span></p>
          <ul class="order-list outside-list">
            <li v-for="(v, i) in outside" :key="v" class="outside-row">
              <span class="col-name">{{ v }}</span>
              <span v-if="!presentKeys.has(valueKey(v))" class="absent">ingen elever lige nu</span>
              <button class="step take-back" type="button"
                      :title="`Tag &quot;${v}&quot; med på skalaen`"
                      :aria-label="`Tag ${v} med på skalaen`" @click="takeBack(i)">
                <ArrowUpToLine :size="13" />
              </button>
            </li>
          </ul>
        </template>
      </div>

      <div class="actions">
        <button v-if="hasSavedRanking" class="btn ghost" @click="remove">Fjern rangering</button>
        <button class="btn secondary" @click="$emit('close')">Annuller</button>
        <button class="btn primary" :disabled="tooMany || order.length < 2" @click="save">
          Gem rækkefølge
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped src="./reorderModal.css"></style>

<style scoped>
/* Kun her: kolonnevælgeren, rangtallene, pilenes hover og "Fjern rangering". */
.form-group { margin-block-end: 16px; }
.form-group label,
.order-section > .field-heading {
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

.rank {
  font: 700 10px var(--mono, ui-monospace, monospace);
  color: var(--text-muted);
  min-inline-size: 14px;
  text-align: center;
  flex-shrink: 0;
}

.step:hover:not(:disabled) { color: var(--primary); background: var(--primary-light); }
/* Et gemt trin, som ingen elev har lige nu: det bliver i rangeringen. */
.absent {
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
/* Uden for skalaen (430. gennemsyn): en streg med overskriften i midten og
   rækkerne under den, uden håndtag og rangtal: de har ingen plads på skalaen. */
.outside-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-block: 14px 4px;
  font-weight: 700;
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.outside-heading::before,
.outside-heading::after {
  content: '';
  flex: 1;
  border-block-start: 1px dashed var(--border-strong);
}
.outside-row {
  display: flex;
  align-items: center;
  gap: 8px;
  block-size: 34px;
  /* Navnet står under skalaens navne: håndtag, rangtal og mellemrum (ca. 47px). */
  padding-inline: 49px 2px;
  border-block-end: 1px solid var(--rule);
}
.outside-row:last-child { border-block-end: none; }
.outside-row .col-name { color: var(--text-muted); font-style: italic; }
.hint-line--warning { color: var(--color-error); }
.btn.ghost { background: transparent; color: var(--text-muted); margin-inline-end: auto; padding-inline: 0; }
.btn.ghost:hover { color: var(--color-error); }
</style>
