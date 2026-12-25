// dissolveGroup.js: "Opløs gruppen" på gruppekortet (gennemgang 3, Kenneths ja
// 22/12 2026). Er flere væk i en gruppe, står en eller to elever tilbage. Knappen
// fordeler dem på de andre grupper med de samme regler som "Tilføj efternøler"
// (placement.js) og kan fortrydes i beskeden.

import { state } from './state.js';
import * as storage from './storage.js';
import { autoSave } from './classActions.js';
import { cancelPickUp } from '../../composables/useDragDrop.js';
import { groupDisplayName, LATECOMER_BROKEN, DISSOLVED } from './groups.js';
import { studentById, messageName } from './lookups.js';
import { memberIdStr, memberDisplayName, ghostRemovedMembers } from './students.js';
import { mergeTogether } from './together.js';
import { findTopicIndex, eqTopic } from './topics.js';
import { groupTopic } from './groupTopic.js';
import { namesText } from './recipe.js';
import { notificationState, notificationActions } from './notificationState.js';
import { findBestGroup, placementOrder, settlePlacements, aloneInClusterRules, partnersOutside } from './placement.js';
import { placementCtx, placementConflicts, conflictWarnings, clusterWarning } from './placementContext.js';

// Flere end to er stadig en gruppe, der kan arbejde.
const MAX_LEFT = 2;

const groupsOf = (isMatrix) => (isMatrix ? state.storedMatrixGroups : state.storedStandardGroups);
function setGroups(isMatrix, groups) {
    if (isMatrix) state.storedMatrixGroups = groups;
    else state.storedStandardGroups = groups;
}

const isPresent = (m, byId) => {
    const row = byId.get(memberIdStr(m));
    return !!row && !row._excluded;
};
const presentIn = (group, byId) => (group.members || []).filter(m => isPresent(m, byId));

// De grupper, eleverne kan komme over i. En gruppe uden nogen til stede er med
// vilje ikke med: dér ville eleven sidde alene igen.
const targetsFor = (group, groups, byId) => groups.filter(g => g.name !== group.name && presentIn(g, byId).length > 0);

/**
 * Skal kortet tilbyde "Opløs gruppen"?
 *
 * Kun når en eller to er til stede, og nogen mangler: en fraværende eller slettet
 * elev på kortet, eller en, stamgruppen husker fra papirkurven (absentIds). En
 * matrixgruppe husker ingen fra papirkurven, så dér tæller det også, at gruppen er
 * mindst to elever mindre end den største. I stamgrupperne gør det ikke: Opdel
 * kan give en lille gruppe med vilje.
 */
export function canDissolve(group, groups, isMatrix, byId) {
    if (!group || group.locked || !Array.isArray(groups)) return false;
    const left = presentIn(group, byId).length;
    if (left < 1 || left > MAX_LEFT) return false;
    const targets = targetsFor(group, groups, byId);
    if (!targets.some(g => !g.locked)) return false;
    if (group.members.length > left) return true;
    if (isMatrix) return Math.max(...targets.map(g => presentIn(g, byId).length)) >= left + 2;
    const seated = new Set(groups.flatMap(g => (g.members || []).map(memberIdStr)));
    return (Array.isArray(group.absentIds) ? group.absentIds : [])
        .some(id => byId.get(memberIdStr(id))?._excluded && !seated.has(memberIdStr(id)));
}

// Grupperne, som de står nu: navn, lås og elever i kortenes rækkefølge.
// Er det ens, kan "Fortryd" lægge det gamle tilbage uden at røre noget nyere.
const printOf = (groups) => JSON.stringify((groups || []).map(g => [g.name, !!g.locked, (g.members || []).map(memberIdStr)]));

/**
 * Opløs gruppen: fordel dem, der er til stede, på de andre grupper, og fjern
 * gruppen. De fraværende i den står bagefter uden gruppe og kan sættes ind med
 * "Tilføj efternøler", når de kommer. Grupperne får ikke nye numre: de andre
 * har allerede sat sig.
 */
export function dissolveGroup(groupName, isMatrix = state.activeView === 'matrix') {
    const groups = groupsOf(isMatrix);
    const byId = studentById.value;
    const at = (groups || []).findIndex(g => g.name === groupName);
    if (at === -1 || !canDissolve(groups[at], groups, isMatrix, byId)) return;
    cancelPickUp();

    const group = groups[at];
    const prefix = isMatrix ? 'M_' : 'S_';
    const topic = groupTopic(group, prefix);
    const before = groups.map(g => ({ name: g.name, members: [...g.members] }));
    const left = presentIn(group, byId).map(memberIdStr);
    const absent = group.members.map(memberIdStr).filter(id => byId.get(id)?._excluded);

    // Alle tages ud af gruppen, før den første placeres. De andre, der venter, er
    // `waiting`, så to med en "Skal sammen"-aftale følges ad.
    const rest = groups.filter(g => g !== group);
    const targets = targetsFor(group, groups, byId);
    const baseCtx = placementCtx(isMatrix);
    const order = placementOrder(left, rest, isMatrix ? [] : mergeTogether(state.currentClass.togetherGroups || []));
    const moves = [];
    const named = new Set();
    order.forEach((id, i) => {
        const student = byId.get(id);
        const ctx = { ...baseCtx, pending: order.length - i - 1, waiting: order.slice(i + 1) };
        const target = findBestGroup(student, targets, ctx);
        const conflicts = placementConflicts(student, targets, target, ctx);
        target.members.push(id);
        conflicts.named.forEach(n => named.add(n));
        moves.push({ student, id, group: target, conflicts });
    });
    // Lige store grupper og reparationsrunden for Klyng, som i "Tilføj
    // efternøler". `targets` og ikke `rest`: ingen må flyttes til en gruppe,
    // hvor ingen er til stede.
    const free = moves.filter(m => m.conflicts.free && !named.has(m.id));
    if (free.length) settlePlacements(free, targets, baseCtx);

    const warnings = [];
    for (const { student, id, group: target, conflicts } of moves) {
        const where = groupDisplayName(target.name);
        warnings.push(...conflictWarnings(student, where, conflicts));
        const seated = new Set(rest.flatMap(g => g.members.map(memberIdStr)));
        const partners = partnersOutside(student, target, baseCtx).filter(p => seated.has(p));
        if (partners.length) {
            warnings.push(`${messageName(id)} skulle sammen med ${namesText(partners.map(p => messageName(p)))}, `
                + `men er sat i ${where}. De sidder i en anden (eller låst) gruppe. Flyt manuelt, eller dan stamgrupper igen.`);
        }
        aloneInClusterRules(student, target, baseCtx).forEach(({ column, value }) => {
            warnings.push(clusterWarning(student, where, column, value));
        });
    }

    setGroups(isMatrix, rest);
    storage.saveTopic(group.name, null, prefix);
    const saved = storage.saveGroupsToStorage({ quiet: true });
    autoSave();

    const name = groupDisplayName(group.name);
    const lines = moves.map(m => `${messageName(m.id)} → ${groupDisplayName(m.group.name)}`);
    if (absent.length) {
        lines.push(`${namesText(absent.map(id => messageName(id)))} er væk og står nu uden gruppe. `
            + `Brug "Tilføj efternøler", når ${absent.length === 1 ? 'eleven' : 'de'} kommer.`);
    }
    if (topic && !rest.some(g => eqTopic(groupTopic(g, prefix), topic))) {
        lines.push(`Emnet "${topic}" har nu ingen gruppe.`);
    }
    const warning = warnings.length ? `${LATECOMER_BROKEN}${warnings.join('\n')}` : '';
    const undo = {
        filename: state.currentClass.filename, isMatrix, at, group, topic, before, warning,
        // Rækkerne, som de var. Meldes en elev ud, før læreren fortryder, står
        // navnet på en, der var væk, ingen andre steder.
        rows: before.flatMap(g => g.members).map(m => byId.get(memberIdStr(m))).filter(Boolean),
        print: printOf(rest),
    };
    const text = `${name} ${DISSOLVED}${lines.join('\n')}`;
    window.notify?.(text, 'success', Math.max(15000, text.length * 60), { label: 'Fortryd', run: () => undoDissolve(undo) });
    if (warning) window.notifyInfo?.(warning);
    if (saved === false) {
        storage.notifyGroupsNotSaved(`${name} er opløst på skærmen, men grupperne kunne ikke gemmes, fordi browserens `
            + 'lagerplads er fuld. Genindlæser du siden, står gruppen der igen. '
            + 'Slet en gammel session eller klasse for at frigøre plads.');
    }
}

/** Fortryd: gruppen tilbage på sin plads, og eleverne tilbage i den. */
function undoDissolve({ filename, isMatrix, at, group, topic, before, warning, rows, print }) {
    const name = groupDisplayName(group.name);
    const groups = groupsOf(isMatrix);
    if (state.currentClass?.filename !== filename) {
        window.notifyInfo?.(`${name} kan kun lægges tilbage i den klasse, den blev opløst i.`);
        return;
    }
    if (printOf(groups) !== print) {
        window.notifyInfo?.(`Grupperne er ændret siden, så ${name} kan ikke lægges tilbage. Flyt eleverne i hånden.`);
        return;
    }
    cancelPickUp();
    const membersOf = new Map(before.map(g => [g.name, g.members]));
    for (const g of groups) g.members = [...membersOf.get(g.name)];
    group.members = [...membersOf.get(group.name)];
    // Er emnet fjernet fra klassens emner imens, kommer gruppen tilbage uden.
    const topics = isMatrix ? [] : (state.currentClass.topics || []);
    group.topic = topic && (!topics.length || findTopicIndex(topics, topic) !== -1) ? topic : null;
    // En elev meldt ud med "Erstat elevlisten" imens står på kortet med navn og
    // spøgelses-mærke, som hvis gruppen aldrig var opløst (ghostRemovedStudents).
    // `before` har kun id'et, og uden dette stod der "(uden navn)".
    const gone = new Map(rows.map(row => memberIdStr(row._rowId)).filter(id => !studentById.value.has(id))
        .map(id => [id, memberDisplayName(id, rows, state.displayColumn)]));
    setGroups(isMatrix, ghostRemovedMembers([...groups.slice(0, at), group, ...groups.slice(at)], gone).groups);
    storage.saveTopic(group.name, group.topic, isMatrix ? 'M_' : 'S_');
    const saved = storage.saveGroupsToStorage();
    autoSave();
    // Advarslerne handlede om pladserne, eleverne lige er taget fra.
    if (warning) {
        for (const n of [...notificationState.notifications]) {
            if (n.type === 'info' && n.message === warning) notificationActions.remove(n.id);
        }
    }
    if (saved !== false) window.notifySuccess?.(`${name} er tilbage.`);
}
