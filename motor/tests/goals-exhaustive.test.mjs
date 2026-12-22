// Målene oppefra (545.) mod ALLE delinger af små klasser (575. gennemsyn,
// 22/12 2026). goal-met.test.mjs prøver udvalgte klasser. Her dannes mange
// tilfældige på 6 til 10 elever, og hver mulig deling måles:
//   1. motoren ender på den bedste deling efter rangordenen,
//   2. dommeren er enig om, hvilke mål der er opfyldt, i begge delinger,
//   3. "Det kunne ikke undgås" om et mål står kun, når ingen deling opfylder det.
// Til sidst søgningens egne tællere, når gruppernes størrelser også skifter
// (state.test.mjs bytter kun elever én til én).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines, evaluate, compareVectors, levelPlan } from '../engine/rules.js';
import { Attempt } from '../engine/search.js';
import { run } from '../engine/engine.js';
import { judge } from '../judge/judge.mjs';
import { makeRandom, randomInt } from '../engine/random.js';

const GOALS = [
  { type: 'balance', column: 'Tal' }, { type: 'balance', column: 'Niveau' },
  { type: 'minimizediff', column: 'Tal' }, { type: 'minimizediff', column: 'Niveau' },
  { type: 'distribute', column: 'Farve' }, { type: 'distribute', column: 'Niveau' },
];

// En tilfældig klasse med 1 til 3 mål. Hold bruges kun, når split er sand.
function randomInput(random, n, split = false) {
  const pick = (list) => list[randomInt(random, list.length)];
  const students = Array.from({ length: n }, (_, i) => ({
    _rowId: 'e' + i,
    Navn: 'Elev ' + i,
    Farve: pick(['Rød', 'Blå', 'Rød', 'Blå', 'Grøn', '']),
    Niveau: pick(['Lav', 'Middel', 'Høj', 'Middel', '']),
    Tal: pick(['0', '1', '2', '2', '4', '7', '10', '12', '', '3,5']),
    Hold: pick(['A', 'B']),
  }));
  const rules = split ? [{ type: 'aggregate', column: 'Hold' }] : [];
  for (let i = 1 + randomInt(random, 3); i > 0; i--) {
    const rule = pick(GOALS);
    if (!rules.includes(rule)) rules.push(rule);
  }
  return {
    contractVersion: 3, view: 'home', students, rules, columnOrders: { Niveau: ['Lav', 'Middel', 'Høj'] },
    agreements: { together: randomInt(random, 2) ? [['e0', 'e1']] : [], avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: pick([2, 3, 4]), adjust: 'plus' }, topics: [], matrix: null,
    budget: { maxSeconds: 120, maxAttempts: 10, minAttempts: 10 }, seed: 1,
  };
}

function prepare(input) {
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { reasons, blocks } = checkFeasibility(task, layout);
  if (reasons.length || layout.total < 2) return null;
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  return {
    task, layout, blocks, groupPool, baselines, plan: levelPlan(task),
    measure: (groups) => evaluate(task, groups, groupPool, blocks, baselines, { tieBreak: false }).vector,
  };
}

// Kalder visit med hver deling, hvor Skal sammen-blokkene står samlet. To tomme
// grupper af samme størrelse er ens, så kun den første prøves.
function everyGrouping(n, sizes, blocks, visit) {
  const groups = sizes.map(() => []);
  const together = () => blocks.every((block) => groups.some((g) => block.every((s) => g.includes(s))));
  (function place(s) {
    if (s === n) {
      if (together()) visit(groups);
      return;
    }
    groups.forEach((g, i) => {
      if (g.length === sizes[i]) return;
      if (!g.length && groups.some((h, k) => k < i && !h.length && sizes[k] === sizes[i])) return;
      g.push(s);
      place(s + 1);
      g.pop();
    });
  })(0);
}

test('små klasser: motoren rammer den bedste af alle delinger, og noterne taler sandt', async () => {
  const random = makeRandom(575);
  let classes = 0;
  let unavoidable = 0;
  let givesWay = 0; // mål, der kunne opfyldes, men viger for et over sig
  for (let k = 0; k < 250; k++) {
    const input = randomInput(random, 6 + randomInt(random, 5));
    const ready = prepare(input);
    if (!ready) continue;
    const { task, layout, blocks, plan, measure } = ready;
    let best = null;
    let bestGroups = null;
    const lowest = plan.map(() => Infinity);
    everyGrouping(task.n, layout.pools[0].sizes, blocks, (groups) => {
      const vector = measure(groups);
      vector.forEach((x, i) => { lowest[i] = Math.min(lowest[i], x); });
      if (best && compareVectors(vector, best) >= 0) return;
      best = vector;
      bestGroups = groups.map((g) => g.slice());
    });
    const answer = await run(input, {});
    const got = measure(answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id))));
    const label = `klasse ${k} (${input.rules.map((r) => `${r.type} ${r.column}`)})`;
    assert.equal(compareVectors(got, best), 0, `${label}: ${got} mod ${best}`);

    const goalMet = plan.flatMap((level, i) => (level.kind === 'goalMet' ? [i] : []));
    const unmetByJudge = (a) => judge(input, a, { samples: 20 }).precedence.steps.filter((s) => s.step === 4.8).map((s) => s.value);
    const asAnswer = { ...answer, groups: answer.groups.map((g, i) => ({ ...g, members: bestGroups[i].map((s) => 'e' + s) })) };
    assert.deepEqual(unmetByJudge(answer), goalMet.map((i) => got[i]), label);
    assert.deepEqual(unmetByJudge(asAnswer), goalMet.map((i) => best[i]), label);

    givesWay += goalMet.filter((i) => best[i] > lowest[i]).length;
    for (const m of answer.messages) {
      // "Så lige, som klassen tillader" er en opfyldt Fordel, ikke en brudt.
      if (m.code !== 'rule-not-met' || !m.unavoidable || /så lige, som/.test(m.text)) continue;
      const level = plan.findIndex((l) => l.kind === 'goalMet' && l.rule === m.rule);
      assert.ok(lowest[level] > 0, `${label}: kunne undgås: ${m.text}`);
      unavoidable++;
    }
    classes++;
  }
  // Prøven skal ramme det, den er til for.
  assert.ok(classes > 200, `kun ${classes} klasser`);
  assert.ok(unavoidable > 30, `kun ${unavoidable} "kunne ikke undgås"`);
  assert.ok(givesWay > 10, `kun ${givesWay} mål gav efter for et over sig`);
});

test('tællerne for "er målet opfyldt" passer, også når elever flyttes alene', () => {
  const random = makeRandom(576);
  let changes = 0;
  let pools = 0;
  for (let k = 0; k < 300; k++) {
    const ready = prepare(randomInput(random, 10 + randomInt(random, 20), k % 2 === 0));
    if (!ready) continue;
    const { task, layout, blocks, groupPool, baselines, plan, measure } = ready;
    if (layout.pools.length > 1) pools++;
    const attempt = new Attempt(task, layout, blocks, baselines, k);
    attempt.build();
    const { state } = attempt;
    let last = null;
    for (let step = 0; step < 30; step++) {
      const s = randomInt(random, task.n);
      const from = state.groupOf[s];
      const choices = attempt.groupsOfPool[groupPool[from]];
      const to = choices[randomInt(random, choices.length)];
      if (to === from || attempt.blockOf[s] >= 0 || state.size[from] < 2) continue;
      const tried = Float64Array.from(state.tryMoves([s, to]));
      const done = state.commitMoves([s, to]);
      const vector = measure(state.groupsAsLists());
      plan.forEach((level, i) => {
        if (level.kind !== 'goalMet') return;
        assert.equal(tried[i], done[i], `klasse ${k}: prøv og gør er uenige om regel ${level.rule}`);
        assert.equal(state.totals[i], vector[i], `klasse ${k}, skridt ${step}, regel ${level.rule}`);
        if (last && last[i] !== vector[i]) changes++;
      });
      last = vector;
    }
  }
  assert.ok(pools > 50, `kun ${pools} klasser med flere puljer`);
  assert.ok(changes > 200, `kun ${changes} skift`);
});
