// Fordel med Skal sammen-blokke: det mindst mulige tal (fordelBlockMinDeviation
// i bounds.js) prøvet mod ALLE delinger af små klasser (509. gennemsyn).
// Tallet skal være EKSAKT: er det for højt, siger noten "Det kunne ikke
// undgås" om noget, der kunne; er det for lavt, siger den det for sjældent.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fordelBlockMinDeviation, fordelCostlyBlocks } from '../engine/bounds.js';
import { fairDeviation } from '../engine/rules.js';
import { splitEven } from '../engine/sizes.js';
import { makeRandom, randomInt } from '../engine/random.js';

// Det sande minimum: alle måder at lægge eleverne i grupperne, hvor hver
// blok står samlet. value[s] er elevens værdi (-1 = uden værdi).
function bruteForce(value, V, sizes, blocks) {
  const n = value.length;
  const counts = new Array(V).fill(0);
  for (const v of value) if (v >= 0) counts[v]++;
  const blockOf = new Array(n).fill(-1);
  blocks.forEach((b, i) => b.forEach((s) => { blockOf[s] = i; }));
  const blockGroup = new Array(blocks.length).fill(-1);
  const left = sizes.slice();
  const here = sizes.map(() => new Array(V).fill(0));
  let best = Infinity;
  const place = (s) => {
    if (s === n) {
      let total = 0;
      for (let g = 0; g < sizes.length; g++) for (let v = 0; v < V; v++) total += fairDeviation(here[g][v], counts[v], sizes.length);
      if (total < best) best = total;
      return;
    }
    const b = blockOf[s];
    for (let g = 0; g < sizes.length; g++) {
      if (!left[g]) continue;
      if (b >= 0 && blockGroup[b] >= 0 && blockGroup[b] !== g) continue;
      const opened = b >= 0 && blockGroup[b] < 0;
      if (opened) blockGroup[b] = g;
      left[g]--;
      if (value[s] >= 0) here[g][value[s]]++;
      place(s + 1);
      if (value[s] >= 0) here[g][value[s]]--;
      left[g]++;
      if (opened) blockGroup[b] = -1;
    }
  };
  place(0);
  return best;
}

function asBlocks(value, V, blocks) {
  return blocks.map((b) => {
    const c = new Array(V).fill(0);
    let blanks = 0;
    for (const s of b) {
      if (value[s] >= 0) c[value[s]]++;
      else blanks++;
    }
    return { counts: c, blanks };
  });
}

test('Fordel med blokke: tallet er det sande minimum (små klasser, alle delinger)', () => {
  const random = makeRandom(5091);
  let checked = 0;
  let positive = 0;
  for (let trial = 0; trial < 700; trial++) {
    // Størrelser som motorens: højst én elev forskel (splitEven i sizes.js).
    const k = 2 + randomInt(random, 3);
    const n = 2 * k + randomInt(random, 12 - 2 * k);
    const sizes = splitEven(n, k);
    const V = 2 + randomInt(random, 2);
    const value = Array.from({ length: n }, () => (random() < 0.12 ? -1 : randomInt(random, V)));
    // Én til tre blokke på 2 til 4 elever, uden fælles elever.
    const order = [...Array(n).keys()].sort(() => random() - 0.5);
    const blocks = [];
    const blockCount = 1 + randomInt(random, 3);
    for (let i = 0; i < blockCount; i++) {
      const size = 2 + randomInt(random, 3);
      if (order.length < size) break;
      blocks.push(order.splice(0, size));
    }
    const counts = new Array(V).fill(0);
    let blanks = 0;
    for (const v of value) if (v >= 0) counts[v]++; else blanks++;
    const truth = bruteForce(value, V, sizes, blocks);
    const bound = fordelBlockMinDeviation(counts, blanks, sizes, asBlocks(value, V, blocks));
    if (truth === Infinity) {
      assert.equal(bound, null, `ingen deling: ${JSON.stringify({ value, sizes, blocks })}`);
      continue;
    }
    assert.equal(bound, truth, JSON.stringify({ value, sizes, blocks }));
    checked++;
    if (truth > 0) positive++;
  }
  // Testen skal ramme mange klasser, og en god del, hvor blokkene koster noget.
  assert.ok(checked > 300, `kun ${checked} klasser`);
  assert.ok(positive > 60, `kun ${positive} med et tal over 0`);
});

test('Fordel med blokke: uden blokke er tallet 0', () => {
  const random = makeRandom(5092);
  for (let trial = 0; trial < 200; trial++) {
    const k = 2 + randomInt(random, 6);
    const n = 2 * k + randomInt(random, 5 * k);
    const sizes = splitEven(n, k);
    const V = 2 + randomInt(random, 4);
    const counts = new Array(V).fill(0);
    let blanks = 0;
    for (let s = 0; s < n; s++) if (random() < 0.1) blanks++; else counts[randomInt(random, V)]++;
    assert.equal(fordelBlockMinDeviation(counts, blanks, sizes, []), 0);
  }
});

test('Fordel med blokke: 120 elever og tre blokke regnes hurtigt', () => {
  // 60 piger og 60 drenge i 30 grupper på 4, tre blokke med tre piger.
  const started = Date.now();
  const blocks = [0, 1, 2].map(() => ({ counts: [3, 0], blanks: 0 }));
  const value = fordelBlockMinDeviation([60, 60], 0, new Array(30).fill(4), blocks);
  // Hver blok: én pige for meget og én dreng for lidt i sin gruppe, og de
  // tre piger mangler i andre grupper (og drengene er for mange dér).
  assert.equal(value, 12);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

// 510. gennemsyn: messages.js sender kun blokke, der koster noget i enhver
// gruppestørrelse (fordelCostlyBlocks). Det er sikkert, så længe tallet aldrig
// er højere end det sande minimum med ALLE blokke; ellers ville noten sige
// "Det kunne ikke undgås" om noget, der kunne.
test('Fordel med blokke: kun de dyre blokke giver aldrig et for højt tal', () => {
  const random = makeRandom(5101);
  let checked = 0;
  let positive = 0;
  for (let trial = 0; trial < 700; trial++) {
    // Størrelser som motorens: højst én elev forskel (splitEven i sizes.js).
    const k = 2 + randomInt(random, 3);
    const n = 2 * k + randomInt(random, 12 - 2 * k);
    const sizes = splitEven(n, k);
    const V = 2 + randomInt(random, 2);
    const value = Array.from({ length: n }, () => (random() < 0.12 ? -1 : randomInt(random, V)));
    const order = [...Array(n).keys()].sort(() => random() - 0.5);
    const blocks = [];
    const blockCount = 1 + randomInt(random, 3);
    for (let i = 0; i < blockCount; i++) {
      const size = 2 + randomInt(random, 3);
      if (order.length < size) break;
      blocks.push(order.splice(0, size));
    }
    const counts = new Array(V).fill(0);
    let blanks = 0;
    for (const v of value) if (v >= 0) counts[v]++; else blanks++;
    const truth = bruteForce(value, V, sizes, blocks);
    if (truth === Infinity) continue;
    const bound = fordelBlockMinDeviation(counts, blanks, sizes, fordelCostlyBlocks(counts, blanks, sizes, asBlocks(value, V, blocks)));
    if (bound === null) continue;
    assert.ok(bound <= truth, `${bound} > ${truth}: ${JSON.stringify({ value, sizes, blocks })}`);
    checked++;
    if (bound > 0) positive++;
  }
  assert.ok(checked > 300, `kun ${checked} klasser`);
  assert.ok(positive > 40, `kun ${positive} med et tal over 0`);
});

test('Fordel med blokke: arbejdet har et loft (null, når budgettet løber op)', () => {
  // Samme klasse som ovenfor (tallet er 12), men med et budget på 100 skridt.
  const blocks = [0, 1, 2].map(() => ({ counts: [3, 0], blanks: 0 }));
  assert.equal(fordelBlockMinDeviation([60, 60], 0, new Array(30).fill(4), blocks, { steps: 100 }), null);
  // Uden de billige par: 3 piger og 12 blandede par er kun én dyr blok.
  const many = [{ counts: [3, 0], blanks: 0 }, ...Array(12).fill({ counts: [1, 1], blanks: 0 })];
  assert.deepEqual(fordelCostlyBlocks([60, 60], 0, new Array(30).fill(4), many), [many[0]]);
});

test('Fordel med blokke: mange billige par uden filteret holder sig under loftet', () => {
  // 3 piger og 12 blandede par med 120 elever tog 2 til 8 sek. før 510.
  // gennemsyn. Med standardloftet (FORDEL_WORK_LIMIT) ca. 25 ms.
  const started = Date.now();
  const many = [{ counts: [3, 0], blanks: 0 }, ...Array(12).fill({ counts: [1, 1], blanks: 0 })];
  fordelBlockMinDeviation([60, 60], 0, new Array(30).fill(4), many);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});
