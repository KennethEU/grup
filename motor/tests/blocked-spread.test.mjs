// Det bedst mulige for Adskil og for elever uden værdi, når Skal sammen-blokke
// binder markerede elever sammen (484. gennemsyn, 18/12 2026).
//
// Før var grænsen max(jævn spredning, blokkenes egne par). Den var for lav,
// når en blok med flere markerede også tog en gruppe fra de andre: 40 elever
// uden tal i 30 grupper med en blok på 3 gav 10, men 11 er det mindste. Så
// nåede motoren aldrig "det bedst mulige" og prøvede, til forsøgene var enige.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { blockedSpreadPairs, pairs } from '../engine/rules.js';
import { blockedSpreadPairs as judgeBlockedSpreadPairs } from '../judge/rules.mjs';
import { run } from '../engine/engine.js';

// Udtømmende: alle måder at lægge blokkene i grupperne (også flere i samme
// gruppe) og fordele resten. Gruppernes pladser tælles ikke, som i grænsen.
function bruteForce(m, k, loads) {
  const rest = m - loads.reduce((a, b) => a + b, 0);
  let best = Infinity;
  const spreadRest = (g, left, counts) => {
    if (g === k - 1) {
      const last = counts.slice();
      last[g] += left;
      best = Math.min(best, last.reduce((sum, x) => sum + pairs(x), 0));
      return;
    }
    for (let t = 0; t <= left; t++) {
      const next = counts.slice();
      next[g] += t;
      spreadRest(g + 1, left - t, next);
    }
  };
  const place = (i, counts) => {
    if (i === loads.length) return spreadRest(0, rest, counts);
    for (let g = 0; g < k; g++) {
      const next = counts.slice();
      next[g] += loads[i];
      place(i + 1, next);
    }
  };
  place(0, new Array(k).fill(0));
  return best;
}

test('grænsen er det mindst mulige, når der er højst én blok pr. gruppe (udtømmende)', () => {
  let cases = 0;
  for (let k = 1; k <= 4; k++) {
    for (let m = 0; m <= 9; m++) {
      const visit = (loads, sum) => {
        if (loads.length) {
          cases++;
          const exact = bruteForce(m, k, loads);
          const engine = blockedSpreadPairs(m, k, loads);
          assert.equal(engine, judgeBlockedSpreadPairs(m, k, loads), `motor og dommer: m=${m} k=${k} ${loads}`);
          // Aldrig over det mindst mulige (ellers stopper motoren for tidligt),
          // og præcis det, når blokkene kan stå hver for sig.
          assert.ok(engine <= exact, `over det mindste: m=${m} k=${k} ${loads}`);
          if (loads.length <= k) assert.equal(engine, exact, `m=${m} k=${k} ${loads}`);
        }
        if (loads.length < 3) for (let x = 1; x + sum <= m; x++) visit([...loads, x], sum + x);
      };
      visit([], 0);
    }
  }
  assert.ok(cases > 1000);
});

test('uden blokke er grænsen den jævne spredning, og blokke uden markerede tæller ikke', () => {
  assert.equal(blockedSpreadPairs(9, 4, []), 6);
  assert.equal(blockedSpreadPairs(9, 4, [0, 0]), 6);
  assert.equal(blockedSpreadPairs(40, 30, [3]), 11);
  assert.equal(judgeBlockedSpreadPairs(40, 30, [3]), 11);
});

// 120 elever, 40 uden tal, alle andre 7: Ensartede kan nå 0, og eleverne uden
// tal kan stå højst to sammen. Med en blok på tre uden tal er 11 par det
// mindste. Før blev motoren ved, til 20 forsøg var enige; nu stopper den i
// første forsøg, som uden blokken.
test('Ensartede med en blok af elever uden tal stopper, når det bedst mulige er nået', async () => {
  const students = [];
  for (let i = 0; i < 120; i++) students.push({ _rowId: `e${i}`, Karakter: i < 40 ? '' : '7' });
  const answer = await run({
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'minimizediff', column: 'Karakter' }],
    columnOrders: {},
    agreements: { together: [['e0', 'e1', 'e2']], avoid: [] },
    lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    topics: [],
    matrix: null,
    budget: { maxSeconds: 30, maxAttempts: 20, minAttempts: 2 },
    seed: 1,
  }, { onProgress: () => {}, isCancelled: () => false });
  assert.equal(answer.status, 'ok');
  const blank = new Set(students.filter((s) => s.Karakter === '').map((s) => s._rowId));
  const blankPairs = answer.groups.reduce((sum, g) => sum + pairs(g.members.filter((id) => blank.has(id)).length), 0);
  assert.equal(blankPairs, 11);
  assert.ok(answer.stats.attempts <= 2, `forsøg: ${answer.stats.attempts}`);
});
