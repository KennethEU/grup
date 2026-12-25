<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { studentById, sameNameDetailById } from '../../js/modules/lookups.js';
import { UNNAMED_STUDENT } from '../../js/modules/students.js';
import { mergeTogether, deadTogetherIndexes } from '../../js/modules/together.js';
import { preferKey, avoidKey } from '../../js/modules/ruleMarks.js';
import { autoSave, saveAndConfirm, coveredSeparationIndexes } from '../../js/modules/classActions.js';
import { namesText } from '../../js/modules/recipe.js';
import { restoreRemovedAgreements, removedAgreement } from '../../js/modules/agreementRestore.js';

const props = defineProps({
    together: { type: Boolean, default: false },
    // "Gerne med én af": ids[0] er hovedpersonen, resten er makkerne.
    prefer: { type: Boolean, default: false }
});

// Listen i klassen, fanen viser: "Skal sammen", "Gerne med én af" eller "Undgå".
const listKey = computed(() => props.together ? 'togetherGroups' : props.prefer ? 'preferGroups' : 'separations');
// Skal sammen og Gerne med én af hedder "aftale"; Undgå hinanden "undgåelse".
const isAgreement = computed(() => props.together || props.prefer);

/**
 * Undgåelserne med deres tilstand: om de stadig gør noget.
 *
 * En undgåelse peger på elevernes _rowId, og id'et overlever, når eleven
 * slettes. Rækken bliver stående i listen, og den skal kunne skelnes fra en
 * elev, der er i klassen, men mangler et navn i visningskolonnen.
 *
 * Er der under to elever tilbage i lokalet, sender generation.js slet ikke
 * undgåelsen til motoren (se validIds dér). Den står altså på listen og
 * tælles i badget, men gør ingenting. Det skal siges.
 *
 * Opslaget går gennem det delte kort (ét Map-opslag), ikke gennem hele
 * elevlisten pr. elev pr. gennemtegning.
 */
const separations = computed(() => {
    const cls = reactiveState.currentClass;
    const agreements = cls?.[listKey.value];
    if (!Array.isArray(agreements)) return [];

    const byId = studentById.value;
    const sameNameDetails = sameNameDetailById.value;
    const col = reactiveState.displayColumn;
    const connected = props.together ? mergeTogether(agreements) : [];
    // En større undgåelse dækker sine delmængder. Rækken bliver stående,
    // for læreren har ikke trukket den tilbage, men den skal kunne ses som
    // det, den er: uden virkning, så længe den større regel står.
    const covered = (props.together || props.prefer) ? new Set() : coveredSeparationIndexes(agreements);
    // "Skal sammen" kan binde gennem en slettet elev. Se deadTogetherIndexes.
    const deadTogether = props.together ? deadTogetherIndexes(agreements, cls.data || []) : null;
    // Åbnet fra en advarsel ("Vis aftalen"): markér de aftaler, der rører
    // advarslens elever. Undgå hinanden og Gerne med én af, åbnet fra "Vis den
    // brudte" i opskriften: kun netop de brudte aftaler (avoidKey og
    // preferKey). Tre venner, der ønsker hinanden, har tre aftaler med de
    // samme elever, og en elev kan stå i flere undgåelser.
    const highlight = new Set(reactiveState.agreementHighlight || []);

    return agreements.map((sep, index) => {
        const members = (Array.isArray(sep.ids) ? sep.ids : []).map(rawId => {
            // Kortet er bygget på _rowId, så identiteten er altid _rowId.
            const student = byId.get(String(rawId ?? '').trim());
            if (!student) return { name: 'Ikke længere i klassen', status: 'gone' };
            const val = col ? String(student[col] ?? '').trim() : '';
            return {
                name: val || UNNAMED_STUDENT,
                status: student._excluded ? 'absent' : 'ok',
                // Har en anden elev samme navn, står det, der skiller dem ad:
                // "Emil Hansen (Dreng, 4)". Ellers kan læreren ikke se, hvilken
                // Emil aftalen handler om.
                detail: sameNameDetails.get(String(rawId ?? '').trim()) || '',
            };
        });

        // Kun elever der faktisk er i lokalet holder undgåelsen i live.
        const presentCount = members.filter(m => m.status === 'ok').length;
        const connectedIds = connected.find(ids => ids.some(id => sep.ids.includes(id)));
        // Mærket i opskriften måler kun på de fremmødte (judgedAgreements i
        // engineInput.js), så nøglen for en aftale bygges også kun af dem.
        // Ellers blev en brudt aftale med en fraværende elev ikke markeret.
        const presentIds = [...new Set((sep.ids || []).map(id => String(id ?? '').trim()))]
            .filter(id => byId.has(id) && !byId.get(id)._excluded);
        const effectiveCount = connectedIds ? connectedIds.filter(id => {
            const student = byId.get(id);
            return student && !student._excluded;
        }).length : presentCount;
        // "Væk" og "fraværende" er to forskellige ting. Er der under to af
        // aftalens elever tilbage i klassen, kommer den aldrig i brug igen.
        // Det er ikke et "lige nu", og det skal den ikke sige.
        //
        // For "Skal sammen" er det ikke nok at tælle aftalens egne elever:
        // Anna+Bo og Bo+Sara holder Anna og Sara sammen, også når Bo er
        // slettet. Så rækken må ikke kaldes død, og oprydningen må ikke
        // fjerne en binding, motoren bruger.
        const stillHere = members.filter(m => m.status !== 'gone').length;
        // Krydsets navn for skærmlæseren: "Fjern aftale: Anna, Bo og Carl".
        // Kun "Fjern aftale" på hver række siger ikke, hvilken aftale krydset
        // fjerner, når man går fra knap til knap med tastaturet.
        // En slettet elev hedder "Ikke længere i klassen" i rækken. Læst op
        // efter et "og" bliver det til "Anna og Ikke længere i klassen", så
        // krydset siger "Anna og en elev, der ikke længere er i klassen".
        const goneCount = members.filter(m => m.status === 'gone').length;
        const goneText = goneCount === 1 ? 'en elev, der ikke længere er i klassen'
            : `${goneCount} elever, der ikke længere er i klassen`;
        const labelNames = members.filter(m => m.status !== 'gone').map(m => m.name);
        if (goneCount) labelNames.push(goneText);
        const names = namesText(labelNames);
        const removeLabel = (isAgreement.value ? 'Fjern aftale: ' : 'Fjern undgåelse: ') + names;
        if (props.prefer) {
            // Hovedpersonen er den første. Aftalen virker kun, når hovedpersonen
            // og mindst én makker er til stede, og den er død, når
            // hovedpersonen eller alle makkerne er slettet.
            const [main, ...partners] = members;
            const dead = !main || main.status === 'gone' || !partners.some(m => m.status !== 'gone');
            const highlighted = main?.status === 'ok' && highlight.has(preferKey(presentIds));
            return { index, members, dead, highlighted, removeLabel, names,
                inactive: dead || main.status !== 'ok' || !partners.some(m => m.status === 'ok'),
                linked: false, covered: false };
        }
        const dead = props.together ? deadTogether.has(index) : stillHere < 2;
        const highlighted = props.together
            ? (sep.ids || []).some(id => highlight.has(String(id ?? '').trim()))
            : highlight.has(avoidKey(presentIds));
        return { index, members, dead, highlighted, removeLabel, names,
            // En død række er grå, også når dens ene elev er med i en
            // anden aftale. Det er den anden aftale, der virker.
            inactive: dead || effectiveCount < 2,
            linked: !dead && presentCount < 2 && effectiveCount >= 2,
            covered: covered.has(index) };
    });
});

/**
 * De aftaler der aldrig kan gøre noget igen: under to af eleverne står
 * stadig i klassen.
 *
 * Fraværende elever tæller med her: fraværet gælder i dag, aftalen gælder,
 * til den bliver fjernet. Kun en slettet elevrække er endelig.
 */
const deadRows = computed(() => separations.value.filter(sep => sep.dead));

/**
 * Ryd op i dem, der ikke gælder længere.
 *
 * Sker ikke af sig selv, når eleven slettes: aftalen kan være det eneste sted,
 * en beslutning om to elever står skrevet, og læreren skal kunne se den, før
 * den ryger. Derfor en knap frem for en automatisk sletning.
 *
 * Kun helt døde aftaler ryddes. Er tre elever aftalt og én slettet, virker
 * aftalen stadig mellem de to andre. Den bliver stående med det slettede
 * navn synligt, så det, læreren kan læse, er det, aftalen faktisk gør.
 */
function removeDead() {
    if (reactiveState.isGenerating) return;
    const doomed = new Set(deadRows.value.map(sep => sep.index));
    if (doomed.size === 0) return;
    const list = reactiveState.currentClass[listKey.value];
    const removed = [];
    // Bagfra, så de resterende indeks ikke flytter sig under os.
    for (let i = list.length - 1; i >= 0; i--) {
        if (!doomed.has(i)) continue;
        const [entry] = list.splice(i, 1);
        removed.push(removedAgreement(reactiveState.currentClass, listKey.value, i, entry));
    }
    autoSave();
    notifyRemoved(doomed.size === 1
        ? (isAgreement.value ? 'Aftalen er fjernet.' : 'Undgåelsen er fjernet.')
        : `${doomed.size} ${isAgreement.value ? 'aftaler' : 'undgåelser'} er fjernet.`, removed);
    keepFocus(0);
}

// Rul den første markerede aftale frem, eller den, læreren lige har lavet.
// Listen kan være lang, og en ny aftale står nederst: med 15 undgåelser åbnede
// vinduet øverst, og den nye var ikke til at se (640. gennemsyn).
const tableRef = ref(null);
onMounted(() => {
    // Kun én gang: skifter læreren fane i vinduet, starter listen øverst.
    const showNewest = reactiveState.agreementShowNewest;
    reactiveState.agreementShowNewest = false;
    nextTick(() => {
        const row = tableRef.value?.querySelector('.avoid-row--highlight')
            || (showNewest ? tableRef.value?.querySelector('.avoid-row:last-child') : null);
        row?.scrollIntoView({ block: 'nearest' });
    });
});

// Fokus efter en sletning med tastaturet. Rækkerne har nøgle efter deres plads
// i listen, så et kryds midt i listen bliver stående og hører nu til den næste
// aftale. Men fjernes den sidste række (eller den eneste), forsvinder knappen
// med fokus, og markøren falder ud af vinduet til siden bagved. Det samme gør
// oprydningsknappen, når der er ryddet op. Derfor: rækkens kryds på samme
// plads, ellers den forrige, ellers den valgte fane øverst i vinduet. Kun hvis
// fokus faktisk er faldet ud.
function keepFocus(index) {
    const dialog = tableRef.value?.closest('[role="dialog"]');
    nextTick(() => {
        const a = document.activeElement;
        if (a && a !== document.body && a.isConnected) return;
        const buttons = [...(tableRef.value?.querySelectorAll('.btn-remove:not(:disabled)') || [])];
        const target = buttons[Math.min(index, buttons.length - 1)]
            || dialog?.querySelector('[role="tab"][aria-selected="true"]');
        target?.focus();
    });
}

function removeSeparation(index) {
    if (reactiveState.isGenerating) return;
    const row = separations.value.find(sep => sep.index === index);
    const [entry] = reactiveState.currentClass[listKey.value].splice(index, 1);
    autoSave();
    // Navnene står i beskeden: læreren ser, hvad krydset tog, og to krydser
    // lige efter hinanden giver to beskeder med hver sin "Fortryd" (ens
    // tekst ville blive slået sammen til én i notificationState.js).
    if (entry) {
        const names = row?.names ? ` ${isAgreement.value ? 'med' : 'mellem'} ${row.names}` : '';
        notifyRemoved(`${isAgreement.value ? 'Aftalen' : 'Undgåelsen'}${names} er fjernet.`,
            [removedAgreement(reactiveState.currentClass, listKey.value, index, entry)]);
    }
    keepFocus(index);
}

// Ctrl+Z tager kun elevrækkerne tilbage, ikke aftalerne. Derfor har
// beskeden sin egen "Fortryd" (362. gennemsyn, som "Fjern rangering" i 360.).
// Værdierne fanges nu: fanen kan være skiftet, når der trykkes.
function notifyRemoved(msg, removed) {
    const filename = reactiveState.currentClass?.filename;
    const key = listKey.value;
    const agreement = isAgreement.value;
    if (!window.notify) { window.notifyInfo?.(msg); return; }
    window.notify(msg, 'info', Math.max(10000, msg.length * 60), {
        label: 'Fortryd',
        run: () => undoRemove(filename, key, agreement, removed),
    });
}

function undoRemove(filename, key, agreement, removed) {
    const word = agreement ? 'aftale' : 'undgåelse';
    if (reactiveState.isGenerating) {
        window.notifyInfo?.(`Grupperne bliver dannet lige nu, så ${word}n kan ikke lægges tilbage. Lav den igen bagefter.`);
        return;
    }
    const { status, count, conflicts } = restoreRemovedAgreements(reactiveState.currentClass, filename, key, removed);
    // Strider aftalen mod en aftale, der er lavet imens, bliver den væk.
    // Samme regel som når aftalen laves i elevlisten.
    const clash = conflicts === 1
        ? ` 1 ${word} blev ikke lagt tilbage, fordi den strider mod en anden aftale.`
        : ` ${conflicts} ${agreement ? 'aftaler' : 'undgåelser'} blev ikke lagt tilbage, fordi de strider mod andre aftaler.`;
    if (status === 'restored') {
        saveAndConfirm((count === 1
            ? `${agreement ? 'Aftalen' : 'Undgåelsen'} er tilbage.`
            : `${count} ${agreement ? 'aftaler' : 'undgåelser'} er tilbage.`) + (conflicts ? clash : ''));
    } else if (status === 'conflict') {
        window.notifyInfo?.(`${agreement ? 'Aftalen' : 'Undgåelsen'} kan ikke lægges tilbage, fordi den strider mod en aftale, der er lavet imens. Ret aftalerne under Elevliste → Aftaler.`);
    } else if (status === 'other-class') {
        window.notifyInfo?.(`En ${word} kan kun lægges tilbage i den klasse, den blev fjernet fra.`);
    } else {
        window.notifyInfo?.(`${agreement ? 'Aftalen' : 'Undgåelsen'} står der allerede.`);
    }
}
</script>

<template>
    <div class="avoid-inline">
        <p v-if="together" class="avoid-hint">
            Eleverne holdes samlet ved næste dannelse af stamgrupper. Resten af gruppen kan skifte.
            Aftalen bliver gemt, til du fjerner den. Fraværende elever springes over.
            Aftaler med fælles elever gælder samlet. Matrixgrupper følger deres egne regler.
        </p>
        <p v-if="together && separations.length === 0" class="avoid-hint">
            Luk vinduet, markér mindst to elever og vælg <strong>Lav aftale → Skal sammen</strong>.
        </p>
        <p v-if="prefer" class="avoid-hint">
            Den første elev kommer helst i gruppe med mindst én af de andre. Det er ikke et krav,
            og hvem af de andre det bliver, kan skifte fra gang til gang. Kun Opdel, Adskil altid,
            Skal sammen og Undgå hinanden vejer tungere. Aftalen bliver gemt, til du fjerner den. I matrixgrupper
            gælder den også, men kun når en af de andre kommer fra en anden stamgruppe, så
            blandingen holder.
        </p>
        <p v-if="prefer && separations.length === 0" class="avoid-hint">
            Luk vinduet, markér mindst to elever og vælg <strong>Lav aftale → Gerne med én af</strong>.
        </p>
        <!-- Som de to andre faner: hvad aftalen gør, også når der er nogen
             (415. gennemsyn). Undgåelser sendes også til matrixgrupper
             (engineInput.js), og en brudt undgåelse står med rødt på kortene
             (brokenSeparations i groups.js). -->
        <p v-if="!together && !prefer && separations.length > 0" class="avoid-hint">
            Eleverne kommer ikke i gruppe sammen, heller ikke i matrixgrupper. Aftalen bliver gemt,
            til du fjerner den. Fraværende elever springes over. Står de alligevel sammen, fx efter
            en flytning i hånden, står de med rødt på gruppekortene.
        </p>
        <p v-if="!together && !prefer && separations.length === 0" class="avoid-hint">
            Luk vinduet, markér mindst to elever og vælg <strong>Lav aftale → Undgå hinanden</strong>.
            Så kommer de aldrig i gruppe sammen.
        </p>

        <p v-if="deadRows.length" class="avoid-cleanup">
            <button type="button" class="avoid-cleanup-btn" :disabled="reactiveState.isGenerating" @click="removeDead">
                Fjern {{ deadRows.length === 1
                    ? (isAgreement ? 'aftalen' : 'undgåelsen')
                    : deadRows.length + (isAgreement ? ' aftaler' : ' undgåelser') }}, der ikke gælder længere
            </button>
        </p>

        <div v-if="separations.length" ref="tableRef" class="avoid-table-container">
            <div v-for="sep in separations" :key="sep.index" class="avoid-row"
                 :class="{ 'avoid-row--inactive': sep.inactive, 'avoid-row--highlight': sep.highlighted }">
                <div class="col-students">
                    <div v-if="prefer" class="student-names">
                        <template v-for="(m, ni) in sep.members" :key="ni">
                            <span v-if="ni === 1" class="separator"> gerne med én af </span><span v-else-if="ni === sep.members.length - 1 && ni > 1" class="separator"> eller </span><span v-else-if="ni > 1" class="separator separator--comma">, </span><span class="member-name"
                                :class="{ 'name--gone': m.status === 'gone', 'name--absent': m.status === 'absent', 'name--main': ni === 0 }"
                            >{{ m.name }}</span><span v-if="m.detail" class="name-note"> ({{ m.detail }})</span><span v-if="m.status === 'absent'" class="name-note"> (fraværende)</span>
                        </template>
                    </div>
                    <div v-else class="student-names">
                        <template v-for="(m, ni) in sep.members" :key="ni">
                            <!-- Tegnet læses op som "plus" og "gange". Skærmlæseren får "og".
                                 Mellemrummene står i tegnet: Vue fjerner et mellemrum, der står alene
                                 først eller sidst i et element. -->
                            <span v-if="ni > 0" class="separator"><span aria-hidden="true">{{ together ? ' + ' : ' × ' }}</span><span class="sr-text">og</span></span><span class="member-name"
                                :class="{ 'name--gone': m.status === 'gone', 'name--absent': m.status === 'absent' }"
                            >{{ m.name }}</span><span v-if="m.detail" class="name-note"> ({{ m.detail }})</span><span v-if="m.status === 'absent'" class="name-note"> (fraværende)</span>
                        </template>
                    </div>
                    <p v-if="sep.highlighted" class="avoid-note avoid-note--highlight">
                        Det er denne aftale, advarslen handler om.
                    </p>
                    <p v-if="sep.covered" class="avoid-note">
                        Gør ingen forskel lige nu. De samme elever indgår allerede i en større undgåelse.
                    </p>
                    <p v-if="sep.linked" class="avoid-note">
                        Gælder stadig gennem andre Skal sammen-aftaler med fælles elever.
                    </p>
                    <p v-if="sep.dead && prefer" class="avoid-note">
                        Gælder ikke længere. Den første elev eller alle de andre står ikke længere i klassen.
                    </p>
                    <p v-else-if="sep.dead" class="avoid-note">
                        Gælder ikke længere. Under to af eleverne står i klassen.
                    </p>
                    <p v-else-if="sep.inactive && prefer" class="avoid-note">
                        Gør ingenting lige nu. Den første elev eller alle de andre er fraværende.
                    </p>
                    <p v-else-if="sep.inactive" class="avoid-note">
                        Gør ingenting lige nu. Der er under to af eleverne i klassen og til stede.
                    </p>
                </div>
                <div class="col-action">
                    <button class="btn-remove" :title="isAgreement ? 'Fjern aftale' : 'Fjern undgåelse'" :aria-label="sep.removeLabel" :disabled="reactiveState.isGenerating" @click="removeSeparation(sep.index)">&times;</button>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.avoid-inline {
    max-inline-size: 900px;
}

.avoid-hint {
    color: var(--text-muted);
    font-size: var(--font-sm);
    line-height: 1.5;
    margin: 0;
    /* I flugt med vinduets hoved (AvoidModal.vue): ingen indrykning */
    padding: 8px 0;
}

.avoid-table-container {
    border-radius: var(--radius-sm);
    overflow: hidden;
}

.avoid-cleanup {
    margin: 0;
    padding-block: 0 8px;
    padding-inline: 0;
}

/* Diskret: oprydningen er et tilbud, ikke sidens ærinde. */
.avoid-cleanup-btn {
    background: none;
    border: 1px dashed var(--border-medium);
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    font-family: inherit;
    font-size: var(--font-xs);
    padding-block: 6px;
    padding-inline: 10px;
    min-block-size: 44px;
    cursor: pointer;
    text-align: start;
}

.avoid-cleanup-btn:hover:not(:disabled) {
    background: var(--bg-surface-hover);
    color: var(--text-main);
}

.avoid-cleanup-btn:disabled {
    cursor: not-allowed;
    opacity: 0.5;
}

.avoid-row {
    display: flex;
    align-items: center;
    padding: 8px 12px;
    border-block-end: 1px solid var(--border-subtle);
    transition: background 0.15s;
    border-radius: var(--radius-sm);
}

.avoid-row:hover {
    background: var(--bg-surface-hover);
}

.avoid-row:last-child {
    border-block-end: none;
}

/* Aftalen advarslen handler om. Samme gule tone som advarsler ellers har. */
.avoid-row--highlight,
.avoid-row--highlight:hover {
    background: var(--color-warning-bg);
    border-inline-start: 3px solid var(--color-warning);
}

.avoid-note.avoid-note--highlight {
    color: var(--text-main);
}

/* min-inline-size: 0, ellers kan en flex-kolonne ikke blive smallere end
   sit længste ord, og et navn uden mellemrum skubber fjern-knappen ud. */
.col-students { flex: 1; min-inline-size: 0; }
.col-action { inline-size: 44px; text-align: end; }

.student-names {
    font-weight: 500;
    font-size: var(--font-sm);
    color: var(--text-main);
}

/* Et navn brydes som én enhed: "Anna Holm + Mads Ærø" må gå over to linjer
   ved plusset, ikke mellem for- og efternavn. inline-block holder navnet
   samlet; max-inline-size lader et navn, der er længere end hele linjen,
   bryde inde i sig selv i stedet for at løbe ud over vinduet. */
.member-name {
    display: inline-block;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
}

.separator {
    color: var(--text-muted);
    margin: 0 2px;
}

/* Læses op, ses ikke (samme som .visually-hidden i App.vue, der er scoped). */
.sr-text {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
}

/* Kommaet sidder op ad navnet foran: "Anna, Bo eller Ali". */
.separator--comma {
    margin-inline-start: 0;
}

/* En undgåelse, der ikke gør noget, skal ikke se lige så levende ud som en,
   der gør. Men den skal stadig kunne læses, så den kan fjernes. */
.avoid-row--inactive .student-names {
    color: var(--text-muted);
}

.name--gone {
    text-decoration: line-through;
    color: var(--text-muted);
}

.name--absent {
    color: var(--text-muted);
}

/* Gerne med én af: hovedpersonen står først og med fed. */
.name--main {
    font-weight: 700;
}

.name-note {
    color: var(--text-muted);
    font-weight: 400;
}

.avoid-note {
    margin-block: 4px 0;
    color: var(--text-muted);
    font-size: var(--font-xs);
    line-height: 1.4;
}

.btn-remove {
    background: none;
    border: none;
    color: var(--text-muted);
    font-size: 18px;
    cursor: pointer;
    padding-block: 2px;
    padding-inline: 8px;
    min-inline-size: 44px;
    min-block-size: 44px;
    border-radius: var(--radius-sm);
    transition-property: var(--ctl-transition);
    transition-duration: 0.15s;
    line-height: 1;
}

.btn-remove:hover {
    background: var(--color-error-hover);
    color: var(--color-error);
}
</style>
