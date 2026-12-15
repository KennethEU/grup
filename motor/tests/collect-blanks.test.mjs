// Saml på tekst med tomme celler (403. gennemsyn).
//
// 48 Middel, 41 Lav og 7 uden værdi i grupper på 7 (14 grupper, de 12 på 7 og
// de 2 på 6). Middel kan fylde 7 hele grupper, så ingen gruppe behøver at
// blive blandet, og Lav har plads i resten. Før blev eleverne uden værdi lagt
// ind blandt de andre i opbygningen og kunne optage pladser i en
// Middel-gruppe. Middel endte så i 8 grupper, og at samle dem kræver flere
// bytninger i træk, som hver for sig intet ændrer, så søgningen fandt det
// aldrig: reglen stod som ikke opfyldt i alle fem frø.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { run } from '../engine/engine.js';

function input(seed, avoidPairs = 0) {
  const students = [];
  let i = 0;
  const add = (count, value) => {
    for (let k = 0; k < count; k++) students.push({ _rowId: `k${i++}`, Niveau: value });
  };
  add(48, 'Middel');
  add(41, 'Lav');
  add(7, '');
  return {
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'group_sort', column: 'Niveau' }],
    columnOrders: {},
    agreements: { together: [], avoid: Array.from({ length: avoidPairs }, (_, j) => [`k${89 + j}`, `k${48 + j}`]) },
    lockedGroups: [],
    size: { mode: 'perGroup', target: 7, adjust: 'minus' },
    topics: [],
    matrix: null,
    // Appens budget for 96 elever (appBudget i src/js/modules/engineInput.js).
    budget: { maxSeconds: 10, maxAttempts: 20, minAttempts: 2 },
    seed,
  };
}

test('Saml på tekst: elever uden værdi tager ikke pladsen fra en værdi', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const answer = await run(input(seed), { onProgress: () => {}, isCancelled: () => false });
    assert.equal(answer.status, 'ok');
    const niveau = {};
    for (const s of input(seed).students) niveau[s._rowId] = s.Niveau;
    const middelGroups = answer.groups.filter((g) => g.members.some((m) => niveau[m] === 'Middel'));
    assert.equal(middelGroups.length, 7, `frø ${seed}: Middel i ${middelGroups.length} grupper`);
    assert.equal(answer.rules[0].met, true, `frø ${seed}: reglen er ikke opfyldt`);
  }
});

// 406. gennemsyn: de samme 7 uden værdi har hver en Undgå-aftale med en
// Lav-elev. Så lå de i lag 1 før alle eleverne med værdi (lag 2) og optog
// igen pladser i Middel-grupperne; reglen stod som ikke opfyldt i alle frø.
test('Saml på tekst: elever uden værdi med en Undgå-aftale tager heller ikke pladsen', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const data = input(seed, 7);
    const answer = await run(data, { onProgress: () => {}, isCancelled: () => false });
    assert.equal(answer.status, 'ok');
    const groupOf = {};
    answer.groups.forEach((g, i) => g.members.forEach((m) => (groupOf[m] = i)));
    const broken = data.agreements.avoid.filter(([a, b]) => groupOf[a] === groupOf[b]);
    assert.equal(broken.length, 0, `frø ${seed}: ${broken.length} Undgå-aftaler brudt`);
    assert.equal(answer.rules[0].met, true, `frø ${seed}: reglen er ikke opfyldt`);
  }
});
