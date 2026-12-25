import { brokenTogether } from './together.js';
// hints.js: beregningen af de kontekstuelle beskeder, ÉT sted.
//
// Beskederne vises tre steder, og de skal komme fra den samme kilde:
//   1. et banner over grupperne: kun de RØDE (kind: 'conflict')
//   2. en markering på den knap, beskeden handler om (anchor)
//   3. en "Bemærk N"-pille i båndet: resten
//
// Så skal ingen komponent regne det samme ud igen, og to steder kan ikke
// sige næsten det samme om den samme regel.
//
// Modul-niveau, ikke en composable-funktion: der ER kun én klasse på skærmen
// ad gangen, og alle computeds læser den samme reactiveState. En funktion
// ville lave et nyt sæt pr. kaldsted, altså flere kilder igen.

import { computed, toRaw, watch } from 'vue';
import { reactiveState as state } from './reactiveState.js';
import { modalActions, reopenRecipeSoon } from './modalState.js';
import { computeTopicAdjustedTarget, suggestTopicMultiple, topicsFollowSplit } from './topics.js';
import { plannedNewGroups, poolSizesFor, poolCountsFor, poolKeyFor, splitByLockedGroups, brokenSeparations, groupDisplayName, groupCountText } from './groups.js';
import { matrixOriginDrift } from './matrix.js';
import { columnIsNumeric, columnIsPercent, cellNumber, valueKey } from './cells.js';
import { memberDisplayName, memberIdStr, ROW_ID, orderIdsByRow } from './students.js';
import { rankingAffectsColumn, rankSteps } from './columnOrders.js';
import { MATRIX_EXCLUDED_RULES } from './ruleTypes.js';
import { isStepScale } from '../../../motor/engine/values.js';
import { ruleTypeLabel, namesText } from './recipe.js';
import { joinNames } from './nameList.js';
import { setupNotices } from './setupNotices.js';
import { trialNotes } from './trialRun.js';
import { studentById, messageName } from './lookups.js';
import { generateMatrixGroups, generateWithoutTogether } from './generation.js';
import { autoSave } from './classActions.js';
import { dismissedIds, dismiss, UNPLACED_HINT_PREFIX } from './dismissedHints.js';
import { engineRowSplit, ruleSources } from './engineInput.js';
import { engineTogetherStop, togetherStopApplies, provideRecipeHintIds, shownLastNotes, lastRunApplies } from './engineRun.js';
import { engineCheck, checkInput } from './engineCheck.js';
import { coveredByRecipeHint, issueKey, issueKeyParts, severityOf, fillMessageText, replacedByResult, isTogetherStop, ruleAnchorFor, ANCHOR_RULE } from './engineAnswer.js';
import { sameNamesAcrossGroups, sameNameGroupsText } from './sameNameGroups.js';
import { homeGroupOriginById } from './lookups.js';


// Hvilke beskeder læreren selv har klikket væk i denne klasse. Listen bor i
// dismissedHints.js, så et klasseskift kan rydde den (classMemory.js).

// Vis Skal sammen-advarslen igen, også hvis læreren har lukket den: når Dan
// grupper stopper på en aftale, ER advarslen forklaringen og har knapperne, så
// den må ikke være væk netop dér, hverken i opskriften (motorens check(),
// "engine:together:") eller over grupperne ("hint:engine-together:").
const TOGETHER_HINT_PREFIXES = ['engine:together:', 'hint:engine-together:'];
function reshowTogetherHint() {
    const kept = [...dismissedIds.value].filter(id => !TOGETHER_HINT_PREFIXES.some(p => id.startsWith(p)));
    if (kept.length !== dismissedIds.value.size) dismissedIds.value = new Set(kept);
}
// Motoren sagde netop, at en Skal sammen ikke kan lade sig gøre (showImpossible
// i engineRun.js sætter engineTogetherStop).
watch(engineTogetherStop, (stop) => { if (stop) reshowTogetherHint(); });

// Reglernes navne kommer fra ruleTypeLabel() i recipe.js: samme ord som
// regel-menuen, så advarslerne og opskriften siger det samme om en regel.

// Beskeder med en `anchor` hører til en bestemt knap i båndet og vises som en
// markering DÉR, ikke som et banner. Det sparer ikke bare plads: teksten
// siger "brug 6 grupper", og feltet man ville skrive 6 i, er netop det, der
// bliver markeret.
const ANCHOR_TARGET = 'target';   // måltalsfeltet (Størrelse / Antal)

// "1 gruppe" / "3 grupper". Bor i groups.js, så alle beskeder siger det samme.
const groupList = groupCountText;

const isMatrix = computed(() => state.activeView === 'matrix');

const activeRules = computed(() => {
    if (!state.currentClass) return [];
    return isMatrix.value
        ? (state.currentClass.matrixRules || [])
        : (state.currentClass.rules || []);
});

// Opdelingen "med i genereringen" / "låst fast", som alle hints regner på.
// Selve tællingen ligger i groups.js (splitByLockedGroups), så hints og
// generation.js ikke kan drive fra hinanden, og så fraværende og spøgelser
// ikke tæller som låste elever.
function _split(locked) {
    return splitByLockedGroups(
        state.currentClass && state.currentClass.data,
        locked,
        state.idColumn
    );
}

// Tomme celler i visningskolonnen. Ingen blokering: hver elev har sit eget
// _rowId, så gruppedannelsen kører uanset. Men eleven ville stå som
// "(uden navn)" på gruppekortet, og det er værd at kunne nå at rette.
// Samme _excluded-filtrering som generation.js: fraværende tæller ikke med.
const unnamedStudentHint = computed(() => {
    if (!state.currentClass || !Array.isArray(state.currentClass.data)) return null;
    const col = state.displayColumn;
    if (!col) return null;

    const missing = state.currentClass.data
        .filter(s => !s._excluded && String(s[col] ?? '').trim() === '').length;
    if (missing === 0) return null;

    return {
        id: 'hint:unnamed-students',
        kind: 'info',
        text: missing === 1
            ? `1 elev har ingen værdi i "${col}" og står som "(uden navn)" i grupperne.`
            : `${missing} elever har ingen værdi i "${col}" og står som "(uden navn)" i grupperne.`,
    };
});

// ─── Flere grupper, end der er elever til at fylde dem ─────────────────────
//
// "Antal grupper" gemmes pr. klasse. Et tal valgt til en fuld klasse står der
// stadig den dag, halvdelen er fraværende. LOFTET i generation.js skærer
// tallet ned, men det er bedre, at læreren kan nå at rette det SELV: hun kan låse en gruppe op, markere nogen til
// stede, eller vælge et andet tal. Derfor står beskeden ved måltalsfeltet,
// FØR hun trykker Generér.
//
// Samme visnings-afhængige gruppesæt som feasibilityHints: matrixvisningen
// bruger sit eget "Antal"-felt (strategien `count`), og dens låste grupper er
// nogle andre end stamvisningens.
const tooManyGroupsHint = computed(() => {
    if (!state.currentClass) return null;

    const settings = isMatrix.value
        ? (state.currentClass.matrixSettings || {})
        : (state.currentClass.settings || {});

    // Kun det felt der betyder ANTAL. I størrelses-tilstand betyder tallet
    // noget helt andet, og motoren holder selv gruppetallet nede der.
    const inCountMode = isMatrix.value
        ? settings.matrixStrategy === 'count'
        : state.groupMode === 'number';
    if (!inCountMode) return null;

    const total = parseInt(settings.groupTarget || 0);
    if (!total) return null;

    const groupsForView = isMatrix.value ? state.storedMatrixGroups : state.storedStandardGroups;
    const locked = (groupsForView || []).filter(g => g.locked);
    // De elever gruppedannelsen faktisk skal placere: hverken fraværende
    // eller låst fast i en eksisterende gruppe. Præcis samme udvalg som
    // generation.js' `generationData`, ellers advarer vi om et loft, der
    // ikke er det, motoren møder.
    const free = _split(locked).freeCount;
    if (free <= 0) return null;   // den sag ejes af generation.js' egen besked

    const wantedNew = total - locked.length;
    // `wantedNew <= 0` er en anden sag ("du har låst flere, end du beder om"),
    // og den ejer generation.js allerede med sin egen fejlbesked. To beskeder
    // om det samme tal er én for meget.
    if (wantedNew <= 0) return null;
    if (wantedNew <= free) return null;

    return {
        id: 'hint:too-many-groups',
        kind: 'info',
        anchor: ANCHOR_TARGET,
        // "de 1 gruppe" er ikke dansk. Ental og flertal skrives derfor ud,
        // frem for at lade `groupCountText()` bære hele sætningen. Den kan
        // kun bøje substantivet, ikke artiklen foran.
        text: `Du beder om ${groupList(total)}, men der er kun ${free} `
            + `${free === 1 ? 'elev' : 'elever'} til rådighed`
            + (locked.length === 1 ? ' ud over den gruppe, du har låst'
                : locked.length > 1 ? ` ud over de ${locked.length} grupper, du har låst` : '')
            + `. Der dannes højst ${groupList(free + locked.length)}. Flere ville stå tomme.`,
    };
});

const topicRoundingHint = computed(() => {
    // I antals-tilstand har læreren selv valgt et tal med vilje, og det har
    // sin egen besked (topicCountMismatchHint). Den her handler kun om den
    // afrunding, størrelses-tilstand foretager.
    if (isMatrix.value || !state.currentClass) return null;
    if (state.groupMode === 'number') return null;

    const topics = (state.currentClass.topics || []).filter(t => t && String(t).trim());
    if (topics.length === 0) return null;
    // Følger emnerne Opdel, runder motoren ikke (436., sizes.js computeLayout).
    if (topicsFollowSplit(state.currentClass)) return null;

    const settings = state.currentClass.settings || {};
    const sizeNum = parseInt(settings.groupTarget || 0);
    if (!sizeNum) return null;

    const locked = (state.storedStandardGroups || []).filter(g => g.locked);
    const split = _split(locked);
    const studentCount = split.freeCount;
    if (studentCount <= 0) return null;
    // Med en "Opdel" regner motoren pr. pulje, og beskeden skal regne på de
    // samme puljer, ellers lover den et antal, motoren ikke danner.
    const poolSizes = poolSizesFor(split.free, state.currentClass.rules);

    // Motorens eget regnestykke (plannedNewGroups i groups.js), så beskeden og
    // motoren ikke kan komme til at sige hver sit tal.
    const adj = computeTopicAdjustedTarget({
        mode: 'size',
        sizeNum,
        // SAMME reserve som buildEngineInput: alt andet end "-" er "+".
        sizeMod: settings.groupMod || '+',
        studentCount,
        poolSizes,
        lockedCount: locked.length,
        topicCount: topics.length,
    });
    if (!adj) return null;

    // "4–5": den mindste og den største af de nye grupper.
    const sizeRange = (sizes) => {
        const lo = Math.min(...sizes);
        const hi = Math.max(...sizes);
        return lo === hi ? `${lo}` : `${lo}–${hi}`;
    };
    // Hvad et fast antal nye grupper betyder for størrelsen (til knapperne,
    // der skifter til "Antal grupper"), også regnet af motorens funktion.
    const perGroup = (groups) => {
        const plan = plannedNewGroups({ mode: 'number', target: groups + locked.length, poolSizes, lockedCount: locked.length });
        return plan ? sizeRange(plan.sizes) : '';
    };
    const countButton = (total, note) => ({
        label: `Brug ${groupList(total)} (${note})`,
        run: () => useGroupCount(total),
    });

    // STØRRELSEN HOLDT, MEN TALLET GÅR IKKE OP. Så er der intet rundet, men
    // læreren skal vide, at nogle emner får flere grupper, og have multiplerne
    // ved hånden, hvis hun vil bruge Matrix med én fra hvert emne. Antallet pr.
    // emne nævnes ikke: emnerne fordeles efter elever, og med låste grupper
    // ville et præcist tal kunne være forkert.
    if (!adj.didAdjust) {
        const total = adj.adjustedTotal;
        if (total < topics.length || total % topics.length === 0) return null;
        // Følger emnerne Opdel (413.), afgør eleverne, hvor mange grupper hvert
        // emne får. "Lige mange" er så ikke et løfte, opskriften kan give.
        if (topicsFollowSplit(state.currentClass)) return null;
        const below = Math.floor(total / topics.length) * topics.length;
        const actions = [below, below + topics.length]
            .filter(n => n > locked.length && n - locked.length <= studentCount)
            .map(n => countButton(n, `${perGroup(n - locked.length)} elever`));
        return {
            id: 'hint:topic-uneven',
            kind: 'info',
            anchor: ANCHOR_TARGET,
            text: `${groupList(total)} går ikke lige op med ${topics.length} emner, så nogle emner får flere grupper end andre.`
                + (actions.length ? ' Skal hvert emne have lige mange, fx til Matrix, kan du vælge et andet antal.' : ''),
            actions,
        };
    }

    // FÆRRE GRUPPER END EMNER: her kan størrelsen og emnerne ikke begge holde.
    // Grunden er ikke et "multiplum", men at hvert emne skal have en gruppe.
    // Motoren gør det kun ved "én elev mindre". Ved "én elev ekstra" holder
    // den størrelsen og skriver selv, at et emne ingen gruppe får, så dér er
    // der ingen besked herfra.
    if (adj.naiveTotal < topics.length && adj.adjustedTotal === topics.length) {
        const lost = topics.length - adj.naiveTotal;
        return {
            id: 'hint:topic-floor',
            kind: 'info',
            anchor: ANCHOR_TARGET,
            text: `Du har ${topics.length} emner, så der skal være mindst ${topics.length} grupper. `
                + `Derfor får grupperne ${sizeRange(adj.adjustedSizes)} elever i stedet for ${sizeRange(adj.naiveSizes)}.`,
            actions: [countButton(adj.naiveTotal, `${lost} ${lost === 1 ? 'emne' : 'emner'} udgår`)],
        };
    }

    const dir = adj.direction === 'up' ? 'op' : 'ned';

    // Hvad ville det ANDET flueben give?
    //
    // Læreren skal vide, at hun selv kan vælge den anden vej. "+1" runder som
    // udgangspunkt ned og "-1" op, så det er præcis dét flueben, der afgør,
    // om 28 elever bliver til 6 grupper à 4-5 eller 9 à 3-4.
    //
    // Regnet ud frem for påstået: det andet flueben køres gennem den samme
    // hjælper, så linjen aldrig lover et tal, dannelsen ikke giver. Hjælperen
    // runder kun, når alle grupper holder lærerens størrelse, så det andet
    // flueben giver ofte slet ingen afrunding.
    //
    // Er fluebenet blankt, er begge veje mulige, så begge prøves. Linjen
    // udelades, når alternativet giver det samme tal.
    const currentMod = settings.groupMod || '+';
    const candidates = currentMod === '+' ? ['-'] : (currentMod === '-' ? ['+'] : ['+', '-']);
    let altText = '';
    for (const mod of candidates) {
        const alt = computeTopicAdjustedTarget({
            mode: 'size',
            sizeNum,
            sizeMod: mod,
            studentCount,
            poolSizes,
            lockedCount: locked.length,
            topicCount: topics.length,
        });
        if (alt && alt.adjustedTotal !== adj.adjustedTotal) {
            altText = ` Vil du hellere have ${groupList(alt.adjustedTotal)}, så tryk "${mod}1".`;
            break;
        }
    }

    // Motoren runder kun til et multiplum, der kan dannes (aldrig flere
    // grupper end elever), så totalen ER et multiplum, når vi når hertil. Er
    // der færre grupper end emner, uden at der rundes ("én elev ekstra", eller
    // færre elever end emner), er vi allerede gået ud længere oppe. Dér
    // skriver motoren selv, at et emne ingen gruppe får (more-topics-than-groups).
    if (adj.adjustedTotal % topics.length !== 0) return null;

    // Hvad afrundingen betyder for gruppernes størrelse. Uden den står der kun
    // et gruppetal, og at 7 grupper blev til 10 betyder, at gruppen på 4
    // pludselig er en gruppe på 2-3. Det skal stå, FØR hun trykker Dan grupper.
    const sizeText = (() => {
        const n = adj.adjustedNew;
        if (!n || n > studentCount) return '';
        const hi = Math.max(...adj.adjustedSizes);
        const per = sizeRange(adj.adjustedSizes);
        return ` Det giver ${n === adj.adjustedTotal ? '' : 'nye '}${groupList(n)} på ${per} ${hi === 1 ? 'elev' : 'elever'}.`;
    })();

    return {
        id: 'hint:topic-rounding',
        kind: 'info',
        // Beskeden handler om måltalsfeltet, og feltet står 40 px derovre i
        // båndet. Den vises som en markering DÉR i stedet for som et banner
        // over resultatet. Se ANCHOR_TARGET øverst.
        anchor: ANCHOR_TARGET,
        text: `${topics.length} emner: antal grupper rundes ${dir} fra ${adj.naiveTotal} til `
            + `${adj.adjustedTotal}, så hvert emne får lige mange (multiplum af ${topics.length}).`
            + sizeText
            + altText,
    };
});

// Knappen i emne-beskederne: skift til et fast antal grupper. Opskriften
// lytter på klassens settings og opdaterer selv sit felt (se RecipePanel).
function useGroupCount(total) {
    const c = state.currentClass;
    if (!c) return;
    c.settings = { ...(c.settings || {}), groupMode: 'number', groupTarget: total };
    state.groupMode = 'number';
    autoSave();
}

// I antals-tilstand: sig til, når lærerens tal ikke går op med antal emner.
// Ét emne får så færre grupper end de andre og dermed færre matrix-rækker.
// Beskeden peger på det næste tal, der går op.
//
// I antals-tilstand regner generation.js `groupTarget` som det SAMLEDE antal
// grupper (låste iberegnet) og trækker de låste fra: `neededNewGroups =
// total - locked.length`. Beskeden skal regne på samme måde, ellers står der
// forkerte tal i den.
const topicCountMismatchHint = computed(() => {
    if (isMatrix.value || !state.currentClass) return null;
    if (state.groupMode !== 'number') return null; // størrelse: se topicRoundingHint

    const topics = (state.currentClass.topics || []).filter(t => t && String(t).trim());
    if (topics.length === 0) return null;

    const settings = state.currentClass.settings || {};
    const total = parseInt(settings.groupTarget || 0); // lærerens SAMLEDE antal
    if (!total) return null;

    const t = topics.length;
    const locked = (state.storedStandardGroups || []).filter(g => g.locked);
    // Følger emnerne Opdel (413.), giver lige mange grupper ingen mening.
    if (topicsFollowSplit(state.currentClass)) return null;

    // Ti stille, når læreren selv har tilføjet eller fjernet grupper, så det
    // faktiske antal allerede går op (fx "+ Gruppe" i bundbjælken), men kun
    // mens opskriften er den, grupperne blev dannet med (lastRunApplies).
    // Ændrer læreren tallet bagefter, skal advarslen komme.
    const actualTotal = (state.storedStandardGroups || []).length;
    if (actualTotal > 0 && actualTotal % t === 0 && lastRunApplies(false)) return null;

    // Færre grupper end emner har sin egen, tydeligere besked (topicsFewHint).
    if (total < t) return null;

    const sug = suggestTopicMultiple({
        numberTarget: total,
        lockedCount: locked.length,
        topicCount: t,
    });
    if (!sug) return null; // går allerede op

    // ET RÅD MAN IKKE KAN FØLGE, ER IKKE ET RÅD.
    //
    // Forslaget er altid NÆSTE multiplum opad. Er der færre elever end det
    // tal, ville beskeden bede om noget, loftet i generation.js afviser
    // (fx 15 grupper til 8 elever). Så tier den. Det ægte problem (for mange
    // grupper til for få elever) siger `tooManyGroupsHint` ved det samme felt.
    const split = _split(locked);
    const free = split.freeCount;
    if (sug.nextNew > free) return null;

    // Giver en "Opdel" flere puljer, end der er bedt om nye grupper, danner
    // motoren én gruppe pr. pulje, altså FLERE end det tastede tal, og siger
    // det selv ("… Opdel giver 4 puljer … Der dannes derfor 4 nye grupper").
    // Regnestykket her bygger på det tastede tal og ville stå ved siden af med
    // et antal grupper, der ikke bliver dannet.
    if (poolSizesFor(split.free, state.currentClass.rules).length > total - locked.length) return null;

    // Det er ikke altid ét emne, der får færre: 7 grupper og 3 emner giver
    // to emner med 2, og 5 grupper og 4 emner giver tre emner med 1
    // (fewTopics i suggestTopicMultiple). Sætningen bøjes efter det.
    const groupsWord = sug.minPerTopic === 1 ? 'gruppe' : 'grupper';
    const few = sug.fewTopics === 1
        ? `ét emne tildeles kun ${sug.minPerTopic} ${groupsWord}`
        : `${sug.fewTopics} emner tildeles kun ${sug.minPerTopic} ${groupsWord} hver`;
    return {
        id: 'hint:topic-count-mismatch',
        kind: 'info',
        anchor: ANCHOR_TARGET,
        text: locked.length > 0
            ? `${total} grupper med ${t} emner: ${few} og begrænser matrix. Brug ${sug.nextNew} nye grupper (${sug.nextMultiple} i alt) for ligelig fordeling.`
            : `${total} grupper med ${t} emner: ${few} og begrænser matrix. Brug ${sug.nextMultiple} grupper for ligelig fordeling.`,
    };
});

// ─── Matrixen er dannet på et andet billede, end det der står nu ────────────
// Matrixgrupper dannes PÅ TVÆRS af stamgrupperne. Flytter læreren bagefter en
// elev i hånden, rører det kun stamgrupperne: matrixen bliver stående og er nu
// skæv: to elever fra samme stamgruppe i én matrixgruppe, og en anden
// stamgruppe uden repræsentant.
//
// Vi danner IKKE om af os selv. Læreren kan have rettet i matrixen i hånden
// bagefter, og ét flyttet navn i stamgrupperne må ikke rive det arbejde ned
// uden varsel. Derfor et hint med en knap: hun bestemmer.
//
// Er aftrykket `null`, ved vi ikke hvor matrixen kom fra (typisk efter en
// genindlæsning, for aftrykket lever kun i hukommelsen). Så tier vi: en advarsel
// vi ikke kan stå inde for, er værre end ingen.
const matrixDriftHint = computed(() => {
    if (!isMatrix.value) return null;
    if (!state.storedMatrixGroups || state.storedMatrixGroups.length === 0) return null;
    // matrixGroupsStale ejer allerede sagen "matrixen SKAL dannes forfra" og
    // har sin egen besked (matrixStaleHint nedenfor). To advarsler om samme
    // sag er én for meget.
    if (state.matrixGroupsStale) return null;

    const fingerprint = state.matrixSourceFingerprint;
    if (!fingerprint) return null;

    // Kun elever i matrixen, der har skiftet stamgruppe, tæller. Se
    // matrixOriginDrift i matrix.js.
    const drift = matrixOriginDrift(fingerprint, state.storedStandardGroups, state.storedMatrixGroups);
    if (!drift) return null;

    return {
        // Skævheden ligger i id'et, så en NY drift giver et nyt hint. Uden det
        // ville ét klik på krydset lukke advarslen for resten af timen, også
        // for de flytninger, der kommer bagefter.
        id: `hint:matrix-drift:${drift}`,
        kind: 'conflict',
        text: 'Stamgrupperne er ændret, siden matrixen blev dannet. Matrixen her '
            + 'passer derfor ikke længere til dem: nogle matrixgrupper kan have to '
            + 'elever fra samme stamgruppe og ingen fra en anden. Danner du den igen, '
            + 'kan både sammensætningen OG antallet af matrixgrupper ændre sig, '
            + 'og rettelser du har lavet i matrixen i hånden, forsvinder.'
            + lockedMatrixText(state.storedMatrixGroups),
        action: { label: 'Dan matrixen igen', run: () => generateMatrixGroups() },
    };
});

// Drift-beskeden ovenfor lover, at rettelser i hånden forsvinder, når
// matrixen dannes igen. (Den forældede matrix nedenfor dannes uden låse
// siden 7/12 2026.) Det gælder ikke en LÅST matrixgruppe: den bliver
// stående, som den er (også med elever fra de gamle stamgrupper), og er alle
// låst, danner knappen slet intet ("Alle elever er i låste grupper"). Så det
// siges med. Knappen på kortet hedder "Lås op".
export function lockedMatrixText(groups) {
    const list = Array.isArray(groups) ? groups.filter(Boolean) : [];
    const locked = list.filter(g => g.locked).length;
    if (!locked) return '';
    if (locked === list.length) {
        return ' Alle matrixgrupperne er låst, så der er intet at danne: tryk "Lås alle op" '
            + 'i bunden først.';
    }
    return locked === 1
        ? ' Den låste matrixgruppe bliver stående, som den er. Tryk "Lås op" på kortet først, '
            + 'hvis den også skal dannes igen.'
        : ` De ${locked} låste matrixgrupper bliver stående, som de er. Tryk "Lås op" på `
            + 'kortene først, hvis de også skal dannes igen.';
}

// ─── Matrixen hører til de FORRIGE stamgrupper ─────────────────────────────
// Danner læreren stamgrupperne igen (eller gendanner nogle andre), bliver den
// gamle matrix liggende, men den er dannet på tværs af grupper, der ikke
// findes mere (matrixGroupsStale). Siden 7/12 2026 dannes den forfra, så
// snart læreren går til matrix-runden (setViewMode i groupActions.js). Lykkes
// det ikke (fx kan opskriften ikke lade sig gøre med de nye stamgrupper),
// står den gamle matrix der med mærkater regnet ud fra de NYE stamgrupper,
// og det ligner en fejl i programmet. Derfor beskeden.
//
// Udskriften, Excel og Del-menuen udelader allerede en forældet matrix
// (matrixAvailability i groupExport.js), og "Vis for klassen" vises ikke for
// den (MatrixRecipePanel.vue). Her får læreren at vide hvorfor, og en knap.
const matrixStaleHint = computed(() => {
    if (!isMatrix.value || !state.currentClass) return null;
    if (!state.matrixGroupsStale) return null;
    if (!Array.isArray(state.storedMatrixGroups) || state.storedMatrixGroups.length === 0) return null;
    // Ingen stamgrupper at danne en matrix ud fra: knappen kunne intet, og
    // opskriften siger selv "Dan stamgrupperne først".
    if (!Array.isArray(state.storedStandardGroups) || state.storedStandardGroups.length === 0) return null;
    return {
        id: 'hint:matrix-stale',
        kind: 'conflict',
        text: 'Matrixgrupperne her er dannet ud fra de forrige stamgrupper og passer ikke '
            + 'til dem, der står nu. Dan matrixgrupperne igen, før du bruger dem. '
            + 'Rettelser, du har lavet i matrixen i hånden, forsvinder.',
        // Ingen lockedMatrixText her (Kenneth 7/12 2026): en forældet matrix
        // dannes igen UDEN låse (unlockMatrixGroups i executeGeneration).
        action: { label: 'Dan matrixen igen', run: () => generateMatrixGroups() },
    };
});

// ─── Mødt, men i ingen gruppe ──────────────────────────────────────────────
// Den almindelige vej tilbage for en elev, der var væk, er fluebenet i
// elevlisten. Det lader eleven stå i sin stamgruppe, men blev matrixen dannet,
// mens eleven var væk, står eleven i INGEN matrixgruppe. Det samme gælder en elev, der er sat ind i klasselisten
// efter dannelsen (i begge visninger), og en elev, der er sat tilbage med
// "Tilføj efternøler" i den anden visning.
//
// Vi placerer ikke af os selv: læreren kan have en grund til, at eleven ikke
// skal med. Derfor en besked med en knap til "Tilføj efternøler", der finder
// den bedste gruppe.
//
// Elever, der er meldt væk, tæller ikke (de skal ikke i en gruppe i dag), og
// en forældet matrix heller ikke: den skal dannes forfra (det siger
// matrixStaleHint), og så kommer alle de mødte med.
const unplacedHint = computed(() => {
    const cls = state.currentClass;
    if (!cls || !Array.isArray(cls.data)) return null;
    const groups = isMatrix.value ? state.storedMatrixGroups : state.storedStandardGroups;
    if (!Array.isArray(groups) || groups.length === 0) return null;
    if (isMatrix.value && state.matrixGroupsStale) return null;

    const seated = new Set();
    for (const g of groups) {
        for (const m of (g && g.members) || []) seated.add(memberIdStr(m));
    }
    const idCol = state.idColumn || ROW_ID;
    const missing = cls.data
        .filter(s => s && !s._excluded)
        .map(s => String(s[idCol] ?? '').trim())
        .filter(id => id && !seated.has(id));
    if (!missing.length) return null;

    // Kun de tre, der vises, får et navn: id'et bygges af id'erne, og resten
    // tælles bare. Navnene slås op i det fælles kort (studentById).
    // Ved ens navne står det, der skiller dem ad (messageName).
    const names = missing.slice(0, 3).map(messageName);
    const shown = missing.length > 3
        ? `${joinNames(names)} og ${missing.length - 3} mere`
        : namesText(names);
    const one = missing.length === 1;
    const where = isMatrix.value ? 'matrixgruppe' : 'gruppe';
    // I matrixen sætter vinduet en elev uden stamgruppe også i en stamgruppe
    // (391.). Står ingen af dem i en stamgruppe, og er der en ulåst, siger
    // beskeden det, så læreren ikke undrer sig over, at Stamgrupperne ændres.
    const homes = state.storedStandardGroups;
    const alsoHome = isMatrix.value && Array.isArray(homes) && homes.some(g => g && !g.locked)
        && missing.every(id => !homes.some(g => ((g && g.members) || []).some(m => memberIdStr(m) === id)));
    const target = alsoHome ? 'stamgruppe og matrixgruppe' : where;
    return {
        // Eleverne ligger i id'et: kommer der en ny til, er det en ny besked,
        // også hvis læreren har lukket den forrige.
        id: `${UNPLACED_HINT_PREFIX}${isMatrix.value ? 'matrix' : 'stam'}:${missing.join(',')}`,
        kind: 'info',
        text: `${shown} er mødt, men står ikke i nogen ${where}`
            + (isMatrix.value ? ' (var måske væk, da matrixen blev dannet)' : '')
            + `. Tryk "Tilføj efternøler" for at finde den bedste ${target} til ${one ? 'eleven' : 'dem'}.`,
        action: { label: 'Tilføj efternøler', run: () => modalActions.openLatecomer() },
    };
});

// ─── To elever med samme navn i hver sin gruppe (forslag 442) ─────────────
// To "Emil Hansen" står ens på kortene og på "Vis for klassen", så de kan
// ikke se, hvilken gruppe der er deres. En stille note til læreren (blå, kan
// lukkes). Den står over grupperne, ikke på arket: arket er til eleverne.
// I matrix skiller stamgruppens mærkat dem ad, så dér kun, når mærkatet også
// er ens (se sameNamesAcrossGroups i sameNameGroups.js). En forældet matrix
// vises ikke for klassen og skal dannes forfra (matrixStaleHint).
// Id'et har navnene, ikke grupperne: en lukket note bliver væk efter en ny
// dannelse, men et nyt navn giver en ny note.
const sameNameGroupsHint = computed(() => {
    const cls = state.currentClass;
    if (!cls || !Array.isArray(cls.data) || !state.displayColumn) return null;
    const matrix = isMatrix.value;
    if (matrix && state.matrixGroupsStale) return null;
    const groups = matrix ? state.storedMatrixGroups : state.storedStandardGroups;
    if (!Array.isArray(groups) || groups.length < 2) return null;
    const same = sameNamesAcrossGroups(groups, cls.data, state.displayColumn, {
        byId: studentById.value,
        origins: matrix ? homeGroupOriginById.value : null,
    });
    if (!same.length) return null;
    return {
        id: `hint:same-name:${matrix ? 'matrix' : 'stam'}:${same.map(e => e.key).sort().join('|')}`,
        kind: 'info',
        text: sameNameGroupsText(same, matrix),
    };
});

// "Ensartede" og "Balancér" kan KUN arbejde med tal. De har ingen kategorisk
// udgave i motoren, så på en tekstkolonne (fx et niveau skrevet Lav/Middel/Høj)
// gør de bogstaveligt talt ingenting. Læreren skal have det at vide MENS hun
// vælger kolonnen, ikke først efter en kørsel der ser tilfældig ud.
const NUMERIC_ONLY_TYPES = ['balance', 'minimizediff'];


// En gammel "Opdel" i matrix-reglerne (fra en ældre udgave eller en
// importeret klasse). Opskriften tilbyder den ikke i matrix-runden, og
// motoren får den aldrig (buildEngineInput i engineInput.js og placement.js
// springer den over), men den står i opskriften, som om den virkede.
// Knappen fjerner den. Der gemmes intet, før læreren beder om det.
const matrixExcludedRuleHint = computed(() => {
    if (!isMatrix.value || !state.currentClass) return null;
    const rules = state.currentClass.matrixRules || [];
    const stale = rules.filter(r => MATRIX_EXCLUDED_RULES.includes(r?.type || r?.name));
    if (!stale.length) return null;
    const first = stale[0];
    const col = first.column || first.attribute || '';
    const label = ruleTypeLabel(first.type || first.name);
    return {
        id: `hint:matrix-excluded:${stale.map(r => `${r.type || r.name}:${r.column || r.attribute || ''}`).join(',')}`,
        kind: 'info',
        text: `${label}${col ? ` på "${col}"` : ''} gør ingenting i matrix-runden: matrixen spreder `
            + 'eleverne fra stamgrupperne, så reglen bliver ikke brugt. Den kommer fra en ældre udgave af grup.dk.',
        actions: [{
            label: stale.length === 1 ? 'Fjern reglen' : 'Fjern reglerne',
            run: () => {
                const cls = state.currentClass;
                if (!cls) return;
                cls.matrixRules = (cls.matrixRules || [])
                    .filter(r => !MATRIX_EXCLUDED_RULES.includes(r?.type || r?.name));
                autoSave();
            },
        }],
    };
});

// "Adskil" er den ENESTE regel med et værdifelt (RULES_WITHOUT_VALUES i
// ruleTypes.js), og feltet står tomt, indtil læreren vælger noget. Uden en værdi
// spreder reglen ingenting. Motoren advarer også, men FØRST efter kørslen.
// Her står det, mens reglen bliver skrevet.
const ruleWithoutValueHint = computed(() => {
    const out = [];
    const seen = new Set();
    for (const r of activeRules.value) {
        const type = (r.type || r.name || '').toLowerCase();
        if (type !== 'separate' && type !== 'strict_separate') continue;
        const col = r.column || r.attribute || '';
        if (!col || seen.has(col)) continue;
        const values = Array.isArray(r.values) ? r.values : (r.value ? [r.value] : []);
        if (values.some(v => String(v ?? '').trim())) continue;
        seen.add(col);
        out.push({
            id: `hint:no-value:${isMatrix.value ? 'matrix' : 'stam'}:${col}`,
            kind: 'conflict',
            text: `${ruleTypeLabel(type)} på "${col}" gør ingenting: der er ikke valgt `
                + `en værdi. Vælg den værdi, der skal spredes ud over grupperne.`,
        });
    }
    return out;
});

const numericRuleOnTextHint = computed(() => {
    if (!state.currentClass || !Array.isArray(state.currentClass.data)) return [];
    const rows = state.currentClass.data;
    if (!rows.length) return [];

    // Motoren ser kun de frie elever (engineRowSplit): hverken de fraværende
    // eller dem i en låst gruppe. Om reglen kan bruge kolonnen, afgøres
    // derfor af dem (kritisk gennemgang 2.18 og 2.19). Hele klassen bruges
    // til at vælge, hvilken slags besked det er, og til prøven på
    // rangeringen (den samme som i buildEngineInput).
    const free = engineRowSplit(rows, isMatrix.value ? state.storedMatrixGroups : state.storedStandardGroups).free;
    const orders = state.currentClass.columnOrders || {};

    const out = [];
    const seen = new Set();
    for (const r of activeRules.value) {
        const type = (r.type || r.name || '').toLowerCase();
        if (!NUMERIC_ONLY_TYPES.includes(type)) continue;
        const col = r.column || r.attribute || '';
        if (!col || seen.has(type + '|' + col)) continue;
        seen.add(type + '|' + col);
        const id = `hint:non-numeric:${isMatrix.value ? 'matrix' : 'stam'}:${type}:${col}`;
        // Helt tom kolonne er en anden sag med sin egen besked fra motoren.
        // Det samme, når kolonnen kun er tom hos de frie: motoren ser en tom
        // kolonne.
        const hasContent = rows.some(s => String(s[col] ?? '').trim() !== '');
        if (!hasContent) continue;
        const freeText = free.some(s => String(s[col] ?? '').trim() !== '');
        if (!freeText) continue;
        const freeNumber = free.some(s => cellNumber(s[col]) !== null);

        // Har læreren rangeret kolonnen, VIRKER reglen: buildEngineInput
        // sender trinene til motoren, som regner med rangen (1, 2, 3 …).
        // Bliver advarslen stående alligevel, skælder den ud over noget, hun
        // lige har ordnet, og så holder man op med at læse hints.
        //
        // Men rangeringen skal RAMME noget. Er klasselisten skiftet ud med en,
        // der bruger andre ord, står rækkefølgen der stadig uden at passe på en
        // eneste elev, og så gør reglen lige så lidt som før. Dét skal hintet
        // blive ved med at sige. buildEngineInput sender heller ikke
        // rækkefølgen i netop det tilfælde (samme prøve), så motoren regner på
        // kolonnen, som om den ikke var rangeret.
        //
        // Prøven står på hele klassen, som i buildEngineInput, ikke på de
        // frie: sendes rækkefølgen, regner motoren på rangen og ser bort fra
        // tal. Rammer
        // den kun fraværende eller låste, placeres alle frie elever frit, og
        // det siger motoren selv ("N elever har en værdi …, som ikke står i
        // rækkefølgen …, og placeres frit", unranked-values). Den note vises,
        // så her ties der, ellers stod sagen to gange.
        if (rankingAffectsColumn(rows, col, orders[col])) continue;

        // columnIsNumeric, ikke "har kolonnen overhovedet et tal?": ét enkelt
        // "3" midt i Lav/Middel/Høj må ikke slukke denne besked og knappen
        // "Ranger værdierne…", som er den eneste vej ud af problemet.
        if (columnIsNumeric(rows, col)) {
            // Kolonnen ER tal for klassen. Er alle med et tal fraværende eller
            // låst fast, har motoren kun tekst tilbage, og reglen gør
            // ingenting. Motoren siger det selv (text-only-column), men dén
            // besked viser appen aldrig (APP_OWNED_CODES), og den ville sige
            // "kolonnen har ingen tal" om en kolonne fuld af tal. Så siger
            // appen det her, med den rigtige grund. Ingen "Ranger"-knap:
            // kolonnen skal ikke rangeres, det er eleverne med tallene, der
            // mangler.
            if (freeNumber) continue;
            out.push({
                id,
                // Info, ikke rød: der er intet at rette i opskriften (det er
                // fraværet eller låsningen), og motorens egen note er info.
                kind: 'info',
                text: `${ruleTypeLabel(type)} på "${col}" gør ingenting lige nu: alle elever med et tal `
                    + `i kolonnen er fraværende eller låst fast i en gruppe, og resten har tekst. `
                    + `Reglen virker igen, når elever med et tal skal placeres.`,
            });
            continue;
        }
        // Klassen har mest tekst, men står teksten kun hos de fraværende eller
        // låste, har motoren mest tal og regner med dem. Så er der intet at
        // advare om (motorens egen note nævner de få med tekst).
        if (columnIsNumeric(free, col)) continue;
        // Procenter ("3,5%"): samme besked som i opskriftens menu (columnFitness),
        // og ingen "Ranger værdierne…": at rangere procenter er ikke vejen ud
        // (495. gennemsyn).
        if (columnIsPercent(free, col)) {
            out.push({
                id,
                kind: 'conflict',
                text: (freeNumber
                    ? `${ruleTypeLabel(type)} på "${col}" virker kun for de få elever, der har et tal uden %-tegn: `
                    : `${ruleTypeLabel(type)} på "${col}" gør ingenting: `)
                    + `reglen kan kun arbejde med tal, og cellerne står med %-tegn (fx "3,5%"). `
                    + `Skriv tallene uden %, så kan reglen regne med dem.`,
            });
            continue;
        }
        // Står der et tal i NOGLE få celler hos de frie, gør reglen ikke
        // "ingenting": motoren regner med tal, så snart én celle er et tal
        // (`hasNumbers` i motor/engine/task.js), bruger reglen på netop de
        // elever og placerer resten frit. Beskeden skal sige det, motoren gør
        // (og den afløser motorens egen note om det samme, se
        // coveredByRecipeHint). Et tal hos en fraværende eller låst tæller
        // ikke: motoren får det aldrig.
        const way = `Giv værdierne en rækkefølge, `
            + `eller brug ${ruleTypeLabel('group_sort')} eller ${ruleTypeLabel('cluster')} i stedet.`;
        out.push({
            id,
            kind: 'conflict',
            text: freeNumber
                ? `${ruleTypeLabel(type)} på "${col}" virker kun for de få elever, der har et tal `
                    + `i kolonnen: reglen kan kun arbejde med tal, og resten har tekst og placeres frit. ${way}`
                : `${ruleTypeLabel(type)} på "${col}" gør ingenting: reglen kan kun arbejde `
                    + `med tal, og der står tekst i kolonnen. ${way}`,
            // Advarslen peger på sin egen udvej, så læreren ikke selv skal
            // gætte, hvor rangeringen bor. Står den i opskriften, åbner
            // opskriften igen, når Ranger lukker (HintsStack sender fromRecipe).
            action: { label: 'Ranger værdierne…', run: (ctx) => modalActions.openColumnOrder(col, ctx?.fromRecipe ? reopenRecipeSoon : null) },
        });
    }
    return out;
});

// ─── En undgåelse er brudt i de grupper der står her nu ────────────────────
// Advarslerne ovenfor kigger på REGLERNE, før grupperne dannes. Det her kigger
// på RESULTATET, og det er en anden sag: undgåelsen er en blød regel for
// motoren, og der er mindst tre veje uden om den bagefter: læreren flytter
// selv en elev, begge elever står i en låst gruppe (så dropper generation.js
// undgåelsen tavst), eller en gemt session kommer ind fra før undgåelsen.
//
// Måles på grupperne selv, så alle tre veje er dækket af ét tjek.
const brokenAvoidHint = computed(() => {
    if (!state.currentClass) return null;
    const groups = isMatrix.value ? state.storedMatrixGroups : state.storedStandardGroups;
    if (!groups || !groups.length) return null;
    // En forældet matrix skal dannes forfra (matrixStaleHint), og så måles
    // undgåelserne på den nye. Som matrixDriftHint og unplacedHint.
    if (isMatrix.value && state.matrixGroupsStale) return null;

    const byId = studentById.value;
    const brokenList = brokenSeparations(groups, state.currentClass.separations, byId);
    if (!brokenList.length) return null;

    // Ved ens navne står det, der skiller dem ad (messageName).
    const nameOf = messageName;
    // "Anna og Bo", "Anna, Bo og Cecilie": dansk opremsning (namesText).
    // groupDisplayName, ikke b.groupName: internt hedder gruppen "Group 1",
    // og advarslen skal sige det samme som kortet ("Gruppe 1").
    const describe = (b) => `${namesText(b.ids.map(nameOf))} i ${groupDisplayName(b.groupName)}`;

    const shown = brokenList.slice(0, 3).map(describe).join('; ');
    const rest = brokenList.length > 3 ? ` (og ${brokenList.length - 3} mere)` : '';
    const anyLocked = brokenList.some(b => b.locked)
        ? ' Mindst én af grupperne er låst, og en ny gruppedannelse retter den ikke.'
        : '';

    return {
        // Aftrykket ligger i id'et: retter læreren den ene og bryder en anden,
        // er det et NYT hint. Uden det ville ét klik på krydset lukke
        // advarslen for resten af timen, også for de brud, der kommer bagefter.
        id: `hint:avoid-broken:${brokenList.map(b => b.groupName + ':' + b.ids.join(',')).join('|')}`,
        kind: 'conflict',
        text: brokenList.length === 1
            ? `Undgåelse brudt: ${shown} står sammen. De er markeret med rødt på kortet.${anyLocked} `
                + `Flyt den ene, eller fjern undgåelsen under Elevliste.`
            : `${brokenList.length} undgåelser er brudt: ${shown}${rest}. Eleverne er markeret med rødt på kortene.${anyLocked} `
                + `Flyt dem, eller fjern undgåelserne under Elevliste.`,
    };
});

// ─── En Skal sammen-aftale er brudt i de grupper der står her nu ────────────
// Modstykket til brokenAvoidHint: læreren flytter selv en elev, eller en gemt
// session kommer ind fra før aftalen fandtes. Måles på grupperne selv.
// Hører til RESULTATET (står over grupperne), ikke til opskriften: id'et starter med
// `hint:together-broken:`, som ikke er et opskrifts-præfiks.
const brokenTogetherHint = computed(() => {
    const cls = state.currentClass;
    if (!cls || isMatrix.value) return null;
    const groups = state.storedStandardGroups;
    if (!groups || !groups.length) return null;
    const broken = brokenTogether(groups, cls.togetherGroups, cls.data || []);
    if (!broken.length) return null;

    const nameOf = messageName;
    const listNames = (list) => namesText(list);
    const where = new Map();
    groups.forEach(g => (g.members || []).forEach(m => where.set(memberIdStr(m), g)));
    // Eleverne i elevlistens rækkefølge, ikke aftalernes (de samles på tværs
    // af aftalerne i togetherComponents), som motorens advarsel (422.).
    const describe = (unordered) => {
        const ids = orderIdsByRow(unordered, cls.data || []);
        const spread = [...new Set(ids.map(id => where.get(id)).filter(Boolean))];
        const places = spread.map(g => groupDisplayName(g.name));
        return `${listNames(ids.map(nameOf))} (${places.length ? 'i ' + listNames(places) : 'står ikke i nogen gruppe'})`;
    };
    const shown = broken.slice(0, 3).map(describe).join('; ');
    const rest = broken.length > 3 ? ` (og ${broken.length - 3} mere)` : '';
    // "Dan grupper igen" er kun et råd, når mindst én af aftalerne kan holdes.
    // Siger motorens tjek, at de alle er umulige (Adskil, undgåelse, lås, for
    // mange til én gruppe), stopper næste Dan grupper bare på dem igen, fx
    // lige efter "Dan grupper uden aftalen" (340. gennemsyn).
    const impossible = new Set((engineCheck.value?.messages || [])
        .filter(isTogetherStop).flatMap(m => (m.students || []).map(String)));
    const canRerun = broken.some(ids => !ids.some(id => impossible.has(id)));
    return {
        id: `hint:together-broken:${broken.map(describe).join('|')}`,
        kind: 'conflict',
        actions: [{ label: 'Vis aftalen', run: (ctx) => modalActions.openAgreements('together', broken[0], !!ctx?.fromRecipe) }],
        text: broken.length === 1
            ? `Skal sammen er brudt: ${shown} står ikke samlet. Flyt dem sammen${canRerun ? ', dan grupper igen,' : ''} eller fjern aftalen under Elevliste → Aftaler.`
            : `${broken.length} Skal sammen-aftaler er brudt: ${shown}${rest}. Flyt eleverne sammen${canRerun ? ', dan grupper igen,' : ''} eller fjern aftalerne under Elevliste → Aftaler.`,
    };
});

// Knapperne på en Skal sammen, der ikke kan lade sig gøre: de samme på
// motorens stop og på check()-advarslen.
function togetherActions(ids) {
    return [
        // Fra opskriften: opskriften åbner igen, når Aftaler lukker.
        { label: 'Vis aftalen', run: (ctx) => modalActions.openAgreements('together', ids, !!ctx?.fromRecipe) },
        { label: 'Dan grupper uden aftalen', disabled: state.isGenerating, run: () => generateWithoutTogether(ids) },
    ];
}

// Motoren sagde ved sidste kørsel, at en eller flere Skal sammen-blokke ikke
// kan lade sig gøre. Knappen fjerner ALLE de umulige blokke på én gang.
const engineTogetherHint = computed(() => {
    const stop = engineTogetherStop.value;
    if (!stop || isMatrix.value) return null;
    if (stop.filename !== (state.currentClass?.filename || null)) return null;
    // Har læreren ændret opsætningen siden stoppet, er advarslen et gammelt
    // billede, og knappen ville tilsidesætte en aftale, der måske nu kan
    // holdes. Opskriftens udgave (engineCheckHints) regnes på det, der står nu.
    if (!togetherStopApplies(stop)) return null;
    return {
        id: `hint:engine-together:${stop.ids.join(',')}`,
        kind: 'conflict',
        actions: togetherActions(stop.ids),
        text: stop.text,
    };
});

// ─── Motorens check(): advarslerne før kørslen ──────────────────────────────
//
// Opskriftens advarsler om REGLERNE og AFTALERNE kommer fra motorens check():
// de samme regelmoduler, der danner grupperne, så "før" og "efter" ikke kan
// sige hvert sit (konflikter, Klyng/Adskil/Undgå, der ikke kan gå op, Fordel,
// der ikke går lige op, Opdel-puljer, celler, der ikke er tal, Skal sammen,
// for mange emner, matrix-kilderne). Appens egne hints ovenfor er dem med en
// knap eller uden for motorens felt: unnamedStudentHint, ruleWithoutValueHint,
// matrixStaleHint, matrixDriftHint, unplacedHint, brokenAvoidHint, brokenTogetherHint, togetherRuleCostHint,
// numericRuleOnTextHint ("Ranger værdierne…"), tooManyGroupsHint,
// topicRoundingHint, topicCountMismatchHint. Motorens koder for de sidste
// fire (APP_OWNED_CODES) vises ikke.
//
// Har "Sidste dannelse" resultatet af en sag (samme issueKey, eller for en
// advarsel om en regel: et resultat på samme plads, se resultSlot i
// engineAnswer.js), står motorens varsel om den ikke også her.
// Det gælder kun, mens kørslen fik det input, der står nu.
const engineCheckHints = computed(() => {
    const chk = engineCheck.value;
    if (!chk) return null;
    const data = state.currentClass?.data || [];
    // Teksten har detaljen ved ens navne (messageName: "Emil Hansen (Dreng,
    // 4)"). Id'et bygges af navnet alene: "nr. 3 i elevlisten" skifter, når
    // læreren sorterer, og så kom en lukket advarsel ellers igen.
    const fill = { studentName: messageName, groupName: () => null, order: (ids) => orderIdsByRow(ids, data) };
    const plainFill = {
        // Det fælles opslagskort: motorens besked kan nævne hele holdet, og
        // tjekket regnes om ved hver ændring af opskriften.
        studentName: (id) => memberDisplayName(id, data, state.displayColumn, studentById.value),
        groupName: () => null,
    };
    // Kun mens sidste kørsel fik præcis det input, der står nu: et resultat
    // fra før en låsning eller en rettet celle må ikke skjule en ny advarsel
    // (shownLastNotes / lastRunApplies i engineRun.js).
    const lastKeys = new Set(shownLastNotes(isMatrix.value).flatMap(n => n.keys || []));
    const out = [];

    // Skal sammen: alle de umulige blokke i én advarsel, som appens egen,
    // og "Dan grupper uden aftalen" fjerner dem alle på én gang.
    const together = chk.messages.filter(isTogetherStop);
    if (together.length && !isMatrix.value) {
        const ids = [...new Set(together.flatMap(m => m.students || []))].sort();
        out.push({
            id: `engine:together:${ids.join(',')}`,
            kind: 'conflict',
            actions: togetherActions(ids),
            text: together.map(m => fillMessageText(m, fill)).join(' '),
        });
    }

    // Svaret ligger i en ref, så input er Vues proxy. WeakMap'en kender kun
    // det rå objekt (toRaw), ellers fandt ingen note sin linje.
    const sources = ruleSources.get(toRaw(chk.input)) || [];
    // "N elever har en værdi, der ikke er et tal" står ikke ved siden af
    // appens egen advarsel om samme regel og kolonne (den med "Ranger
    // værdierne…"), hverken her eller efter kørslen og i prøvekørslen
    // (coveredByRecipeHint). Har læreren lukket appens advarsel, vises
    // motorens.
    const ownIds = numericRuleOnTextHint.value.map(h => h.id).filter(id => !dismissedIds.value.has(id));
    for (const m of chk.messages) {
        if (isTogetherStop(m)) continue;
        if (coveredByRecipeHint(m, chk.input, ownIds)) continue;
        const key = issueKey(m);
        if (lastKeys.has(key) || replacedByResult(m, lastKeys)) continue;
        const text = fillMessageText(m, fill);
        const red = severityOf(m, chk.status) === 'error';
        out.push({
            id: `engine:${key}|${fillMessageText(m, plainFill)}`,
            kind: red ? 'conflict' : 'info',
            text,
            anchor: red ? undefined : ruleAnchorFor(m, sources),
        });
    }
    return out;
});

// Prøvekørslen i baggrunden (trialRun.js): det, en kort gruppedannelse fandt
// ud over tjekket. Står i SAMME stak og ser ud som de andre advarsler:
// advarsler skal stå ét sted, og læreren skal ikke kunne se forskel på, hvor
// de kommer fra. Derfor samme id-forstavelse ("engine:", se
// isRecipeHint i recipe.js) og samme farver som tjekkets.
const trialHints = computed(() => trialNotes(isMatrix.value).map(n => ({
    id: `engine:trial:${n.key}|${n.plain}`,
    kind: n.type === 'error' ? 'conflict' : 'info',
    text: n.text,
    // En uundgåelig note om én regel står ved reglen (ruleAnchorFor)
    anchor: n.type === 'error' ? undefined : n.anchor,
})));

// Noterne fra sidste dannelse: hvad motoren sagde om opsætningen og om de
// grupper, kørslen gav. De står i stakken under opskriftens linjer, så alt, læreren skal være
// opmærksom på, står ét sted, før og efter Dan grupper. Kun mens sidste
// kørsel stadig gælder (shownLastNotes). Står aldrig samtidig med prøvekørslens (trialHints): den holder pause netop dér.
//
// Id'et har kørslens nummer (lastRunNo) med: lukker læreren en note med
// krydset, gælder det DEN kørsel. Ved næste dannelse kommer den igen, også
// med samme tekst. `source: 'last'` giver stakken en klasse, så testene kan
// skelne dem fra tjekkets advarsler; læreren ser ingen forskel.
//
// Tallet efter kørslens nummer tæller kun noter med SAMME tekst (0 for den
// første), ikke pladsen i listen. Pladsen flytter sig, når noterne om
// resultatet fjernes (forgetRunResults: en gendannet session, Gendan
// grupper, "Hent de nye grupper"), og så ville en lukket note om opsætningen
// komme tilbage med et andet id.
const lastRunHints = computed(() => {
    const view = isMatrix.value ? 'matrix' : 'standard';
    const runNo = setupNotices.lastRunNo[view];
    const seenTexts = new Map();
    return shownLastNotes(isMatrix.value).map((n) => {
        const nth = seenTexts.get(n.text) || 0;
        seenTexts.set(n.text, nth + 1);
        return {
            id: `engine:last:${view}:${runNo}:${nth}|${n.text}`,
            kind: n.type === 'error' ? 'conflict' : 'info',
            text: n.text,
            source: 'last',
            // "Kunne ikke undgås" om én regel: står i stakken (den nævner
            // grupperne), men tælles ikke som en advarsel i bjælken
            // (countsAsWarning i recipe.js). En note fra før 5/12 2026 (gemt
            // session) har ikke flaget og tælles som før.
            unavoidable: n.unavoidable === true && n.type !== 'error',
        };
    });
});

// ruleAnchorFor og ANCHOR_RULE står i engineAnswer.js (de bruges også af
// engineRun.js og trialRun.js).

// Aftaler begrænser hvilke elever motoren må flytte, men et par værdier
// beviser ikke, at en regel er umulig. To ens værdier kan netop være den
// rigtige andel i Fordel, og Klyng tillader flere værdier, når ingen er alene.
// Derfor kun en mulig afvejning for Fordel/Saml/Ensartede, ingen påstand
// om opfyldelsesprocent eller om årsagen til motorens resultat. Undtagelsen
// er en rangeret kolonne og små hele tal (584.): et par mere end ét trin fra
// hinanden gør altid sin gruppe rød, og det siges lige ud (502. gennemsyn).
const togetherRuleCostHint = computed(() => {
    const cls = state.currentClass;
    if (!cls || isMatrix.value) return null;
    // Blokkene, som appen faktisk sender til motoren (kritisk gennemgang
    // 2.17): checkInput er det input, tjekket før kørslen også får. En blok,
    // hvor alle er låst fast, er allerede opfyldt og sendes ikke, og de
    // fraværende er taget ud. Sender appen slet ikke noget (fx alle låst),
    // er der ingen aftale at advare om.
    //
    // Kun de FRIE elever i en blok tæller: en låst elev bliver stående i
    // blokken, men motoren får ikke elevens celler og kan ikke regne reglen
    // på den. "Dan uden aftalen" springer en blok over i én kørsel; tjekket
    // sender ingen spring, for næste Dan grupper har aftalen med igen.
    const input = checkInput.value;
    if (!input || input.view !== 'home') return null;
    const freeIds = new Set((input.students || []).map(s => s[ROW_ID]));
    const components = ((input.agreements && input.agreements.together) || [])
        .map(ids => ids.filter(id => freeIds.has(id)))
        .filter(ids => ids.length > 1);
    if (!components.length) return null;

    const byId = studentById.value;
    // Har sidste dannelse allerede sagt det om netop disse elever (noten med
    // "Det kommer af et par …", wideBlocksIn i motor/engine/messages.js), står
    // advarslen ikke ved siden af og siger det samme en gang til. Nøglen er
    // issueKey i engineAnswer.js og læses med issueKeyParts. Kun mens kørslen
    // stadig gælder (shownLastNotes).
    // Det samme gælder prøvekørslens note i opskriften før dannelsen
    // (trialNotes): Fordels note nævner blokken (506. gennemsyn), og så stod
    // advarslen og noten om de samme elever lige under hinanden. Kun en note
    // uden anchor står som tekst; en uundgåelig note står som et lille mærke
    // ved reglen (ruleAnchorFor), og så skal advarslen blive stående.
    // Nøglens andet felt er motorens regelnummer (et indeks i input.rules),
    // så noten kun tæller for sin egen regel: en Saml-note om et par må ikke
    // skjule advarslen om Ensartede eller Fordel på samme par (519.).
    const ruleId = rule => `${(rule?.type || rule?.name || '').toLowerCase()}\u0000${rule?.column || rule?.attribute || ''}`;
    const explained = [
        ...shownLastNotes(false).flatMap(n => n.keys || []),
        ...(trialNotes(false) || []).filter(n => !n.anchor).map(n => n.key),
    ]
        .filter(key => key && key.startsWith('rule-not-met~'))
        .map(key => {
            const { rule, students } = issueKeyParts(key);
            return { rule: ruleId((input.rules || [])[rule]), ids: new Set(students) };
        });
    const explainedFor = (rule, ids) => explained.some(e => e.rule === ruleId(rule) && ids.every(id => e.ids.has(id)));
    // Fordel: de nye gruppers størrelser i hver Opdel-pulje (motorens eget
    // regnestykke, plannedNewGroups) og de frie elever i puljerne. Bruges til
    // at se, om en blok overhovedet koster noget (fordelCosts herunder).
    // Pr. pulje og med emnernes afrunding, som motoren (computeLayout i
    // motor/engine/sizes.js): før regnede beskeden med den største gruppe i
    // hele klassen og uden emnerne, så den kunne tie om en blok, der koster
    // noget i en pulje med mindre grupper (505. gennemsyn).
    const settings = cls.settings || {};
    const lockedGroups = (state.storedStandardGroups || []).filter(g => g.locked);
    const freeRows = (cls.data || []).filter(row => freeIds.has(row?.[ROW_ID]));
    const pools = poolCountsFor(freeRows, activeRules.value);
    const poolKeys = [...pools.keys()];
    const topicCount = topicsFollowSplit(cls) ? 0
        : (cls.topics || []).filter(t => t && String(t).trim()).length;
    const plan = plannedNewGroups({
        mode: state.groupMode === 'number' ? 'number' : 'size',
        target: settings.groupTarget,
        mod: settings.groupMod || '+',
        poolSizes: [...pools.values()],
        lockedCount: lockedGroups.length,
        topicCount,
    });
    const poolKey = poolKeyFor(activeRules.value);
    // Koster blokken noget for Fordel? Motoren måler Fordel som afstanden
    // fra den retfærdige andel ⌊f⌋…⌈f⌉ af hver værdi, f = (antal i puljen) /
    // (puljens antal grupper) (fairDeviation i
    // motor/engine/rules.js). Et par piger i grupper på 4 i en klasse med
    // halvt piger koster altså intet. Før sagde hintet "mindst to deler samme
    // værdi … kan begrænse fordelingen" om ethvert par med samme værdi
    // (504. gennemsyn). Nu kun, når blokken har flere af én værdi end den
    // retfærdige andel i blokkens pulje, eller fylder så
    // meget, at en anden værdi ikke kan få sin mindste andel. Kendes
    // størrelsen ikke, advares som før.
    const fordelCosts = (ids, attr, valueOf) => {
        const key = poolKey(byId.get(ids[0]));
        const sizes = plan?.perPool?.[poolKeys.indexOf(key)] || [];
        const biggest = sizes.length ? Math.max(...sizes) : 0;
        if (!biggest) return true;
        const pool = freeRows.filter(row => poolKey(row) === key);
        const total = pool.length;
        if (!total) return true;
        const inPool = new Map();
        for (const row of pool) {
            const v = valueOf(row?.[attr]);
            if (v !== null) inPool.set(v, (inPool.get(v) || 0) + 1);
        }
        const inBlock = new Map();
        let empty = 0;
        for (const id of ids) {
            const v = valueOf(byId.get(id)?.[attr]);
            if (v === null) empty++;
            else inBlock.set(v, (inBlock.get(v) || 0) + 1);
        }
        let needed = empty;
        for (const [v, c] of inPool) {
            const low = Math.floor(c / sizes.length);
            const high = Math.ceil(c / sizes.length);
            const here = inBlock.get(v) || 0;
            if (here > high) return true;
            needed += Math.max(here, low);
        }
        return needed > biggest;
    };
    const notes = [];
    // Mindst én note, der kun KAN begrænse (ikke en rangeret, der helt sikkert gør).
    let soft = false;
    for (const rule of activeRules.value) {
        const attr = rule.column || rule.attribute || '';
        const type = (rule.type || rule.name || '').toLowerCase();
        if (!attr || !['group_sort', 'minimizediff', 'distribute'].includes(type)) continue;
        const spreading = type === 'distribute';
        // En RANGERET tekstkolonne (Lav < Middel < Høj) sammenlignes på
        // teksten: gruppedannelsen regner den om til rangen, og to forskellige
        // ord er to forskellige rang. Læst som tal ville hvert ord være
        // "ingenting", og hintet ville tie om en aftale, der binder.
        const order = (cls.columnOrders || {})[attr];
        // Kun en rækkefølge, der rammer noget, sendes til motoren (se
        // buildEngineInput). En forældet tæller heller ikke som rangeret her.
        // Kun Saml og Ensartede: motoren læser rangeringen alene for tal-
        // reglerne (NUMERIC_TYPES i motor/engine/task.js); Fordel bruger
        // altid teksten, rangeret eller ej.
        const ranked = !spreading && rankingAffectsColumn(cls.data || [], attr, order);
        // Saml regner med tal, så snart ÉN celle i kolonnen er et tal (motorens
        // `mode` i motor/engine/task.js), ikke først når flertallet er det
        // (columnIsNumeric). Og kun blandt de FRIE elever (engineRowSplit):
        // motoren får hverken de fraværende eller dem i en låst gruppe.
        const free = type === 'group_sort' ? engineRowSplit(cls.data, state.storedStandardGroups).free : [];
        const numeric = !ranked && (type === 'minimizediff'
            || (type === 'group_sort' && free.some(row => cellNumber(row?.[attr]) !== null)));
        // Trin på en lille skala (584.): motoren afgør det på alle til stede,
        // også de låste (stepped i motor/engine/task.js), med samme funktion.
        const stepped = numeric && isStepScale((cls.data || []).filter(row => !row._excluded)
            .map(row => cellNumber(row?.[attr])).filter(v => v !== null));
        // Rangeret: kun rangeringens trin har en værdi (rangen), som i motorens
        // prepareRule. Et ord uden for rangeringen er en tom celle dér og
        // binder ingenting. Tekst sammenlignes med valueKey (NFC, småt), som
        // motorens normalizeText.
        const rankOf = ranked ? new Map(rankSteps(order).map((v, i) => [valueKey(v), i + 1])) : null;
        const valueOf = raw => {
            if (numeric) return cellNumber(raw);
            const key = valueKey(raw);
            if (!key) return null;
            return rankOf ? (rankOf.get(key) ?? null) : key;
        };
        // Ingen indsnævring på en valgt værdi: de tre regeltyper her arbejder
        // alle på HELE kolonnen (RULES_WITHOUT_VALUES i ruleTypes.js). En gammel,
        // gemt værdi må ikke få hintet til at tie om en aftale, motoren bliver
        // begrænset af.
        for (const ids of components) {
            // Tomme/ugyldige celler er ingen kategori. Tal læses gennem den
            // delte helper, så fx 1 og 1,0 ikke bliver til to niveauer.
            const values = ids.map(id => valueOf(byId.get(id)?.[attr])).filter(value => value !== null);
            const names = namesText(ids.map(messageName));
            if (ranked || stepped) {
                // Med trin (rangeret, eller hele tal som 1, 2 og 3): en gruppe
                // er ensartet nok, når ingen er mere end ét trin fra hinanden
                // (similarEnough i motor/engine/rules.js, 426. og 584.). Et
                // par Lav og Middel binder altså ingenting, og noten efter
                // kørslen (wideBlocksIn i motor/engine/messages.js) nævner kun
                // et par, der er mere end ét trin fra hinanden. Samme grænse
                // og samme ord her (502. gennemsyn).
                if (!values.length || Math.max(...values) - Math.min(...values) <= 1) continue;
                if (explainedFor(rule, ids)) continue;
                notes.push(`${ruleTypeLabel(type)} på "${attr}": ${names} skal sammen, men er mere end `
                    + `${ranked ? 'ét trin' : '1'} fra hinanden, så reglen kan ikke opfyldes helt i deres gruppe.`);
                break;
            }
            const distinct = new Set(values);
            const sharesValue = values.some((value, index) => values.indexOf(value) !== index);
            if (spreading ? !sharesValue : distinct.size < 2) continue;
            if (spreading && !fordelCosts(ids, attr, valueOf)) continue;
            // Har sidste dannelses note allerede nævnt blokken (Fordel:
            // costlyFordelBlocks, 506. gennemsyn; Saml på tekst:
            // mixedBlocksIn, 519. gennemsyn, begge i
            // motor/engine/messages.js), står det ikke to gange.
            if (explainedFor(rule, ids)) continue;
            soft = true;
            notes.push(`${ruleTypeLabel(type)} på "${attr}": ${names} skal sammen, og `
                + (spreading ? 'mindst to deler samme værdi' : 'de har forskellige værdier')
                + ' i kolonnen.');
            break;
        }
    }
    if (!notes.length) return null;
    return {
        id: `hint:together-cost:${notes.join('|')}`,
        kind: 'info',
        text: notes.join(' ') + (soft ? ' Aftalen kan begrænse fordelingen. Om reglen kan opfyldes, '
            + 'afhænger også af resten af klassen og gruppestørrelsen.' : ''),
    };
});

// Alle beskeder i fast rækkefølge. De tomme (null) falder fra til sidst.
const allHints = computed(() => [
    unnamedStudentHint.value,
    ...numericRuleOnTextHint.value,
    ...ruleWithoutValueHint.value,
    matrixExcludedRuleHint.value,
    tooManyGroupsHint.value,
    topicRoundingHint.value,
    topicCountMismatchHint.value,
    matrixStaleHint.value,
    matrixDriftHint.value,
    unplacedHint.value,
    sameNameGroupsHint.value,
    // Efter en umulig kørsel står Skal sammen-advarslen også OVER grupperne
    // (beskeden peger dér hen); opskriftens udgave kommer fra check().
    engineTogetherHint.value,
    togetherRuleCostHint.value,
    brokenAvoidHint.value,
    brokenTogetherHint.value,
    // Motorens check(): advarslerne om reglerne og aftalerne (listen ved
    // engineCheckHints ovenfor). null, mens motoren hentes første gang.
    ...(engineCheckHints.value || []),
    // … og det, prøvekørslen i baggrunden fandt oveni (trialHints ovenfor),
    // eller, efter Dan grupper, det sidste kørsel sagde (lastRunHints).
    ...trialHints.value,
    ...lastRunHints.value,
].filter(Boolean));

// Vis kun de beskeder, læreren ikke har klikket væk.
const hints = computed(() => allHints.value.filter(h => !dismissedIds.value.has(h.id)));
// Motoren ser på dem, så en besked ikke står to gange (engineRun.js).
provideRecipeHintIds(() => hints.value.map(h => h.id));

// ─── De to udsnit, brugerfladen viser ──────────────────────────────────────
// Beskeder med en `anchor` hører til en knap i båndet og vises som en
// markering DÉR. Alt andet bliver i banneret over grupperne.
//
// Ingen "Bemærk N"-skuffe til resten: de beskeder, der er tilbage i banneret,
// skal ses med det samme.
const bannerHints = computed(() => hints.value.filter(h => !h.anchor));

/** Beskeder forankret ved ét bestemt sted, fx ANCHOR_TARGET. */
function hintsFor(anchor) {
    return hints.value.filter(h => h.anchor === anchor);
}

/** Noterne ved hver regellinje: { [plads i klassens regelliste]: [hint, …] }. */
const ruleHints = computed(() => {
    const out = {};
    for (const h of hints.value) {
        if (!h.anchor?.startsWith(ANCHOR_RULE)) continue;
        const at = Number(h.anchor.slice(ANCHOR_RULE.length));
        (out[at] ||= []).push(h);
    }
    return out;
});

export {
    allHints, hints, dismissedIds, dismiss, reshowTogetherHint,
    bannerHints, hintsFor, ruleHints, ANCHOR_TARGET,
};
