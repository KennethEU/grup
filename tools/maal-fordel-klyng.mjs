// Fordel og Klyng sammen på store hold, målt med appens budget (447. gennemsyn).
//
// Bygger hold på 30, 60 og 120 elever ud fra testdata/realistisk_klasse.json
// (kopierne får et tal bag navnet, og en del af Sprog, Niveau og Køn trækkes
// om, så holdet ikke bare er den samme klasse fire gange). Hver opskrift
// dannes med appBudget() og frø 1..N, og dommeren (motor/judge) bedømmer
// grupperne uden at stole på motorens egne svar. For hver regel skrives:
//   - hvor tit dommeren siger opfyldt, og hvor tit motoren siger det
//   - hvor tit motoren siger "kunne ikke undgås"
//   - hvor tit den siger det, selv om dommeren ser en afstand til det bedste
//     (det ville være en løgn; Fordels "så lige, som klassen tillader"
//     tælles ikke med, for dommerens "opfyldt" betyder noget andet dér)
//   - dommerens afstand til det bedste for hvert frø (- = ingen målestok).
// NB: dommerens "best" for Klyng er en nedre grænse. Med 3 elever med samme
// værdi og grupper på 4 står én altid alene, så afstand 1 kan være det bedste.
//
//   node tools/maal-fordel-klyng.mjs [størrelser, standard 30,60,120] [frø, standard 3] [opskrifter, regex]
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
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = { ...base[i % base.length] };
    if (i >= base.length) {
      b.Navn = b.Navn + ' ' + Math.floor(i / base.length);
      if (rnd() < 0.4) b.Sprog = pick(['Tysk', 'Fransk', 'Tysk', 'Fransk', 'Spansk']);
      if (rnd() < 0.4) b.Niveau = pick(['Lav', 'Middel', 'Høj']);
      if (rnd() < 0.3) b.Køn = pick(['Pige', 'Dreng']);
    }
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out;
}

const RECIPES = {
  'klyng-sprog+fordel-koen': [{ type: 'cluster', column: 'Sprog' }, { type: 'distribute', column: 'Køn' }],
  'fordel-koen+klyng-sprog': [{ type: 'distribute', column: 'Køn' }, { type: 'cluster', column: 'Sprog' }],
  'klyng-niveau+fordel-koen': [{ type: 'cluster', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }],
  'klyng-sprog+fordel-niveau+fordel-koen': [{ type: 'cluster', column: 'Sprog' }, { type: 'distribute', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }],
  'klyng-sprog+klyng-niveau+fordel-koen': [{ type: 'cluster', column: 'Sprog' }, { type: 'cluster', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }],
  'balancer-karakter+klyng-sprog+fordel-koen': [{ type: 'balance', column: 'Karakter' }, { type: 'cluster', column: 'Sprog' }, { type: 'distribute', column: 'Køn' }],
  'opdel-sprog+fordel-koen+fordel-niveau': [{ type: 'aggregate', column: 'Sprog' }, { type: 'distribute', column: 'Køn' }, { type: 'distribute', column: 'Niveau' }],
  'klyng-niveau+fordel-koen+aftaler': [{ type: 'cluster', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }],
  'fordel-niveau+klyng-sprog+emner+aftaler': [{ type: 'distribute', column: 'Niveau' }, { type: 'cluster', column: 'Sprog' }],
  // Opdel + Klyng + aftaler (537. gennemsyn). "Skal sammen" på tværs af Opdel
  // stopper motoren (491.), så parrene holdes inden for samme pulje.
  'opdel-koen+klyng-sprog+aftaler': [{ type: 'aggregate', column: 'Køn' }, { type: 'cluster', column: 'Sprog' }],
  'opdel-koen+klyng-sprog+fordel-niveau+aftaler': [{ type: 'aggregate', column: 'Køn' }, { type: 'cluster', column: 'Sprog' }, { type: 'distribute', column: 'Niveau' }],
  'opdel-sprog+klyng-niveau+fordel-koen+aftaler': [{ type: 'aggregate', column: 'Sprog' }, { type: 'cluster', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }],
};
const TOPICS = ['Klima', 'Energi', 'Migration', 'Demokrati'];

const sizes = (process.argv[2] || '30,60,120').split(',').map(Number);
const only = process.argv[4] ? new RegExp(process.argv[4]) : null;
const seeds = Number(process.argv[3] || 3);
for (const n of sizes) {
  const students = makeClass(n);
  const ids = students.map((s) => s._rowId);
  for (const [name, rules] of Object.entries(RECIPES)) {
    if (only && !only.test(name)) continue;
    // Aftaler: n/10 par "Skal sammen" og n/10 par "Undgå", spredt over holdet.
    const together = [], avoid = [];
    if (name.includes('aftaler')) {
      for (let k = 0; k < Math.floor(n / 10); k++) {
        const a = (k * 7) % n, b = (k * 7 + 3) % n;
        const split = rules.find((r) => r.type === 'aggregate');
        if (!split || students[a][split.column] === students[b][split.column]) together.push([ids[a], ids[b]]);
        avoid.push([ids[(k * 11 + 1) % n], ids[(k * 11 + 5) % n]]);
      }
    }
    const agg = rules.map(() => ({ dist: [], met: 0, claimMet: 0, claimUnavoid: 0, lie: 0 }));
    let ms = 0, avoidBreaks = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const input = {
        contractVersion: 2, view: 'home', students, rules, columnOrders: {},
        agreements: { together, avoid }, lockedGroups: [],
        size: { mode: 'perGroup', target: 4, adjust: 'plus' },
        topics: name.includes('emner') ? TOPICS : [], matrix: null,
        budget: appBudget(n), seed,
      };
      const t0 = Date.now();
      const answer = await run(input, {});
      ms += Date.now() - t0;
      const grade = judge(input, answer, { samples: 50 });
      if (answer.status !== 'ok' || grade.failures.length) {
        console.log('  AFVIGELSE', name, n, seed, answer.status, grade.failures);
      }
      avoidBreaks += grade.avoid?.value || 0;
      grade.rules.forEach((r, i) => {
        const A = agg[i];
        A.dist.push(r.distance === null || r.distance === undefined ? '-' : +r.distance.toFixed(3));
        if (r.met) A.met++;
        if (answer.rules.find((q) => q.rule === i)?.met) A.claimMet++;
        const m = answer.messages.find((q) => q.rule === i && q.code === 'rule-not-met');
        if (m?.unavoidable) A.claimUnavoid++;
        if (m?.unavoidable && !m.evenAsPossible && r.distance > 0) A.lie++;
      });
    }
    console.log(`${n} elever, ${name}: ${(ms / seeds / 1000).toFixed(1)} s pr. dannelse, Undgå brudt ${avoidBreaks}`);
    agg.forEach((A, i) => console.log(`   ${rules[i].type}/${rules[i].column}: dommer opfyldt ${A.met}/${seeds}, motor opfyldt ${A.claimMet}, "kunne ikke undgås" ${A.claimUnavoid} (heraf med afstand ${A.lie}); afstand ${A.dist.join(' ')}`));
  }
}
