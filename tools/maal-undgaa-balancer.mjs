// Undgå hinanden sammen med Balancér på store hold, målt med appens budget
// og et stort budget (568. gennemsyn, 21/12 2026).
//
// Holdene bygges som i tools/maal-balancer.mjs ud fra
// testdata/realistisk_klasse.json (opdigtede navne). Hvert hold får 0, få
// eller mange undgåelser (par og et par grupper på tre), trukket tilfældigt,
// men ens for hvert frø. Opskriften er Balancér Snit og Fordel Køn (eller
// den valgte i OPSKRIFT). Hver dannelse køres med frø 1..FROE, først med
// appBudget() og så med et stort budget, og dommeren bedømmer grupperne.
//
//   node tools/maal-undgaa-balancer.mjs
//   HOLD=60,120 FROE=4 STR=4 UNDGAA=0,10,30 UDEN_STOR=1 node tools/maal-undgaa-balancer.mjs
//   LISTE=5 OPSKRIFT=niveau STR=3 node tools/maal-undgaa-balancer.mjs
//
// UNDGAA er antal undgåelser pr. 30 elever. Pr. regel: b/d (Balancér,
// Fordel), ✓/✗ dommerens opfyldt, ! = motoren siger "kunne ikke undgås",
// ? = ikke opfyldt uden "kunne ikke undgås", v = reglens tal,
// d = dommerens afstand. "U" er antal brudte undgåelser.
//
// Målt 21/12 kl. 19 (60, 90 og 120 elever, appens budget, frø 1 til 3):
// ingen undgåelse er brudt i nogen dannelse, heller ikke med én undgåelse
// pr. elev (120 på 120) i grupper på 3 eller med lister på 5, der alle skal
// fra hinanden. Balancér Snit + Fordel Køn og Balancér Karakter alene giver
// samme tal med og uden undgåelser (højst 4 sek. på 120 elever). Med
// Balancér Karakter + Fordel Køn + Fordel Niveau i grupper på 3 er Balancér
// ikke opfyldt på 90 elever (og i 1 til 2 af 3 frø på 60), men det er det
// samme uden undgåelser: vægtningen fra forslag 545., ikke undgåelserne.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const base = cls.rows.map((r) => { const o = { ...r }; delete o.Bemærkning; return o; });
let x = 777; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

/** Holdet gjort n stort (samme som maal-balancer.mjs). */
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

/**
 * k undgåelser på n elever: hver femte er en gruppe på tre, resten par.
 * Med LISTE=m er alle lister på m elever (alle skal fra hinanden).
 */
function makeAvoid(n, k) {
  x = 4711 + n;
  const lists = [];
  const seen = new Set();
  const fixed = Number(process.env.LISTE || 0);
  while (lists.length < k) {
    const size = fixed || (lists.length % 5 === 4 ? 3 : 2);
    const ids = new Set();
    while (ids.size < size) ids.add('r' + Math.floor(rnd() * n));
    const key = [...ids].sort().join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    lists.push([...ids]);
  }
  return lists;
}

const RECIPES = {
  'balancer-snit+fordel-koen': [{ type: 'balance', column: 'Snit' }, { type: 'distribute', column: 'Køn' }],
  'balancer-karakter': [{ type: 'balance', column: 'Karakter' }],
  'balancer-karakter+fordel-koen+fordel-niveau': [{ type: 'balance', column: 'Karakter' }, { type: 'distribute', column: 'Køn' }, { type: 'distribute', column: 'Niveau' }],
};
const sizes = (process.env.HOLD || '60,90,120').split(',').map(Number);
const per30 = (process.env.UNDGAA || '0,5,15').split(',').map(Number);
const seeds = Number(process.env.FROE || 3);
const only = process.env.OPSKRIFT ? new RegExp(process.env.OPSKRIFT) : null;
const BIG = () => ({ maxSeconds: 120, maxAttempts: 200, minAttempts: 50 });
const STR = Number(process.env.STR || 4);
for (const n of sizes) {
  const students = makeClass(n);
  for (const [name, rules] of Object.entries(RECIPES)) {
    if (only && !only.test(name)) continue;
    for (const p of per30) {
      const avoid = makeAvoid(n, Math.round(p * n / 30));
      const line = { app: [], big: [] };
      for (const [label, budget] of [['app', appBudget(n)], ['big', BIG()]]) {
        if (label === 'big' && process.env.UDEN_STOR) continue;
        for (let seed = 1; seed <= seeds; seed++) {
          const input = {
            contractVersion: 2, view: 'home', students, rules, columnOrders: {},
            agreements: { together: [], avoid }, lockedGroups: [],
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
          line[label].push(`[${(ms / 1000).toFixed(1)}s, ${answer.stats?.attempts ?? '?'} f.] U=${grade.avoid?.value ?? 0} | ${parts.join(' | ')}`);
        }
      }
      console.log(`${n} elever, ${name}, ${avoid.length} undgåelser`);
      for (const k of ['app', 'big']) for (const l of line[k]) console.log(`  ${k}: ${l}`);
    }
  }
}
