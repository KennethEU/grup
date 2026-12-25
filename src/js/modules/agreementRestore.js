/**
 * Læg fjernede aftaler tilbage ("Fortryd" i beskeden efter et kryds i
 * aftalevinduet, 362. gennemsyn).
 *
 * Fortryd-stakken (Ctrl+Z) gemmer kun elevrækkerne. Aftalerne ("Skal
 * sammen", "Gerne med én af" og "Undgå hinanden") står i klassens egne
 * lister, så et fejlklik på krydset kostede en aftale, læreren måtte huske
 * og lave igen. Det samme med "Fjern de aftaler, der ikke gælder længere".
 *
 * Lægges kun tilbage, når det stadig giver mening:
 * - samme klasse er åben (`filename`). Ellers kunne en anden klasse arve
 *   aftaler med elev-id'er, den ikke har;
 * - en aftale med de samme elever står der ikke allerede (fx lavet igen i
 *   hånden imens, måske i en anden rækkefølge efter en flytning i listen).
 *   Den springes over, så der ikke står to ens. I "Gerne med én af" skal
 *   hovedpersonen også være den samme;
 * - aftalen strider ikke mod en anden aftale, der er lavet imens (fx "Skal
 *   sammen" fjernet, "Undgå hinanden" lavet for de samme to, og så Fortryd).
 *   Samme tjek som når aftalen laves (handleTogetherAction,
 *   handleSeparateAction og handlePreferAction i classActions.js). Ellers
 *   kunne Fortryd gemme to aftaler, som de vinduer aldrig ville gemme.
 *
 * Aftalerne sættes ind på deres gamle pladser, så listen ser ud, som før
 * krydset. Er listen blevet kortere imens, kommer de sidst.
 */

import { togetherComponents, togetherConflict } from './together.js';

const idList = (entry) => (Array.isArray(entry?.ids) ? entry.ids : []).map(id => String(id ?? '').trim());

/**
 * Strider `entry` mod klassens andre aftaler, hvis den lægges i `listKey`?
 * Fraværende tæller med, som når aftalen laves: aftalerne skal holde i morgen.
 */
function conflicts(cls, listKey, entry) {
    const all = (Array.isArray(cls.data) ? cls.data : []).map(s => ({ ...s, _excluded: false }));
    const separations = Array.isArray(cls.separations) ? cls.separations : [];
    const together = Array.isArray(cls.togetherGroups) ? cls.togetherGroups : [];
    if (listKey === 'togetherGroups') {
        return !!togetherConflict(togetherComponents([...together, entry], all), separations);
    }
    if (listKey === 'separations') {
        // Kun Skal sammen, som handleSeparateAction: en undgåelse må gerne
        // ramme en "Gerne med én af", for undgåelsen vejer tungere og vinder.
        return together.length > 0 && !!togetherConflict(togetherComponents(together, all), [entry]);
    }
    if (listKey === 'preferGroups') return preferAvoids([entry], separations);
    return false;
}

// Har en "Gerne med én af" en makker, hovedpersonen skal undgå?
function preferAvoids(preferGroups, separations) {
    for (const pref of preferGroups) {
        const [main, ...partners] = idList(pref);
        if (!main) continue;
        for (const sep of separations) {
            const ids = idList(sep);
            if (ids.includes(main) && partners.some(p => ids.includes(p))) return true;
        }
    }
    return false;
}

/**
 * Elevernes id'er som én nøgle, ligeglad med rækkefølgen, som dublet-tjekket
 * når aftalen laves (handleTogetherAction og handlePreferAction i
 * classActions.js). Id'erne gemmes i elevlistens rækkefølge, så en aftale,
 * der er lavet igen efter en flytning i listen, kan stå med en anden orden.
 * "Gerne med én af": hovedpersonen står først og tæller for sig, makkerne
 * sorteres.
 */
function idsKey(listKey, entry) {
    const ids = idList(entry);
    if (listKey === 'preferGroups') return [ids[0] ?? '', ...ids.slice(1).sort()].join('\u0000');
    return [...ids].sort().join('\u0000');
}

/**
 * Det, "Fortryd" skal huske om en aftale, der lige er taget ud af listen.
 *
 * En undgåelse må gerne laves oven i en "Gerne med én af" (undgåelsen vinder),
 * så de to kan stå i klassen samtidig. Fjernes "Gerne med én af" så ved en
 * fejl, er striden ikke lavet imens, og Fortryd skal give listen, som den var.
 * Før blev aftalen væk, og beskeden gav en aftale "lavet imens" skylden
 * (626. gennemsyn).
 */
export function removedAgreement(cls, listKey, index, entry) {
    return { index, entry, clashed: conflicts(cls, listKey, entry) };
}

/**
 * @param {object} cls       den åbne klasse (`state.currentClass`)
 * @param {string} filename  klassen, aftalerne blev fjernet fra
 * @param {string} listKey   'togetherGroups', 'preferGroups' eller 'separations'
 * @param {Array<{index:number, entry:object}>} removed  de fjernede, med
 *        deres plads i listen FØR fjernelsen. `clashed`: aftalen stred
 *        allerede mod en anden, da den blev fjernet (se removedAgreement)
 * @returns {{status:'restored'|'already'|'conflict'|'other-class', count:number, conflicts:number}}
 */
export function restoreRemovedAgreements(cls, filename, listKey, removed) {
    if (!cls || cls.filename !== filename) return { status: 'other-class', count: 0, conflicts: 0 };
    if (!Array.isArray(cls[listKey])) cls[listKey] = [];
    const list = cls[listKey];
    const present = new Set(list.map(e => idsKey(listKey, e)));
    // Stigende plads: hver aftale sættes ind, hvor den stod, og de næste
    // pladser passer, fordi de mindre allerede er sat ind igen.
    const ordered = [...(removed || [])].sort((a, b) => a.index - b.index);
    let count = 0;
    let clashes = 0;
    for (const { index, entry, clashed } of ordered) {
        const key = idsKey(listKey, entry);
        if (present.has(key)) continue;
        if (!clashed && conflicts(cls, listKey, entry)) { clashes++; continue; }
        present.add(key);
        // En kopi: beskeden holder på originalen, og et nyt klik på
        // "Fortryd" (fx efter en dublet-besked) må ikke dele objekt med listen.
        const copy = JSON.parse(JSON.stringify(entry));
        list.splice(Math.min(Math.max(0, index), list.length), 0, copy);
        count++;
    }
    const status = count > 0 ? 'restored' : (clashes > 0 ? 'conflict' : 'already');
    return { status, count, conflicts: clashes };
}
