<script setup>
// Optagelse og afspilning af en kørsel. Hele funktionen bor her.
//
// Menuen har to tilstande: selve afspilleren, mens den kører, og "Se
// kørslen" med en forklaring, når den ikke kan køre. Filmklappen på
// bundbjælken starter afspilningen med det samme (GroupResultsPanel,
// toggleReplayMenu), så "Se kørslen" ses næsten kun slået fra: ingen
// optagelse endnu, eller grupperne er ændret siden. Optagelsen er altid slået
// til, fordi den kun koster 1,5 % ekstra tid, og et flueben, man skulle
// huske før kørslen, ville få læreren til at opdage funktionen for sent.
//
// Virker for både stamgrupper og matrix. Optagelsen slås op pr. visning, så
// en matrix-kørsel ikke smider stamgruppernes optagelse væk.
//
// Bor over bundbjælken, samme sted og samme facon som kørselshistorikken
// (RunHistoryMenu), og deler placeringen med den (useBarPopover). Bevidst
// ikke et modalvindue: man skal kunne se gruppekortene, mens den kører.
//
// Selve logikken ligger i replay.js. Herinde er der kun knapper.
import { ref, computed, watch, nextTick } from 'vue';
import { vPopupMenu } from '../../composables/vPopupMenu.js';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { useBarPopover } from '../../composables/useBarPopover.js';
import { useBarMenuDismiss } from '../../composables/useBarMenuDismiss.js';
import { UI_NAMES } from '../../js/modules/page.js';
import * as replay from '../../js/modules/replay.js';
import { groupDisplayName } from '../../js/modules/groups.js';
import { Play, Pause, SkipForward, RotateCcw, Clapperboard } from 'lucide-vue-next';

const props = defineProps({
    // Findes der en optagelse, og passer den stadig til grupperne på skærmen?
    canReplay: { type: Boolean, default: false },
    recordingMatches: { type: Boolean, default: false },
    blockedReason: { type: String, default: null },
    // Fx "Forsøg 13 af 20, det bedste. 9 andre forsøg endte lige så godt."
    // Afspilningen viser kun det vindende forsøg, så her står, hvilket det
    // var, og at de andre ikke var bedre. Tom, når der ikke er nogen tekst.
    attemptsText: { type: String, default: '' },
});

const emit = defineEmits(['close', 'start']);

const rootRef = ref(null);
const { menuStyle, arrowStyle } = useBarPopover(rootRef, 'replay-anchor', 320);

const rp = computed(() => reactiveState.replay);
const currentRun = computed(() => {
    const r = rp.value;
    return r ? r.recording.runs[r.runIndex] : null;
});

// Gruppens navn, som det står på kortet. Motoren tæller kun de grupper, den
// selv danner: er Gruppe 1 låst, er dens første gruppe Gruppe 2 på skærmen.
function cardName(index) {
    return groupDisplayName(rp.value.groupNames[index] || `Group ${index + 1}`);
}

const status = computed(() => {
    const r = rp.value;
    if (!r) return '';
    if (!r.total) return 'Motoren ramte rigtigt i første forsøg. Der er intet at afspille.';
    if (!r.last) return 'Før første elev er lagt. Motoren har sorteret klassen og skal til at dele ud.';

    const e = r.last;

    // Uddelingen først: motoren lægger eleverne ud én ad gangen (`deal` i
    // motorens afspilning, motor/engine/playback.js).
    if (e.kind === replay.KIND_DEAL) {
        return `Deler ud · elev ${r.frameIndex} af ${r.dealCount} → ${cardName(e.groupIndex)}`;
    }

    const parts = [`Bytte ${r.frameIndex - r.dealCount} af ${r.total - r.dealCount}`];
    // Reglen er den, byttet hjalp mest på det trin i rangordenen, der afgjorde
    // det (lastRule i motor/engine/state.js). Kun trin, der gør grupperne
    // bedre, har en regel.
    if (e.rule) parts.push(`hjælper ${e.rule}`);
    // Motoren kan flytte én elev uden en makker.
    if (e.isMove) parts.push(`flytter til ${cardName(e.groupIndex)}`);
    // Et blok-bytte: en Skal sammen-aftale flytter samlet, så den ikke
    // splittes. Uden linjen ville det ligne et almindeligt bytte, der
    // tilfældigvis flyttede fire elever på én gang.
    if (e.pairCount > 1) parts.push(`Skal sammen flytter samlet (${e.pairCount} elever hver vej)`);
    return parts.join(' · ');
});

const KIND_TEXT = {
    [replay.KIND_IMPROVE]: 'Gør grupperne bedre',
    [replay.KIND_UPHILL]: 'Gør det værre med vilje for at komme videre',
    [replay.KIND_DEAL]: 'Deler ud: den første fordeling',
};
const kindLabel = computed(() => {
    const r = rp.value;
    return r && r.last ? (KIND_TEXT[r.last.kind] || '') : '';
});

// Hastighedsfeltet har sin egen tekst, så det aldrig skrives om, mens læreren
// taster. Var det bundet direkte til den gemte hastighed (altid et helt tal
// fra 1 til 2000), ville et tømt felt straks blive til 60, og "5" til "605".
// Et gyldigt tal gælder med det samme (setSpeed klemmer det ind i grænserne),
// et tomt felt ændrer intet, og først når feltet forlades, viser det den
// hastighed, der faktisk gælder.
const currentSpeed = computed(() => (rp.value ? rp.value.speed : replay.DEFAULT_SPEED_MS));
const speedText = ref(String(currentSpeed.value));
const speedEditing = ref(false);
watch(currentSpeed, (s) => {
    if (!speedEditing.value) speedText.value = String(s);
});
function onSpeedInput() {
    const n = parseInt(String(speedText.value), 10);
    if (Number.isFinite(n)) replay.setSpeed(n);
}
function onSpeedBlur() {
    speedEditing.value = false;
    speedText.value = String(currentSpeed.value);
}

// Escape, klik udenfor, fokus der forlader menuen, fokus ind ved åbning og
// tilbage til knappen ved lukning: reglerne bor i useBarMenuDismiss.js, som
// alle fire menuer på bundbjælken deler.
//
// Tastaturet skal kunne lukke den, ikke kun musen. Ellers kunne Tab føre
// fokus videre ud i bundbjælken, mens menuen blev stående og afspilningen
// kørte videre, og fx "Kopiér" ville kopiere andre grupper end dem på
// skærmen. Afspilningen er et kig, ikke en tilstand: slipper den, når man
// går væk fra menuen, kan ingen udgang være uenig med skærmen.
//
// Menuen skifter selv indhold, når afspilningen starter: "Se kørslen"
// forsvinder under fingeren, og fokus falder et øjeblik på <body>. Derfor
// tæller <body> ikke som "udenfor" (ellers stoppede afspilningen i samme
// sekund, den blev startet), og fokus flyttes til Pause nedenfor.
//
// Er der ingen optagelse, er "Se kørslen" slået fra og kan ikke få fokus. Så
// tager roden selv imod fokus (den har `tabindex="-1"` og et navn), og
// forklaringen inde i menuen bliver læst op.
const { onRootFocusOut } = useBarMenuDismiss(rootRef, {
    anchorClass: 'replay-anchor',
    onClose: () => emit('close'),
});

// Når afspilningen starter, byttes "Se kørslen" ud med afspillerens fem
// knapper. Den knap, læreren lige trykkede på, forsvinder altså under hende,
// og fokus falder på <body>. Fokus flyttes derfor til Pause, den knap, man
// skal bruge som det næste.
watch(() => !!rp.value, (running) => {
    if (!running) return;
    nextTick(() => {
        const inside = rootRef.value?.contains(document.activeElement);
        // Kun hvis fokus faldt på gulvet eller stod i menuen i forvejen.
        // Ellers ville vi rive markøren væk fra et helt andet sted på siden.
        if (document.activeElement !== document.body && !inside) return;
        rootRef.value?.querySelector('.play-toggle')?.focus();
    });
});
</script>

<template>
  <!-- role="group": et <div> uden rolle er `generic`, og ARIA forbyder et
       navn på den. Uden rollen ville menuen åbne sig tavst for en
       skærmlæser, netop når roden selv tager imod fokus (ingen optagelse =>
       "Se kørslen" er slået fra og kan ikke fokuseres). Med en rigtig rolle
       bliver navnet læst op, og aria-describedby sørger for, at forklaringen
       følger med. -->
  <div ref="rootRef" class="replay-menu" v-popup-menu :style="menuStyle" @focusout="onRootFocusOut"
       tabindex="-1" role="group" aria-label="Se kørslen"
       :aria-describedby="rp ? null : 'replay-menu-intro'">
    <div class="arrow" :style="arrowStyle"></div>

    <template v-if="!rp">
      <button class="start" @click="emit('start')" :disabled="!canReplay || !recordingMatches">
        <Clapperboard :size="14" />
        <span>Se kørslen</span>
      </button>
      <p v-if="attemptsText" class="attempts">{{ attemptsText }}</p>
      <p v-if="blockedReason" id="replay-menu-intro" class="warning">{{ blockedReason }}</p>
      <p v-else-if="!canReplay" id="replay-menu-intro" class="help">
        Der er ingen kørsel at vise endnu. Tryk {{ reactiveState.activeView === 'matrix' ? UI_NAMES.generateMatrix : UI_NAMES.generate }}, så optages den
        automatisk, og her kan du bagefter se, hvordan grupperne blev til.
      </p>
      <p v-else id="replay-menu-intro" class="help">
        Se den gemte vej fra uddelingen til resultatet. Dine grupper røres ikke.
      </p>
    </template>

    <template v-else>
    <div class="row">
      <button class="btn" @click="replay.restart()"
              :disabled="!rp.frameIndex"
              title="Forfra: se uddelingen igen" aria-label="Start forfra">
        <RotateCcw :size="14" />
      </button>

      <!-- .play-toggle: fokus lander her, når menuen åbner med afspilningen
           i gang (data-first-focus, useBarMenuDismiss.js), og når "Se
           kørslen" forsvinder under fingeren. -->
      <button class="btn play-toggle" data-first-focus @click="replay.toggle()"
              :title="rp.playing ? 'Pause' : 'Afspil'"
              :aria-label="rp.playing ? 'Pause' : 'Afspil'">
        <Pause v-if="rp.playing" :size="14" />
        <Play v-else :size="14" />
      </button>

      <input class="scrubber" type="range" min="0" :max="rp.total"
             :value="rp.frameIndex" :disabled="!rp.total"
             aria-label="Spol i afspilningen"
             @input="replay.seek($event.target.value)" />

      <button class="btn" @click="replay.toEnd()" :disabled="!rp.total"
              title="Hop til slut" aria-label="Hop til slut">
        <SkipForward :size="14" />
      </button>
    </div>

    <div class="row">
      <label class="speed-field">
        <span>ms pr. bytte</span>
        <input type="number" :min="replay.MIN_SPEED_MS" :max="replay.MAX_SPEED_MS" step="10"
               v-model="speedText"
               @focus="speedEditing = true" @input="onSpeedInput" @blur="onSpeedBlur"
               aria-label="Hastighed i millisekunder pr. bytte" />
      </label>
    </div>

    <p class="status">{{ status }}</p>
    <p v-if="attemptsText" class="attempts">{{ attemptsText }}</p>

    <p v-if="kindLabel" class="kind" :data-kind="rp.last ? rp.last.kind : ''">{{ kindLabel }}</p>

    <!-- For mange trin til at vise alle, så slutningen er lagt
         sammen til ét spring. Grupperne til sidst er stadig de rigtige. -->
    <p v-if="currentRun && currentRun.merged" class="warning">
      Der var for mange bytter til at vise dem alle, så slutningen er samlet i ét spring.
    </p>
    </template>
  </div>
</template>

<style scoped>
/* Samme ramme som kørselshistorikken (RunHistoryMenu.vue) og Del-menuen
   (ShareMenu.vue): papir, 1 px hårlinje, radius 12 og den samme lille
   skygge som opskriftens menuer (.rtok__pop). Knapperne er bløde flader
   uden ramme. Reglerne stod før under html.grup i app.css (261. gennemsyn). */
.replay-menu {
    position: absolute;
    /* Lige over knappen, samme mål som kørselshistorikken. */
    inset-block-end: calc(100% + 10px);
    inset-inline-start: 0;
    z-index: 20;
    padding: 10px;
    box-sizing: border-box;
    /* Fast bredde. Se begrundelsen i useBarPopover.js. Sættes også i JS,
       som skrumper den på en smal skærm. */
    inline-size: 320px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    text-align: start;
    background: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 12px;
    box-shadow: 0 12px 32px oklch(0 0 0 / 12%);
}

/* Den lille pil ned mod knappen, i menuens papir og hårlinje */
.arrow {
    position: absolute;
    inset-block-start: 100%;
    inline-size: 12px;
    block-size: 6px;
    background: var(--paper);
    border-inline: 1px solid;
    border-block-end: 1px solid;
    border-color: var(--rule);
    clip-path: polygon(0 0, 100% 0, 50% 100%);
}

.row {
    display: flex;
    align-items: center;
    gap: 8px;
}

.help {
    margin: 0;
    font-size: 11px;
    line-height: 1.4;
    color: var(--text-muted);
}

.start {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-block-size: 32px;
    border: 0;
    border-radius: 8px;
    background: var(--paper-3);
    color: var(--ink);
    font-size: 12px;
    cursor: pointer;
}

.start:hover:not(:disabled) { background: var(--rule); }
.start:disabled { opacity: 0.45; cursor: not-allowed; }

.btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    /* 44 px er minimum for en finger. Knappen er lille, så feltet omkring
       den bærer resten. */
    min-inline-size: 34px;
    min-block-size: 30px;
    border: 0;
    border-radius: 8px;
    background: var(--paper-3);
    color: var(--ink);
    cursor: pointer;
}

.btn:hover:not(:disabled) { background: var(--rule); }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }

.scrubber {
    flex: 1 1 auto;
    min-inline-size: 0;
    accent-color: var(--primary);
    cursor: pointer;
}

.speed-field {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-muted);
    white-space: nowrap;
}

.speed-field input {
    inline-size: 64px;
    padding-inline: 6px;
    padding-block: 4px;
    border: 1px solid var(--border-input);
    border-radius: 8px;
    background: var(--bg-input);
    color: var(--text-main);
    font-size: 12px;
}

/* Hvilket forsøg grupperne kom fra. Mørkere end hjælpeteksten:
   det er et svar, ikke en forklaring. */
.attempts {
    margin: 0;
    font-size: 12px;
    font-weight: 500;
    color: var(--text-main);
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
}

.status {
    margin: 0;
    font-size: 11px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
}

/* Farven bærer forklaringen: næsten halvdelen af bytterne er motoren, der
   gør det værre med vilje for at slippe ud af en blindgyde. Uden den skelnen
   ser afspilningen ud, som om programmet flytter rundt i blinde. */
.kind {
    margin: 0;
    align-self: flex-start;
    padding-inline: 8px;
    padding-block: 3px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: var(--surface-tint);
    color: var(--text-link);
}

.kind[data-kind="0"] { background: var(--color-success-bg); color: var(--color-success); }
.kind[data-kind="1"] { background: var(--color-warning-bg); color: var(--color-warning); }

.warning {
    margin: 0;
    padding-inline: 8px;
    padding-block: 4px;
    border-radius: 8px;
    background: var(--color-warning-bg);
    color: var(--color-warning);
    font-size: 11px;
    font-weight: 600;
    line-height: 1.4;
}
</style>
