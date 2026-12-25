// placementContext.js: det, "Tilføj efternøler" (LatecomerModal.vue) og "Opløs
// gruppen" (dissolveGroup.js) har til fælles, når en elev skal sættes i en gruppe,
// der allerede er dannet: sammenhængen til placement.js og advarslerne, når
// noget må brydes. Selve reglerne bor i placement.js.

import { state } from './state.js';
import * as storage from './storage.js';
import { mergeTogether } from './together.js';
import { matrixSourceById } from './matrix.js';
import { messageName } from './lookups.js';
import { namesText } from './recipe.js';
import { ROW_ID, memberIdStr } from './students.js';
import { placementRules, conflictReason, separationConflictIds, brokenSeparateRules, brokenSplitRule, partnersInGroup } from './placement.js';

// Medlemmer bæres ALTID rundt som `_rowId`, og det er dét, `state.idColumn` er
// (se state.js).
const idColumn = () => state.idColumn || ROW_ID;

// "4 elever, én elev ekstra" giver højst 5; "én elev mindre" højst 4.
// Null ved "antal grupper", hvor opskriften ikke siger noget om størrelsen.
function recipeMaxGroupSize(settings, mode) {
    if (mode === 'number') return null;
    const target = parseInt(settings?.groupTarget, 10);
    if (!(target >= 1)) return null;
    return settings?.groupMod === '-' ? target : target + 1;
}

/**
 * Sammenhængen til placement.js. Emner gælder kun i den almindelige visning
 * (matrixgrupper har ingen emner).
 *
 * `togetherComponents`: aftalen er et krav i motoren, så en elev, der kommer
 * tilbage, må ikke sættes væk fra dem, hun har en aftale med.
 * `sourceById`: i matrix-visningen bygger motoren en HÅRD Fordel-regel på
 * stamgruppen. Den står ikke i lærerens regelliste, så uden kilde-kortet her
 * kunne én efternøler ødelægge én-pr.-stamgruppe-fordelingen, som er hele
 * matrixens formål.
 *
 * @param {boolean} matrix   hvilket sæt der placeres i. Som regel visningen, men
 *   en elev sat i en stamgruppe placeres også i matrixen, og så bygges
 *   sammenhængen for matrixen
 * @param {Array} [homeSets] stamgrupperne, kilden kommer fra (som standard de
 *   gemte; efter en placering dem, eleven lige er sat i)
 */
export function placementCtx(matrix, homeSets = state.storedStandardGroups) {
    const cls = state.currentClass;
    const repType = (cls.matrixSettings || {}).matrixRepresentationType || 'topic';
    return {
        idCol: idColumn(),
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

const labelOf = (student) => messageName(memberIdStr(student?.[ROW_ID]));

/**
 * Hvad må brydes, når eleven sættes i `target`, og hvad har afgjort det?
 * Måles, FØR eleven sættes ind.
 *
 * `free`: intet brydes, så reparationsrunden må flytte eleven bagefter.
 * `named`: dem, en advarsel nævner. De må ikke flyttes, for så passer den ikke.
 */
export function placementConflicts(student, groups, target, ctx) {
    const conflictIds = separationConflictIds(student, target, ctx);
    const brokenRules = brokenSeparateRules(student, target, ctx);
    const brokenSplit = brokenSplitRule(student, target, ctx);
    const reasons = {
        avoid: conflictIds.length
            ? conflictReason(student, groups, ctx, g => separationConflictIds(student, g, ctx).length > 0) : null,
        split: !brokenSplit ? null
            : (partnersInGroup(student, target, ctx).length > 0
                || conflictReason(student, groups, ctx, g => !!brokenSplitRule(student, g, ctx)) === 'agreement') ? 'agreement'
                : brokenSplit.mixed ? 'mixed' : null,
        rules: brokenRules.map(({ column, strict }) => conflictReason(student, groups, ctx,
            g => brokenSeparateRules(student, g, ctx).some(b => b.column === column && b.strict === strict))),
    };
    return {
        conflictIds, brokenRules, brokenSplit, reasons,
        free: !conflictIds.length && !brokenRules.length && !brokenSplit,
        named: [...conflictIds, ...brokenRules.flatMap(b => b.ids), ...(brokenSplit ? brokenSplit.ids : [])]
            .map(id => String(id).trim()),
    };
}

// Hvorfor kunne en undgåelse eller en Adskil ikke holdes? Slutningen på
// advarslen, ud fra `reason` fra conflictReason i placement.js.
function reasonText(reason) {
    if (reason === 'agreement') return 'En "Skal sammen"-aftale vejer tungere og har trukket eleven derhen.';
    if (reason === 'mixed') return 'Gruppen var blandet i forvejen.';
    return 'Der var ingen bedre plads.';
}

/**
 * Advarslerne om det, der måtte brydes: en undgåelse, Opdel og hver Adskil.
 *
 * Opdel sker kun, når en aftale trækker eleven over, eller når alle grupper på
 * elevens eget hold er låst. Motoren bryder aldrig Opdel, så det må ikke ske i
 * stilhed.
 *
 * @param {string} where  gruppens navn, evt. "matrixgruppe Gruppe 2"
 * @param {string} inView fx " i Stamgrupperne", når læreren står i den anden visning
 */
export function conflictWarnings(student, where, { conflictIds, brokenRules, brokenSplit, reasons }, inView = '') {
    const together = (ids) => `${labelOf(student)} er sat sammen med ${namesText(ids.map(id => messageName(id)))} i ${where}, `;
    const tail = `Byt manuelt${inView}, hvis det er et problem.`;
    const out = [];
    if (conflictIds.length) {
        out.push(`${together(conflictIds)}selvom de helst skal undgå hinanden. ${reasonText(reasons.avoid)} ${tail}`);
    }
    if (brokenSplit) {
        out.push(`${together(brokenSplit.ids)}selvom "Opdel" på "${brokenSplit.column}" `
            + `skal holde dem i hver sin gruppe. ${reasonText(reasons.split)} ${tail}`);
    }
    brokenRules.forEach(({ column, strict, ids }, i) => {
        out.push(`${together(ids)}selvom "${strict ? 'Adskil altid' : 'Adskil'}" på "${column}" skal holde dem `
            + `fra hinanden. ${reasonText(reasons.rules[i])} ${tail}`);
    });
    return out;
}

/** Advarslen, når en elev står alene med sin værdi trods "Klyng" (aloneInClusterRules). */
export function clusterWarning(student, where, column, value, inView = '') {
    return `${labelOf(student)} er den eneste med "${value}" i ${where}, selvom `
        + `"Klyng" på "${column}" skal samle elever med samme værdi. Grupperne med "${value}" var fulde efter opskriften, eller emnerne eller en aftale pegede et andet sted. `
        + `Byt manuelt${inView}, hvis det er et problem.`;
}
