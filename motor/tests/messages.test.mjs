// Beskeder og tal i svaret efter Kenneths prøve og kodegennemgangen:
// matrix-kilder, Fordel og dagens test, ugyldigt input, fremgang og
// forsøgets nummer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { run, check } from '../engine/engine.js';

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

// Matrix med "antal grupper" 6, 28 elever og kun to kilder (emner): Ukraine 12
// og Island 16. "Højst én fra hver kilde" kan ikke holde.
function matrixInput() {
  const students = Array.from({ length: 28 }, (_, i) => ({ _rowId: `e${i}`, Køn: i % 2 ? 'Pige' : 'Dreng' }));
  const ids = students.map((s) => s._rowId);
  return {
    contractVersion: 3,
    view: 'matrix',
    students,
    rules: [{ type: 'distribute', column: 'Køn' }],
    columnOrders: {},
    agreements: { together: [], avoid: [] },
    lockedGroups: [],
    size: { mode: 'count', count: 6 },
    topics: [],
    matrix: {
      source: 'topic',
      homeGroups: [
        { id: 'H1', members: ids.slice(0, 6), topic: 'Ukraine' },
        { id: 'H2', members: ids.slice(6, 12), topic: 'Ukraine' },
        { id: 'H3', members: ids.slice(12, 20), topic: 'Island' },
        { id: 'H4', members: ids.slice(20, 28), topic: 'Island' },
      ],
    },
    budget: { maxSeconds: 2, maxAttempts: 5 },
    seed: 1,
  };
}

test('matrix med færre kilder end pladser: én note (ikke rød), den samme i check og efter kørslen', async () => {
  const input = matrixInput();
  const key = (m) => `${m.code}|${m.rule}|${m.pool}|${m.values.join('/')}`;
  const before = check(input).messages.filter((m) => m.code === 'matrix-sources-spread');
  const answer = await run(input, {});
  const after = answer.messages.filter((m) => m.code === 'matrix-sources-spread');
  assert.equal(before.length, 1);
  assert.deepEqual(after, before);
  assert.equal(before[0].type, 'note');
  assert.match(before[0].text, /2 fra "Ukraine" og 2–3 fra "Island"/);
  assert.equal(key(before[0]), key(after[0]));
  // Ingen røde beskeder og intet om "par" (kilderne er ved det bedst mulige).
  assert.ok(!answer.messages.some((m) => m.type === 'impossible' || / par /.test(m.text)));
});

// Kodegennemgangens fund 1: 5 A og 4 B i grupper på 5 og 4. AAABB + AABB
// består dagens test; AABBB + AAAB har samme retfærdige antal, men ikke.
test('Fordel: motoren vælger en deling, der består dagens test, når den findes', async () => {
  const students = 'AAAAABBBB'.split('').map((v, i) => ({ _rowId: `r${i}`, Køn: v }));
  const base = {
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'distribute', column: 'Køn' }],
    columnOrders: {},
    agreements: { together: [], avoid: [] },
    lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    topics: [],
    budget: { maxSeconds: 1, maxAttempts: 3 },
  };
  for (let seed = 1; seed <= 20; seed++) {
    const answer = await run({ ...base, seed }, {});
    assert.equal(answer.rules[0].met, true, `frø ${seed}`);
  }
});

test('Fordel: "kunne ikke undgås" kun, når dagens test beviseligt ikke kan bestås', async () => {
  // 7 A og 1 B i to grupper på 4: B kan kun være i én gruppe, så den anden
  // gruppe mangler en værdi (dagens test kan ikke bestås).
  const students = 'AAAAAAAB'.split('').map((v, i) => ({ _rowId: `r${i}`, Køn: v }));
  const answer = await run(
    {
      contractVersion: 3,
      view: 'home',
      students,
      rules: [{ type: 'distribute', column: 'Køn' }],
      columnOrders: {},
      agreements: { together: [], avoid: [] },
      lockedGroups: [],
      size: { mode: 'perGroup', target: 4, adjust: 'plus' },
      topics: [],
      budget: { maxSeconds: 1, maxAttempts: 3 },
      seed: 1,
    },
    {},
  );
  const note = answer.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(note.unavoidable, true);
});

test('Fordel: "så lige, som klassen tillader" i sæt 1 står kun, når hver gruppe har sin retfærdige andel', async () => {
  const { buildTask } = await import('../engine/task.js');
  const { computeLayout } = await import('../engine/sizes.js');
  const { measureDistribute, makeContext } = await import('../engine/rules.js');
  const { readdirSync } = await import('node:fs');
  let checked = 0;
  for (const file of readdirSync('testdata/saet-1').filter((f) => f.endsWith('.json') && !f.startsWith('_')).filter((_, i) => i % 5 === 0)) {
    const input = load(`testdata/saet-1/${file}`);
    if (!input.rules.some((r) => r.type === 'distribute')) continue;
    const answer = await run({ ...input, seed: 1, budget: { maxSeconds: 1, maxAttempts: 2, minAttempts: 1 } }, {});
    if (answer.status !== 'ok') continue;
    const task = buildTask(input);
    const layout = computeLayout(task);
    const members = answer.groups.map((g) => g.members.map((id) => task.indexOf.get(id)));
    const groupPool = layout.groups.map((g) => g.pool);
    for (const m of answer.messages) {
      if (m.code !== 'rule-not-met' || m.rule === null || input.rules[m.rule].type !== 'distribute') continue;
      const rule = task.rules.find((r) => r.index === m.rule);
      const measure = measureDistribute(makeContext(task, members, groupPool), rule);
      // Tallet i beskedens egen pulje (matrix "Fuld": hele opgaven).
      const p = m.pool === null ? null : task.pools.findIndex((pool) => pool.name === m.pool);
      const value = measure.groups.reduce((sum, g, i) => sum + (p === null || layout.wholeTask || groupPool[i] === p ? g.value : 0), 0);
      // Fordel er kun "det bedst mulige", når grupperne er så lige, som
      // klassen tillader (250. gennemsyn), og det er de kun med tallet 0.
      assert.equal(Boolean(m.unavoidable), Boolean(m.evenAsPossible), `${file} regel ${m.rule}`);
      assert.equal(Boolean(m.evenAsPossible), value === 0, `${file} regel ${m.rule} pulje ${m.pool}`);
      if (m.evenAsPossible) checked++;
    }
  }
  assert.ok(checked > 5, `kun ${checked} tjekket`);
});

test('ugyldigt input (ingen elever): unsupported med en grund, ikke "umulig" uden besked', async () => {
  const input = { ...load('testdata/saet-1/010-rigtig-realistisk-seks-regler.json'), students: [], seed: 1 };
  const answer = await run(input, {});
  assert.equal(answer.status, 'unsupported');
  assert.equal(answer.reason.code, 'invalid-input');
  assert.ok(answer.reason.text.length > 0);
  assert.equal(check(input).status, 'unsupported');
});

test('stats: vinderens nummer, antal forsøg og andre lige så gode; fremgang tæller ikke "ikke målt"', async () => {
  const input = { ...load('testdata/saet-1/116-tilfaeldig-12.json'), seed: 2, budget: { maxSeconds: 2, maxAttempts: 8, minAttempts: 2 } };
  let last = null;
  const answer = await run(input, { onProgress: (p) => (last = p.progress) });
  const { attempts, winner, sameAsWinner } = answer.stats;
  assert.ok(Number.isInteger(winner) && winner >= 1 && winner <= attempts);
  assert.ok(Number.isInteger(sameAsWinner) && sameAsWinner >= 0 && sameAsWinner <= attempts - 1);
  const measured = answer.rules.filter((r) => r.met !== null).length;
  assert.equal(last.rulesTotal, measured);
  assert.equal(last.rulesMet, answer.rules.filter((r) => r.met === true).length);
});

// Matrixens beskeder siger "stamgruppe" (eller "emne", når der blandes på emne)
// — aldrig motorens eget ord "kilde", som læreren ikke ser andre steder — og de
// forklarer, hvad læreren kan gøre (Kenneth 4/11 2026).
function unevenMatrix(source, topics, size) {
  const ids = Array.from({ length: 29 }, (_, i) => `r${i}`);
  let at = 0;
  const homeGroups = [5, 5, 5, 7, 7].map((n, i) => {
    const members = ids.slice(at, at + n);
    at += n;
    return { id: `Gruppe ${i + 1}`, members, topic: topics ? topics[i] : null };
  });
  return {
    contractVersion: 3, view: 'matrix', students: ids.map((id) => ({ _rowId: id })), rules: [], columnOrders: {},
    agreements: { together: [], avoid: [] }, lockedGroups: [], size, topics: [],
    matrix: { source, homeGroups }, budget: { maxSeconds: 2, maxAttempts: 3 }, seed: 1,
  };
}

test('matrix "Fuld" med ulige stamgrupper: forklarer reglen og hvad man kan gøre, uden ordet "kilde"', () => {
  const [m] = check(unevenMatrix('homeGroup', null, { mode: 'full' })).messages.filter((x) => x.code === 'matrix-limited-by');
  assert.equal(m.text,
    'Hver matrixgruppe får én elev fra hver stamgruppe. "Gruppe 1", "Gruppe 2" og "Gruppe 3" har kun 5 elever, så der bliver 5 matrixgrupper. ' +
    'Eleverne til overs fra de større stamgrupper fordeles, så nogle matrixgrupper får to fra samme stamgruppe. ' +
    'Vil du have præcis én fra hver, skal stamgrupperne være lige store: dan dem fx igen med et andet antal grupper.');
});

test('matrix blandet på emne: beskederne siger "emne"', () => {
  const [m] = check(unevenMatrix('topic', ['Klima', 'EU', 'Klima', 'Migration', 'EU'], { mode: 'full' }))
    .messages.filter((x) => x.code === 'matrix-limited-by');
  assert.match(m.text, /^Hver matrixgruppe får én elev fra hvert emne\. Emnet "Migration" har kun 7 elever/);
  assert.match(m.text, /skal emnerne være lige store\.$/);
});

test('ingen matrix-besked siger "kilde"', async () => {
  const inputs = [
    unevenMatrix('homeGroup', null, { mode: 'full' }),
    unevenMatrix('homeGroup', null, { mode: 'count', count: 4 }),
    unevenMatrix('topic', ['Klima', 'EU', 'Klima', 'Migration', 'EU'], { mode: 'full' }),
  ];
  const empty = unevenMatrix('homeGroup', null, { mode: 'full' });
  empty.matrix.homeGroups.push({ id: 'Gruppe 6', members: [], topic: null });
  inputs.push(empty);
  for (const input of inputs) {
    const texts = [...check(input).messages, ...((await run(input, {})).messages || [])].map((x) => x.text);
    assert.ok(texts.length > 0);
    for (const t of texts) assert.ok(!/kilde/i.test(t), t);
  }
  const spread = check(inputs[1]).messages.find((x) => x.code === 'matrix-sources-spread');
  assert.match(spread.text, /skal der være mindst 7 matrixgrupper\.$/);
});

// 318. gennemsyn: et stort hold med mange stamgrupper. Beskederne remsede
// hver stamgruppe op ("Gruppe 4", "Gruppe 5" … "Gruppe 33"); over fem tælles
// de i stedet.
function bigMatrix(sizes, size, absentAt = []) {
  let at = 0;
  const students = [];
  const homeGroups = sizes.map((n, i) => {
    const absent = absentAt.includes(i) ? 1 : 0;
    const members = Array.from({ length: n - absent }, () => `r${at++}`);
    students.push(...members);
    return { id: `Gruppe ${i + 1}`, members, topic: null, ...(absent ? { absent } : {}) };
  });
  return {
    contractVersion: 3, view: 'matrix', students: students.map((id) => ({ _rowId: id })), rules: [], columnOrders: {},
    agreements: { together: [], avoid: [] }, lockedGroups: [], size, topics: [],
    matrix: { source: 'homeGroup', homeGroups }, budget: { maxSeconds: 2, maxAttempts: 3 }, seed: 1,
  };
}
const sizes30x4and4x5 = [...Array(30).fill(4), ...Array(4).fill(5)];

test('matrix "Fuld" med 34 stamgrupper: "30 af de 34 stamgrupper", ingen remse (318)', async () => {
  const input = bigMatrix(sizes30x4and4x5, { mode: 'full' });
  const [m] = check(input).messages.filter((x) => x.code === 'matrix-limited-by');
  assert.match(m.text, /^Hver matrixgruppe får én elev fra hver stamgruppe\. 30 af de 34 stamgrupper har kun 4 elever, så der bliver 4 matrixgrupper\. /);
  assert.ok(!m.text.includes('"Gruppe'), m.text);
  assert.equal(m.values.length, 3);   // message() sender højst 3
  const after = (await run(input, {})).messages.find((x) => x.code === 'matrix-limited-by');
  assert.equal(after.text, m.text);
});

test('fravær i mange stamgrupper: én kort sætning (318)', async () => {
  const input = bigMatrix(sizes30x4and4x5, { mode: 'full' }, [0, 1, 2, 3, 4, 5]);
  const answer = await run(input, {});
  assert.equal(answer.status, 'ok');
  const m = answer.messages.find((x) => x.code === 'matrix-absent');
  assert.equal(m.text, 'Der er fravær i 6 af de 34 stamgrupper, så i dag mangler nogle matrixgrupper en fra én af dem. ' +
    'Der bliver stadig 4 matrixgrupper, så en elev, der kommer senere, kan sættes i en gruppe, der mangler en fra stamgruppen.');
  assert.equal(m.values.length, 3);
});

// En efternøler uden stamgruppe: noten står både i prøvekørslen (check),
// før eleven er placeret, og efter dannelsen. Den må derfor ikke sige "er
// placeret" (lærertur 13/12 2026 kl. 23: stod ved siden af beskeden om, at
// eleven ikke står i nogen matrixgruppe).
test('elev uden stamgruppe: noten passer før og efter dannelsen', async () => {
  const input = bigMatrix([4, 4, 4], { mode: 'full' });
  input.students.push({ _rowId: 'ny' });
  const before = check(input).messages.find((x) => x.code === 'not-in-home-group');
  assert.equal(before.text, '1 elev står ikke i nogen stamgruppe ({elever}) og kommer alligevel med i en matrixgruppe.');
  const answer = await run(input, {});
  const after = answer.messages.find((x) => x.code === 'not-in-home-group');
  assert.equal(after.text, before.text);
  assert.ok(answer.groups.some((g) => g.members.includes('ny')));
});

test('"Antal" med mange store stamgrupper: ét led pr. spænd (318)', async () => {
  const mixed = bigMatrix([...Array(30).fill(4), ...Array(4).fill(6)], { mode: 'count', count: 3 });
  const [m] = check(mixed).messages.filter((x) => x.code === 'matrix-sources-spread');
  assert.match(m.text, /Hver gruppe får 1–2 fra hver af 30 stamgrupper og 2 fra hver af 4 stamgrupper, så jævnt som det kan blive\. Vil du/);
  assert.equal(m.values.length, 3);
  const same = bigMatrix(Array(34).fill(4), { mode: 'count', count: 3 });
  const [n] = check(same).messages.filter((x) => x.code === 'matrix-sources-spread');
  assert.match(n.text, /Hver gruppe får 1–2 fra hver stamgruppe, så jævnt som det kan blive\. Vil du/);
  const after = (await run(same, {})).messages.find((x) => x.code === 'matrix-sources-spread');
  assert.equal(after.text, n.text);
});

// 213. og 250. gennemsyn: 9 A, 5 B og 1 C i tre grupper på 5. Det retfærdige
// antal er 3 A i hver gruppe, og dagens grænse er 2 (⌈5/3⌉). Har alle grupper
// det retfærdige antal, kan ingen af dem bestå dagens test, men grupperne er
// så lige, som klassen tillader. Det er opfyldt, som læreren ser det
// (Kenneth 6/12). Samme mønster: 150 elever med 93 piger i grupper på 5 og en
// matrix med 66 "M" af 120 i grupper på 24.
test('Fordel: "så lige, som klassen tillader", når det retfærdige antal selv er over dagens grænse', async () => {
  const students = 'AAAAAAAAABBBBBC'.split('').map((v, i) => ({ _rowId: `r${i}`, Køn: v }));
  for (let seed = 1; seed <= 5; seed++) {
    const answer = await run(
      {
        contractVersion: 3,
        view: 'home',
        students,
        rules: [{ type: 'distribute', column: 'Køn' }],
        columnOrders: {},
        agreements: { together: [], avoid: [] },
        lockedGroups: [],
        size: { mode: 'perGroup', target: 5, adjust: 'plus' },
        topics: [],
        budget: { maxSeconds: 1, maxAttempts: 3 },
        seed,
      },
      {},
    );
    const note = answer.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
    assert.equal(note.text, 'Fordel på "Køn": grupperne er så lige, som klassen tillader (9 med "A", 5 med "B" og 1 med "C" i 3 grupper).', `frø ${seed}`);
    assert.equal(note.unavoidable, true, `frø ${seed}`);
    assert.equal(note.evenAsPossible, true, `frø ${seed}`);
    assert.equal(answer.rules[0].met, true, `frø ${seed}`);
  }
});

test('fairForcedMisses: tæller kun grupper, hvor det retfærdige antal er over dagens grænse', async () => {
  const { fairForcedMisses } = await import('../engine/bounds.js');
  // 9 A af 15 i grupper på 5: mindst 3 A (⌊9·5/15⌋), grænsen er 2.
  assert.equal(fairForcedMisses([9, 5, 1], 15, [5, 5, 5]), 3);
  // 8 A af 15: mindst 2 A (⌊8·5/15⌋), og 2 er tilladt.
  assert.equal(fairForcedMisses([8, 6, 1], 15, [5, 5, 5]), 0);
  // Blandede størrelser: 6 A af 10 i en gruppe på 6 og en på 4 (to værdier).
  // Gruppen på 6 skal have mindst 3 A (grænse 3), gruppen på 4 mindst 2 (grænse 2).
  assert.equal(fairForcedMisses([6, 4], 10, [6, 4]), 0);
  // 66 "M" af 120 i fem grupper på 24: mindst 13, grænsen er 12 (250).
  assert.equal(fairForcedMisses([66, 54], 120, [24, 24, 24, 24, 24]), 5);
  assert.equal(fairForcedMisses([], 10, [5, 5]), 0);
});

// 237. gennemsyn: Opdel med en værdi, kun én elev har (fx "Andet" i en
// Køn-kolonne). Eleven står alene i sin gruppe, og beskeden siger det ligeud
// og peger på eleven, i stedet for "gruppen bliver mindre end de andre".
test('Opdel: en pulje med én elev siger "står alene" og nævner eleven', () => {
  const values = ['P', 'P', 'P', 'P', 'D', 'D', 'D', 'D', 'A', 'D', 'D'];
  const students = values.map((v, i) => ({ _rowId: `r${i}`, Køn: v }));
  const input = {
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'aggregate', column: 'Køn' }],
    columnOrders: {},
    agreements: { together: [], avoid: [] },
    lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    topics: [],
    budget: { maxSeconds: 1, maxAttempts: 2 },
    seed: 1,
  };
  const small = check(input).messages.filter((m) => m.code === 'small-pool');
  assert.equal(small.length, 1);
  assert.equal(small[0].text, 'Opdel: "A" har kun 1 elev, som derfor står alene i en gruppe ({elever}).');
  assert.deepEqual(small[0].students, ['r8']);
});

// 417. gennemsyn: én elev med en tom celle i Opdel-kolonnen gav to advarsler
// om det samme ("1 elev har ikke udfyldt …" og ""ikke udfyldt" har kun 1
// elev …"). Nu siger den første det hele, og "har kun" kommer ikke.
test('Opdel: en lille pulje af tomme celler giver én besked, ikke to', () => {
  const base = {
    contractVersion: 3,
    view: 'home',
    rules: [{ type: 'aggregate', column: 'Emne' }],
    columnOrders: {},
    agreements: { together: [], avoid: [] },
    lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    topics: [],
    budget: { maxSeconds: 1, maxAttempts: 2 },
    seed: 1,
  };
  const make = (values) => ({ ...base, students: values.map((v, i) => ({ _rowId: `r${i}`, Emne: v })) });
  const codes = (input) => check(input).messages.filter((m) => m.code === 'small-pool' || m.code === 'split-empty-cells');

  const one = codes(make(['K', 'K', 'K', 'K', 'E', 'E', 'E', 'E', '']));
  assert.deepEqual(one.map((m) => m.code), ['split-empty-cells']);
  assert.equal(one[0].text, 'Opdel på "Emne": 1 elev har ikke udfyldt "Emne" og står derfor alene i en gruppe ({elever}).');
  assert.deepEqual(one[0].students, ['r8']);

  const two = codes(make(['K', 'K', 'K', 'K', 'E', 'E', 'E', 'E', '', '']));
  assert.deepEqual(two.map((m) => m.code), ['split-empty-cells']);
  assert.match(two[0].text, /2 elever har ikke udfyldt "Emne" og danner derfor en mindre gruppe for sig/);

  // Nok tomme til en hel gruppe: som før.
  const many = codes(make(['K', 'K', 'K', 'K', '', '', '', '', '']));
  assert.deepEqual(many.map((m) => m.code), ['split-empty-cells']);
  assert.match(many[0].text, /5 elever har ikke udfyldt "Emne" og danner grupper for sig/);

  // En lille pulje med en værdi siger stadig "har kun".
  const value = codes(make(['K', 'K', 'K', 'K', 'E', '']));
  assert.deepEqual(value.map((m) => m.code).sort(), ['small-pool', 'split-empty-cells']);

  // To Opdel-regler: puljerne er kombinationer, og begge beskeder bliver.
  const both = check({
    ...base,
    rules: [{ type: 'aggregate', column: 'Emne' }, { type: 'aggregate', column: 'Køn' }],
    students: ['K', 'K', 'K', 'K', ''].map((v, i) => ({ _rowId: `r${i}`, Emne: v, Køn: 'P' })),
  }).messages.filter((m) => m.code === 'small-pool' || m.code === 'split-empty-cells');
  assert.deepEqual(both.map((m) => m.code).sort(), ['small-pool', 'split-empty-cells']);
});

// Klyng i flertal (385. gennemsyn): "2 elever står alene med deres værdi",
// ikke "med sin værdi". To værdier med tre elever hver og en undgåelse
// inden for hver: i to grupper på 4 må én af hver stå alene.
test('Klyng: flere alene siger "med deres værdi"', async () => {
  const values = ['A', 'A', 'A', 'B', 'B', 'B', 'C', 'C'];
  const students = values.map((v, i) => ({ _rowId: `e${i}`, Sprog: v }));
  const result = await run({
    contractVersion: 3,
    view: 'home',
    students,
    rules: [{ type: 'cluster', column: 'Sprog' }],
    columnOrders: {},
    agreements: { together: [], avoid: [['e0', 'e1'], ['e3', 'e4']] },
    lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    topics: [],
    matrix: null,
    budget: { maxSeconds: 2, maxAttempts: 5 },
    seed: 1,
  });
  const note = result.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.ok(note, JSON.stringify(result.messages));
  assert.match(note.text, /^Klyng på "Sprog": 2 elever står alene med deres værdi \(/);
});
