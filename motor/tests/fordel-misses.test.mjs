// Fordel og grupper uden om dagens test. Motoren må kun stoppe, når der
// beviseligt ikke kan være færre grupper uden om dagens test (bounds.js
// minMisses). Før var det nok at vide, at MINDST én gruppe måtte falde uden
// om; så stoppede motoren efter første forsøg med 2 grupper, hvor 1 var nok.
// Siden 250. gennemsyn (Kenneth 6/12) er en retfærdig deling (tallet 0)
// opfyldt, som læreren ser det: beskeden siger "så lige, som klassen
// tillader", uanset hvor mange grupper der er uden om dagens test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBounds, minMissesInPool } from '../engine/bounds.js';
import { makeContext, measureDistribute, evaluate, computeBaselines, atBestPossible, poolValueCounts } from '../engine/rules.js';
import { postRunMessages } from '../engine/messages.js';
import { run } from '../engine/engine.js';
import { makeRandom } from '../engine/random.js';

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

// En klasse med Fordel på kolonnen X. values er fx 'AAAAAAB'.
function classInput(values, groupCount) {
  return {
    contractVersion: 3,
    view: 'home',
    students: [...values].map((v, i) => ({ _rowId: `r${i}`, X: v })),
    rules: [{ type: 'distribute', column: 'X' }],
    columnOrders: {},
    agreements: { together: [], avoid: [] },
    lockedGroups: [],
    size: { mode: 'count', count: groupCount },
    topics: [],
    budget: { maxSeconds: 2, maxAttempts: 20, minAttempts: 3 },
    seed: 1,
  };
}

test('grænsen regnet i hånden', () => {
  // 6 A og 1 B i grupper på 4 og 3: hver må have 2 A, så én gruppe må falde uden om.
  assert.equal(minMissesInPool([6, 1], [4, 3]), 1);
  // 5 A og 1 B i tre grupper på 2: hver må have 1 A. Én uden om giver plads
  // til 2 + 1 + 1 = 4 A, to uden om til 5. Svaret er 2.
  assert.equal(minMissesInPool([5, 1], [2, 2, 2]), 2);
  // 4 A og 4 B i to grupper på 4 går op.
  assert.equal(minMissesInPool([4, 4], [4, 4]), 0);
  // Tre værdier, men B og C har kun én elev hver: kun én gruppe kan få alle tre.
  assert.equal(minMissesInPool([6, 1, 1], [4, 4]), 1);
  // Ingen værdier (ingen har udfyldt kolonnen): intet at falde uden om.
  assert.equal(minMissesInPool([], [4, 4]), 0);
});

// Alle måder at dele eleverne i grupper med de givne størrelser, og det
// mindste antal grupper uden om dagens test blandt dem.
function trueMinMisses(task, sizes) {
  const groups = sizes.map(() => []);
  const groupPool = sizes.map(() => 0);
  let best = Infinity;
  const place = (i) => {
    if (i === task.n) {
      best = Math.min(best, measureDistribute(makeContext(task, groups, groupPool), task.rules[0]).misses);
      return;
    }
    for (let g = 0; g < groups.length; g++) {
      if (groups[g].length >= sizes[g]) continue;
      groups[g].push(i);
      place(i + 1);
      groups[g].pop();
    }
  };
  place(0);
  return best;
}

test('grænsen er aldrig over det mindst mulige (alle små klasser prøvet udtømmende)', () => {
  let checked = 0;
  let exact = 0;
  for (let n = 4; n <= 8; n++) {
    for (let k = 2; k <= 3; k++) {
      // Sammensætninger med to eller tre værdier.
      const mixes = [];
      for (let a = 1; a < n; a++) {
        mixes.push('A'.repeat(a) + 'B'.repeat(n - a));
        for (let b = 1; a + b < n; b++) if (b <= a && n - a - b <= b) mixes.push('A'.repeat(a) + 'B'.repeat(b) + 'C'.repeat(n - a - b));
      }
      for (const mix of mixes) {
        const task = buildTask(classInput(mix, k));
        const layout = computeLayout(task);
        const bound = computeBounds(task, layout).get(0).minMisses[0];
        const truth = trueMinMisses(task, layout.pools[0].sizes);
        assert.ok(bound <= truth, `${mix} i ${k} grupper: grænsen ${bound} er over det mulige ${truth}`);
        if (bound === truth) exact++;
        checked++;
      }
    }
  }
  assert.ok(checked >= 80, `kun ${checked} prøvet`);
  // I disse klasser (kun én regel) rammer grænsen præcist.
  assert.equal(exact, checked);
});

test('grænsen er aldrig over det, gyldige svar faktisk når (facit og den nuværende motor, sæt 1 og 2)', () => {
  let checked = 0;
  for (const [set, dirs] of [
    ['testdata/saet-1', ['testdata/saet-1-facit', 'testdata/saet-1-nuvaerende']],
    ['testdata/saet-2', ['testdata/saet-2-facit', 'testdata/saet-2-nuvaerende']],
  ]) {
    for (const file of readdirSync(set).filter((f) => f.endsWith('.json') && !f.startsWith('_'))) {
      const input = load(join(set, file));
      if (!input.rules.some((r) => r.type === 'distribute')) continue;
      const task = buildTask(input);
      const layout = computeLayout(task);
      if (checkFeasibility(task, layout).reasons.length || !layout.total || layout.wholeTask) continue;
      const bounds = computeBounds(task, layout);
      for (const dir of dirs) {
        if (!existsSync(join(dir, file))) continue;
        const answer = load(join(dir, file));
        if (!answer.groups) continue;
        const groups = answer.groups.map((g) => (g.members || g).map((id) => task.indexOf.get(id)).filter((s) => s !== undefined));
        // Svar med andre gruppestørrelser end opdelingens er ikke gyldige delinger.
        const sizes = (list) => list.slice().sort((a, b) => a - b).join(',');
        if (sizes(groups.map((m) => m.length)) !== sizes(layout.groups.map((g) => g.size))) continue;
        const groupPool = groups.map((m) => (m.length ? task.poolOf[m[0]] : 0));
        const ctx = makeContext(task, groups, groupPool);
        for (const rule of task.rules) {
          if (rule.type !== 'distribute') continue;
          const m = measureDistribute(ctx, rule);
          const { minMisses } = bounds.get(rule.index);
          minMisses.forEach((bound, p) => {
            const misses = m.groups.filter((g, i) => groupPool[i] === p && !g.met).length;
            assert.ok(misses >= bound, `${dir}/${file} regel ${rule.index} pulje ${p}: ${misses} uden om, men grænsen siger mindst ${bound}`);
            checked++;
          });
        }
      }
    }
  }
  assert.ok(checked > 300, `kun ${checked} tjekket`);
});

// Syv elever i grupper på 4 og 3.
function fourAndThree(letters) {
  const input = classInput(letters, 2);
  const task = buildTask(input);
  const layout = computeLayout(task);
  const groupPool = layout.groups.map((g) => g.pool);
  const { blocks } = checkFeasibility(task, layout);
  const bounds = computeBounds(task, layout);
  const baselines = computeBaselines(task, layout, groupPool);
  const judge = (groups) => {
    const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
    const [note] = postRunMessages(task, groups, evaluation, { layout, bounds, blocks });
    return { evaluation, note, atBest: atBestPossible(task, evaluation, bounds) };
  };
  return { input, task, layout, bounds, judge };
}

test('6 A og 1 B: tre A i hver er det retfærdige, også når dagens test hellere vil have fire og to', () => {
  const { layout, bounds, judge } = fourAndThree('AAAAAAB');
  assert.deepEqual(layout.pools[0].sizes, [4, 3]);
  assert.deepEqual(bounds.get(0).minMisses, [1]);
  // AAAB + AAA: tre A i begge grupper (højst 2 er tilladt), altså 2 uden om.
  const two = judge([[0, 1, 2, 6], [3, 4, 5]]);
  assert.equal(two.evaluation.results[0].value, 0, 'det retfærdige antal er nået');
  assert.equal(two.evaluation.results[0].misses, 2);
  assert.equal(two.note.evenAsPossible, true);
  assert.equal(two.note.text, 'Fordel på "X": grupperne er så lige, som klassen tillader (6 med "A" og 1 med "B" i 2 grupper).');
  assert.equal(two.atBest, false, 'motoren må ikke stoppe her');
});

test('fire A i den ene gruppe og to i den anden er skævt, selv om kun én gruppe er uden om dagens test', () => {
  // Til 22/12 2026 talte den som lige så retfærdig (4 af 7 pladser må få 4 A),
  // og så valgte motoren den, fordi færre grupper er uden om dagens test. Det
  // var grunden til, at 6 drenge i 6 grupper blev til 2, 2, 2, 0, 0, 0.
  const { judge } = fourAndThree('AAAAAAB');
  const one = judge([[0, 1, 2, 3], [4, 5, 6]]);
  assert.equal(one.evaluation.results[0].misses, 1);
  assert.equal(one.evaluation.results[0].value, 2, 'én A for meget og én for lidt');
  assert.equal(one.atBest, false);
});

test('én gruppe uden om, og én er det mindst mulige: motoren stopper', () => {
  // 5 A og 2 B: AAAB + AAB. Kun den første falder uden om (højst 2 A).
  const { judge } = fourAndThree('AAAAABB');
  const one = judge([[0, 1, 2, 5], [3, 4, 6]]);
  assert.equal(one.evaluation.results[0].value, 0);
  assert.equal(one.evaluation.results[0].misses, 1);
  assert.equal(one.note.unavoidable, true);
  assert.equal(one.note.evenAsPossible, true);
  assert.equal(one.atBest, true);
});

test('som appen (uden frø): motoren ender på tre A i hver gruppe i alle 30 kørsler', async () => {
  const { input, task } = fourAndThree('AAAAAAB');
  const realRandom = Math.random;
  try {
    for (let seed = 1; seed <= 30; seed++) {
      Math.random = makeRandom(seed);
      const answer = await run({ ...input, seed: null }, {});
      const groups = answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id)));
      const measure = measureDistribute(makeContext(task, groups, groups.map(() => 0)), task.rules[0]);
      assert.equal(measure.value, 0, `hovedfrø ${seed}`);
      assert.equal(answer.rules[0].met, true, 'retfærdigt er opfyldt (250)');
    }
  } finally {
    Math.random = realRandom;
  }
});

// Fundet i gennemgangen 22/12 2026: "Fordel Køn jævnt i grupperne" gav 6 drenge
// i 6 grupper som 2, 2, 2, 0, 0, 0 med et grønt mærke, når grupperne ikke var
// lige store. Noten før kørslen og specifikationens eksempel (13 piger i 6
// grupper: 2 eller 3) siger det modsatte.
test('Fordel: alle grupper får ⌊antal/grupper⌋ eller ⌈antal/grupper⌉, også når grupperne ikke er lige store', async () => {
  for (const [n, boys, target] of [[27, 6, 4], [30, 7, 4], [26, 6, 4], [29, 9, 3], [27, 13, 4], [33, 8, 5], [23, 17, 4]]) {
    const students = Array.from({ length: n }, (_, i) => ({ _rowId: `e${i}`, Køn: (i * 7) % n < boys ? 'Dreng' : 'Pige', Tal: String((i * 5) % 11) }));
    for (const rules of [[{ type: 'distribute', column: 'Køn' }], [{ type: 'balance', column: 'Tal' }, { type: 'distribute', column: 'Køn' }]]) {
      const answer = await run({
        contractVersion: 3, view: 'home', students, rules, columnOrders: {}, agreements: { together: [], avoid: [] }, lockedGroups: [],
        size: { mode: 'perGroup', target, adjust: 'plus' }, topics: [], budget: { maxSeconds: 10, maxAttempts: 20, minAttempts: 3 }, seed: 1,
      });
      const isBoy = new Set(students.filter((s) => s.Køn === 'Dreng').map((s) => s._rowId));
      const counts = answer.groups.map((g) => g.members.filter((id) => isBoy.has(id)).length);
      const k = counts.length;
      assert.ok(counts.every((c) => c >= Math.floor(boys / k) && c <= Math.ceil(boys / k)), `${n} elever, ${boys} drenge, ${rules.length} regler: ${counts}`);
    }
  }
});

// Matrix "Fuld" er én stor pulje uden grænser fra bounds.js. Grænsen regnes
// i postRunMessages ud fra hele opgaven og layoutets størrelser (gennemsyn 208).
// Før stod der aldrig "kunne ikke undgås" om Fordel i matrix "Fuld".
function wholeTaskCases() {
  const cases = [];
  for (const [set, dirs] of [
    ['testdata/saet-1', ['testdata/saet-1-facit', 'testdata/saet-1-nuvaerende']],
    ['testdata/saet-2', ['testdata/saet-2-facit', 'testdata/saet-2-nuvaerende']],
  ]) {
    for (const file of readdirSync(set).filter((f) => f.endsWith('.json') && !f.startsWith('_'))) {
      const input = load(join(set, file));
      if (!input.rules.some((r) => r.type === 'distribute')) continue;
      const task = buildTask(input);
      const layout = computeLayout(task);
      if (!layout.wholeTask || !layout.total || checkFeasibility(task, layout).reasons.length) continue;
      cases.push({ set, dirs, file, input, task, layout });
    }
  }
  return cases;
}

test('matrix "Fuld": grænsen er aldrig over det, gyldige svar og motoren faktisk når', async () => {
  let checked = 0;
  for (const { dirs, file, input, task, layout } of wholeTaskCases()) {
    assert.equal(task.pools.length, 1, `${file}: matrix har kun én pulje`);
    const answers = dirs.filter((dir) => existsSync(join(dir, file))).map((dir) => [dir, load(join(dir, file))]);
    answers.push(['motoren', await run(input)]);
    for (const [dir, answer] of answers) {
      if (!answer.groups) continue;
      const groups = answer.groups.map((g) => (g.members || g).map((id) => task.indexOf.get(id)).filter((s) => s !== undefined));
      const sizes = (list) => list.slice().sort((a, b) => a - b).join(',');
      if (sizes(groups.map((m) => m.length)) !== sizes(layout.pools[0].sizes)) {
        assert.notEqual(dir, 'motoren', `${file}: motorens grupper har andre størrelser end layoutet`);
        continue;
      }
      const ctx = makeContext(task, groups, groups.map(() => 0));
      for (const rule of task.rules) {
        if (rule.type !== 'distribute') continue;
        const bound = minMissesInPool([...poolValueCounts(task, rule)[0].values()], layout.pools[0].sizes);
        const misses = measureDistribute(ctx, rule).misses;
        assert.ok(misses >= bound, `${dir}/${file} regel ${rule.index}: ${misses} uden om, men grænsen siger mindst ${bound}`);
        checked++;
      }
    }
  }
  assert.ok(checked >= 50, `kun ${checked} tjekket`);
});

const fordelNotes = (input, answer) => answer.messages.filter((m) => m.code === 'rule-not-met' && input.rules[m.rule]?.type === 'distribute' && m.pool === null);

test('matrix "Fuld" med én gruppe: der er intet at fordele i, så noten kommer ikke', async () => {
  // 25 elever i én matrixgruppe: dagens test kan ikke bestås, men reglen er
  // opfyldt. Til 25/12 2026 stod der "så lige, som klassen tillader … i 1 gruppe".
  const input = load('testdata/saet-1/151-matrix-47.json');
  const answer = await run(input);
  const fordel = input.rules.map((r, i) => (r.type === 'distribute' ? i : -1)).filter((i) => i >= 0);
  assert.equal(fordel.length, 2);
  assert.deepEqual(fordelNotes(input, answer), []);
  for (const i of fordel) assert.equal(answer.rules[i].met, true);
});

// Kenneths ja 25/12 2026: går alle antal lige op, er grupperne helt ens, og
// tallene står i forvejen under reglen i opskriften. Så er der ingen note.
const kinds = (text) => text.split('').map((v, i) => ({ _rowId: `r${i}`, Køn: v }));
const homeInput = (text, target, more = {}) => ({
  contractVersion: 3, view: 'home', students: kinds(text),
  rules: [{ type: 'distribute', column: 'Køn' }], columnOrders: {},
  agreements: { together: [], avoid: [] }, lockedGroups: [],
  size: { mode: 'perGroup', target, adjust: 'plus' }, topics: [],
  budget: { maxSeconds: 1, maxAttempts: 3 }, seed: 1, ...more,
});

test('Fordel går helt op (3 D og 9 P i 3 grupper): opfyldt og ingen note', async () => {
  const answer = await run(homeInput('DDDPPPPPPPPP', 4), {});
  assert.equal(answer.groups.length, 3);
  assert.equal(answer.rules[0].met, true);
  assert.deepEqual(answer.messages, []);
});

test('Fordel går op for den ene værdi, men ikke for den anden: noten kommer', async () => {
  // 3 D går op i 3 grupper, 10 P gør ikke (4, 3 og 3).
  const input = homeInput('DDDPPPPPPPPPP', 4);
  const [note] = fordelNotes(input, await run(input, {}));
  assert.equal(note.text, 'Fordel på "Køn": grupperne er så lige, som klassen tillader (10 med "P" og 3 med "D" i 3 grupper).');
});

test('én ny gruppe ved siden af en låst: ingen note om, at den ene er så lige som muligt', async () => {
  const input = homeInput('DDDPPPPP', 8, { lockedGroups: [{ id: 'L1', number: 1, name: 'Gruppe 1', members: ['x1', 'x2'], topic: null }] });
  const answer = await run(input, {});
  assert.equal(answer.groups.length, 1);
  assert.equal(answer.rules[0].met, true);
  assert.deepEqual(fordelNotes(input, answer), []);
});

test('matrix "Fuld": "så lige, som klassen tillader", når det retfærdige antal selv er over dagens grænse', async () => {
  // 24 elever i 3 matrixgrupper på 8: Køn er uden om i alle 3 grupper.
  // minMissesInPool siger kun 2, og indtil 213. gennemsyn stod der derfor
  // "Prøv at danne igen". Men 14 piger i 3 grupper er mindst 4 i hver
  // (⌊14 / 3⌋), og dagens grænse er 3 (⌈8/3⌉). Så kan ingen gruppe bestå
  // i en retfærdig deling, og en ny dannelse hjælper ikke.
  // At "kunne ikke undgås" altid hviler på et bevis, tjekker sæt 1-testen i
  // messages.test.mjs.
  const input = load('testdata/saet-1/014-rigtig-realistisk-matrix.json');
  const task = buildTask(input);
  const layout = computeLayout(task);
  const counts = [...poolValueCounts(task, task.rules[0])[0].values()];
  assert.equal(minMissesInPool(counts, layout.pools[0].sizes), 2);
  const answer = await run(input);
  const [note] = fordelNotes(input, answer);
  assert.equal(note.text, 'Fordel på "Køn": grupperne er så lige, som klassen tillader (14 med "Pige", 9 med "Dreng" og 1 med "Andet" i 3 grupper).');
  assert.equal(note.unavoidable, true);
  assert.equal(answer.rules[0].met, true);
});

test('matrix "Fuld": ikke "kunne ikke undgås", når det retfærdige antal ikke er nået', async () => {
  // Sprog er uden om dagens test i 1 gruppe, og grænsen siger 1, men Fordels tal
  // er ikke 0: en anden deling kunne være mere retfærdig. Noten nævner begge de
  // skæve grupper, også den, der tilfældigvis består dagens test.
  const input = load('testdata/saet-1/263-matrix-159.json');
  const answer = await run(input);
  const note = fordelNotes(input, answer).find((m) => input.rules[m.rule].column === 'Sprog');
  assert.match(note.text, /går ikke helt op i 2 grupper /);
  const task = buildTask(input);
  const groups = answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id)));
  const rule = task.rules.find((r) => r.index === note.rule);
  assert.ok(measureDistribute(makeContext(task, groups, groups.map(() => 0)), rule).value > 0);
  assert.equal(note.unavoidable, false);
});
