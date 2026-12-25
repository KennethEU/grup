<script setup>
import { computed, ref, nextTick } from 'vue';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { isMemberAbsent, memberIdStr } from '../../js/modules/students.js';
import { groupDisplayName } from '../../js/modules/groups.js';
import { cellNumber } from '../../js/modules/cells.js';
import { rankingAffectsColumn } from '../../js/modules/columnOrders.js';
import { studentById, avoidConflictIds } from '../../js/modules/lookups.js';
import { saveGroupsToStorage } from '../../js/modules/storage.js';
import {
    draggingMemberId,
    pickUpMember, movePickedTo, pickedMemberId, pickedFromGroup, pickedMemberName,
    pickIsInContext, excludePicked, cancelPickUp,
} from '../../composables/useDragDrop.js';
import { useGroupTopic } from '../../composables/useGroupTopic.js';
import { useGroupDrag, resolveMemberId, isPreview } from '../../composables/useGroupDrag.js';
import { useMemberInfo } from '../../composables/useMemberInfo.js';
import { Lock, Unlock, Ghost, Trash2, UserMinus, ShieldX, CornerDownRight, X, ArrowLeftRight, Ungroup } from 'lucide-vue-next';
import { deleteGroup } from '../../js/modules/groupActions.js';
import { canDissolve, dissolveGroup } from '../../js/modules/dissolveGroup.js';

const props = defineProps({
    group: { type: Object, required: true },
    variant: { type: String, default: 'standard' }, // 'standard' eller 'matrix'
    idColumn: { type: String, required: true },
    activeRuleColumns: { type: Array, default: () => [] },
    // Kolonnerne under visningens Balancér-regler, i reglernes rækkefølge.
    balanceColumns: { type: Array, default: () => [] }
});

const isMatrix = computed(() => props.variant === 'matrix');

// Emnet i kortets hoved (useGroupTopic.js).
const {
    topicValue, topicEditing, hasClassTopics, classTopicList, topicDisplay, offListTopic, topicStyle,
    onClassTopicChange, onTopicInput, onTopicFocus, onTopicBlur
} = useGroupTopic(props, isMatrix);

// Træk og slip og byt to elever (useGroupDrag.js). info() hentes først
// under et træk, så den må gerne komme fra useMemberInfo nedenfor.
const {
    isDragOver, membersWithPreview, incomingMember,
    isSwapTarget, isSwapIncoming, isJustSwapped,
    onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop
} = useGroupDrag(props, { info: (m) => info(m) });

// Navn, fravær, oprindelse og regel-tags pr. medlem (useMemberInfo.js).
const { info, rowInfo, rowMember } = useMemberInfo(props, {
    isMatrix, membersWithPreview, incomingMember, isSwapIncoming
});

const displayName = computed(() => groupDisplayName(props.group.name));

// Gruppens snit i hver Balancér-regels kolonne: én linje under overskriften,
// der vises og skjules med Tags-knappen (`.hide-tags .group-average`). Hver
// kolonne får sit tal, med navnet foran.
//
// Kun de elever, der er her, tæller: en fraværende bliver stående på kortet,
// men arbejder ikke med i gruppen i dag, og gruppedannelsen og
// efternøler-placeringen regner også kun med dem, der er her. Et spøgelse
// (slettet elevrække) har ingen række og tæller heller ikke.
//
// cellNumber() og ikke parseFloat(): kommaet er det danske decimaltegn, og
// parseFloat("7,5") er 7. En ord-kolonne (også en rangeret "Lav/Middel/Høj")
// giver intet tal og står derfor ikke med. Et snit på 2,3 er ikke et niveau.
// Tallet skrives med komma, som resten af den danske flade.
//
// Er kolonnen rangeret, og står der tal i cellerne (fx "3", "1", "2" sat i en
// anden rækkefølge), balancerer motoren på rangen, ikke på tallet. Et snit af
// cellernes tal ville så tale om noget, motoren ikke har regnet på. Derfor
// intet snit dér. Samme prøve som motorens input.
const averages = computed(() => {
    const cols = props.balanceColumns;
    const cls = reactiveState.currentClass;
    if (!cols.length || !cls) return [];
    const byId = studentById.value;
    const out = [];
    for (const col of cols) {
        if (rankingAffectsColumn(cls.data, col, (cls.columnOrders || {})[col])) continue;
        let sum = 0, count = 0;
        for (const m of props.group.members) {
            if (isMemberAbsent(m, null, byId)) continue;
            const student = byId.get(resolveMemberId(m));
            if (!student) continue;
            const val = cellNumber(student[col]);
            if (val !== null) { sum += val; count++; }
        }
        if (count > 0) {
            out.push({ col, text: (sum / count).toFixed(1).replace('.', ',') });
        }
    }
    return out;
});

const averagesText = computed(() =>
    averages.value.map(a => `${a.col} ${a.text}`).join(' · '));


function toggleLock() {
    props.group.locked = !props.group.locked;
    saveGroupsToStorage();
}


// ─── Markering: flyt en elev uden mus ───────────────────────────────────────
// Klik/tap/Enter på en elev markerer hende. Derefter viser alle andre ulåste
// kort en "Flyt hertil"-knap. Det er den eneste vej på en tavle-pc eller iPad,
// hvor HTML5-træk-og-slip slet ikke findes, og den eneste vej fra tastaturet.

// Under en afspilning er kortet et billede af et øjeblik i kørslen. De
// knapper, der inviterer til at ændre noget ("Slet gruppe?", "Flyt hertil"),
// skal ikke stå der. Gitteret er allerede spærret (inert i
// GroupResultsPanel), men et tilbud, man ikke kan tage imod, er værre end
// intet tilbud.
const isReplaying = computed(() => {
    const r = reactiveState.replay;
    return !!r && r.view === (isMatrix.value ? 'matrix' : 'standard');
});

// Forhåndsvisningen af en tidligere kørsel (musen hen over et tal i
// kørselsmenuen) er samme situation som en afspilning: kortene viser en
// fordeling, der ikke er den gældende, og gitteret er allerede spærret
// (`inert` i GroupResultsPanel). Uden dette ville "Flyt hertil" blive stående
// (`canReceivePicked` sammenligner kun gruppenavnet), mens markeringens
// fremhævning forsvinder (`isPicked()` kræver både elev-id og gruppenavn).
//
// Markeringen ryddes ikke her. Den skal komme tilbage, når musen forlader
// menuen, for at pege på et menupunkt må ikke koste læreren sit valg. Den
// ryddes kun, når fordelingen faktisk skiftes ud (cancelPickUp() i pushRun()).
const isPreviewing = computed(() => reactiveState.previewRunIndex !== null);

// "Opløs gruppen": en lille rest, fordi nogen er væk (se canDissolve). Ikke mens
// "Flyt hertil" står på kortet: én knap ad gangen.
const offerDissolve = computed(() => !isReplaying.value && !isPreviewing.value && !canReceivePicked.value
    && canDissolve(props.group, isMatrix.value ? reactiveState.storedMatrixGroups : reactiveState.storedStandardGroups,
        isMatrix.value, studentById.value));

// ─── Afspilning: de to der lige byttede plads ───────────────────────────────
// Overgangen på medlemslisten varer 250 ms. Under en afspilning på 60 ms pr.
// bytte ville hvert bytte afbryde det forrige midt i, og listen ville flimre
// med halvt indtonede navne. Derfor følger varigheden hastigheden, dog aldrig
// længere end de 250 ms, den er tegnet til, og aldrig så kort, at bevægelsen
// forsvinder helt.
//
// En tekst, ikke et objekt: afspilningen skifter `state.replay` ud ved hvert
// billede. Et objekt herfra ville være nyt hver gang, og så tegnede alle kort
// sig om ved hvert bytte (se replayMark herunder). En tekst, der er den samme
// som sidst, får Vue til at lade kortet være.
const listDuration = computed(() => {
    const r = reactiveState.replay;
    if (!r) return null;
    return `${Math.max(40, Math.min(250, r.speed))}ms`;
});

// Uden fremhævningen er en gentegning af 30 kort bare et flimmer, hvor man
// ikke kan se, hvad der skete. Farven kommer fra hændelsens art, så det er til
// at se, når motoren gør det værre med vilje.
//
// Hvem i dette kort flyttede i det seneste billede, samlet i én tekst
// ("art:id,id"), og '' når ingen af kortets elever var med.
//
// Hvorfor en tekst: `state.replay` udskiftes ved hvert billede. Læste kortet
// den direkte for hver elev, tegnede alle kort sig om hver gang, og hver
// gentegning får Vues TransitionGroup til at lægge en kopi af en elevrække ind
// i siden og måle den. Med 300 elever (75 kort) holder det en langsom
// skolecomputer travl hele tiden. Teksten regnes stadig ud i hvert kort, men
// den er den samme som sidst for næsten alle kort, og så tegner Vue dem ikke om.
const replayMark = computed(() => {
    const r = reactiveState.replay;
    if (!r || !r.last || !isReplaying.value) return '';
    // `moved` bærer alle i billedet, ved et blok-bytte (Skal sammen) flere
    // end to. a/b er reserven for en hændelse uden listen.
    const moved = Array.isArray(r.last.moved) ? r.last.moved : [r.last.a, r.last.b];
    const here = (props.group.members || [])
        .map(m => resolveMemberId(m))
        .filter(id => moved.includes(id));
    return here.length ? `${r.last.kind}:${here.join('\u0001')}` : '';
});

// Teksten pakket ud igen. Regnes kun om, når teksten ændrer sig.
const replayMoved = computed(() => {
    const mark = replayMark.value;
    if (!mark) return { kind: null, ids: new Set() };
    const cut = mark.indexOf(':');
    return { kind: Number(mark.slice(0, cut)), ids: new Set(mark.slice(cut + 1).split('\u0001')) };
});

function isReplayMoved(member) {
    return replayMoved.value.ids.has(resolveMemberId(member));
}

// Den markerede elevs id, hvis hun er markeret på dette kort, ellers null.
//
// Hvorfor en computed pr. kort: isPicked() kaldes for hver elev inde i
// elevlisten. Læste den `pickedMemberId` direkte, tegnede alle kort deres
// elevliste om, hver gang en elev blev markeret eller sluppet, med samme
// TransitionGroup-måling som afspilningen (se replayMark). Med 300 elever
// koster det mærkbart på en langsom computer. Her ændrer værdien sig kun på
// kortet, hvor eleven står. De andre får null før og efter, og Vue lader
// deres lister være. "Flyt hertil" på de andre kort står uden for listen.
//
// Under en forhåndsvisning står der en anden fordeling på kortene. Et
// sammenfald dér (eleven lå tilfældigvis i en gruppe med samme navn i den
// gamle kørsel) ville fremhæve hende i et billede, hun ikke er markeret i.
const pickedHereId = computed(() => {
    if (isPreviewing.value) return null;
    if (pickedFromGroup.value?.name !== props.group.name) return null;
    return pickedMemberId.value ?? null;
});

function isPicked(member) {
    if (isPreview(member)) return false;
    const id = pickedHereId.value;
    return id !== null && id === resolveMemberId(member);
}

// Vises "Flyt hertil" på dette kort? Kun når en elev fra en anden gruppe er
// markeret, og dette kort ikke er låst.
// pickIsInContext(): markeringen skal høre til den klasse og den visning, der
// står på skærmen. Ellers dukker knappen op på matrixkortene efter et skift
// fra stamgrupperne, eller på en anden klasses kort efter et klasseskift, hvor
// både gruppenavne og elev-id'er går igen.
const canReceivePicked = computed(() =>
    !!pickedMemberId.value
    && pickIsInContext()
    && !props.group.locked
    && pickedFromGroup.value?.name !== props.group.name
);

function onMemberActivate(member, e) {
    if (isPreview(member) || props.group.locked) return;
    // Knapperne i den markerede række ligger inde i <li>, så deres klik bobler
    // herop. Uden vagten ville "Meld fraværende" først melde eleven fraværende
    // og derefter markere hende igen, og "Fortryd" ville fortryde og markere
    // i samme tryk.
    //
    // Tastaturet har sin egen vagt i skabelonen (`.self`), og den skal sidde
    // dér, ikke her. `.prevent` kalder preventDefault() før handleren, så en
    // vagt på dette sted kommer for sent: Enter på knapperne ville få sit klik
    // aflyst af rækkens egen lytter.
    if (e && e.target.closest?.('.pick-action-btn')) return;
    pickUpMember(resolveMemberId(member), props.group, info(member).name);
}

// ─── Fokus efter en handling i flyt-flowet ──────────────────────────────────
// Alle tre knapper forsvinder i samme øjeblik, de virker: rækkens to
// handlinger forlader DOM'en med markeringen, og "Flyt hertil" gør det samme
// på alle de andre kort. Står markøren på en af dem, falder den på gulvet
// (`document.activeElement` er BODY), og næste Tab begynder forfra øverst på
// siden. Det er netop den mus-frie vej, der ellers går i stykker.
//
// Markøren lægges derfor på en elevrække på dette kort, helst den elev,
// handlingen handlede om, ellers naboen på hendes plads. Er kortet tomt, tager
// låseknappen imod, så man i det mindste bliver i gruppen.
const cardRef = ref(null);

function focusAfterPickAction(memberId, fallbackIndex) {
    nextTick(() => {
        const card = cardRef.value;
        if (!card) return;
        // Kun hvis markøren faktisk faldt på gulvet. Har læreren klikket et
        // andet sted i mellemtiden, står den, hvor hun satte den.
        const active = document.activeElement;
        if (active && active !== document.body) return;
        // offsetParent: en række, der er ved at glide ud, står stadig i DOM'en
        // med `display: none` under sin leave-overgang, og .focus() på den
        // ville ikke gøre noget.
        const rows = [...card.querySelectorAll('.group-members-list > li[tabindex]')]
            .filter(li => li.offsetParent !== null);
        let row = memberId == null ? null
            : rows.find(li => li.dataset.id === String(memberId));
        if (!row && fallbackIndex >= 0 && rows.length) {
            row = rows[Math.min(fallbackIndex, rows.length - 1)];
        }
        (row || card.querySelector('.lock-btn'))?.focus();
    });
}

// "Meld fraværende" i den markerede række. Papirkurven i bundbjælken er en
// slip-zone og kun det: den kan hverken tappes på en iPad eller nås fra
// tastaturet. Vejen går gennem excludePicked().
function onExcludePickedHere() {
    // Navnet og pladsen skal læses før: excludePicked() rydder markeringen,
    // og rækken er væk bagefter. Så naboen på hendes plads er det bedste, vi
    // kan give markøren.
    const name = pickedMemberName.value;
    const pickedIndex = props.group.members.findIndex(
        m => resolveMemberId(m) === String(pickedMemberId.value));
    // Kvitteringen venter på lagerets svar (526. gennemsyn, se excludeMember).
    if (excludePicked(props.idColumn, `${name} er meldt fraværende og taget ud af gruppen.`)) {
        focusAfterPickAction(null, pickedIndex);
    }
}

function onReceivePicked() {
    const id = pickedMemberId.value;
    movePickedTo(props.group);
    focusAfterPickAction(id, -1);
}

// Fortryd: eleven bliver stående, kun knapperne forsvinder. Så hendes egen
// række er det oplagte sted at sætte markøren.
function onCancelPick() {
    const id = pickedMemberId.value;
    cancelPickUp();
    focusAfterPickAction(id, -1);
}


// Er eleven et "spøgelse" (findes ikke i den nuværende klasses data)?
function isGhost(m) {
    if (isPreview(m)) return false; // pladsholderen er aldrig et spøgelse
    if (!(typeof m === 'object' && m !== null && m.isGhost)) return false;
    // Er eleven kommet tilbage (Ctrl+Z efter Slet eller Erstat elevlisten),
    // er medlemmet ikke længere et spøgelse, selvom objektet siger det.
    return !studentById.value.has(memberIdStr(m));
}

// Markeret fraværende i elevlisten, men står stadig på kortet. Fluebenet i
// elevlisten rører nemlig ikke grupperne (kun papirkurven gør det), så uden
// den her markering udleverer læreren en gruppeliste med en elev, der ikke
// er i lokalet. Se isMemberAbsent() i students.js.
function isAbsent(m) {
    // Regnet én gang pr. gennemtegning i memberInfo. Her er det et opslag.
    return info(m).absent;
}

// Sidder eleven sammen med en, hun skulle undgå?
//
// Hintet over kortene nævner navnene, men på et hold med tyve grupper skal
// læreren selv finde dem, og hintet står øverst. Markeringen sidder dér, hvor
// hun skal handle.
//
// Sættet er bygget én gang for hele visningen (avoidConflictIds i lookups.js),
// så det her er ét Set-opslag pr. elev.
//
// Kun dette korts elever, som én tekst ('' når ingen af dem er i et brud).
// `avoidConflictIds` regnes om ved hver flytning og hvert "Meld fraværende",
// så snart klassen har en undgåelse, og giver så nye Set'er. Læste hvert kort
// sættet direkte for hver elev, tegnede alle kort deres elevliste om ved hver
// flytning. Teksten her er den samme som før på de kort, flytningen ikke
// rører, og så lader Vue deres liste være. Samme mønster som
// `justSwappedHere` (useGroupDrag.js) og `pickedHereId` ovenfor.
const avoidHere = computed(() => {
    const ids = avoidConflictIds.value[isMatrix.value ? 'matrix' : 'standard'];
    if (!ids.size) return '';
    const here = [];
    for (const m of membersWithPreview.value) {
        if (isPreview(m)) continue;
        const id = resolveMemberId(m);
        if (ids.has(id)) here.push(id);
    }
    return here.join('\u0001');
});

function isAvoidConflict(m) {
    if (isPreview(m)) return false;
    const here = avoidHere.value;
    return here !== '' && here.split('\u0001').includes(resolveMemberId(m));
}

/**
 * Teksten på musen over en elev. Samlet i én funktion frem for en
 * ternær-trappe i skabelonen: der er fire tilstande, og undgåelsen skal
 * kunne stå sammen med de øvrige (en fraværende elev kan også være i et brud).
 */
function memberTitle(m) {
    if (isGhost(m)) return 'Eleven er ikke længere i klassen';
    const parts = [];
    if (isAvoidConflict(m)) {
        parts.push('Undgåelse brudt: eleven sidder sammen med en, der skulle undgås. '
            + 'Flyt den ene. En ny gruppedannelse retter det ikke, hvis gruppen er låst.');
    }
    if (isPicked(m)) {
        // Eleven er allerede markeret, og det står først: det er den tilstand,
        // hun er i lige nu. Et klik mere fortryder markeringen, så "Klik for
        // at flytte eleven" ville sige det stik modsatte.
        //
        // Navnet står med, selvom det også står i rækken: tooltip.js flytter
        // enhver `title` over i `aria-label` (og overskriver et, skabelonen
        // selv har sat), så denne sætning er rækkens navn for en skærmlæser.
        // Uden navnet ville man ikke kunne høre, hvem der er markeret.
        parts.push(`${info(m).name} er markeret. Vælg "Flyt hertil" på en `
            + 'anden gruppe. Klik igen (eller tryk Esc) for at fortryde');
    } else if (isAbsent(m)) {
        // Nævn begge veje: papirkurven er en slip-zone, og på en iPad eller
        // fra tastaturet er der ikke noget at trække med. Markeringen giver
        // "Meld fraværende" i elevens egen række (se .pick-actions nedenfor).
        parts.push('Markeret fraværende i elevlisten. Træk eleven til papirkurven, '
            + 'eller klik og vælg "Meld fraværende", for at tage eleven ud af gruppen');
    } else if (!props.group.locked && parts.length === 0) {
        parts.push('Klik for at flytte eleven til en anden gruppe');
    }
    return parts.length ? parts.join(' · ') : null;
}
</script>

<template>
    <div ref="cardRef"
         class="group-card"
         :data-group-id="group.name"
         :data-locked="group.locked ? 'true' : 'false'"
         :class="{ locked: group.locked, 'drag-over': isDragOver && draggingMemberId !== null }">
        <!-- Kortets hoved -->
        <div class="group-header-row">
            <button class="lock-btn"
                    :title="group.locked ? 'Lås op' : 'Lås gruppe'"
                    :aria-label="`${group.locked ? 'Lås op' : 'Lås gruppe'}: ${displayName}`"
                    @click="toggleLock">
                <Lock v-if="group.locked" :size="14" />
                <Unlock v-else :size="14" />
            </button>
            <h4 class="group-title">{{ displayName }}</h4>
            <!-- Klassen har en emneliste: en vælger (emnet tildeles automatisk, men kan ændres) -->
            <select v-if="hasClassTopics"
                    aria-label="Emne for gruppen"
                    class="group-topic-input topic-badge-input compact-input topic-select"
                    :style="topicStyle"
                    :value="topicDisplay || ''"
                    :title="topicDisplay ? `${topicDisplay} (klik for at ændre emne)` : 'Klik for at ændre emne'"
                    @change="onClassTopicChange">
                <option value="">(Intet emne)</option>
                <!-- Et emne, der ikke er på listen, står også som valg (useGroupTopic.js) -->
                <option v-if="offListTopic" :value="offListTopic">{{ offListTopic }}</option>
                <option v-for="t in classTopicList" :key="t" :value="t">{{ t }}</option>
            </select>
            <!-- Uden emner på klassen: et frit felt pr. gruppe -->
            <!-- Et matrixkort uden emne har intet at skrive i feltet. Mens læreren
                 står i feltet, bliver det stående, også når hun har slettet
                 det gamle emne for at skrive et nyt (topicEditing). -->
            <input v-else-if="!isMatrix || topicEditing || (topicValue && topicValue !== 'MATRIX')"
                   type="text"
                   aria-label="Emne for gruppen"
                   list="topics-datalist"
                   class="group-topic-input topic-badge-input compact-input"
                   :placeholder="isMatrix ? 'MATRIX' : '+ Emne'"
                   :value="topicValue"
                   :style="topicStyle"
                   :title="isMatrix ? 'Klik for at ændre emne' : 'Skriv emne (fx Liberalisme)'"
                   @input="onTopicInput"
                   @focus="onTopicFocus"
                   @blur="onTopicBlur">
        </div>
        <p v-if="averages.length" class="group-average" :title="`Gruppens snit: ${averagesText}`">
            <span class="group-average-label">Snit</span>
            <span v-for="a in averages" :key="a.col" class="group-average-item">
                <span class="group-average-col">{{ a.col }}</span> {{ a.text }}
            </span>
        </p>
        <!-- Elevlisten -->
        <TransitionGroup
            name="list"
            tag="ul"
            class="group-members-list"
            :style="listDuration ? { '--list-dur': listDuration } : null"
            :class="{ 'drag-over': isDragOver, empty: group.members.length === 0 }"
            @dragover="onDragOver"
            @dragleave="onDragLeave"
            @drop="onDrop">
            <li v-for="member in membersWithPreview"
                :key="resolveMemberId(member)"
                :data-id="resolveMemberId(member)"
                :draggable="!group.locked && !isPreview(member)"
                :tabindex="(group.locked || isPreview(member)) ? null : 0"
                :role="isPicked(member) ? 'group' : ((group.locked || isPreview(member)) ? null : 'button')"
                :aria-pressed="(group.locked || isPreview(member) || isPicked(member)) ? null : 'false'"
                :class="{
                    ghost: isGhost(rowMember(member)),
                    absent: rowInfo(member).absent,
                    'avoid-conflict': isAvoidConflict(member) && !isSwapIncoming(member),
                    'placeholder-item': isPreview(member),
                    picked: isPicked(member),
                    'replay-moved': isReplayMoved(member),
                    'swap-target': isSwapTarget(member),
                    'swap-incoming': isSwapIncoming(member),
                    'just-swapped': isJustSwapped(member)
                }"
                :data-replay-kind="isReplayMoved(member) ? replayMoved.kind : null"
                :title="memberTitle(member)"
                @click="onMemberActivate(member, $event)"
                @keydown.enter.self.prevent="onMemberActivate(member, $event)"
                @keydown.space.self.prevent="onMemberActivate(member, $event)"
                @dragstart="!isPreview(member) && onDragStart($event, member)"
                @dragend="onDragEnd">
                <div class="member-name">
                    <ArrowLeftRight v-if="isSwapTarget(member)" :size="12" class="swap-icon" aria-hidden="true" />
                    <span class="member-name-text">{{ rowInfo(member).name }}</span>
                    <Ghost v-if="isGhost(rowMember(member))" :size="12" style="opacity: 0.6;" />
                    <UserMinus v-else-if="rowInfo(member).absent" :size="12" class="absent-icon" />
                    <!-- Undgåelsen gælder den trukne elevs plads nu, ikke den,
                         der er på vej hertil i et byt. -->
                    <ShieldX v-if="isAvoidConflict(member) && !isSwapIncoming(member)" :size="12" class="avoid-icon" />
                    <span v-for="(tag, ti) in rowInfo(member).originTags"
                          :key="'origin-' + ti"
                          class="badge-origin"
                          :style="tag.style">{{ tag.text }}</span>
                    <!-- Sidst: margin-inline-start: auto skubber den ud til
                         højre kant, og ikonerne skal blive ved navnet. -->
                    <span v-if="isSwapTarget(member)" class="swap-label">byt</span>
                </div>
                <div v-if="rowInfo(member).ruleTags.length > 0" class="student-tags">
                    <span v-for="(tag, ti) in rowInfo(member).ruleTags"
                          :key="ti"
                          class="student-tag"
                          :title="tag.title"><span class="tag-key">{{ tag.key }}</span><span class="tag-val">{{ tag.value }}</span></span>
                </div>
                <!-- Handlingerne på den markerede elev, i rækken hos hende.
                     Så står de, hvor eleven er, også når hun er scrollet langt
                     ned, og kortene skubbes ikke ned i samme øjeblik, læreren
                     klikker.

                     Rækken er `role="group"`, mens den er markeret, ikke
                     `role="button"`: en knap må ikke have knapper indeni, og
                     så ville en skærmlæser ikke kunne nå de to her. Esc og et
                     klik på selve navnet fortryder stadig. Se vagten i
                     onMemberActivate(). -->
                <div v-if="isPicked(member)" class="pick-actions">
                    <button class="pick-action-btn" @click="onExcludePickedHere">
                        <UserMinus :size="12" aria-hidden="true" />
                        Meld fraværende
                    </button>
                    <!-- Fortryd er kun et kryds. Et kort bliver aldrig smallere
                         end ~341px (gitteret er `minmax(340px, 1fr)`), og med
                         ordet "Fortryd" ville navn + knapper ved et langt navn
                         være for brede til rækken, så knapperne faldt ned på en
                         linje for sig. Krydset er desuden den tredje vej ud: Esc
                         og et klik på navnet virker stadig. Teksten står i
                         `title`/`aria-label`. -->
                    <button class="pick-action-btn pick-action-cancel"
                            title="Fortryd markeringen (Esc)"
                            @click="onCancelPick">
                        <X :size="13" aria-hidden="true" />
                    </button>
                </div>
            </li>
        </TransitionGroup>

        <!-- Flyt hertil: den mus-frie vej. Vises kun, mens en elev fra en anden
             gruppe er markeret, og kun på ulåste kort.

             Intet navn på knappen: den vises på alle de andre kort på én gang,
             og navnet i fed fem-seks gange ville råbe højere end den markerede
             elev. Navnet står i linjen over kortene, så det er sagt én gang.
             `aria-label` beholder det fulde navn: en skærmlæser hopper fra
             knap til knap uden at have læst linjen ovenover.

             Label-i-navn: navnet begynder med den synlige tekst, så
             stemmestyring kan ramme knappen med "klik Flyt hertil"
             (WCAG 2.5.3). -->
        <button
            v-if="canReceivePicked && !isReplaying && !isPreviewing"
            class="receive-picked-btn"
            :aria-label="`Flyt hertil: ${pickedMemberName} til ${displayName}`"
            @click="onReceivePicked">
            <CornerDownRight :size="13" aria-hidden="true" />
            Flyt hertil
        </button>

        <!-- Opløs gruppen: en eller to er tilbage, fordi nogen er væk. Kan
             fortrydes i beskeden (dissolveGroup.js). -->
        <button
            v-if="offerDissolve"
            class="dissolve-group-btn"
            :aria-label="`Opløs gruppen: ${displayName}`"
            title="Fordel dem, der er her, på de andre grupper. Kan fortrydes"
            @click="dissolveGroup(group.name, isMatrix)">
            <Ungroup :size="13" aria-hidden="true" />
            Opløs gruppen
        </button>

        <!-- Slet gruppe: vises kun, når gruppen er tom og ikke låst.
             Låsen gælder også sletningen: en tom, låst gruppe er en plads,
             læreren har sat af, ikke en rest, der kan ryddes væk. Se
             deleteGroup() i groupActions.js, hvor selve reglen står. -->
        <button
            v-if="group.members.length === 0 && !group.locked && !isReplaying && !isPreviewing"
            class="delete-group-btn"
            @click="deleteGroup(group.name)"
            title="Slet denne tomme gruppe">
            <Trash2 :size="12" />
            Slet gruppe?
        </button>
    </div>
</template>

<style scoped>
/* --- Kortets hoved ---
   Højde, luft, farver og skrift står i GroupsTab.vue (kortet som et ark),
   som vinder over de scoped regler. */
.group-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.group-title {
    margin: 0;
    background: none;
    border: none;
    padding: 0;
    flex: 1;
    transition: color 0.2s;
}

/* --- Det kompakte kort --- */
/* Kortet er en lodret stak: hoved, navneliste og nederst den knap, der hører
   til tilstanden ("Flyt hertil" eller "Slet gruppe?").

   Flex og ikke block: gitteret strækker alle kort i en række til samme højde.
   Med `display: block` ville knappen flyde efter navnelisten og stå i
   forskellig højde fra kort til kort. Med flex + `flex: 1` på listen bliver
   den overskydende højde listens, og knapperne flugter på tværs af rækken. */
.group-card {
    display: flex;
    flex-direction: column;
}

/* --- Elevlisten --- */
.group-members-list {
    min-block-size: 40px;
    margin: 0;
    list-style: none;
    position: relative;
    /* Æder den plads, gitteret strækker kortet med. Se .group-card ovenfor. */
    flex: 1;
    transition: background-color 0.2s, min-height 0.2s;
}

.group-members-list li {
    /* Ikke fast højde: rækken skal kunne vokse, når tags wrapper ned under
       navnet, ellers ligger navnene oven i hinanden. */
    min-block-size: 24px;
}

/* Fraværende elev, der stadig står i gruppen. Dæmpet og med streg over
   navnet, så en udprintet eller aflæst gruppeliste ikke sender læreren ud
   efter en elev, der er meldt fraværende i elevlisten. */
.group-members-list li.absent .member-name-text {
    text-decoration: line-through;
    text-decoration-thickness: 1px;
}
.group-members-list li.absent {
    opacity: 0.55;
}
.absent-icon {
    color: var(--text-subtle);
    flex-shrink: 0;
}

/* Eleven sidder sammen med en, hun skulle undgå.
   Rød tekst og et skjold-ikon: farven alene er ikke nok, når den skal
   kunne ses af en, der ikke skelner rød fra grøn (WCAG 1.4.1). */
.group-members-list li.avoid-conflict .member-name-text {
    color: var(--color-error, oklch(0.55 0.20 27));
    font-weight: 600;
}
.avoid-icon {
    color: var(--color-error, oklch(0.55 0.20 27));
    flex-shrink: 0;
}
/* Fraværende OG i et brud: dæmpningen fra .absent gør advarslen svær at se,
   så den løftes tilbage. Undgåelsen er den vigtigste af de to. */
.group-members-list li.absent.avoid-conflict {
    opacity: 0.8;
}

/* Markeret elev (klik/tap/Enter), der venter på at blive flyttet */
.group-members-list li.picked {
    background: var(--primary-light);
    border: 1px solid var(--primary);
    border-radius: 4px;
    /* Kanten er 1px, som placeholderen: uden fradraget hopper linjen 2px. */
    padding: 2px 5px;
    font-weight: 600;
}

/* Handlingerne inde i den markerede række.
   `margin-inline-start: auto` skubber dem ud til højre kant af rækken.
   <li> er allerede flex med `flex-wrap`, så de falder ned på deres egen linje
   i et smalt kort i stedet for at klemme navnet. */
.pick-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-inline-start: auto;
    flex-shrink: 0;
}

/* Navnet har normalt `flex: 1 1 55%`, så et langt navn ikke ombrydes. Men
   55% af kortet plus knapperne er bredere end rækken. Mens rækken er
   markeret, tager navnet kun sin egen bredde, og knapperne står ved siden af
   det. Ombrydningen er stadig i behold som reserve på et smalt kort. */
.group-members-list li.picked .member-name {
    flex: 0 1 auto;
}

/* Tags står altid under navnet, venstrestillet, uanset hvor meget plads der
   er. Ellers skifter de tilfældigt mellem ved siden af og nedenunder.
   (Stod til 10/12 2026 under html.grup i app.css; 320. gennemsyn.) */
.group-members-list li:not(.picked) .member-name { flex: 1 1 100%; }
.group-members-list .student-tags {
    flex: 1 1 100%;
    justify-content: flex-start;
}

/* Knapperne er 30px høje og ikke 44px som et touch-mål. Det er et bevidst
   bytte: rækken er 24px, og to 44px-knapper ville gøre den markerede elev
   dobbelt så høj som de andre og skubbe resten af gruppen ned. 30×~120px er
   stadig et stort mål for en finger, og den store, mus-frie handling
   ("Flyt hertil") holder sine 44px. */
/* Teksten er --text-main og ikke --primary. I mørkt tema giver blå tekst på
   den blå markerings-tone kun 2,45:1, under de 4,5:1, WCAG kræver for 11px.
   Accenten bliver i kanten, i ikonet og i hover-fladen. Med --text-main er
   den 14:1 i mørkt og 13:1 i lyst tema. */
.pick-action-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-block-size: 30px;
    /* 6px og ikke 9px. Gitteret er `minmax(340px, 1fr)`, så et kort bliver
       aldrig smallere end ~341px, og det rammer man på en almindelig bærbar
       (1126px bredde giver 3 spalter à 341px). Med 9px ville navn + knapper
       være for brede til rækken. De 6px holder det almindelige tilfælde på
       én linje. Ombrydningen er reserve til de rigtigt lange navne. */
    padding-inline: 6px;
    border: 1px solid var(--primary-border);
    border-radius: 6px;
    background: var(--bg-surface);
    color: var(--text-main);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.pick-action-btn:hover {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--text-on-primary);
}

/* "Fortryd" er den stille af de to: den ene tager eleven ud af gruppen, den
   anden annullerer bare. Ens knapper side om side ville være svære at
   skelne. */
.pick-action-cancel {
    border-color: transparent;
    background: transparent;
    color: var(--text-muted);
    /* Kvadratisk uden tekst, ellers bliver krydset klemt ind i 12px. */
    padding-inline: 0;
    inline-size: 28px;
    justify-content: center;
}
.pick-action-cancel:hover {
    background: var(--bg-surface-hover);
    border-color: var(--border-medium);
    color: var(--text-main);
}

/* "Flyt hertil": sidder flush i bunden af kortet som "Slet gruppe?"-knappen.
   Se .group-card ovenfor for, hvorfor kortet er flex.

   Den er dæmpet, fordi den står på alle de andre kort samtidig. Fem-seks
   fyldte blå bjælker ville råbe højere end den markerede elev. Derfor tegnes
   den som en målzone: en stiplet kant og accentfarvet tekst på kortets egen
   bund. Først når musen eller tastaturfokus er på den, fyldes den helt, så
   der er ingen tvivl om, hvor eleven lander. */
.receive-picked-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    inline-size: 100%;
    /* 44px høj som touch-mål: knappen findes netop for tavle-pc'er og
       iPads, hvor et 24px-mål ikke kan rammes. */
    min-block-size: 44px;
    padding-block: 7px;
    border: none;
    border-block-start: 1px dashed var(--primary-border);
    border-radius: 0 0 var(--radius-md) var(--radius-md);
    background: transparent;
    color: var(--primary);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
    letter-spacing: 0.02em;
}
.receive-picked-btn:hover,
.receive-picked-btn:focus-visible {
    background: var(--primary);
    border-block-start-color: var(--primary);
    color: var(--text-on-primary);
}

/* Pladsholderen, hvor eleven lander */
.placeholder-item {
    opacity: 0.5;
    background: var(--primary-bg-subtle);
    border: 1px dashed var(--primary-border);
    pointer-events: none;
}

/* Emnefeltet i kortets hoved */
/* Kant, flade og farve står i GroupsTab.vue (emnet som tekst). */
.compact-input {
    block-size: 28px;
    padding: 0 10px;
    font-size: 11px;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

/* `background`-genvejen er ikke kun farven: den fjerner også emnevælgerens
   pil (background-image), mens feltet har fokus. */
.compact-input:focus {
    background: var(--bg-input-focus);
    outline: none;
}

/* Gruppens snit pr. Balancér-kolonne: én stille linje under overskriften.
   Skjules med Tags-knappen (`.hide-tags .group-average` i style.css). Lange
   kolonnenavne må bryde linjen, og tallet står altid ved sit navn. */
.group-average {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 10px;
    row-gap: 2px;
    margin: 0;
    padding-block: 4px;
    padding-inline: 10px;
    border-block-end: 1px solid var(--border-light);
    font-size: 11px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
}

.group-average-label {
    font-weight: 600;
}

.group-average-item {
    overflow-wrap: anywhere;
    min-inline-size: 0;
}

.group-average-col {
    color: var(--text-tag);
}

/* Emnevælgeren: ligner et mærke, uden browserens egen ramme */
.topic-select {
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    font-weight: 600;
    padding-inline-end: 18px; /* plads til pilen, der er tegnet som baggrund */
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='currentColor' stroke-width='1.5' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 6px center;
    /* Mærket er højst 140px (.topic-badge-input), og emner må være 60 tegn.
       Et langt emne får "…", og hele emnet står i tippet (title ovenfor). */
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
}
.topic-select:hover {
    filter: brightness(0.95);
}

/* --- Træk-og-slip: kortet, eleven lander i, lyser op ---
   Klassen sidder på kortet og sættes kun under et elevtræk (se skabelonen).
   Ingen transform: et kort, der skalerer under musen, flytter de rækker,
   getInsertIndex() måler pladsen ud fra. Tonen og stregen foroven står i
   GroupsTab.vue (`.group-card.drag-over`). */
.group-card.drag-over {
    z-index: 10;
}

.group-members-list.drag-over li {
    pointer-events: none;
}

/* --- Byt to elever ---
   Eleven, der byttes med: blå ramme og to pile, samme blå som målkortet.
   På den trukne elevs plads: den andens navn med stiplet kant. Efter
   slippet: begge rækker grønne et øjeblik (justSwappedIds i useDragDrop.js). */
.group-members-list li.swap-target {
    outline: 2px solid var(--primary);
    outline-offset: -1px;
    border-radius: 6px;
    background: var(--primary-bg-subtle);
    color: var(--primary);
}

.swap-icon { flex-shrink: 0; }

.swap-label {
    margin-inline-start: auto;
    font-size: 11px;
    font-weight: 600;
}

.group-members-list li.swap-incoming {
    outline: 1px dashed var(--primary);
    outline-offset: -1px;
    border-radius: 6px;
    color: var(--primary);
}

.group-members-list li.just-swapped {
    outline: 2px solid var(--color-success);
    outline-offset: -1px;
    border-radius: 6px;
    background: var(--color-success-bg);
}

/* ─── Afspilning: de to der lige byttede plads ──────────────────────────── */
/* Uden fremhævningen er en gentegning af 30 kort bare et flimmer, hvor man
   ikke kan se, hvad der skete. Farven bærer forklaringen: grøn = motoren gjorde
   grupperne bedre, ravgul = den gjorde det værre med vilje for at komme ud af
   en blindgyde. */
.group-members-list li.replay-moved {
    outline: 2px solid var(--color-success);
    outline-offset: 1px;
    border-radius: 6px;
    background: var(--color-success-bg);
}

.group-members-list li.replay-moved[data-replay-kind="1"] {
    outline-color: var(--color-warning);
    background: var(--color-warning-bg);
}

/* 4 = uddelingen (KIND_DEAL i replay.js). */
.group-members-list li.replay-moved[data-replay-kind="4"] {
    outline-color: var(--text-link);
    background: var(--surface-tint);
}

/* --- Navnene glider på plads (Vues TransitionGroup) --- */
.list-move,
.list-enter-active,
.list-leave-active {
    transition: all var(--list-dur, 0.25s) cubic-bezier(0.18, 0.89, 0.32, 1.28);
}

.list-enter-from,
.list-leave-to {
    opacity: 0;
    transform: scale(0.8);
}

.list-leave-active {
    display: none;
}

/* Tom gruppe: stiplet felt at slippe på */
.group-members-list.empty {
    border: 1.5px dashed var(--border-medium);
    border-radius: 0 0 var(--radius-md) var(--radius-md);
    background: var(--bg-surface);
    min-block-size: 32px;
}

/* Slet-knappen: stille rød, nederst i et tomt kort */
.delete-group-btn,
.dissolve-group-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    inline-size: 100%;
    padding-block: 7px;
    border: none;
    border-block-start: 1px solid var(--border-subtle);
    border-radius: 0 0 var(--radius-md) var(--radius-md);
    background: none;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
    letter-spacing: 0.02em;
}
.delete-group-btn:hover {
    background: oklch(0.94 0.08 27 / 50%);
    color: oklch(0.45 0.18 27);
}
.dissolve-group-btn:hover {
    background: var(--primary-light);
    color: var(--text-main);
}

/* ── På Grupper-fanen: arket ───────────────────────────────────────────────
   Ingen kasse, en streg foroven, navnene som en liste, som et ark, man kan
   læse. Flyttet uændret hertil fra GroupsTab.vue (245. gennemsyn), hvor de
   stod under `html.grup :where(.groups-tab-content)`. De står nederst, så de
   vinder over kortets egne regler ovenfor, hvor styrken er lige. Scoped
   rammer de kun GroupCard, så forhåndsvisningen i Historik (samme
   klassenavne i PreviewSessionModal) aldrig får dem. */
.group-card {
    background: transparent;
    border: none;
    /* Ingen streg over kortene: bjælken over grupperne har allerede sin
       streg, og luften mellem kolonnerne skiller grupperne ad. Stregen er
       gennemsigtig i stedet for væk, så kortet ikke hopper 1 px, når den
       bliver blå under et træk. */
    border-block-start: 1px solid transparent;
    border-radius: 0;
    box-shadow: none;
}
.group-card:hover {
    transform: none;
    box-shadow: none;
}
/* En låst gruppe ses på den mørkere baggrund (og hængelåsen). */
.group-card.locked {
    background: var(--paper-2);
}
/* Når en elev trækkes hen over en gruppe: kun en svag tone og stregen
   foroven i accentfarven, ingen ramme rundt om. */
.group-card.drag-over {
    background: oklch(var(--primary-lch) / 5%);
    border-block-start-color: var(--primary);
    box-shadow: none;
}
.group-header-row {
    background: transparent;
    border-block-end: none;
    border-radius: 0;
    padding: 0;
    block-size: 44px;
}
/* `.group-card` foran: style.css giver en låst gruppes titel den dæmpede
   farve (`.group-card.locked h4`, 0,2,1). Under html.grup var titlen lige
   så stærk og vandt på rækkefølgen; på arket ses låsen på baggrunden og
   hængelåsen, og titlen bliver mørk. */
.group-card .group-title {
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--ink);
}
/* `.group-card` foran: Rolig-temaets regel for felter (rolig-tema.css) giver
   alle tekstfelter en streg foroven og er lige så stærk som denne. */
.group-card .group-topic-input {
    border: none;
    border-block-start: none;
    border-block-end: 1px dashed transparent;
    border-radius: 0;
    /* background-color, ikke background: genvejen nulstiller også
       background-image, og dér ligger emnevælgerens pil (.topic-select i
       GroupCard.vue). Uden pilen ligner valget almindelig tekst. */
    background-color: transparent;
    box-shadow: none;
    text-align: end;
    color: var(--ink-2);
    font-weight: 600;
}
.group-card .group-topic-input:hover,
.group-card .group-topic-input:focus {
    border-block-end-color: var(--rule-2);
    box-shadow: none;
}
/* Emnefeltet og emnevælgeren skal have en synlig markering ved tastaturfokus:
   rolig-temaet fjerner den, og hover-stregen ovenfor er kun for musen. Samme
   ring som på alle andre knapper og felter i appen. */
.group-card .group-topic-input:focus-visible,
.group-card .topic-select:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
    border-radius: 6px;
}
.group-topic-input::placeholder { color: var(--ink-4); font-weight: 500; }
.group-members-list {
    padding: 2px 0 6px;
}
.group-members-list li {
    font-size: 14.5px;
    padding: 4px 6px;
    margin-inline: -6px;
    border-radius: 6px;
}

/* ── Emnet og matrix-mærkerne ───────────────────────────────────────────────
   GroupCard farver emnet og elevernes oprindelses-mærker (matrix) med en
   flade pr. emne (getColorForString, sat som inline style). På arket er de
   tekst: emnet i ink-2 ved titlen, mærket i ink-3 efter navnet. `!important`,
   fordi farven står i style-attributten. */
.group-card .topic-select {
    background-color: transparent !important;
    color: var(--ink-2) !important;
    border: none;
    box-shadow: none;
    text-align: end;
}
.group-card .topic-select:hover,
.group-card .topic-select:focus-visible {
    background-color: var(--paper-3) !important;
    color: var(--ink) !important;
}
.group-card .badge-origin {
    background: transparent !important;
    color: var(--ink-3) !important;
    border: none;
    padding: 0;
    margin-inline-start: 6px;
    font-size: 11.5px;
    font-weight: 500;
}
</style>
