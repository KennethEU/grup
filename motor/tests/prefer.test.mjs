// Gerne med én af (agreements.prefer): hovedpersonen (listens første) skal
// helst stå i gruppe med mindst én af de andre på listen. Blød: den stopper
// aldrig en dannelse, og den har sit eget trin lige efter Undgå hinanden.
//
// Testene her:
//   - tællerne (modules.js) giver det samme som den præcise måling (rules.js)
//     og som dommeren, også efter mange bytninger,
//   - et bytte prøvet uden at flytte = et bytte prøvet ved at flytte,
//   - uden aftalen er rangordenen præcis som før (intet ekstra trin),
//   - beskederne før og efter kørslen,
//   - aftalen holder, og makkeren skifter fra dannelse til dannelse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { computeBaselines, evaluate, levelPlan, measurePrefer, makeContext, atBestPossible } from '../engine/rules.js';
import { Attempt } from '../engine/search.js';
import { makeRandom, randomInt } from '../engine/random.js';
import { run, check } from '../engine/engine.js';
import { judge } from '../judge/judge.mjs';

const close = (a, b) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));

// Sæt 1's stamgruppe-input med tilfældige Gerne med én af-aftaler. Nogle
// elever er hovedperson i én aftale og makker i en anden, så tællerne skal
// klare begge roller på én gang.
function withRandomPrefer(input, random) {
  const ids = input.students.map((s) => s._rowId);
  const lists = [];
  const count = 1 + randomInt(random, 4);
  for (let k = 0; k < count; k++) {
    const size = 2 + randomInt(random, 3);
    const list = [];
    while (list.length < Math.min(size, ids.length)) {
      const id = ids[randomInt(random, ids.length)];
      if (!list.includes(id)) list.push(id);
    }
    lists.push(list);
  }
  // En aftale, der deler en elev med den første, i den anden rolle.
  if (lists[0].length >= 2) lists.push([lists[0][1], lists[0][0], ids[randomInt(random, ids.length)]].filter((id, i, a) => a.indexOf(id) === i));
  return { ...input, agreements: { ...(input.agreements || {}), prefer: lists } };
}

function homeInputs() {
  const SET = 'testdata/saet-1';
  return readdirSync(SET)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .sort()
    .map((f) => [f, JSON.parse(readFileSync(join(SET, f), 'utf8'))])
    .filter(([, input]) => input.view !== 'matrix');
}

// Sæt 1's matrix-input (aftalen gælder også dér, under kilderne).
function matrixInputs() {
  const SET = 'testdata/saet-1';
  return readdirSync(SET)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .sort()
    .map((f) => [f, JSON.parse(readFileSync(join(SET, f), 'utf8'))])
    .filter(([, input]) => input.view === 'matrix');
}

function attemptFor(input, seed = 1) {
  const task = buildTask(input);
  const layout = computeLayout(task);
  const feas = checkFeasibility(task, layout);
  if (feas.reasons.length || layout.total === 0) return null;
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool, 20);
  const attempt = new Attempt(task, layout, feas.blocks, baselines, seed);
  attempt.build();
  return { attempt, task, layout, feas, groupPool, baselines };
}

test('tællerne = den præcise måling, og et bytte uden at flytte = ved at flytte', () => {
  const random = makeRandom(5);
  let inputs = 0;
  let swaps = 0;
  for (const [file, base] of [...homeInputs(), ...matrixInputs()]) {
    const input = withRandomPrefer(base, random);
    const built = attemptFor(input);
    if (!built) continue;
    const { attempt, task, feas, groupPool, baselines } = built;
    const state = attempt.state;
    const at = state.model.levels.findIndex((l) => l.kind === 'prefer');
    // Et trin, præcis når der er en aftale tilbage (en klasse med én elev har ingen).
    assert.equal(at >= 0, task.prefer.length > 0, `${file}: prefer-trin uden aftale eller omvendt`);
    if (at < 0) continue;
    const exactCheck = (label) => {
      const exact = evaluate(task, state.groupsAsLists(), groupPool, feas.blocks, baselines);
      assert.equal(state.totals[at], exact.vector[at], `${label}: tæller ${state.totals[at]} ≠ måling ${exact.vector[at]}`);
    };
    exactCheck(`${file} efter opbygning`);
    for (let k = 0; k < 80; k++) {
      const s = randomInt(random, task.n);
      const t = randomInt(random, task.n);
      const g = state.groupOf[s];
      const h = state.groupOf[t];
      if (g === h || attempt.groupPool[g] !== attempt.groupPool[h]) continue;
      if (attempt.blockOf[s] >= 0 || attempt.blockOf[t] >= 0) continue;
      const quick = Float64Array.from(state.trySwap(s, t));
      const slow = Float64Array.from(state.tryMoves([s, h, t, g]));
      quick.forEach((d, l) => {
        const same = state.integerLevel[l] ? d === slow[l] : close(d, slow[l]);
        assert.ok(same, `${file} bytte ${k}: trin ${l} (${state.model.levels[l].kind}) ${d} ≠ ${slow[l]}`);
      });
      const done = state.commitMoves([s, h, t, g]);
      slow.forEach((d, l) => assert.ok(close(d, done[l]), `${file}: prøv ≠ gør på trin ${l}`));
      swaps++;
      // Af og til én elev alene, så størrelserne skifter.
      if (k % 15 === 7) {
        const x = randomInt(random, task.n);
        const from = state.groupOf[x];
        const groups = attempt.groupsOfPool[attempt.groupPool[from]];
        const to = groups[randomInt(random, groups.length)];
        if (to !== from && attempt.blockOf[x] < 0 && state.size[from] > 1) state.commitMoves([x, to]);
      }
    }
    exactCheck(`${file} efter bytninger`);
    inputs++;
  }
  assert.ok(inputs > 200, `kun ${inputs} input`);
  assert.ok(swaps > 10000, `kun ${swaps} bytninger`);
});

test('motorens måling = dommerens, og rangordenen har samme trin', () => {
  const random = makeRandom(9);
  let compared = 0;
  for (const [file, base] of [...homeInputs().slice(0, 120), ...matrixInputs()]) {
    const input = withRandomPrefer(base, random);
    const built = attemptFor(input);
    if (!built) continue;
    const { attempt, task, feas, groupPool, baselines } = built;
    const groups = attempt.state.groupsAsLists();
    const answer = { status: 'ok', groups: groups.map((m) => ({ members: m.map((s) => task.ids[s]), topic: null })) };
    const theirs = judge(input, answer);
    const mine = evaluate(task, groups, groupPool, feas.blocks, baselines, { tieBreak: false });
    assert.equal(mine.prefer.value, theirs.prefer.value, `${file} value`);
    assert.equal(mine.prefer.best, theirs.prefer.best, `${file} best`);
    const at = levelPlan(task).findIndex((l) => l.kind === 'prefer');
    const step = theirs.precedence.steps.findIndex((s) => s.label === 'Gerne med én af');
    // Dommerens første tal er de faste krav; motorens række starter et trin senere.
    assert.equal(step < 0 ? -1 : step - 1, at, `${file}: trinnet står forskellige steder`);
    compared++;
  }
  assert.ok(compared > 100 + matrixInputs().length / 2);
});

test('uden aftalen: ingen prefer-trin, og en tom liste giver heller intet', () => {
  for (const [, input] of homeInputs().slice(0, 30)) {
    assert.ok(!levelPlan(buildTask(input)).some((l) => l.kind === 'prefer'));
    const empty = { ...input, agreements: { ...(input.agreements || {}), prefer: [] } };
    assert.ok(!levelPlan(buildTask(empty)).some((l) => l.kind === 'prefer'));
  }
});

// Otte elever, fire grupper à to. X skal helst med A eller B.
function small(extra = {}) {
  const names = ['X', 'A', 'B', 'c', 'd', 'e', 'f', 'g'];
  return {
    contractVersion: 3,
    view: 'home',
    students: names.map((id, i) => ({ _rowId: id, Hold: i < 4 ? '1' : '2', Køn: i % 2 ? 'P' : 'D' })),
    rules: [],
    agreements: { avoid: [], together: [], prefer: [['X', 'A', 'B']] },
    lockedGroups: [],
    size: { mode: 'count', count: 4 },
    topics: [],
    seed: 1,
    budget: { maxSeconds: 2, maxAttempts: 3 },
    ...extra,
  };
}

function groupWith(answer, id) {
  return answer.groups.find((g) => g.members.includes(id)).members;
}

test('aftalen holder: X står med A eller B, og ingen besked om den', async () => {
  const answer = await run(small());
  assert.equal(answer.status, 'ok');
  const mine = groupWith(answer, 'X');
  assert.ok(mine.includes('A') || mine.includes('B'), `X står med ${mine}`);
  assert.ok(!answer.messages.some((m) => m.students.includes('X')));
});

// Matrix "Fuld": to stamgrupper à fire, så fire matrixgrupper à to med én
// fra hver stamgruppe. X og A står i samme stamgruppe, B i den anden.
function smallMatrix(prefer) {
  return {
    ...small({ agreements: { avoid: [], together: [], prefer } }),
    view: 'matrix',
    size: { mode: 'full' },
    matrix: { source: 'homeGroup', homeGroups: [
      { id: 'S1', members: ['X', 'A', 'c', 'd'], topic: null },
      { id: 'S2', members: ['B', 'e', 'f', 'g'], topic: null },
    ] },
  };
}

test('matrix: aftalen gælder, og trinnet står lige under kilderne', () => {
  const task = buildTask(smallMatrix([['X', 'A', 'B']]));
  assert.equal(task.prefer.length, 1);
  const kinds = levelPlan(task).map((l) => l.kind);
  assert.equal(kinds.indexOf('prefer'), kinds.indexOf('sources') + 1);
  // Uden aftalen er rækken præcis som før.
  const without = levelPlan(buildTask(smallMatrix([]))).map((l) => l.kind);
  assert.deepEqual(kinds.filter((k) => k !== 'prefer'), without);
});

test('matrix: X kommer med B fra den anden stamgruppe, og blandingen holder', async () => {
  for (let seed = 1; seed <= 8; seed++) {
    const answer = await run({ ...smallMatrix([['X', 'A', 'B']]), seed });
    const mine = groupWith(answer, 'X');
    assert.ok(mine.includes('B'), `seed ${seed}: X står med ${mine}`);
    assert.ok(!mine.includes('A'), `seed ${seed}: to fra samme stamgruppe`);
    assert.ok(!answer.messages.some((m) => m.students.includes('X')), `seed ${seed}: besked om X`);
  }
});

test('matrix: kun en makker fra samme stamgruppe giver en blå note og "kunne ikke undgås"', async () => {
  const input = smallMatrix([['X', 'A']]);
  const before = check(input).messages.filter((m) => m.code === 'prefer-unavoidable');
  assert.equal(before.length, 1);
  assert.match(before[0].text, /matrixen tager højst én fra hver stamgruppe, og de står i samme stamgruppe/);
  const answer = await run(input);
  const mine = groupWith(answer, 'X');
  assert.ok(!mine.includes('A'), 'blandingen blev brudt for aftalens skyld');
  const after = answer.messages.filter((m) => m.code === 'rule-not-met' && m.students[0] === 'X');
  assert.equal(after.length, 1);
  assert.equal(after[0].unavoidable, true);
  // Og søgningen ved, at det er det bedst mulige.
  const task = buildTask(input);
  const layout = computeLayout(task);
  const groupPool = layout.groups.map((g) => g.pool);
  const groups = answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id)));
  const ev = evaluate(task, groups, groupPool, checkFeasibility(task, layout).blocks, computeBaselines(task, layout, groupPool, 20));
  assert.equal(ev.prefer.best, 1);
  assert.equal(ev.prefer.value, 1);
});

test('matrix: aftalen gør aldrig blandingen af stamgrupperne værre', async () => {
  // For hvert matrix-input i sæt 1 med tilfældige aftaler: står kilderne ved
  // det bedst mulige uden aftalen, så gør de det også med aftalen.
  const random = makeRandom(13);
  let compared = 0;
  for (const [file, base] of matrixInputs()) {
    const input = withRandomPrefer({ ...base, seed: 3, budget: { maxSeconds: 2, maxAttempts: 3 } }, random);
    const plain = { ...input, agreements: { ...(input.agreements || {}), prefer: [] } };
    const a = await run(plain, { cores: 1 });
    const b = await run(input, { cores: 1 });
    if (a.status !== 'ok' || b.status !== 'ok') continue;
    const ja = judge(plain, a).matrixSources;
    const jb = judge(input, b).matrixSources;
    if (!ja || !jb) continue;
    if (ja.value <= ja.best) assert.ok(jb.value <= jb.best, `${file}: kilderne ${jb.value} > bedst ${jb.best} med aftalen`);
    compared++;
  }
  assert.ok(compared >= 5, `kun ${compared} matrix-input`);
});

test('hovedpersonen er ikke sin egen makker, og en aftale uden makkere falder bort', () => {
  const task = buildTask(small({ agreements: { prefer: [['X', 'X', 'A'], ['B', 'B'], ['ukendt', 'A']] } }));
  assert.deepEqual(task.prefer, [{ main: task.indexOf.get('X'), partners: [task.indexOf.get('A')] }]);
});

test('Undgå hinanden vejer tungere: X undgår A og står med B', async () => {
  const answer = await run(small({ agreements: { avoid: [['X', 'A']], together: [], prefer: [['X', 'A', 'B']] } }));
  const mine = groupWith(answer, 'X');
  assert.ok(!mine.includes('A'));
  assert.ok(mine.includes('B'));
});

test('Opdel i hver sin pulje: blå note før kørslen og ét resultat bagefter, ingen stop', async () => {
  // X og A/B på hvert sit hold. Opdel på Hold.
  const input = small({
    rules: [{ type: 'aggregate', column: 'Hold' }],
    students: ['X', 'c', 'd', 'e', 'A', 'B', 'f', 'g'].map((id, i) => ({ _rowId: id, Hold: i < 4 ? '1' : '2' })),
  });
  const before = check(input);
  assert.equal(before.status, 'ok');
  const note = before.messages.find((m) => m.code === 'prefer-unavoidable');
  assert.ok(note, 'ingen note før kørslen');
  assert.equal(note.type, 'note');
  assert.deepEqual(note.students, ['X', 'A', 'B']);
  assert.match(note.text, /\{elev\} kan ikke komme i gruppe med \{andre\}, fordi Opdel deler dem/);

  const answer = await run(input);
  assert.equal(answer.status, 'ok');
  const results = answer.messages.filter((m) => m.students.includes('X'));
  assert.equal(results.length, 1, JSON.stringify(results));
  assert.equal(results[0].code, 'rule-not-met');
  assert.equal(results[0].rule, null);
  assert.equal(results[0].unavoidable, true);
  assert.deepEqual(results[0].students, ['X', 'A', 'B']);
  assert.match(results[0].text, /^Gerne med én af: \{elev\} står ikke i gruppe med \{andre\} \(\{gruppe:\d+\}\)\. Det kunne ikke undgås/);
});

test('Adskil altid står imod: aftalen brydes, resten holder', async () => {
  // Alle tre har "P", og Adskil altid på Køn holder dem adskilt.
  const input = small({
    students: ['X', 'A', 'B', 'c', 'd', 'e', 'f', 'g'].map((id, i) => ({ _rowId: id, Køn: i < 3 ? 'P' : 'D', Hold: '1' })),
    rules: [{ type: 'strict_separate', column: 'Køn', values: ['P'] }],
  });
  const answer = await run(input);
  assert.equal(answer.status, 'ok');
  const mine = groupWith(answer, 'X');
  assert.ok(!mine.includes('A') && !mine.includes('B'));
  const result = answer.messages.find((m) => m.code === 'rule-not-met' && m.students.includes('X'));
  assert.ok(result);
  // Kunne i princippet lade sig gøre (samme pulje, plads til to); det er
  // reglen over den, der står imod. Derfor ikke "kunne ikke undgås".
  assert.equal(result.unavoidable, false);
});

test('tilfældighed: over mange dannelser står X både med A og med B', async () => {
  const seen = { A: 0, B: 0, both: 0, none: 0 };
  for (let seed = 1; seed <= 30; seed++) {
    const answer = await run(small({ seed, size: { mode: 'count', count: 3 } }));
    const mine = groupWith(answer, 'X');
    const a = mine.includes('A');
    const b = mine.includes('B');
    if (a && b) seen.both++;
    else if (a) seen.A++;
    else if (b) seen.B++;
    else seen.none++;
  }
  assert.equal(seen.none, 0, JSON.stringify(seen));
  assert.ok(seen.A >= 5 && seen.B >= 5, JSON.stringify(seen));
});

test('measurePrefer i hånden', () => {
  const task = buildTask(small({ agreements: { prefer: [['X', 'A', 'B'], ['A', 'c']] } }));
  const id = (x) => task.indexOf.get(x);
  const groups = [[id('X'), id('A')], [id('B'), id('c')], [id('d'), id('e')], [id('f'), id('g')]];
  const ctx = makeContext(task, groups, [0, 0, 0, 0]);
  // X står med A (opfyldt). A står uden c (ikke opfyldt, i gruppe 0).
  const m = measurePrefer(ctx);
  assert.equal(m.value, 1);
  assert.equal(m.best, 0);
  assert.equal(m.groups[0].value, 1);
});

test('trinnet står før Adskil: Gerne med én af vinder over Adskil', async () => {
  // X, A og B har alle "P", og Adskil på Køn vil holde dem adskilt (der er
  // grupper nok). Gerne med én af vejer tungere: X står med A eller B, og
  // Adskil får ét par.
  const input = small({
    students: ['X', 'A', 'B', 'c', 'd', 'e', 'f', 'g'].map((id, i) => ({ _rowId: id, Køn: i < 3 ? 'P' : 'D', Hold: '1' })),
    rules: [{ type: 'separate', column: 'Køn', values: ['P'] }],
  });
  const task = buildTask(input);
  const kinds = levelPlan(task).map((l) => l.kind);
  assert.ok(kinds.indexOf('prefer') > kinds.indexOf('avoid'));
  assert.ok(kinds.indexOf('prefer') < kinds.indexOf('heavy'));
  const answer = await run(input);
  const mine = groupWith(answer, 'X');
  assert.ok(mine.includes('A') || mine.includes('B'), `X står med ${mine}`);
  assert.equal(answer.rules[0].met, false);
});

test('"ved det bedst mulige" kræver, at Gerne med én af er opfyldt, når den kan', () => {
  const task = buildTask(small());
  const id = (x) => task.indexOf.get(x);
  const layout = computeLayout(task);
  const groupPool = layout.groups.map((g) => g.pool);
  const apart = [[id('X'), id('c')], [id('A'), id('d')], [id('B'), id('e')], [id('f'), id('g')]];
  const together = [[id('X'), id('A')], [id('c'), id('d')], [id('B'), id('e')], [id('f'), id('g')]];
  const baselines = computeBaselines(task, layout, groupPool, 20);
  assert.equal(atBestPossible(task, evaluate(task, apart, groupPool, [], baselines)), false);
  assert.equal(atBestPossible(task, evaluate(task, together, groupPool, [], baselines)), true);
});

test('Undgå hinanden med alle makkerne: blå note før, og "kunne ikke undgås" bagefter', async () => {
  const input = small({ agreements: { avoid: [['X', 'A'], ['X', 'B']], together: [], prefer: [['X', 'A', 'B']] } });
  const note = check(input).messages.find((m) => m.code === 'prefer-unavoidable');
  assert.ok(note);
  assert.match(note.text, /fordi en Undgå hinanden-aftale holder dem adskilt/);
  const answer = await run(input);
  const result = answer.messages.find((m) => m.code === 'rule-not-met' && m.students[0] === 'X');
  assert.equal(result.unavoidable, true);
  assert.ok(!answer.messages.some((m) => m.code === 'prefer-unavoidable'), 'advarslen står også efter kørslen');
});
