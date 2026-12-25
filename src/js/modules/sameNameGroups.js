// sameNameGroups.js: to elever med samme navn i hver sin gruppe (forslag 442).
//
// Har klassen to "Emil Hansen", står de ens på gruppekortene og på "Vis for
// klassen". Står de i hver sin gruppe, kan de to elever ikke se, hvilken
// gruppe der er deres. Importen siger det én gang (sameNameNote i
// importData.js), men ikke siden. Her regnes en stille note ud til læreren,
// som står over grupperne (hints.js).
//
// Kun navnet står i noten. Aldrig elevens andre celler (karakter, niveau),
// for skærmen kan være vendt mod klassen. Derfor ikke messageName.
//
// Fri for Vue og state, så den kan prøves uden at stille en hel klasse op.

import { sameNameKey, sameNameShown } from './cells.js';
import { memberDisplayName, memberIdStr, isMemberAbsent, isMemberGone, UNNAMED_STUDENT } from './students.js';
import { groupShortName } from './groups.js';
import { sameNamesList } from './importData.js';
import { endSentence } from './nameList.js';

/**
 * Navnene, der står i to eller flere grupper, og hvor mange elever der har dem.
 *
 * Tæller med: de fremmødte i grupperne, som på "Vis for klassen" (ClassShow.vue).
 * En fraværende eller udmeldt elev står ikke på arket, så den tvivler ingen om.
 * Står alle med navnet i samme gruppe, ved de, hvor de skal hen.
 *
 * I matrix står stamgruppen som mærkat ved navnet på kortet og ved ens navne
 * også på arket (forslag 239). Den skiller to elever ad, så i matrix tæller to
 * ens navne kun, når også mærkatet er det samme (samme stamgruppe, to
 * stamgrupper med samme emne, eller ingen stamgruppe).
 *
 * @param {object[]} groups          de viste grupper ({ members })
 * @param {object[]} data            klassens elevrækker
 * @param {string}   displayColumn   kolonnen, kortene viser navnet fra
 * @param {object}   [opts]
 * @param {Map}      [opts.byId]     _rowId → elevrække (studentById)
 * @param {Map}      [opts.origins]  _rowId → stamgruppe (kun i matrix)
 * @returns {{ key: string, shown: string, count: number }[]} i gruppernes rækkefølge
 */
export function sameNamesAcrossGroups(groups, data, displayColumn, opts = {}) {
    const { byId, origins } = opts;
    // Navnet → { shown, ids: Map(id → mærkat), places: Map(mærkat → Set(gruppe)) }
    const byKey = new Map();
    (Array.isArray(groups) ? groups : []).forEach((g, gi) => {
        for (const m of (g && g.members) || []) {
            if (isMemberAbsent(m, data, byId) || isMemberGone(m, data, byId)) continue;
            const id = memberIdStr(m);
            const name = memberDisplayName(m, data, displayColumn, byId);
            const key = sameNameKey(name);
            // "(uden navn)" er ikke et navn. unnamedStudentHint siger det selv.
            if (!id || !key || name === UNNAMED_STUDENT) continue;
            const badge = origins ? groupShortName(origins.get(id) || '') : '';
            let entry = byKey.get(key);
            if (!entry) byKey.set(key, entry = { shown: sameNameShown(name), ids: new Map(), places: new Map() });
            entry.ids.set(id, badge);
            if (!entry.places.has(badge)) entry.places.set(badge, new Set());
            entry.places.get(badge).add(gi);
        }
    });
    const out = [];
    for (const [key, e] of byKey) {
        // Med samme mærkat (uden for matrix: altid samme) i to grupper, og
        // mindst to forskellige elever bag det.
        const unclear = [...e.places].some(([badge, where]) => where.size > 1
            && [...e.ids.values()].filter(b => b === badge).length > 1);
        if (unclear) out.push({ key, shown: e.shown, count: e.ids.size });
    }
    return out;
}

const COUNT_WORDS = { 2: 'To', 3: 'Tre' };

/**
 * Noten til læreren, eller '' når ingen navne er i tvivl.
 *
 * @param {{ shown: string, count: number }[]} same  fra sameNamesAcrossGroups
 * @param {boolean} [matrix]  matrix-runden: "matrixgruppe" i stedet for "gruppe"
 */
export function sameNameGroupsText(same, matrix = false) {
    if (!Array.isArray(same) || !same.length) return '';
    const where = matrix ? 'matrixgruppe' : 'gruppe';
    const tail = `i elevlisten, fx med et forbogstav, så de kan se, hvilken ${where} der er deres.`;
    if (same.length === 1) {
        const { shown, count } = same[0];
        return `${COUNT_WORDS[count] || count} elever hedder ${endSentence(shown)} `
            + (count === 2 ? `Ret det ene navn ${tail}` : `Ret navnene ${tail}`);
    }
    return `Nogle elever har samme navn: ${sameNamesList(same)}. Ret navnene ${tail}`;
}
