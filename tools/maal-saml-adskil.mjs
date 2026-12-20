// Saml og Adskil på store hold, målt med appens budget (463. gennemsyn, 17/12 2026).
//
// Samme hold og samme dommer som tools/maal-fordel-klyng.mjs (se den for,
// hvad kolonnerne betyder), men med opskrifter med Saml (group_sort),
// Adskil og Adskil altid. Niveau er rangeret Lav, Middel, Høj, som når
// læreren har brugt "Ranger værdier". MAAL_STR sætter gruppestørrelsen (4).
//
//   MAAL_STR=3 node tools/maal-saml-adskil.mjs [størrelser, standard 30,60,120] [frø, standard 3]
//
// Målt 17/12 (30, 60 og 120 elever, grupper på 3, 4 og 5, frø 1 og 2):
// ingen afvigelser, ingen "kunne ikke undgås" med en afstand, Undgå aldrig
// brudt, højst 4,1 sek. pr. dannelse. Kun "Adskil altid Lav + Saml Sprog"
// når ikke dommerens bedste for Saml (afstand 1 til 6). Det er dommerens
// målestok, der er for løs: den ser bort fra Adskil altid. Med 120 sek. og
// 200 forsøg ender motoren samme sted, og en optælling i hånden (60 elever,
// grupper på 4: 13 af 32 tyske er Lav, så højst 9 rene tyske grupper)
// giver omtrent det samme tal. Motoren siger "nok det bedste" (likelyBest),
// ikke "kunne ikke undgås", og det er ærligt.
//
// Målt igen 18/12 (500., efter f0a0b20a og 6992e9aa): grupperne er de samme,
// men "Saml Niveau + Adskil Fransk + Fordel Køn + aftaler" på 120 elever er
// nu ikke opfyldt (0/3). Det er 426.'s grænse (højst ét trin): to af
// Skal sammen-parrene er Lav og Høj ("høj" med lille h læses som Høj), så
// deres grupper er røde i enhver deling. Uden parrene er reglen opfyldt i
// alle frø. Beskeden nævner nu parrene. Den siger stadig "nok det bedste",
// ikke "kunne ikke undgås", for de to par kunne have stået i én gruppe.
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
  'saml-niveau': [{ type: 'group_sort', column: 'Niveau' }],
  'saml-sprog': [{ type: 'group_sort', column: 'Sprog' }],
  'saml-karakter': [{ type: 'group_sort', column: 'Karakter' }],
  'saml-niveau+fordel-koen': [{ type: 'group_sort', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }],
  'adskil-hoej+fordel-koen': [{ type: 'separate', column: 'Niveau', values: ['Høj'] }, { type: 'distribute', column: 'Køn' }],
  'adskilaltid-lav+saml-sprog': [{ type: 'strict_separate', column: 'Niveau', values: ['Lav'] }, { type: 'group_sort', column: 'Sprog' }],
  'adskil-spansk+balancer-karakter+aftaler': [{ type: 'separate', column: 'Sprog', values: ['Spansk'] }, { type: 'balance', column: 'Karakter' }],
  'saml-niveau+adskil-fransk+fordel-koen+aftaler': [{ type: 'group_sort', column: 'Niveau' }, { type: 'separate', column: 'Sprog', values: ['Fransk'] }, { type: 'distribute', column: 'Køn' }],
};
const TOPICS = ['Klima', 'Energi', 'Migration', 'Demokrati'];

const sizes = (process.argv[2] || '30,60,120').split(',').map(Number);
const seeds = Number(process.argv[3] || 3);
for (const n of sizes) {
  const students = makeClass(n);
  const ids = students.map((s) => s._rowId);
  for (const [name, rules] of Object.entries(RECIPES)) {
    // Aftaler: n/10 par "Skal sammen" og n/10 par "Undgå", spredt over holdet.
    const together = [], avoid = [];
    if (name.includes('aftaler')) {
      for (let k = 0; k < Math.floor(n / 10); k++) {
        together.push([ids[(k * 7) % n], ids[(k * 7 + 3) % n]]);
        avoid.push([ids[(k * 11 + 1) % n], ids[(k * 11 + 5) % n]]);
      }
    }
    const agg = rules.map(() => ({ dist: [], met: 0, claimMet: 0, claimUnavoid: 0, lie: 0 }));
    let ms = 0, avoidBreaks = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const input = {
        contractVersion: 2, view: 'home', students, rules, columnOrders: { Niveau: ['Lav', 'Middel', 'Høj'] },
        agreements: { together, avoid }, lockedGroups: [],
        size: { mode: 'perGroup', target: Number(process.env.MAAL_STR || 4), adjust: 'plus' },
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
