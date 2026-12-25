<script setup>
import { computed, ref, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { UI_NAMES } from '../../js/modules/page.js';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { isColumnMasked } from '../../js/modules/lookups.js';
import GroupCard from './GroupCard.vue';
import { modalActions } from '../../js/modules/modalState.js';
import * as groupActions from '../../js/modules/groupActions.js';
import { addEmptyGroup } from '../../js/modules/groupActions.js';
import ShareMenu from './ShareMenu.vue';
import SaveMenu from '../app/SaveMenu.vue';
import { Tag, Clipboard, ClipboardPaste, Save, Users, Shuffle, UserPlus, Lock, Trash2, Grid2x2Plus, History, Share2, ChevronDown, Clapperboard } from 'lucide-vue-next';
import { isDragging, dropOnTrash, pickedMemberId, pickedMemberName, cancelPickUp } from '../../composables/useDragDrop.js';
import { isModalOpen } from '../../composables/useModalFocus.js';
import { hasRuns, previewRunGroups, previewRunMatrixStale } from '../../js/modules/runHistory.js';
import { hints } from '../../js/modules/hints.js';
import RunHistoryMenu from './RunHistoryMenu.vue';
import ReplayMenu from './ReplayMenu.vue';
import * as replay from '../../js/modules/replay.js';
import { groupSetFingerprint } from '../../js/modules/groups.js';
import { memberIdStr } from '../../js/modules/students.js';
import { MATRIX_EXCLUDED_RULES } from '../../js/modules/ruleTypes.js';
import { groupNumberOf } from '../../js/modules/engineInput.js';

const props = defineProps({
    isMatrix: { type: Boolean, default: false },
    idColumn: { type: String, required: true }
});


// Findes der stamgrupper? Så skal matrixens tomme felt ikke bede om at
// generere stamgrupper først, men fx forklare, at en stamgruppe er fraværende.
const hasStandardGroups = computed(() => (reactiveState.storedStandardGroups || []).length > 0);

// De grupper, der gælder lige nu: stam eller matrix, alt efter visningen.
const groups = computed(() => {
    if (props.isMatrix) return reactiveState.storedMatrixGroups || [];
    return reactiveState.storedStandardGroups || [];
});

const hasGroups = computed(() => groups.value.length > 0);
// Er hver eneste synlige gruppe låst? Styrer både teksten og farven på
// "Lås alle / Lås alle op".
const allLocked = computed(() => groups.value.length > 0 && groups.value.every(g => g.locked));

// Visningens regler: stamgruppernes eller matrixens.
// En gemt "Opdel" i matrixreglerne (fra en importeret klasse) får motoren
// aldrig (MATRIX_EXCLUDED_RULES, se buildEngineInput), så dens kolonne skal
// heller ikke stå som mærkat på matrixkortene, som om grupperne var delt
// efter den.
const viewRules = computed(() => {
    const cls = reactiveState.currentClass;
    if (!cls) return [];
    if (!props.isMatrix) return cls.rules || [];
    return (cls.matrixRules || []).filter(r => !MATRIX_EXCLUDED_RULES.includes(r?.type || r?.name));
});

// De kolonner, reglerne står på. Dem viser mærkaterne på kortene. En kolonne,
// læreren har skjult i elevlisten, vises heller ikke her: før stod karakteren
// på kortet foran klassen, selv om elevlisten viste prikker (gennemgang 22/12 2026).
const activeRuleColumns = computed(() => {
    const cols = [];
    viewRules.value.forEach(r => {
        if (r.column && !cols.includes(r.column) && !isColumnMasked(r.column)) cols.push(r.column);
    });
    return cols;
});

// Kolonnerne under Balancér-reglerne, alle, ikke kun den første: flere
// Balancér-regler virker på én gang (se GroupCard's `averages`).
const balanceColumns = computed(() => {
    const cols = [];
    for (const r of viewRules.value) {
        if (r.type === 'balance' && r.column && !cols.includes(r.column) && !isColumnMasked(r.column)) cols.push(r.column);
    }
    return cols;
});

const showTags = computed(() => reactiveState.showGroupTags);

// Del-menuen: udskrift og Excel. Den lukker selv, når man klikker eller
// tabber væk fra den (useBarMenuDismiss), også når en af de andre menuer på
// bjælken åbnes, så den behøver ikke kende dem.
const shareMenuOpen = ref(false);

function toggleShareMenu() {
    shareMenuOpen.value = !shareMenuOpen.value;
}

// Gem-menuen (to slags gem bag én knap). Lukker selv ved klik udenfor.
const saveMenuOpen = ref(false);

function toggleSaveMenu() {
    saveMenuOpen.value = !saveMenuOpen.value;
}

function toggleTags() {
    groupActions.toggleTags();
}

function onCopy() {
    groupActions.copyGroupsToClipboard();
}

function onSaveCol() {
    groupActions.handleSaveAsColumn();
}

function onSaveSession() {
    modalActions.openSaveSession();
}

function onAddLatecomer() {
    modalActions.openLatecomer();
}

// Gendan grupper fra en tidligere kopieret liste eller fra en gemt kolonne.
// Altid stamgrupperne. Matrixen dannes på tværs af dem og markeres forældet.
function onRestoreGroups(tab = 'text') {
    modalActions.openRestoreGroups(tab);
}

// Slået fra, mens en kørsel er i gang. Ellers ville gendannelsen lykkes, og
// motorens resultat ville lande bagefter og overskrive den i stilhed
// (`activeJobId` peger stadig på den kørsel, så stale-vagten i generation.js
// lader den passere). Den allerførste generering er netop tilfældet, hvor
// knappen står i tom-tilstanden og er lige ved hånden. Vil man alligevel, er
// vejen at stoppe kørslen først.
const canRestore = computed(() => !reactiveState.isGenerating);

function onGlobalLock() {
    groupActions.handleGlobalLock();
}

// Kørselshistorik. Knappen er slået fra, indtil der er en tidligere kørsel.
// Efter den allerførste generering er der ikke noget at gå tilbage til, og en
// tom popup ville bare være en blindgyde. Vi læser reactiveState direkte, så
// computed'en genberegnes, når stakken ændrer sig.
const canGoBack = computed(() => {
    void reactiveState.storedStandardGroups;
    // Matrixgrupperne skal med som afhængighed. En matrix-generering lægger
    // også en kørsel i stakken, men rører kun storedMatrixGroups. Uden den
    // her linje bliver computed'en ikke regnet om, og knappen står grå.
    void reactiveState.storedMatrixGroups;
    void reactiveState.currentClass;
    return hasRuns();
});

const menuOpen = ref(false);

function onRunHistory() {
    menuOpen.value = !menuOpen.value;
}

// ─── Hvilke grupper der tegnes ──────────────────────────────────────────────
// Normalt de rigtige. Holder læreren musen over en tidligere kørsel i
// historik-menuen, tegnes den kørsels grupper i stedet, i de samme kort, så
// man kan se forskellen på stedet. Intet gemmes. state.previewRunIndex
// nulstilles, når musen forlader menuen.
const isPreviewing = computed(() => reactiveState.previewRunIndex !== null);

// Afspilningen af en optaget kørsel: samme princip som forhåndsvisningen
// ovenfor. Kortene tegner et andet billede, mens intet af det rigtige ændres.
// Stopper afspilningen, falder de tilbage af sig selv.
//
// Forrige billedes kort: gruppenavn → { source, key, card }.
// Et bytte flytter to elever, men billedet bygges forfra hver gang. Fik alle
// kort et nyt gruppe-objekt, tegnede alle kort sig om ved hvert bytte, og det
// holder en langsom computer travl hele afspilningen (se replayMark i
// GroupCard.vue). Et kort, hvis elever er de samme som i forrige billede, får
// derfor samme objekt igen, og så lader Vue det være. Kun en hukommelse til
// næste billede. Intet gemmes.
let lastReplayCards = new Map();

const replayGroups = computed(() => {
    const r = reactiveState.replay;
    // Skifter læreren visning midt i en afspilning, hører optagelsen ikke til
    // de kort, der nu står på skærmen (isReplaying er falsk). Så tegner vi den ikke.
    if (!isReplaying.value || !r.seating.length) {
        lastReplayCards = new Map();
        return null;
    }

    const locked = new Set(r.lockedGroups);
    const real = groups.value;
    const byName = new Map(real.map(g => [g.name, g]));
    const nextCards = new Map();

    // De låste grupper stod uden for hele kørslen og skal stå helt stille.
    const frames = r.seating.map((members, i) => {
        const name = r.groupNames[i] || `Group ${i + 1}`;
        const source = byName.get(name);
        const key = members.join('\u0001');
        const before = lastReplayCards.get(name);
        const card = (before && before.source === source && before.key === key)
            ? before.card
            : { ...(source || {}), name, members };
        nextCards.set(name, { source, key, card });
        return card;
    });
    lastReplayCards = nextCards;

    // Mens der deles ud, tegnes en gruppe først, når den har fået sin første
    // elev, så man kan se fordelingen tage form.
    //
    // Forbehold: motoren regner antallet af grupper ud først og deler
    // derefter ud i dem, så de tomme grupper findes allerede. Kortet dukker
    // op, når gruppen får sit første medlem, hvilket er det, man kan se.
    // Efter uddelingen vises alle, også en gruppe, der endte tom.
    const duringDeal = r.frameIndex < r.dealCount;
    const visible = duringDeal ? frames.filter(g => g.members.length > 0) : frames;

    const lockedCards = real.filter(g => locked.has(g.name));
    const num = (name) => groupNumberOf(name) ?? 999999;
    return [...lockedCards, ...visible].sort((a, b) => num(a.name) - num(b.name));
});

// De grupper, kortene tegner: afspilningens billede, en forhåndsvist kørsel
// eller de rigtige grupper, i den rækkefølge. En afspilning har læreren
// startet aktivt, en forhåndsvisning er bare musen, der hviler i
// historik-menuen. Derfor vinder afspilningen.
const shownGroups = computed(() => {
    if (replayGroups.value) return replayGroups.value;
    if (isPreviewing.value) {
        const g = previewRunGroups(reactiveState.previewRunIndex, props.isMatrix);
        if (g) return g;
    }
    return groups.value;
});

// Viser forhåndsvisningen en forældet matrix? Kortene ser ud som en gyldig
// matrix, men kørslen kommer tilbage som "skal dannes igen" og må ikke bruges,
// som den er. Menuens info-linje sidder ved bundbjælken, mens læreren kigger
// op på kortene, så det skal også stå her.
// Står opskriftens besked om en forældet matrix lige over kortene
// (matrixStaleHint i hints.js), siger den det allerede, og to advarsler om
// samme sag er én for meget. Men kun mens beskeden står der: har læreren
// lukket den med krydset, er linjen her det eneste, der siger det.
const staleHintShown = computed(() => hints.value.some(h => h.id === 'hint:matrix-stale'));
const previewShowsStaleMatrix = computed(() =>
    props.isMatrix && isPreviewing.value && !replayGroups.value
    && !staleHintShown.value
    && shownGroups.value.length > 0
    && previewRunMatrixStale(reactiveState.previewRunIndex));

// ─── Afspilning af kørslen ──────────────────────────────────────────────────
const rp = computed(() => reactiveState.replay);

// Under en afspilning er kortene et billede, ikke noget man kan rette i,
// præcis som ved forhåndsvisningen af en tidligere kørsel. Ellers kunne
// læreren nå at slette en gruppe eller flytte en elev i en fordeling, der
// forsvinder i samme øjeblik, afspilningen går videre.
// Kun sand for den visning, afspilningen hører til. Ellers ville et skift til
// matrix midt i en stam-afspilning låse matrixkortene, uden at der var noget
// at se.
const isReplaying = computed(() =>
    !!reactiveState.replay && reactiveState.replay.view === viewKey.value);

// Et tryk et vilkårligt sted, mens afspilningen kører, holder kortene låst,
// til fingeren eller musen slippes. Det er trykket i afspilningens billede,
// der betyder noget. Et tryk i afspilleren selv koster intet, for kortene er
// låst i forvejen.
//
// Hvorfor: trykket uden for afspilleren lukker den (ReplayMenu), og så skifter
// kortene i samme øjeblik fra billedet til de rigtige grupper, mens musen
// stadig er nede. Så ville Chromium og WebKit trække den elev, der sidder på
// pladsen i de rigtige grupper, og flytte en elev, læreren aldrig rørte.
//
// Låsen slippes først et tik efter pointerup, så klikket, der følger lige
// efter, heller ikke rammer et kort, læreren ikke kunne se.
const holdUntilRelease = ref(false);
let releaseTimer = null;
function onPointerDownDuringReplay() {
    if (isReplaying.value) holdUntilRelease.value = true;
}
function onPointerRelease() {
    if (!holdUntilRelease.value) return;
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => { holdUntilRelease.value = false; }, 0);
}
// I capture-fasen: lytteren skal se afspilningen, før menuens egen lytter
// lukker den.
onMounted(() => {
    document.addEventListener('pointerdown', onPointerDownDuringReplay, true);
    document.addEventListener('pointerup', onPointerRelease, true);
    document.addEventListener('pointercancel', onPointerRelease, true);
});
onUnmounted(() => {
    clearTimeout(releaseTimer);
    document.removeEventListener('pointerdown', onPointerDownDuringReplay, true);
    document.removeEventListener('pointerup', onPointerRelease, true);
    document.removeEventListener('pointercancel', onPointerRelease, true);
});

// Rul det, der lige skete, ind i billedet.
//
// På en smal skærm er gruppekortene en lang søjle, og de to elever, der
// byttede, ligger tit uden for billedet.
//
// `block: 'nearest'` er hele pointen: er eleven allerede synlig, sker der
// intet. Kun når hun er uden for billedet, rulles der, og kun så langt som
// nødvendigt. Ellers ville hvert eneste bytte rykke siden.
//
// Øjeblikkeligt, ikke blødt: ved 60 ms pr. bytte ville en blød rulning aldrig
// nå frem, før den næste begyndte.
//
// Begge, ikke bare den ene: et bytte er to elever, der skifter plads. Kan de
// to ikke være i billedet samtidig, vises den første, og statuslinjen nævner
// dem begge ved navn.
//
// To ting måles, ikke gættes:
//
// 1) Hvem der ruller. Siden selv kan ikke rulle (`scrollHeight` er lig
//    `innerHeight`). Gruppekortene ligger i en indre beholder med sin egen
//    rulning, så `window.scrollBy` gør ingenting.
// 2) Hvor meget der er dækket. Det faste bånd foroven og afspilleren forneden
//    ligger oven på beholderen, så dens synlige felt er mindre end den selv
//    tror. Faste tal passer ikke i et smalt panel.
function scrollParent(el) {
    let p = el.parentElement;
    while (p && p !== document.body) {
        const st = getComputedStyle(p);
        if (/(auto|scroll)/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
        p = p.parentElement;
    }
    return null;
}

watch(() => reactiveState.replay && reactiveState.replay.frameIndex, async () => {
    if (!reactiveState.replay) return;
    await nextTick();
    const els = [...document.querySelectorAll('.group-grid li.replay-moved')];
    if (!els.length) return;

    const scroller = scrollParent(els[0]);
    if (!scroller) return;   // alt er i billedet i forvejen, intet at rulle

    const gap = 12;
    const box = scroller.getBoundingClientRect();
    const header = document.querySelector('.settings-panel, .create-topbar');
    const footer = document.querySelector('.replay-menu') || document.querySelector('.floating-action-bar');
    const bandTop = Math.max(box.top, header ? header.getBoundingClientRect().bottom : 0) + gap;
    const bandBottom = Math.min(box.bottom, footer ? footer.getBoundingClientRect().top : box.bottom) - gap;
    if (bandBottom <= bandTop) return;

    const rects = els.map(e => e.getBoundingClientRect());
    const pairTop = Math.min(...rects.map(r => r.top));
    const pairBottom = Math.max(...rects.map(r => r.bottom));

    if (pairBottom - pairTop > bandBottom - bandTop) {
        // For langt fra hinanden til at være i billedet samtidig. Så centreres
        // den første, og statuslinjen nævner dem begge ved navn.
        scroller.scrollTop += rects[0].top - (bandTop + bandBottom) / 2;
        return;
    }
    // Ellers: rul kun, hvis parret stikker ud, og kun så langt som nødvendigt.
    // Er de allerede i billedet, sker der intet.
    if (pairTop < bandTop) scroller.scrollTop += pairTop - bandTop;
    else if (pairBottom > bandBottom) scroller.scrollTop += pairBottom - bandBottom;
});

// Forsvinder panelet, stopper afspilningen. Afspilleren er en del af panelet,
// og en afspilning, der kører videre usynligt, kan man hverken se eller stoppe.
//
// Browserens Tilbage (knappen, et swipe, Alt+← / ⌘[) sender intet tryk og
// intet fokus ind i siden, så afspilleren lukker sig ikke selv.
//
// Det dækker også skiftet mellem stamgrupper og matrix: GroupsTab skifter
// opskriften med `<component :is>`, og panelet står i dens slot, så det bliver
// monteret om. En `watch` på `isMatrix` ville aldrig fyre, for det gamle panel
// får aldrig den nye værdi. Det bliver fjernet.
onUnmounted(() => replay.stop());

// Gruppekortenes egen overgang varer et halvt sekund. Under en afspilning
// dukker kortene op i takt med uddelingen, så den skal følge hastigheden,
// samme afvejning som medlemslistens `--list-dur` i GroupCard.vue. Loftet er
// det halve sekund, den er tegnet til. Gulvet er 40 ms, så bevægelsen ikke
// forsvinder helt.
const gridDuration = computed(() => {
    const r = reactiveState.replay;
    if (!r) return null;
    return { '--group-list-dur': `${Math.max(40, Math.min(500, r.speed))}ms` };
});

// Optagelsen findes kun i hukommelsen (se state.js), og den hører til de
// grupper, den dannede. Har læreren flyttet en elev i hånden siden, ville
// afspilningen køre hen mod en placering, kortene ikke har, så siger vi fra
// i stedet. En ny rækkefølge inde i et kort er ikke en flytning: aftrykket
// er uden rækkefølgen (groupSetFingerprint), og afspilningen tegnes i
// kortenes rækkefølge (withCardOrder i replay.js). Et nyt emne på et kort er
// det heller ikke: billederne tegnes med kortets emne, som det er nu
// (replayGroups ovenfor).
const viewKey = computed(() => (props.isMatrix ? 'matrix' : 'standard'));
const recording = computed(() => reactiveState.lastRecording[viewKey.value]);

const recordingMatches = computed(() => {
    if (!recording.value) return false;
    return groupSetFingerprint(groups.value)
        === reactiveState.lastRecordingFingerprint[viewKey.value];
});

const canReplay = computed(() => !!recording.value);

const replayBlockedReason = computed(() => {
    if (!recording.value) return null;
    if (recordingMatches.value) return null;
    return 'Grupperne er ændret, siden optagelsen blev lavet.';
});

function startReplay() {
    const rec = recording.value;
    // Dobbelttjekket er ikke overflødigt, selv om knappen er slået fra: der går
    // et øjeblik, fra menuen tegnede sig, til der klikkes, og i det øjeblik kan
    // en elev være flyttet.
    if (!rec || !recordingMatches.value) return;
    const data = replay.withCardOrder(rec.data, rec.groupNames, groups.value, memberIdStr);
    replay.start(data, rec.groupNames, rec.lockedGroups, viewKey.value);
    // Og den kører med det samme, så læreren ikke skal trykke Afspil oven i
    // "Se kørslen".
    replay.play();
}

const replayMenuOpen = ref(false);

function toggleReplayMenu() {
    // Går ikke gennem en simpel !open: lukningen skal også stoppe
    // afspilningen. Ellers bliver kortene stående på det billede, afspilningen
    // var nået til, uden knapper til at komme videre eller tilbage.
    if (replayMenuOpen.value) return closeReplayMenu();
    replayMenuOpen.value = true;
    // Filmklappen starter afspilningen med det samme, uden et mellemtrin. Kan
    // kørslen ikke afspilles (ingen optagelse, eller grupperne er ændret
    // siden), åbner menuen og siger hvorfor.
    if (canReplay.value && recordingMatches.value) startReplay();
}

// Lukkes menuen, stopper afspilningen med. Ellers ville den køre videre uden
// noget sted at aflæse, hvor den er, og kortene ville blive ved med at vise
// et billede, læreren ikke længere kan styre.
function closeReplayMenu() {
    replay.stop();
    replayMenuOpen.value = false;
}

// ─── Markering: fortryd med Escape ──────────────────────────────────────────
// Har læreren markeret en elev (klik/tap/Enter) uden at ville flytte hende,
// skal Escape kunne fortryde.
function onEscapeCancelPick(e) {
    if (e.key !== 'Escape') return;
    if (!pickedMemberId.value) return;
    // Er et modalvindue eller en åben skuffe ovenpå, ejer den tasten. Alle
    // lytter på document, så uden tjekket ville ét tryk lukke to ting på én
    // gang (stopPropagation hjælper ikke mellem lyttere på samme element).
    // Vinduerne spørges gennem `isModalOpen()` og ikke med et klasse-opslag:
    // Undgåelser-vinduet hedder ikke `.modal-overlay`.
    if (isModalOpen()) return;
    cancelPickUp();
}
onMounted(() => document.addEventListener('keydown', onEscapeCancelPick));
onUnmounted(() => document.removeEventListener('keydown', onEscapeCancelPick));

// Papirkurven
const trashActive = ref(false);

// Stopper et træk hvor som helst på siden, skal papirkurven holde op med at
// lyse, også når slippet aldrig ramte den.
watch(isDragging, (ongoing) => {
    if (!ongoing) {
        trashActive.value = false;
    }
});

// Papirkurven uden mus ligger i elevens egen række på gruppekortet
// (`onExcludePickedHere()` i GroupCard.vue). Slip-zonen her kan hverken
// tappes på en iPad eller nås fra tastaturet.

function onTrashDragOver(e) { e.preventDefault(); trashActive.value = true; }
function onTrashDragLeave() { trashActive.value = false; }
function onTrashDrop(e) {
    e.preventDefault();
    trashActive.value = false;
    dropOnTrash(props.idColumn);
}
</script>

<template>
    <div class="results-panel">

          <div>
            <!-- Status for markeret elev, kun for skærmlæsere.
                 Se .pick-status i stilarket for, hvorfor den ikke tegnes
                 på skærmen. -->
            <div class="pick-status" role="status" aria-live="polite">
                <template v-if="pickedMemberId">
                    {{ pickedMemberName }} er markeret. Vælg "Flyt hertil"
                    nederst på et andet gruppekort, eller brug "Meld fraværende"
                    og "Fortryd" i elevens egen række. Esc fortryder.
                </template>
            </div>
            <!-- Forhåndsvisning af en kørsel, hvis matrix er forældet. -->
            <p v-if="previewShowsStaleMatrix" class="preview-stale-note" role="status">
                Forældet matrix: den blev dannet ud fra tidligere stamgrupper.
                Henter du kørslen, skal matrixen dannes igen.
            </p>
            <!-- Ét gitter for begge visninger. :key skifter med visningen, så
                 gitteret bygges forfra ved et skift.
                 id'erne bruges af stilarket og e2e-testene. -->
            <TransitionGroup
                 name="group-list"
                 tag="div"
                 :key="viewKey"
                 :id="isMatrix ? 'matrix-display' : 'groups-display'"
                 class="group-grid"
                 :inert="isPreviewing || isReplaying || holdUntilRelease"
                 :style="gridDuration"
                 :class="{ 'hide-tags': !showTags, isPreviewing, 'is-locked': isPreviewing || isReplaying || holdUntilRelease, 'is-empty': shownGroups.length === 0 }">
                <!-- Tælles på de grupper, der tegnes, ikke på den rigtige
                     tilstand: under en forhåndsvisning af en kørsel uden
                     grupper i denne visning er gitteret tomt, og så skal
                     læreren have en forklaring. -->
                <div v-if="shownGroups.length === 0 && !isMatrix" key="placeholder_std" class="empty-state">
                    <Users :size="48" style="opacity:0.3;" />
                    <template v-if="isReplaying">
                        <strong>Klar til at dele ud</strong>
                        <span>Grupperne dukker op, efterhånden som motoren lægger eleverne.</span>
                    </template>
                    <template v-else-if="isPreviewing">
                        <strong>Ingen stamgrupper i denne kørsel</strong>
                        <span>Kørslen havde kun matrixgrupper.</span>
                    </template>
                    <template v-else>
                        <strong>Ingen grupper endnu</strong>
                        <span>Vælg dine regler i gruppeopskriften og tryk <strong>{{ UI_NAMES.generate }}</strong>.</span>
                        <button class="empty-restore-btn" @click="onRestoreGroups('column')"
                                :disabled="!canRestore">
                            <ClipboardPaste :size="13" />
                            <span>Eller gendan grupper du har brugt før</span>
                        </button>
                    </template>
                </div>
                <div v-else-if="shownGroups.length === 0" key="placeholder_mtx" class="empty-state">
                    <Shuffle :size="48" style="opacity:0.3;" />
                    <template v-if="isReplaying">
                        <strong>Klar til at dele ud</strong>
                        <span>Matrixgrupperne dukker op, efterhånden som motoren lægger eleverne.</span>
                    </template>
                    <template v-else-if="isPreviewing">
                        <strong>Ingen matrix i denne kørsel</strong>
                        <span>Kørslen havde kun stamgrupper. Henter du den frem, forsvinder matrixen på skærmen.</span>
                    </template>
                    <template v-else-if="hasStandardGroups">
                        <strong>Ingen matrixgrupper endnu</strong>
                        <span>Tryk <strong>{{ UI_NAMES.generateMatrix }}</strong> for at danne matrixgrupper på tværs af stamgrupperne.</span>
                    </template>
                    <template v-else>
                        <strong>Ingen matrixgrupper endnu</strong>
                        <span>Dan stamgrupperne først med <strong>{{ UI_NAMES.generate }}</strong>, skift derefter til <strong>{{ UI_NAMES.matrix }}</strong> og tryk <strong>{{ UI_NAMES.generateMatrix }}</strong>.</span>
                    </template>
                </div>
                <GroupCard
                    v-for="group in shownGroups"
                    :key="group.name"
                    :group="group"
                    :variant="viewKey"
                    :id-column="idColumn"
                    :active-rule-columns="activeRuleColumns"
                    :balance-columns="balanceColumns"
                />
            </TransitionGroup>
          </div>
        <!-- Bundbjælken -->
        <Transition name="float-up">
            <!-- role="group" og ikke "toolbar": en toolbar lover piletaster, og
                 knapperne her tabbes i stedet. Navnet fortæller en skærmlæser,
                 hvad den har landet i. -->
            <div v-if="hasGroups" class="floating-action-bar" role="group" aria-label="Handlinger på grupperne">
                <div class="action-pill-group">
                    <div class="share-anchor">
                        <button class="action-pill"
                                :class="{ active: shareMenuOpen }"
                                aria-haspopup="true"
                                :aria-expanded="shareMenuOpen ? 'true' : 'false'"
                                @click.stop="toggleShareMenu"
                                title="Udskriv grupperne, eller hent dem som Excel-fil">
                            <Share2 :size="13" />
                            <span>Del</span>
                        </button>
                        <ShareMenu v-if="shareMenuOpen" @close="shareMenuOpen = false" />
                    </div>
                    <!-- Ægte til/fra-knap: aria-pressed siger, om tags er fremme. -->
                    <button class="action-pill" :class="{ active: showTags }" :aria-pressed="showTags" @click="toggleTags" title="Vis/skjul elevernes tags og gruppernes snit">
                        <Tag :size="13" />
                        <span>Tags</span>
                    </button>
                    <button class="action-pill" @click="onCopy" title="Kopiér holdopdeling">
                        <Clipboard :size="13" />
                        <span>Kopiér</span>
                    </button>
                    <button v-if="!isMatrix" class="action-pill" @click="onRestoreGroups('text')"
                            :disabled="!canRestore"
                            :title="canRestore ? 'Gendan grupper fra en kopieret liste eller en gemt kolonne' : 'Vent til gruppedannelsen er færdig'">
                        <ClipboardPaste :size="13" />
                        <span>Gendan</span>
                    </button>
                </div>

                <span class="bar-sep"></span>

                <div class="action-pill-group">
                    <div class="run-history-anchor">
                        <!-- aria-haspopup/-expanded: samme mønster som Regler- og
                             Emner-skufferne. De siger, at knappen folder en menu
                             ud, og om den står åben. -->
                        <button class="action-pill icon-only"
                                :class="{ active: menuOpen }"
                                aria-haspopup="true"
                                :aria-expanded="menuOpen ? 'true' : 'false'"
                                @click.stop="onRunHistory"
                                :disabled="!canGoBack"
                                :title="canGoBack ? 'Tidligere kørsler' : 'Ingen tidligere kørsler endnu'">
                            <History :size="14" />
                        </button>
                        <RunHistoryMenu v-if="menuOpen" @close="menuOpen = false" />
                    </div>
                    <!-- Afspilning af kørslen. Samme plads og samme facon som
                         historikken ved siden af. Begge er "se hvad der
                         skete", ikke "ret i grupperne". -->
                    <div class="replay-anchor">
                        <button class="action-pill icon-only"
                                :class="{ active: replayMenuOpen || !!rp }"
                                aria-haspopup="true"
                                :aria-expanded="replayMenuOpen ? 'true' : 'false'"
                                @click.stop="toggleReplayMenu"
                                title="Afspil kørslen">
                            <Clapperboard :size="14" />
                        </button>
                        <ReplayMenu v-if="replayMenuOpen"
                                    :can-replay="canReplay"
                                    :recording-matches="recordingMatches"
                                    :blocked-reason="replayBlockedReason"
                                    :attempts-text="recordingMatches ? (recording.attemptsText || '') : ''"
                                    @start="startReplay"
                                    @close="closeReplayMenu" />
                    </div>
                    <button class="action-pill icon-only" @click="onAddLatecomer" title="Tilføj efternøler">
                        <UserPlus :size="14" />
                    </button>
                    <button class="action-pill icon-only" @click="addEmptyGroup" title="Tilføj gruppe">
                        <Grid2x2Plus :size="14" />
                    </button>
                    <button class="action-pill icon-only lock-all-btn" @click="onGlobalLock" :title="allLocked ? 'Lås alle op' : 'Lås alle'">
                         <Lock :size="14" :style="{ color: allLocked ? 'var(--color-warning)' : 'inherit' }" />
                    </button>
                    <div class="trash-zone-floating" :class="{ active: trashActive, dragging: isDragging }"
                         @dragover="onTrashDragOver" @dragleave="onTrashDragLeave" @drop="onTrashDrop" title="Træk elev herover for fravær"
                         aria-hidden="true">
                         <Trash2 :size="14" />
                    </div>
                </div>

                <span class="bar-sep"></span>

                <div class="action-pill-group">
                    <!-- Én Gem-knap med en menu, der forklarer de to slags gem -->
                    <div class="save-anchor">
                        <button class="action-pill primary-pill"
                                :class="{ active: saveMenuOpen }"
                                aria-haspopup="menu"
                                :aria-expanded="saveMenuOpen ? 'true' : 'false'"
                                @click.stop="toggleSaveMenu"
                                title="Gem grupperne i Historik, eller som kolonne i elevlisten">
                            <Save :size="13" />
                            <span>Gem</span>
                            <ChevronDown :size="12" aria-hidden="true" />
                        </button>
                        <SaveMenu v-if="saveMenuOpen" @close="saveMenuOpen = false"
                                  @history="onSaveSession" @column="onSaveCol" />
                    </div>
                </div>
            </div>
        </Transition>
    </div>
</template>

<style scoped>
/* Den tomme tilstands tekst: ligeligt fordelte linjer i stedet for et enkelt
   ord alene på den sidste ("… du har brugt før") */
.empty-state strong, .empty-state span { text-wrap: balance; }

/* ─── Gruppekortene glider på plads (TransitionGroup "group-list") ─────────
   Virker, selv om stilen er scoped: Vue giver kortets yderste element
   (GroupCard) også denne komponents data-v-attribut. Flyttet hertil fra
   style.css 11/12 2026 (335. gennemsyn). Sløringen (blur) er væk: rolig-temaet,
   det eneste tema, slog den altid fra. */
.group-list-move,
.group-list-enter-active,
.group-list-leave-active {
    /* Varigheden følger afspilningens hastighed, når en kørsel afspilles.
       Se `gridDuration` ovenfor. Ved 60 ms pr. elev ville et halvt sekund
       betyde, at kortet stadig var på vej ind, længe efter at otte flere
       elever var lagt i det. */
    transition: all var(--group-list-dur, 0.5s) cubic-bezier(0.2, 0, 0.2, 1);
    transform-origin: center top;
}

.group-list-enter-from,
.group-list-leave-to {
    opacity: 0;
    transform: scale(0.96) translateY(10px);
}

.group-list-leave-active {
    position: absolute;
    inline-size: 100%;
    z-index: 0;
}
/* ─── Status for markeret elev ────────────────────────────────────────────
   Kassen er altid i DOM'en (også tom), så aria-live kan nå at annoncere
   teksten. Et element, der først indsættes samtidig med sit indhold, bliver
   ofte læst op af en skærmlæser med et tomt resultat.

   Den er ikke synlig: en bjælke over gitteret ville skubbe kortene ned i
   samme øjeblik, læreren klikker. Handlingerne ("Meld fraværende",
   "Fortryd") sidder i elevens egen række på kortet, og de andre kort viser
   selv deres "Flyt hertil". Sætningen er kun nødvendig for den, der ikke kan
   se skærmen.

   Klippet, ikke `display: none`: et skjult element er ude af
   tilgængelighedstræet, og så ville aria-live aldrig sige noget. */
.pick-status {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}

/* === Bundbjælken === */
/* Historik-knappens plads i bjælken. Bevidst uden position: relative, for
   menuen skal have hele bjælken som holdepunkt, ikke den 34 px brede knap.
   Et absolut placeret element krymper til sin containing block, og med
   knappen som holdepunkt ville menuen få ét ord pr. linje.
   Menuen placeres i stedet vandret med et målt offset (se RunHistoryMenu). */
.run-history-anchor {
    display: flex;
    align-items: center;
}

/* Del-, Gem- og afspilningsknappens plads: samme regel som
   .run-history-anchor, uden position: relative, så menuen også har hele
   bjælken som holdepunkt. Se useBarPopover.js. */
.share-anchor,
.save-anchor,
.replay-anchor {
    display: flex;
    align-items: center;
}

/* Mens en tidligere kørsel forhåndsvises, er kortene et billede, ikke noget
   man kan rette i. Ellers kunne læreren nå at flytte en elev rundt i en
   fordeling, der forsvinder i samme øjeblik, musen forlader menuen.
   Selve spærringen sker med `inert` i skabelonen: pointer-events lukker kun
   musen ude, mens hvert elevnavn stadig har tabindex="0". `inert` tager hele
   gitteret ud af tabuleringen og slår klik, tastetryk og fokus fra på én
   gang. Dæmpningen her er det synlige signal. */
.group-grid.isPreviewing {
    opacity: 0.85;
}

/* is-locked følger `inert` (forhåndsvisning, afspilning og låsen til musen
   slippes). Safari 15.4 kender ikke `inert` (kom i 15.5), så dér er det
   denne linje, der holder musen ude. Uden den kunne læreren trække en elev
   i afspilningens billede (e2e/afspilning_traek.spec.ts). */
.group-grid.is-locked {
    pointer-events: none;
}

/* Linjen over kortene, når forhåndsvisningen er en forældet matrix. Samme
   advarselsfarve som beskederne i opskriften. */
.preview-stale-note {
    margin-block: 0 12px;
    padding-block: 8px;
    padding-inline: 12px;
    border-inline-start: 3px solid var(--color-warning);
    background: var(--color-warning-bg);
    border-radius: var(--radius-sm);
    color: var(--text-main);
    font-size: var(--font-sm);
    text-wrap: pretty;
}

/* ── Bundlinjen (Del, Tags, Kopiér … Gem) ───────────────────────────────────
   En flad linje i fuld bredde med en hårlinje foroven, som en sidefod på
   arket. Handlingerne står i midten, så linjen ikke ser skæv ud.
   Alt om bjælken står her (samlet fra GroupsTab.vue og app.css i 249.
   gennemsyn). z-index og fixed: bjælken ligger over kortene, og den er
   holdepunkt for menuerne (se .run-history-anchor ovenfor). */
.floating-action-bar {
    position: fixed;
    inset-block-end: 0;
    inset-inline: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    block-size: 52px;
    padding-inline: 24px;
    background: var(--paper);
    border-block-start: 1px solid var(--rule);
}

.action-pill-group {
    display: flex;
    align-items: center;
    gap: 4px;
}

.bar-sep {
    inline-size: 1px;
    block-size: 16px;
    margin-inline: 6px;
    background: var(--rule);
}

/* Knapperne: 36 px høje og radius 8, som knapperne i bjælken øverst, i
   Elevliste og i vinduerne. */
.action-pill {
    block-size: 36px;
    padding: 0 14px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--ink-2);
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
    transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
}
.action-pill:hover:not(:disabled) {
    background: var(--paper-3);
    color: var(--ink);
}

.action-pill.icon-only {
    inline-size: 36px;
    padding: 0;
    justify-content: center;
}

/* "Dan grupper igen" er hovedhandlingen, så Gem er en blød knap. Reglen står
   før .active: står Gem-menuen åben, er knappen blå som de andre åbne. */
.action-pill.primary-pill {
    background: var(--paper-3);
    color: var(--ink);
}
.action-pill.primary-pill:hover:not(:disabled) {
    background: var(--rule);
    color: var(--ink);
}

/* Åben menu (Del, Gem, historik, afspilning) eller tags fremme */
.action-pill.active {
    background: oklch(var(--primary-lch) / 10%);
    color: var(--primary);
}

/* Slået fra: fx kørselshistorikken, før der er noget at gå tilbage til.
   Hover-farven skal også slås fra, ellers ser knappen ud, som om den virker. */
.action-pill:disabled {
    opacity: 0.35;
    cursor: not-allowed;
}
.action-pill:disabled:hover {
    background: transparent;
    color: var(--text-muted);
}

/* ── Papirkurven i bundlinjen ───────────────────────────────────────────────
   Den er et mål for træk (en elev slippes på den for at blive meldt
   fraværende), ikke en knap. Den vises kun, mens en elev trækkes, yderst i
   linjen, så knapperne ikke flytter sig under musen. */
.trash-zone-floating {
    display: none;
    inline-size: 36px;
    block-size: 36px;
    border-radius: 8px;
    color: var(--ink-2);
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
    transition-timing-function: cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.trash-zone-floating:hover {
    background: var(--border-subtle);
}

/* Klar til at tage imod (en elev trækkes et andet sted) */
.trash-zone-floating.dragging {
    display: flex;
    position: absolute;
    inset-inline-end: 24px;
    inset-block-start: 50%;
    translate: 0 -50%;
    background: var(--color-error-bg);
    border: 1px dashed var(--color-error-border);
}

/* Eleven holdes over papirkurven */
.trash-zone-floating.active {
    background: var(--color-error-border);
    color: var(--color-error);
    border: 1px solid var(--color-error);
    transform: scale(1.25);
    box-shadow: 0 0 20px var(--color-error-border);
    animation: trash-pulse 0.8s infinite alternate ease-in-out;
}

@keyframes trash-pulse {
    from { transform: scale(1.15); box-shadow: 0 0 10px var(--color-error-bg); }
    to { transform: scale(1.3); box-shadow: 0 0 25px var(--color-error-border); }
}

/* Telefon: rækken af handlinger er bredere end skærmen, og centreret ville
   den blive skåret af i BEGGE sider. Her står kun ikonerne (teksten er der
   stadig for skærmlæsere og som tip), og `safe center` lægger rækken fra
   venstre, hvis den alligevel ikke kan være der. Ingen overflow-rulning: den
   ville klippe Del- og Gem-menuerne væk. */
@media (max-width: 700px) {
    .floating-action-bar {
        justify-content: safe center;
        padding-inline: 4px;
        gap: 0;
    }
    .bar-sep { display: none; }
    .action-pill-group { gap: 0; }
    .action-pill,
    .trash-zone-floating {
        min-inline-size: 34px;
        inline-size: auto;
        padding-inline: 8px;
        justify-content: center;
        flex-shrink: 0;
    }
    /* Ikonknapperne beholder deres 36 px, men får samme luft */
    .action-pill.icon-only { padding-inline: 8px; }
    .action-pill > span {
        position: absolute;
        inline-size: 1px;
        block-size: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
    }
}

/* Overgang */
.float-up-enter-active, .float-up-leave-active {
    transition: all 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}
.float-up-enter-from, .float-up-leave-to {
    opacity: 0;
}

/* ── Arket: gitteret med gruppekortene ──────────────────────────────────────
   Kortenes eget udseende står i GroupCard.vue. Antallet af kolonner måles i
   GroupsTab (--group-cols, reglen i gridColumns.js), så siden bliver kort,
   og sidste række så vidt muligt ikke står med én gruppe alene. Ingen
   kolonne bliver bredere end 640 px: to grupper på en stor skærm skal ikke
   være to enorme søjler.
   Foroven: luft mellem bjælkens streg og gruppernes overskrifter (og den blå
   streg, et kort får under et træk). Forneden: plads til bundlinjen. */
.group-grid {
    display: grid;
    grid-template-columns: repeat(var(--group-cols, 4), minmax(0, 640px));
    justify-content: start;
    column-gap: 36px;
    row-gap: 28px;
    padding-block: 12px 100px;
}
/* Uden grupper er der én kolonne (pickColumns i gridColumns.js), og den er højst
   640 px. Så stod "Ingen grupper endnu" i venstre side af en bred skærm.
   Den tomme tilstand får hele bredden og står midt på siden. */
.group-grid.is-empty {
    grid-template-columns: minmax(0, 1fr);
}

/* ── Tom tilstand i Grupper ─────────────────────────────────────────────────
   Før der er grupper: tekst direkte på arket, ikke en stiplet grå kasse.
   Som Historiks tomme tilstand (HistoryTab.vue). Den globale .empty-state
   (assets/style.css) giver stadig margen og tekstens bredde. */
.empty-state {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding-block: 96px;
    padding-inline: 20px;
    background: transparent;
    border: 0;
    border-radius: 0;
    color: var(--ink-3);
    text-align: center;
}
.empty-state > svg {
    color: var(--ink-4);
    /* `!important` fordi ikonets opacity står i et style-attribut i markup'en */
    opacity: 1 !important;
    stroke-width: 1.5;
    margin-block-end: 10px;
}
.empty-state strong { color: var(--ink); font-size: 15px; font-weight: 600; }
.empty-state span { color: var(--ink-3); font-size: 13px; line-height: 1.6; }
.empty-state span strong { font-size: inherit; color: var(--ink-2); }

/* Tom-tilstandens anden vej ud: har man grupperne fra sidste uge liggende,
   er der ikke noget at generere, men noget at hente. En tekstknap, ikke en
   knap med ramme og flade. */
.empty-restore-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-block-start: 10px;
    padding: 6px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink-2);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.empty-restore-btn:hover:not(:disabled) { background: var(--paper-3); color: var(--ink); }
.empty-restore-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
