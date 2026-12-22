// Beskedernes påstande prøvet mod ALLE delinger af små klasser (193. gennemsyn).
//
// bounds-exhaustive.test.mjs prøver grænserne. Her prøves det, læreren læser:
//   - efter kørslen: "Det kunne ikke undgås" (unavoidable) for Adskil, Adskil
//     altid, Klyng og Undgå hinanden. Siger beskeden det, må INGEN deling i
//     opdelingens størrelser (med Skal sammen-blokkene samlet) give et lavere
//     tal for reglen i puljen. Siger Klyng, at en Undgå hinanden-aftale er
//     grunden, gælder det de delinger, hvor aftalen holdes.
//   - før kørslen (check): "Mindst to ender i samme gruppe", "Det giver mindst
//     N par" og "kan ikke klynges". Ingen deling må give færre.
//   - Gerne med én af: "kan ikke komme i gruppe med" (før) og "Det kunne ikke
//     undgås" (efter). Ingen deling må opfylde aftalen uden at bryde en Undgå
//     hinanden-aftale (den vejer tungere, rules.js reachablePartners).
// Fordel og Balancér har deres egne udtømmende prøver (fordel-misses og
// bounds-exhaustive).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { run, check } from '../engine/engine.js';
import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { makeContext, measureRule, pairs, evaluate, computeBaselines } from '../engine/rules.js';
import { computeBounds } from '../engine/bounds.js';
import { postRunMessages } from '../engine/messages.js';
import { makeRandom, randomInt } from '../engine/random.js';

// Alle måder at lægge en puljes elever i grupper med størrelserne sizes.
// To tomme grupper af samme størrelse er ens, så kun den første tages.
function* fill(members, sizes) {
  const groups = sizes.map(() => []);
  function* place(i) {
    if (i === members.length) {
      yield groups.map((g) => g.slice());
      return;
    }
    for (let g = 0; g < sizes.length; g++) {
      if (groups[g].length >= sizes[g]) continue;
      if (g > 0 && !groups[g].length && !groups[g - 1].length && sizes[g] === sizes[g - 1]) continue;
      groups[g].push(members[i]);
      yield* place(i + 1);
      groups[g].pop();
    }
  }
  yield* place(0);
}

// Alle delinger af hele klassen: puljernes delinger sat sammen.
function allGroupings(task, layout, blocks) {
  let out = [[]];
  layout.pools.forEach((pool, p) => {
    const next = [];
    const options = [...fill(task.pools[p].members, pool.sizes)];
    for (const head of out) for (const tail of options) next.push([...head, ...tail]);
    out = next;
  });
  return out.filter((groups) => blocks.every((block) => groups.some((g) => block.every((s) => g.includes(s)))));
}

// En lille tilfældig klasse med Adskil, Adskil altid, Klyng og Fordel, af og
// til Opdel, og tilfældige aftaler.
function randomInput(random, seed) {
  const n = 5 + randomInt(random, 4);
  const letters = 'ABC';
  const students = Array.from({ length: n }, (_, i) => ({
    _rowId: `s${i}`,
    X: letters[randomInt(random, 3)],
    Y: letters[randomInt(random, 2 + randomInt(random, 2))],
    Z: random() < 0.15 ? '' : letters[randomInt(random, 3)],
    O: random() < 0.5 ? 'p' : 'q',
  }));
  const ids = students.map((s) => s._rowId);
  const types = ['separate', 'strict_separate', 'cluster', 'distribute'];
  const rules = [];
  for (let r = 1 + randomInt(random, 2); r > 0; r--) {
    const type = types[randomInt(random, types.length)];
    const column = ['X', 'Y', 'Z'][randomInt(random, 3)];
    rules.push(type.includes('separate') ? { type, column, values: ['A'] } : { type, column });
  }
  if (random() < 0.3) rules.unshift({ type: 'aggregate', column: 'O' });
  const pick = () => ids[randomInt(random, n)];
  const avoid = random() < 0.4 ? [[...new Set([pick(), pick(), pick(), pick()])]].filter((l) => l.length >= 2) : [];
  const together = random() < 0.3 ? [[...new Set([pick(), pick()])]].filter((l) => l.length === 2) : [];
  const prefer = random() < 0.3 ? [[...new Set([pick(), pick(), pick()])]].filter((l) => l.length >= 2) : [];
  const size = random() < 0.5
    ? { mode: 'perGroup', target: 2 + randomInt(random, 2), adjust: 'plus' }
    : { mode: 'count', count: 2 + randomInt(random, 2) };
  return {
    contractVersion: 3, view: 'home', students, rules, columnOrders: {},
    agreements: { together, avoid, prefer }, lockedGroups: [], size, topics: [],
    budget: { maxSeconds: 1, maxAttempts: 3 }, seed,
  };
}

test('"Det kunne ikke undgås", "mindst N par" og "kan ikke" holder for alle delinger (små klasser)', async () => {
  const random = makeRandom(1931);
  const seen = {};
  const count = (key) => (seen[key] = (seen[key] || 0) + 1);
  for (let trial = 0; trial < 250; trial++) {
    const input = randomInput(random, trial);
    const answer = await run(input, {});
    if (answer.status !== 'ok') continue;
    const task = buildTask(input);
    const layout = computeLayout(task);
    const { blocks, separatePairs } = checkFeasibility(task, layout);
    const messages = [...answer.messages, ...check(input).messages];
    if (!messages.length) continue;
    const all = allGroupings(task, layout, blocks);
    const engineGroups = answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id)));
    const poolIndex = (m) => (m.pool === null ? (task.splitRules.length ? null : 0) : task.pools.findIndex((q) => q.name === m.pool));

    // Reglens tal i puljen p (null: hele klassen).
    const ruleValue = (groups, rule, p) => {
      const groupPool = groups.map((g) => task.poolOf[g[0]]);
      const r = measureRule(makeContext(task, groups, groupPool), rule, blocks);
      return groups.reduce((sum, _, g) => sum + (p === null || groupPool[g] === p ? r.groups[g].value : 0), 0);
    };
    const avoidValue = (groups, list, p) =>
      groups.reduce((sum, g) => sum + pairs(g.filter((s) => list.includes(s) && (p === null || task.poolOf[s] === p)).length), 0);
    const preferMet = (groups, a) => groups.some((g) => g.includes(a.main) && a.partners.some((s) => g.includes(s)));
    // Det mindste tal, beskeden lover. Står der intet tal, er det mindst 1.
    const claimed = (text, pattern) => Math.max(1, Number(pattern.exec(text)?.[1] ?? 1));

    // groups: den deling, beskeden handler om (efter kørslen).
    const verify = (m, groups) => {
      const p = poolIndex(m);
      const students = m.students.map((id) => task.indexOf.get(id));
      const rule = m.rule === null ? null : task.rules[m.rule];
      if (m.text.startsWith('Gerne med én af')) {
        if (m.code !== 'prefer-unavoidable' && !m.unavoidable) return;
        const agreement = task.prefer.find((a) => a.main === students[0]);
        const clean = all.some((g) => preferMet(g, agreement) && task.avoid.every((list) => avoidValue(g, list, null) === 0));
        assert.ok(!clean, `${m.text} (forsøg ${trial})`);
        count('gerne');
      } else if (m.text.startsWith('Undgå hinanden')) {
        const min = Math.min(...all.map((g) => avoidValue(g, students, p)));
        if (m.code === 'avoid-unavoidable') {
          assert.ok(min >= claimed(m.text, /mindst (\d+) par/), `${m.text} (forsøg ${trial}, bedst ${min})`);
          count('undgå før');
        } else if (m.unavoidable) {
          assert.equal(avoidValue(groups, students, p), min, `${m.text} (forsøg ${trial})`);
          count('undgå efter');
        }
      } else if (rule && (rule.type.endsWith('separate') || rule.type === 'cluster')) {
        const min = Math.min(...all.map((g) => ruleValue(g, rule, p)));
        if (m.type === 'impossible') {
          const least = rule.type === 'cluster'
            ? claimed(m.text, /(\d+) værdier har kun én/)
            : claimed(m.text, /mindst (\d+) par/);
          assert.ok(min >= least, `${m.text} (forsøg ${trial}, bedst ${min})`);
          count(`${rule.type} før`);
        } else if (m.code === 'rule-not-met' && m.unavoidable && /skal undgå hinanden/.test(m.text)) {
          // Klyng med Undgå hinanden (563. gennemsyn): beskeden siger, at
          // aftalen er grunden, så den bedste deling er en, hvor ingen med
          // samme værdi, der skal undgå hinanden, står sammen. Aftalen vejer
          // tungere end reglerne, og beskeden står kun, når den er holdt.
          const sameValueApart = (g) => task.avoid.every((list) => g.every((members) => {
            const inside = members.filter((s) => list.includes(s) && rule.textId[s] >= 0);
            return new Set(inside.map((s) => rule.textId[s])).size === inside.length;
          }));
          assert.ok(sameValueApart(groups), `${m.text} (forsøg ${trial}): aftalen er brudt`);
          const held = Math.min(...all.filter(sameValueApart).map((g) => ruleValue(g, rule, p)));
          assert.equal(ruleValue(groups, rule, p), held, `${m.text} (forsøg ${trial})`);
          count('cluster efter, aftale');
        } else if (m.code === 'rule-not-met' && m.unavoidable) {
          assert.equal(ruleValue(groups, rule, p), min, `${m.text} (forsøg ${trial})`);
          count(`${rule.type} efter`);
        }
      }
    };
    for (const m of messages) verify(m, engineGroups);
    // Motoren finder næsten altid det bedste i så små klasser, så beskederne
    // efter kørslen prøves også på ALLE delinger, som motoren kunne have
    // endt med: "Det kunne ikke undgås" må kun stå, hvor delingen er bedst.
    const groupPool = layout.groups.map((g) => g.pool);
    const baselines = computeBaselines(task, layout, groupPool);
    const bounds = computeBounds(task, layout);
    for (const groups of all) {
      const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
      for (const m of postRunMessages(task, groups, evaluation, { layout, blocks, separatePairs, bounds, likelyBest: false })) verify(m, groups);
    }
  }
  // Prøven skal faktisk nå alle slags påstande.
  for (const key of ['gerne', 'undgå før', 'undgå efter', 'separate før', 'separate efter', 'strict_separate før', 'cluster før', 'cluster efter', 'cluster efter, aftale']) {
    assert.ok(seen[key] > 0, `ingen "${key}" i prøven: ${JSON.stringify(seen)}`);
  }
});

test('Undgå hinanden på tværs af Opdel: tallet før kørslen siger "af eleverne", når ikke alle står i puljen', () => {
  const O = ['p', 'p', 'p', 'p', 'q', 'q', 'q', 'q'];
  const input = {
    contractVersion: 3, view: 'home', students: O.map((o, i) => ({ _rowId: `e${i}`, O: o })),
    rules: [{ type: 'aggregate', column: 'O' }], columnOrders: {},
    agreements: { together: [], avoid: [['e0', 'e1', 'e2', 'e4']], prefer: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 2, adjust: 'plus' }, topics: [], budget: { maxSeconds: 1, maxAttempts: 3 }, seed: 1,
  };
  const [m] = check(input).messages.filter((x) => x.code === 'avoid-unavoidable');
  // students er hele aftalen (appen genkender aftalen på den) ...
  assert.equal(m.students.length, 4);
  // ... så tallet foran {elever} må ikke ligne en optælling af navnene.
  assert.equal(m.text, 'Undgå hinanden inden for "p": 3 af eleverne ({elever}) skal i hver sin gruppe, men der er kun 2 grupper. Mindst to ender i samme gruppe.');
  // Uden Opdel står alle i puljen, og teksten er uændret.
  const whole = { ...input, rules: [], size: { mode: 'count', count: 2 }, agreements: { together: [], avoid: [['e0', 'e1', 'e2']], prefer: [] } };
  const [w] = check(whole).messages.filter((x) => x.code === 'avoid-unavoidable');
  assert.match(w.text, /^Undgå hinanden: 3 elever \(\{elever\}\) skal i hver sin gruppe, men der er kun 2 grupper\./);
});
