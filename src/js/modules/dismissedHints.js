// dismissedHints.js: hvilke advarsler læreren selv har lukket med krydset.
//
// Listen hører til én klasse og ryddes ved klasseskift (classMemory.js).
// Mange advarsler har samme id i alle klasser ("hint:too-many-groups" …),
// så en advarsel lukket i én klasse ellers også ville være væk i den næste.
// Et eget lille modul, så classMemory.js ikke skal importere hints.js, som
// henter halvdelen af værktøjet ind.
//
// Efter F5 er listen tom, så tom er også det rigtige efter et klasseskift.

import { ref } from 'vue';

export const dismissedIds = ref(new Set());

export function dismiss(id) {
    dismissedIds.value = new Set([...dismissedIds.value, id]);
}

/** Linjen om elever uden gruppe (unplacedHint i hints.js). Eleverne står efter. */
export const UNPLACED_HINT_PREFIX = 'hint:unplaced:';

/** Vis de lukkede advarsler, hvis id begynder sådan, igen. */
export function reshowHints(prefix) {
    const kept = [...dismissedIds.value].filter(id => !id.startsWith(prefix));
    if (kept.length !== dismissedIds.value.size) dismissedIds.value = new Set(kept);
}

export function clearDismissedHints() {
    if (dismissedIds.value.size) dismissedIds.value = new Set();
}
