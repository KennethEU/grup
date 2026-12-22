// Den svære testklasse målt som appen kører den (560. gennemsyn).
//
// testdata/svaer_testklasse.json har fem regler på 30 elever: Adskil
// Ordstyrer, Klyng Sprog, Fordel Køn, Balancér Fagligt niveau og Fordel
// Aktivitetsniveau, to "Skal sammen" og to undgåelser, og en matrix med
// Fordel Køn og Balancér Fagligt niveau (én fra hver stamgruppe).
// Inputtet bygges med appens egen buildEngineInput, så motoren får præcis
// det, læreren sender. Hver dannelse kører UDEN frø med appBudget(), som i
// appen (motoren stopper, når den ikke bliver bedre, eller tiden er gået).
// Dommeren (motor/judge) bedømmer grupperne uden at stole på motorens svar.
//
// Holdet kan gøres større: kopierne får et tal bag navnet, en del af
// cellerne trækkes om, og aftalerne gentages i hver kopi.
//
//   node tools/maal-svaer.mjs [størrelser, standard 30,60,120] [dannelser, standard 5] [matrix: 1/0, standard 1]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { buildEngineInput } = await import(R + '/src/js/modules/engineInput.js');
const [base] = JSON.parse(readFileSync(R + '/testdata/svaer_testklasse.json', 'utf8'));

let x = 4242; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

/** Klassen gjort n stor. Kopi k af eleven med id "r-…" får id "r-…-k". */
function makeClass(n) {
  const rows = base.data;
  const idFor = (id, k) => (k === 0 ? id : id + '-' + k);
  const data = [];
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / rows.length);
    const r = { ...rows[i % rows.length] };
    r._rowId = idFor(r._rowId, k);
    if (k > 0) {
      r.Navn = r.Navn + ' ' + k;
      if (rnd() < 0.4) r.Sprog = pick(['Tysk', 'Fransk', 'Tysk', 'Spansk']);
      if (rnd() < 0.4) r['Fagligt niveau'] = String(2 + Math.floor(rnd() * 9));
      if (rnd() < 0.3) r.Aktivitetsniveau = pick(['Lav', 'Middel', 'Middel', 'Høj']);
      if (rnd() < 0.2) r.Rolle = pick(['', '', 'Ordstyrer']);
    }
    data.push(r);
  }
  const have = new Set(data.map((r) => r._rowId));
  const copies = Math.ceil(n / rows.length);
  const repeat = (list) => {
    const out = [];
    for (let k = 0; k < copies; k++) {
      for (const a of list) {
        const ids = a.ids.map((id) => idFor(id, k)).filter((id) => have.has(id));
        if (ids.length >= 2) out.push({ ...a, ids });
      }
    }
    return out;
  };
  return { ...base, data, togetherGroups: repeat(base.togetherGroups), separations: repeat(base.separations) };
}

const label = (r) => `${r.type}/${r.column}${r.values ? '=' + r.values.join('+') : ''}`;

async function measure(n, view, cls, runs, homeGroupsFor) {
  let agg = null, ms = 0, attempts = 0;
  const avoid = [], together = [];
  for (let k = 0; k < runs; k++) {
    const homeGroups = homeGroupsFor ? homeGroupsFor(k) : [];
    const input = buildEngineInput({ cls, isMatrix: view === 'matrix', groupMode: 'size', homeGroups });
    if (!input) { console.log('  intet input', view); return null; }
    const t0 = Date.now();
    const answer = await run(input, {});
    ms += Date.now() - t0;
    attempts += answer.stats?.attempts || 0;
    const grade = judge(input, answer, { samples: 50 });
    if (answer.status !== 'ok' || grade.failures.length) console.log('  AFVIGELSE', view, n, k, answer.status, grade.failures);
    agg ??= input.rules.map((r) => ({ name: label(r), dist: [], met: 0, claimMet: 0, unavoid: 0, lie: 0 }));
    avoid.push(grade.avoid?.value ?? 0);
    // Dommeren måler ikke Skal sammen, så det tælles her: en blok, hvis
    // elever står i mere end én gruppe, er brudt.
    const groupOf = new Map();
    answer.groups.forEach((g, i) => g.members.forEach((id) => groupOf.set(id, i)));
    together.push((input.agreements.together || []).filter((ids) => new Set(ids.map((id) => groupOf.get(id))).size > 1).length);
    grade.rules.forEach((r, i) => {
      const A = agg[i];
      A.dist.push(r.distance === null || r.distance === undefined ? '-' : +r.distance.toFixed(3));
      if (r.met) A.met++;
      if (answer.rules.find((q) => q.rule === i)?.met) A.claimMet++;
      const m = answer.messages.find((q) => q.rule === i && q.code === 'rule-not-met');
      if (m?.unavoidable) A.unavoid++;
      // Dommerens bedst mulige for Klyng tæller kun enlige værdier, så Klyng
      // kan stå "med afstand", selv om motorens grænse (bounds.js) er nået.
      if (m?.unavoidable && !m.evenAsPossible && r.distance > 0) A.lie++;
    });
    if (view === 'home') lastHome.push(answer);
  }
  console.log(`${n} elever, ${view}: ${(ms / runs / 1000).toFixed(1)} s og ca. ${(attempts / runs).toFixed(0)} forsøg pr. dannelse; Undgå brudt ${avoid.join(' ')}; Skal sammen brudt ${together.join(' ')}`);
  for (const A of agg) console.log(`   ${A.name}: dommer opfyldt ${A.met}/${runs}, motor opfyldt ${A.claimMet}, "kunne ikke undgås" ${A.unavoid} (heraf med afstand ${A.lie}); afstand ${A.dist.join(' ')}`);
  return agg;
}

let lastHome = [];
const sizes = (process.argv[2] || '30,60,120').split(',').map(Number);
const runs = Number(process.argv[3] || 5);
const withMatrix = (process.argv[4] ?? '1') !== '0';
for (const n of sizes) {
  const cls = makeClass(n);
  lastHome = [];
  await measure(n, 'home', cls, runs);
  if (!withMatrix) continue;
  // Matrixen på hver af stamdannelserne ovenfor.
  const homes = lastHome.slice();
  await measure(n, 'matrix', cls, runs, (k) => homes[k].groups.map((g, i) => ({ name: 'Group ' + (i + 1), members: g.members, topic: g.topic ?? null })));
}
