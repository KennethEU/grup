// Grænserne prøvet mod ALLE delinger af små klasser (192. gennemsyn).
//
// Tre steder regner motoren et bevis ud, før eller mens den søger:
//   - Balancér (bounds.js): en nedre grænse. Er den for høj, siger beskeden
//     "Det kunne ikke undgås" om noget, der kunne, og motoren stopper for
//     tidligt.
//   - Adskil i en Skal sammen-blok (separateBlocksHurt i feasibility.js):
//     svarer den "ja", dannes der ingen grupper. Det må kun ske, når blokkene
//     beviseligt koster et par.
//   - Pakningen af blokkene (packBlocks): "umuligt" stopper dannelsen.
// Fordels grænse prøves udtømmende i fordel-misses.test.mjs.
//
// NB: opgaven og opdelingen bygges i hånden med kun de felter, de tre
// funktioner læser (rule.num/span/marked, task.pools[].members, layout.pools).
// Ændres motorens interne form, skal de rettes her.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { balanceBlockForced, spreadBlockForced, computeBounds, clusterMinAlone, clusterOddGroups, collectMinDistinct, collectMinMixing, clusterApartMinAlone } from '../engine/bounds.js';
import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { balanceLimit, varianceLimit, variance, makeContext, measureRule } from '../engine/rules.js';
import { separateBlocksHurt, packBlocks } from '../engine/feasibility.js';
import { makeRandom, randomInt } from '../engine/random.js';

// Alle måder at lægge n elever i grupper med størrelserne sizes: groupOf[s].
function* assignments(n, sizes) {
  const groupOf = new Array(n).fill(-1);
  const left = sizes.slice();
  function* place(s) {
    if (s === n) {
      yield groupOf;
      return;
    }
    for (let g = 0; g < sizes.length; g++) {
      if (!left[g]) continue;
      left[g]--;
      groupOf[s] = g;
      yield* place(s + 1);
      left[g]++;
    }
  }
  yield* place(0);
}

const pairsOf = (c) => (c > 1 ? (c * (c - 1)) / 2 : 0);

test('Balancér: grænsen er aldrig over det bedst mulige (små klasser, alle delinger)', () => {
  const random = makeRandom(1921);
  let checked = 0;
  for (let trial = 0; trial < 600; trial++) {
    const k = 2 + randomInt(random, 2);
    const sizes = Array.from({ length: k }, () => 1 + randomInt(random, 3));
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 8) continue;
    // Hele tal, én decimal eller to (integerScale), og elever uden tal.
    const scale = [1, 10, 100][randomInt(random, 3)];
    const num = Array.from({ length: n }, () => (random() < 0.2 ? NaN : (1 + randomInt(random, 5 * scale)) / scale));
    const values = num.filter((v) => !Number.isNaN(v));
    if (!values.length) continue;
    const span = Math.max(...values) - Math.min(...values) || 1;
    const task = { n, rules: [{ type: 'balance', index: 0, num, span }], pools: [{ index: 0, members: [...Array(n).keys()] }] };
    const layout = { wholeTask: false, pools: [{ index: 0, sizes }], groups: sizes.map((size) => ({ pool: 0, size })) };
    const bound = computeBounds(task, layout).get(0);
    if (!bound) continue;
    // Som measureBalance: |gruppens snit − puljens snit|, grupper uden tal tæller ikke.
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    let bestValue = Infinity;
    let bestBad = Infinity;
    for (const groupOf of assignments(n, sizes)) {
      let value = 0;
      let bad = 0;
      for (let g = 0; g < k; g++) {
        const here = num.filter((x, s) => groupOf[s] === g && !Number.isNaN(x));
        if (!here.length) continue;
        const distance = Math.abs(here.reduce((a, b) => a + b, 0) / here.length - mean);
        value += distance;
        if (distance > 0.05 * span + 1e-9) bad++;
      }
      bestValue = Math.min(bestValue, value);
      bestBad = Math.min(bestBad, bad);
    }
    const where = JSON.stringify({ sizes, num });
    assert.ok(bound.value <= bestValue + 1e-7, `value ${bound.value} > ${bestValue}: ${where}`);
    assert.ok(bound.minBad <= bestBad, `minBad ${bound.minBad} > ${bestBad}: ${where}`);
    checked++;
  }
  assert.ok(checked > 200, `kun ${checked} tjekket`);
});

test('Adskil i en blok: "koster et par" kun når alle delinger med blokkene har flere par end den bedste uden', () => {
  const random = makeRandom(1922);
  let checked = 0;
  let hurt = 0;
  for (let trial = 0; trial < 900; trial++) {
    const k = 2 + randomInt(random, 3);
    const sizes = Array.from({ length: k }, () => 1 + randomInt(random, 3));
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 9) continue;
    // Mange markerede (op til 90 %), så pladsen i grupperne også binder.
    const share = 0.3 + 0.6 * random();
    const marked = Array.from({ length: n }, () => (random() < share ? 1 : 0));
    // Blokke med mindst to markerede og nogle gange en umarkeret, der fylder
    // en plads uden at tælle (sådan ser checkFeasibility' blokke ud).
    const markedIds = [...marked.keys()].filter((s) => marked[s]);
    const unmarked = [...marked.keys()].filter((s) => !marked[s]);
    const blocks = [];
    while (markedIds.length >= 2 && random() < 0.7) {
      const block = markedIds.splice(0, 2 + randomInt(random, Math.min(2, markedIds.length - 1)));
      if (unmarked.length && random() < 0.4) block.push(unmarked.shift());
      blocks.push(block);
    }
    if (!blocks.length || Math.max(...blocks.map((b) => b.length)) > Math.max(...sizes)) continue;
    const task = { pools: [{ members: [...Array(n).keys()] }] };
    const blockMarked = blocks.map((b) => b.filter((s) => marked[s]).length);
    const says = separateBlocksHurt(task, { marked }, 0, sizes, blockMarked);
    let withBlocks = Infinity;
    let without = Infinity;
    for (const groupOf of assignments(n, sizes)) {
      const counts = new Array(k).fill(0);
      for (let s = 0; s < n; s++) counts[groupOf[s]] += marked[s];
      const pairs = counts.reduce((sum, c) => sum + pairsOf(c), 0);
      without = Math.min(without, pairs);
      if (blocks.every((b) => b.every((s) => groupOf[s] === groupOf[b[0]]))) withBlocks = Math.min(withBlocks, pairs);
    }
    if (says) {
      hurt++;
      assert.ok(withBlocks > without, JSON.stringify({ sizes, marked, blocks, withBlocks, without }));
    }
    checked++;
  }
  // Testen prøver begge svar.
  assert.ok(checked > 200 && hurt > 50 && hurt < checked, `${checked} tjekket, ${hurt} "koster"`);
});

test('pakningen af blokkene: samme svar som en udtømmende søgning, og aldrig en overfyldt gruppe', () => {
  const random = makeRandom(1923);
  let impossible = 0;
  for (let trial = 0; trial < 3000; trial++) {
    const k = 1 + randomInt(random, 4);
    const capacities = Array.from({ length: k }, () => 1 + randomInt(random, 5));
    const blocks = Array.from({ length: 1 + randomInt(random, 5) }, () => 1 + randomInt(random, 4));
    const where = packBlocks(blocks, capacities);
    let possible = false;
    (function place(i, free) {
      if (possible) return;
      if (i === blocks.length) {
        possible = true;
        return;
      }
      for (let g = 0; g < k; g++) {
        if (free[g] < blocks[i]) continue;
        free[g] -= blocks[i];
        place(i + 1, free);
        free[g] += blocks[i];
      }
    })(0, capacities.slice());
    const text = JSON.stringify({ blocks, capacities, where });
    assert.equal(where !== false, possible, text);
    if (!possible) impossible++;
    if (Array.isArray(where)) {
      const used = new Array(k).fill(0);
      where.forEach((g, i) => (used[g] += blocks[i]));
      assert.ok(used.every((u, g) => u <= capacities[g]), text);
    }
  }
  assert.ok(impossible > 300, `kun ${impossible} umulige`);
});

// Klyng (244): grænsen med gruppernes størrelser er aldrig over det bedst
// mulige. Par, grupper på 3 og blandinger (par med én gruppe på 3, når
// antallet er ulige), enlige værdier og elever uden værdi.
test('Klyng: grænsen med gruppernes størrelser er aldrig over det bedst mulige (alle delinger)', () => {
  const random = makeRandom(2441);
  let checked = 0;
  let tight = 0;
  for (let trial = 0; trial < 800; trial++) {
    const k = 2 + randomInt(random, 3);
    const sizes = Array.from({ length: k }, () => 1 + randomInt(random, 3 + (random() < 0.2 ? 1 : 0)));
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 9) continue;
    const letters = 1 + randomInt(random, 3);
    const textId = Array.from({ length: n }, () => (random() < 0.15 ? -1 : randomInt(random, letters)));
    const counts = new Map();
    for (const v of textId) if (v >= 0) counts.set(v, (counts.get(v) || 0) + 1);
    const withoutValue = textId.filter((v) => v < 0).length;
    const bound = clusterMinAlone([...counts.values()], sizes, withoutValue);
    let best = Infinity;
    for (const groupOf of assignments(n, sizes)) {
      const cells = new Map();
      for (let s = 0; s < n; s++) {
        if (textId[s] < 0) continue;
        const key = groupOf[s] * 16 + textId[s];
        cells.set(key, (cells.get(key) || 0) + 1);
      }
      let alone = 0;
      for (const c of cells.values()) if (c === 1) alone++;
      if (alone < best) best = alone;
      if (best <= bound) break;
    }
    assert.ok(bound <= best, `størrelser ${sizes}, værdier ${textId}: grænse ${bound}, bedst ${best}`);
    if (bound === best && bound > [...counts.values()].filter((c) => c === 1).length) tight++;
    checked++;
  }
  assert.ok(checked > 300, `kun ${checked} prøvet`);
  // Grænsen skal også være strammere end den gamle et godt stykke af gangene.
  assert.ok(tight > 20, `kun ${tight} gange strammere og nået`);
});

// Klyng (210. gennemsyn): grupper med et ulige antal pladser. Grænsen er aldrig
// over det bedst mulige, med grupper på 1 til 5, enlige værdier og elever
// uden værdi (som gør grænsen lavere, så de skal tælles rigtigt).
test('Klyng: grænsen fra grupperne med et ulige antal pladser er aldrig over det bedst mulige (alle delinger)', () => {
  const random = makeRandom(2102);
  let checked = 0;
  let tight = 0;
  for (let trial = 0; trial < 1500; trial++) {
    const k = 2 + randomInt(random, 3);
    const sizes = Array.from({ length: k }, () => 1 + randomInt(random, 5));
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 10) continue;
    const letters = 1 + randomInt(random, 3);
    const textId = Array.from({ length: n }, () => (random() < 0.15 ? -1 : randomInt(random, letters)));
    const counts = new Map();
    let withoutValue = 0;
    for (const v of textId) {
      if (v < 0) withoutValue++;
      else counts.set(v, (counts.get(v) || 0) + 1);
    }
    const bound = clusterOddGroups([...counts.values()], sizes, withoutValue);
    let best = Infinity;
    for (const groupOf of assignments(n, sizes)) {
      const cells = new Map();
      for (let s = 0; s < n; s++) {
        if (textId[s] < 0) continue;
        const key = groupOf[s] * 16 + textId[s];
        cells.set(key, (cells.get(key) || 0) + 1);
      }
      let alone = 0;
      for (const c of cells.values()) if (c === 1) alone++;
      if (alone < best) best = alone;
      if (best <= bound) break;
    }
    assert.ok(bound <= best, `størrelser ${sizes}, værdier ${textId}: grænse ${bound}, bedst ${best}`);
    const before = Math.max(clusterMinAlone([...counts.values()], sizes, withoutValue), [...counts.values()].filter((c) => c === 1).length);
    if (bound === best && bound > before) tight++;
    checked++;
  }
  assert.ok(checked > 600, `kun ${checked} prøvet`);
  // Den nye grænse skal nå det bedste og være strammere end de gamle et godt stykke af gangene.
  assert.ok(tight > 20, `kun ${tight} gange strammere og nået`);
});

// Klyng (561. gennemsyn): grupper på 4. En klynge på 3 i en gruppe på 4
// efterlader en plads til en elev alene eller uden værdi. Grænsen er aldrig
// over det bedst mulige, med grupper på 2, 3 og 4 (flest på 4), enlige
// værdier og elever uden værdi, og den skal nå det bedste og være strammere
// end de gamle (kun enlige værdier, når en gruppe er på 4) et godt stykke af
// gangene.
test('Klyng: grænsen med grupper på 4 er aldrig over det bedst mulige (alle delinger)', () => {
  const random = makeRandom(5611);
  let checked = 0;
  let tight = 0;
  for (let trial = 0; trial < 1500; trial++) {
    const k = 2 + randomInt(random, 2);
    const sizes = Array.from({ length: k }, () => (random() < 0.6 ? 4 : 2 + randomInt(random, 2)));
    if (!sizes.includes(4)) continue;
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 11) continue;
    const letters = 1 + randomInt(random, 4);
    const textId = Array.from({ length: n }, () => (random() < 0.12 ? -1 : randomInt(random, letters)));
    const counts = new Map();
    let withoutValue = 0;
    for (const v of textId) {
      if (v < 0) withoutValue++;
      else counts.set(v, (counts.get(v) || 0) + 1);
    }
    const values = [...counts.values()];
    const bound = clusterMinAlone(values, sizes, withoutValue);
    let best = Infinity;
    for (const groupOf of assignments(n, sizes)) {
      const cells = new Map();
      for (let s = 0; s < n; s++) {
        if (textId[s] < 0) continue;
        const key = groupOf[s] * 16 + textId[s];
        cells.set(key, (cells.get(key) || 0) + 1);
      }
      let alone = 0;
      for (const c of cells.values()) if (c === 1) alone++;
      if (alone < best) best = alone;
      if (best <= bound) break;
    }
    assert.ok(bound <= best, `størrelser ${sizes}, værdier ${textId}: grænse ${bound}, bedst ${best}`);
    const before = Math.max(values.filter((c) => c === 1).length, clusterOddGroups(values, sizes, withoutValue));
    if (bound === best && bound > before) tight++;
    checked++;
  }
  assert.ok(checked > 600, `kun ${checked} prøvet`);
  assert.ok(tight > 20, `kun ${tight} gange strammere og nået`);
});

// Testklassen fra 560. gennemsyn: 120 elever i 30 grupper på 4, Tysk 71,
// Spansk 15 og Fransk 34. To værdier med et ulige antal giver mindst 1 alene
// (Spansk 3 + Tysk 1 i én gruppe); med en elev uden værdi i stedet for en
// Fransk (Fransk 33) er der tre ulige værdier og stadig 1, og med to uden
// værdi kan den sidste plads fyldes af dem.
test('Klyng: 30 grupper på 4 med 71 Tysk og 15 Spansk giver mindst 1 alene', () => {
  const fours = new Array(30).fill(4);
  assert.equal(clusterMinAlone([71, 15, 34], fours, 0), 1);
  assert.equal(clusterMinAlone([71, 15, 33], fours, 1), 1);
  assert.equal(clusterMinAlone([71, 15, 32], fours, 2), 0);
  assert.equal(clusterMinAlone([71, 15, 34], [...fours.slice(1), 5, 3], 0), 0);
});

// Eksemplet fra kommentaren i bounds.js: 8 grupper på 3, værdierne 8, 4, 5, 6 og 1.
test('Klyng: 8 grupper på 3 med 6 mulige klynger på 3 giver mindst 2 alene', () => {
  assert.equal(clusterOddGroups([8, 4, 5, 6, 1], [3, 3, 3, 3, 3, 3, 3, 3], 0), 2);
  assert.equal(clusterOddGroups([8, 4, 5, 6, 1], [3, 3, 3, 3, 3, 3, 3, 3], 1), 1);
  assert.equal(clusterOddGroups([8, 4, 5, 6, 1], [4, 4, 4, 4, 4, 4], 0), 0);
});

// computeBounds bruger den nye grænse og tæller elever uden værdi i puljen.
test('Klyng: computeBounds tager grupperne med et ulige antal pladser og elever uden værdi med', () => {
  // 8 grupper på 3: værdierne 8, 4, 5, 6 og 1 (24 elever), som i eksemplet.
  const counts = [8, 4, 5, 6, 1];
  const textId = counts.flatMap((c, v) => Array(c).fill(v));
  const make = (ids) => {
    const n = ids.length;
    const task = { n, rules: [{ type: 'cluster', index: 0, textId: ids }], pools: [{ index: 0, members: [...Array(n).keys()] }] };
    const sizes = Array(n / 3).fill(3);
    const layout = { wholeTask: false, pools: [{ index: 0, sizes }], groups: sizes.map((size) => ({ pool: 0, size })) };
    return computeBounds(task, layout).get(0);
  };
  assert.equal(make(textId).value, 2);
  // To af værdien med 8 elever står uden værdi: 6 elever giver stadig 2
  // klynger på 3, og de 2 uden værdi kan redde to grupper. Kun den enlige
  // værdi står så med sikkerhed alene.
  const twoWithout = textId.slice();
  twoWithout[0] = -1;
  twoWithout[1] = -1;
  assert.equal(make(twoWithout).value, 1);
  // Den gamle grænse (244) gælder stadig: 3 med samme værdi i 2 par og en
  // gruppe på 2 giver én alene, selv om ingen gruppe har et ulige antal.
  const pairs = { n: 6, rules: [{ type: 'cluster', index: 0, textId: [0, 0, 0, 1, 1, 1] }], pools: [{ index: 0, members: [0, 1, 2, 3, 4, 5] }] };
  const pairLayout = { wholeTask: false, pools: [{ index: 0, sizes: [2, 2, 2] }], groups: [0, 1, 2].map(() => ({ pool: 0, size: 2 })) };
  assert.equal(computeBounds(pairs, pairLayout).get(0).value, 2);
});

// Saml på tekst (kritisk gennemgang 2.6): det mindst mulige antal
// forskellige værdier i grupperne. Prøvet mod alle måder at lægge værdierne
// i grupperne (antal af hver værdi i hver gruppe; elever uden værdi fylder
// resten). Grænsen må aldrig være over det bedste. Er den det, stopper
// motoren for tidligt og kalder et dårligere svar "det bedst mulige".
function fewestCells(counts, sizes) {
  let best = Infinity;
  const left = sizes.slice();
  const place = (v, g, rest, cells) => {
    if (cells >= best) return;
    if (v === counts.length) { best = cells; return; }
    if (g === sizes.length - 1) {
      if (rest > left[g]) return;
      left[g] -= rest;
      place(v + 1, 0, counts[v + 1] ?? 0, cells + (rest > 0 ? 1 : 0));
      left[g] += rest;
      return;
    }
    for (let x = Math.min(rest, left[g]); x >= 0; x--) {
      left[g] -= x;
      place(v, g + 1, rest - x, cells + (x > 0 ? 1 : 0));
      left[g] += x;
    }
  };
  place(0, 0, counts[0], 0);
  return best;
}

test('Saml: det mindst mulige antal forskellige er aldrig over det bedste (alle fordelinger)', () => {
  const random = makeRandom(2612);
  let checked = 0;
  let equal = 0;
  for (let trial = 0; trial < 4000; trial++) {
    // Vilkårlige størrelser (ikke kun splitEven), så beviset prøves bredt.
    const sizes = Array.from({ length: 1 + randomInt(random, 5) }, () => 1 + randomInt(random, 5));
    const room = sizes.reduce((a, b) => a + b, 0);
    if (room > 15) continue;
    const blanks = random() < 0.5 ? 0 : randomInt(random, Math.min(4, room));
    const n = room - blanks;
    if (n < 1) continue;
    const counts = new Array(1 + randomInt(random, Math.min(n, 5))).fill(1);
    for (let i = counts.length; i < n; i++) counts[randomInt(random, counts.length)]++;
    const bound = collectMinDistinct(counts, sizes);
    const best = fewestCells(counts, sizes);
    assert.ok(bound !== null && bound <= best, JSON.stringify({ counts, sizes, bound, best }));
    if (bound === best) equal++;
    checked++;
  }
  // Grænsen er ikke bare gyldig, den rammer det bedste (målt 12/12 2026:
  // ens i alle). Falder tallet, er den blevet svagere.
  assert.ok(checked > 3000 && equal === checked, `${equal} af ${checked} ens`);
});

// 588. (22/12 2026): hvor mange værdier for meget må der mindst være i de
// blandede grupper? 0 betyder, at en ren deling kan lade sig gøre, og så må
// noten aldrig sige "Det kunne ikke undgås". Prøvet mod alle fordelinger.
function leastMixing(counts, sizes) {
  let best = Infinity;
  const left = sizes.slice();
  const kinds = sizes.map(() => 0);
  const place = (v, g, rest) => {
    if (v === counts.length) {
      best = Math.min(best, kinds.reduce((sum, k) => sum + Math.max(0, k - 1), 0));
      return;
    }
    const last = g === sizes.length - 1;
    for (let x = Math.min(rest, left[g]); x >= (last ? rest : 0); x--) {
      left[g] -= x;
      if (x) kinds[g]++;
      if (last) place(v + 1, 0, counts[v + 1] ?? 0);
      else place(v, g + 1, rest - x);
      if (x) kinds[g]--;
      left[g] += x;
    }
  };
  place(0, 0, counts[0]);
  return best;
}

test('Saml: den mindste blanding er præcis den bedste (alle fordelinger, også med tomme celler)', () => {
  const random = makeRandom(5881);
  let checked = 0;
  let positive = 0;
  for (let trial = 0; trial < 3000; trial++) {
    const sizes = Array.from({ length: 1 + randomInt(random, 4) }, () => 1 + randomInt(random, 5));
    const room = sizes.reduce((a, b) => a + b, 0);
    if (room > 13) continue;
    const n = room - randomInt(random, Math.min(7, room));
    const counts = new Array(1 + randomInt(random, Math.min(n, 5))).fill(1);
    for (let i = counts.length; i < n; i++) counts[randomInt(random, counts.length)]++;
    const best = leastMixing(counts, sizes);
    assert.equal(collectMinMixing(counts, sizes), best, JSON.stringify({ counts, sizes }));
    if (best > 0) positive++;
    checked++;
  }
  assert.ok(checked > 1500 && positive > 500 && checked - positive > 300, `${checked} tjekket, ${positive} må blandes`);
});

test('Saml: grænsen i reglens eget tal er aldrig over nogen deling (motorens måling, alle delinger)', () => {
  const random = makeRandom(2613);
  const letters = 'ABCD';
  let checked = 0;
  let positive = 0;
  for (let trial = 0; trial < 2000; trial++) {
    const n = 3 + randomInt(random, 6);
    const kinds = 1 + randomInt(random, 4);
    const split = random() < 0.3;
    const students = Array.from({ length: n }, (_, i) => ({
      _rowId: `e${i}`,
      Niveau: random() < (trial % 2 ? 0.45 : 0.15) ? '' : letters[randomInt(random, kinds)],
      Hold: split && random() < 0.5 ? 'y' : 'x',
    }));
    const rules = [{ type: 'group_sort', column: 'Niveau' }];
    if (split) rules.unshift({ type: 'aggregate', column: 'Hold' });
    const size = { mode: 'count', count: 1 + randomInt(random, 3) };
    const task = buildTask({ contractVersion: 3, view: 'home', students, rules, agreements: { avoid: [], together: [] }, size, locked: [], topics: [] });
    const rule = task.rules.find((r) => r.type === 'group_sort');
    if (rule.mode !== 'text') continue;
    const layout = computeLayout(task);
    if (!layout.total) continue;
    const bound = computeBounds(task, layout).get(rule.index);
    // Alle delinger, pulje for pulje (puljerne er uafhængige, og tallet er
    // en sum over dem).
    let best = 0;
    let mixing = 0;
    for (const pool of layout.pools) {
      const members = task.pools[pool.index].members;
      let poolBest = Infinity;
      let poolMixing = Infinity;
      for (const groupOf of assignments(members.length, pool.sizes)) {
        const groups = pool.sizes.map(() => []);
        members.forEach((s, i) => groups[groupOf[i]].push(s));
        const groupPool = groups.map(() => pool.index);
        const measured = measureRule(makeContext(task, groups, groupPool), rule);
        poolBest = Math.min(poolBest, measured.value);
        poolMixing = Math.min(poolMixing, measured.mixing);
        assert.equal(measured.met, measured.mixing === 0);
      }
      best += poolBest;
      mixing += poolMixing;
    }
    // Den mindste blanding (588.): præcis den bedste, også med tomme celler.
    assert.equal(bound.mixing, mixing, JSON.stringify({ students, size, bound, mixing }));
    assert.ok(bound.value <= best + 1e-9, JSON.stringify({ students, size, bound, best }));
    assert.equal(bound.value, best, JSON.stringify({ students, size, bound, best }));
    if (best > 0) positive++;
    checked++;
  }
  assert.ok(checked > 1000 && positive > 15, `${checked} tjekket, ${positive} med det bedste over 0`);
});

// Klyng med Undgå hinanden (563. gennemsyn): én værdis elever, nogle par skal
// i hver sin gruppe. Grænsen er aldrig over det bedst mulige, når aftalerne
// holdes (de andre pladser fyldes af elever uden værdi), og den når det
// bedste et godt stykke af gangene, hvor aftalerne gør tallet større.
test('Klyng: grænsen med Undgå hinanden er aldrig over det bedst mulige (alle delinger)', () => {
  const random = makeRandom(5631);
  let checked = 0;
  let raised = 0;
  for (let trial = 0; trial < 1500; trial++) {
    const k = 2 + randomInt(random, 3);
    const sizes = Array.from({ length: k }, () => 1 + randomInt(random, 4));
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 10) continue;
    const count = 1 + randomInt(random, Math.min(n, 7));
    const apart = [];
    for (let a = 0; a < count; a++) {
      for (let b = a + 1; b < count; b++) if (random() < 0.3) apart.push([a, b]);
    }
    const biggest = Math.max(...sizes);
    const bound = clusterApartMinAlone(count, apart, biggest);
    let best = Infinity;
    for (const groupOf of assignments(n, sizes)) {
      // Elev 0 … count-1 har værdien; resten har ingen.
      if (apart.some(([a, b]) => groupOf[a] === groupOf[b])) continue;
      const inGroup = new Map();
      for (let s = 0; s < count; s++) inGroup.set(groupOf[s], (inGroup.get(groupOf[s]) || 0) + 1);
      let alone = 0;
      for (const c of inGroup.values()) if (c === 1) alone++;
      if (alone < best) best = alone;
      if (best <= bound) break;
    }
    if (best === Infinity) continue; // aftalerne kan ikke holdes
    assert.ok(bound <= best, `størrelser ${sizes}, ${count} elever, par ${JSON.stringify(apart)}: grænse ${bound}, bedst ${best}`);
    if (bound > (count === 1 ? 1 : 0) && bound === best) raised++;
    checked++;
  }
  assert.ok(checked > 600, `kun ${checked} prøvet`);
  assert.ok(raised > 50, `kun ${raised} gange over grænsen uden aftaler og nået`);
});

test('Klyng: 3 med samme værdi, hvoraf to skal undgå hinanden, giver 1 alene; 4 giver 0', () => {
  assert.equal(clusterApartMinAlone(3, [[1, 2]], 4), 1);
  assert.equal(clusterApartMinAlone(4, [[1, 2]], 4), 0);
  assert.equal(clusterApartMinAlone(2, [[0, 1]], 4), 2);
  // Grupper på 2: tre, der alle må være sammen, giver stadig 1 alene.
  assert.equal(clusterApartMinAlone(3, [], 2), 1);
  assert.equal(clusterApartMinAlone(20, [[0, 1]], 4), null);
});

// Balancérs note nævner en Skal sammen-blok, når den gør sin gruppe rød i enhver
// deling (582. gennemsyn). Et ja må aldrig være forkert.
test('Balancér: en blok, der kaldes grunden, er rød i alle delinger (små klasser)', () => {
  const random = makeRandom(582);
  let yes = 0;
  let no = 0;
  for (let trial = 0; trial < 1500; trial++) {
    const k = 2 + randomInt(random, 2);
    const sizes = Array.from({ length: k }, () => 2 + randomInt(random, 2));
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 8) continue;
    const num = Array.from({ length: n }, () => (random() < 0.2 ? NaN : randomInt(random, 13)));
    const values = num.filter((v) => !Number.isNaN(v));
    if (values.length < 2) continue;
    const limit = balanceLimit({ span: Math.max(...values) - Math.min(...values) });
    const target = values.reduce((a, b) => a + b, 0) / values.length;
    // Blokken er elev 0 … count-1.
    const count = 2 + randomInt(random, 2);
    if (count > Math.max(...sizes)) continue;
    const forced = balanceBlockForced(num.slice(0, count), num.slice(count), sizes, target, limit);
    let avoidable = false;
    for (const groupOf of assignments(n, sizes)) {
      const g = groupOf[0];
      if (groupOf.slice(1, count).some((h) => h !== g)) continue;
      const own = num.filter((v, s) => groupOf[s] === g && !Number.isNaN(v));
      if (!own.length || Math.abs(own.reduce((a, b) => a + b, 0) / own.length - target) <= limit) {
        avoidable = true;
        break;
      }
    }
    if (forced) {
      yes++;
      assert.equal(avoidable, false, `størrelser ${sizes}, tal ${num}, blok på ${count}`);
    } else no++;
  }
  assert.ok(yes > 100 && no > 100, `${yes} ja og ${no} nej`);
});

// Det samme for Ensartede og Saml på tal (584. gennemsyn). Her er svaret eksakt
// for én blok, så både ja og nej holdes op mod alle delinger.
test('Ensartede: en blok kaldes grunden, netop når den er rød i alle delinger (små klasser)', () => {
  const random = makeRandom(584);
  let yes = 0;
  let no = 0;
  for (let trial = 0; trial < 1500; trial++) {
    const k = 2 + randomInt(random, 2);
    const sizes = Array.from({ length: k }, () => 2 + randomInt(random, 3));
    const n = sizes.reduce((a, b) => a + b, 0);
    if (n > 8) continue;
    const num = Array.from({ length: n }, () => (random() < 0.2 ? NaN : randomInt(random, 13)));
    const values = num.filter((v) => !Number.isNaN(v));
    if (values.length < 2) continue;
    const limit = varianceLimit({ span: Math.max(...values) - Math.min(...values) });
    // Blokken er elev 0 … count-1.
    const count = 2 + randomInt(random, 2);
    if (count > Math.max(...sizes)) continue;
    const forced = spreadBlockForced(num.slice(0, count), num.slice(count), sizes, limit);
    let avoidable = false;
    for (const groupOf of assignments(n, sizes)) {
      const g = groupOf[0];
      if (groupOf.slice(1, count).some((h) => h !== g)) continue;
      const own = num.filter((v, s) => groupOf[s] === g && !Number.isNaN(v));
      if (!own.length || variance(own) <= limit) {
        avoidable = true;
        break;
      }
    }
    assert.equal(forced, !avoidable, `størrelser ${sizes}, tal ${num}, blok på ${count}`);
    if (forced) yes++;
    else no++;
  }
  assert.ok(yes > 100 && no > 100, `${yes} ja og ${no} nej`);
});
