<script setup>
// Kørselshistorik: en lille menu, der folder sig ud lige over historik-knappen
// i bundbjælken. Bevidst ikke et modalvindue: at kigge på en tidligere kørsel
// skal ikke lægge et lag hen over de grupper, man prøver at sammenligne med.
//
// Sådan virker den:
//   Nu · 1 · 2 · 3 …   "Nu" er den fordeling, der gælder, 1 er den seneste
//                      tidligere kørsel, og så bagud.
//   hover              gruppekortene skifter midlertidigt til den kørsel,
//                      så man ser den i de rigtige kort. Intet gemmes.
//   klik               først dér spørges der, og først dér hentes den frem.
//
// Forhåndsvisningen sætter kun state.previewRunIndex. GroupResultsPanel læser
// den og tegner snapshottets grupper i stedet for de rigtige. Den rigtige
// tilstand røres aldrig, før læreren har klikket og svaret.

import { ref, computed, watch, nextTick, onUnmounted } from 'vue';
import { vPopupMenu } from '../../composables/vPopupMenu.js';
import { useBarPopover } from '../../composables/useBarPopover.js';
import { useBarMenuDismiss } from '../../composables/useBarMenuDismiss.js';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { listRuns, restoreRun, hasManualChanges, settingsChanges, unsavedRecipeChanges } from '../../js/modules/runHistory.js';
import { autoSave } from '../../js/modules/classActions.js';
import { notifyGroupsNotSaved } from '../../js/modules/storage.js';
import { groupCountText } from '../../js/modules/groups.js';
import { Undo2, SlidersHorizontal } from 'lucide-vue-next';

const emit = defineEmits(['close']);

const runs = computed(() => listRuns());

// Hvilken kørsel læreren har klikket på og skal svare på. null = chip-rækken.
const selectedIndex = ref(null);
const manualChanges = ref(false);
const settingsChanged = ref(false);
// Hvad der er ændret siden kørslen: 'rules', 'settings', 'agreements'.
const changedKinds = ref([]);
// Det af det, der er rettet siden seneste dannelse. Kun det går tabt ved et ja.
const lostKinds = ref([]);
const hiddenSetOnly = ref(false);

const rootRef = ref(null);

// Den kørsel, musen peger på. Driver info-linjen under chippene.
// Vi bruger ikke title/tooltip: appens tooltip lægger sig hen over chippene,
// og et klik ville så lande på tooltip'en i stedet for på knappen, og menuen
// ville lukke sig selv som ved et "klik udenfor".
const hoveredIndex = ref(null);
const hoveredRun = computed(() => {
    const i = hoveredIndex.value !== null ? hoveredIndex.value : reactiveState.previewRunIndex;
    if (i === null) return null;
    return runs.value.find(r => r.index === i) || null;
});

/**
 * Antals-linjen skal tælle de grupper, der står i kortene.
 *
 * Står læreren i matrixvisningen, er det matrixgrupperne, hun ser, og havde
 * kørslen slet ingen matrix, er kortene tomme. Så skal linjen sige det, ikke
 * oplyse et antal stamgrupper, hun ikke kan se nogen steder.
 */
function countLabel(run) {
    if (reactiveState.activeView !== 'matrix') {
        return groupCountText(run.groupCount);
    }
    if (!run.hasMatrix) return 'Ingen matrix i denne kørsel';
    // En forældet matrix hører til andre stamgrupper og kommer tilbage som
    // "skal dannes forfra". Kortene viser den, men den må ikke ligne en gyldig.
    const n = run.matrixGroupCount;
    const word = `${n} ${n === 1 ? 'matrixgruppe' : 'matrixgrupper'}`;
    if (run.matrixStale) return `${word} (forældet)`;
    return word;
}

// ─── Hvad kørslen ændrer ────────────────────────────────────────────────────
// En kørsel gemmer begge gruppesæt, men kortene kan kun vise det ene ad gangen.
// Matrixen dannes sjældnere end stamgrupperne, så flere kørsler i træk deler
// som regel den samme matrix, og i matrixvisningen ville chippene se helt
// ens ud, selvom hvert klik skrev stamgrupperne forskelligt om. Teksten her
// siger, hvad der sker i begge sæt, og markøren på chippen advarer, når hele
// forskellen ligger i det sæt, man ikke kigger på.

const SET_LABELS = { standard: 'stamgrupperne', matrix: 'matrixen' };

/** Hvilket sæt kortene viser lige nu, og hvilket der er skjult. */
const activeSet = computed(() => reactiveState.activeView === 'matrix' ? 'matrix' : 'standard');
const hiddenSet = computed(() => activeSet.value === 'matrix' ? 'standard' : 'matrix');
// Reglerne for det sæt, læreren kigger på: i matrixvisningen er det
// Matrix-rundens egne regler, ikke stamgruppernes.
const rulesLabelFor = (run) => activeSet.value === 'matrix' ? run.matrixRulesLabel : run.rulesLabel;

/**
 * "28 elever": dem, der står i de grupper, kortene viser. Havde kørslen
 * ingen matrix, er der ingen kort at tælle i matrixvisningen, og linjen
 * springer tallet over.
 */
function studentLabel(run) {
    const n = activeSet.value === 'matrix' ? run.matrixStudentCount : run.studentCount;
    return n > 0 ? `${n} ${n === 1 ? 'elev' : 'elever'}` : '';
}

const touches = (state) => state === 'changed' || state === 'removed' || state === 'added';

/** Ændrer kørslen kun det sæt, læreren ikke kan se herfra? */
function onlyHiddenSetChanges(run) {
    if (!run || !run.changes) return false;
    return !touches(run.changes[activeSet.value]) && touches(run.changes[hiddenSet.value]);
}

/**
 * Bytter et klik en gyldig matrix ud med en, der skal dannes igen?
 *
 * En kørsel, hvis matrix var forældet, da den blev lagt til side, bringer den
 * forældet tilbage (restoreRun). Står læreren i dag med en brugbar matrix,
 * mister hun den altså ved et klik, også når matrixgrupperne er de samme, for
 * det er flaget, ikke fordelingen, der skifter.
 */
function matrixTurnsStale(run) {
    return !!(run && run.hasMatrix && run.matrixStale && !reactiveState.matrixGroupsStale);
}

const STALE_TAIL = 'Matrixen kommer tilbage forældet og skal dannes igen.';

/** Én sætning om, hvad et klik gør ved begge sæt. */
function changeLabel(run) {
    if (!run || !run.changes) return '';
    const inActive = touches(run.changes[activeSet.value]);
    const inHidden = touches(run.changes[hiddenSet.value]);
    // Kun i stamvisningen: i matrixvisningen siger linjen over kortene det
    // allerede (previewShowsStaleMatrix i GroupResultsPanel.vue), og to
    // beskeder om samme sag er støj.
    const staleTail = activeSet.value === 'standard' && matrixTurnsStale(run);
    if (!inActive && !inHidden) {
        return staleTail ? `Grupperne er magen til dem, du står med nu. ${STALE_TAIL}`
            : 'Ingen forskel. Den er magen til det, du står med nu.';
    }
    let text;
    if (inActive && inHidden) text = `Henter du den, ændres både ${SET_LABELS.standard} og ${SET_LABELS.matrix}.`;
    else if (inActive) text = `Henter du den, ændres ${SET_LABELS[activeSet.value]}.`;
    else text = `Ser ens ud her. Forskellen ligger i ${SET_LABELS[hiddenSet.value]}.`;
    return staleTail ? `${text} ${STALE_TAIL}` : text;
}

// ─── Forhåndsvisning ────────────────────────────────────────────────────────
function preview(index) {
    hoveredIndex.value = index;
    if (selectedIndex.value !== null) return; // spørgsmålet er stillet, lad kortene stå
    reactiveState.previewRunIndex = index;
}

function clearPreview() {
    hoveredIndex.value = null;
    if (selectedIndex.value !== null) return;
    reactiveState.previewRunIndex = null;
}

// ─── Klik: stil spørgsmålet ─────────────────────────────────────────────────
function select(index) {
    const hasManual = hasManualChanges();
    const kinds = settingsChanges(index);
    const hasSettings = kinds.length > 0;
    // Ligger hele forskellen i det sæt, kortene ikke viser, har læreren netop
    // ikke set, hvad hun siger ja til, for forhåndsvisningen var identisk med
    // det, der stod i forvejen. Så skal der spørges, også når der hverken er
    // flytninger eller indstillinger på spil.
    const hiddenOnly = onlyHiddenSetChanges(runs.value.find(r => r.index === index));

    // Er der intet af de tre, er bekræftelses-trinnet en tom formalitet:
    // begge svar ville gøre nøjagtig det samme. Læreren har allerede set
    // kørslen i kortene, og den fordeling, hun forlader, kan hentes tilbage
    // fra menuen. Så hent den.
    if (!hasManual && !hasSettings && !hiddenOnly) {
        restore(index, false);
        return;
    }

    selectedIndex.value = index;
    manualChanges.value = hasManual;
    settingsChanged.value = hasSettings;
    changedKinds.value = kinds;
    lostKinds.value = hasSettings ? unsavedRecipeChanges() : [];
    hiddenSetOnly.value = hiddenOnly;
    // Lad kortene blive stående på den kørsel, der spørges om. Så ser man
    // hele tiden, hvad man er ved at sige ja til.
    reactiveState.previewRunIndex = index;
}

// ─── Spørgsmålet om indstillingerne ─────────────────────────────────────────
// Det skal sige, hvad et ja skifter ud, fx kun en "Undgå hinanden"-aftale, som
// et ja ellers skriver væk for altid (se settingsChanges i runHistory.js).
//
// "Kan ikke hentes tilbage" siges kun om det, der er rettet efter seneste
// dannelse (unsavedRecipeChanges). Opskriften, grupperne på skærmen blev
// dannet med, lægges øverst i historikken og kan hentes igen med "tag alt med".
const KIND_WORDS = { rules: 'reglerne', settings: 'indstillingerne', agreements: 'aftalerne' };

/** "Reglerne og aftalerne": i fast rækkefølge, stort forbogstav, hvis `capital`. */
function changedText(kinds, capital = true) {
    const words = ['rules', 'settings', 'agreements'].filter(k => kinds.includes(k)).map(k => KIND_WORDS[k]);
    if (!words.length) return '';
    const text = words.length === 1 ? words[0]
        : `${words.slice(0, -1).join(', ')} og ${words[words.length - 1]}`;
    return capital ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function back() {
    selectedIndex.value = null;
    reactiveState.previewRunIndex = null;
}

function restore(index, alsoSettings) {
    // Det, der blev spurgt om, læses, før menuen nulstilles: kvitteringen skal
    // nævne det samme.
    const restoredText = changedText(changedKinds.value, false);
    // Ryd forhåndsvisningen før gendannelsen, ellers ville kortene et kort
    // øjeblik vise et snapshot, der er skubbet én plads ned i stakken.
    reactiveState.previewRunIndex = null;
    selectedIndex.value = null;

    const result = restoreRun(index, alsoSettings);
    if (result) {
        // Klassen gemmes også: med "tag alt med" har den fået kørslens regler
        // og indstillinger. Svaret bruges af den grønne kvittering nedenfor.
        const classSaved = autoSave();
        if (result.groupsSaved !== false && result.topicsSaved === false) {
            // Grupperne er gemt, kun emnekortet blev afvist. restoreRun har
            // lagt lagerets emner på grupperne, så skærmen viser det, der står.
            window.notifyError?.(
                'Kørslen er hentet frem, men dens emner kunne ikke gemmes. ' +
                'Lagerpladsen er fuld. Grupperne står med de emner, der var gemt i forvejen. ' +
                'Slet en gammel klasse eller gamle sessioner i Historik-fanen, og hent kørslen igen.'
            );
        } else if (result.saved === false) {
            // Kørslen står på skærmen, men kunne ikke skrives til lageret.
            // En grøn kvittering ville sende læreren videre i den tro, at det
            // hele er på plads, og næste genindlæsning ville hente de gamle
            // grupper frem igen. Her er det grupperne, der er afvist (kun
            // emnerne gav grenen ovenfor), så beskeden fjernes, når de bliver
            // gemt (retryFailedSave).
            notifyGroupsNotSaved(
                'Kørslen er hentet frem på skærmen, men kunne IKKE gemmes. ' +
                'Lagerpladsen er fuld. Slet en gammel klasse eller gamle sessioner i Historik-fanen, ' +
                'og hent kørslen igen.'
            );
        } else {
            // Den grønne kvittering venter på klassens gem. Bliver klassen
            // afvist (fuldt lager), har gemmet vist den røde besked, og
            // retryFailedSave() gemmer, når læreren gør plads. Ellers stod
            // "hentet frem, også reglerne" grønt under den røde, og reglerne
            // var væk efter en genindlæsning (522. gennemsyn).
            const text = alsoSettings
                ? `Kørslen er hentet frem, også ${restoredText || 'reglerne og indstillingerne'}.`
                : 'Kørslen er hentet frem.';
            Promise.resolve(classSaved).then(res => {
                if (res && res.error) return;
                window.notifySuccess?.(text);
            });
        }
    }
    emit('close');
}

// ─── Luk ────────────────────────────────────────────────────────────────────
// Escape, klik udenfor og fokus der forlader menuen: reglerne bor i
// useBarMenuDismiss.js, som alle fire menuer på bundbjælken deler. Menuen er
// ikke modal, så den skal selv rydde op efter sig, både lukningen og
// forhåndsvisningen. Derfor går alle lukninger gennem close().
//
// Tastaturet skal kunne lukke den, ikke kun musen. Chippene sætter
// forhåndsvisningen på `@focus`, og tabbede fokus videre uden at rydde den,
// ville gruppekortene vise en gammel kørsel, mens alle udgange (udskrift,
// kopiér, gem som kolonne, Excel) læser `stored*`. Læreren ville printe en
// anden liste end den, hun kiggede på. Rettelsen sidder i menuen frem for i
// udgangene: forhåndsvisningen er et spørgsmål, ikke en tilstand.
function close() {
    reactiveState.previewRunIndex = null;
    emit('close');
}

// ─── Vandret placering ──────────────────────────────────────────────────────
// Menuen har bundbjælken som holdepunkt, ikke den 34 px brede knap: et
// absolut placeret element krymper til sin containing block, og med knappen
// som holdepunkt ville menuen få ét ord pr. linje. Til gengæld skal den så
// selv finde hen over knappen. Det er det, de to mål her gør.
// Placeringen deles med afspilningsmenuen (useBarPopover.js). Begge menuer
// hænger på den samme bundbjælke og skal stå ens i forhold til hver sin knap.
//
// useBarPopover kaldes før useBarMenuDismiss: begge gør deres arbejde i
// nextTick efter onMounted, i den rækkefølge de er kaldt. Så står menuen på
// plads, før fokus flyttes ind i den (første chip, "Nu").
const { menuStyle, arrowStyle, position } = useBarPopover(rootRef, 'run-history-anchor', 296);
const { onRootFocusOut } = useBarMenuDismiss(rootRef, {
    anchorClass: 'run-history-anchor',
    onClose: close,
    // Fokus på knappen lukker ikke menuen, men forhåndsvisningen slipper:
    // læreren er gået ud af kørslerne.
    onOpenerFocus: () => { reactiveState.previewRunIndex = null; },
});

// Skiftet mellem chip-rækken og spørgsmålet ændrer menuens højde og bredde.
watch(selectedIndex, () => nextTick(position));

// Lukker menuen af en anden vej (fx forælderen), må forhåndsvisningen ikke
// blive hængende i gruppekortene.
onUnmounted(() => {
    reactiveState.previewRunIndex = null;
});
</script>

<template>
  <div ref="rootRef" class="run-menu" v-popup-menu :style="menuStyle" @mouseleave="clearPreview" @focusout="onRootFocusOut">

    <!-- Trin 2: spørgsmålet -->
    <div v-if="selectedIndex !== null" class="confirm-box">
      <p class="confirm-title">Hent kørsel {{ selectedIndex + 1 }}?</p>
      <p v-if="hiddenSetOnly" class="confirm-warning">
        Kortene ser ens ud, fordi du står i den anden visning. Forskellen
        ligger i {{ SET_LABELS[hiddenSet] }}. Henter du kørslen, ændres {{ SET_LABELS[hiddenSet] }},
        uden at du kan se det herfra.
      </p>
      <p v-if="manualChanges" class="confirm-warning">
        Du har rettet i grupperne i hånden siden: flyttet elever, låst
        grupper eller ændret emner. Det forsvinder, men den fordeling du står
        med nu, bliver lagt øverst, så du kan hente den tilbage igen.
      </p>
      <!-- Spørgsmålet stilles kun, når reglerne eller indstillingerne
           faktisk er anderledes i dag end dengang. Er de ens, gør de to svar
           det samme, og så er der kun én knap. -->
      <p v-if="settingsChanged" class="confirm-text">
        {{ changedText(changedKinds) }} er ændret siden. Skal de fra dengang også med?
        <template v-if="lostKinds.length">
          Siger du ja, kan det, du har ændret i {{ changedText(lostKinds, false) }} siden
          sidste dannelse, ikke hentes tilbage.
        </template>
      </p>
      <div class="confirm-actions">
        <button class="k-back" @click="back">Tilbage</button>
        <button v-if="settingsChanged" class="k-alt" @click="restore(selectedIndex, true)">
          <SlidersHorizontal :size="11" /> Ja, tag alt med
        </button>
        <button class="btn-primary-confirm" @click="restore(selectedIndex, false)">
          <Undo2 :size="11" />
          {{ settingsChanged ? 'Nej, kun grupperne' : 'Hent kørslen' }}
        </button>
      </div>
    </div>

    <!-- Trin 1: Nu · 1 · 2 · 3 … -->
    <div v-else class="step-1">
      <div class="chips">
        <button
          class="chip chip-now"
          :class="{ active: reactiveState.previewRunIndex === null }"
          aria-label="Den fordeling der gælder nu"
          @mouseenter="clearPreview"
          @focus="clearPreview"
          @click="close">Nu</button>

        <span class="chip-divider"></span>

        <button
          v-for="run in runs"
          :key="run.id"
          class="chip"
          :class="{ active: reactiveState.previewRunIndex === run.index }"
          :aria-label="`Kørsel ${run.index + 1}: ${countLabel(run)}, ${rulesLabelFor(run)}. ${changeLabel(run)}`"
          @mouseenter="preview(run.index)"
          @focus="preview(run.index)"
          @click="select(run.index)">{{ run.index + 1 }}<span
            v-if="onlyHiddenSetChanges(run)" class="dot" aria-hidden="true"></span></button>
      </div>

      <!-- Info om den kørsel, musen peger på. Står her i menuen, ikke i en
           tooltip. Se hoveredIndex i scriptet for hvorfor. -->
      <p class="info">
        <template v-if="hoveredRun">
          {{ [countLabel(hoveredRun), studentLabel(hoveredRun), rulesLabelFor(hoveredRun)].filter(Boolean).join(' · ') }}
        </template>
        <template v-else>Peg på et tal for at se kørslen i kortene</template>
      </p>
      <!-- Hvad et klik ændrer i begge gruppesæt, ikke kun det, kortene viser.
           Uden den linje ville to kørsler med samme matrix være umulige at
           kende fra hinanden i matrixvisningen. -->
      <p v-if="hoveredRun" class="run-delta" :class="{ hiddenOnly: onlyHiddenSetChanges(hoveredRun) }">
        {{ changeLabel(hoveredRun) }}
      </p>
    </div>

    <span class="arrow" :style="arrowStyle"></span>
  </div>
</template>

<style scoped>
/* Samme ramme som Optag og afspil (ReplayMenu.vue) og Del-menuen
   (ShareMenu.vue): papir, 1 px hårlinje, radius 12 og den samme lille
   skygge som opskriftens menuer (.rtok__pop). Tallene og knapperne er bløde
   flader uden ramme, og ikke blå. Reglerne stod før under html.grup i
   app.css (261. gennemsyn). */
.run-menu {
    position: absolute;
    /* Lige over knappen: 100 % af knappens højde plus lidt luft. */
    inset-block-end: calc(100% + 10px);
    /* Vandret placering sættes i JS (useBarPopover.js), så den ligger over
       knappen, ikke midt i bjælken. */
    inset-inline-start: 0;
    z-index: 20;
    padding: 6px;
    box-sizing: border-box;
    /* Fast bredde, ikke shrink-to-fit. Menuen er absolut placeret inde i
       ankeret, som kun er 34 px bredt (ikon-knappen), så en automatisk
       bredde ville give ét-to ord pr. linje. En fast bredde er forudsigelig,
       og loftet holder menuen inden for en telefon. */
    /* Bredden sættes også i JS (useBarPopover.js), som skrumper den på en
       smal skærm. Den står her, så menuen har en fornuftig bredde allerede i
       første billede, før målingen er kørt. */
    inline-size: 296px;
    background: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 12px;
    box-shadow: 0 12px 32px oklch(0 0 0 / 12%);
}

/* Den lille pil ned mod knappen */
.arrow {
    position: absolute;
    inset-block-start: 100%;
    /* Sættes i JS, så pilen bliver ved knappen, også når menuen er skubbet
       ind fra skærmkanten. */
    inline-size: 12px;
    block-size: 6px;
    /* Samme dækkende baggrund som menuen, så pilen ikke skiller sig ud. */
    background: var(--paper);
    border-inline: 1px solid;
    border-block-end: 1px solid;
    border-color: var(--rule);
    /* Trekant via clip-path: ingen ekstra elementer, ingen border-tricks. */
    clip-path: polygon(0 0, 100% 0, 50% 100%);
}

/* ── Trin 1: chips ── */
.chips {
    display: flex;
    align-items: center;
    gap: 3px;
    /* Menuen er bredere end chippene, så de holdes samlet i midten. */
    justify-content: center;
    flex-wrap: wrap;
}

.chip {
    /* 34px: samme mål som pillerne i bundbjælken, så rækken flugter. */
    min-inline-size: 34px;
    block-size: 34px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.chip:hover,
.chip:focus-visible {
    background: var(--paper-3);
    color: var(--ink);
}
/* Den valgte: samme bløde flade, og tallet med fed */
.chip.active {
    background: var(--paper-3);
    color: var(--ink);
    font-weight: 700;
}
.chip-now { font-size: 11px; }

/* Chippen skal kunne bære prikken i sit eget hjørne. */
.chip { position: relative; }

/* Markør: hele forskellen ligger i det gruppesæt, kortene ikke viser, så
   forhåndsvisningen ser ud, som om der ikke sker noget. Prikken er det eneste
   sted, forskellen er synlig på selve chippen. Teksten under rækken siger,
   hvad det er. */
.dot {
    position: absolute;
    inset-block-start: 4px;
    inset-inline-end: 4px;
    inline-size: 6px;
    block-size: 6px;
    border-radius: 50%;
    /* Samme mørke advarselsfarve som linjen under chippene (.run-delta.hiddenOnly).
       Et mærke uden tekst skal have 3:1. Farven giver 5,8:1 (rolig-tema.css). */
    background: var(--color-warning-strong);
}

/* NB: `margin`, ikke `gap`, i denne stilblok (her, .run-delta,
   .chip-divider, .confirm-title, .confirm-warning og .confirm-text). `gap`
   tager højst to værdier og virker kun i en flex/grid-beholder, og de er
   `<p>` og `<span>`, så erklæringerne ville falde lydløst bort. Værn:
   `e2e/css_gyldighed.spec.ts` prøver hver erklæring i kilden af med
   CSS.supports() i alle tre browsere. */
.info {
    margin: 6px 6px 2px;
    font-size: 10px;
    line-height: 1.4;
    color: var(--text-muted);
    text-align: center;
    overflow-wrap: anywhere;
}

/* Ændrings-linjen. Lidt mørkere end .info, fordi den siger noget om
   konsekvensen af et klik og ikke bare beskriver kørslen. */
.run-delta {
    margin: 0 6px 2px;
    font-size: 10px;
    line-height: 1.4;
    color: var(--text-muted);
    text-align: center;
    overflow-wrap: anywhere;
}
.run-delta.hiddenOnly {
    /* Advarselsfarven blandet med blækket (--color-warning-strong i
       rolig-tema.css). Ren --color-warning ville give 2,9:1, under de 4,5:1,
       som 10 px tekst skal have. Blandingen giver 5,8:1. */
    color: var(--color-warning-strong);
    font-weight: 600;
}

.chip-divider {
    inline-size: 1px;
    block-size: 18px;
    background: var(--border-medium);
    margin-inline: 3px;
    flex-shrink: 0;
}

/* ── Trin 2: spørgsmålet ── */
.confirm-box {
    padding: 8px 10px 6px;
}

.confirm-title {
    margin: 0 0 5px;
    font-size: 13px;
    font-weight: 700;
    color: var(--text-main);
}

.confirm-warning {
    margin: 0 0 8px;
    font-size: 11px;
    line-height: 1.45;
    color: var(--text-main);
    /* Afledt af temaets advarselsfarve, ikke en fast lys ravfarve, samme
       løsning som .share-note i Del-menuen. En fast lys farve ville give
       --text-main (lys i mørkt tema) på lys baggrund næsten uden kontrast.
       Det giver 12,9:1 på mørkt og 12,7:1 på lyst tema.
       Gennemsigtigheden sættes på temaets lch-token: oklch(from …) kræver
       Safari 18 og color-mix Safari 16.2, og appen skal virke fra 15.4. */
    background: oklch(var(--color-warning-lch) / 14%);
    border: 1px solid oklch(var(--color-warning-lch) / 35%);
    border-radius: 7px;
    padding: 7px 9px;
}

.confirm-text {
    margin: 0 0 9px;
    font-size: 11px;
    line-height: 1.45;
    color: var(--text-muted);
}

.confirm-actions {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
    justify-content: flex-end;
}

.k-back,
.k-alt,
.btn-primary-confirm {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    block-size: 30px;
    padding: 0 10px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    border: 0;
    border-radius: 8px;
    transition: background 0.15s, border-color 0.15s;
}

.k-back,
.k-alt {
    background: var(--paper-3);
    color: var(--ink-2);
}
.k-back:hover,
.k-alt:hover {
    background: var(--rule);
    color: var(--ink);
    border-color: transparent;
}

.btn-primary-confirm {
    background: var(--primary);
    color: var(--text-on-primary);
}
.btn-primary-confirm:hover { background: var(--primary-hover); }
</style>
