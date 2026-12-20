// Matrixrunden på store hold, målt med appens budget (451. gennemsyn).
//
// To runder, som læreren laver dem: først stamgrupper (grupper på 4 med
// emner), derefter matrixgrupper ud fra stamgrupperne. Holdene bygges som i
// maal-fordel-klyng.mjs ud fra testdata/realistisk_klasse.json (opdigtede
// navne). Hver matrixopskrift dannes med appBudget() og frø 1..N, og
// dommeren (motor/judge) bedømmer grupperne uden at stole på motorens svar.
// For hver opskrift skrives:
//   - tid pr. dannelse og brud på Undgå og "højst én fra hver kilde"
//   - for hver regel: hvor tit dommeren og motoren siger opfyldt, hvor tit
//     motoren siger "kunne ikke undgås", og hvor tit den siger det, selv om
//     dommeren ser en afstand til det bedste (en løgn)
//   - matrixgruppernes størrelser (mindste og største).
//
//   node tools/maal-matrix.mjs [størrelser, standard 30,60,120] [frø, standard 3]
//
// Målt 16/12 2026 kl. 15 (frø 1-3): ingen fund. Undgå er aldrig brudt, og
// "højst én fra hver kilde" er altid lig dommerens bedste. Med 30 elever
// giver 7 stamgrupper og 4 emner ujævne emner (5 med Energi), så "Én fra
// hvert emne" giver 5 grupper på 6; opskriften siger det på forhånd
// (hint:topic-uneven), og motoren forklarer det (matrix-limited-by).
// Højst 1,8 s pr. dannelse (120 elever, 8 grupper efter emne + Fordel).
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

const TOPICS = ['Klima', 'Energi', 'Migration', 'Demokrati'];
const HOME_RULES = [{ type: 'distribute', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }];

// Matrixopskrifter: kilde (emne eller stamgruppe), størrelse og regler.
const RECIPES = {
  'en-fra-hvert-emne': { source: 'topic', size: { mode: 'full' }, rules: [] },
  'en-fra-hvert-emne+fordel-koen': { source: 'topic', size: { mode: 'full' }, rules: [{ type: 'distribute', column: 'Køn' }] },
  'en-fra-hvert-emne+fordel-koen+aftaler': { source: 'topic', size: { mode: 'full' }, rules: [{ type: 'distribute', column: 'Køn' }] },
  'en-fra-hver-stamgruppe-4': { source: 'homeGroup', size: { mode: 'perGroup', target: 4, adjust: 'plus' }, rules: [] },
  'en-fra-hver-stamgruppe-4+fordel-niveau+aftaler': { source: 'homeGroup', size: { mode: 'perGroup', target: 4, adjust: 'plus' }, rules: [{ type: 'distribute', column: 'Niveau' }] },
  'en-fra-hver-stamgruppe-5+klyng-sprog': { source: 'homeGroup', size: { mode: 'perGroup', target: 5, adjust: 'plus' }, rules: [{ type: 'cluster', column: 'Sprog' }] },
  'emne-antal-8+fordel-koen': { source: 'topic', size: { mode: 'count', count: 8 }, rules: [{ type: 'distribute', column: 'Køn' }] },
};

const sizes = (process.argv[2] || '30,60,120').split(',').map(Number);
const seeds = Number(process.argv[3] || 3);
for (const n of sizes) {
  const students = makeClass(n);
  const ids = students.map((s) => s._rowId);
  const together = [], avoid = [];
  for (let k = 0; k < Math.floor(n / 10); k++) {
    together.push([ids[(k * 7) % n], ids[(k * 7 + 3) % n]]);
    avoid.push([ids[(k * 11 + 1) % n], ids[(k * 11 + 5) % n]]);
  }
  // Stamgrupperne: én dannelse (frø 1), som læreren gemmer og bygger videre på.
  const homeInput = {
    contractVersion: 2, view: 'home', students, rules: HOME_RULES, columnOrders: {},
    agreements: { together, avoid }, lockedGroups: [],
    size: { mode: 'perGroup', target: 4, adjust: 'plus' },
    topics: TOPICS, matrix: null, budget: appBudget(n), seed: 1,
  };
  const home = await run(homeInput, {});
  if (home.status !== 'ok') { console.log('Stamgrupper fejlede', n, home.status); continue; }
  const homeGroups = home.groups.map((g, i) => ({ id: 'Gruppe ' + (i + 1), members: g.members, topic: g.topic }));
  const topicCount = new Set(homeGroups.map((g) => g.topic)).size;
  console.log(`\n${n} elever: ${homeGroups.length} stamgrupper, ${topicCount} emner`);

  for (const [name, r] of Object.entries(RECIPES)) {
    const withAgreements = name.includes('aftaler');
    const agg = r.rules.map(() => ({ dist: [], met: 0, claimMet: 0, claimUnavoid: 0, lie: 0 }));
    let ms = 0, avoidBreaks = 0, sourceBreaks = 0, sourceBest = 0, minSize = Infinity, maxSize = 0, groupCounts = new Set();
    for (let seed = 1; seed <= seeds; seed++) {
      const input = {
        contractVersion: 2, view: 'matrix', students, rules: r.rules, columnOrders: {},
        agreements: withAgreements ? { together: [], avoid } : { together: [], avoid: [] },
        lockedGroups: [], size: r.size, topics: [],
        matrix: { source: r.source, homeGroups },
        budget: appBudget(n), seed,
      };
      const t0 = Date.now();
      const answer = await run(input, {});
      ms += Date.now() - t0;
      if (answer.status !== 'ok') { console.log('  AFVIGELSE', name, n, seed, answer.status, JSON.stringify(answer.messages).slice(0, 300)); continue; }
      const grade = judge(input, answer, { samples: 50 });
      if (grade.failures.length) console.log('  AFVIGELSE', name, n, seed, grade.failures);
      avoidBreaks += grade.avoid?.value || 0;
      sourceBreaks += grade.matrixSources?.value || 0;
      sourceBest += grade.matrixSources?.best || 0;
      groupCounts.add(answer.groups.length);
      for (const g of answer.groups) { minSize = Math.min(minSize, g.members.length); maxSize = Math.max(maxSize, g.members.length); }
      grade.rules.forEach((q, i) => {
        const A = agg[i];
        A.dist.push(q.distance === null || q.distance === undefined ? '-' : +q.distance.toFixed(3));
        if (q.met) A.met++;
        if (answer.rules.find((z) => z.rule === i)?.met) A.claimMet++;
        const m = answer.messages.find((z) => z.rule === i && z.code === 'rule-not-met');
        if (m?.unavoidable) A.claimUnavoid++;
        if (m?.unavoidable && !m.evenAsPossible && q.distance > 0) A.lie++;
      });
    }
    console.log(`${name}: ${(ms / seeds / 1000).toFixed(1)} s, ${[...groupCounts].join('/')} grupper på ${minSize}-${maxSize}, Undgå brudt ${avoidBreaks}, kilde-brud ${sourceBreaks} (bedst ${sourceBest})`);
    agg.forEach((A, i) => console.log(`   ${r.rules[i].type}/${r.rules[i].column}: dommer opfyldt ${A.met}/${seeds}, motor opfyldt ${A.claimMet}, "kunne ikke undgås" ${A.claimUnavoid} (heraf med afstand ${A.lie}); afstand ${A.dist.join(' ')}`));
  }
}
