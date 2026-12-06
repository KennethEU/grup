// De små tællere (modules.js) holdes ved lige bytte for bytte. To ting, som
// de andre tests ikke så (fundet ved mutationstest af modules.js, 194.
// gennemsyn):
//
// 1. Saml-trinnet sammenlignes ikke med den præcise måling i state.test.mjs
//    (tallet er kun det samme på nær en fast størrelse). Derfor kunne en fejl
//    i Saml på teksts tæller gå igennem. Her sammenlignes tællerne efter mange
//    bytninger i stedet med tællere, der er bygget forfra af de samme grupper.
//    Det gælder ALLE moduler og alle trin.
// 2. after() prøves i søgningen kun, når alle grupper er gjort op (settle).
//    Fordels og Fordels dagens tests egne veje for "størrelsen er ændret
//    siden sidst" blev derfor aldrig kørt. Her prøves after() på tællere,
//    der lige er bygget og aldrig gjort op.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines } from '../engine/rules.js';
import { Attempt } from '../engine/search.js';
import { buildModules } from '../engine/modules.js';
import { makeRandom, randomInt } from '../engine/random.js';

const close = (a, b) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));

function attemptFor(input) {
  const task = buildTask(input);
  const layout = computeLayout(task);
  const feas = checkFeasibility(task, layout);
  if (feas.reasons.length || layout.total === 0) return null;
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool, 20);
  const attempt = new Attempt(task, layout, feas.blocks, baselines, 1);
  attempt.build();
  return { attempt, task, layout, baselines };
}

// Nye tællere for de samme grupper, bygget som state.js gør (størrelsen
// tælles op, før eleven lægges ind). De gøres ikke op (ingen settle).
function freshModel(task, layout, baselines, lists) {
  const model = buildModules(task, layout, baselines);
  lists.forEach((members, g) => {
    for (const s of members) {
      model.size[g]++;
      for (const m of model.modules) m.add(s, g);
    }
  });
  return model;
}

// Antal Saml-med-tal-regler, hvis tekstdel er tjekket mod optællingen.
let checkedTexts = 0;

function inputsOf(SET) {
  return readdirSync(SET)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .sort()
    .map((f) => [f, JSON.parse(readFileSync(join(SET, f), 'utf8'))]);
}

// Bytter tilfældigt i et forsøg og sammenligner så hver tæller med en,
// der er bygget forfra af de samme grupper. Giver antallet af moduler med
// Saml på tekst, eller -1, når der ingen grupper dannes.
function keptEqualsFresh(file, input, seed) {
  const built = attemptFor(input);
  if (!built) return -1;
  const { attempt, task, layout, baselines } = built;
  const state = attempt.state;
  const random = makeRandom(seed);
  for (let k = 0; k < 80; k++) {
    const s = randomInt(random, task.n);
    const t = randomInt(random, task.n);
    const g = state.groupOf[s];
    const h = state.groupOf[t];
    if (g === h || attempt.groupPool[g] !== attempt.groupPool[h]) continue;
    if (attempt.blockOf[s] >= 0 || attempt.blockOf[t] >= 0) continue;
    state.commitMoves([s, h, t, g]);
    // Af og til én elev alene, så størrelserne skifter.
    if (k % 13 === 6 && !attempt.matrixFull) {
      const x = randomInt(random, task.n);
      const from = state.groupOf[x];
      const groups = attempt.groupsOfPool[attempt.groupPool[from]];
      const to = groups[randomInt(random, groups.length)];
      if (to !== from && attempt.blockOf[x] < 0 && state.size[from] > 1) state.commitMoves([x, to]);
    }
  }
  const fresh = freshModel(task, layout, baselines, state.groupsAsLists());
  assert.equal(fresh.modules.length, state.modules.length);
  let collectTexts = 0;
  fresh.modules.forEach((m, i) => {
    const rule = task.rules.find((r) => r.index === m.rule);
    if (rule?.type === 'group_sort' && rule.mode === 'text') collectTexts++;
    for (let g = 0; g < fresh.G; g++) {
      const kept = state.modules[i].value(g);
      const anew = m.value(g);
      assert.ok(close(kept, anew), `${file}: regel ${m.rule} på trin ${m.level} (${fresh.levels[m.level].kind}), gruppe ${g}: ${kept} efter bytninger, ${anew} bygget forfra`);
    }
  });
  // Saml med tal: en gruppe uden tal tæller sine forskellige tekster (gange
  // en fast vægt). Det tjekkes mod en optælling her, uafhængigt af tællerne.
  const lists = state.groupsAsLists();
  fresh.modules.forEach((m) => {
    const rule = task.rules.find((r) => r.index === m.rule);
    if (rule?.type !== 'group_sort' || rule.mode !== 'numeric') return;
    // Vægten er 0, når Saml-tekst ikke kan gøres bedre end ved start
    // (grundlinjen er 0). Så giver alle grupper 0, og der er intet at tjekke.
    const found = [];
    lists.forEach((members, g) => {
      if (members.some((s) => rule.num[s] === rule.num[s])) return;
      const texts = new Set(members.map((s) => rule.textId[s]).filter((v) => v >= 0)).size;
      found.push([g, texts, m.value(g)]);
    });
    if (found.every(([, , value]) => value === 0)) return;
    const [, texts0, value0] = found.find(([, texts]) => texts > 0) ?? [];
    const perText = value0 / texts0;
    for (const [g, texts, value] of found) {
      assert.ok(perText > 0 && close(value, perText * texts), `${file}: gruppe ${g} har ${texts} tekster, men tælleren giver ${value}`);
    }
    checkedTexts++;
  });
  return collectTexts;
}

for (const SET of ['testdata/saet-1', 'testdata/saet-2']) {
  test(`tællerne efter mange bytninger = tællerne bygget forfra, på alle trin (${SET})`, () => {
    let inputs = 0;
    let collectTexts = 0;
    for (const [file, input] of inputsOf(SET)) {
      const found = keptEqualsFresh(file, input, 3);
      if (found < 0) continue;
      collectTexts += found;
      inputs++;
    }
    assert.ok(inputs > 250, `kun ${inputs} input`);
    assert.ok(collectTexts > 30, `kun ${collectTexts} med Saml på tekst`);
  });

  test(`after() på tællere, der aldrig er gjort op = at bytte og læse value() (${SET})`, () => {
    let swaps = 0;
    for (const [file, input] of inputsOf(SET)) {
      const built = attemptFor(input);
      if (!built) continue;
      const { attempt, task, layout, baselines } = built;
      const lists = attempt.state.groupsAsLists();
      const groupOf = Int32Array.from(attempt.state.groupOf);
      const random = makeRandom(17);
      // Nye tællere for hver prøve: så har ingen gruppe et mellemlager endnu.
      for (let k = 0; k < 6; k++) {
        const s = randomInt(random, task.n);
        const t = randomInt(random, task.n);
        const g = groupOf[s];
        const h = groupOf[t];
        if (g < 0 || h < 0 || g === h) continue;
        const model = freshModel(task, layout, baselines, lists);
        const predicted = model.modules.map((m) => [m.after(g, s, t), m.after(h, t, s)]);
        for (const m of model.modules) {
          m.remove(s, g);
          m.remove(t, h);
          m.add(t, g);
          m.add(s, h);
        }
        model.modules.forEach((m, i) => {
          const got = [m.value(g), m.value(h)];
          assert.ok(close(predicted[i][0], got[0]) && close(predicted[i][1], got[1]), `${file}: regel ${m.rule} på trin ${m.level} (${model.levels[m.level].kind}): after gav ${predicted[i]}, men grupperne blev ${got}`);
        });
        swaps++;
      }
    }
    assert.ok(swaps > 1000, `kun ${swaps} bytninger`);
  });
}

// Saml på en kolonne med både tal og tekst: grupper uden tal tæller deres
// tekster. Sættene har næsten ingen af dem, så her laves små klasser, hvor
// det sker tit (og hvor den første værdi ofte er en tekst).
test('Saml på tal og tekst blandet: tællerne efter bytninger = bygget forfra', () => {
  const random = makeRandom(23);
  const cells = ['Syg', 'Fritaget', 'Syg', '2', '7', '12', ''];
  let inputs = 0;
  const before = checkedTexts;
  for (let k = 0; k < 300; k++) {
    const n = 6 + randomInt(random, 9);
    const students = Array.from({ length: n }, (_, i) => ({
      _rowId: `e${i}`,
      Karakter: cells[randomInt(random, cells.length)],
      Farve: ['Rød', 'Blå', 'Grøn'][randomInt(random, 3)],
    }));
    const input = {
      contractVersion: 3,
      view: 'home',
      students,
      rules: [{ type: 'group_sort', column: 'Karakter' }, { type: 'distribute', column: 'Farve' }],
      agreements: { avoid: [], together: [] },
      size: { mode: 'count', count: 2 + randomInt(random, 3) },
      locked: [],
      topics: [],
      seed: 1,
      budget: { maxSeconds: 2, maxAttempts: 2 },
    };
    if (keptEqualsFresh(`blandet klasse ${k}`, input, k) >= 0) inputs++;
  }
  assert.ok(inputs > 250, `kun ${inputs} klasser`);
  assert.ok(checkedTexts - before > 30, `kun ${checkedTexts - before} tekstdele tjekket`);
});
