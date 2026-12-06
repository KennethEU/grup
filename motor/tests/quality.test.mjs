// Kvalitetsvagten: motoren må aldrig vælge dårligere grupper end før.
//
// Før denne test kunne en motor, der valgte dårligere, bestå alle tests: et
// omvendt compare() i state.js gik igennem hele test:motor (199. gennemsyn).
// Testene her er mutationstestet med fire bevidste fejl i søgningen (omvendt
// compare, forbedringer afvist, det dårligste forsøg valgt, det værste skridt
// valgt); alle fire gør den første test rød. De to klasser i testdata/blokke/
// (kun Skal sammen-par) gør også et bortfaldent bytte af to blokke rødt (202.).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines, evaluate, compareVectors } from '../engine/rules.js';
import { run } from '../engine/engine.js';
import { BASELINE_FILE, measureFile } from '../tools/quality-baseline.mjs';

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));
const show = (v) => JSON.stringify(v.map((x) => +x.toFixed(4)));

test('svære klasser i sæt 1 og blokke/: aldrig dårligere end grundlinjen (frø 1, tre forsøg)', async () => {
  const { vectors } = load(BASELINE_FILE);
  const files = Object.keys(vectors);
  assert.ok(files.length >= 100, `grundlinjen har kun ${files.length} klasser`);
  const worse = [];
  for (const file of files) {
    const result = await measureFile(file);
    assert.ok(result?.vector, `${file}: motoren gav intet svar`);
    // Lavere er bedre. Bedre end grundlinjen er fint.
    if (compareVectors(result.vector, vectors[file]) > 0) {
      worse.push(`${file}: nu ${show(result.vector)}, før ${show(vectors[file])}`);
    }
  }
  assert.deepEqual(worse, [], 'Motoren er blevet dårligere. Er det med vilje, så kør node tools/quality-baseline.mjs og forklar det i commit-beskeden.');
});

// De plantede klasser har en perfekt deling (0 på alle regler). Motoren skal
// finde en lige så god. Det er en billig røgtest: opbygningen løser dem i
// første forsøg, så den prøver ikke søgningen (to af de fire fejl ovenfor
// slipper igennem her).
test('plantede klasser i sæt 1 og 2: motoren når facit', async () => {
  const missed = [];
  let checked = 0;
  for (const set of ['saet-1', 'saet-2']) {
    const facitDir = `testdata/${set}-facit`;
    for (const file of readdirSync(facitDir).filter((f) => f.endsWith('.json')).sort()) {
      const input = load(`testdata/${set}/${file}`);
      const task = buildTask(input);
      const layout = computeLayout(task);
      const { reasons, blocks } = checkFeasibility(task, layout);
      if (reasons.length || !layout.total) continue;
      const groupPool = layout.groups.map((g) => g.pool);
      const baselines = computeBaselines(task, layout, groupPool);
      const measure = (answer) =>
        evaluate(task, answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id))), groupPool, blocks, baselines, { tieBreak: false }).vector;
      const facit = measure(load(join(facitDir, file)));
      const answer = await run({ ...input, seed: 1, budget: { maxSeconds: 120, maxAttempts: 3, minAttempts: 1 } }, {});
      assert.ok(answer.groups, `${set}/${file}: intet svar`);
      const got = measure(answer);
      if (compareVectors(got, facit) > 0) missed.push(`${set}/${file}: ${show(got)} mod facit ${show(facit)}`);
      checked++;
    }
  }
  assert.equal(checked, 96);
  assert.deepEqual(missed, []);
});
