// spreadCounts.js: tallene under en Fordel-regel ("Dreng pr. gruppe: 1, 1, 1").
//
// Der tælles på de grupper, der står på kortene lige nu, ikke i motorens svar:
// flytter læreren en elev i hånden, følger tallene med. Kun elever, der er til
// stede, tæller, for det er dem, Fordel fordeler. De låste grupper er med,
// fordi de også står på skærmen.
//
// Ren hjælper uden Vue og state, så den kan prøves for sig selv.

import { canonicalSpellings, compareCellValues, ownCell, valueKey } from './cells.js';
import { rankSteps } from './columnOrders.js';
import { memberIdStr } from './students.js';

// Så mange værdier og grupper kan skrives ud ét tal ad gangen uden at fylde
// mere end en linje eller to. Er der flere, står kun det mindste og det største
// tal ("1 til 2"), og det er dét, der viser, om det er jævnt.
const LIST_VALUES = 3;
const LIST_GROUPS = 12;
// En kolonne med mange værdier (fx en fritekst) skal ikke fylde opskriften.
const MAX_VALUES = 8;

/**
 * Tallene for én kolonne: hver værdi med antallet i hver gruppe, i kortenes
 * rækkefølge. Værdierne står, som læreren skriver dem oftest, og i den rangerede
 * rækkefølge, hvis kolonnen har en.
 *
 * @returns {Array<{ value: string, counts: number[] }>} tom, når der intet er at tælle
 */
export function spreadCounts(groups, byId, column, rows, order) {
    if (!column || !Array.isArray(groups) || !groups.length) return [];
    const spelling = canonicalSpellings(rows, column);
    const counts = new Map();   // nøgle -> antal pr. gruppe
    groups.forEach((group, g) => {
        for (const m of (group.members || [])) {
            const row = byId.get(memberIdStr(m));
            if (!row || row._excluded) continue;
            const key = valueKey(ownCell(row, column) ?? '');
            if (key === '') continue;
            if (!counts.has(key)) counts.set(key, new Array(groups.length).fill(0));
            counts.get(key)[g]++;
        }
    });
    const rank = new Map(rankSteps(order).map((v, i) => [valueKey(v), i]));
    const at = (key) => rank.get(key) ?? Infinity;
    return [...counts]
        .map(([key, list]) => ({ key, value: spelling.get(key) ?? key, counts: list }))
        .sort((a, b) => (at(a.key) === at(b.key) ? compareCellValues(a.value, b.value) : at(a.key) - at(b.key)))
        .map(({ value, counts: list }) => ({ value, counts: list }));
}

/**
 * Linjen til opskriften: "Dreng pr. gruppe: 1, 1, 1 · Pige: 4, 3, 3".
 * Med mange værdier eller grupper: "Blå pr. gruppe: 1 til 2 · Rød: 1".
 * '' når der intet er at vise.
 */
export function spreadText(spread) {
    if (!spread.length) return '';
    const short = spread.length > LIST_VALUES || spread[0].counts.length > LIST_GROUPS;
    const numbers = (list) => {
        if (!short) return list.join(', ');
        const low = Math.min(...list), high = Math.max(...list);
        return low === high ? String(low) : `${low} til ${high}`;
    };
    const shown = spread.slice(0, spread.length > MAX_VALUES ? MAX_VALUES - 1 : MAX_VALUES);
    const text = shown
        .map(({ value, counts }, i) => `${value}${i === 0 ? ' pr. gruppe' : ''}: ${numbers(counts)}`)
        .join(' · ');
    const rest = spread.length - shown.length;
    return rest ? `${text} · og ${rest} værdier til` : text;
}
