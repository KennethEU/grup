// Vagter for tre steder i search.js, som ingen anden test så (246, 201. gennemsyn).
//
// En mutationstest af search.js (27 bevidste fejl, én ad gangen) viste, at
// disse tre kunne fjernes eller gøres løsere, uden at test:motor blev rød:
//   1. Pakningstjekket i opbygningen (en blok lægges kun, hvor resten af
//      blokkene stadig kan pakkes). Uden det svarede motoren "kan ikke lade
//      sig gøre" i 18 af 20 frø på klassen herunder, som sagtens kan dannes.
//   2. Matrix "Fuld": hver kilde skal holdes inden for q…q+1 pr. gruppe
//      (sourceOk). Søgningen vælger aldrig et skævt bytte på testdata, så
//      grænsen prøves her direkte.
//   3. isBest: når delingen er den bedst mulige, rystes der ikke mere. Uden
//      det bliver svaret det samme, men motoren bruger hele budgettet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines } from '../engine/rules.js';
import { Attempt } from '../engine/search.js';
import { run } from '../engine/engine.js';

function attemptFor(input, seed = 1) {
  const task = buildTask(input);
  const layout = computeLayout(task);
  const feas = checkFeasibility(task, layout);
  assert.deepEqual(feas.reasons, [], 'klassen skal kunne dannes');
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool, 20);
  return new Attempt(task, layout, feas.blocks, baselines, seed);
}

test('Skal sammen: blokke på 3, 3, 2, 2 og 2 i to grupper på 6 dannes i hvert frø', async () => {
  // Kun 3+3 | 2+2+2 går op. Lægges den anden blok på 3 i den tomme gruppe
  // (det, Fordel køn helst vil), kan de tre blokke på 2 ikke være der.
  const students = Array.from({ length: 12 }, (_, k) => ({ _rowId: 's' + k, Køn: k % 2 ? 'Dreng' : 'Pige' }));
  const ids = students.map((s) => s._rowId);
  const together = [ids.slice(0, 3), ids.slice(3, 6), ids.slice(6, 8), ids.slice(8, 10), ids.slice(10, 12)];
  const input = {
    contractVersion: 2, view: 'home', students, rules: [{ type: 'distribute', column: 'Køn' }], columnOrders: {},
    agreements: { together, avoid: [] }, lockedGroups: [], size: { mode: 'perGroup', target: 6, adjust: 'plus' }, topics: [], matrix: null,
  };
  for (let seed = 1; seed <= 10; seed++) {
    const answer = await run({ ...input, seed, budget: { maxSeconds: 5, maxAttempts: 2, minAttempts: 1 } }, {});
    assert.equal(answer.status, 'ok', `frø ${seed}: ${answer.status}`);
    assert.deepEqual(answer.groups.map((g) => g.members.length), [6, 6], `frø ${seed}`);
    for (const block of together) {
      const homes = new Set(block.map((id) => answer.groups.findIndex((g) => g.members.includes(id))));
      assert.equal(homes.size, 1, `frø ${seed}: blokken ${block} er delt`);
    }
  }
});

test('matrix "Fuld": sourceOk og swapOk holder hver kilde inden for q…q+1', () => {
  const input = JSON.parse(readFileSync(new URL('../testdata/saet-1/014-rigtig-realistisk-matrix.json', import.meta.url), 'utf8'));
  assert.equal(input.size.mode, 'full');
  const attempt = attemptFor(input);
  assert.ok(attempt.matrixFull);
  attempt.build();
  const { task, state, G } = attempt;
  const sources = task.matrix.sources;
  // Tæl selv, uafhængigt af attempt.sourceCount.
  const count = (src, g) => state.members[g].filter((x) => attempt.sourceOf[x] === src).length;
  let blockedFrom = 0;
  let blockedTo = 0;
  let allowed = 0;
  for (let s = 0; s < task.n; s++) {
    const src = attempt.sourceOf[s];
    if (src < 0) continue;
    const low = Math.floor(sources[src].members.length / G);
    const g = state.groupOf[s];
    for (let h = 0; h < G; h++) {
      if (h === g) continue;
      const fromOk = count(src, g) - 1 >= low;
      const toOk = count(src, h) + 1 <= low + 1;
      assert.equal(attempt.sourceOk(s, g, h), fromOk && toOk, `elev ${s} fra ${g} til ${h}`);
      if (!fromOk) blockedFrom++;
      else if (!toOk) blockedTo++;
      else allowed++;
    }
  }
  // Testen skal faktisk have prøvet begge grænser og et tilladt træk.
  assert.ok(blockedFrom > 0 && blockedTo > 0 && allowed > 0, `fra ${blockedFrom}, til ${blockedTo}, tilladt ${allowed}`);
  // Et bytte mellem to fra samme kilde er altid i orden; ellers skal begge træk være det.
  for (let s = 0; s < task.n; s++) {
    for (let t = s + 1; t < task.n; t++) {
      const g = state.groupOf[s];
      const h = state.groupOf[t];
      if (g === h) continue;
      const same = attempt.sourceOf[s] === attempt.sourceOf[t];
      assert.equal(attempt.swapOk(s, t, g, h), same || (attempt.sourceOk(s, g, h) && attempt.sourceOk(t, h, g)), `bytte ${s} og ${t}`);
    }
  }
});

test('isBest: når delingen er den bedst mulige, rystes der ikke', async () => {
  const input = JSON.parse(readFileSync(new URL('../testdata/saet-1/001-rigtig-realistisk-koen.json', import.meta.url), 'utf8'));
  const params = { shakes: 200, evaluationLimit: 1e9, stale: 200 };
  const shaken = async (isBest) => {
    const attempt = attemptFor(input);
    // Tæl ryst-runderne (loggen kan ikke bruges: værre runder rulles tilbage).
    let shakes = 0;
    const shake = attempt.shake.bind(attempt);
    attempt.shake = (size) => {
      shakes++;
      return shake(size);
    };
    await attempt.run({ ...params, isBest });
    return shakes;
  };
  assert.ok((await shaken(() => false)) > 0, 'uden isBest skal der rystes (ellers prøver testen intet)');
  assert.equal(await shaken(() => true), 0);
});
