// Målene før og efter en ændring af rangordenen (545., 22/12 2026).
//
// Danner mange holdstørrelser og opskrifter med faste frø og skriver én
// JSON-linje pr. dannelse. Dommeren (altid den i denne mappe) måler grupperne,
// så to udgaver af motoren kan sammenlignes på de samme tal:
//
//   MOTOR=<mappe med den gamle udgave> node tools/maal-maalene.mjs > foer.jsonl
//   node tools/maal-maalene.mjs > efter.jsonl
//   node tools/maal-maalene.mjs --sammenlign foer.jsonl efter.jsonl
//
// HOLD=24,27,30,60,90  STR=3,4,5  FROE=1,2,3,4  JOBS=6  FRIT=1 (uden frø, som appen)
//
// Pr. regel gemmes: green (det, læreren ser som opfyldt), bad (antal røde
// grupper) og norm (reglens tal delt med en tilfældig delings). Holdene bygges
// af testdata/realistisk_klasse.json og svaer_testklasse.json (opdigtede navne).
import { readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const list = (name, fallback) => (process.env[name] || fallback).split(',').map(Number);

const D = (column) => ({ type: 'distribute', column });
const B = (column) => ({ type: 'balance', column });
const M = (column) => ({ type: 'minimizediff', column });
const RECIPES = {
  'B-Kar,F-Køn,F-Niv': [B('Karakter'), D('Køn'), D('Niveau')],
  'F-Køn,B-Kar,F-Niv': [D('Køn'), B('Karakter'), D('Niveau')],
  'F-Niv,F-Køn,B-Snit': [D('Niveau'), D('Køn'), B('Snit')],
  'B-Kar,F-Køn': [B('Karakter'), D('Køn')],
  'F-Køn,B-Kar': [D('Køn'), B('Karakter')],
  'B-Snit,B-Kar': [B('Snit'), B('Karakter')],
  'F-Køn,F-Sprog,F-Niv': [D('Køn'), D('Sprog'), D('Niveau')],
  'E-Kar,F-Køn': [M('Karakter'), D('Køn')],
  'F-Køn,E-Kar': [D('Køn'), M('Karakter')],
  'E-NivR,F-Køn,F-Sprog': [M('Niveau'), D('Køn'), D('Sprog')],
  'B-Kar,F-Køn,F-Sprog,F-Niv': [B('Karakter'), D('Køn'), D('Sprog'), D('Niveau')],
  'B-Kar': [B('Karakter')],
  'E-Kar': [M('Karakter')],
  'K-Sprog,B-Kar,F-Køn': [{ type: 'cluster', column: 'Sprog' }, B('Karakter'), D('Køn')],
  'Opdel-Køn,B-Kar,F-Niv': [{ type: 'aggregate', column: 'Køn2' }, B('Karakter'), D('Niveau')],
  'B-Kar,F-Køn,Saml-Sprog': [B('Karakter'), D('Køn'), { type: 'group_sort', column: 'Sprog' }],
};

function makeClass(n) {
  const base = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8')).rows;
  let x = 777;
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = { ...base[i % base.length] };
    delete b.Bemærkning;
    if (i >= base.length) {
      if (rnd() < 0.4) b.Sprog = pick(['Tysk', 'Fransk', 'Tysk', 'Fransk', 'Spansk']);
      if (rnd() < 0.4) b.Niveau = pick(['Lav', 'Middel', 'Høj']);
      if (rnd() < 0.3) b.Køn = pick(['Pige', 'Dreng']);
      if (rnd() < 0.5) b.Snit = (2 + rnd() * 10).toFixed(1).replace('.', ',');
      if (rnd() < 0.4) b.Karakter = pick(['02', '4', '7', '7', '10', '12']);
    }
    b.Køn2 = /pige/i.test(b.Køn) ? 'A' : 'B';
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out;
}

if (process.argv[2] === '--sammenlign') compare(process.argv[3], process.argv[4]);
else if (isMainThread) {
  const jobs = [];
  for (const n of list('HOLD', '24,27,30,60,90')) for (const str of list('STR', '3,4,5')) for (const name of Object.keys(RECIPES)) {
    if (process.env.KUN && !new RegExp(process.env.KUN).test(name)) continue;
    for (const seed of list('FROE', '1,2,3,4')) jobs.push({ n, str, name, seed });
  }
  jobs.sort((a, b) => b.n - a.n);
  let next = 0;
  for (let k = 0; k < Number(process.env.JOBS || 6); k++) {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: {} });
    w.on('error', (e) => { console.error(e); process.exitCode = 1; });
    w.on('message', (line) => {
      if (line) console.log(line);
      if (next < jobs.length) w.postMessage(jobs[next++]);
      else w.terminate();
    });
  }
} else {
  const { run } = await import((process.env.MOTOR || R) + '/motor/engine/engine.js');
  const { judge } = await import(R + '/motor/judge/judge.mjs');
  const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
  parentPort.on('message', async ({ n, str, name, seed }) => {
    const rules = RECIPES[name];
    const orders = name.includes('NivR') ? { Niveau: ['Lav', 'Middel', 'Høj'] } : {};
    const input = {
      contractVersion: 3, view: 'home', students: makeClass(n), rules, columnOrders: orders,
      agreements: { together: [], avoid: [] }, lockedGroups: [],
      size: { mode: 'perGroup', target: str, adjust: 'plus' }, topics: [], matrix: null,
      budget: appBudget(n), seed: process.env.FRIT ? null : seed,
    };
    const t0 = performance.now();
    const answer = await run(input, {});
    const ms = Math.round(performance.now() - t0);
    const grade = judge(input, answer, { samples: 60 });
    if (answer.status !== 'ok' || grade.failures.length) console.error('AFVIGELSE', name, n, seed, answer.status, grade.failures);
    parentPort.postMessage(JSON.stringify({
      key: `${n}/${str}/${name}/${seed}`, n, str, name, seed, ms, attempts: answer.stats?.attempts,
      rules: grade.rules.map((r, i) => ({
        type: r.type, column: r.column,
        green: answer.rules.find((q) => q.rule === i)?.met ?? null,
        bad: r.groupsMet.filter((m) => m === false).length,
        value: +r.value.toFixed(4),
        norm: r.randomBaseline && typeof r.randomBaseline === 'number' ? +(r.value / r.randomBaseline).toFixed(4) : null,
      })),
    }));
  });
  parentPort.postMessage(null);
}

function compare(a, b) {
  const read = (f) => new Map(readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((r) => [r.key, r]));
  const A = read(a);
  const B2 = read(b);
  const GOALS = new Set(['distribute', 'balance', 'minimizediff']);
  const rows = new Map();
  const total = { runs: 0, greenA: 0, greenB: 0, topA: 0, topB: 0, normA: 0, normB: 0, msA: 0, msB: 0, heavyWorse: 0, topLost: [], allA: 0, allB: 0 };
  for (const [key, ra] of A) {
    const rb = B2.get(key);
    if (!rb) continue;
    const row = rows.get(ra.name) || { runs: 0, pos: [] };
    rows.set(ra.name, row);
    row.runs++;
    total.runs++;
    total.msA += ra.ms;
    total.msB += rb.ms;
    let at = 0;
    ra.rules.forEach((x, i) => {
      const y = rb.rules[i];
      if (!GOALS.has(x.type)) {
        if (x.type !== 'group_sort' && y.value > x.value + 1e-9) total.heavyWorse++;
        return;
      }
      const p = (row.pos[at] ||= { name: `${x.type[0]}/${x.column}`, gA: 0, gB: 0, bA: 0, bB: 0, nA: 0, nB: 0 });
      const okA = x.green !== false;
      const okB = y.green !== false;
      p.gA += okA; p.gB += okB; p.bA += okA ? 0 : x.bad; p.bB += okB ? 0 : y.bad; p.nA += x.norm || 0; p.nB += y.norm || 0;
      total.greenA += okA; total.greenB += okB; total.normA += x.norm || 0; total.normB += y.norm || 0;
      if (at === 0) { total.topA += okA; total.topB += okB; if (okA && !okB) total.topLost.push(key); }
      at++;
    });
    total.allA += ra.rules.every((r) => !GOALS.has(r.type) || r.green !== false);
    total.allB += rb.rules.every((r) => !GOALS.has(r.type) || r.green !== false);
  }
  const f = (x) => x.toFixed(2);
  for (const [name, row] of rows) {
    console.log(`${name} (${row.runs})`);
    for (const p of row.pos) console.log(`   ${p.name.padEnd(12)} grøn ${p.gA} → ${p.gB}   røde grupper ${p.bA} → ${p.bB}   skævhed ${f(p.nA / row.runs)} → ${f(p.nB / row.runs)}`);
  }
  console.log(`I ALT ${total.runs}: øverste grøn ${total.topA} → ${total.topB}; grønne mål ${total.greenA} → ${total.greenB}; alle mål grønne ${total.allA} → ${total.allB}; skævhed ${f(total.normA)} → ${f(total.normB)}; tunge regler dårligere ${total.heavyWorse}; tid ${(total.msA / total.runs).toFixed(0)} → ${(total.msB / total.runs).toFixed(0)} ms`);
  if (total.topLost.length) console.log('Øverste regel mistet:', total.topLost.join('  '));
}
