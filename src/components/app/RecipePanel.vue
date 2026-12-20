<script setup>
// OPSKRIFTEN: skærmen til at sætte gruppedannelsen op.
//
// Hele opsætningen står som korte, nummererede danske sætninger. De
// fremhævede ord kan klikkes og ændres. Linjens nummer ER prioriteten:
// kan reglerne ikke opfyldes samtidig, giver den nederste efter først.
//
// Panelet sender events til GroupsTab (generate, settingsChanged,
// rulesChanged, switchView), som gemmer og danner grupperne. Selve reglerne
// ændres på klassens egen `rules`-liste via recipe.js (kun én Opdel, øverst).
import { computed, ref, watch, onUnmounted, onBeforeUnmount, nextTick } from 'vue';
import { vNumberedLines } from '../../composables/vNumberedLines.js';
import { Users, Shuffle } from 'lucide-vue-next';
import { reactiveState as state } from '../../js/modules/reactiveState.js';
import { debounce } from '../../js/modules/utils.js';
import { lockStillHeld } from '../../js/modules/classLock.js';
import { splitByLockedGroups, poolSizesFor } from '../../js/modules/groups.js';
import { sizeSentence, recipeSummary, addRule, revealRule, recipeHintText, expectedNewGroups, clampTarget, isRecipeHint, countsAsWarning, perGroupEstimate } from '../../js/modules/recipe.js';
import { registerPendingWrite } from '../../js/modules/classActions.js';
import { modalActions } from '../../js/modules/modalState.js';
import { hintsFor, ANCHOR_TARGET, bannerHints } from '../../js/modules/hints.js';
import { useGenerateShortcut, GENERATE_SHORTCUT } from '../../composables/useGenerateShortcut.js';
import RecipeTopics from './RecipeTopics.vue';
import { topicsFollowSplit } from '../../js/modules/topics.js';
import RecipeToken from './RecipeToken.vue';
import RecipeRules from './RecipeRules.vue';
import RecipeLayout from './RecipeLayout.vue';
import HintsStack from '../HintsStack.vue';
import './recipe.css';
import RuleMark from './RuleMark.vue';
import { runStatusFor } from '../../js/modules/engineRun.js';
import { trialFor } from '../../js/modules/trialRun.js';

const props = defineProps({
    idColumn: { type: String, default: '' },
    /** Er der grupper på arket lige nu? Så klapper opskriften sammen. */
    hasGroups: { type: Boolean, default: false },
});
const emit = defineEmits(['generate', 'settingsChanged', 'rulesChanged', 'switchView', 'showClass']);

// ─── Størrelse ──────────────────────────────────────────────────────────────
// Tallet må stå tomt et øjeblik, mens læreren taster, men det, der gemmes og dannes på, er altid
// et helt tal mellem 1 og 999.
const groupMode = computed({
    get: () => state.groupMode || 'size',
    set: (v) => { state.groupMode = v; },
});
const groupTarget = ref(4);
const groupMod = ref('+');

function clampedTarget() {
    return clampTarget(groupTarget.value);
}

function loadSettings() {
    const s = state.currentClass?.settings;
    groupMode.value = s?.groupMode || 'size';
    groupTarget.value = s?.groupTarget || 4;
    groupMod.value = s?.groupMod || '+';
}
watch(() => state.currentClass, loadSettings, { immediate: true });
// En gendannet kørsel kan skrive nye indstillinger ind udefra.
watch(() => state.currentClass?.settings, (s) => {
    if (!s) return;
    const same = (a, b) => String(a ?? '') === String(b ?? '');
    if (same(s.groupMode, groupMode.value) && same(s.groupTarget, clampedTarget()) && same(s.groupMod, groupMod.value)) return;
    loadSettings();
});

const saveSettingsSoon = debounce(() => {
    emit('settingsChanged', { groupMode: groupMode.value, groupTarget: clampedTarget(), groupMod: groupMod.value });
}, 300, { gate: lockStillHeld });
const unregisterPending = registerPendingWrite(saveSettingsSoon.flush);

// Sender kun noget, når en værdi faktisk ændres. Et klik på det valgte
// eller i feltet og videre må ikke gemme klassen (to faner, se
// MatrixRecipePanel.vue og sameSettings() i GroupsTab.vue).
function setMode(mode) {
    if (mode === groupMode.value) return;
    groupMode.value = mode;
    saveSettingsSoon();
}
function stepTarget(delta) {
    const next = clampTarget(clampedTarget() + delta);
    if (next === groupTarget.value) return;
    groupTarget.value = next;
    saveSettingsSoon();
}
// Det indtastede er allerede sendt (@input). Blur retter kun et tal uden for
// grænserne, og sender kun, hvis det faktisk blev rettet.
function onTargetBlur() {
    const clamped = clampedTarget();
    if (clamped === groupTarget.value) return;
    groupTarget.value = clamped;
    saveSettingsSoon();
}
function toggleMod() { groupMod.value = groupMod.value === '-' ? '+' : '-'; saveSettingsSoon(); }

const sizeParts = computed(() => sizeSentence({ mode: groupMode.value, target: clampedTarget(), mod: groupMod.value }));
const targetHints = computed(() => hintsFor(ANCHOR_TARGET));

// ─── Eleverne ───────────────────────────────────────────────────────────────
const rows = computed(() => state.currentClass?.data || []);
const presentCount = computed(() => rows.value.filter(r => !r._excluded).length);
const absentCount = computed(() => rows.value.length - presentCount.value);

/** Ca. hvor mange grupper giver størrelsen? Kun som hjælp i menuen. */
const estimate = computed(() => {
    const n = presentCount.value;
    const t = clampedTarget();
    if (!n) return '';
    // Samme regnestykke som motoren (og emnernes afrunding). Se expectedNewGroups.
    // Låste grupper bliver stående og tæller med i totalen.
    const locked = (state.storedStandardGroups || []).filter(g => g.locked);
    // Med en "Opdel" regner motoren pr. pulje, så skønnet får puljerne med.
    const split = splitByLockedGroups(state.currentClass?.data, locked, state.idColumn);
    if (groupMode.value === 'number') {
        // Det antal, motoren faktisk danner, ikke altid det tastede: der
        // bliver aldrig flere grupper end elever, og en "Opdel" giver mindst
        // én gruppe pr. pulje. Kan motoren slet ikke kaldes (alle låst, eller
        // tallet er ikke over de låste), regnes der på det tastede. Den sag
        // har sin egen besked.
        const fresh = t > locked.length ? expectedNewGroups({
            mode: 'number', target: t, students: split.freeCount,
            poolSizes: poolSizesFor(split.free, state.currentClass?.rules),
            lockedGroups: locked.length,
        }) : 0;
        return perGroupEstimate(n, fresh > 0 ? fresh + locked.length : t);
    }
    const fresh = expectedNewGroups({
        mode: 'size', target: t, mod: groupMod.value, students: split.freeCount,
        poolSizes: poolSizesFor(split.free, state.currentClass?.rules),
        // Følger emnerne Opdel, runder motoren ikke til emnernes antal (436.).
        lockedGroups: locked.length, topicCount: topicsFollowSplit(state.currentClass) ? 0 : topicCount.value,
    });
    const groups = Math.max(1, fresh + locked.length);
    return `ca. ${groups} ${groups === 1 ? 'gruppe' : 'grupper'} af ${n} ${n === 1 ? 'elev' : 'elever'}`;
});

function goToStudents() { state.classViewTab = 'students'; }

// ─── Regler ─────────────────────────────────────────────────────────────────
const rules = computed(() => {
    const cls = state.currentClass;
    if (!cls) return [];
    if (!cls.rules) cls.rules = [];
    return cls.rules;
});
async function onAddRule() {
    const index = addRule(rules.value);
    emit('rulesChanged');
    await nextTick();
    revealRule(index);
}

// ─── Aftaler om bestemte elever ─────────────────────────────────────────────
// Kun antallet står i opskriften, for med navnene ville aftalerne fylde mere
// end selve opskriften. Navnene står i Aftaler-vinduet, som ordet åbner.
const togetherCount = computed(() => (state.currentClass?.togetherGroups || []).length);
const separationCount = computed(() => (state.currentClass?.separations || []).length);
const preferCount = computed(() => (state.currentClass?.preferGroups || []).length);
const agreementCount = computed(() => togetherCount.value + separationCount.value + preferCount.value);
function openAgreements() {
    // Opskriften lukkes først: den står i browserens øverste lag (showModal),
    // og Aftaler-vinduet er et almindeligt lag, der ellers ville åbne usynligt BAG den.
    window.dispatchEvent(new CustomEvent('recipe-dialog:request', { detail: { open: false } }));
    modalActions.openAgreements(preferCount.value ? 'prefer' : togetherCount.value ? 'together' : 'separate', [], true);
}

// Holdt aftalerne ved sidste kørsel? (null, når opskriften, klassen eller
// grupperne er ændret siden, se runStatusFor). Kun Undgå hinanden og Gerne
// med én af kan brydes i et svar med grupper. Skal sammen holder altid.
//
// Uden tal for "af hvor mange": sætningen tæller de aftaler, læreren har lavet,
// mens motoren får dem renset (fraværende ud, Skal sammen-blokke, der deler en
// elev, lagt sammen), så "3 aftaler … 2 af 2 holdt" ville modsige sig selv.
// Mærket følger samme regel som reglernes (ruleMarks.js).
const agreementStatus = computed(() => {
    // Uden et rigtigt resultat: prøvekørslen i baggrunden (trialRun.js).
    const real = runStatusFor(false)?.agreements;
    const a = real || trialFor(false)?.agreements;
    if (!a || !a.total) return null;
    const isTrial = !real;
    return {
        ...a,
        trial: isTrial,
        text: a.broken ? `${a.broken} brudt` : 'alle holdt',
    };
});
function openBrokenAgreements() {
    window.dispatchEvent(new CustomEvent('recipe-dialog:request', { detail: { open: false } }));
    const a = agreementStatus.value;
    // Er alle de brudte Gerne med én af eller alle Skal sammen, åbnes den
    // fane. Ellers Undgå hinanden. (Før åbnede en brudt Skal sammen fanen
    // Undgå hinanden, hvor den ikke står; 491. gennemsyn.)
    const tab = !a || !a.broken ? 'separate'
        : a.brokenPrefer === a.broken ? 'prefer'
        : a.brokenTogether === a.broken ? 'together'
        : 'separate';
    modalActions.openAgreements(tab, a?.brokenIds || [], true);
}

// ─── Emner ──────────────────────────────────────────────────────────────────
const topicCount = computed(() => (state.currentClass?.topics || []).length);

// ─── Opsummeringen i bjælken ─────────────────────────────────────────────────
const summary = computed(() => recipeSummary({
    mode: groupMode.value, target: clampedTarget(), rules: rules.value,
    together: togetherCount.value + preferCount.value, separations: separationCount.value, topics: topicCount.value,
}));

// ─── Dan grupper ────────────────────────────────────────────────────────────
function generate() {
    if (state.isGenerating) return;
    saveSettingsSoon.flush();
    emit('generate', { mode: groupMode.value, target: clampedTarget(), mod: groupMod.value });
}
// ⌘/Ctrl + Enter danner grupper. Se useGenerateShortcut.js.
useGenerateShortcut(generate);
const shortcut = GENERATE_SHORTCUT;
// Forlader læreren Grupper-fanen (Elevliste, Historik, Import) inden for
// 0,3 sek., skal ændringen med. I onBeforeUnmount, ikke onUnmounted: Vue
// sender ikke et emit fra en komponent, der allerede er væk.
onBeforeUnmount(() => { saveSettingsSoon.flush(); });
onUnmounted(unregisterPending);

// Advarsler om opsætningen (regler, aftaler, hvad der kan gå op) står her i
// opskriften, før man danner grupper, og tælles i bjælken.
// Noterne fra sidste dannelse er med i stakken (lastRunHints i hints.js).
const recipeWarnings = computed(() => bannerHints.value.filter(countsAsWarning).length);
</script>

<template>
    <RecipeLayout :warnings="recipeWarnings" kicker="Gruppeopskrift" :summary="summary" :auto-open="!hasGroups">
        <template #actions>
            <span class="recipe__count">
                {{ presentCount }} {{ presentCount === 1 ? 'elev' : 'elever' }}<template v-if="absentCount"> ·
                    <button type="button" class="recipe__textbtn recipe__textbtn--inline" @click="goToStudents">{{ absentCount }} er væk i dag</button>
                </template>
            </span>
            <button v-if="hasGroups" type="button" class="recipe__soft" @click="emit('switchView', 'matrix')" title="Bland grupperne til en matrix-runde">
                <Shuffle :size="14" aria-hidden="true" /> Matrix-runde
            </button>
            <button v-if="hasGroups" type="button" class="recipe__soft" @click="emit('showClass')">
                <Users :size="14" aria-hidden="true" /> Vis for klassen
            </button>
            <button type="button" class="recipe__go" :disabled="state.isGenerating" @click="generate">
                {{ hasGroups ? 'Dan grupper igen' : 'Dan grupper' }}
                <span class="recipe__kbd">{{ shortcut }}</span>
            </button>
        </template>

        <template #side>
            <ol class="recipe__lines" v-numbered-lines>
                <!-- 1. Størrelse -->
                <li class="recipe__line">
                    <span class="recipe__no"></span>
                    <span class="recipe__text">
                        <template v-for="(p, i) in sizeParts" :key="'s' + i">
                            <RecipeToken v-if="p.token === 'size'" :text="p.text" label="Gruppernes størrelse">
                                <div class="recipe-seg" role="group" aria-label="Dan grupper efter">
                                    <button type="button" :class="{ on: groupMode === 'size' }" :aria-pressed="groupMode === 'size'" @click="setMode('size')">Elever pr. gruppe</button>
                                    <button type="button" :class="{ on: groupMode === 'number' }" :aria-pressed="groupMode === 'number'" @click="setMode('number')">Antal grupper</button>
                                </div>
                                <div class="recipe-stepper">
                                    <button type="button" aria-label="Færre" @click="stepTarget(-1)">−</button>
                                    <input type="number" min="1" max="999" v-model.number="groupTarget"
                                           :aria-label="groupMode === 'size' ? 'Elever pr. gruppe' : 'Antal grupper'"
                                           @input="saveSettingsSoon" @blur="onTargetBlur">
                                    <button type="button" aria-label="Flere" @click="stepTarget(1)">+</button>
                                </div>
                                <span v-if="estimate" class="recipe-pop-note">{{ estimate }}</span>
                            </RecipeToken>
                            <button v-else-if="p.token === 'mod'" type="button" class="recipe-flip"
                                    :title="'Skift til ' + (groupMod === '-' ? 'én elev ekstra' : 'én elev mindre')"
                                    @click="toggleMod">{{ p.text }}</button>
                            <span v-else-if="p.punct" class="recipe__punct">{{ p.text }}</span>
                            <template v-else>{{ p.text }}</template>
                        </template>
                    </span>
                    <span v-if="targetHints.length" class="recipe__hints">
                        <span v-for="h in targetHints" :key="h.id">{{ recipeHintText(h.text) }}
                            <span v-if="h.actions?.length" class="recipe__hintbtns">
                                <button v-for="a in h.actions" :key="a.label" type="button" class="recipe__hintbtn" @click="a.run">{{ a.label }}</button>
                            </span>
                        </span>
                    </span>
                </li>

                <!-- 2. Aftaler om bestemte elever: kun antallet (navnene i vinduet). De står
                     FØR reglerne, fordi motoren tager dem først: Skal sammen
                     brydes aldrig, og Undgå vejer lige efter Adskil altid, over Klyng og Adskil. -->
                <li v-if="agreementCount" class="recipe__line recipe__line--agreements">
                    <span class="recipe__no"><RuleMark v-if="agreementStatus" :mark="agreementStatus.mark" :trial="agreementStatus.trial" /></span>
                    <span class="recipe__text">
                        Der tages først hensyn til
                        <button type="button" class="recipe-tokenlike" @click="openAgreements">{{ agreementCount }} {{ agreementCount === 1 ? 'aftale' : 'aftaler' }} om bestemte elever</button>.
                        <!-- Hvordan det gik ved sidste kørsel -->
                        <span v-if="agreementStatus" class="recipe__agreed">{{ agreementStatus.text }}<template
                            v-if="agreementStatus.broken">.
                            <button type="button" class="recipe__hintbtn" @click="openBrokenAgreements">{{ agreementStatus.broken === 1 ? 'Vis den brudte' : `Vis de ${agreementStatus.broken} brudte` }}</button></template></span>
                    </span>
                </li>

                <!-- 3. Reglerne: én linje pr. regel, i prioriteret rækkefølge -->
                <RecipeRules :rules="rules" :id-column="idColumn" @changed="emit('rulesChanged')" />

                <!-- 4. Emner -->
                <li class="recipe__line recipe__line--section">
                    <span class="recipe__no"></span>
                    <span class="recipe__text"><RecipeTopics /></span>
                </li>
            </ol>

            <!-- Det, motoren sagde ved sidste dannelse, står også i stakken
                 (lastRunHints i hints.js). -->
            <!-- Advarslerne står under linjerne, lige over "Luk" og "Dan grupper"
                 (forslag 276). Øverst skubbede en ny advarsel alle linjer og
                 knappen ned, lige når læreren gik efter den. -->
            <HintsStack :filter="isRecipeHint" />
        </template>

        <template #footer="{ close }">
            <button type="button" class="recipe__textbtn" @click="close">Luk</button>
            <!-- I bunden, så den altid kan ses, også med mange regler -->
            <span class="recipe__add"><button type="button" class="recipe__textbtn recipe__textbtn--accent" @click="onAddRule">+ Tilføj regel</button></span>
            <span class="recipe__spacer"></span>
            <button type="button" class="recipe__go" :disabled="state.isGenerating" @click="generate">
                {{ hasGroups ? 'Dan grupper igen' : 'Dan grupper' }}
                <span class="recipe__kbd">{{ shortcut }}</span>
            </button>
        </template>

        <slot />
    </RecipeLayout>
</template>
