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
