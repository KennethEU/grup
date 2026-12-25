// Grænsen for Balancér (engine/bounds.js) og budgettet uden frø.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBounds, collectMinDistinct } from '../engine/bounds.js';
import { makeContext, measureBalance } from '../engine/rules.js';
import { run } from '../engine/engine.js';

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

// Som Kenneths klasse: Fordel Køn og Balancér Niveau (Lav/Middel/Høj). 23
// elever har et niveau (summen 47), én har intet; 6 grupper på 4.
function niveauInput() {
  const input = load('testdata/saet-1/010-rigtig-realistisk-seks-regler.json');
  input.rules = [
    { type: 'distribute', column: 'Køn' },
    { type: 'balance', column: 'Niveau' },
  ];
  input.columnOrders = { ...(input.columnOrders || {}), Niveau: ['Lav', 'Middel', 'Høj'] };
  return input;
}

test('Balancér: grænsen viser, at én gruppe må ligge uden for de 5 %', async () => {
  const input = niveauInput();
  const task = buildTask(input);
  const bound = computeBounds(task, computeLayout(task)).get(1);
  assert.equal(bound.minBad, 1);
  assert.ok(Math.abs(bound.value - 0.42391304) < 1e-6, String(bound.value));

  // Motoren når grænsen i første forsøg, stopper og siger "kunne ikke undgås".
  const answer = await run({ ...input, seed: null, budget: { maxSeconds: 10, maxAttempts: 20 } }, {});
  assert.equal(answer.stats.attempts, 1);
  const note = answer.messages.find((m) => m.code === 'rule-not-met' && m.rule === 1);
  assert.equal(note.unavoidable, true);
  assert.equal(note.likelyBest, false);
  assert.match(note.text, /kunne ikke undgås/);
});

// Facit og den nuværende motors svar. Svar med andre gruppestørrelser end
// opdelingens springes over (fx 274 og 107, hvor den nuværende motor laver
// for mange grupper): de er ikke gyldige delinger.
test('Balancér: grænsen er aldrig over det, gyldige svar faktisk når (sæt 1 og 2)', () => {
  let checked = 0;
  for (const [set, dirs] of [
    ['testdata/saet-1', ['testdata/saet-1-facit', 'testdata/saet-1-nuvaerende']],
    ['testdata/saet-2', ['testdata/saet-2-facit', 'testdata/saet-2-nuvaerende']],
  ]) {
    for (const file of readdirSync(set).filter((f) => f.endsWith('.json') && !f.startsWith('_'))) {
      const input = load(join(set, file));
      const task = buildTask(input);
      const layout = computeLayout(task);
      if (checkFeasibility(task, layout).reasons.length || !layout.total) continue;
      const bounds = computeBounds(task, layout);
      for (const dir of dirs) {
        if (!bounds.size || !existsSync(join(dir, file))) continue;
        const answer = load(join(dir, file));
        if (!answer.groups) continue;
        const groups = answer.groups.map((g) => (g.members || g).map((id) => task.indexOf.get(id)).filter((s) => s !== undefined));
        const sizes = (list) => list.slice().sort((a, b) => a - b).join(',');
        if (sizes(groups.map((m) => m.length)) !== sizes(layout.groups.map((g) => g.size))) continue;
        const ctx = makeContext(task, groups, groups.map((m) => (m.length ? task.poolOf[m[0]] : 0)));
        for (const [index, bound] of bounds) {
          if (task.rules[index].type !== 'balance') continue;
          const m = measureBalance(ctx, task.rules[index]);
          assert.ok(m.value >= bound.value - 1e-7, `${file} regel ${index}: ${m.value} < ${bound.value}`);
          assert.ok(m.groups.filter((g) => g.met === false).length >= bound.minBad, `${file} regel ${index}: minBad`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 100, `kun ${checked} tjekket`);
});

test('uden frø: mindst maxAttempts forsøg (medmindre alt er ved det bedst mulige), og flere, når det stadig bliver bedre', async () => {
  const input = load('testdata/saet-1/116-tilfaeldig-12.json');
  const texts = [];
  const answer = await run(
    { ...input, seed: null, budget: { maxSeconds: 10, maxAttempts: 20, minAttempts: 3 } },
    { onProgress: (p) => texts.push(p.progress.text) },
  );
  assert.equal(answer.status, 'ok');
  assert.ok(answer.stats.attempts >= 20, `kun ${answer.stats.attempts} forsøg`);
  assert.ok(!texts.some((t) => t.includes('af højst')), 'uden frø er der intet "højst"');
  // Hver "ikke opfyldt"-besked siger enten "så lige, som klassen tillader"
  // (Fordel, 250. gennemsyn), "kunne ikke undgås", "nok det bedste" eller
  // "Prøv at danne igen", og felterne passer til teksten.
  for (const m of answer.messages.filter((x) => x.code === 'rule-not-met')) {
    assert.equal(typeof m.likelyBest, 'boolean');
    assert.ok(!(m.unavoidable && m.likelyBest));
    if (m.evenAsPossible) {
      assert.equal(m.unavoidable, true);
      assert.match(m.text, /så lige, som (klassen|resten af klassen) tillader/);
    } else if (m.unavoidable) assert.match(m.text, /kunne ikke undgås/);
    else if (m.likelyBest) assert.match(m.text, /nok det bedste/);
    else assert.match(m.text, /Prøv at danne igen/);
  }
});

test('med frø: højst maxAttempts forsøg, som før', async () => {
  const input = load('testdata/saet-1/116-tilfaeldig-12.json');
  const answer = await run({ ...input, seed: 3, budget: { maxSeconds: 2, maxAttempts: 4, minAttempts: 2 } }, {});
  assert.ok(answer.stats.attempts <= 4);
});

// Saml på tekst (kritisk gennemgang 2.6). 10 Lav, 10 Middel og 10 Høj i 7
// grupper (5, 5, 4, 4, 4, 4, 4) kan ikke undgå én blandet gruppe. Før svarede
// motoren met:false med "Prøv at danne igen" og brugte alle sine forsøg.
function niveauSaml(count, levels, perLevel) {
  const students = [];
  levels.forEach((level) => {
    for (let i = 0; i < perLevel; i++) students.push({ _rowId: `${level}${i}`, Niveau: level });
  });
  return {
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'group_sort', column: 'Niveau' }],
    agreements: { avoid: [], together: [] },
    size: { mode: 'count', count },
    locked: [],
    topics: [],
  };
}

test('Saml: grænsen tager gruppernes størrelser med (to eksempler fra gennemgangen)', () => {
  // 8 forskellige i alt er det bedste; fradraget Σ⌈10/5⌉ = 6, så 2.
  const first = buildTask(niveauSaml(7, ['Lav', 'Middel', 'Høj'], 10));
  assert.deepEqual(computeLayout(first).pools[0].sizes, [5, 5, 4, 4, 4, 4, 4]);
  assert.equal(computeBounds(first, computeLayout(first)).get(0).value, 2);
  // AAABBBCCCDDD i 3 grupper på 4: bedst 6 forskellige, fradraget er 4.
  const second = buildTask(niveauSaml(3, ['A', 'B', 'C', 'D'], 3));
  assert.equal(computeBounds(second, computeLayout(second)).get(0).value, 2);
  // Går det op, er grænsen 0, som før.
  const even = buildTask(niveauSaml(6, ['Lav', 'Middel', 'Høj'], 10));
  assert.equal(computeBounds(even, computeLayout(even)).get(0).value, 0);
});

test('Saml: motoren stopper ved det bedste og siger "kunne ikke undgås"', async () => {
  const input = niveauSaml(7, ['Lav', 'Middel', 'Høj'], 10);
  const answer = await run({ ...input, seed: null, budget: { maxSeconds: 10, maxAttempts: 20 } }, {});
  assert.equal(answer.status, 'ok');
  assert.equal(answer.stats.attempts, 1);
  const note = answer.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(note.unavoidable, true);
  assert.match(note.text, /Det kunne ikke undgås/);
});

test('Saml med tal (rangeret) får ingen grænse: reglens tal er dér en varians', () => {
  const input = niveauSaml(7, ['Lav', 'Middel', 'Høj'], 10);
  input.columnOrders = { Niveau: ['Lav', 'Middel', 'Høj'] };
  const task = buildTask(input);
  assert.equal(task.rules[0].mode, 'numeric');
  assert.equal(computeBounds(task, computeLayout(task)).has(0), false);
});

// 402. gennemsyn: loftet for Saml-grænsen var et groft overslag (udvalg af
// værdier² × udvalg af grupper²) og afviste dette hold på 197 elever, der
// regnes på få ms. Så stod grænsen på 0, og motoren brugte alle 20 forsøg og
// sagde "Mange forsøg endte samme sted" i stedet for "Det kunne ikke undgås".
function storSaml() {
  const levels = { A: 25, B: 63, C: 29, D: 58, E: 17, '': 5 };
  const students = [];
  for (const [level, count] of Object.entries(levels)) {
    for (let i = 0; i < count; i++) students.push({ _rowId: `${level || 'x'}${i}`, Niveau: level });
  }
  return {
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'group_sort', column: 'Niveau' }],
    agreements: { avoid: [], together: [] },
    size: { mode: 'count', count: 39 },
    locked: [],
    topics: [],
  };
}

test('Saml: grænsen regnes også på et stort hold (402.)', () => {
  const task = buildTask(storSaml());
  const layout = computeLayout(task);
  // 37 grupper på 5 og 2 på 6: alle 39 grupper må have en værdi, så det
  // bedste er 39 forskellige; fradraget Σ⌈antal / 6⌉ = 34.
  assert.equal(layout.pools[0].sizes.length, 39);
  assert.equal(collectMinDistinct([25, 63, 29, 58, 17], layout.pools[0].sizes), 39);
  assert.equal(computeBounds(task, layout).get(0).value, 5);
});

test('Saml: på det store hold stopper motoren ved grænsen, og rene grupper er opfyldt (402., 519.)', async () => {
  // Frø 6 når grænsen i 4. forsøg. Sekundgrænsen nås aldrig. (Til 403.
  // gennemsyn var det frø 1; da eleverne uden værdi kom sidst i opbygningen,
  // nåede holdet grænsen i 3 af 10 frø med appens budget mod 1 før, men ikke
  // længere i frø 1.)
  const answer = await run({ ...storSaml(), seed: 6, budget: { maxSeconds: 120, maxAttempts: 20, minAttempts: 2 } }, {});
  assert.equal(answer.status, 'ok');
  assert.ok(answer.stats.attempts < 20, `${answer.stats.attempts} forsøg`);
  // Grænsen her er 39 forskellige i 39 grupper: hver gruppe har kun én
  // værdi. Til 519. stod der "ikke helt opfyldt. Det kunne ikke undgås",
  // fordi tallet regner alle grupper som den største (6). Nu er det opfyldt.
  assert.ok(answer.groups.every((g) => new Set(g.members.map((id) => id.replace(/\d+$/, '')).filter((v) => v !== 'x')).size <= 1));
  assert.equal(answer.rules.find((r) => r.rule === 0).met, true);
  assert.equal(answer.messages.some((m) => m.code === 'rule-not-met' && m.rule === 0), false);
});

// 519. (Kenneth 20/12): 19 elever i 6 grupper (4, 3, 3, 3, 3, 3), 4 med A og
// 15 med B. A fylder gruppen på 4, og B står 3 og 3. Hver gruppe har kun én
// værdi, men reglens tal er 6 − (⌈4/4⌉ + ⌈15/4⌉) = 1, fordi det regner alle
// grupper som den største. Før stod der "ikke helt opfyldt. Det kunne ikke
// undgås" uden en gruppe; nu er Saml opfyldt. En blandet gruppe er det ikke.
function renSaml() {
  const students = [];
  for (let i = 0; i < 4; i++) students.push({ _rowId: `A${i}`, Niveau: 'A' });
  for (let i = 0; i < 15; i++) students.push({ _rowId: `B${i}`, Niveau: 'B' });
  return {
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'group_sort', column: 'Niveau' }],
    agreements: { avoid: [], together: [] },
    size: { mode: 'count', count: 6 },
    locked: [],
    topics: [],
  };
}

test('Saml: rene grupper er opfyldt, også når tallet ikke er 0 (519.)', async () => {
  const answer = await run({ ...renSaml(), seed: 1 }, {});
  assert.equal(answer.status, 'ok');
  const sizes = answer.groups.map((g) => g.members.length).sort((a, b) => b - a);
  assert.deepEqual(sizes, [4, 3, 3, 3, 3, 3]);
  const kinds = answer.groups.map((g) => new Set(g.members.map((id) => id[0])).size);
  assert.deepEqual(kinds, [1, 1, 1, 1, 1, 1]);
  assert.equal(answer.rules.find((r) => r.rule === 0).met, true);
  assert.equal(answer.messages.some((m) => m.code === 'rule-not-met'), false);
});

test('Saml: en blandet gruppe er stadig ikke opfyldt (519.)', async () => {
  // A0 og B0 skal være sammen, så én gruppe må blandes.
  const input = renSaml();
  input.agreements = { avoid: [], together: [['A0', 'B0']] };
  const answer = await run({ ...input, seed: 1 }, {});
  assert.equal(answer.status, 'ok');
  assert.equal(answer.rules.find((r) => r.rule === 0).met, false);
});

test('Saml: et afbrudt regnestykke giver null eller det rigtige tal, aldrig et andet (402.)', () => {
  // Et delresultat fra før opgivelsen kan være for højt. Loftet prøves fra
  // næsten ingenting og op, på hold, der kan regnes færdige.
  const cases = [
    [[25, 63, 29, 58, 17], [...Array(37).fill(5), 6, 6]],
    [[3, 5, 7, 9, 11, 13, 15, 17], Array(20).fill(4).concat([3])],
    [[12, 14, 64, 63, 15, 45], [...Array(28).fill(7), 8, 8, 8]],
  ];
  for (const [counts, sizes] of cases) {
    const full = collectMinDistinct(counts, sizes);
    assert.ok(full !== null);
    let seenNull = false;
    for (const steps of [1, 10, 100, 1000, 3000, 10000, 30000, 100000, 300000, 1000000]) {
      const answer = collectMinDistinct(counts, sizes, { steps });
      if (answer === null) seenNull = true;
      else assert.equal(answer, full, JSON.stringify({ counts, steps }));
    }
    assert.ok(seenNull);
  }
});

test('Saml: puljerne i én regel deler skridtene (402.)', () => {
  // Opdel i 3 hold med hver 14 værdier med hver sit antal. Hver pulje for
  // sig ville bruge hele loftet; nu gives der op én gang for alle.
  const students = [];
  for (let p = 0; p < 3; p++) {
    for (let v = 0; v < 14; v++) {
      for (let c = 0; c < 2 + v; c++) students.push({ _rowId: `p${p}v${v}c${c}`, Hold: `H${p}`, Niveau: `V${v}` });
    }
  }
  const task = buildTask({
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'aggregate', column: 'Hold' }, { type: 'group_sort', column: 'Niveau' }],
    agreements: { avoid: [], together: [] },
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    locked: [],
    topics: [],
  });
  const started = Date.now();
  assert.equal(computeBounds(task, computeLayout(task)).get(1).value, 0);
  assert.ok(Date.now() - started < 2000);
});

test('Saml: en dyr pulje tager ikke skridtene fra en billig (402.)', () => {
  // Hold H0 kan ikke regnes færdigt (14 værdier med hver sit antal); hold H1
  // er 10 Lav, 10 Middel og 10 Høj i grupper på 5, 5, 4, 4, 4, 4, 4, hvor
  // grænsen er 2 (se eksemplet fra gennemgangen ovenfor).
  const students = [];
  for (let v = 0; v < 14; v++) {
    for (let c = 0; c < 2 + v; c++) students.push({ _rowId: `a${v}c${c}`, Hold: 'H0', Niveau: `V${v}` });
  }
  for (const level of ['Lav', 'Middel', 'Høj']) {
    for (let c = 0; c < 10; c++) students.push({ _rowId: `b${level}${c}`, Hold: 'H1', Niveau: level });
  }
  const task = buildTask({
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'aggregate', column: 'Hold' }, { type: 'group_sort', column: 'Niveau' }],
    agreements: { avoid: [], together: [] },
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    locked: [],
    topics: [],
  });
  const layout = computeLayout(task);
  const bound = computeBounds(task, layout).get(1);
  const cheap = layout.pools.find((pool) => pool.sizes.filter((size) => size > 0).length === 7);
  assert.deepEqual(cheap.sizes.filter((size) => size > 0), [5, 5, 4, 4, 4, 4, 4]);
  assert.equal(bound.pools[cheap.index], 2);
  assert.equal(bound.value, 2);
});

test('Saml: for meget arbejde giver op (null) i stedet for at hænge (402.)', () => {
  // 20 værdier med hver sit antal: 2^20 udvalg af værdier, over loftet.
  const many = Array.from({ length: 20 }, (_, i) => 5 + i);
  assert.equal(collectMinDistinct(many, Array(80).fill(4)), null);
  // 14 værdier med hver sit antal i 30 grupper på 4: under loftet for
  // udvalg, men over loftet for skridt.
  const fourteen = Array.from({ length: 14 }, (_, i) => 2 + i);
  const started = Date.now();
  assert.equal(collectMinDistinct(fourteen, Array(30).fill(4)), null);
  assert.ok(Date.now() - started < 5000);
});
