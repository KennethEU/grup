// lookups.js: de opslagskort, gruppekortene tegner ud fra.
//
// Et gruppemedlem bæres rundt som `_rowId`, og alt, hvad der står på kortet
// (navn, fravær, regel-tags, oprindelse i stamgruppen), kræver et opslag i
// elevlisten. Med kortene her er det ét Map-opslag i stedet for en
// gennemløbning af hele listen pr. elev. Med 300 elever og 75 kort tager en
// gentegning få ms i stedet for omkring 50.
//
// De er `computed`: Vue genberegner dem kun, når det, de læser, ændrer sig,
// og alle kortene deler samme resultat. Et kort afhænger så kun af sine egne
// elevers rækker.
//
// Ligger for sig selv (ikke i students.js), fordi hjælperne dér med vilje er
// fri for Vue og state. Så kan classStore.js bruge dem uden cirkulære imports.

import { computed } from 'vue';
import { state } from './state.js';
import { buildStudentIndex, memberIdStr } from './students.js';
import { brokenSeparations } from './groups.js';
import { getTopic } from './storage.js';

/** _rowId → elevrække for den klasse, der er åben. */
export const studentById = computed(() => buildStudentIndex(state.currentClass?.data));

/**
 * _rowId → hvad eleven skal have stemplet som oprindelse i Matrix-visningen:
 * stamgruppens emne, ellers dens navn.
 *
 * BEMÆRK `const topic = sg.topic`: den læses ubetinget, også når emne-kortet i
 * lageret allerede svarede. Vue husker kun de felter, der faktisk blev læst,
 * og alle veje, der ændrer et emne (emne-bytte, generering, historik,
 * gendannelse), sætter `g.topic` på de gemte grupper. Læses den kun i
 * else-grenen, opdager kortet ikke ændringen, og badget viser det gamle emne.
 */
export const homeGroupOriginById = computed(() => {
    const map = new Map();
    for (const sg of state.storedStandardGroups || []) {
        if (!sg) continue;
        const topic = sg.topic;
        const stored = getTopic(sg.name, 'S_');
        const origin = (stored && stored.trim()) ? stored.trim()
            : (topic && String(topic).trim()) ? String(topic).trim()
                : sg.name;
        for (const m of sg.members || []) {
            const id = memberIdStr(m);
            // Står en elev i to stamgrupper, vinder den første.
            if (id && !map.has(id)) map.set(id, origin);
        }
    }
    return map;
});

/**
 * De elever, der lige nu sidder sammen med én, de skulle undgå, som
 * `_rowId`, delt op efter visning.
 *
 * Et sæt og ikke et tjek pr. elev: et tjek pr. elev ville løbe hele
 * undgåelses-listen igennem for hver elev. Sættet bygges én gang og deles af
 * alle kortene, som `studentById` ovenfor.
 *
 * Begge visninger regnes ud, ikke bare den aktive: kortene kender selv deres
 * `variant`, og så kan et matrixkort ikke komme til at læse stamgruppernes
 * svar (eller omvendt) i det øjeblik visningen skifter.
 */
export const avoidConflictIds = computed(() => {
    const cls = state.currentClass;
    const empty = { standard: new Set(), matrix: new Set() };
    if (!cls || !Array.isArray(cls.separations) || cls.separations.length === 0) return empty;

    const byId = studentById.value;
    const collect = (groups) => {
        const out = new Set();
        for (const breach of brokenSeparations(groups, cls.separations, byId)) {
            for (const id of breach.ids) out.add(id);
        }
        return out;
    };
    return {
        standard: collect(state.storedStandardGroups),
        matrix: collect(state.storedMatrixGroups),
    };
});
