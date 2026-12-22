<script setup>
import { ref, computed, onMounted } from 'vue';
import { useModalFocus } from '../composables/useModalFocus.js';
import { UI_NAMES } from '../js/modules/page.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { pushUndo, discardLastUndo } from '../js/modules/state.js';
import * as storage from '../js/modules/storage.js';
import { autoSave } from '../js/modules/classActions.js';
import { namesText } from '../js/modules/recipe.js';
// Selve placerings-logikken (aftaler > Opdel > emne > "Adskil altid" >
// stamgrupper > undgåelser og Adskil > størrelse > de bløde regler) bor i
// placement.js, hvor den er dækket af unit-tests. Se placement.test.js.
import { separationConflictIds, partnersOutside, partnersInGroup, findBestGroup, placementRules, brokenSeparateRules, brokenSplitRule, aloneInClusterRules, improveClusterPlacements, rememberedHomeGroup, returningFirst } from '../js/modules/placement.js';
import { mergeTogether } from '../js/modules/together.js';
import { ROW_ID, memberIdStr, memberDisplayName, buildStudentIndex } from '../js/modules/students.js';
import { sameNameDetailById, messageName } from '../js/modules/lookups.js';
import { groupDisplayName, LATECOMER_PLACED, LATECOMER_BROKEN } from '../js/modules/groups.js';
import { matrixSourceById, extendMatrixOrigins } from '../js/modules/matrix.js';

const emit = defineEmits(['close']);

const selectedStudentIds = ref([]);
const isMatrixMode = ref(false);

onMounted(() => {
    if (!state.currentClass || !state.currentClass.data) { emit('close'); return; }

    isMatrixMode.value = state.activeView === 'matrix';

    const groups = isMatrixMode.value ? state.storedMatrixGroups : state.storedStandardGroups;
    if (!groups || groups.length === 0) {
        window.notifyInfo?.(`Tryk ${isMatrixMode.value ? UI_NAMES.generateMatrix : UI_NAMES.generate} først, så der er grupper at placere en efternøler i.`);
        emit('close');
        return;
    }

    if (eligibleStudents.value.length === 0) {
        window.notifyInfo?.('Alle elever er allerede i en gruppe.');
        emit('close');
        return;
    }

    // De elever, der er mødt, men står uden gruppe, er valgt fra start. Det
    // er dem, beskeden over grupperne nævner ("… er mødt, men står ikke i
    // nogen gruppe"), og læreren har trykket på knappen for at placere netop
    // dem. Elever, der er meldt væk, vælges ikke: de er måske stadig væk.
    selectedStudentIds.value = eligibleStudents.value
        .filter(s => !isReturning(s))
        .map(getId);
});

// Medlemmer bæres ALTID rundt som `_rowId`, og det er dét, `state.idColumn` er
// (se state.js). Med klassens første kolonne som id ville `assignedIds` og
// `eligibleStudents` ikke matche, og HVER elev ville stå som "ikke tildelt".
// Derfor falder vi tilbage på ROW_ID.
const idCol = computed(() => state.idColumn || ROW_ID);

// Id'erne på alle elever, der står i en gruppe
const assignedIds = computed(() => {
    const groups = isMatrixMode.value
        ? (state.storedMatrixGroups || [])
        : (state.storedStandardGroups || []);
    const ids = new Set();
    groups.forEach(g => {
        g.members.forEach(m => ids.add(memberIdStr(m)));
    });
    return ids;
});

// Elever, der kan placeres:
// 1. Meldt fraværende, og nu tilbage
// 2. Uden gruppe (kom for sent eller tilføjet efter dannelsen)
const eligibleStudents = computed(() => {
    if (!state.currentClass?.data) return [];
    return state.currentClass.data.filter(s => {
        if (s._excluded) return true; // meldt fraværende, skal tilbage
        const id = String(s[idCol.value] ?? '').trim();
        return id && !assignedIds.value.has(id); // i ingen gruppe
    });
});

const isReturning = (s) => !!s._excluded;

// Står mindst én fraværende elev på listen stadig i en gruppe? Så vises
// linjen om, at hun bliver dér (se skabelonen).
const hasReturningInGroup = computed(() =>
    eligibleStudents.value.some(s => isReturning(s)
        && assignedIds.value.has(String(s[idCol.value] ?? '').trim())));

// De valgte elever, der STADIG står på listen. Valget er en liste af id'er og
// følger ikke selv med, når listen ændrer sig under vinduet: henter læreren
// den anden fanes grupper ind ("Hent de nye grupper" kan trykkes, mens
// vinduet står åbent), kan en valgt elev have fået en gruppe dér. Så
// forsvinder hun fra listen, og "Tilføj" må ikke flytte hende ud af den
// gruppe, hun lige har fået.
const chosenIds = computed(() => {
    const listed = new Set(eligibleStudents.value.map(s => String(getId(s))));
    return selectedStudentIds.value.filter(id => listed.has(String(id)));
});

// Opslagskortet bygges én gang pr. ændring af elevlisten: getLabel kaldes
// for hver elev i listen, og uden kortet gennemløb hvert kald hele klassen.
const studentIndex = computed(() => buildStudentIndex(state.currentClass?.data));

function getLabel(s) {
    // Lærerens visningskolonne
    return memberDisplayName(s[ROW_ID], state.currentClass?.data, state.displayColumn, studentIndex.value);
}

function getId(s) { return s[idCol.value]; }

// To elever med samme navn skilles ad i listen: "Emil Hansen (Dreng, 4)".
function sameNameDetail(s) {
    return sameNameDetailById.value.get(String(s?.[ROW_ID] ?? '').trim()) || '';
}

// Navnet i beskederne efter "Tilføj", med detaljen ved ens navne. Ellers
// står der "Emil Hansen → Gruppe 2" og "Emil Hansen → Gruppe 4", og læreren
// kan ikke se, hvilken Emil der kom hvorhen.
// messageName bor i lookups.js, så advarslerne over grupperne siger det samme.
function messageLabel(s) { return messageName(String(s?.[ROW_ID] ?? '').trim()); }

// Advarslen, når en efternøler står alene med sin værdi trods "Klyng".
// `where` er gruppens navn (evt. "matrixgruppe …"), `inView` fx " i Matrix".
function clusterWarning(student, where, column, value, inView) {
    return `${messageLabel(student)} er den eneste med "${value}" i ${where}, selvom `
        + `"Klyng" på "${column}" skal samle elever med samme værdi. Grupperne med "${value}" var fulde efter opskriften, eller emnerne eller en aftale pegede et andet sted. `
        + `Byt manuelt${inView}, hvis det er et problem.`;
}

// Sammenhængen til placement.js. Emner gælder kun i den almindelige visning
// (matrixgrupper har ingen emner).
//
// `togetherComponents`: aftalen er et krav i motoren, så en elev, der kommer
// tilbage, må ikke sættes væk fra dem, hun har en aftale med.
// `sourceById`: i matrix-visningen bygger motoren en HÅRD Fordel-regel på
// stamgruppen. Den står ikke i lærerens regelliste, så uden kilde-kortet her
// kunne én efternøler ødelægge én-pr.-stamgruppe-fordelingen, som er hele
// matrixens formål.
// `matrix`: hvilket sæt der placeres i. Som regel visningen, men en elev sat
// i en stamgruppe placeres også i matrixen (se confirmAdd), og så bygges
// sammenhængen for matrixen. `homeSets`: stamgrupperne, kilden kommer fra
// (som standard de gemte; i confirmAdd dem, eleven lige er sat i).
// "4 elever, én elev ekstra" giver højst 5; "én elev mindre" højst 4.
// Null ved "antal grupper", hvor opskriften ikke siger noget om størrelsen.
function recipeMaxGroupSize(settings, mode) {
    if (mode === 'number') return null;
    const target = parseInt(settings?.groupTarget, 10);
    if (!(target >= 1)) return null;
    return settings?.groupMod === '-' ? target : target + 1;
}

function placementCtx(matrix = isMatrixMode.value, homeSets = state.storedStandardGroups) {
    const cls = state.currentClass;
    const repType = (cls.matrixSettings || {}).matrixRepresentationType || 'topic';
    return {
        idCol: idCol.value,
        // placementRules: i matrix uden en gammel gemt "Opdel", som motoren
        // aldrig får (se placement.js).
        rules: placementRules(matrix ? cls.matrixRules : cls.rules, matrix),
        separations: cls.separations || [],
        classTopics: matrix ? [] : (cls.topics || []),
        allStudents: cls.data || [],
        // Rangeringen af tekstkolonner (Lav < Middel < Høj), så Balancér og
        // Ensartede regner med rangen her, ligesom i gruppedannelsen.
        columnOrders: cls.columnOrders || null,
        // Aftaler gælder stamgrupperne (samme afgrænsning som generation.js).
        //
        // `mergeTogether` og IKKE `togetherComponents`: den sidste filtrerer
        // fraværende fra, og det er præcis forkert her. Vinduet er lavet til at
        // sætte en FRAVÆRENDE tilbage. Hun er stadig markeret fraværende, når
        // placeringen regnes ud, så hendes egen aftale ville blive filtreret
        // væk under hende. Og sidder partneren fraværende i en gruppe, står han
        // der stadig: gruppen er hans, uanset om han er i lokalet i dag. Samme
        // valg som undgåelserne træffer i `separationConflictIds()`.
        togetherComponents: matrix
            ? []
            : mergeTogether(cls.togetherGroups || []),
        // Gerne med én af gælder i begge visninger, som i motoren (engineInput.js).
        preferGroups: cls.preferGroups || [],
        // Opskriftens loft for en gruppe, så Klyng ikke gør en gruppe større,
        // end opskriften tillader (forslag 338). Kun ved "elever pr. gruppe"
        // i stamgrupperne; ellers regner placeringen med den største gruppe.
        maxGroupSize: matrix ? null : recipeMaxGroupSize(cls.settings, state.groupMode),
        sourceById: matrix
            ? matrixSourceById(homeSets, repType,
                               name => storage.getTopic(name, 'S_'))
            : null,
    };
}

// Oversæt de konfliktende medlems-id'er til navne, læreren kan genkende, i advarslen.
function separationConflictNames(student, group) {
    return separationConflictIds(student, group, placementCtx()).map(mIdStr => {
        const mate = state.currentClass.data.find(d => String(d[idCol.value]).trim() === mIdStr);
        return mate ? messageLabel(mate) : mIdStr;
    });
}

function confirmAdd() {
    // De, der har en gruppe at komme tilbage til, før de helt nye. Ellers kan
    // en ny elev tage pladsen i den gruppe, en fraværende hører til i.
    const chosen = returningFirst(chosenIds.value,
        [...(state.storedStandardGroups || []), ...(state.storedMatrixGroups || [])]);
    if (!chosen.length) return;

    const groups = isMatrixMode.value ? state.storedMatrixGroups : state.storedStandardGroups;
    // Grupperne kan være skiftet ud, mens vinduet stod åbent (se chosenIds),
    // også med et sæt uden grupper i netop denne visning.
    if (!Array.isArray(groups) || groups.length === 0) {
        window.notifyInfo?.(`Der er ingen grupper at placere en efternøler i. Tryk ${isMatrixMode.value ? UI_NAMES.generateMatrix : UI_NAMES.generate} først.`);
        emit('close');
        return;
    }

    // Fortryd-stakken skal have besked, FØR fluebenene vender. Vinduet sætter
    // `_excluded = false` på hver elev, der kommer tilbage, og det er
    // elevdata, præcis det, fortryd-stakken i elevlisten gemmer. Uden
    // snapshottet springer stakken denne handling over, og et Ctrl+Z i
    // elevlisten bagefter ville rulle en HELT ANDEN, ældre ændring tilbage og
    // i samme greb melde eleverne fraværende igen. Ét snapshot for hele
    // vinduets arbejde, så én fortryd svarer til ét tryk på "Tilføj".
    //
    // Kun hvis der ER et flueben at vende: listen rummer også elever, der er
    // til stede, men står uden gruppe, og for dem ændrer vinduet kun
    // grupperne, som fortryd-stakken alligevel ikke dækker.
    const willChangeAttendance = chosen.some(id => {
        const s = state.currentClass.data.find(r => r[idCol.value] == id);
        return s && s._excluded;
    });
    if (willChangeAttendance) pushUndo();

    // Alle valgte er til stede, FØR den første scores (kritisk gennemgang
    // 2.7). Eleverne placeres én ad gangen, og placeringen tæller kun dem,
    // der sidder i gruppen. Talte de andre valgte stadig som fraværende,
    // så den første elevs gruppe og emne for små eller for store ud, og to
    // tilbagevendende kunne bytte gruppe og emne. Den, der ikke kan placeres
    // (ikke fundet, alle grupper låst), meldes fraværende igen nedenfor.
    const markedPresent = new Map();   // id → elevrækken, vi har vendt fluebenet på
    chosen.forEach(studentId => {
        const s = state.currentClass.data.find(r => r[idCol.value] == studentId);
        if (s && s._excluded) {
            s._excluded = false;
            markedPresent.set(String(studentId).trim(), s);
        }
    });
    // Eleven blev ikke placeret: fluebenet tilbage, som før vinduet.
    const stillAway = idStr => {
        const s = markedPresent.get(idStr);
        if (s) s._excluded = true;
    };

    // I matrixen kommer eleven OGSÅ i en stamgruppe (391., Kenneths ja 15/12
    // 2026), ligesom stamgruppe-vejen nedenfor sætter eleven i en
    // matrixgruppe. Før skulle læreren skifte til Stamgrupperne og tilføje
    // eleven dér også. En elev fra papirkurven kommer tilbage i den
    // stamgruppe, der husker hende (rememberedHomeGroup); en helt ny elev i
    // den stamgruppe, der passer bedst. Det sker FØR matrixplaceringen, så
    // "én fra hver stamgruppe" kender elevens stamgruppe. Kvitteringen siger
    // det ("→ stamgruppe Gruppe 3"). Kan eleven ikke komme i en matrixgruppe,
    // tages hun ud af stamgruppen igen (unplaceHome).
    const homes = state.storedStandardGroups;
    const homePlaced = new Map();   // id → { group, line }: stamgruppen og kvitteringens linje
    if (isMatrixMode.value && Array.isArray(homes) && homes.some(g => !g.locked)) {
        const inHome = new Set();
        homes.forEach(g => g.members.forEach(m => inHome.add(memberIdStr(m))));
        const toHome = chosen.filter(id => !inHome.has(String(id).trim()));
        const homeCtx = placementCtx(false);
        toHome.forEach((studentId, index) => {
            const idStr = String(studentId).trim();
            const student = state.currentClass.data.find(s => s[idCol.value] == studentId);
            if (!student) return;
            const remembered = rememberedHomeGroup(homes, idStr);
            const target = findBestGroup(student, homes,
                { ...homeCtx, homeGroup: remembered, pending: toHome.length - index - 1 });
            if (!target) return;
            // Undgåelser, Adskil og Opdel, der må brydes, målt FØR eleven
            // sættes ind, ligesom i stamgruppe-vejen nedenfor. Advarslerne
            // siges først efter matrixplaceringen (homeWarnings), for kan
            // eleven ikke komme i en matrixgruppe, tages hun ud igen.
            const conflictIds = separationConflictIds(student, target, homeCtx);
            const brokenRules = brokenSeparateRules(student, target, homeCtx);
            const brokenSplit = brokenSplitRule(student, target, homeCtx);
            const byAgreement = !!brokenSplit && partnersInGroup(student, target, homeCtx).length > 0;
            target.members.push(String(studentId));
            const line = `${messageLabel(student)} → stamgruppe ${groupDisplayName(target.name)}`;
            // Linjen kommer først i kvitteringen til sidst (results.unshift): her
            // ville den flytte numrene på de linjer, reparationsrunden retter.
            homePlaced.set(idStr, { group: target, line, student, conflictIds, brokenRules, brokenSplit, byAgreement, remembered });
        });
        // Reparationsrunden for Klyng, som i stamgruppe-vejen nedenfor (553.
        // gennemsyn): eleverne er sat én ad gangen, og rækkefølgen kan have
        // sat en ny elev alene med sin Klyng-værdi. Kun helt nye elever uden
        // advarsler, og ingen, som en anden elevs advarsel nævner. Det sker
        // før matrixplaceringen, så "én fra hver stamgruppe" ser den endelige
        // stamgruppe.
        const named = new Set();
        homePlaced.forEach(({ conflictIds, brokenRules, brokenSplit }) => {
            conflictIds.forEach(id => named.add(String(id).trim()));
            brokenRules.forEach(({ ids }) => ids.forEach(id => named.add(String(id).trim())));
            if (brokenSplit) brokenSplit.ids.forEach(id => named.add(String(id).trim()));
        });
        const freeHome = [];
        homePlaced.forEach((p, idStr) => {
            if (p.remembered || p.conflictIds.length || p.brokenRules.length || p.brokenSplit || named.has(idStr)) return;
            freeHome.push({ student: p.student, group: p.group, idStr });
        });
        if (freeHome.length && improveClusterPlacements(freeHome, homes, homeCtx)) {
            freeHome.forEach(m => {
                const p = homePlaced.get(m.idStr);
                if (p.group === m.group) return;
                p.group = m.group;
                p.line = `${messageLabel(m.student)} → stamgruppe ${groupDisplayName(m.group.name)}`;
            });
        }
    }
    // Fik eleven også en stamgruppe ovenfor, står der to linjer i
    // kvitteringen. Så siger den anden linje "matrixgruppe", ellers står der
    // "→ stamgruppe Gruppe 4" og "→ Gruppe 4" lige under hinanden (515.).
    const matrixWord = idStr => (homePlaced.has(idStr) ? 'matrixgruppe ' : '');
    const unplaceHome = idStr => {
        const placedHome = homePlaced.get(idStr);
        if (!placedHome) return;
        placedHome.group.members = placedHome.group.members.filter(m => memberIdStr(m) !== idStr);
        homePlaced.delete(idStr);
    };

    const results  = [];
    const warnings = [];
    const notes    = [];
    const errors   = [];
    const placed   = [];   // { student, target }, til aftale-tjekket bagefter
    // De nye elever, reparationsrunden må flytte (improveClusterPlacements),
    // og hvilken linje i kvitteringen, der nævner deres gruppe.
    const movable  = [];   // { student, group, entry, resultIndex }
    // Id'erne på dem, en advarsel nævner. En senere elev kan blive advaret
    // om en tidligere ("... er sat sammen med Anna i Gruppe 2"), og så må
    // Anna ikke flyttes bagefter, ellers passer beskeden ikke.
    const namedInWarnings = new Set();
    // Dem, der kom i en stamgruppe her og ikke stod i nogen før (515.).
    const newHomeIds = [];

    // Hvor mange af de valgte, der venter efter hver elev, og som ikke står i
    // nogen gruppe endnu (en tilbagevendende, der stadig står i sin gruppe,
    // tæller allerede med i gruppens størrelse). Placeringen bruger tallet
    // til Klyng: kan de ikke alle være under opskriftens loft, må Klyng bruge
    // de pladser over loftet, en jævn fordeling alligevel giver
    // (clusterRoomCheck i placement.js).
    const seatedBefore = new Set();
    groups.forEach(g => g.members.forEach(m => seatedBefore.add(memberIdStr(m))));
    const unseatedAfter = chosen.map((_, i) =>
        chosen.slice(i + 1).filter(id => !seatedBefore.has(String(id).trim())).length);

    chosen.forEach((studentId, index) => {
        const student = state.currentClass.data.find(s => s[idCol.value] == studentId);
        if (!student) { errors.push(`Elev ${studentId} ikke fundet.`); return; }

        const idStr = String(studentId).trim();

        // En elev, der kommer tilbage (var meldt fraværende), kan stadig stå i
        // en gruppe fra før fraværet. Er den gruppe LÅST, bliver eleven, hvor
        // den står. Låst betyder: rør ikke.
        const lockedHome = groups.find(g =>
            g.locked && g.members.some(m => memberIdStr(m) === idStr));
        if (lockedHome) {
            student._excluded = false;
            results.push(`${messageLabel(student)} står allerede i låst ${groupDisplayName(lockedHome.name)}`);
            return;
        }

        if (!groups.some(g => !g.locked)) {
            unplaceHome(idStr);
            stillAway(idStr);
            errors.push(`Kunne ikke placere ${messageLabel(student)}. Alle grupper er låst.`);
            return;
        }

        // Gruppen, en tilbagevendende elev stadig står i (fluebenet i
        // elevlisten tager hende ikke ud af gruppen). Den vinder ved helt lige
        // score, så eleven ikke flyttes ved lodtrækning.
        const home = groups.find(g => !g.locked && g.members.some(m => memberIdStr(m) === idStr)) || null;
        // Elevens plads i kortet: bliver eleven i gruppen, kommer den tilbage
        // på samme plads. En ny rækkefølge alene ville give matrix-advarslen
        // "Stamgrupperne er ændret".
        const homeIndex = home ? home.members.findIndex(m => memberIdStr(m) === idStr) : -1;

        // Fjern eleven fra enhver (ulåst) gruppe FØR placeringen, så eleven
        // ikke kan ende i to grupper på én gang, og så gruppestørrelser og
        // adskillelses-tjek ser det rigtige billede under scoringen.
        groups.forEach(g => {
            if (g.locked) return;
            g.members = g.members.filter(m => memberIdStr(m) !== idStr);
        });

        // En elev, der er lagt i papirkurven, står ikke længere i stamgruppen,
        // men gruppen husker hende (`absentIds`, forslag 255). Den gruppe er
        // også elevens egen (niveau 7 i placement.js). Ellers landede hun i
        // den mindste gruppe, og på en matrixdag passede hendes matrixgruppe
        // så ikke længere til stamgruppen (391. gennemsyn). Kun i
        // stamgrupperne og kun en ulåst gruppe. `home` bruges stadig alene
        // til kvitteringen: eleven stod ikke i gruppen, så hun "bliver" ikke.
        const remembered = (!home && !isMatrixMode.value) ? rememberedHomeGroup(groups, idStr) : null;
        const ctx = { ...placementCtx(), homeGroup: home || remembered, pending: unseatedAfter[index] };
        const target = findBestGroup(student, groups, ctx);
        if (target) {
            const conflictNames = separationConflictNames(student, target);
            const brokenRules = brokenSeparateRules(student, target, ctx);
            const brokenSplit = brokenSplitRule(student, target, ctx);
            // Er det emnerne, der har afgjort det? Spørg placeringen igen uden
            // emner: finder den en gruppe uden konflikten, var der en plads.
            const withoutTopics = conflictNames.length && ctx.classTopics.length
                ? findBestGroup(student, groups, { ...ctx, classTopics: [] }) : null;
            const topicsForcedConflict = !!withoutTopics && !separationConflictNames(student, withoutTopics).length;
            if (home && target === home && homeIndex >= 0 && homeIndex <= target.members.length) {
                target.members.splice(homeIndex, 0, String(studentId));
            } else {
                target.members.push(String(studentId));
            }
            student._excluded = false;
            // Sig, om eleven blev, hvor den stod, eller blev flyttet, så
            // læreren kan se, at en tilbagevendende elev har skiftet gruppe.
            if (home && target === home) {
                results.push(`${messageLabel(student)} bliver i ${groupDisplayName(target.name)}`);
            } else if (home) {
                results.push(`${messageLabel(student)} flyttet fra ${groupDisplayName(home.name)} til ${groupDisplayName(target.name)}`);
            } else {
                results.push(`${messageLabel(student)} → ${matrixWord(idStr)}${groupDisplayName(target.name)}`);
            }
            const entry = { student, target };
            placed.push(entry);
            if (!home && !isMatrixMode.value) newHomeIds.push(idStr);
            // Kun en ny elev uden advarsler må flyttes bagefter: en elev, der
            // bliver i sin egen gruppe, skal blive, og en advarsel nævner
            // gruppen, eleven står i nu.
            if (!home && !remembered && !conflictNames.length && !brokenRules.length && !brokenSplit) {
                movable.push({ student, group: target, entry, resultIndex: results.length - 1 });
            }
            separationConflictIds(student, target, ctx).forEach(id => namedInWarnings.add(id));
            brokenRules.forEach(({ ids }) => ids.forEach(id => namedInWarnings.add(String(id).trim())));
            if (brokenSplit) brokenSplit.ids.forEach(id => namedInWarnings.add(String(id).trim()));
            if (conflictNames.length > 0) {
                warnings.push(
                    `${messageLabel(student)} er sat sammen med ${namesText(conflictNames)} i ` +
                    `${groupDisplayName(target.name)}, selvom de helst skal undgå hinanden. ` +
                    `${topicsForcedConflict
                        ? 'Der var en plads uden konflikten, men emnerne vejer tungere, så de bliver lige store.'
                        : 'Der var ingen bedre plads.'} Byt manuelt, hvis det er et problem.`
                );
            }
            // Opdel, der må brydes: eleven sidder nu med nogen fra et andet
            // hold. Sker kun, når en aftale trækker hende over, eller når alle
            // grupper på hendes eget hold er låst. Motoren bryder aldrig
            // Opdel, så det må ikke ske i stilhed.
            //
            // Er det en "Skal sammen"-aftale, der har trukket eleven over, siges
            // det: "der var ingen bedre plads" passer ikke, når der var plads
            // på elevens eget hold. Aftalen vejer tungere end Opdel her, men
            // motoren kan ikke danne grupper med begge (together-across-pool),
            // så læreren skal vide, at det er aftalen, der har afgjort det.
            if (brokenSplit) {
                const names = brokenSplit.ids.map(id => messageName(id));
                const byAgreement = partnersInGroup(student, target, ctx).length > 0;
                warnings.push(
                    `${messageLabel(student)} er sat sammen med ${namesText(names)} i ` +
                    `${groupDisplayName(target.name)}, selvom "Opdel" på "${brokenSplit.column}" ` +
                    `skal holde dem i hver sin gruppe. ` +
                    (byAgreement
                        ? `En "Skal sammen"-aftale vejer tungere og har trukket eleven derhen. `
                        : `Der var ingen bedre plads. `) +
                    `Byt manuelt, hvis det er et problem.`
                );
            }
            // En Adskil-regel, der må brydes (fx to ordstyrere i samme gruppe).
            // Placeringen vejer reglen lige så tungt som en undgåelse, så det
            // siges. "Der var ingen bedre plads", ikke "emnefordelingen": i
            // matrix og uden emner er det kilderne, en aftale eller
            // gruppestørrelsen, der har afgjort det.
            brokenRules.forEach(({ column, strict, ids }) => {
                const names = ids.map(id => messageName(id));
                warnings.push(
                    `${messageLabel(student)} er sat sammen med ${namesText(names)} i ` +
                    `${groupDisplayName(target.name)}, selvom "${strict ? 'Adskil altid' : 'Adskil'}" på ` +
                    `"${column}" skal holde dem fra hinanden. Der var ingen bedre plads. ` +
                    `Byt manuelt, hvis det er et problem.`
                );
            });

            // Matrixgrupper dannes PÅ TVÆRS af stamgrupperne. Placerer vi en
            // elev her, som ikke står i nogen stamgruppe, har hun ingen
            // oprindelse at komme fra: hun står uden oprindelses-mærke på
            // matrixkortet, og i stamgruppe-visningen står hun slet ikke.
            // Vinduet placerer kun i den visning, læreren står i, så sig det
            // højt i stedet for at lade eleven falde mellem to stole.
            if (isMatrixMode.value) {
                const inHomeGroup = (state.storedStandardGroups || [])
                    .some(g => g.members.some(m => memberIdStr(m) === idStr));
                if (!inHomeGroup) {
                    // En stamgruppe, der husker eleven fra papirkurven, nævnes:
                    // tilføjer læreren eleven i Stamgrupperne, kommer eleven
                    // tilbage dér (rememberedHomeGroup).
                    const own = rememberedHomeGroup(state.storedStandardGroups, idStr);
                    notes.push(own
                        ? `${messageLabel(student)} står nu i en matrixgruppe, men ikke i sin stamgruppe ` +
                          `${groupDisplayName(own.name)}. Gå til Stamgrupperne og tilføj eleven dér også.`
                        : `${messageLabel(student)} står nu i en matrixgruppe, men i ingen stamgruppe. ` +
                          `Gå til Stamgrupperne og tilføj eleven dér også, hvis der skal være en.`
                    );
                }
            }
        } else {
            unplaceHome(idStr);
            stillAway(idStr);
            errors.push(`Kunne ikke placere ${messageLabel(student)}.`);
        }
    });

    // Reparationsrunden: eleverne er placeret én ad gangen, og rækkefølgen
    // kan have sat en ny elev alene med sin Klyng-værdi, selvom en anden
    // fordeling af de samme nye elever havde givet selskab. Byt eller flyt
    // dem, uden at gruppestørrelserne, emnerne eller noget over Klyng bliver
    // dårligere (improveClusterPlacements i placement.js). Kvitteringen og
    // aftale-tjekket nedenfor følger med.
    const free = movable.filter(m => !namedInWarnings.has(String(m.student[idCol.value] ?? '').trim()));
    if (free.length) {
        const before = free.map(m => m.group);
        if (improveClusterPlacements(free, groups, placementCtx())) {
            free.forEach((m, i) => {
                if (m.group === before[i]) return;
                m.entry.target = m.group;
                const mId = String(m.student[idCol.value] ?? '').trim();
                results[m.resultIndex] = `${messageLabel(m.student)} → ${matrixWord(mId)}${groupDisplayName(m.group.name)}`;
            });
        }
    }

    // Det modsatte: eleven er sat i en stamgruppe, og der findes en matrix,
    // som eleven ikke står i. Siden 7/12 2026 (Kenneths valg) sættes eleven
    // også i en matrixgruppe: den, der passer bedst med én fra hver stamgruppe
    // og matrixens regler, ligesom i matrix-runden. Hele matrixen dannes ikke
    // om (de andre elever sidder måske allerede i deres matrixgrupper), og
    // kvitteringen nævner matrixgruppen, så det ikke sker bag lærerens ryg.
    // Kun en elev, der ikke kan placeres (alle matrixgrupper låst), får den
    // gamle besked. En forældet matrix dannes forfra med eleven, så snart
    // læreren går derover, så dér rører vi den ikke.
    const matrixPlaced = [];
    const matrixPlacedPairs = [];   // { student, target }, til Klyng-tjekket bagefter
    const mtx = state.storedMatrixGroups;
    if (!isMatrixMode.value && !state.matrixGroupsStale && Array.isArray(mtx) && mtx.length) {
        const inMatrix = new Set();
        mtx.forEach(g => g.members.forEach(m => inMatrix.add(memberIdStr(m))));
        const inHome = new Set();
        groups.forEach(g => g.members.forEach(m => inHome.add(memberIdStr(m))));
        const matrixCtx = placementCtx(true, groups);
        // Kun dem, der står i en stamgruppe, men i ingen matrixgruppe. Antallet
        // efter hver elev er `pending` til Klyng (se unseatedAfter ovenfor).
        const toMatrix = chosen.filter(studentId => {
            const idStr = String(studentId).trim();
            return inHome.has(idStr) && !inMatrix.has(idStr);
        });
        // Som `movable` og `namedInWarnings` i stamgruppe-runden ovenfor: de
        // nye elever, reparationsrunden må flytte, og dem en advarsel nævner.
        const matrixMovable = [];   // { student, group, entry, resultIndex }
        const matrixNamed = new Set();
        toMatrix.forEach((studentId, index) => {
            const idStr = String(studentId).trim();
            const student = state.currentClass.data.find(s => s[idCol.value] == studentId);
            if (!student) return;
            const target = findBestGroup(student, mtx, { ...matrixCtx, pending: toMatrix.length - index - 1 });
            if (target) {
                // Samme advarsler som i matrix-runden ovenfor: en undgåelse
                // eller en Adskil-regel, der må brydes, siges højt. Uden dem
                // kunne eleven lande hos en, eleven helst skal undgå, uden et
                // ord (258. gennemsyn). Målt FØR eleven sættes ind.
                const where = `matrixgruppe ${groupDisplayName(target.name)}`;
                const conflictNames = separationConflictIds(student, target, matrixCtx).map(mIdStr => {
                    const mate = state.currentClass.data.find(d => String(d[idCol.value]).trim() === mIdStr);
                    return mate ? messageLabel(mate) : mIdStr;
                });
                const brokenRules = brokenSeparateRules(student, target, matrixCtx);
                target.members.push(String(studentId));
                inMatrix.add(idStr);
                matrixPlaced.push(idStr);
                const entry = { student, target };
                matrixPlacedPairs.push(entry);
                results.push(`${messageLabel(student)} → ${where}`);
                if (!conflictNames.length && !brokenRules.length) {
                    matrixMovable.push({ student, group: target, entry, resultIndex: results.length - 1 });
                }
                separationConflictIds(student, target, matrixCtx).forEach(id => matrixNamed.add(id));
                brokenRules.forEach(({ ids }) => ids.forEach(id => matrixNamed.add(String(id).trim())));
                if (conflictNames.length > 0) {
                    warnings.push(
                        `${messageLabel(student)} er sat sammen med ${namesText(conflictNames)} i ${where}, `
                        + `selvom de helst skal undgå hinanden. Der var ingen bedre plads. `
                        + `Byt manuelt i ${UI_NAMES.matrix}, hvis det er et problem.`
                    );
                }
                brokenRules.forEach(({ column, strict, ids }) => {
                    const names = ids.map(id => messageName(id));
                    warnings.push(
                        `${messageLabel(student)} er sat sammen med ${namesText(names)} i ${where}, `
                        + `selvom "${strict ? 'Adskil altid' : 'Adskil'}" på "${column}" skal holde dem `
                        + `fra hinanden. Der var ingen bedre plads. `
                        + `Byt manuelt i ${UI_NAMES.matrix}, hvis det er et problem.`
                    );
                });
            } else {
                notes.push(
                    `${messageLabel(student)} står nu i en stamgruppe, men i ingen matrixgruppe, `
                    + `fordi alle matrixgrupper er låst. Gå til ${UI_NAMES.matrix} og tilføj `
                    + `eleven dér også, hvis der skal være en.`
                );
            }
        });
        // Reparationsrunden, også her: de nye elever er sat i matrixgrupperne
        // én ad gangen, og rækkefølgen kan have sat én alene med sin
        // Klyng-værdi. Samme runde som i stamgrupperne (improveClusterPlacements);
        // "Én fra hver stamgruppe" er et niveau over Klyng, så en byt eller
        // flyt gør det aldrig dårligere. Matrixen har ingen emner her
        // (classTopics er tom), så emnet stopper ingen flytning. Målt 13/12 på
        // realistisk_klasse.json med matrixgrupper på 4 og 2 til 6 nye: en ny
        // elev alene i 14, 18 og 20 af 25 forsøg uden runden, 9, 11 og 17 med.
        const freeInMatrix = matrixMovable.filter(m =>
            !matrixNamed.has(String(m.student[idCol.value] ?? '').trim()));
        if (freeInMatrix.length) {
            const before = freeInMatrix.map(m => m.group);
            if (improveClusterPlacements(freeInMatrix, mtx, matrixCtx)) {
                freeInMatrix.forEach((m, i) => {
                    if (m.group === before[i]) return;
                    m.entry.target = m.group;
                    results[m.resultIndex] = `${messageLabel(m.student)} → matrixgruppe ${groupDisplayName(m.group.name)}`;
                });
            }
        }
    }

    // En aftale, der ikke kunne opfyldes, typisk fordi de andre sidder i en
    // LÅST gruppe, som ikke er en kandidat. Motoren behandler aftalen som et
    // krav, så det må ikke ske i tavshed.
    //
    // Tjekket sker FØRST NU, når alle de valgte elever er sat ind. Inde i
    // løkken ville det komme for tidligt: vælger læreren to, der skal sammen,
    // står den anden endnu ingen steder, når den første placeres. Der advares
    // kun om partnere, der SIDDER i en anden gruppe. En slettet partner (som
    // kan blive stående i en aftale, fordi den binder to andre sammen, se
    // deadTogetherIndexes i together.js) sidder ingen steder. En partner uden
    // gruppe bliver trukket hertil, når hun selv placeres.
    if (placed.length) {
        const ctx = placementCtx();
        const seated = new Set();
        groups.forEach(g => g.members.forEach(m => seated.add(memberIdStr(m))));
        placed.forEach(({ student, target }) => {
            const missingPartners = partnersOutside(student, target, ctx)
                .filter(id => seated.has(id))
                .map(id => messageName(id));
            if (missingPartners.length > 0) {
                warnings.push(
                    `${messageLabel(student)} skulle sammen med ${namesText(missingPartners)}, ` +
                    `men er sat i ${groupDisplayName(target.name)}. De sidder i en anden ` +
                    `(eller låst) gruppe. Flyt manuelt, eller dan stamgrupper igen.`
                );
            }
            // Klyng, der må brydes: eleven står alene med sin værdi. Også
            // målt først nu, så to efternølere med samme værdi ikke advarer
            // om hinanden.
            aloneInClusterRules(student, target, ctx).forEach(({ column, value }) => {
                warnings.push(clusterWarning(student, groupDisplayName(target.name), column, value, ''));
            });
        });
    }
    // Stamgruppen, eleven fik fra matrixen (391.), med de samme advarsler som
    // stamgruppe-vejen: en undgåelse, Adskil eller Opdel, der må brydes, en
    // "Skal sammen"-partner i en anden stamgruppe og Klyng. Før kom eleven i
    // stamgruppen uden et ord, også ved siden af en, hun helst skal undgå
    // (552. gennemsyn; samme slags hul som 258.). Kun de elever, der stadig
    // står i stamgruppen (unplaceHome kan have taget dem ud igen).
    if (homePlaced.size) {
        const ctx = placementCtx(false);
        const seatedHome = new Set();
        homes.forEach(g => g.members.forEach(m => seatedHome.add(memberIdStr(m))));
        const inView = ' i Stamgrupperne';
        homePlaced.forEach(({ group, student, conflictIds, brokenRules, brokenSplit, byAgreement }) => {
            const where = `stamgruppe ${groupDisplayName(group.name)}`;
            const tail = `Byt manuelt${inView}, hvis det er et problem.`;
            if (conflictIds.length) {
                const names = conflictIds.map(id => messageName(id));
                warnings.push(`${messageLabel(student)} er sat sammen med ${namesText(names)} i ${where}, `
                    + `selvom de helst skal undgå hinanden. Der var ingen bedre plads. ${tail}`);
            }
            if (brokenSplit) {
                const names = brokenSplit.ids.map(id => messageName(id));
                warnings.push(`${messageLabel(student)} er sat sammen med ${namesText(names)} i ${where}, `
                    + `selvom "Opdel" på "${brokenSplit.column}" skal holde dem i hver sin gruppe. `
                    + (byAgreement
                        ? `En "Skal sammen"-aftale vejer tungere og har trukket eleven derhen. `
                        : `Der var ingen bedre plads. `)
                    + tail);
            }
            brokenRules.forEach(({ column, strict, ids }) => {
                const names = ids.map(id => messageName(id));
                warnings.push(`${messageLabel(student)} er sat sammen med ${namesText(names)} i ${where}, `
                    + `selvom "${strict ? 'Adskil altid' : 'Adskil'}" på "${column}" skal holde dem `
                    + `fra hinanden. Der var ingen bedre plads. ${tail}`);
            });
            const missingPartners = partnersOutside(student, group, ctx)
                .filter(id => seatedHome.has(id))
                .map(id => messageName(id));
            if (missingPartners.length) {
                warnings.push(`${messageLabel(student)} skulle sammen med ${namesText(missingPartners)}, `
                    + `men er sat i ${where}. De sidder i en anden (eller låst) stamgruppe. `
                    + `Flyt manuelt${inView}, eller dan stamgrupper igen.`);
            }
            aloneInClusterRules(student, group, ctx).forEach(({ column, value }) => {
                warnings.push(clusterWarning(student, where, column, value, inView));
            });
        });
    }
    if (matrixPlacedPairs.length) {
        const ctx = placementCtx(true, groups);
        matrixPlacedPairs.forEach(({ student, target }) => {
            aloneInClusterRules(student, target, ctx).forEach(({ column, value }) => {
                warnings.push(clusterWarning(student, `matrixgruppe ${groupDisplayName(target.name)}`,
                    column, value, ` i ${UI_NAMES.matrix}`));
            });
        });
    }

    // Antallet af elever, ikke linjer: én elev kan have to linjer i
    // kvitteringen (stamgruppe og matrixgruppe), og beskeden om et fuldt
    // lager skal sige "eleven", ikke "eleverne", om én elev. Fra
    // Stamgrupperne har hver elev i `matrixPlaced` en ekstra linje ("→
    // matrixgruppe …", skubbet ind sammen med id'et); i matrixen kommer
    // stamgruppe-linjerne (homePlaced) først nedenfor.
    const studentCount = results.length - matrixPlaced.length;
    // Stamgrupperne først i kvitteringen (391.).
    results.unshift(...[...homePlaced.values()].map(p => p.line));

    if (results.length > 0) {
        if (isMatrixMode.value) state.storedMatrixGroups = [...groups];
        else                    state.storedStandardGroups = [...groups];
        // 391.: eleverne, der også kom i en stamgruppe. Matrixens aftryk får
        // deres oprindelse med, så det ikke ligner "Stamgrupperne er ændret".
        if (homePlaced.size) {
            state.storedStandardGroups = [...homes];
            state.matrixSourceFingerprint = extendMatrixOrigins(
                state.matrixSourceFingerprint, state.storedStandardGroups, state.storedMatrixGroups, [...homePlaced.keys()]);
        }
        // 515.: en ny elev, der kom med i matrixen uden en stamgruppe ("kommer
        // alligevel med i en matrixgruppe") og nu får en her. Matrixen er ikke
        // dannet af andre stamgrupper end før, så det er ikke "Stamgrupperne
        // er ændret". Kun elever uden stamgruppe i aftrykket (onlyWithoutHome).
        if (!isMatrixMode.value && newHomeIds.length && !state.matrixGroupsStale) {
            state.matrixSourceFingerprint = extendMatrixOrigins(state.matrixSourceFingerprint,
                state.storedStandardGroups, state.storedMatrixGroups, newHomeIds, { onlyWithoutHome: true });
        }
        if (matrixPlaced.length) {
            state.storedMatrixGroups = [...mtx];
            // Matrixens aftryk får de nye elever med, så de ikke ser ud som en
            // skævhed. En skævhed fra før bliver stående (extendMatrixOrigins).
            state.matrixSourceFingerprint = extendMatrixOrigins(
                state.matrixSourceFingerprint, state.storedStandardGroups, state.storedMatrixGroups, matrixPlaced);
        }
        const saved = storage.saveGroupsToStorage({ quiet: true });
        const classSaved = autoSave();
        // En elev mere gør gruppenøglen længere, så netop her kan et fuldt
        // lager afvise gemmet (236). Så må kvitteringen ikke være grøn:
        // eleverne står kun i grupperne på skærmen. Efter en genindlæsning
        // står de uden gruppe og kan tilføjes igen herfra (eligibleStudents).
        if (saved === false) {
            storage.notifyGroupsNotSaved(
                `Tilføjet på skærmen, men grupperne kunne ikke gemmes. Browserens `
                + `lagerplads er fuld:\n${results.join('\n')}\n\nGenindlæser du siden, `
                + `står ${studentCount === 1 ? 'eleven' : 'eleverne'} uden gruppe igen. `
                + `Slet en gammel session eller klasse for at frigøre plads, og tilføj `
                + `${studentCount === 1 ? 'eleven' : 'dem'} igen.`
            );
        } else {
            // Den grønne kvittering venter på klassens gem. Afvises klassen
            // (fuldt lager), har gemmet vist den røde besked, og
            // retryFailedSave() gemmer, når læreren gør plads (524. gennemsyn).
            const text = `${LATECOMER_PLACED}${results.join('\n')}`;
            Promise.resolve(classSaved).then(res => {
                if (!(res && res.error)) window.notifySuccess?.(text);
            });
        }
    }
    // Kom ingen af de fraværende med (alle grupper låst, eleven ikke fundet),
    // står fluebenene som før (stillAway), og fortryd-billedet fra toppen
    // dækker ingen ændring. Det smides væk igen, ellers fortryder det næste
    // Ctrl+Z ingenting, og gentag-stakken er tømt uden grund (554. gennemsyn).
    if (willChangeAttendance && ![...markedPresent.values()].some(s => !s._excluded)) discardLastUndo();
    if (warnings.length > 0) window.notifyInfo?.(`${LATECOMER_BROKEN}${warnings.join('\n')}`);
    if (notes.length > 0) window.notifyInfo?.(notes.join('\n'));
    // "Kunne ikke placere X" er en fejl, ikke en oplysning: eleven står
    // stadig uden gruppe. Den skal ikke stå i samme grå toast som kvitteringen
    // for de elever, der KOM med.
    if (errors.length > 0) window.notifyError?.(errors.join('\n'));

    emit('close');
}

// Fokus ind i vinduet ved åbning, fanget mens det er åbent, og tilbage
// til den knap, der åbnede det, ved luk. Se useModalFocus.js.
const overlayRef = ref(null);
const { onBackdropClick } = useModalFocus(overlayRef, { onEscape: () => emit('close') });
</script>

<template>
  <div ref="overlayRef" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="dlg-efternoeler" @click.self="onBackdropClick">
    <div class="modal-content">
      <button class="close-btn" aria-label="Luk" @click="$emit('close')">×</button>

      <h3 id="dlg-efternoeler">Tilføj efternøler</h3>
      <!-- Kort forklaring. Linjen om fraværende, der stadig står i en gruppe,
           vises kun, når listen har sådan en elev. -->
      <p class="subtitle">
        Hver elev kommer i den gruppe, der passer bedst til aftalerne og
        reglerne. Du får besked, hvis noget ikke kan overholdes.
        <template v-if="hasReturningInGroup">
          En fraværende elev, der stadig står i en gruppe, bliver dér, medmindre
          en aftale eller en regel siger andet.
        </template>
      </p>

      <div class="student-list">
        <label
          v-for="s in eligibleStudents"
          :key="getId(s)"
          class="student-item"
          :class="{ returning: isReturning(s) }"
        >
          <input type="checkbox" :value="getId(s)" v-model="selectedStudentIds" />
          <span class="student-name">{{ getLabel(s) }}<span v-if="sameNameDetail(s)" class="name-detail"> ({{ sameNameDetail(s) }})</span></span>
          <span v-if="isReturning(s)" class="badge-returning">fraværende</span>
          <span v-else class="badge-new">ikke tildelt</span>
        </label>
      </div>

      <div class="actions">
        <button class="btn-cancel" @click="$emit('close')">Annuller</button>
        <button class="btn-confirm" @click="confirmAdd" :disabled="!chosenIds.length">
          Tilføj til gruppe
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
    position: fixed;
    inset: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 2000;
}

.modal-content {
    inline-size: 90%;
    max-inline-size: 420px;
    position: relative;
}

.close-btn {
    position: absolute;
    inset-block-start: 14px;
    inset-inline-end: 14px;
    background: none;
    border: none;
    font-size: 18px;
    cursor: pointer;
    color: var(--text-subtle);
    line-height: 1;
    padding: 2px 6px;
    border-radius: 4px;
}
.close-btn:hover { background: var(--bg-surface-hover); color: var(--text-main); }

h3 {
    margin: 0 0 6px;
    font-size: 15px;
    font-weight: 700;
    color: var(--text-main);
}

.subtitle {
    margin: 0 0 16px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--text-muted);
}

/* Listen er en række hårlinjer, og mærkerne er ren tekst i mono. */
.student-list {
    display: flex;
    flex-direction: column;
    gap: 0;
    max-block-size: 220px;
    overflow-y: auto;
    border: none;
    border-radius: 0;
    padding: 0;
    background: transparent;
    margin-block-end: 16px;
}

.student-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 2px;
    cursor: pointer;
    border-radius: 0;
    border-block-end: 1px solid var(--rule);
    font-size: 13px;
    font-weight: 500;
    color: var(--text-main);
    transition: background 0.15s;
}
.student-item:hover { background: var(--paper-2); }

.student-item input[type="checkbox"] {
    accent-color: var(--primary);
    inline-size: 15px;
    block-size: 15px;
    flex-shrink: 0;
}

.student-name { flex: 1; }
.name-detail { color: var(--text-muted); font-weight: 400; }

.badge-returning,
.badge-new {
    font: 500 10px var(--mono, 'JetBrains Mono', ui-monospace, Menlo, monospace);
    padding: 0;
    border-radius: 0;
    background: transparent;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    flex-shrink: 0;
}
.badge-returning { color: var(--color-warning); }
.badge-new { color: var(--primary); }

.actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
}

.btn-cancel,
.btn-confirm {
    block-size: 34px;
    padding: 0 16px;
    border-radius: 8px;
    border: none;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.15s;
}
.btn-cancel {
    background: var(--bg-surface);
    color: var(--text-muted);
    border: 1px solid var(--border-subtle);
}
.btn-cancel:hover { background: var(--bg-surface-hover); color: var(--text-main); }
.btn-confirm {
    background: var(--primary);
    color: var(--text-on-primary);
}
.btn-confirm:hover:not(:disabled) { opacity: 0.88; }
.btn-confirm:disabled { opacity: 0.4; cursor: not-allowed; }
</style>
