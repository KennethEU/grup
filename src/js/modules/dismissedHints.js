// dismissedHints.js — hvilke advarsler læreren selv har lukket med krydset.
//
// HVORFOR ET EGET LILLE MODUL: listen hører til ÉN klasse og skal ryddes ved
// klasseskift (classMemory.js). Lå den i hints.js, skulle classMemory.js
// importere hints.js, som selv henter halvdelen af værktøjet ind; her kan
// begge læse den uden at trække i hinanden.
//
// Før 24/11 2026 lå den i hints.js og blev aldrig ryddet. Mange advarsler har
// samme id i alle klasser ("hint:too-many-groups", "hint:matrix-stale",
// "hint:no-value:stam:Karakter" …), så en advarsel, læreren lukkede i 2.a,
// var også væk i 3.b, til siden blev genindlæst — og der handlede den om et
// problem, læreren endnu ikke havde set.
//
// Samme prøve som resten af classMemory: efter F5 er listen tom, så tom er
// også det rigtige efter et klasseskift.

import { ref } from 'vue';

export const dismissedIds = ref(new Set());

export function dismiss(id) {
    dismissedIds.value = new Set([...dismissedIds.value, id]);
}

export function clearDismissedHints() {
    if (dismissedIds.value.size) dismissedIds.value = new Set();
}
