// 519. (Kenneth 20/12 2026): Saml er opfyldt, når hver gruppe kun har én
// værdi, også når reglens tal ikke er 0. Tallet (valueCount) trækker
// Σ ⌈antal / største gruppe⌉ fra og regner dermed alle grupper som den
// største. Med grupper på 3 og én på 4 kunne rene grupper derfor få tallet 1
// og "ikke helt opfyldt". Motoren og dommeren skal mene det samme, både for
// Saml på tekst og for grupperne uden tal under Saml på tal.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { evaluate, computeBaselines } from '../engine/rules.js';
import { judge } from '../judge/judge.mjs';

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
