// useDragDrop.js: træk-og-slip af elever mellem gruppekortene, den fælles
// tilstand og logikken bag.

import { ref, shallowRef, toRaw } from 'vue';
import { reactiveState } from '../js/modules/reactiveState.js';
import { pushUndo, attachUndoHook } from '../js/modules/state.js';
import { saveGroupsToStorage } from '../js/modules/storage.js';
import { autoSave } from '../js/modules/classActions.js';

// Trækningens tilstand: én for hele siden, delt af alle kort.
export const draggingMemberId = ref(null);
export const draggingFromGroup = ref(null);
export const isDragging = ref(false);

// Kortet, musen er over under et træk (kortets eget mærke, se useGroupDrag.js),
// ellers null. Ét fælles sted, fordi der kun er én mus. Havde hvert kort sit
// eget flag, kunne et kort blive hængende: `dragleave` sendes til den række,
// musen sidst var over, og er rækken tegnet væk i mellemtiden, når hændelsen
// aldrig op til kortet (set i Firefox, når musen er hurtig). Så stod
// pladsholderen på to kort, og efter et afbrudt træk kunne kortets elever ikke
// klikkes, før noget blev trukket hen over det igen (637. gennemsyn).
export const dragOverCard = shallowRef(null);

// Kortenes liste stopper selv sin `dragover`. Når en hændelse helt op til
// siden, er musen altså ikke over en liste, der kan tage imod.
function onDragOverPage() {
    if (dragOverCard.value === null) return;
    dragOverCard.value = null;
    swapTarget.value = null;
}

/**
 * Start en trækning. Kaldes fra GroupCards @dragstart.
 */
export function startDrag(memberId, sourceGroup) {
    // En trækning overtager: en tidligere markering ville ellers blive
    // stående med "Flyt hertil"-knapper på alle kort.
    cancelPickUp();
    draggingMemberId.value = memberId;
    draggingFromGroup.value = sourceGroup;
    isDragging.value = true;
    document.body.classList.add('is-global-dragging');
    document.addEventListener('dragover', onDragOverPage);
}

/**
 * Afslut en trækning. Kaldes fra GroupCards @dragend.
 */
export function endDrag() {
    draggingMemberId.value = null;
    draggingFromGroup.value = null;
    isDragging.value = false;
    swapTarget.value = null;
    dragOverCard.value = null;
    document.body.classList.remove('is-global-dragging');
    document.removeEventListener('dragover', onDragOverPage);
}

// ─── Byt to elever ──────────────────────────────────────────────────────────
// Et træk flytter som udgangspunkt eleven ind i en anden gruppe. Holder
// læreren den trukne elev stille over en elev i en anden gruppe et øjeblik
// (SWAP_DWELL_MS), skifter visningen til et byt: de to elever skifter gruppe.
// Trækker hun væk fra navnet igen, er det en flytning igen. useGroupDrag.js
// måler, hvor musen står. Her ligger tilstanden og selve byttet.

/** Så længe skal musen hvile over et navn, før et træk bliver til et byt. */
export const SWAP_DWELL_MS = 600;

// Eleven, den trukne elev vil bytte med: { groupName, memberId, name }.
// null = trækket er en almindelig flytning.
export const swapTarget = ref(null);

// De to elever, der lige har byttet. Deres rækker markeres et øjeblik, så
// læreren kan se begge ender af byttet, også den i gruppen, hun trak fra.
export const justSwappedIds = ref(new Set());
let justSwappedTimer = null;

export function setSwapTarget(target) {
    swapTarget.value = target;
}

export function clearSwapTarget() {
    swapTarget.value = null;
}

/**
 * Byt to elever mellem to grupper. Hver elev tager den andens plads i
 * listen, så rækkefølgen i begge grupper ellers er uændret.
 *
 * Samme låse-tjek som moveMember(): en låst gruppe hverken afgiver eller
 * modtager. Et byt inden for samme gruppe giver ingen mening (det er bare en
 * ny rækkefølge) og afvises.
 *
 * @returns {boolean} true hvis byttet skete
 */
export function swapMembers(groupA, groupB, idA, idB) {
    if (!groupA || !groupB || groupA === groupB) return false;
    if (groupA.locked || groupB.locked) return false;

    const iA = groupA.members.findIndex(m => resolveMemberId(m) === String(idA));
    const iB = groupB.members.findIndex(m => resolveMemberId(m) === String(idB));
    if (iA === -1 || iB === -1) return false;

    const memberA = groupA.members[iA];
    groupA.members[iA] = groupB.members[iB];
    groupB.members[iB] = memberA;

    saveGroupsToStorage();

    // Markeringen af de to rækker slukker af sig selv igen.
    justSwappedIds.value = new Set([String(idA), String(idB)]);
    clearTimeout(justSwappedTimer);
    justSwappedTimer = setTimeout(() => { justSwappedIds.value = new Set(); }, 1500);
    return true;
}

// ─── Markering: flyt en elev uden mus ───────────────────────────────────────
// Træk-og-slip findes ikke på touch (iPad/smartboard) og kan ikke betjenes
// fra tastaturet. Derfor kan en elev også markeres (klik/tap/Enter) og
// derefter placeres i en anden gruppe med en knap på gruppekortet.
// Tilstanden er bevidst adskilt fra draggingMemberId, så en igangværende
// trækning og en markering aldrig kan blive forvekslet.
export const pickedMemberId = ref(null);
export const pickedFromGroup = ref(null);
export const pickedMemberName = ref('');
// Hvilken klasse og hvilken visning markeringen blev sat i. Gruppenavne
// ("Group 1") og elev-id'er ("r7") går igen på tværs af klasser og visninger.
// Uden de to oplysninger ville "Flyt hertil" efter et skift slå op i det
// forkerte gruppesæt og flytte en helt anden elev.
export const pickedView = ref(null);
export const pickedClass = ref(null);

/** Den klasse, markeringen hører til. Filnavnet er klassens identitet. */
function currentClassKey() {
    return reactiveState.currentClass?.filename || null;
}

/**
 * Peger markeringen stadig på den klasse og den visning, den blev sat i?
 * Bruges både af "Flyt hertil"-knappen (så den slet ikke vises) og af
 * movePickedTo() (så en flytning aldrig kan udføres i det forkerte sæt).
 */
export function pickIsInContext() {
    if (!pickedMemberId.value) return false;
    return pickedView.value === reactiveState.activeView
        && pickedClass.value === currentClassKey();
}

/** Markér en elev (eller fortryd, hvis den samme elev markeres igen). */
export function pickUpMember(memberId, sourceGroup, displayName = '') {
    if (sourceGroup?.locked) return;
    if (pickedMemberId.value === String(memberId)
        && pickedFromGroup.value?.name === sourceGroup?.name) {
        cancelPickUp();
        return;
    }
    pickedMemberId.value = String(memberId);
    pickedFromGroup.value = sourceGroup;
    pickedMemberName.value = displayName || String(memberId);
    pickedView.value = reactiveState.activeView;
    pickedClass.value = currentClassKey();
}

/** Ryd markeringen (Escape, klik igen, eller efter en gennemført flytning). */
export function cancelPickUp() {
    pickedMemberId.value = null;
    pickedFromGroup.value = null;
    pickedMemberName.value = '';
    pickedView.value = null;
    pickedClass.value = null;
}

/**
 * Den markerede elevs kildegruppe, som den står lige nu, eller null (og
 * markeringen ryddet, hvis den ikke længere hører til skærmen).
 * Fælles for movePickedTo() og excludePicked().
 */
function pickedSourceGroup() {
    if (!pickedMemberId.value || !pickedFromGroup.value) return null;

    // Er læreren skiftet klasse eller visning, siden eleven blev markeret,
    // hører markeringen ikke til det, der står på skærmen nu. Så ryd den.
    // Ellers ville opslaget nedenfor finde en tilfældig navnefælle i det nye
    // gruppesæt og flytte den i stedet.
    if (!pickIsInContext()) { cancelPickUp(); return null; }

    // Kildegruppen slås op i den aktuelle tilstand ved navn: har en
    // regenerering udskiftet gruppelisten, mens eleven var markeret, peger
    // den gemte reference på et forladt objekt, og flytningen ville ske et
    // sted, der aldrig bliver gemt.
    const groups = reactiveState.activeView === 'matrix'
        ? (reactiveState.storedMatrixGroups || [])
        : (reactiveState.storedStandardGroups || []);
    const source = groups.find(g => g.name === pickedFromGroup.value.name);
    if (!source) { cancelPickUp(); return null; }
    return source;
}

/**
 * Flyt den markerede elev til targetGroup. Samme vej gennem moveMember() som
 * træk-og-slip, så de to betjeningsmåder ikke kan drive fra hinanden.
 * @returns {boolean} true hvis eleven blev flyttet
 */
export function movePickedTo(targetGroup, insertIndex = -1) {
    const source = pickedSourceGroup();
    if (!source) return false;

    const ok = moveMember(source, targetGroup, pickedMemberId.value, insertIndex);
    if (ok) cancelPickUp();
    return ok;
}

/**
 * Flyt ét medlem fra én gruppe til en anden.
 *
 * Én funktion for både træk-og-slip og markering. Låse-tjek, opslag og
 * indsættelse må kun findes ét sted, ellers kan de to betjeningsmåder
 * komme til at opføre sig forskelligt.
 *
 * @returns {boolean} true hvis flytningen skete
 */
export function moveMember(sourceGroup, targetGroup, memberId, insertIndex = -1) {
    if (!sourceGroup || !targetGroup) return false;
    if (sourceGroup.locked || targetGroup.locked) return false;

    // Find eleven og tag den ud af den gamle gruppe.
    const sourceIdx = sourceGroup.members.findIndex(m => resolveMemberId(m) === String(memberId));
    if (sourceIdx === -1) return false;

    const [member] = sourceGroup.members.splice(sourceIdx, 1);

    // Sæt eleven ind i den nye.
    if (insertIndex >= 0 && insertIndex < targetGroup.members.length) {
        targetGroup.members.splice(insertIndex, 0, member);
    } else {
        targetGroup.members.push(member);
    }

    // Tomme grupper bevares med vilje. Læreren kan slette dem selv med
    // knappen "Slet gruppe?", som vises, når members.length === 0.
    saveGroupsToStorage();
    return true;
}

/**
 * Håndtér et slip på en gruppes medlemsliste.
 * Flytter det trukne medlem fra kildegruppen til målgruppen på den givne plads.
 */
export function dropOnGroup(targetGroup, insertIndex = -1) {
    if (!draggingMemberId.value || !draggingFromGroup.value) return;
    // Viser kortet et byt lige nu, er det dét, læreren slipper på.
    const swap = swapTarget.value;
    if (swap && swap.groupName === targetGroup.name) {
        swapMembers(draggingFromGroup.value, targetGroup, draggingMemberId.value, swap.memberId);
        return;
    }
    moveMember(draggingFromGroup.value, targetGroup, draggingMemberId.value, insertIndex);
}

/**
 * En stamgruppe husker en elev, der er meldt fraværende med papirkurven
 * (forslag 255, Kenneth 8/12 2026). Eleven står ikke længere i gruppen, men
 * tæller med i stamgruppens fulde størrelse, når matrixen dannes, så én
 * fraværende ikke giver en matrixgruppe mindre (homeGroupAbsentCounts i
 * matrix.js). Listen ryddes ikke, når eleven kommer igen: den tæller kun,
 * mens eleven stadig er fraværende og ikke står i nogen stamgruppe.
 *
 * En elev har kun én stamgruppe. Står id'et i en ANDEN stamgruppes liste,
 * er det fra et tidligere fravær (eleven kom igen, blev sat i en ny gruppe
 * og er nu lagt i papirkurven derfra). Så ryddes det dér. Ellers stod eleven
 * i to lister, og matrixen regnede efter den første (kritisk gennemgang
 * 2.15). Også i en låst gruppe: listen er ikke medlemmer, kun en hukommelse
 * om, hvor eleven kom fra, og den gamle er forkert nu.
 */
function rememberAbsent(homeGroup, memberId) {
    const id = String(memberId);
    for (const g of reactiveState.storedStandardGroups || []) {
        if (!g || g === homeGroup || !Array.isArray(g.absentIds)) continue;
        if (g.absentIds.some(a => String(a) === id)) {
            g.absentIds = g.absentIds.filter(a => String(a) !== id);
        }
    }
    if (!Array.isArray(homeGroup.absentIds)) homeGroup.absentIds = [];
    if (!homeGroup.absentIds.includes(id)) homeGroup.absentIds.push(id);
}

function groupSet(which) {
    return which === 'matrix' ? reactiveState.storedMatrixGroups : reactiveState.storedStandardGroups;
}

// De andre medlemmers id'er i en gruppe, sorteret, som én tekst.
function othersKey(members, id) {
    return (members || []).map(m => resolveMemberId(m)).filter(m => m && m !== id).sort().join('\n');
}

// Gruppen, pladsen blev husket i, hvis den stadig står i gruppesættet.
// Først på selve objektet: "Dan grupper" laver nye grupper med de samme
// navne ("Gruppe 1"), og så skal eleven ikke ind i en af dem (372.
// gennemsyn). En omdøbt gruppe er stadig samme objekt. Ellers samme navn OG
// de samme andre elever som ved papirkurven: en sletning i elevlisten
// erstatter gruppen med en kopi, hvor den slettede står som spøgelse med
// samme id (ghostRemovedStudents), og det er stadig lærerens gruppe.
function placeGroup(p, id) {
    const set = groupSet(p.set);
    if (!Array.isArray(set)) return null;
    const g = set.find(x => x && toRaw(x) === p.group)
        || set.find(x => x && x.name === p.name && othersKey(x.members, id) === p.others);
    return g && Array.isArray(g.members) ? g : null;
}

// Det, der huskes om én plads (se restorePlaces).
function rememberPlace(set, group, index, id) {
    return {
        set,
        group: toRaw(group),
        name: group.name,
        others: othersKey(group.members, id),
        index,
        member: group.members[index],
    };
}

/**
 * Fortryd af papirkurven: læg eleven tilbage på pladsen i hver gruppe, eleven
 * sad i (kritisk gennemgang 2.12). Kun når gruppen stadig findes (samme
 * gruppe, se placeGroup), ikke er låst, og eleven ikke allerede sidder i det
 * gruppesæt. Er grupperne dannet på ny siden, står eleven som før uden gruppe.
 */
function restorePlaces(places, id) {
    let changed = false;
    for (const p of places) {
        const set = groupSet(p.set);
        if (!Array.isArray(set)) continue;
        if (set.some(g => Array.isArray(g?.members) && g.members.some(m => resolveMemberId(m) === id))) continue;
        const g = placeGroup(p, id);
        if (!g || g.locked) continue;
        const member = (p.member && typeof p.member === 'object') ? { ...p.member } : p.member;
        g.members.splice(Math.min(p.index, g.members.length), 0, member);
        if (p.set === 'standard' && Array.isArray(g.absentIds)) {
            g.absentIds = g.absentIds.filter(a => String(a) !== id);
        }
        changed = true;
    }
    if (changed) saveGroupsToStorage();
}

/** Gentag af papirkurven: tag eleven ud af pladserne igen. */
function removeFromPlaces(places, id) {
    let changed = false;
    for (const p of places) {
        const g = placeGroup(p, id);
        if (!g || g.locked) continue;
        const i = g.members.findIndex(m => resolveMemberId(m) === id);
        if (i === -1) continue;
        g.members.splice(i, 1);
        if (p.set === 'standard') rememberAbsent(g, id);
        changed = true;
    }
    if (changed) saveGroupsToStorage();
}

/**
 * Meld én elev fraværende og tag eleven ud af grupperne.
 *
 * Én funktion for både papirkurven og markeringen, af samme grund som
 * moveMember(): låse-tjekket, oprydningen i det andet gruppesæt og
 * `_excluded` må kun findes ét sted, ellers kan de to betjeningsmåder komme
 * til at gøre hver sit.
 *
 * `confirmText`: den grønne kvittering. Den vises først, når både grupperne
 * og klassen er gemt. Var lageret fuldt, har gemmet selv vist den røde
 * besked, og en grøn "meldt fraværende" under den ville love noget, der var
 * væk efter en genindlæsning (526. gennemsyn, samme regel som
 * saveAndConfirm i classActions.js). Papirkurven sender ingen kvittering.
 *
 * @returns {boolean} true hvis eleven blev meldt fraværende
 */
export function excludeMember(sourceGroup, memberId, idColumn, confirmText) {
    if (!sourceGroup || !memberId) return false;
    if (sourceGroup.locked) return false;

    // Hvor eleven sad, så fortryd kan lægge eleven tilbage (fund 2.12).
    const places = [];
    const sourceSet = reactiveState.activeView === 'matrix' ? 'matrix' : 'standard';

    // Tag eleven ud af kildegruppen.
    const idx = sourceGroup.members.findIndex(m => resolveMemberId(m) === String(memberId));
    if (idx > -1) {
        places.push(rememberPlace(sourceSet, sourceGroup, idx, String(memberId)));
        sourceGroup.members.splice(idx, 1);
        if (reactiveState.activeView !== 'matrix') rememberAbsent(sourceGroup, memberId);
    }

    // Markér eleven som fraværende i klassens data.
    //
    // Fortryd-stakken skal med: `_excluded` er elevdata, og fortryd-stakken
    // i elevlisten gemmer netop elevrækkerne. Uden et snapshot springer
    // stakken en handling over, og så fortryder ét Ctrl+Z to ting. Med
    // snapshottet tager det første Ctrl+Z præcis papirkurven.
    //
    // Kun når fluebenet faktisk vender: en elev, der allerede er fraværende,
    // kan stadig sidde i en gruppe (fraværende medlemmer bliver stående), og
    // et snapshot uden en ændring ville bare skubbe en rigtig ændring ud af
    // de 50 pladser.
    if (reactiveState.currentClass && idColumn) {
        const student = reactiveState.currentClass.data.find(
            s => String(s[idColumn]) === String(memberId)
        );
        if (student && !student._excluded) {
            pushUndo();
            student._excluded = true;
            // Fortryd giver også pladsen i gruppen tilbage. `places` fyldes
            // færdigt nedenfor (det andet gruppesæt), før trinnet kan fortrydes.
            attachUndoHook({
                afterUndo: () => restorePlaces(places, String(memberId)),
                afterRedo: () => removeFromPlaces(places, String(memberId)),
            });
        }
    }

    // Og ud af det andet gruppesæt (stam/matrix).
    const otherGroups = reactiveState.activeView === 'matrix'
        ? reactiveState.storedStandardGroups
        : reactiveState.storedMatrixGroups;

    if (otherGroups) {
        otherGroups.forEach(g => {
            // Samme låse-tjek som sourceGroup ovenfor, så en låst gruppe i den
            // anden visning ikke stille mister eleven.
            if (g.locked) return;
            const i = g.members.findIndex(m => resolveMemberId(m) === String(memberId));
            if (i > -1) {
                places.push(rememberPlace(sourceSet === 'matrix' ? 'standard' : 'matrix', g, i, String(memberId)));
                g.members.splice(i, 1);
                if (reactiveState.activeView === 'matrix') rememberAbsent(g, memberId);
            }
        });
    }

    const groupsSaved = saveGroupsToStorage();
    const classSaved = autoSave(); // Gem `_excluded` i klassefilen
    if (confirmText) {
        Promise.resolve(classSaved).then(res => {
            if (groupsSaved === false || (res && res.error)) return;
            window.notifySuccess?.(confirmText);
        });
    }
    return true;
}

/**
 * Slip på papirkurven: meld den trukne elev fraværende.
 */
export function dropOnTrash(idColumn) {
    cancelPickUp();
    if (!draggingMemberId.value || !draggingFromGroup.value) return;
    excludeMember(draggingFromGroup.value, draggingMemberId.value, idColumn);
    // Trækket er slut her, ligesom i gruppekortets onDrop. Rækken, trækket
    // startede fra, forsvinder i selve slippet, og en browser sender ikke
    // altid `dragend` til en række, der ikke længere står på siden. Uden
    // oprydningen bliver papirkurven ved med at lyse rødt.
    endDrag();
}

/**
 * Meld den markerede elev fraværende: papirkurven uden mus.
 *
 * Papirkurven er kun en slip-zone og kan hverken tappes på en iPad eller nås
 * fra tastaturet.
 *
 * Samme to værn som movePickedTo(): markeringen skal stadig høre til den
 * klasse og den visning, den blev sat i, og kildegruppen slås op i den
 * aktuelle tilstand ved navn, så en regenerering undervejs ikke får koden til
 * at rette i et forladt objekt, der aldrig bliver gemt.
 *
 * @param {string} [confirmText] grøn kvittering, når alt er gemt (se excludeMember)
 * @returns {boolean} true hvis eleven blev meldt fraværende
 */
export function excludePicked(idColumn, confirmText) {
    const source = pickedSourceGroup();
    if (!source) return false;

    const memberId = pickedMemberId.value;
    const ok = excludeMember(source, memberId, idColumn, confirmText);
    if (ok) cancelPickUp();
    return ok;
}

/**
 * Udregn indsætningspladsen ud fra Y-koordinaten i en beholder.
 *
 * Svaret er en plads i listen uden den trukne elev: den samme plads, som
 * moveMember() sætter eleven ind på, efter at den er taget ud. `skipId` er
 * den trukne elevs id. Står eleven i den liste, der måles på (læreren flytter
 * rundt inden for sit eget kort), tæller rækken ikke med. Så lander eleven
 * dér, hvor pladsholderen viste.
 */
export function getInsertIndex(containerEl, clientY, skipId = null) {
    // Pladsholderen selv holdes ude af udregningen. Ellers flytter
    // dens tilstedeværelse listen og skaber en feedback-løkke (rystelser).
    // Rækker på vej ud (list-leave-active) har display: none og ingen plads.
    const children = [...containerEl.querySelectorAll('li:not(.placeholder-item):not(.list-leave-active)')]
        .filter(el => skipId === null || el.dataset.id !== String(skipId));

    let insertIndex = children.length; // ellers sidst

    for (let i = 0; i < children.length; i++) {
        const box = children[i].getBoundingClientRect();
        // Almindeligt midtpunkts-tjek (50 %).
        // Fordi den flyttende pladsholder holdes ude, bytter de andre elever
        // plads rent omkring markøren uden at "se" hullet.
        const offset = clientY - box.top - (box.height / 2);
        if (offset < 0) {
            insertIndex = i;
            break;
        }
    }
    return insertIndex;
}

/**
 * Elevens id som tekst, uanset om medlemmet er en tekst eller et objekt.
 * GroupCard bruger den samme, så kortets data-id og trækkets opslag er enige.
 * (Ikke det samme som utils.memberIdStr: den bruger ?? og trim.)
 */
export function resolveMemberId(m) {
    if (typeof m === 'object' && m !== null) {
        return String(m.id || m.name || '');
    }
    return String(m);
}
