// 519. (Kenneth 20/12 2026): Saml er opfyldt, når hver gruppe kun har én
// værdi, også når reglens tal ikke er 0. Tallet (valueCount) trækker
// Σ ⌈antal / største gruppe⌉ fra og regner dermed alle grupper som den
// største. Med grupper på 3 og én på 4 kunne rene grupper derfor få tallet 1
// og "ikke helt opfyldt". Motoren og dommeren skal mene det samme, både for
// Saml på tekst og for grupperne uden tal under Saml på tal.
//
// 588. (Kenneth 22/12 2026): tallet kan også være 0 med en blandet gruppe,
// når antallene ikke går op. Så er Saml på tekst ikke opfyldt, men noten
// siger "Det kunne ikke undgås med denne klasse".

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { evaluate, computeBaselines, atBestPossible, makeContext, measureRule } from '../engine/rules.js';
import { computeBounds, collectBound, collectMinDistinct } from '../engine/bounds.js';
import { judge } from '../judge/judge.mjs';
import { run } from '../engine/engine.js';

function input(values, count) {
  return {
    contractVersion: 3,
    view: 'home',
    students: values.map((v, i) => ({ _rowId: `s${i}`, Niveau: v })),
    rules: [{ type: 'group_sort', column: 'Niveau' }],
    agreements: { avoid: [], together: [] },
    lockedGroups: [],
    size: { mode: 'count', count },
    topics: [],
    matrix: null,
    seed: 1,
  };
}

// Mål én deling (lister af elevnumre) med motoren og dommeren.
function measure(data, groups) {
  const task = buildTask(data);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const idx = groups.map((g) => g.map((i) => task.indexOf.get(`s${i}`)));
  const baselines = computeBaselines(task, layout, layout.groups.map((g) => g.pool));
  const mine = evaluate(task, idx, idx.map(() => 0), blocks, baselines, { tieBreak: false }).results[0];
  const answer = { contractVersion: 3, status: 'ok', groups: groups.map((g) => ({ members: g.map((i) => `s${i}`) })) };
  const theirs = judge(data, answer).rules[0];
  return { mine, theirs };
}

const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);

test('Saml på tekst: rene grupper på 4, 3, 3, 3, 3, 3 er opfyldt, selv om tallet er 1', () => {
  // 4 med A, 15 med B: 6 forskellige − (⌈4/4⌉ + ⌈15/4⌉) = 1.
  const data = input([...Array(4).fill('A'), ...Array(15).fill('B')], 6);
  const groups = [range(0, 4), range(4, 7), range(7, 10), range(10, 13), range(13, 16), range(16, 19)];
  const { mine, theirs } = measure(data, groups);
  assert.equal(mine.value, 1);
  assert.equal(theirs.value, 1);
  assert.equal(mine.met, true);
  assert.equal(theirs.met, true);
});

test('Saml på tekst: én blandet gruppe er ikke opfyldt', () => {
  const data = input([...Array(4).fill('A'), ...Array(15).fill('B')], 6);
  // A3 og B4 bytter plads.
  const groups = [[0, 1, 2, 4], [3, 5, 6], range(7, 10), range(10, 13), range(13, 16), range(16, 19)];
  const { mine, theirs } = measure(data, groups);
  assert.equal(mine.met, false);
  assert.equal(theirs.met, false);
});

test('Saml på tekst: tallet 0 med en blandet gruppe er ikke opfyldt (588.)', () => {
  // 5 A og 3 B i to grupper på 4: 2 + 1 = 3 forskellige, og mindre kan det
  // ikke blive. Før var reglen grøn, selv om A og B stod sammen.
  const { mine, theirs } = measure(input([...Array(5).fill('A'), ...Array(3).fill('B')], 2), [range(0, 4), range(4, 8)]);
  assert.equal(mine.value, 0);
  assert.equal(theirs.value, 0);
  assert.equal(mine.met, false);
  assert.equal(theirs.met, false);
});

const answerFor = async (values, count, seed = 1) =>
  run({ ...input(values, count), seed, budget: { maxSeconds: 5, maxAttempts: 20 } }, { onProgress: () => {}, isCancelled: () => false });

test('Saml på tekst: noten siger, at blandingen ikke kunne undgås (588.)', async () => {
  const answer = await answerFor([...Array(5).fill('A'), ...Array(3).fill('B')], 2);
  assert.equal(answer.rules[0].met, false);
  const [note] = answer.messages.filter((m) => m.code === 'rule-not-met');
  assert.equal(note.unavoidable, true);
  assert.match(note.text, /^Saml på "Niveau" er ikke helt opfyldt \(\{gruppe:\d\}\)\. Det kunne ikke undgås med denne klasse\.$/);
});

test('Saml på tekst med tomme celler: motoren vælger den rene af to lige gode delinger (588.)', async () => {
  // 2 A, 2 B og 4 uden værdi i to grupper på 4: "A A B B" og fire uden værdi
  // har samme tal som "A A" og "B B". Kun den sidste er ren.
  const values = ['A', 'A', 'B', 'B', '', '', '', ''];
  for (let seed = 1; seed <= 10; seed++) {
    const answer = await answerFor(values, 2, seed);
    assert.equal(answer.rules[0].met, true, `frø ${seed}`);
    assert.equal(answer.messages.filter((m) => m.code === 'rule-not-met').length, 0);
  }
});

test('Saml på tekst: noten lover ikke for meget, når en ren deling fandtes (588.)', async () => {
  // Et par A og B skal sammen, så gruppen bliver blandet. Uden aftalen kunne
  // grupperne være rene, så "Det kunne ikke undgås" ville være forkert. Før
  // sagde tallet 0, at det var det bedst mulige.
  const data = { ...input(['A', 'A', 'B', 'B', '', '', '', ''], 2), agreements: { avoid: [], together: [['s0', 's2']] }, budget: { maxSeconds: 5, maxAttempts: 5 } };
  const answer = await run(data, { onProgress: () => {}, isCancelled: () => false });
  assert.equal(answer.rules[0].met, false);
  const [note] = answer.messages.filter((m) => m.code === 'rule-not-met');
  assert.equal(note.unavoidable, false);
  assert.match(note.text, /Det kommer af et par, der skal være sammen, men har hver sin værdi/);
});

test('Saml på tekst: en blandet deling er ikke "ved det bedste", når en ren findes (588.)', () => {
  // Samme tal i begge delinger. Motoren må ikke stoppe ved den blandede.
  const data = input(['A', 'A', 'B', 'B', '', '', '', ''], 2);
  const task = buildTask(data);
  const layout = computeLayout(task);
  const bounds = computeBounds(task, layout);
  const at = (groups) => {
    const evaluation = evaluate(task, groups, [0, 0], [], computeBaselines(task, layout, [0, 0], 20));
    return { value: evaluation.results[0].value, best: atBestPossible(task, evaluation, bounds) };
  };
  assert.deepEqual(at([[0, 1, 2, 3], [4, 5, 6, 7]]), { value: 0, best: false });
  assert.deepEqual(at([[0, 1, 4, 5], [2, 3, 6, 7]]), { value: 0, best: true });
});

test('Saml på tal: grupperne uden tal er opfyldt, når hver kun har én værdi', () => {
  // Gruppen på 4 har tal (alle 1, ens). 12 med "Syg" står i fire grupper på
  // 3: 4 forskellige − ⌈12/4⌉ = 1, selv om hver gruppe kun har "Syg".
  const values = [...Array(4).fill('1'), ...Array(12).fill('Syg')];
  const data = input(values, 5);
  const groups = [range(0, 4), range(4, 7), range(7, 10), range(10, 13), range(13, 16)];
  const { mine, theirs } = measure(data, groups);
  assert.equal(theirs.mode, 'numeric');
  assert.equal(mine.parts.valueCount, 1);
  assert.equal(theirs.parts.valueCount, 1);
  assert.equal(mine.met, true);
  assert.equal(theirs.met, true);
});

test('Saml på tal: en gruppe uden tal med to værdier er ikke opfyldt', () => {
  const values = [...Array(4).fill('1'), ...Array(11).fill('Syg'), 'Fritaget'];
  const data = input(values, 5);
  const groups = [range(0, 4), range(4, 7), range(7, 10), range(10, 13), range(13, 16)];
  const { mine, theirs } = measure(data, groups);
  assert.equal(mine.met, false);
  assert.equal(theirs.met, false);
});

// 593. (23/12 2026): 16 værdier med hver sit antal er for mange til den præcise
// grænse (collectMinDistinct svarer null). Den simple grænse, Σ ⌈antal / største
// gruppe⌉ minus antal grupper, gælder stadig. Før var grænsen for blandingen 0,
// så motoren brugte alle forsøg, og noten sagde kun "nok det bedste".
test('Saml på tekst med mange værdier: blandingens grænse falder ikke til 0 (593.)', () => {
  const counts = Array.from({ length: 16 }, (_, i) => i + 1); // 136 elever
  const values = counts.flatMap((c, i) => Array(c).fill(`V${i}`));
  for (const blanks of [0, 4]) {
    const data = input([...values, ...Array(blanks).fill('')], (values.length + blanks) / 4);
    const task = buildTask(data);
    const layout = computeLayout(task);
    const sizes = layout.pools[0].sizes;
    assert.equal(collectMinDistinct(counts, sizes), null, 'prøven skal ramme loftet');
    const bound = collectBound(task, layout, task.rules[0]);
    const simple = counts.reduce((sum, c) => sum + Math.ceil(c / 4), 0) - sizes.length;
    assert.ok(simple > 0);
    assert.ok(bound.mixing >= simple, `${bound.mixing} mod ${simple}`);
    // En almindelig deling (værdierne i rækkefølge) er aldrig under grænsen.
    let at = 0;
    const groups = sizes.map((size) => range(at, (at += size)));
    const measured = measureRule(makeContext(task, groups, groups.map(() => 0)), task.rules[0]);
    assert.ok(bound.mixing <= measured.mixing, `${bound.mixing} mod ${measured.mixing}`);
  }
});
