<script setup>
// Del-menuen: vejene ud af programmet. En udskrift (som også kan gemmes som
// PDF i printvinduet) og en Excel-fil med grupperne i kolonner eller rækker.
//
// Hænger over "Del"-knappen i bundbjælken, samme facon som
// kørselshistorikken. Placeringen deles via useBarPopover, lukning og fokus
// via useBarMenuDismiss.
//
// Menuen bestemmer ikke selv, hvad der står i filen. Det gør
// buildGroupTable() i groupExport.js, som "Kopiér" også bruger, så Excel og
// den kopierede liste ikke kan komme til at vise noget forskelligt.
import { ref, computed, watch } from 'vue';
import { vPopupMenu } from '../../composables/vPopupMenu.js';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { useBarPopover } from '../../composables/useBarPopover.js';
import { useBarMenuDismiss } from '../../composables/useBarMenuDismiss.js';
import { openOverview } from '../../js/modules/overview.js';
import { downloadGroupsWorkbook, matrixAvailability, STALE_MATRIX_MESSAGE } from '../../js/modules/groupExport.js';
import { Printer, Columns3, Rows3 } from 'lucide-vue-next';

const emit = defineEmits(['close']);

const rootRef = ref(null);
const { menuStyle, arrowStyle } = useBarPopover(rootRef, 'share-anchor', 288);
const { onRootFocusOut } = useBarMenuDismiss(rootRef, {
    anchorClass: 'share-anchor',
    onClose: () => emit('close'),
});

// ─── Hvilke grupper Excel-filen skal have ───────────────────────────────────
const hasStandard = computed(() => (reactiveState.storedStandardGroups || []).length > 0);
// state er selv et reactive()-objekt, så Vue ser de felter, funktionen læser.
const matrixStatus = computed(() => matrixAvailability());

const setOptions = computed(() => [
    { value: 'standard', label: 'Stamgrupper', disabled: !hasStandard.value },
    { value: 'matrix', label: 'Matrixgrupper', disabled: matrixStatus.value !== 'ok' },
    { value: 'both', label: 'Begge', disabled: !hasStandard.value || matrixStatus.value !== 'ok' },
]);

// Uden nogen matrix er der intet at vælge imellem, og tre knapper, hvor de to
// er slået fra, ville bare være støj for den lærer, der aldrig bruger matrix.
// En forældet matrix vises derimod, med en forklaring på, hvorfor den ikke
// kan vælges.
const showSetChoice = computed(() => matrixStatus.value !== 'none');

const matrixNote = computed(() => (matrixStatus.value === 'stale' ? STALE_MATRIX_MESSAGE : ''));

/** Den visning, læreren står i, ellers den første, der kan vælges. */
function defaultChoice() {
    const wanted = reactiveState.activeView === 'matrix' ? 'matrix' : 'standard';
    const options = setOptions.value;
    const hit = options.find(o => o.value === wanted && !o.disabled);
    return hit ? hit.value : (options.find(o => !o.disabled)?.value ?? null);
}

const choice = ref(defaultChoice());

// Bliver det valgte sæt utilgængeligt, mens menuen står åben (fx fordi
// grupperne dannes forfra), falder valget tilbage i stedet for at pege på en
// knap, der er slået fra.
watch(setOptions, (options) => {
    if (!options.some(o => o.value === choice.value && !o.disabled)) choice.value = defaultChoice();
});

// ─── Handlingerne ───────────────────────────────────────────────────────────
const busy = ref(false);
// Mens grupperne dannes, er de gemte grupper på vej til at blive skiftet ud.
// Samme regel som "Gendan" i bjælken.
const canExcel = computed(() => !busy.value && !reactiveState.isGenerating && choice.value !== null);

function onPrint() {
    openOverview();
    emit('close');
}

async function onExcel(layout) {
    if (!canExcel.value) return;
    busy.value = true;
    const sets = choice.value === 'both' ? ['standard', 'matrix'] : [choice.value];
    try {
        // Menuen bliver stående ved fejl, så læreren kan prøve igen.
        if (await downloadGroupsWorkbook({ sets, layout })) emit('close');
    } finally {
        busy.value = false;
    }
}
</script>

<template>
  <div ref="rootRef" class="share-menu" v-popup-menu :style="menuStyle" role="group" aria-label="Del grupperne"
       tabindex="-1" @focusout="onRootFocusOut">

    <button class="share-item" @click="onPrint">
      <Printer :size="15" class="share-icon" aria-hidden="true" />
      <span class="share-text">
        <span class="share-title">Udskriv / gem som PDF</span>
        <span class="share-desc">Oversigten over grupperne. Vælg "Gem som PDF" i printvinduet for at få en fil.</span>
      </span>
    </button>

    <div class="share-sep" aria-hidden="true"></div>

    <fieldset class="share-excel">
      <legend class="share-heading">Excel-fil</legend>

      <div v-if="showSetChoice" class="seg" role="radiogroup" aria-label="Hvilke grupper skal med?">
        <label v-for="opt in setOptions" :key="opt.value" class="seg-opt"
               :class="{ checked: choice === opt.value, disabled: opt.disabled }">
          <input type="radio" name="share-set" :value="opt.value" v-model="choice" :disabled="opt.disabled">
          <span>{{ opt.label }}</span>
        </label>
      </div>
      <p v-if="matrixNote" class="share-note">{{ matrixNote }}</p>

      <button class="share-item" :disabled="!canExcel" @click="onExcel('columns')">
        <Columns3 :size="15" class="share-icon" aria-hidden="true" />
        <span class="share-text">
          <span class="share-title">Grupper i kolonner</span>
          <span class="share-desc">Én kolonne pr. gruppe, eleverne nedenunder.</span>
        </span>
      </button>
      <button class="share-item" :disabled="!canExcel" @click="onExcel('rows')">
        <Rows3 :size="15" class="share-icon" aria-hidden="true" />
        <span class="share-text">
          <span class="share-title">Grupper i rækker</span>
          <span class="share-desc">Én række pr. gruppe, eleverne ud til højre.</span>
        </span>
      </button>

      <p v-if="reactiveState.isGenerating" class="share-note">Vent, til grupperne er dannet.</p>
    </fieldset>

    <span class="arrow" :style="arrowStyle"></span>
  </div>
</template>

<style scoped>
/* Samme ramme som kørselshistorikken (RunHistoryMenu.vue). De to menuer
   hænger på den samme bjælke og skal ligne hinanden. Den faste bredde har
   samme grund som dér: menuen er absolut placeret i et smalt anker.
   Udseendet er det samme som opskriftens menuer (.rtok__pop): papir, 1 px
   hårlinje, radius 12 og den samme lille skygge. Ikoner i ink-3, ikke blå,
   og ingen knapper med ramme inde i den. Reglerne stod før under html.grup
   i app.css (259. gennemsyn). */
.share-menu {
    position: absolute;
    inset-block-end: calc(100% + 10px);
    inset-inline-start: 0;
    z-index: 20;
    inline-size: 288px;
    box-sizing: border-box;
    padding: 6px;
    text-align: start;
    background: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 12px;
    box-shadow: 0 12px 32px oklch(0 0 0 / 12%);
}
.share-menu:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }

.arrow {
    position: absolute;
    inset-block-start: 100%;
    inline-size: 12px;
    block-size: 6px;
    /* Samme dækkende baggrund som menuen, så pilen ikke skiller sig ud. */
    background: var(--paper);
    border-inline: 1px solid var(--rule);
    border-block-end: 1px solid var(--rule);
    clip-path: polygon(0 0, 100% 0, 50% 100%);
}

/* ── Menupunkterne ── */
.share-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    inline-size: 100%;
    padding: 8px 10px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--text-main);
    text-align: start;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
}
.share-item:hover:not(:disabled),
.share-item:focus-visible {
    background: var(--paper-2);
    border-color: transparent;
}
.share-item:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
.share-item:disabled { opacity: 0.45; cursor: not-allowed; }

.share-icon {
    flex-shrink: 0;
    margin-block-start: 1px;
    color: var(--ink-3);
}

.share-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-inline-size: 0;
}
.share-title { font-size: 13px; font-weight: 600; color: var(--ink); }
.share-desc {
    font-size: 12px;
    line-height: 1.4;
    color: var(--ink-3);
}

.share-sep {
    block-size: 1px;
    margin: 6px 4px;
    background: var(--rule);
}

/* ── Excel-afsnittet ── */
.share-excel {
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
}
.share-heading {
    padding: 2px 10px 6px;
    font: 500 10px var(--mono, 'JetBrains Mono', ui-monospace, Menlo, monospace);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-3);
}

/* Valget af gruppesæt: tre knapper i én pille. Rigtige radioknapper under
   overfladen, så piletasterne flytter mellem dem, og en skærmlæser siger
   "1 af 3". Selve cirklen er klippet væk, men kan stadig få fokus.
   Samme segment som i opskriftens menuer (.recipe-seg): blød bund, og den
   valgte er en hvid flade med ink-tekst, ikke fyldt blå. Kun Del-menuen har
   .seg; rolig-tema.css' regler for den er flyttet hertil (259. gennemsyn). */
.seg {
    display: flex;
    gap: 2px;
    margin: 0 4px 6px;
    padding: 3px;
    border: 0;
    border-radius: 8px;
    background: var(--paper-3);
}
.seg-opt {
    position: relative;
    flex: 1 1 0;
    display: flex;
    align-items: center;
    justify-content: center;
    min-block-size: 28px;
    padding-inline: 6px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: var(--paper-3);
    font-size: 12px;
    font-weight: 500;
    color: var(--ink-3);
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s, color 0.15s;
}
.seg-opt input {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    opacity: 0;
    margin: 0;
}
/* Kun de felter, der ikke er valgt. Ellers vinder hover-reglen over .checked
   (højere specificitet), og det valgte felt skifter tekstfarve, så snart
   musen står over det. */
.seg-opt:hover:not(.disabled):not(.checked) { color: var(--text-main); }
.seg-opt.checked {
    background: var(--paper);
    color: var(--ink);
    box-shadow: 0 1px 2px oklch(0 0 0 / 8%);
}
.seg-opt:has(input:focus-visible) { outline: 2px solid var(--primary); outline-offset: 1px; }
.seg-opt.disabled { opacity: 0.4; cursor: not-allowed; }

.share-note {
    margin: 0 4px 6px;
    padding: 6px 9px;
    font-size: 10.5px;
    line-height: 1.45;
    color: var(--text-main);
    /* Afledt af temaets advarselsfarve, ikke en fast lys ravfarve. En fast
       farve ville give --text-main (lys i mørkt tema) på lys baggrund, og
       boksen ville se tom ud. Tonen er oklch(var(--color-warning-lch) / …),
       som virker fra Safari 15.4 (se CLAUDE.md om farver). */
    background: oklch(var(--color-warning-lch) / 14%);
    border: 1px solid oklch(var(--color-warning-lch) / 35%);
    border-radius: 7px;
}

/* Telefon: fingre er større end en musemarkør. */
@media (max-width: 640px) {
    .share-item,
    .seg-opt { min-block-size: 44px; }
    .share-item { align-items: center; }
}
</style>
