// 584. og 586. (Kenneths ja 22/12 2026).
//
// 584: har en talkolonne kun hele tal med højst 4 mellem det laveste og det
// højeste (fx 1 til 3), er "ensartet nok" højst 1 mellem to i samme gruppe, som
// på en rangeret kolonne. Før var grænsen variansen 1, og den kan 1, 2 og 3
// aldrig komme over, så enhver gruppe var i orden.
// 586: spændet mellem det laveste og højeste tal regnes over alle til stede,
// også de låste (lockedCells). Før blev Ensartede og Balancér strengere, når
// læreren låste gruppen med de højeste eller laveste tal.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines, evaluate } from '../engine/rules.js';
import { Attempt } from '../engine/search.js';
import { makeRandom, randomInt } from '../engine/random.js';
import { isStepScale } from '../engine/values.js';
import { run } from '../engine/engine.js';
import { judge } from '../judge/judge.mjs';
import { validateInput } from '../judge/validate.mjs';

const close = (a, b) => (a === null || b === null || a === undefined || b === undefined
  ? (a ?? null) === (b ?? null)
  : Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));

function makeInput(cells, rules, { target = 3, together = [], locked = null, columnOrders = {} } = {}) {
  return {
    contractVersion: 3, view: 'home',
    students: cells.map((v, i) => ({ _rowId: `s${i}`, Tal: v })),
    rules, columnOrders,
    agreements: { together, avoid: [] },
    lockedGroups: locked ? [{ id: 'L', number: 1, name: 'Gruppe 1', members: locked.map((_, i) => `L${i}`), topic: null }] : [],
    ...(locked ? { lockedCells: { Tal: [...new Set(locked)] } } : {}),
    size: { mode: 'perGroup', target, adjust: 'plus' }, topics: [], matrix: null,
    budget: { maxSeconds: 10, maxAttempts: 6, minAttempts: 2 }, seed: 1,
  };
}
const E = { type: 'minimizediff', column: 'Tal' };
const S = { type: 'group_sort', column: 'Tal' };
const B = { type: 'balance', column: 'Tal' };
const ruleOf = (input, type) => buildTask(input).rules.find((r) => r.type === type);
const notes = (answer) => answer.messages.filter((m) => m.code === 'rule-not-met');

test('trin: kun hele tal med højst 4 fra laveste til højeste', () => {
  assert.equal(isStepScale([1, 2, 3]), true);
  assert.equal(isStepScale([1, 5]), true);
  assert.equal(isStepScale([-2, 0, 2]), true);
  assert.equal(isStepScale([2024, 2026]), true);
  assert.equal(isStepScale([3]), true);
  assert.equal(isStepScale([1, 6]), false);
  assert.equal(isStepScale([1, 1.5]), false);
  assert.equal(isStepScale([]), false);
});

// Målt mod en optælling i hånden, for Ensartede og Saml, og mod dommeren.
test('niveau 1, 2 og 3: 1 og 2 er ensartet nok, 1 og 3 er ikke', () => {
  const input = makeInput(['1', '2', '1', '1', '3', '2', '3', '3', '2'], [E, S]);
  const task = buildTask(input);
  const layout = computeLayout(task);
  const groupPool = layout.groups.map((g) => g.pool);
  const groups = [[0, 1, 2], [3, 4, 5], [6, 7, 8]];
  const { results } = evaluate(task, groups, groupPool, [], computeBaselines(task, layout, groupPool, 20), { tieBreak: false });
  for (const r of results) assert.deepEqual(r.groups.map((g) => g.met), [true, false, true]);
  const theirs = judge(input, { contractVersion: 3, status: 'ok', groups: groups.map((g) => ({ members: g.map((i) => `s${i}`) })) });
  assert.deepEqual(theirs.rules.map((r) => r.met), [false, false]);
});

test('andre talkolonner er som før: karakterer og kommatal har grænsen for varians', () => {
  for (const cells of [['2', '4', '7', '10', '12', '7'], ['1,5', '2', '3', '2,5', '1', '3']]) {
    assert.equal(ruleOf(makeInput(cells, [E]), 'minimizediff').stepped, false);
  }
  // Balancér bruger ikke trinnene: grænsen er stadig 5 % af spændet, og
  // noten har stadig tallet.
  assert.equal(ruleOf(makeInput(['1', '2', '3'], [B]), 'balance').ranked, false);
});

test('motoren samler niveau 1, 2 og 3, så ingen gruppe har både 1 og 3', async () => {
  for (const type of [E, S]) {
    const cells = Array.from({ length: 24 }, (_, i) => String(1 + (i % 3)));
    const answer = await run(makeInput(cells, [type], { target: 4 }), {});
    assert.equal(answer.rules[0].met, true, type.type);
    for (const g of answer.groups) {
      const values = g.members.map((id) => Number(cells[Number(id.slice(1))]));
      assert.ok(Math.max(...values) - Math.min(...values) <= 1);
    }
  }
});

test('noten siger "mere end 1 fra hinanden", og et par, der skal sammen, er grunden', async () => {
  const cells = ['1', '3', '1', '1', '2', '2', '3', '3', '2'];
  const answer = await run(makeInput(cells, [E], { together: [['s0', 's1']] }), {});
  const [note] = notes(answer);
  assert.match(note.text, /^Ensartede på "Tal": i 1 gruppe er nogen mere end 1 fra hinanden \(\{gruppe:\d\}\)\. Det kunne ikke undgås med denne klasse\. Det kommer af et par, der skal være sammen, men er mere end 1 fra hinanden \(\{elever\}\)\.$/);
  assert.equal(note.unavoidable, true);
  assert.deepEqual([...note.students].sort(), ['s0', 's1']);
});

test('med en låst gruppe nævner noten ikke låsen, når parret er grunden', async () => {
  // 1 og 3 er mere end 1 fra hinanden, uanset hvem der er låst.
  const answer = await run(makeInput(['1', '3', '1', '1', '2', '2', '3', '3', '2'], [E], { together: [['s0', 's1']], locked: ['2'] }), {});
  const [note] = notes(answer);
  assert.match(note.text, /Det kunne ikke undgås\. Det kommer af et par/);
  assert.doesNotMatch(note.text, /låste/);
});

// 586.
test('de låste elever tæller med i spændet, men ikke i andet', () => {
  const cells = ['7', '7', '10', '10', '7', '10'];
  const free = ruleOf(makeInput(cells, [B, E]), 'balance');
  const withLocked = ruleOf(makeInput(cells, [B, E], { locked: ['-3', '12', '', 'Fritaget'] }), 'balance');
  assert.equal(free.span, 3);
  assert.equal(withLocked.span, 15);
  assert.deepEqual([...withLocked.num], [...free.num]);
  // Lige så strengt som uden låsen: 7 og 10 er ikke trin, når en låst har -3.
  assert.equal(ruleOf(makeInput(cells, [E]), 'minimizediff').stepped, true);
  assert.equal(ruleOf(makeInput(cells, [E], { locked: ['-3'] }), 'minimizediff').stepped, false);
  // Et kommatal hos en låst elev gør også kolonnen til almindelige tal.
  assert.equal(ruleOf(makeInput(cells, [E], { locked: ['8,5'] }), 'minimizediff').stepped, false);
});

test('en rangeret kolonne: de låstes trin tæller med, ord uden for skalaen gør ikke', () => {
  const columnOrders = { Tal: ['Lav', 'Middel', 'Høj', 'Top'] };
  const rule = (locked) => ruleOf(makeInput(['Lav', 'Middel', 'Lav'], [B], { columnOrders, locked }), 'balance');
  assert.equal(rule(null).span, 1);
  assert.equal(rule(['top']).span, 3);
  assert.equal(rule(['Ukendt', '']).span, 1);
});

test('uden tal hos de frie bliver reglen ikke målt, selv om de låste har tal', () => {
  const rule = ruleOf(makeInput(['Syg', '', 'x'], [S], { locked: ['3', '4'] }), 'group_sort');
  assert.equal(rule.hasNumbers, false);
  assert.equal(rule.mode, 'text');
  assert.equal(rule.span, 0);
});

test('en kolonne med et navn fra JavaScript går ikke i stykker', () => {
  const input = makeInput(['1', '2', '3'], [E]);
  input.students = input.students.map(({ _rowId, Tal }) => ({ _rowId, constructor: Tal }));
  input.rules = [{ type: 'minimizediff', column: 'constructor' }];
  input.lockedCells = {};
  assert.equal(buildTask(input).rules[0].span, 2);
});

test('låses gruppen med de laveste tal, er grænsen for Balancér den samme som før', async () => {
  // 12 elever med -3 til 12. De tre laveste står i den låste gruppe.
  const cells = ['4', '7', '10', '12', '4', '7', '10', '12', '7'];
  const answer = await run(makeInput(cells, [B], { locked: ['-3', '0', '2'] }), {});
  const [note] = notes(answer);
  // Grænsen er 0,05 · 15 = 0,75 og ikke 0,05 · 8 = 0,4.
  if (note) assert.match(note.text, /mere end 0,75 fra snittet/);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const all = mean(cells.map(Number));
  const far = answer.groups.map((g) => Math.abs(mean(g.members.map((id) => Number(cells[Number(id.slice(1))]))) - all));
  assert.equal(answer.rules[0].met, far.every((d) => d <= 0.75 + 1e-9));
});

test('dommeren tager kun imod lockedCells, når der er låste elever og en talregel', () => {
  // validate.mjs er til testsættene, som er skrevet i version 2.
  const good = { ...makeInput(['1', '2', '3'], [E], { locked: ['3'] }), contractVersion: 2 };
  assert.deepEqual(validateInput(good), []);
  assert.ok(validateInput({ ...good, lockedGroups: [] }).length);
  assert.ok(validateInput({ ...good, lockedCells: { Andet: ['1'] } }).length);
  assert.ok(validateInput({ ...good, lockedCells: { Tal: [3] } }).length);
});

// Små klasser med tilfældige tal: motoren, dommeren og søgningens tællere skal
// være enige om hvert tal. Kolonnerne har også 0, minus, årstal, kommatal,
// tekst og tomme celler, og nogle elever er låst.
test('motor, dommer og tællere er enige på små tal, også med låste elever', () => {
  const random = makeRandom(5846);
  const scales = [[1, 2, 3], [1, 2, 3, 4, 5], [-2, -1, 0, 1], [0, 1], [2024, 2025, 2026], [1, 2, 3, 4, 5, 6], ['1', '1,5', '2'], [-3, 0, 2, 4, 7, 10, 12]];
  const count = { stepped: 0, plain: 0, lockChanged: 0, unmet: 0, swaps: 0 };
  for (let trial = 0; trial < 700; trial++) {
    const scale = scales[randomInt(random, scales.length)];
    const pick = () => (random() < 0.12 ? ['', 'Syg'][randomInt(random, 2)] : String(scale[randomInt(random, scale.length)]));
    const n = 4 + randomInt(random, 12);
    const cells = Array.from({ length: n }, pick);
    const locked = random() < 0.5 ? Array.from({ length: 1 + randomInt(random, 4) }, () => (random() < 0.2 ? '9' : pick())) : null;
    const rules = [[E], [S], [B, E], [E, S], [E, B, S]][randomInt(random, 5)];
    const input = makeInput(cells, rules, { target: 2 + randomInt(random, 3), locked });
    const task = buildTask(input);
    const layout = computeLayout(task);
    const { blocks } = checkFeasibility(task, layout);
    const groupPool = layout.groups.map((g) => g.pool);
    const baselines = computeBaselines(task, layout, groupPool);
    for (const r of task.rules) if (r.type !== 'balance' && r.hasNumbers) count[r.stepped ? 'stepped' : 'plain']++;
    if (locked && ruleOf({ ...input, lockedCells: undefined }, rules[0].type).span !== task.rules[0].span) count.lockChanged++;

    const attempt = new Attempt(task, layout, blocks, baselines, trial);
    attempt.build();
    const { state } = attempt;
    for (let k = 0; k < 12; k++) {
      const s = randomInt(random, n);
      const t = randomInt(random, n);
      const g = state.groupOf[s];
      const h = state.groupOf[t];
      if (g === h) continue;
      const quick = Float64Array.from(state.trySwap(s, t));
      const slow = Float64Array.from(state.tryMoves([s, h, t, g]));
      quick.forEach((d, l) => assert.ok(close(d, slow[l]), `forsøg ${trial}: trin ${l}`));
      state.commitMoves([s, h, t, g]);
      count.swaps++;
    }
    const groups = state.groupsAsLists();
    const mine = evaluate(task, groups, groupPool, blocks, baselines, { tieBreak: false });
    // Søgningens egne tal for "er målet opfyldt" mod den præcise måling.
    let at = 0;
    state.model.levels.forEach((level, l) => {
      if (level.kind === 'today') return;
      if (level.kind === 'goalMet') assert.equal(state.totals[l], mine.vector[at], `forsøg ${trial}: regel ${level.rule}`);
      at++;
    });
    const theirs = judge(input, { contractVersion: 3, status: 'ok', groups: groups.map((g) => ({ members: g.map((i) => `s${i}`) })) });
    theirs.rules.forEach((r, i) => {
      assert.ok(close(mine.results[i].value, r.value), `forsøg ${trial}: ${r.type} ${mine.results[i].value} ≠ ${r.value}`);
      assert.equal(mine.results[i].met, r.met, `forsøg ${trial}: ${JSON.stringify(input)}`);
      if (r.met === false) count.unmet++;
    });
    theirs.precedence.vector.slice(1).forEach((v, i) => assert.ok(close(mine.vector[i], v), `forsøg ${trial}: trin ${i}`));
  }
  assert.ok(count.stepped > 200 && count.plain > 200 && count.lockChanged > 40 && count.unmet > 100 && count.swaps > 3000, JSON.stringify(count));
});
