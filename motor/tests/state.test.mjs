// Trin 2: de små tællere (modules.js) skal give samme tal som den præcise
// måling (rules.js), også efter mange bytninger og flytninger. Og "prøv"
// (tryMoves) skal give præcis den ændring, som "gør" (commitMoves) giver.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines, evaluate } from '../engine/rules.js';
import { Attempt } from '../engine/search.js';
import { makeRandom, randomInt } from '../engine/random.js';

const SET = 'testdata/saet-1';
const files = readdirSync(SET).filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort();

const close = (a, b) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));

test('tællerne = den præcise måling efter tilfældige bytninger (alle input i sæt 1)', () => {
  let checked = 0;
  for (const file of files) {
    const input = JSON.parse(readFileSync(join(SET, file), 'utf8'));
    const task = buildTask(input);
    const layout = computeLayout(task);
    const feas = checkFeasibility(task, layout);
    if (feas.reasons.length || layout.total === 0) continue;
    const groupPool = layout.groups.map((g) => g.pool);
    const baselines = computeBaselines(task, layout, groupPool, 20);
    const attempt = new Attempt(task, layout, feas.blocks, baselines, 1);
    attempt.build();
    const state = attempt.state;
    const random = makeRandom(7);
    const check = () => {
      const exact = evaluate(task, state.groupsAsLists(), groupPool, feas.blocks, baselines);
      state.model.levels.forEach((level, l) => {
        if (level.kind === 'collect') return; // Saml: tal + en fast størrelse
        assert.ok(close(state.totals[l], exact.vector[l]), `${file} trin ${l}: ${state.totals[l]} ≠ ${exact.vector[l]}`);
      });
    };
    check();
    for (let k = 0; k < 60; k++) {
      // En tilfældig bytning af to enkelte elever i samme pulje.
      const s = randomInt(random, task.n);
      const t = randomInt(random, task.n);
      const g = state.groupOf[s];
      const h = state.groupOf[t];
      if (g === h || attempt.groupPool[g] !== attempt.groupPool[h]) continue;
      if (attempt.blockOf[s] >= 0 || attempt.blockOf[t] >= 0) continue;
      const moves = [s, h, t, g];
      const tried = Float64Array.from(state.tryMoves(moves));
      const done = state.commitMoves(moves);
      tried.forEach((d, l) => assert.ok(close(d, done[l]), `${file}: prøv ≠ gør på trin ${l}`));
    }
    check();
    checked++;
  }
  assert.ok(checked > 250);
});

// 199. gennemsyn (246): mutationstest af state.js. Rangordenens
// sammenligninger (sign, compare), arbejdstælleren (evaluations, motorens
// budget) og lastRule (afspilningens "hvilken regel blev bedre") kunne
// ændres, uden at en eneste motortest blev rød. Fx bestod et omvendt
// compare() hele test:motor. Testene herunder bruger en lille, opdigtet
// model, så hvert tal kan regnes i hovedet.
import { State } from '../engine/state.js';

// En regel, hvor elev s i gruppe g koster cost[s][g]. Gruppens tal er
// summen over dens elever.
function tableModule(rule, level, cost, G) {
  const sum = new Float64Array(G);
  return {
    rule,
    level,
    weight: 1,
    add(s, g) { sum[g] += cost[s][g]; },
    remove(s, g) { sum[g] -= cost[s][g]; },
    value(g) { return sum[g]; },
    after(g, out, inn) { return sum[g] - cost[out][g] + cost[inn][g]; },
  };
}

// To elever, to grupper; elev 0 i gruppe 0 og elev 1 i gruppe 1. Trin 0 er
// et tungt trin (hele tal), trin 1 er målene (kommatal).
function smallState(modules) {
  const G = 2;
  const model = {
    G,
    modules: modules.map((m) => tableModule(m.rule, m.level, m.cost, G)),
    levels: [{ kind: 'avoid' }, { kind: 'goals' }],
    size: new Int32Array(G),
  };
  const state = new State({ n: 2 }, null, model);
  state.raw(0, 0);
  state.raw(1, 1);
  state.recompute();
  return state;
}

test('sign: én enhed på et tungt trin tæller; små kommatal tæller på målene', () => {
  const state = smallState([]);
  assert.equal(state.sign([-1, 0]), -1);
  assert.equal(state.sign([1, 0]), 1);
  assert.equal(state.sign([0, -1e-6]), -1);
  assert.equal(state.sign([0, 1e-6]), 1);
  // Regnestøj på et tungt trin er ingen ændring; så afgør målene.
  assert.equal(state.sign([0.4, -1e-6]), -1);
  assert.equal(state.sign([-0.4, 1e-6]), 1);
  assert.equal(state.sign([0, 0]), 0);
  // Det tunge trin går forud for målene.
  assert.equal(state.sign([-1, 50]), -1);
  assert.equal(state.sign([1, -50]), 1);
});

test('compare: negativ, når a er bedst, og det første trin med en forskel afgør', () => {
  const state = smallState([]);
  assert.equal(state.compare([-1, 5], [0, 0]), -1);
  assert.equal(state.compare([0, 0], [-1, 5]), 1);
  assert.equal(state.compare([3, 0], [2, 0]), 1);
  assert.equal(state.compare([0, -1e-6], [0, 0]), -1);
  assert.equal(state.compare([0, 0], [0, -1e-6]), 1);
  assert.equal(state.compare([2.3, -1e-6], [2, 0]), -1);
  assert.equal(state.compare([1, 7], [1, 7]), 0);
});

test('evaluations: hvert prøvet bytte tæller én; et gjort tæller ikke', () => {
  const state = smallState([{ rule: 'A', level: 0, cost: [[0, 1], [1, 0]] }]);
  assert.equal(state.evaluations, 0);
  state.tryMoves([0, 1]);
  assert.equal(state.evaluations, 1);
  state.trySwap(0, 1);
  assert.equal(state.evaluations, 2);
  state.commitMoves([0, 1, 1, 0]);
  assert.equal(state.evaluations, 2);
});

test('lastRule: den regel, der blev mest bedre på det første trin, der ændrede sig', () => {
  // Elev 0 fra gruppe 0 til 1: B bliver 1 bedre og A 3 bedre på trin 0;
  // C bliver 10 bedre på målene (trin 1), men trin 0 afgør.
  const state = smallState([
    { rule: 'B', level: 0, cost: [[5, 4], [0, 0]] },
    { rule: 'A', level: 0, cost: [[5, 2], [0, 0]] },
    { rule: 'C', level: 1, cost: [[0, -10], [0, 0]] },
  ]);
  const delta = state.commitMoves([0, 1]);
  assert.deepEqual(Array.from(delta), [-4, -10]);
  assert.equal(state.lastRule, 'A');
  assert.deepEqual(Array.from(state.totals), [10 - 4, -10]);

  // Ingen ændring på noget trin: ingen regel.
  const still = smallState([{ rule: 'A', level: 0, cost: [[1, 1], [1, 1]] }]);
  still.commitMoves([0, 1]);
  assert.equal(still.lastRule, null);

  // Bliver det værre (fx et bytte, der skal gøres), nævnes den regel, der
  // blev mindst værre.
  const worse = smallState([
    { rule: 'A', level: 0, cost: [[0, 3], [0, 0]] },
    { rule: 'B', level: 0, cost: [[0, 1], [0, 0]] },
  ]);
  worse.commitMoves([0, 1]);
  assert.equal(worse.lastRule, 'B');
});
