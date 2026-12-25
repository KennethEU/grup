// Elever uden værdi spredes (474. og 476. gennemsyn, Kenneths ja 17/12 2026),
// og Ensartede på en rangeret kolonne (426.).
//
// Før lagde Balancér alle elever uden tal i samme gruppe (en gruppe uden tal
// tæller ikke), og Klyng lagde dem i fulde grupper, selv om beskeden siger
// "placeres frit". Nu står de spredt. Saml på tekst er ikke med (403.).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { run } from '../engine/engine.js';
import { buildTask } from '../engine/task.js';
import { levelPlan, blankLists, measureMinimizediff, measureGroupSort, makeContext } from '../engine/rules.js';
import { buildTask as judgeTask } from '../judge/task.mjs';
import { makeContext as judgeContext, measureMinimizediff as judgeMinimizediff } from '../judge/rules.mjs';

// 28 elever, hver syvende uden værdi i kolonnen (4 i alt).
function input(rules, column, seed, emptyEvery = 7) {
  const students = [];
  const sprog = ['Tysk', 'Fransk', 'Spansk'];
  for (let i = 0; i < 28; i++) {
    const row = { _rowId: `e${i}`, Karakter: String([2, 4, 7, 10, 12][i % 5]), Sprog: sprog[i % 3], Niveau: ['Lav', 'Middel', 'Høj'][i % 3] };
    if (i % emptyEvery === emptyEvery - 1) row[column] = '';
    students.push(row);
  }
  return {
    contractVersion: 3,
    view: 'home',
    students,
    rules,
    columnOrders: { Niveau: ['Lav', 'Middel', 'Høj'] },
    agreements: { together: [], avoid: [] },
    lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    topics: [],
    matrix: null,
    budget: { maxSeconds: 10, maxAttempts: 20, minAttempts: 3 },
    seed,
  };
}

async function mostBlanksInOneGroup(rules, column, seed) {
  const data = input(rules, column, seed);
  const blank = new Set(data.students.filter((s) => s[column] === '').map((s) => s._rowId));
  const answer = await run(data, { onProgress: () => {}, isCancelled: () => false });
  assert.equal(answer.status, 'ok');
  return Math.max(...answer.groups.map((g) => g.members.filter((m) => blank.has(m)).length));
}

for (const [name, rules, column] of [
  ['Balancér Karakter', [{ type: 'balance', column: 'Karakter' }], 'Karakter'],
  ['Ensartede Karakter', [{ type: 'minimizediff', column: 'Karakter' }], 'Karakter'],
  ['Klyng Sprog', [{ type: 'cluster', column: 'Sprog' }], 'Sprog'],
  ['Fordel Køn-agtig + Balancér', [{ type: 'distribute', column: 'Sprog' }, { type: 'balance', column: 'Karakter' }], 'Karakter'],
]) {
  test(`${name}: de 4 elever uden værdi står i hver sin gruppe`, async () => {
    for (const seed of [1, 2, 3]) {
      assert.equal(await mostBlanksInOneGroup(rules, column, seed), 1, `frø ${seed}`);
    }
  });
}

test('trinnene: Balancér før målene, Klyng efter Saml, Saml på tekst ingen', () => {
  const kinds = (rules, column) => levelPlan(buildTask(input(rules, column, 1))).map((l) => l.kind);
  assert.deepEqual(kinds([{ type: 'balance', column: 'Karakter' }], 'Karakter'), ['avoid', 'blanks', 'goalMet', 'goals', 'collect']);
  assert.deepEqual(kinds([{ type: 'cluster', column: 'Sprog' }], 'Sprog'), ['avoid', 'heavy', 'goals', 'collect', 'blanksLate']);
  // Saml på tekst: en elev uden værdi må ikke tage pladsen fra en værdi (403.).
  // Det sidste trin ('today') vælger kun de rene grupper mellem lige gode (588.).
  assert.deepEqual(kinds([{ type: 'group_sort', column: 'Sprog' }], 'Sprog'), ['avoid', 'goals', 'collect', 'today']);
  // Klyng og Saml på tekst på samme kolonne: Saml vinder.
  assert.deepEqual(kinds([{ type: 'cluster', column: 'Sprog' }, { type: 'group_sort', column: 'Sprog' }], 'Sprog'), ['avoid', 'heavy', 'goals', 'collect', 'today']);
  // Uden tomme celler er Saml på tekst ikke med i det sidste trin.
  assert.deepEqual(kinds([{ type: 'group_sort', column: 'Sprog' }], 'Navn'), ['avoid', 'goals', 'collect']);
  // Ingen tomme celler: rækken er som før.
  assert.deepEqual(kinds([{ type: 'balance', column: 'Karakter' }], 'Navn'), ['avoid', 'goalMet', 'goals', 'collect']);
});

test('to regler med de samme elever uden værdi tæller én gang', () => {
  const task = buildTask(input([{ type: 'balance', column: 'Karakter' }, { type: 'minimizediff', column: 'Karakter' }], 'Karakter', 1));
  assert.equal(blankLists(task).length, 1);
});

// 426.: på en rangeret kolonne er en gruppe ensartet nok, når ingen er mere
// end ét trin fra hinanden. Før var enhver gruppe på tre trin "ensartet nok".
test('Ensartede på en rangeret kolonne: Lav og Høj i samme gruppe er ikke opfyldt', () => {
  const data = input([{ type: 'minimizediff', column: 'Niveau' }], 'Niveau', 1, 1000);
  const task = buildTask(data);
  const idx = (vals) => {
    const used = new Set();
    return vals.map((v) => {
      const s = data.students.findIndex((st, i) => st.Niveau === v && !used.has(i));
      used.add(s);
      return s;
    });
  };
  const rule = task.rules[0];
  const measure = (groups) => measureMinimizediff(makeContext(task, groups, groups.map(() => 0)), rule);
  // Lav Lav Lav Høj Lav (målt i 426. med Adskil altid Høj før Ensartede).
  assert.equal(measure([idx(['Lav', 'Lav', 'Lav', 'Høj', 'Lav'])]).met, false);
  assert.equal(measure([idx(['Lav', 'Middel', 'Middel'])]).met, true);
  assert.equal(measure([idx(['Høj', 'Høj'])]).met, true);
  // Saml med rangering bruger samme grænse.
  const sort = buildTask({ ...data, rules: [{ type: 'group_sort', column: 'Niveau' }] });
  const m = measureGroupSort(makeContext(sort, [idx(['Lav', 'Høj'])], [0]), sort.rules[0]);
  assert.equal(m.groups[0].met, false);
  // Dommeren siger det samme.
  const jt = judgeTask(data);
  const ids = (vals) => idx(vals).map((s) => data.students[s]._rowId);
  assert.equal(judgeMinimizediff(judgeContext(jt, [ids(['Lav', 'Lav', 'Lav', 'Høj', 'Lav'])]), jt.rules[0]).met, false);
  assert.equal(judgeMinimizediff(judgeContext(jt, [ids(['Lav', 'Middel'])]), jt.rules[0]).met, true);
});

test('Ensartede med tal (ikke rangeret) bruger stadig grænsen for varians', () => {
  const data = input([{ type: 'minimizediff', column: 'Karakter' }], 'Karakter', 1, 1000);
  const task = buildTask(data);
  const at = (grade) => data.students.findIndex((s) => s.Karakter === grade);
  const measure = (groups) => measureMinimizediff(makeContext(task, groups, groups.map(() => 0)), task.rules[0]);
  // Spændet er 10, grænsen 0,1 · 5² = 2,5. 2 og 4 har varians 1: ensartet nok.
  assert.equal(measure([[at('2'), at('4')]]).met, true);
  assert.equal(measure([[at('2'), at('12')]]).met, false);
});
