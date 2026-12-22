// 545. (Kenneths ja 21/12 2026): er en regel blandt målene opfyldt? Det
// afgøres nu for hver regel, i opskriftens rækkefølge, FØR den vægtede sum.
// Før kunne den øverste regel være rød, selv om den kunne opfyldes, fordi
// reglerne under den blev lidt pænere af det.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines, evaluate, goalUnmet, levelPlan, atBestPossible, shownMet, compareVectors } from '../engine/rules.js';
import { computeBounds } from '../engine/bounds.js';
import { postRunMessages } from '../engine/messages.js';
import { Attempt } from '../engine/search.js';
import { run } from '../engine/engine.js';

const rows = JSON.parse(readFileSync(new URL('../../testdata/realistisk_klasse.json', import.meta.url), 'utf8')).rows;
const D = (column) => ({ type: 'distribute', column });
const B = (column) => ({ type: 'balance', column });

function makeInput(students, rules, target, extra = {}) {
  return {
    contractVersion: 3, view: 'home', students, rules, columnOrders: {},
    agreements: { together: [], avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target, adjust: 'plus' }, topics: [], matrix: null,
    budget: { maxSeconds: 120, maxAttempts: 8, minAttempts: 8 }, seed: 1, ...extra,
  };
}

function prepare(input) {
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool, 50);
  return { task, layout, blocks, groupPool, baselines, measure: (groups) => evaluate(task, groups, groupPool, blocks, baselines) };
}

const shown = (input, answer) => {
  const { task, measure } = prepare(input);
  const { results } = measure(answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id))));
  return task.rules.map((r) => shownMet(r, results[r.index]) !== false);
};

test('trinnene: ét pr. mål i opskriftens rækkefølge, lige før den vægtede sum', () => {
  const rules = [{ type: 'group_sort', column: 'Sprog' }, D('Køn'), { type: 'cluster', column: 'Sprog' }, B('Karakter'), { type: 'minimizediff', column: 'Snit' }];
  const students = rows.map((r, i) => ({ _rowId: 'r' + i, ...r }));
  const plan = levelPlan(buildTask(makeInput(students, rules, 4)));
  const at = plan.findIndex((l) => l.kind === 'goals');
  assert.deepEqual(plan.slice(at - 3, at), [1, 3, 4].map((rule) => ({ kind: 'goalMet', rule })));
});

test('den øverste regel bliver opfyldt, når den kan, også når reglerne under den så må vige', async () => {
  // 12 elever i 4 grupper. Balancér alene kan altid holdes med disse tal, og
  // Fordel på Hold alene kan også. Begge på én gang kan de ikke: på hold A er
  // alle tal lave, så en gruppe med én fra hvert hold rammer aldrig snittet.
  const values = [[1, 'A'], [1, 'A'], [2, 'A'], [2, 'A'], [4, 'B'], [5, 'B'], [5, 'B'], [6, 'B'], [9, 'C'], [9, 'C'], [10, 'C'], [12, 'C']];
  const students = values.map(([tal, hold], i) => ({ _rowId: 'e' + i, Navn: 'Elev ' + i, Tal: String(tal), Hold: hold }));
  const top = {};
  for (const [name, rules] of Object.entries({ balance: [B('Tal'), D('Hold')], distribute: [D('Hold'), B('Tal')] })) {
    const alone = makeInput(students, rules.slice(0, 1), 3);
    assert.deepEqual(shown(alone, await run(alone, {})), [true], `${name} kan holdes alene`);
    const both = makeInput(students, rules, 3);
    top[name] = shown(both, await run(both, {}));
    assert.equal(top[name][0], true, `${name} øverst er opfyldt`);
  }
});

test('30 elever i grupper på 3: Balancér øverst holdes, og Balancér nederst viger', async () => {
  const students = Array.from({ length: 30 }, (_, i) => ({ _rowId: 'r' + i, ...rows[i % rows.length] }));
  const topInput = makeInput(students, [B('Karakter'), D('Køn'), D('Niveau')], 3);
  const [balanceTop] = shown(topInput, await run(topInput, {}));
  assert.equal(balanceTop, true);
  const lastInput = makeInput(students, [D('Køn'), D('Niveau'), B('Karakter')], 3);
  const [sex, level] = shown(lastInput, await run(lastInput, {}));
  assert.deepEqual([sex, level], [true, true]);
});

test('en regel, der ikke kan opfyldes, står ikke i vejen for dem under sig', () => {
  // Én elev har 100, resten 1: Balancér kan ikke holdes i nogen deling.
  const students = Array.from({ length: 8 }, (_, i) => ({ _rowId: 'e' + i, Navn: 'Elev ' + i, Tal: i === 0 ? '100' : '1', Hold: i % 2 ? 'A' : 'B' }));
  const { task, measure } = prepare(makeInput(students, [B('Tal'), D('Hold')], 4));
  const plan = levelPlan(task);
  const first = plan.findIndex((l) => l.kind === 'goalMet');
  const good = measure([[0, 1, 2, 3], [4, 5, 6, 7]]).vector;
  const bad = measure([[0, 2, 4, 6], [1, 3, 5, 7]]).vector;
  assert.deepEqual([good[first], bad[first]], [1, 1]);
  assert.deepEqual([good[first + 1], bad[first + 1]], [0, 1]);
  assert.ok(compareVectors(good, bad) < 0);
});

test('goalUnmet: Fordel så lige som muligt er opfyldt, og hver pulje tæller for sig', () => {
  const measure = { groups: [{ met: true, value: 0 }, { met: false, value: 1 }, { met: false, value: 0 }, { met: false, value: 0 }, { met: null, value: 0 }] };
  assert.equal(goalUnmet({ type: 'balance' }, measure, [0, 0, 1, 1, 2]), 2);
  assert.equal(goalUnmet({ type: 'distribute' }, measure, [0, 0, 1, 1, 2]), 1);
});

test('Balancér med det mindst mulige tal er ikke færdig, når den er rød uden grund', () => {
  const { task, measure } = prepare(makeInput(
    Array.from({ length: 8 }, (_, i) => ({ _rowId: 'e' + i, Navn: 'Elev ' + i, Tal: String(i + 1) })), [B('Tal')], 4));
  const evaluation = measure([[0, 1, 2, 3], [4, 5, 6, 7]]);
  const value = evaluation.results[0].value;
  const bound = (badPools) => new Map([[0, { value, minBad: badPools, badPools }]]);
  assert.equal(atBestPossible(task, evaluation, bound(0)), false);
  assert.equal(atBestPossible(task, evaluation, bound(1)), true);
});

test('noten siger kun "Det kunne ikke undgås" om Balancér, når mindst én gruppe skal være uden for', () => {
  const { task, layout, blocks, measure } = prepare(makeInput(
    Array.from({ length: 8 }, (_, i) => ({ _rowId: 'e' + i, Navn: 'Elev ' + i, Tal: String(i + 1) })), [B('Tal')], 4));
  const groups = [[0, 1, 2, 3], [4, 5, 6, 7]];
  const evaluation = measure(groups);
  const { value } = evaluation.results[0];
  const unavoidable = (minBad) => postRunMessages(task, groups, evaluation, { layout, blocks, bounds: new Map([[0, { value, minBad, badPools: minBad ? 1 : 0 }]]) })
    .find((m) => m.code === 'rule-not-met').unavoidable;
  assert.equal(unavoidable(0), false); // tallet er det mindste, men en anden deling har alle inden for
  assert.equal(unavoidable(1), true);
});

test('noten om Fordel tæller kun de grupper, der ikke har deres retfærdige andel', () => {
  // 7 P, 4 D og 1 A i 4 grupper på 3: hver gruppe skal have 1–2 P, 1 D og
  // 0–1 A. PPP og PDD er skæve. PPD er lige, men består ikke dagens test
  // (A mangler), så før stod der "3 grupper". PDA er helt lige.
  const students = [...'PPPPDDPPDPDA'].map((sex, i) => ({ _rowId: 'e' + i, Navn: 'Elev ' + i, Køn: sex }));
  const { task, layout, blocks, measure } = prepare(makeInput(students, [D('Køn')], 3));
  const groups = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [9, 10, 11]];
  const evaluation = measure(groups);
  assert.deepEqual(evaluation.results[0].groups.map((g) => g.met), [false, false, false, true]);
  const { text } = postRunMessages(task, groups, evaluation, { layout, blocks }).find((m) => m.code === 'rule-not-met');
  assert.match(text, /går ikke helt op i 2 grupper \(\{gruppe:0\}, \{gruppe:1\}\)\./);
});

test('grænsen for Balancér tæller de puljer, der ikke kan holdes', () => {
  // Hold A har tre 1-taller på 8 elever: to grupper på 4 får 1 og 2 af dem
  // (snit 0,25 og 0,5 mod 0,375), så begge er mere end 5 % fra. Hold B har
  // fire, så begge grupper kan ramme snittet 0,5.
  const students = Array.from({ length: 16 }, (_, i) => ({ _rowId: 'e' + i, Navn: 'Elev ' + i, Hold: i < 8 ? 'A' : 'B', Tal: i < 3 || i >= 12 ? '1' : '0' }));
  const { task, layout } = prepare(makeInput(students, [{ type: 'aggregate', column: 'Hold' }, B('Tal')], 4));
  const bound = computeBounds(task, layout).get(1);
  assert.deepEqual([bound.minBad, bound.badPools], [2, 1]);
});

test('under opbygningen tæller det ikke, om målene er opfyldt; bagefter gør det', () => {
  const students = rows.map((r, i) => ({ _rowId: 'r' + i, ...r }));
  const { task, layout, blocks, baselines, measure } = prepare(makeInput(students, [B('Karakter'), D('Niveau')], 3));
  const attempt = new Attempt(task, layout, blocks, baselines, 5);
  assert.equal(attempt.state.watching, false);
  attempt.build();
  assert.equal(attempt.state.watching, true);
  const { vector } = measure(attempt.state.groupsAsLists());
  levelPlan(task).forEach((level, i) => {
    if (level.kind === 'goalMet') assert.equal(attempt.state.totals[i], vector[i], `regel ${level.rule}`);
  });
});

// Gennemgang 22/12 2026: trinnet er kun 0 eller 1 pr. pulje, så et bytte, der
// gav 4 røde grupper i stedet for 5, talte ikke som bedre, og det kostede
// reglen under. Søgningen sad fast, og Ensartede var rød i hver dannelse, selv
// om den kunne opfyldes. Hvert andet forsøg begynder nu med målene oppefra.
test('den øverste regel findes, også når vejen derhen går over reglen under (stagedStart)', async () => {
  const cells = '7/M 02/L 12/H 7/M 10/H -3/ 7/M 10/h 10/M 4/L 12/H 4/L Fritaget/M 10/H 12/H 10/H 4/L 4/L 7/M 4/L 7/M 12/H 7/M 02/L 7/M 00/L -/M 7/M 10/M'.split(' ').map((x) => x.split('/'));
  const students = cells.map(([Karakter, Niveau], i) => ({ _rowId: `e${i}`, Karakter, Niveau: { L: 'Lav', M: 'Middel', H: 'Høj' }[Niveau] }));
  const rules = [{ type: 'minimizediff', column: 'Karakter' }, D('Niveau')];
  const input = makeInput(students, rules, 0, { size: {"mode": "perGroup", "target": 5, "adjust": "plus"}, columnOrders: {"Niveau": ["Lav", "Middel", "Høj"]}, budget: { maxSeconds: 120, maxAttempts: 20, minAttempts: 3 } });
  for (const seed of [1, 2, 3]) {
    const answer = await run({ ...input, seed });
    assert.equal(answer.rules[0].met, true, `frø ${seed}`);
    assert.equal(shown(input, answer)[0], true);
  }
});

test('stagedStart: alle elever er med, og alle mål tæller igen bagefter', () => {
  const students = rows.map((r, i) => ({ _rowId: 'r' + i, ...r }));
  const { task, layout, blocks, baselines } = prepare(makeInput(students, [B('Karakter'), D('Køn'), D('Sprog')], 4));
  const attempt = new Attempt(task, layout, blocks, baselines, 5);
  attempt.evaluationLimit = 100000;
  attempt.build();
  const weights = attempt.state.modules.map((m) => m.weight);
  attempt.stagedStart(Array.from({ length: task.n }, (_, i) => i));
  assert.deepEqual(attempt.state.modules.map((m) => m.weight), weights);
  assert.equal(attempt.evaluationLimit, 100000);
  assert.equal(attempt.state.members.flat().length, task.n);
  const kept = Float64Array.from(attempt.state.totals);
  attempt.state.recompute();
  attempt.state.totals.forEach((x, l) => assert.ok(Math.abs(x - kept[l]) < 1e-9));
});
