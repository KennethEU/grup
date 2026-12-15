// groupTopic.js: gruppens emne, som det skal stå. Eget modul, så de mange
// tests, der erstatter storage.js med et opdigtet emnekort, stadig kører den
// rigtige læsning.
import { getTopic } from './storage.js';
import { topicText } from './classShape.js';

/**
 * Er teksten (trimmet) en pladsholder på et matrixkort uden emne? Bruges også
 * af Excel-zip'en (ExportSection.vue), der læser en gemt klasses emnekort
 * direkte. Før stod en gammel pladsholder der som "Gruppe 1 (MATRIX)"
 * (401. gennemsyn).
 */
export function isTopicPlaceholder(text) {
    return text === 'MATRIX' || text === 'M_';
}

/**
 * Gruppens emne, som det skal STÅ (udskrift, Vis for klassen, eksport, Gem
 * som kolonne, oprindelses-mærket): emnekortet først, gruppens eget felt som
 * reserve, trimmet, og '' uden emne. Kritisk gennemgang 2.23: før læste seks
 * steder emnet hver på sin måde.
 *
 * Emnekortet vinder, fordi alle skriveveje skriver kortet først og kun sætter
 * `g.topic`, når det lykkes (topicSettle.js, useGroupTopic.js).
 *
 * `g.topic` læses ALTID, også når kortet har et emne. Kortet i lageret er ikke
 * reaktivt; læses feltet kun i reserven, opdager en computed i Vue aldrig, at
 * emnet er skiftet (samme grund som homeGroupOriginById i lookups.js).
 *
 * 'MATRIX' og 'M_' er pladsholdere på et matrixkort uden emne, ikke emner.
 *
 * @param {{name: string, topic?: string|null}} g
 * @param {'S_'|'M_'} prefix
 * @returns {string}
 */
export function groupTopic(g, prefix) {
    if (!g) return '';
    const clean = (t) => {
        const s = topicText(t).trim();
        return isTopicPlaceholder(s) ? '' : s;
    };
    const own = clean(g.topic);
    return clean(getTopic(g.name, prefix)) || own;
}
