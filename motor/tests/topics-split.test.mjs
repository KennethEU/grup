// Emnerne følger Opdel (436. gennemsyn, Kenneths ja 17/12 2026).
//
// 120 elever, Opdel på Emne med fire emner. Før rundede motoren 31 grupper op
// til 32 "så det går op med de 4 emner", men puljerne fik 9, 8, 8 og 7
// grupper, så det gik ikke op, og den ekstra gruppe gav bare flere grupper på
// 3. Når en Opdel-værdi står på emnelisten, rundes der ikke, og det siges ikke.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { buildTask as judgeTask } from '../judge/task.mjs';
import { expectedLayout } from '../judge/sizes.mjs';
import { assignTopics } from '../engine/topics.js';
import { expectedTopics } from '../judge/topics.mjs';
import { run } from '../engine/engine.js';
import { judge } from '../judge/judge.mjs';

const EMNER = ['Klima', 'Migration', 'Ulighed', 'Demokrati'];
function input(topics) {
  const sizes = [36, 33, 31, 20];
  const students = [];
  sizes.forEach((count, e) => {
    for (let k = 0; k < count; k++) students.push({ _rowId: `s${students.length}`, Emne: EMNER[e] });
  });
  return {
    contractVersion: 3, view: 'home', students,
    rules: [{ type: 'aggregate', column: 'Emne' }],
    columnOrders: {}, agreements: { together: [], avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'minus' }, topics, matrix: null,
  };
}

test('emnerne følger Opdel: ingen oprunding og ingen besked om den', () => {
  const follows = computeLayout(buildTask(input(EMNER)));
  const other = computeLayout(buildTask(input(['A', 'B', 'C', 'D'])));
  assert.ok(other.notes.some((n) => n.code === 'topic-rounding'), 'uden Opdel-emner rundes der stadig');
  assert.equal(follows.notes.some((n) => n.code === 'topic-rounding'), false);
  // Hver pulje får det antal, størrelsen giver: 36 → 9, 33 → 9, 31 → 8, 20 → 5 (31 i alt, ikke 32).
  assert.deepEqual(follows.pools.map((p) => p.groups), [9, 9, 8, 5]);
  assert.ok(other.total > follows.total, `${other.total} > ${follows.total}`);
});

test('dommeren regner det samme antal grupper', () => {
  for (const topics of [EMNER, ['A', 'B', 'C', 'D']]) {
    const data = input(topics);
    const engine = computeLayout(buildTask(data));
    const judge = expectedLayout(judgeTask(data));
    assert.equal(judge.total, engine.total, topics.join(','));
  }
});

// ── En låst gruppe får også emnet fra Opdel (592., Kenneths ja 25/12 2026) ───
//
// Før fik en låst gruppe med fire elever på Tysk emnet "Spansk", fordi det
// havde færrest elever.

const SPROG = ['Tysk', 'Fransk', 'Spansk'];
const withLock = (lock, more = {}) => ({
  contractVersion: 3, view: 'home',
  students: ['Fransk', 'Fransk', 'Fransk', 'Spansk', 'Spansk', 'Spansk'].map((Sprog, i) => ({ _rowId: `s${i}`, Sprog })),
  rules: [{ type: 'aggregate', column: 'Sprog' }],
  columnOrders: {}, agreements: { together: [], avoid: [] },
  lockedGroups: [{ id: 'L', number: 1, name: 'Gruppe 1', members: ['x1', 'x2', 'x3', 'x4'], topic: null, ...lock }],
  size: { mode: 'perGroup', target: 3, adjust: 'plus' }, topics: SPROG, matrix: null,
  budget: { maxSeconds: 1, maxAttempts: 3, minAttempts: 1 }, seed: 1, ...more,
});
const both = (data, groups = [[0, 1, 2], [3, 4, 5]]) => {
  const engine = assignTopics(buildTask(data), groups);
  const task = judgeTask(data);
  const judged = expectedTopics(task, groups.map((g) => g.map((i) => task.ids[i])));
  assert.deepEqual(judged, engine, 'motor og dommer er enige');
  return engine;
};

test('låst gruppe uden emne: emnet er dens fælles Opdel-værdi', () => {
  assert.deepEqual(both(withLock({ splitValues: ['Tysk'] })), { groupTopics: ['Fransk', 'Spansk'], lockedTopics: { L: 'Tysk' } });
  // Store og små bogstaver og mellemrum er ligegyldige; emnet skrives som på listen.
  assert.equal(both(withLock({ splitValues: [' TYSK '] })).lockedTopics.L, 'Tysk');
  // Også når værdien allerede har flest elever: emnet skal passe til eleverne.
  assert.equal(both(withLock({ splitValues: ['Fransk'] })).lockedTopics.L, 'Fransk');
});

test('låst gruppe: et emne på listen bliver stående, og et gammelt emne viger for Opdel', () => {
  assert.deepEqual(both(withLock({ topic: 'Spansk', splitValues: ['Tysk'] })).lockedTopics, {});
  assert.equal(both(withLock({ topic: 'Latin', splitValues: ['Tysk'] })).lockedTopics.L, 'Tysk');
});

test('låst gruppe uden fælles værdi, eller med en værdi uden for listen: emnet med færrest elever, som før', () => {
  for (const splitValues of [undefined, [], [null], [''], ['Latin']]) {
    assert.equal(both(withLock({ splitValues })).lockedTopics.L, 'Tysk', JSON.stringify(splitValues));
    const crowded = withLock({ splitValues }, { topics: ['Fransk', 'Spansk', 'Tysk'] });
    assert.equal(both(crowded).lockedTopics.L, 'Tysk');
  }
});

test('to Opdel-regler: den første, hvis værdi er et emne, gælder', () => {
  const rules = [{ type: 'aggregate', column: 'Hold' }, { type: 'aggregate', column: 'Sprog' }];
  assert.equal(both(withLock({ splitValues: ['A', 'Spansk'] }, { rules })).lockedTopics.L, 'Spansk');
  assert.equal(both(withLock({ splitValues: [null, 'Spansk'] }, { rules })).lockedTopics.L, 'Spansk');
  assert.equal(both(withLock({ splitValues: ['Tysk', 'Spansk'] }, { rules })).lockedTopics.L, 'Tysk');
});

test('den låste gruppes emne tæller med, når resten fordeles, og dommeren godtager hele svaret', async () => {
  // Uden Opdel på de nye (blandede værdier) går de to nye til de emner, den
  // låste gruppe ikke har.
  const data = withLock({ splitValues: ['Fransk'] });
  data.students.forEach((s) => { s.Sprog = 'Andet'; });
  assert.deepEqual(both(data), { groupTopics: ['Tysk', 'Spansk'], lockedTopics: { L: 'Fransk' } });

  const input = withLock({ splitValues: ['Tysk'] });
  const answer = await run(input, {});
  assert.deepEqual(answer.lockedTopics, { L: 'Tysk' });
  assert.deepEqual(judge(input, answer, { samples: 5 }).failures, []);
  assert.ok(judge(input, { ...answer, lockedTopics: { L: 'Spansk' } }, { samples: 5 }).failures.some((f) => f.check === 'topics'));
});
