// Balancér sammen med Fordel og Klyng, målt med appens budget og et stort
// budget (545. gennemsyn, 20/12 2026).
//
// Holdene bygges som i tools/maal-klyng.mjs ud fra testdata/realistisk_klasse.json
// (opdigtede navne), og halvdelen af kopierne får et nyt Snit. Hver opskrift
// dannes med frø 1..FROE, først med appBudget() og så med et stort budget
// (120 sek., 50 til 200 forsøg), og dommeren bedømmer grupperne.
//
//   node tools/maal-balancer.mjs
//   STR=3 HOLD=30,90 FROE=8 KUN=karakter UDEN_STOR=1 node tools/maal-balancer.mjs
//
// Pr. regel: b/d/c (Balancér, Fordel, Klyng), ✓/✗ dommerens opfyldt,
// ! = motoren siger "kunne ikke undgås", ? = motoren siger ikke opfyldt uden
// "kunne ikke undgås", v = reglens tal, d = dommerens afstand til det bedste.
//
// Målt 20/12 kl. 19 (30, 60 og 120 elever; grupper på 4; frø 1 til 3):
// Balancér er opfyldt i alle dannelser, og det store budget giver samme tal
// som appens. Med grupper på 3 og Balancér Karakter + Fordel Køn + Fordel
// Niveau er Balancér ikke opfyldt (2 grupper over 5 %) i alle frø på 30 og
// 90 elever og 3 af 8 på 60, også med det store budget. Balancér Karakter
// alene er opfyldt. Det er vægtningen af målene (spec. 7.2: øverste vejer 3,
// så 2 og 1, på fælles skala), ikke søgningen. På 30 elever fandt en lokal
// søgning (simuleret udglødning, uden for repoet) en deling med alle grupper
// inden for 5 % (Balancér 2,38 mod motorens 3,71), men med Fordel Niveau på 3
// i stedet for 0 (dommerens tal), både med de tre regler og med Balancér +
// Fordel Niveau alene. Motorens egen evaluate() og compareVectors() giver
// motorens deling den bedste række i begge (målenes trin 0,61 mod 0,80 og
// 0,41 mod 0,67). En eksakt søgning over karaktererne alene: mindst 0 grupper
// uden for 5 %, mindste sum 2,02. Omvendt med grupper på
// 4 og 60 elever: Balancér er opfyldt med 2,55 og Fordel Niveau på 0, men
// motoren vælger 1,77 og Fordel Niveau på 1 (5 af 8 frø, alle med det store
// budget). Vægtene ser ikke 5 %-grænsen. Noten sagde "nok det bedste, denne
// klasse tillader"; nu nævner den de andre mål (messages.js, levelMates).
// Se forslag 545. i TODO.md.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const base = cls.rows.map((r) => { const o = { ...r }; delete o.Bemærkning; return o; });
let x = 777; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
function makeClass(n) {
  x = 777;
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = { ...base[i % base.length] };
    if (i >= base.length) {
      b.Navn = b.Navn + ' ' + Math.floor(i / base.length);
      if (rnd() < 0.4) b.Sprog = pick(['Tysk', 'Fransk', 'Tysk', 'Fransk', 'Spansk']);
      if (rnd() < 0.4) b.Niveau = pick(['Lav', 'Middel', 'Høj']);
      if (rnd() < 0.3) b.Køn = pick(['Pige', 'Dreng']);
      if (rnd() < 0.5) b.Snit = (2 + rnd() * 10).toFixed(1).replace('.', ',');
    }
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out;
}
const RECIPES = {
  'balancer-snit': [{ type: 'balance', column: 'Snit' }],
  'balancer-snit+fordel-koen': [{ type: 'balance', column: 'Snit' }, { type: 'distribute', column: 'Køn' }],
  'fordel-koen+balancer-snit': [{ type: 'distribute', column: 'Køn' }, { type: 'balance', column: 'Snit' }],
  'balancer-karakter+fordel-koen+fordel-niveau': [{ type: 'balance', column: 'Karakter' }, { type: 'distribute', column: 'Køn' }, { type: 'distribute', column: 'Niveau' }],
  'balancer-snit+klyng-sprog': [{ type: 'balance', column: 'Snit' }, { type: 'cluster', column: 'Sprog' }],
};
const sizes = (process.env.HOLD || '30,60,120').split(',').map(Number);
const seeds = Number(process.env.FROE || 3);
const only = process.env.KUN ? new RegExp(process.env.KUN) : null;
const BIG = () => ({ maxSeconds: 120, maxAttempts: 200, minAttempts: 50 });
const STR = Number(process.env.STR || 4);
for (const n of sizes) {
  const students = makeClass(n);
  for (const [name, rules] of Object.entries(RECIPES)) {
    if (only && !only.test(name)) continue;
    const line = { app: [], big: [] };
    for (const [label, budget] of [['app', appBudget(n)], ['big', BIG(n)]]) {
      if (label === 'big' && process.env.UDEN_STOR) continue;
      for (let seed = 1; seed <= seeds; seed++) {
        const input = {
          contractVersion: 2, view: 'home', students, rules, columnOrders: {},
          agreements: { together: [], avoid: [] }, lockedGroups: [],
          size: { mode: 'perGroup', target: STR, adjust: 'plus' },
          topics: [], matrix: null, budget, seed,
        };
        const t0 = Date.now();
        const answer = await run(input, {});
        const ms = Date.now() - t0;
        const grade = judge(input, answer, { samples: 20 });
        if (answer.status !== 'ok' || grade.failures.length) console.log('  AFVIGELSE', name, n, seed, answer.status, grade.failures);
        const parts = grade.rules.map((r, i) => {
          const claim = answer.rules.find((q) => q.rule === i);
          const msg = answer.messages.find((q) => q.rule === i && q.code === 'rule-not-met');
          return `${rules[i].type[0]}${r.met ? '✓' : '✗'}${claim?.met ? '' : (msg?.unavoidable ? '!' : '?')} v=${(+r.value).toFixed(2)}${r.distance != null ? ' d=' + (+r.distance).toFixed(2) : ''}`;
        });
        line[label].push(`[${(ms / 1000).toFixed(1)}s] ${parts.join(' | ')}`);
      }
    }
    console.log(`${n} elever, ${name}`);
    for (const k of ['app', 'big']) for (const l of line[k]) console.log(`  ${k}: ${l}`);
  }
}
