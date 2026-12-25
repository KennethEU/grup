// "Nok det bedste" ses på reglens eget trin i rangordenen (617. gennemsyn).
//
// Før skulle hele rækken være ens i mindst 5 forsøg. På et stort hold med tomme
// celler svinger det sidste trin (elever uden værdi spredes under Klyng) næsten
// altid, og så sagde Balancér "Prøv at danne igen", selv om forsøgene havde
// givet Balancér samme resultat hver gang.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { run } from '../engine/engine.js';
import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { solve } from '../engine/solve.js';
import { postRunMessages } from '../engine/messages.js';

const RULES = [{ type: 'cluster', column: 'Sprog' }, { type: 'balance', column: 'Karakter' }];

// 100 opdigtede elever, 40 % uden sprog og 40 % uden karakter. Karakterer over
// hele skalaen, så Balancér ikke går op i alle grupper.
function input(rules = RULES, seed = 1) {
  let x = 4711;
  const rnd = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const students = Array.from({ length: 100 }, (_, i) => ({
    _rowId: `e${i}`,
    Sprog: rnd() < 0.4 ? '' : pick(['Tysk', 'Fransk', 'Spansk']),
    Karakter: rnd() < 0.4 ? '' : pick(['02', '4', '7', '7', '10', '12', '-3']),
  }));
  return {
    contractVersion: 3, view: 'home', students, rules, columnOrders: {},
    agreements: { together: [], avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
    budget: { maxSeconds: 10, maxAttempts: 20, minAttempts: 3 }, seed,
  };
}

const balanceNote = (answer) => answer.messages.find((m) => m.code === 'rule-not-met' && m.rule === 1);

test('Balancér: "nok det bedste", selv om de sidste trin svinger mellem forsøgene', async () => {
  const answer = await run(input());
  assert.ok(answer.stats.sameAsWinner < 4, `hele rækken må ikke være ens (${answer.stats.sameAsWinner})`);
  const note = balanceNote(answer);
  assert.equal(note.unavoidable, false);
  assert.equal(note.likelyBest, true);
  assert.match(note.text, /Mange forsøg endte samme sted/);
  assert.doesNotMatch(note.text, /Prøv at danne igen/);
});

test('for få forsøg: stadig "Prøv at danne igen"', async () => {
  const few = input();
  few.budget.maxAttempts = 4;
  const note = balanceNote(await run(few));
  assert.equal(note.likelyBest, false);
  assert.match(note.text, /Prøv at danne igen/);
});

test('hver regel får rådet fra sit eget trin, og teksten følger feltet', async () => {
  const data = input();
  const task = buildTask(data);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const result = await solve(task, layout, blocks, { budget: data.budget, seed: 1, cores: 1 });
  const { groups, evaluation } = result.best;
  const asked = [];
  const notes = postRunMessages(task, groups, evaluation, {
    layout, blocks, likelyBest: (kind, rule = null) => { asked.push(`${kind}:${rule}`); return false; },
  }).filter((m) => m.code === 'rule-not-met');
  assert.ok(asked.includes('goals:null'), asked.join(' '));
  assert.ok(notes.some((m) => m.rule === 1 && /Prøv at danne igen/.test(m.text)));
  // Et trin højere oppe er mindst lige så enigt som et længere nede.
  assert.equal(result.settled('goals'), true);
  assert.equal(result.settled('avoid'), true);
  assert.equal(result.settled('blanksLate'), false);
  // Et trin, der ikke findes, er aldrig "nok det bedste".
  assert.equal(result.settled('prefer'), false);
});

test('stoppet kørsel: aldrig "nok det bedste"', async () => {
  const data = input();
  let polls = 0;
  const task = buildTask(data);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const result = await solve(task, layout, blocks, {
    budget: { maxSeconds: 10, maxAttempts: 1000, minAttempts: 1000 }, seed: null, cores: 1, hooks: { isCancelled: () => ++polls > 3 },
  });
  assert.equal(result.stopped, true);
  assert.equal(result.settled('goals'), false);
});
