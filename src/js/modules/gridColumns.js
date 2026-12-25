// Antal kolonner i gruppenettet på Grupper-fanen (GroupsTab.vue).
//
// Med `auto-fill` i CSS kan få grupper stå klemt i venstre side af en bred
// skærm, eller én gruppe stå alene på sidste række. Derfor vælges antallet her.

const MIN_COL = 280;   // px, mindstebredden på en kolonne
const COL_GAP = 36;    // px, samme mellemrum som .group-grid i GroupResultsPanel.vue

/**
 * Vælg antallet af kolonner til `count` grupper på `width` pixels, så sidste
 * række bliver så fuld som muligt. Ved lige gode valg vinder flest kolonner.
 *
 * Færre kolonner må højst koste én række mere, og kun når det hjælper: nettet
 * går helt op (9 grupper som 3 × 3), eller en gruppe slipper for at stå alene
 * nederst. Til og med 637. gennemsyn var der intet loft. 25 grupper på en
 * bærbar stod derfor i 2 kolonner og 13 rækker, og den sidste stod alene
 * alligevel. Nu er det 4 kolonner og 7 rækker.
 *
 * Under halvdelen af det, der er plads til, vælges aldrig (så 7 grupper ikke
 * bliver til én lang søjle).
 */
export function pickColumns(width, count) {
    if (count <= 1) return 1;
    const fit = Math.max(1, Math.floor((width + COL_GAP) / (MIN_COL + COL_GAP)));
    const most = Math.min(fit, count);
    const least = Math.min(most, Math.max(fit > 1 ? 2 : 1, Math.ceil(fit / 2)));

    const rowsWith = columns => Math.ceil(count / columns);
    const emptyWith = columns => rowsWith(columns) * columns - count; // tomme pladser nederst
    const aloneWith = columns => count % columns === 1;

    let best = most;
    for (let columns = most - 1; columns >= least; columns--) {
        const extraRows = rowsWith(columns) - rowsWith(most);
        const helps = emptyWith(columns) === 0 || (aloneWith(most) && !aloneWith(columns));
        if (extraRows > 1 || (extraRows === 1 && !helps)) continue;
        if (emptyWith(columns) < emptyWith(best)) best = columns;
    }
    return best;
}
