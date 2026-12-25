// Beskeder og tal i svaret efter Kenneths prøve og kodegennemgangen:
// matrix-kilder, Fordel og dagens test, ugyldigt input, fremgang og
// forsøgets nummer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { run, check } from '../engine/engine.js';
import { buildTask } from '../engine/task.js';
import { computeLayout } from '../engine/sizes.js';
import { checkFeasibility } from '../engine/feasibility.js';
import { evaluate, computeBaselines } from '../engine/rules.js';
import { postRunMessages } from '../engine/messages.js';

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
  let blockForced = 0;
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
      // Fordel er "det bedst mulige", når grupperne er så lige, som klassen
      // tillader (250. gennemsyn), og det er de kun med tallet 0. Eller når
      // Skal sammen-blokke tvinger tallet op, og det er det mindst mulige
      // (509. gennemsyn; eksakt prøvet i fordel-blocks.test.mjs).
      if (m.unavoidable && !m.evenAsPossible) {
        assert.ok(value > 0 && (input.agreements?.together || []).length > 0, `${file} regel ${m.rule}`);
        assert.match(m.text, /Det kunne ikke undgås/);
        blockForced++;
      } else assert.equal(Boolean(m.unavoidable), Boolean(m.evenAsPossible), `${file} regel ${m.rule}`);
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

// Lærertur 22/12 2026 (574.): 17 elever med ét emne og 16 med de andre, og to
// af de 17 var væk. Noten sagde "nogle matrixgrupper får to fra samme emne",
// og linjen under sagde, at to grupper ingen fik fra emnet. Nu regnes der på
// dem, der er til stede, og svaret fra motoren holdes op mod teksten.
test('matrix "Fuld": "to fra samme" står kun, når dagens elever giver to', async () => {
  const cases = [
    [[5, 4, 4], [], true],       // alle til stede: den femte er til overs
    [[5, 4, 4], [0], false],     // den overskydende er væk: ingen får to
    [[5, 5, 4], [0], true],      // en anden stor stamgruppe har stadig en til overs
    [[5, 5, 4], [0, 1], false],
  ];
  for (const [sizes, absentAt, expected] of cases) {
    const input = bigMatrix(sizes, { mode: 'full' }, absentAt);
    const answer = await run(input, {});
    const m = answer.messages.find((x) => x.code === 'matrix-limited-by');
    const home = new Map(input.matrix.homeGroups.flatMap((g) => g.members.map((id) => [id, g.id])));
    const doubled = answer.groups.some((g) => new Set(g.members.map((id) => home.get(id))).size < g.members.length);
    assert.equal(doubled, expected, `${sizes} uden ${absentAt}`);
    assert.equal(/får to fra samme stamgruppe/.test(m.text), expected, m.text);
    assert.match(m.text, /så der bliver 4 matrixgrupper\./);
    if (!expected) assert.ok(m.text.endsWith('matrixgrupper.'), m.text);
  }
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

// 563. gennemsyn: den svære testklasse har 3 Spansk, hvoraf to skal undgå
// hinanden, så én står altid alene. Noten sagde "nok det bedste, denne
// klasse tillader"; nu siger den, at aftalen er grunden. Med 4 Spansk kan de
// stå 2 + 2, og så nævnes aftalen ikke.
function clusterApartInput(values, avoid, seed = 1, target = 4) {
  return {
    contractVersion: 3,
    view: 'home',
    students: values.map((v, i) => ({ _rowId: `e${i}`, Sprog: v })),
    rules: [{ type: 'cluster', column: 'Sprog' }],
    columnOrders: {},
    agreements: { together: [], avoid },
    lockedGroups: [],
    size: { mode: 'perGroup', target, adjust: 'plus' },
    topics: [],
    matrix: null,
    budget: { maxSeconds: 2, maxAttempts: 5 },
    seed,
  };
}

test('Klyng: én alene på grund af Undgå hinanden siger, at aftalen er grunden', async () => {
  // Grupper på 5: gruppernes størrelser giver ingen grænse (bounds.js).
  const values = ['S', 'S', 'S', 'T', 'T', 'T', 'T', 'T', 'T', 'F', 'F', 'F', 'F', 'F', 'F'];
  for (let seed = 1; seed <= 5; seed++) {
    const result = await run(clusterApartInput(values, [['e1', 'e2']], seed, 5));
    const note = result.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
    assert.ok(note, JSON.stringify(result.messages));
    assert.match(note.text, /^Klyng på "Sprog": 1 elev står alene med sin værdi \(\{gruppe:\d\}\)\. Det kunne ikke undgås\. Det kommer af et par med samme værdi, der skal undgå hinanden \(\{elever\}\)\.$/);
    assert.equal(note.unavoidable, true);
    assert.deepEqual([...note.students].sort(), ['e1', 'e2']);
  }
});

test('Klyng og Undgå hinanden med en låst gruppe: noten nævner også låsen (588.)', async () => {
  // En fjerde med S kan stå i den låste gruppe, og så er aftalen ikke hele grunden.
  const values = ['S', 'S', 'S', 'T', 'T', 'T', 'T', 'T', 'T', 'F', 'F', 'F', 'F', 'F', 'F'];
  const input = { ...clusterApartInput(values, [['e1', 'e2']], 1, 5), lockedGroups: [{ id: 'L1', number: 1, name: 'Gruppe 1', members: ['x1'], topic: null }] };
  const note = (await run(input)).messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.match(note.text, / Det kunne ikke undgås, når den låste gruppe bliver stående\. Det kommer af et par med samme værdi/);
});

test('Klyng: 4 med samme værdi og ét par, der skal undgå hinanden, er opfyldt uden ord om aftalen', async () => {
  const values = ['S', 'S', 'S', 'S', 'T', 'T', 'T', 'T', 'F', 'F', 'F', 'F'];
  const result = await run(clusterApartInput(values, [['e1', 'e2']]));
  assert.equal(result.rules[0].met, true);
  assert.ok(!result.messages.some((m) => /undgå hinanden/.test(m.text) && m.rule === 0), JSON.stringify(result.messages));
});

// Ensartede tal for Klyng uden aftaler: et ulige antal i grupper på 2 er
// grupperne, ikke en aftale, så noten nævner ingen aftale.
test('Klyng: en undgåelse mellem to med hver sin værdi nævnes ikke', async () => {
  const values = ['S', 'T', 'T', 'T', 'T', 'T', 'T', 'T', 'F', 'F', 'F', 'F'];
  const result = await run(clusterApartInput(values, [['e0', 'e1']]));
  const note = result.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.ok(note, JSON.stringify(result.messages));
  assert.ok(!/undgå hinanden/.test(note.text), note.text);
});

// 500. gennemsyn: Saml og Ensartede på en rangeret kolonne. Et Skal sammen-par
// med Lav og Høj gør sin gruppe rød i enhver deling (426.: højst ét trin).
// Beskeden skal sige, at det ikke kunne undgås, og nævne parret.
function rankedInput(type, together, levels) {
  const students = levels.map((Niveau, i) => ({ _rowId: `e${i}`, Niveau }));
  return {
    contractVersion: 3, view: 'home', students,
    rules: [{ type, column: 'Niveau' }],
    columnOrders: { Niveau: ['Lav', 'Middel', 'Høj'] },
    agreements: { together, avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
    budget: { maxSeconds: 2, maxAttempts: 5 }, seed: 1,
  };
}
const TWELVE = ['Lav', 'Lav', 'Lav', 'Lav', 'Middel', 'Middel', 'Middel', 'Middel', 'Høj', 'Høj', 'Høj', 'Høj'];

for (const type of ['group_sort', 'minimizediff']) {
  test(`${type} på en rangeret kolonne: et par Lav og Høj, der skal sammen, kunne ikke undgås`, async () => {
    const answer = await run(rankedInput(type, [['e0', 'e8']], TWELVE), {});
    const notes = answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].unavoidable, true);
    assert.deepEqual([...notes[0].students].sort(), ['e0', 'e8']);
    assert.match(notes[0].text, /Det kunne ikke undgås/);
    assert.match(notes[0].text, /Det kommer af et par, der skal være sammen, men er mere end ét trin fra hinanden \(\{elever\}\)\./);
  });

  test(`${type} på en rangeret kolonne: uden parret er reglen opfyldt`, async () => {
    const answer = await run(rankedInput(type, [], TWELVE), {});
    assert.equal(answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0).length, 0);
  });

  test(`${type} på en rangeret kolonne: en blok inden for ét trin forklarer ikke en rød gruppe`, async () => {
    // 3 Lav og 5 Høj i to grupper på 4: én gruppe må blande Lav og Høj, men
    // blokken (tre Lav) er ikke grunden.
    const levels = ['Lav', 'Lav', 'Lav', 'Høj', 'Høj', 'Høj', 'Høj', 'Høj'];
    const answer = await run(rankedInput(type, [['e0', 'e1', 'e2']], levels), {});
    const notes = answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0);
    assert.equal(notes.length, 1);
    assert.deepEqual(notes[0].students, []);
    assert.doesNotMatch(notes[0].text, /skal være sammen/);
    assert.notEqual(notes[0].unavoidable, true);
  });

  test(`${type} på en rangeret kolonne: to par Lav og Høj i grupper på 3 nævnes begge`, async () => {
    // Grupper på 3: de to par kan ikke stå i samme gruppe, så to røde grupper
    // kunne ikke undgås.
    const input = rankedInput(type, [['e0', 'e8'], ['e1', 'e9']], TWELVE);
    input.size = { mode: 'perGroup', target: 3, adjust: 'plus' };
    const answer = await run(input, {});
    const notes = answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].unavoidable, true);
    assert.deepEqual([...notes[0].students].sort(), ['e0', 'e1', 'e8', 'e9']);
  });
}

// To par Lav og Høj i grupper på 4 kan stå i samme gruppe. Står de i hver sin,
// er der to røde grupper, hvor én var nok: forklaringen står, men ikke "Det
// kunne ikke undgås". Står de sammen, er det det bedst mulige.
for (const type of ['group_sort', 'minimizediff']) {
  test(`${type} på en rangeret kolonne: to par i hver sin gruppe er ikke "kunne ikke undgås"`, () => {
    const input = rankedInput(type, [['e0', 'e8'], ['e1', 'e9']], [...TWELVE, 'Middel', 'Middel', 'Middel', 'Middel']);
    const task = buildTask(input);
    const layout = computeLayout(task);
    const { blocks } = checkFeasibility(task, layout);
    const groupPool = layout.groups.map((g) => g.pool);
    const baselines = computeBaselines(task, layout, groupPool);
    const at = (id) => task.ids.indexOf(id);
    const say = (ids) => {
      const groups = ids.map((g) => g.map(at));
      const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
      return postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: false })
        .filter((m) => m.code === 'rule-not-met' && m.rule === 0);
    };
    const apart = say([['e0', 'e8', 'e4', 'e5'], ['e1', 'e9', 'e6', 'e7'], ['e2', 'e3', 'e12', 'e13'], ['e10', 'e11', 'e14', 'e15']]);
    assert.equal(apart.length, 1);
    assert.equal(apart[0].unavoidable, false);
    assert.match(apart[0].text, /Prøv at danne igen\. Det kommer af elever, der skal være sammen/);
    assert.deepEqual([...apart[0].students].sort(), ['e0', 'e1', 'e8', 'e9']);
    const together = say([['e0', 'e8', 'e1', 'e9'], ['e2', 'e3', 'e4', 'e5'], ['e6', 'e7', 'e10', 'e11'], ['e12', 'e13', 'e14', 'e15']]);
    assert.equal(together.length, 1);
    assert.equal(together[0].unavoidable, true);
    assert.match(together[0].text, /Det kunne ikke undgås/);
  });
}

// 506. gennemsyn: Fordel efter kørslen. En Skal sammen-blok med flere af én
// værdi, end en gruppe skal have, gør Fordel skæv; beskeden nævner blokken.
// Siden 509. gennemsyn er slutningen "Det kunne ikke undgås", når tallet er
// det mindst mulige med blokkene (fordelBlockMinDeviation i bounds.js).
function fordelInput(together) {
  const students = Array.from({ length: 12 }, (_, i) => ({ _rowId: `e${i}`, Køn: i % 2 ? 'Dreng' : 'Pige' }));
  return {
    contractVersion: 3, view: 'home', students,
    rules: [{ type: 'distribute', column: 'Køn' }],
    columnOrders: {}, agreements: { together, avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
    budget: { maxSeconds: 2, maxAttempts: 5 }, seed: 1,
  };
}

// 510. gennemsyn: med 120 elever, 3 piger der skal sammen og 12 blandede par
// tog grænsen 7 sek. efter kørslen og gav op (ingen "kunne ikke undgås").
// Nu tælles kun de dyre blokke, og noten siger det.
test('Fordel: 120 elever, tre piger og 12 blandede par: "Det kunne ikke undgås"', async () => {
  const students = Array.from({ length: 120 }, (_, i) => ({ _rowId: `e${i}`, Køn: i % 2 ? 'Dreng' : 'Pige' }));
  const together = [['e0', 'e2', 'e4']];
  for (let k = 0; k < 12; k++) together.push([`e${10 + 2 * k}`, `e${11 + 2 * k}`]);
  // Et langt tidsloft, så kun antallet af forsøg styrer (med frø ens hver
  // gang, også når maskinen er belastet).
  const answer = await run({ ...fordelInput(together), students, budget: { maxSeconds: 30, maxAttempts: 5 } }, { cores: 1 });
  const notes = answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].unavoidable, true);
  assert.match(notes[0].text, /Det kunne ikke undgås med denne klasse\./);
});

test('Fordel: tre piger, der skal sammen i grupper på 4, nævnes i noten', async () => {
  const answer = await run(fordelInput([['e0', 'e2', 'e4']]), {});
  const notes = answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.deepEqual([...notes[0].students].sort(), ['e0', 'e2', 'e4']);
  assert.match(notes[0].text, /Det kommer af elever, der skal være sammen og har flere af samme værdi, end én gruppe skal have \(\{elever\}\)\.$/);
  // 6 piger og 6 drenge i grupper på 4: blokken giver mindst 4 (én pige for
  // meget og én dreng for lidt i sin gruppe, og omvendt i de to andre).
  assert.equal(notes[0].unavoidable, true);
  assert.match(notes[0].text, /Det kunne ikke undgås med denne klasse\./);
});

test('Fordel: en skæv deling, der kunne være bedre, får ikke "Det kunne ikke undgås"', () => {
  // Samme klasse og blok, men gruppe 2 har tre piger: tallet er 8, og det
  // mindste med blokken er 4.
  const input = fordelInput([['e0', 'e2', 'e4']]);
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const at = (id) => task.ids.indexOf(id);
  const groups = [
    ['e0', 'e2', 'e4', 'e1'],
    ['e6', 'e8', 'e10', 'e3'],
    ['e5', 'e7', 'e9', 'e11'],
  ].map((g) => g.map(at));
  const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
  const notes = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: false })
    .filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].unavoidable, false);
  assert.match(notes[0].text, /Prøv at danne igen\./);
});

test('Fordel: to dyre blokke nævnes begge', async () => {
  const answer = await run(fordelInput([['e0', 'e2', 'e4'], ['e6', 'e8', 'e10']]), {});
  const note = answer.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.ok(note);
  assert.deepEqual([...note.students].sort(), ['e0', 'e10', 'e2', 'e4', 'e6', 'e8']);
});

test('Fordel: et par piger koster intet i grupper på 4 og nævnes ikke', async () => {
  const answer = await run(fordelInput([['e0', 'e2']]), {});
  assert.equal(answer.messages.filter((m) => m.code === 'rule-not-met').length, 0);
});

test('Fordel: en blok, der ikke selv koster noget, nævnes ikke, selv om dens gruppe er skæv', () => {
  // Grupper på 6 (andelen er 3 piger). Tre piger skal sammen og står i en
  // gruppe med fire piger: gruppen er skæv, men blokken alene koster intet.
  const input = fordelInput([['e0', 'e2', 'e4']]);
  input.size = { mode: 'count', count: 2 };
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const at = (id) => task.ids.indexOf(id);
  const groups = [
    ['e0', 'e2', 'e4', 'e6', 'e1', 'e3'],
    ['e8', 'e10', 'e5', 'e7', 'e9', 'e11'],
  ].map((g) => g.map(at));
  const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
  const notes = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: false })
    .filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].students, []);
  assert.doesNotMatch(notes[0].text, /skal være sammen/);
});

test('Fordel: et par med samme værdi koster noget, når værdien har under én plads pr. gruppe', () => {
  // Seks fag med to elever hver i grupper på 4: andelen er 0 eller 1 af hvert
  // fag, så et par fra samme fag er én for mange (uden at fylde gruppen).
  const fag = ['A', 'B', 'C', 'D', 'E', 'F'];
  const students = Array.from({ length: 12 }, (_, i) => ({ _rowId: `e${i}`, Fag: fag[i % 6] }));
  const input = {
    contractVersion: 3, view: 'home', students,
    rules: [{ type: 'distribute', column: 'Fag' }],
    columnOrders: {}, agreements: { together: [['e0', 'e6']], avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
    budget: { maxSeconds: 2, maxAttempts: 5 }, seed: 1,
  };
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const at = (id) => task.ids.indexOf(id);
  const groups = [
    ['e0', 'e6', 'e1', 'e2'],
    ['e3', 'e4', 'e5', 'e7'],
    ['e8', 'e9', 'e10', 'e11'],
  ].map((g) => g.map(at));
  const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
  const notes = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: false })
    .filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.deepEqual([...notes[0].students].sort(), ['e0', 'e6']);
});

test('Fordel: en blok, der fylder mere end sin gruppe kan rumme med de andres andel, nævnes', () => {
  // 5 piger, 5 drenge og én uden værdi i grupper på 5 og 6. Blokken er tre
  // piger og eleven uden værdi: ingen værdi går over sin andel (3), men med
  // drengenes mindste andel (2) skal der være plads til 6 i en gruppe på 5.
  const students = [
    ...Array.from({ length: 5 }, (_, i) => ({ _rowId: `p${i}`, Køn: 'Pige' })),
    ...Array.from({ length: 5 }, (_, i) => ({ _rowId: `d${i}`, Køn: 'Dreng' })),
    { _rowId: 'x', Køn: '' },
  ];
  const input = {
    contractVersion: 3, view: 'home', students,
    rules: [{ type: 'distribute', column: 'Køn' }],
    columnOrders: {}, agreements: { together: [['p0', 'p1', 'p2', 'x']], avoid: [] }, lockedGroups: [],
    size: { mode: 'count', count: 2 }, topics: [], matrix: null,
    budget: { maxSeconds: 2, maxAttempts: 5 }, seed: 1,
  };
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const at = (id) => task.ids.indexOf(id);
  const groups = [
    ['p0', 'p1', 'p2', 'x', 'd0'],
    ['p3', 'p4', 'd1', 'd2', 'd3', 'd4'],
  ].map((g) => g.map(at));
  const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
  const notes = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: false })
    .filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.deepEqual([...notes[0].students].sort(), ['p0', 'p1', 'p2', 'x']);
});

// 519. gennemsyn: Saml på tekst (ingen rangering). Et Skal sammen-par med hver
// sin værdi blander sin gruppe i enhver deling, og noten nævner parret.
// Slutningen ændres ikke: parret beviser ikke, at resten var det bedste.
function textInput(together, levels, target = 4) {
  const input = rankedInput('group_sort', together, levels);
  input.columnOrders = {};
  input.size = { mode: 'perGroup', target, adjust: 'plus' };
  return input;
}

test('Saml på tekst: et par Lav og Middel, der skal sammen, nævnes i noten', async () => {
  // Fire Lav, én Middel og tre tomme celler i to grupper på 4: parret
  // blander sin gruppe, og den anden gruppe (én Lav og tre tomme) er ren.
  const levels = ['Lav', 'Lav', 'Lav', 'Lav', 'Middel', '', '', ''];
  const answer = await run(textInput([['e0', 'e4']], levels), {});
  const notes = answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.deepEqual([...notes[0].students].sort(), ['e0', 'e4']);
  assert.match(notes[0].text, /Det kommer af et par, der skal være sammen, men har hver sin værdi \(\{elever\}\)\.$/);
});

// 548. gennemsyn: et Skal sammen-par med hver sin værdi er grunden, og Saml
// alene ender samme sted. Så nævner noten ikke Fordel, heller ikke som "Saml
// viger for …".
test('Saml på tekst med et mål: et par, der skal sammen, gør ikke målet til grunden', () => {
  const levels = ['Lav', 'Lav', 'Lav', 'Lav', 'Middel', '', '', ''];
  const input = textInput([['e0', 'e4']], levels);
  input.students.forEach((s, i) => { s.Køn = i % 2 ? 'Dreng' : 'Pige'; });
  input.rules.push({ type: 'distribute', column: 'Køn' });
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const at = (id) => task.ids.indexOf(id);
  const groups = [['e0', 'e4', 'e1', 'e5'], ['e2', 'e3', 'e6', 'e7']].map((g) => g.map(at));
  const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
  for (const likelyBest of [true, false]) {
    const note = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest })
      .find((m) => m.code === 'rule-not-met' && m.rule === 0);
    assert.ok(note);
    assert.match(note.text, /Det kommer af et par, der skal være sammen, men har hver sin værdi/);
    assert.doesNotMatch(note.text, /Fordel/);
  }
});

test('Saml på tekst: står én blandet gruppe uden blokken, nævnes blokken ikke', async () => {
  // Lav, Lav og Middel skal sammen i grupper på 4. De to andre Lav skal også
  // sammen og kan ikke stå på den sidste plads, så de blandes i en anden
  // gruppe. Dér står kun en blok med samme værdi, og den forklarer intet.
  const answer = await run(textInput([['e0', 'e1', 'e4'], ['e2', 'e3']], TWELVE), {});
  const notes = answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].students, []);
  assert.doesNotMatch(notes[0].text, /skal være sammen/);
});

test('Saml på tekst: tre elever med to værdier siger "elever"', async () => {
  // Lav, Lav og Middel skal sammen. Den anden gruppe har én Lav og tre
  // tomme celler, så den er ren, og blokken er den eneste grund.
  const levels = ['Lav', 'Lav', 'Middel', 'Lav', 'Lav', '', '', ''];
  const answer = await run(textInput([['e0', 'e1', 'e2']], levels), {});
  const note = answer.messages.find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.ok(note, JSON.stringify(answer.messages));
  assert.deepEqual([...note.students].sort(), ['e0', 'e1', 'e2']);
  assert.match(note.text, /Det kommer af elever, der skal være sammen, men har forskellige værdier \(\{elever\}\)\.$/);
});

test('Saml på tekst: uden parret er reglen opfyldt', async () => {
  const answer = await run(textInput([], TWELVE), {});
  assert.equal(answer.messages.filter((m) => m.code === 'rule-not-met' && m.rule === 0).length, 0);
});

// "Nok det bedste" med andre mål i samme trin (545. gennemsyn). Målene vejes
// sammen (spec. 7.2), så Balancér øverst kan give efter for Fordel nedenunder.
// Så er "det bedste, denne klasse tillader" forkert: noten nævner de andre mål.
// De tunge regler i trinnet over (her Klyng) nævnes først (566. gennemsyn).
test('"nok det bedste" nævner de andre mål i samme trin', () => {
  const marks = [12, 12, 0, 0, 7, 7, 4, 10];
  const students = marks.map((m, i) => ({ _rowId: `e${i}`, Karakter: String(m), Niveau: i % 2 ? 'Høj' : 'Lav', Sprog: i < 4 ? 'Tysk' : 'Fransk' }));
  const input = {
    contractVersion: 2, view: 'home', students,
    rules: [{ type: 'balance', column: 'Karakter' }, { type: 'distribute', column: 'Niveau' }, { type: 'cluster', column: 'Sprog' }],
    columnOrders: {}, agreements: { together: [], avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
  };
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const at = (id) => task.ids.indexOf(id);
  // Gruppe 1: 12, 12, 0, 7 (snit 7,75); gruppe 2: 0, 7, 4, 10 (snit 5,25).
  // Snittet er 6,5, og 5 % af spændet (12) er 0,6: begge ligger uden for.
  // Klyng på Sprog er brudt (e4 står alene med Fransk, e3 med Tysk); testen
  // siger intet om dens egen note, kun at Balancérs note nævner den først.
  const groups = [['e0', 'e1', 'e2', 'e4'], ['e3', 'e5', 'e6', 'e7']].map((g) => g.map(at));
  const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
  const notes = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: true })
    .filter((m) => m.code === 'rule-not-met');
  const balance = notes.find((m) => m.rule === 0);
  assert.ok(balance);
  assert.equal(balance.likelyBest, true);
  assert.match(balance.text, /Mange forsøg endte samme sted\. Det er nok det bedste, når Klyng på "Sprog" og Fordel på "Niveau" også skal med\.$/);
  assert.doesNotMatch(balance.text, /denne klasse tillader/);
  // Uden likelyBest er teksten uændret.
  const plain = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: false })
    .find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.match(plain.text, /Prøv at danne igen\.$/);
});

// Noten om Balancér (582. gennemsyn): grænsen er 5 % af klassens spænd og står
// i kolonnens egne tal, og en Skal sammen-blok, der er grunden, nævnes.
// groups er elevnumre; svaret er reglens note.
function balanceNote(values, together, groups, { order = null, split = null, target = 4, type = 'balance', more = [], likelyBest = false } = {}) {
  const input = {
    contractVersion: 2, view: 'home',
    students: values.map((v, i) => ({ _rowId: `e${i}`, Tal: v, Hold: split ? split[i] : '', Sprog: i % 2 ? 'Tysk' : 'Fransk' })),
    rules: [{ type, column: 'Tal' }, ...more, ...(split ? [{ type: 'aggregate', column: 'Hold' }] : [])],
    columnOrders: order ? { Tal: order } : {},
    agreements: { together: together.map((list) => list.map((i) => `e${i}`)), avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target, adjust: 'plus' }, topics: [], matrix: null,
  };
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const evaluation = evaluate(task, groups, groupPool, blocks, computeBaselines(task, layout, groupPool));
  return postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest })
    .find((m) => m.code === 'rule-not-met' && m.rule === 0);
}
const HALVES = [[0, 1, 2, 3], [4, 5, 6, 7]];

test('Balancér: noten siger grænsen i kolonnens egne tal, ikke "5 %"', () => {
  // Spændet er 15 (-3 til 12), så grænsen er 0,75.
  const marks = balanceNote(['12', '12', '10', '7', '-3', '0', '2', '4'], [], HALVES);
  assert.match(marks.text, /^Balancér på "Tal": 2 grupper ligger mere end 0,75 fra snittet \(/);
  assert.deepEqual(marks.students, []);
  // Procenter fra Excel: spændet 0,25, grænsen 0,0125, rundet ned.
  const shares = balanceNote(['0,25', '0,2', '0,2', '0,2', '0', '0', '0,1', '0,1'], [], HALVES);
  assert.match(shares.text, /mere end 0,012 fra snittet/);
  const big = balanceNote(['1234', '900', '900', '900', '0', '100', '100', '100'], [], HALVES);
  assert.match(big.text, /mere end 61 fra snittet/);
});

// 615. gennemsyn: få tal i kolonnen er grunden, ikke de andre regler.
test('Balancér: har de færreste et tal, siger noten det og nævner ikke de andre regler', () => {
  const few = ['12', '', '', '', '2', '', '', ''];
  const heavy = [{ type: 'cluster', column: 'Sprog' }];
  const REASON = / Kun 2 af 8 elever har et tal i "Tal", så nogle grupper har kun ét tal at regne snit af\.$/;
  const mixed = balanceNote(few, [], HALVES, { more: heavy, likelyBest: true });
  assert.match(mixed.text, REASON);
  assert.match(mixed.text, / Mange forsøg endte samme sted\. Kun/);
  assert.doesNotMatch(mixed.text, /også skal med|denne klasse tillader/);
  assert.equal(mixed.likelyBest, true);
  // Uden sikkerhed for det bedste bliver rådet stående.
  assert.match(balanceNote(few, [], HALVES).text, / Prøv at danne igen\. Kun 2 af 8/);
  // "Fritaget" er heller ikke et tal, og én gruppe med ét tal er "en gruppe".
  const one = balanceNote(['12', 'Fritaget', '', '', '2', '0', '', ''], [], HALVES);
  assert.match(one.text, / Kun 3 af 8 elever har et tal i "Tal", så en gruppe har kun ét tal at regne snit af\.$/);
  // En rangeret kolonne har værdier, ikke tal.
  const ranked = balanceNote(['Høj', '', '', '', 'Lav', '', '', ''], [], HALVES, { order: ['Lav', 'Middel', 'Høj'] });
  assert.match(ranked.text, / Kun 2 af 8 elever har en værdi i "Tal", så nogle grupper har kun én værdi at regne snit af\.$/);
});

test('Balancér med få tal og en låst gruppe: tallet gælder dem, der fordeles', async () => {
  const students = Array.from({ length: 16 }, (_, i) => ({ _rowId: `e${i}`, Tal: i % 4 ? '' : ['12', '2', '7', '0'][i / 4] }));
  const answer = await run({
    contractVersion: 2, view: 'home', students, rules: [{ type: 'balance', column: 'Tal' }], columnOrders: {},
    agreements: { together: [], avoid: [] }, lockedGroups: [{ name: 'Group 1', members: ['x1', 'x2', 'x3', 'x4'] }],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null, seed: 1,
  });
  assert.match(answer.messages.find((m) => m.code === 'rule-not-met').text, / Kun 4 af de 16 elever, der fordeles, har et tal i "Tal", så/);
});

// 615. (Kenneths ja 25/12 2026): reglen er grøn, fordi de færreste har et tal.
const fewNumbers = async (cells, over = {}, rule = { type: 'minimizediff', column: 'Tal' }) => {
  const students = cells.map((Tal, i) => ({ _rowId: `e${i}`, Tal }));
  const answer = await run({
    contractVersion: 2, view: 'home', students, rules: [rule], columnOrders: {}, agreements: { together: [], avoid: [] },
    lockedGroups: [], size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null, seed: 1, ...over,
  });
  return { met: answer.rules[0].met, notes: answer.messages.filter((m) => m.code === 'few-numbers'), answer };
};
const sparse = (n, every, value = (i) => String(i % 13)) => Array.from({ length: n }, (_, i) => (i % every ? '' : value(i)));

test('en opfyldt talregel siger, når højst halvdelen har et tal', async () => {
  const third = await fewNumbers(sparse(27, 3, () => '7'));
  assert.equal(third.met, true);
  assert.deepEqual(third.notes.map((m) => [m.type, m.rule, m.text]), [['note', 0, 'Kun 9 af 27 elever har et tal i "Tal". Resten placeres frit.']]);
  // Præcis halvdelen tæller med; én mere gør ikke.
  assert.equal((await fewNumbers(sparse(16, 2, () => '7'))).notes.length, 1);
  assert.equal((await fewNumbers(sparse(16, 2, () => '7').map((v, i) => (i === 1 ? '7' : v)))).notes.length, 0);
  // Balancér og Saml siger det samme, og en rangeret kolonne har værdier.
  for (const type of ['balance', 'group_sort']) assert.equal((await fewNumbers(sparse(16, 4, () => '7'), {}, { type, column: 'Tal' })).notes.length, 1);
  const ranked = await fewNumbers(sparse(16, 4, () => 'Høj'), { columnOrders: { Tal: ['Lav', 'Høj'] } });
  assert.deepEqual(ranked.notes.map((m) => m.text), ['Kun 4 af 16 elever har en værdi i "Tal". Resten placeres frit.']);
  // Kun dem, der fordeles.
  const locked = await fewNumbers(sparse(16, 4, () => '7'), { lockedGroups: [{ name: 'Group 1', members: ['x1', 'x2'] }] });
  assert.deepEqual(locked.notes.map((m) => m.text), ['Kun 4 af de 16 elever, der fordeles, har et tal i "Tal". Resten placeres frit.']);
});

test('den tier, når noget andet siger det, eller intet er målt', async () => {
  // Reglen er rød: Balancérs egen note siger det.
  const red = await fewNumbers(['12', '', '', '', '2', '', '', ''], {}, { type: 'balance', column: 'Tal' });
  assert.equal(red.met, false);
  assert.equal(red.notes.length, 0);
  // "Fritaget" forklarer manglen: så står "… der ikke er et tal …" der allerede.
  const text = await fewNumbers(sparse(16, 4, () => '7').map((v) => v || 'Fritaget'));
  assert.equal(text.notes.length, 0);
  assert.ok(text.answer.messages.some((m) => m.code === 'non-numeric-cells'));
  // Ingen tal: reglen er slet ikke målt. Fordel handler ikke om tal.
  assert.equal((await fewNumbers(sparse(16, 4, () => 'x'))).notes.length, 0);
  assert.equal((await fewNumbers(sparse(16, 4, () => '7'), {}, { type: 'distribute', column: 'Tal' })).notes.length, 0);
  // To regler på samme kolonne: én besked.
  const both = await fewNumbers(sparse(16, 4, () => '7'), { rules: [{ type: 'minimizediff', column: 'Tal' }, { type: 'balance', column: 'Tal' }] });
  assert.equal(both.notes.length, 1);
});

test('Balancér: er der tal nok, er noten som før', () => {
  const heavy = [{ type: 'cluster', column: 'Sprog' }];
  // Fulde celler, og halvdelen med to tal i hver gruppe.
  for (const values of [['12', '12', '10', '7', '-3', '0', '2', '4'], ['12', '10', '', '', '2', '0', '', '']]) {
    const note = balanceNote(values, [], HALVES, { more: heavy, likelyBest: true });
    assert.match(note.text, /når Klyng på "Sprog" også skal med\.$/);
    assert.doesNotMatch(note.text, /Kun \d/);
  }
  // Par: de fleste har et tal, så ét tal i en gruppe er ikke grunden.
  const pairs = balanceNote(['12', '', '10', '0', '7', '2', '4', '0'], [], [[0, 1], [2, 3], [4, 5], [6, 7]], { target: 2 });
  assert.doesNotMatch(pairs.text, /Kun \d/);
});

test('Balancér med Opdel: få tal i den ene pulje nævnes for den pulje', () => {
  const values = ['12', '10', '7', '4', '2', '0', '4', '7', '12', '', '', '', '0', '', '', ''];
  const split = [...Array(8).fill('A'), ...Array(8).fill('B')];
  const note = balanceNote(values, [], [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11], [12, 13, 14, 15]], { split });
  assert.match(note.text, / Kun 2 af 8 elever inden for "B" har et tal i "Tal", så nogle grupper har kun ét tal at regne snit af\.$/);
});

test('Balancér: på en rangeret kolonne står grænsen uden tal', () => {
  const note = balanceNote(['Høj', 'Høj', 'Høj', 'Middel', 'Lav', 'Lav', 'Lav', 'Middel'], [], HALVES, { order: ['Lav', 'Middel', 'Høj'] });
  assert.match(note.text, /^Balancér på "Tal": 2 grupper ligger for langt fra snittet \(/);
});

test('Balancér: en blok, der altid gør sin gruppe rød, nævnes, og andre blokke gør ikke', () => {
  const values = ['12', '12', '12', '12', '0', '0', '4', '4'];
  const forced = balanceNote(values, [[0, 1, 2, 3]], HALVES);
  assert.deepEqual(forced.students, ['e0', 'e1', 'e2', 'e3']);
  assert.match(forced.text, /Det kommer af elever, der skal være sammen og trækker deres gruppe for langt fra snittet \(\{elever\}\)\.$/);
  // Parret 12 og 12 kan stå med 0 og 4: snittet 7 er det samme som klassens.
  const free = balanceNote(values, [[0, 1]], HALVES);
  assert.deepEqual(free.students, []);
  assert.doesNotMatch(free.text, /skal være sammen/);
});

test('Balancér med Opdel: blokken måles mod sin egen puljes snit', () => {
  // Hold A har 12, 12, 0 og 0 (snit 6), hold B kun 5. Parret 12 og 12 fylder
  // en gruppe på 2, så hold A's to grupper er røde i enhver deling.
  const note = balanceNote(['12', '12', '0', '0', '5', '5', '5', '5'], [[0, 1], [4, 5]],
    [[0, 1], [2, 3], [4, 5], [6, 7]], { split: ['A', 'A', 'A', 'A', 'B', 'B', 'B', 'B'], target: 2 });
  assert.deepEqual(note.students, ['e0', 'e1']);
});

test('Balancér: er kun blokkens gruppe rød, kunne det ikke undgås', () => {
  // Snittet er 6,5 og grænsen 0,6: blokken 9 og 9 fylder sin gruppe, og de
  // andre grupper har snittet 6.
  const note = balanceNote(['9', '9', '12', '0', '12', '0', '12', '0', '12', '0', '12', '0'], [[0, 1]],
    [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9], [10, 11]], { target: 2 });
  assert.match(note.text, /: 1 gruppe ligger mere end 0,6 fra snittet .* Det kunne ikke undgås/);
  assert.equal(note.unavoidable, true);
  assert.deepEqual(note.students, ['e0', 'e1']);
});

// Saml viger altid for målene (trinnet under dem). Med Saml Snit øverst og
// Balancér Karakter under sagde noten "denne klasse tillader", selv om Saml
// alene var opfyldt (547. gennemsyn). Nu nævner den Balancér.
test('"nok det bedste" for Saml nævner målene over den', () => {
  const snit = ['2,0', '2,1', '6,0', '6,1', '10,0', '10,1', '4,0', '8,0'];
  const marks = [12, 12, 0, 0, 7, 7, 4, 10];
  const students = marks.map((m, i) => ({ _rowId: `e${i}`, Snit: snit[i], Karakter: String(m) }));
  const input = {
    contractVersion: 2, view: 'home', students,
    rules: [{ type: 'group_sort', column: 'Snit' }, { type: 'balance', column: 'Karakter' }],
    columnOrders: {}, agreements: { together: [], avoid: [] }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
  };
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const baselines = computeBaselines(task, layout, groupPool);
  const at = (id) => task.ids.indexOf(id);
  // Begge grupper blander Snit fra 2 til 10, så Saml er brudt.
  const groups = [['e0', 'e2', 'e4', 'e7'], ['e1', 'e3', 'e5', 'e6']].map((g) => g.map(at));
  const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
  const collect = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: true })
    .find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.ok(collect);
  assert.match(collect.text, /Det er nok det bedste, når Balancér på "Karakter" også skal med\.$/);
  assert.doesNotMatch(collect.text, /denne klasse tillader/);
  // Uden likelyBest: "Prøv at danne igen" hjælper ikke, for Saml viger for
  // Balancér hver gang. Noten siger hvorfor.
  const plain = postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: false })
    .find((m) => m.code === 'rule-not-met' && m.rule === 0);
  assert.match(plain.text, /Saml viger for Balancér på "Karakter"\.$/);
  assert.doesNotMatch(plain.text, /Prøv at danne igen/);
});

// Klyng står i trinnet over målene (levelPlan). Med 28 elever i grupper på 3,
// Klyng Sprog, Fordel Køn og Balancér Fagligt niveau sagde Balancérs note
// "når Fordel på "Køn" også skal med", men Balancér holdt både alene og med
// Fordel: Klyng var grunden (566. gennemsyn). Nu nævner noten Klyng. Klyngs
// egen note og et mål helt alene har den gamle tekst.
test('"nok det bedste" for et mål nævner en tung regel over det', () => {
  const marks = [12, 12, 0, 0, 7, 7, 4, 10];
  const sprog = ['Tysk', 'Fransk', 'Spansk', 'Tysk', 'Fransk', 'Spansk', 'Tysk', 'Fransk'];
  const notesFor = (rules) => {
    const students = marks.map((m, i) => ({ _rowId: `e${i}`, Karakter: String(m), Sprog: sprog[i] }));
    const input = {
      contractVersion: 2, view: 'home', students, rules,
      columnOrders: {}, agreements: { together: [], avoid: [] }, lockedGroups: [],
      size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
    };
    const task = buildTask(input);
    const layout = computeLayout(task);
    const { blocks } = checkFeasibility(task, layout);
    const groupPool = layout.groups.map((g) => g.pool);
    const baselines = computeBaselines(task, layout, groupPool);
    const at = (id) => task.ids.indexOf(id);
    const groups = [['e0', 'e1', 'e2', 'e4'], ['e3', 'e5', 'e6', 'e7']].map((g) => g.map(at));
    const evaluation = evaluate(task, groups, groupPool, blocks, baselines);
    return postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest: true })
      .filter((m) => m.code === 'rule-not-met' && m.likelyBest);
  };
  // Klyng nederst i opskriften: den står stadig i trinnet over Balancér.
  const both = notesFor([{ type: 'balance', column: 'Karakter' }, { type: 'cluster', column: 'Sprog' }]);
  const balance = both.find((m) => m.rule === 0);
  const cluster = both.find((m) => m.rule === 1);
  assert.ok(balance && cluster);
  assert.match(balance.text, /Mange forsøg endte samme sted\. Det er nok det bedste, når Klyng på "Sprog" også skal med\.$/);
  assert.match(cluster.text, /så det er nok det bedste, denne klasse tillader\.$/);
  // Adskil og Adskil altid står i samme trin og får deres egne navne.
  const separate = notesFor([{ type: 'balance', column: 'Karakter' }, { type: 'separate', column: 'Sprog', values: ['Tysk'] }])
    .find((m) => m.rule === 0);
  assert.match(separate.text, /når Adskil på "Sprog" også skal med\.$/);
  // Balancér alene: den gamle tekst.
  const alone = notesFor([{ type: 'balance', column: 'Karakter' }]);
  assert.equal(alone.length, 1);
  assert.match(alone[0].text, /så det er nok det bedste, denne klasse tillader\.$/);
});

// ── Gennemgang 22/12 2026 ────────────────────────────────────────────────────

test('Opdel med "Antal grupper": en pulje på én elev siges også', () => {
  const values = [...Array(15).fill('Pige'), ...Array(12).fill('Dreng'), 'Andet'];
  const input = (size, list = values) => ({
    contractVersion: 3, view: 'home', students: list.map((v, i) => ({ _rowId: `r${i}`, Køn: v })), rules: [{ type: 'aggregate', column: 'Køn' }],
    columnOrders: {}, agreements: { together: [], avoid: [] }, lockedGroups: [], size, topics: [], budget: { maxSeconds: 1, maxAttempts: 2 }, seed: 1,
  });
  const notes = (i) => check(i).messages.filter((m) => m.code === 'small-pool' || m.code === 'split-empty-cells').map((m) => m.text);
  const alone = 'Opdel: "Andet" har kun 1 elev, som derfor står alene i en gruppe ({elever}).';
  assert.deepEqual(notes(input({ mode: 'perGroup', target: 4, adjust: 'plus' })), [alone]);
  assert.deepEqual(notes(input({ mode: 'count', count: 7 })), [alone]);
  // Den ene er en tom celle: beskeden om tomme celler siger det selv.
  const blank = values.map((v) => (v === 'Andet' ? '' : v));
  assert.deepEqual(notes(input({ mode: 'count', count: 7 }, blank)), ['Opdel på "Køn": 1 elev har ikke udfyldt "Køn" og står derfor alene i en gruppe ({elever}).']);
  // To elever i puljen med "Antal grupper": ingen besked (som før).
  assert.deepEqual(notes(input({ mode: 'count', count: 7 }, [...values, 'Andet'])), []);
});

test('to Adskil med hver sin værdi trækker ikke hver sin vej', async () => {
  const input = {
    contractVersion: 3, view: 'home', students: Array.from({ length: 28 }, (_, i) => ({ _rowId: `r${i}`, Rolle: i < 7 ? 'Leder' : i < 14 ? 'Kasserer' : '' })),
    rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }, { type: 'separate', column: 'Rolle', values: ['Kasserer'] }],
    columnOrders: {}, agreements: { together: [], avoid: [] }, lockedGroups: [], size: { mode: 'count', count: 7 }, topics: [], budget: { maxSeconds: 1, maxAttempts: 3 }, seed: 1,
  };
  assert.deepEqual(check(input).messages, []);
  const answer = await run(input);
  assert.deepEqual(answer.messages, []);
  assert.deepEqual(answer.rules.map((r) => r.met), [true, true]);
  // Den samme værdi to gange siges stadig.
  const twice = { ...input, rules: [input.rules[0], { ...input.rules[0] }] };
  assert.deepEqual(check(twice).messages.map((m) => m.code), ['duplicate-rule']);
});

test('matrix "Fuld" med en låst gruppe: tallet siger, at de låste ikke er med', () => {
  const homeGroups = [3, 4, 4].map((n, i) => ({ id: `Gruppe ${i + 1}`, members: Array.from({ length: n }, (_, k) => `g${i}e${k}`), topic: null }));
  const lockedIds = ['g0e0', 'g1e0', 'g2e0'];
  const students = homeGroups.flatMap((g) => g.members).filter((id) => !lockedIds.includes(id)).map((id) => ({ _rowId: id }));
  const input = {
    contractVersion: 3, view: 'matrix', students, rules: [], columnOrders: {}, agreements: { together: [], avoid: [] },
    lockedGroups: [{ id: 'L1', number: 1, name: 'Gruppe 1', members: lockedIds, topic: null }], size: { mode: 'full' }, topics: [],
    matrix: { source: 'homeGroup', homeGroups }, budget: { maxSeconds: 1, maxAttempts: 2 }, seed: 1,
  };
  const [m] = check(input).messages.filter((x) => x.code === 'matrix-limited-by');
  assert.equal(m.text, 'Hver matrixgruppe får én elev fra hver stamgruppe. Stamgruppen "Gruppe 1" har kun 2 elever uden for den låste gruppe, så der bliver 2 nye matrixgrupper. '
    + 'Eleverne til overs fra de større stamgrupper fordeles, så nogle matrixgrupper får to fra samme stamgruppe.');
});

// Ensartede og Saml på en talkolonne (584. gennemsyn): et par som 12 og 2 gør
// sin gruppe rød i enhver deling. Før stod der kun "nok det bedste, denne klasse
// tillader".
const FAR = /Det kommer af et par, der skal være sammen, men har tal for langt fra hinanden \(\{elever\}\)\.$/;
for (const [type, start] of [['minimizediff', 'Ensartede på "Tal": 1 gruppe er ikke ensartet nok ('], ['group_sort', 'Saml på "Tal" er ikke helt opfyldt (']]) {
  test(`${type} på tal: et par, der altid gør sin gruppe rød, nævnes`, () => {
    const note = balanceNote(['12', '2', '7', '7', '7', '7', '7', '7'], [[0, 1]], HALVES, { type });
    assert.ok(note.text.startsWith(start), note.text);
    assert.match(note.text, /Det kunne ikke undgås med denne klasse\. /);
    assert.match(note.text, FAR);
    assert.deepEqual(note.students, ['e0', 'e1']);
  });

  test(`${type} på tal: et par, der kunne stå godt, nævnes ikke`, () => {
    // 8 og 7 kan stå med 7 og 7; her står de med 2 og 2. Kun deres gruppe er rød.
    const note = balanceNote(['8', '7', '2', '2', '7', '7', '7', '7'], [[0, 1]], HALVES, { type });
    assert.deepEqual(note.students, []);
    assert.doesNotMatch(note.text, /skal være sammen/);
  });

  test(`${type} på tal: er en anden gruppe også rød uden et par, nævnes ingen`, () => {
    const note = balanceNote(['12', '2', '7', '7', '12', '2', '7', '7'], [[0, 1]], HALVES, { type });
    assert.deepEqual(note.students, []);
  });

  test(`${type} på tal med Opdel: parret måles mod sin egen pulje`, () => {
    // Hold A: 8 og 6 kan kun få 1 og 1 med. Med hold B's 7-taller gik det an.
    const note = balanceNote(['8', '6', '1', '1', '7', '7', '7', '7'], [[0, 1]], HALVES,
      { type, split: ['A', 'A', 'A', 'A', 'B', 'B', 'B', 'B'] });
    assert.deepEqual(note.students, ['e0', 'e1']);
  });
}

test('To par i hver sin gruppe kunne have delt en, så "ikke undgås" står ikke', () => {
  const note = balanceNote(['12', '2', '7', '7', '12', '2', '7', '7'], [[0, 1], [4, 5]], HALVES, { type: 'minimizediff' });
  assert.match(note.text, /2 grupper er ikke ensartede nok/);
  assert.match(note.text, /Det kommer af elever, der skal være sammen, men har tal for langt fra hinanden/);
  assert.doesNotMatch(note.text, /ikke undgås/);
  assert.deepEqual(note.students, ['e0', 'e1', 'e4', 'e5']);
});

test('Saml på en kolonne med både tal og ord: et par af ord giver ikke tal-noten', () => {
  // De to første grupper har kun ord (x og y) og måles på tekst; resten har tal.
  const note = balanceNote(['x', 'y', 'x', 'y', '7', '7', '7', '7'], [[0, 1]],
    [[0, 1], [2, 3], [4, 5], [6, 7]], { type: 'group_sort', target: 2 });
  assert.ok(note);
  assert.deepEqual(note.students, []);
  assert.doesNotMatch(note.text, /tal for langt/);
});

test('Rangeret kolonne: ordene er stadig "mere end ét trin"', () => {
  const note = balanceNote(['Høj', 'Lav', 'Middel', 'Middel', 'Middel', 'Middel', 'Middel', 'Middel'], [[0, 1]], HALVES,
    { type: 'minimizediff', order: ['Lav', 'Middel', 'Høj'] });
  assert.match(note.text, /men er mere end ét trin fra hinanden \(\{elever\}\)\.$/);
});

// ── Låste grupper og noternes slutning (586. gennemsyn) ─────────────────────
// Eleverne i en låst gruppe er ikke med, når de andre fordeles. Så er "denne
// klasse tillader" forkert: uden låsen kunne reglen måske gå op.

// Otte frie elever i to grupper på 4 (HALVES) og `locked` låste grupper.
function endingFor(values, rules, { locked = 0, view = 'home', likelyBest = true, together = [], order = null } = {}) {
  const students = values.map((row, i) => ({ _rowId: `e${i}`, ...row }));
  const input = {
    contractVersion: 3, view, students, rules, columnOrders: order ? { Tal: order } : {}, agreements: { together, avoid: [] },
    lockedGroups: Array.from({ length: locked }, (_, i) => ({ id: `L${i}`, number: 10 + i, name: `Gruppe ${10 + i}`, members: [`x${i}`], topic: null })),
    size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [],
    matrix: view === 'matrix' ? { source: 'homeGroup', homeGroups: [0, 1, 2, 3].map((g) => ({ id: `Gruppe ${g + 1}`, members: [`e${2 * g}`, `e${2 * g + 1}`], topic: null })) } : null,
  };
  const task = buildTask(input);
  const layout = computeLayout(task);
  const { blocks } = checkFeasibility(task, layout);
  const groupPool = layout.groups.map((g) => g.pool);
  const groups = HALVES;
  const evaluation = evaluate(task, groups, groupPool, blocks, computeBaselines(task, layout, groupPool));
  return postRunMessages(task, groups, evaluation, { layout, blocks, likelyBest }).filter((m) => m.code === 'rule-not-met').map((m) => m.text);
}
const TWO_ENDS = ['0', '0', '12', '12', '0', '0', '12', '12'].map((Tal, i) => ({ Tal, Sprog: i < 4 ? ['Tysk', 'Fransk', 'Tysk', 'Tysk'][i] : 'Fransk' }));
const SIMILAR = [{ type: 'minimizediff', column: 'Tal' }];

test('"nok det bedste" siger de låste grupper, ikke klassen', () => {
  assert.match(endingFor(TWO_ENDS, SIMILAR)[0], /så det er nok det bedste, denne klasse tillader\.$/);
  assert.match(endingFor(TWO_ENDS, SIMILAR, { locked: 1 })[0], /så det er nok det bedste, når den låste gruppe bliver stående\.$/);
  assert.match(endingFor(TWO_ENDS, SIMILAR, { locked: 2 })[0], /så det er nok det bedste, når de låste grupper bliver stående\.$/);
  // Uden "mange forsøg" ændrer låsen intet.
  assert.match(endingFor(TWO_ENDS, SIMILAR, { locked: 1, likelyBest: false })[0], / Prøv at danne igen\.$/);
});

test('"nok det bedste" med en anden regel nævner både reglen og de låste grupper', () => {
  const rules = [...SIMILAR, { type: 'balance', column: 'Tal' }];
  assert.match(endingFor(TWO_ENDS, rules)[0], /når Balancér på "Tal" også skal med\.$/);
  assert.match(endingFor(TWO_ENDS, rules, { locked: 2 })[0], /når Balancér på "Tal" også skal med, og de låste grupper bliver stående\.$/);
});

test('"nok det bedste" i matrix siger stamgrupperne', () => {
  assert.match(endingFor(TWO_ENDS, SIMILAR, { view: 'matrix' })[0], /så det er nok det bedste, disse stamgrupper tillader\.$/);
  assert.match(endingFor(TWO_ENDS, SIMILAR, { view: 'matrix', locked: 1 })[0], /når den låste gruppe bliver stående\.$/);
});

test('"Det kunne ikke undgås" siger de låste grupper', () => {
  // Tre med Tysk i to grupper: to må stå sammen.
  const three = TWO_ENDS.map((row, i) => ({ ...row, Sprog: [0, 1, 4].includes(i) ? 'Tysk' : 'Fransk' }));
  const rules = [{ type: 'separate', column: 'Sprog', values: ['Tysk'] }];
  assert.match(endingFor(three, rules)[0], / Det kunne ikke undgås med denne klasse\.$/);
  assert.match(endingFor(three, rules, { locked: 1 })[0], / Det kunne ikke undgås, når den låste gruppe bliver stående\.$/);
});

test('Fordel, der er så lige som muligt: med låste grupper gælder det de nye grupper', () => {
  const kinds = ['A', 'A', 'B', 'C', 'A', 'B', 'B', 'A'].map((Køn) => ({ Køn }));
  const rules = [{ type: 'distribute', column: 'Køn' }];
  const [open] = endingFor(kinds, rules);
  const [locked] = endingFor(kinds, rules, { locked: 1 });
  assert.match(open, /: grupperne er så lige, som klassen tillader \(/);
  assert.match(locked, /: de nye grupper er så lige, som resten af klassen tillader \(/);
});

test('Et par mere end ét trin fra hinanden er selv grunden: låsen nævnes ikke', () => {
  // Parret gør sin gruppe rød i enhver deling, så det hjælper ikke at låse op.
  const rows = ['Lav', 'Høj', 'Middel', 'Middel', 'Middel', 'Middel', 'Middel', 'Middel'].map((Tal) => ({ Tal }));
  const pair = { together: [['e0', 'e1']], order: ['Lav', 'Middel', 'Høj'] };
  for (const type of ['minimizediff', 'group_sort']) {
    const rules = [{ type, column: 'Tal' }];
    assert.match(endingFor(rows, rules, pair)[0], / Det kunne ikke undgås med denne klasse\. Det kommer af et par, /);
    const [locked] = endingFor(rows, rules, { ...pair, locked: 1 });
    assert.match(locked, / Det kunne ikke undgås\. Det kommer af et par, der skal være sammen, men er mere end ét trin fra hinanden/);
    assert.doesNotMatch(locked, /låst/);
  }
});

// ── Låste grupper og advarslerne før dannelsen (588. gennemsyn) ─────────────
// Motoren får kun de frie elever. Med to med Spansk i en låst gruppe og én fri
// stod der "kun én elev har "Spansk"", selv om klassen har tre.
function limitTexts(students, { rules = [], avoid = [], locked = 0, size = { mode: 'count', count: 2 + locked }, matrix = null } = {}) {
  return check({
    contractVersion: 3, view: matrix ? 'matrix' : 'home', students, rules, columnOrders: {}, agreements: { together: [], avoid },
    lockedGroups: Array.from({ length: locked }, (_, i) => ({ id: `L${i}`, number: 10 + i, name: `Gruppe ${10 + i}`, members: [`x${i}`], topic: null })),
    size, topics: [], matrix, budget: { maxSeconds: 1, maxAttempts: 2 }, seed: 1,
  }).messages.map((m) => m.text);
}
const rowsOf = (values) => values.map((Sprog, i) => ({ _rowId: `e${i}`, Sprog }));

test('Klyng: "kun én elev har" gælder kun dem uden for de låste grupper', () => {
  const rows = rowsOf(['Spansk', 'Tysk', 'Tysk', 'Tysk', 'Fransk', 'Fransk', 'Fransk', 'Tysk']);
  const rules = [{ type: 'cluster', column: 'Sprog' }];
  const text = (outside) => [`Klyng på "Sprog": kun én elev${outside} har "Spansk" ({elever}), så eleven kan ikke klynges.`];
  assert.deepEqual(limitTexts(rows, { rules }), text(''));
  assert.deepEqual(limitTexts(rows, { rules, locked: 1 }), text(' uden for den låste gruppe'));
  assert.deepEqual(limitTexts(rows, { rules, locked: 2 }), text(' uden for de låste grupper'));
  const two = rowsOf(['Spansk', 'Italiensk', 'Tysk', 'Tysk', 'Tysk', 'Tysk', 'Tysk', 'Tysk']);
  assert.match(limitTexts(two, { rules })[0], /: 2 værdier har kun én elev hver \("Spansk", "Italiensk"\), så/);
  assert.match(limitTexts(two, { rules, locked: 1 })[0], /: 2 værdier har kun én elev hver uden for den låste gruppe \("Spansk"/);
});

test('Klyng: plads til par tæller de nye grupper', () => {
  const rows = rowsOf(['A', 'A', 'B', 'B', 'C', 'C']);
  const rules = [{ type: 'cluster', column: 'Sprog' }];
  assert.match(limitTexts(rows, { rules })[0], /: der er 3 forskellige værdier, men grupperne har kun plads til 2 par\./);
  assert.match(limitTexts(rows, { rules, locked: 1 })[0], /: der er 3 forskellige værdier uden for den låste gruppe, men de nye grupper har kun plads til 2 par\./);
});

test('Adskil, Fordel og Undgå hinanden tæller de nye grupper, når noget er låst', () => {
  const rows = rowsOf(['A', 'A', 'A', 'B', 'B', 'B', 'B', 'B']);
  const separate = [{ type: 'separate', column: 'Sprog', values: ['A'] }];
  assert.match(limitTexts(rows, { rules: separate })[0], /: 3 elever skal adskilles, men der er kun 2 grupper\./);
  assert.match(limitTexts(rows, { rules: separate, locked: 2 })[0], /: 3 elever uden for de låste grupper skal adskilles, men der er kun 2 nye grupper\./);
  const fordel = [{ type: 'distribute', column: 'Sprog' }];
  assert.match(limitTexts(rows, { rules: fordel })[0], / kan ikke gå helt lige op: 3 med "A" i 2 grupper/);
  assert.match(limitTexts(rows, { rules: fordel, locked: 1 })[0], / kan ikke gå helt lige op uden for den låste gruppe: 3 med "A" i 2 grupper/);
  const avoid = [['e0', 'e1', 'e2']];
  assert.match(limitTexts(rows, { avoid })[0], /skal i hver sin gruppe, men der er kun 2 grupper\./);
  assert.match(limitTexts(rows, { avoid, locked: 1 })[0], /skal i hver sin gruppe, men der er kun 2 nye grupper\./);
});

test('Opdel: en lille pulje kan have flere elever i de låste grupper', () => {
  const rows = rowsOf(['Dreng', 'Pige', 'Pige', 'Pige', 'Pige']);
  const rules = [{ type: 'aggregate', column: 'Sprog' }];
  assert.match(limitTexts(rows, { rules })[0], /"Dreng" har kun 1 elev, som derfor står alene/);
  assert.match(limitTexts(rows, { rules, locked: 1 })[0], /"Dreng" har kun 1 elev uden for den låste gruppe, som derfor står alene/);
});

test('Matrix: rådet om antallet tæller de låste med, for det er tallet læreren skriver', () => {
  const rows = rowsOf(Array(8).fill('A'));
  const homeGroups = [0, 4].map((from, g) => ({ id: `Gruppe ${g + 1}`, members: [0, 1, 2, 3].map((k) => `e${from + k}`), topic: null }));
  const matrix = { source: 'homeGroup', homeGroups };
  const spread = (options) => limitTexts(rows, { matrix, ...options }).find((t) => t.startsWith('Højst én'));
  assert.match(spread({}), /med 2 matrixgrupper: nogle stamgrupper har flere elever, end der er grupper\. Hver gruppe får .* mindst 4 matrixgrupper\.$/);
  assert.match(spread({ locked: 1 }), /med 2 nye matrixgrupper: nogle stamgrupper har flere elever uden for den låste gruppe, end der er nye grupper\. Hver ny gruppe får .* mindst 5 matrixgrupper i alt\.$/);
  // Rådet holder: med 5 i alt, hvoraf 1 er låst, er noten væk.
  assert.equal(spread({ locked: 1, size: { mode: 'count', count: 5 } }), undefined);
  assert.ok(spread({ locked: 1, size: { mode: 'count', count: 4 } }));
});

// 590. gennemsyn (22/12 2026): antallet tæller de låste grupper med, men
// puljerne er kun de frie elever. Før stod der "bedt om 3 grupper, men Opdel
// giver 3 puljer", når én af de tre var låst.
test('Opdel med flere puljer end nye grupper: beskeden siger, hvor mange der er låst', () => {
  const students = 'AAAABBBBCCCC'.split('').map((v, i) => ({ _rowId: `r${i}`, Niveau: v }));
  const input = (count, lockedGroups) => ({
    contractVersion: 3, view: 'home', students, rules: [{ type: 'aggregate', column: 'Niveau' }], columnOrders: {},
    agreements: { together: [], avoid: [] }, lockedGroups, size: { mode: 'count', count }, topics: [],
    budget: { maxSeconds: 1, maxAttempts: 3 }, seed: 1,
  });
  const text = (...args) => check(input(...args)).messages.find((m) => m.code === 'fewer-groups-than-pools')?.text;
  assert.equal(text(2, []), 'Der blev bedt om 2 grupper, men Opdel giver 3 puljer, og hver pulje skal have mindst én gruppe. Der dannes derfor 3 nye grupper.');
  assert.equal(
    text(3, [{ id: 'L1', members: ['r0', 'r4'], topic: null }]),
    'Der blev bedt om 3 grupper i alt, og 1 er låst. Opdel giver 3 puljer uden for den låste gruppe, og hver pulje skal have mindst én gruppe. Der dannes derfor 3 nye grupper, så der bliver 4 i alt.',
  );
  // 4 i alt med 1 låst giver én ny pr. pulje: ingen besked.
  assert.equal(text(4, [{ id: 'L1', members: ['r0', 'r4'], topic: null }]), undefined);
});
