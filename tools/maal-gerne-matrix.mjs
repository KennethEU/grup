// "Gerne med én af" i matrixrunden, målt med appens budget (555. gennemsyn, 21/12 2026).
//
// Læreren har en klasse, hvor hver elev ønsker tre (som i tools/maal-gerne.mjs).
// Først dannes stamgrupper med ønskerne (frø 1), derefter matrixgrupper ud fra
// stamgrupperne med de samme aftaler. Matrixen tager højst én fra hver kilde,
// så en makker i samme stamgruppe (eller samme emne) kan ikke nås: jo bedre
// stamgrupperne holdt ønskerne, jo færre kan holdes i matrixen.
// For hver matrixopskrift skrives:
//   - antal elever uden nogen af deres ønsker (dommerens tal) og dommerens
//     nedre grænse (best); "→ k": bytter af to elever, der ikke giver flere
//     fra samme kilde i en gruppe, sænker tallet til k (motoren lod noget ligge)
//   - antal prefer-unavoidable-noter (en pr. aftale, der slet ikke kan holdes)
//   - kilde-brud, Undgå-brud, regler (✓ eller ✗afstand) og tid.
//
//   node tools/maal-gerne-matrix.mjs
//   HOLD=60 FROE=2 KUN=venner node tools/maal-gerne-matrix.mjs
//   UDEN=1 ...       (matrixen uden aftalerne, til at se, hvad de koster)
//   BESKEDER=1 ...   (motorens beskeder for frø 1)
//   UNDGAA=5 ...     (5 Undgå hinanden-par pr. 30 elever, i begge runder)
//   UNDGAA=5 KONFLIKT=1 ...  (halvdelen af parrene er en elev og et af dens ønsker)
//
// Målt 21/12 kl. 5 (frø 1 og 2, stamgrupper på 4 med fire emner):
//   - Stamgrupperne holder alle ønsker med vennekredse; matrixen derefter
//     7 af 30, 9 af 60 og 12 af 120 uden nogen af deres ønsker (en fra hver
//     stamgruppe, grupper på 4) og 19 af 60 og 31 af 120 (en fra hvert emne).
//     En udglødning (200.000 bytter, uden for repoet) fandt aldrig færre, og
//     bytterne her finder intet: ingen huller i søgningen. Vennerne står jo i
//     samme stamgruppe, så kun det tilfældige ønske kan nås.
//   - Hvad aftalerne koster: Fordel Niveau i matrixen er opfyldt uden ønsker,
//     men går til afstand 12 (60 elever, 8 af 15 grupper røde) og 12 til 17
//     (120 elever) med en hel klasses ønsker. Samme valg som 551. i TODO.md:
//     aftalen står over reglerne.
//   - Beskederne: 9 til 40 linjer "Gerne med én af: … Prøv at danne igen.",
//     selv om ny dannelse ikke hjælper (20 forsøg, kun 3 endte samme sted,
//     så likelyBest sættes ikke). Ingen prefer-unavoidable-noter, for hver
//     elev har et tilfældigt ønske uden for sin stamgruppe.
//   - Ingen fejl hos dommeren, ingen kilde-brud ud over det, emnerne kræver.
//     Højst 6,5 s pr. dannelse (120 elever, Fordel Niveau).
//
// Målt 21/12 kl. 21 med Undgå hinanden (570. gennemsyn; 5, 15 og 30 par pr.
// 30 elever, frø 1 og 2, 30 til 120 elever, og KONFLIKT=1):
//   - Ingen undgåelse er brudt i nogen dannelse, hverken i stamgrupperne
//     eller i matrixen, heller ikke med én pr. elev (120 på 120).
//   - Stamgrupperne: undgåelserne koster 0 til 3 ønsker (120 elever med
//     tilfældige ønsker: 12 uden dem, 11 til 15 med). Bytter, der ikke bryder
//     en undgåelse, finder intet bedre, i stamgrupperne eller i matrixen.
//     (Uden undgåelsestjekket fandt bytterne "1 til 3 bedre" med KONFLIKT=1,
//     men kun ved at sætte et undgået par sammen; derfor avoidPairs.)
//   - Matrixen: samme niveau som uden undgåelser. Når et par både er ønsket og
//     undgået, siger beskeden "Mange forsøg endte samme sted", ikke "Prøv igen".
//   - Højst 8,1 s pr. dannelse (120 elever, 120 par, Fordel Niveau).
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
    }
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out;
}
// Samme ønsker som tools/maal-gerne.mjs.
function makeWishes(ids, kind) {
  const n = ids.length;
  const order = ids.slice().sort(() => rnd() - 0.5);
  const circleOf = new Map();
  for (let i = 0; i < n;) {
    const size = Math.min(3 + Math.floor(rnd() * 4), n - i);
    const c = order.slice(i, i + size);
    c.forEach((id) => circleOf.set(id, c));
    i += size;
  }
  return ids.map((id) => {
    const wish = [];
    if (kind === 'venner') wish.push(...(circleOf.get(id) || []).filter((o) => o !== id).sort(() => rnd() - 0.5).slice(0, 2));
    while (wish.length < 3) {
      const o = ids[Math.floor(rnd() * n)];
      if (o !== id && !wish.includes(o)) wish.push(o);
    }
    return [id, ...wish];
  });
}

// k par pr. 30 elever, ens for hvert frø. Med KONFLIKT=1 er hvert andet par
// en elev og hans første tilfældige ønske (læreren vil skille et par, den ene
// har ønsket).
function makeAvoid(ids, prefer, per30) {
  const k = Math.round(per30 * ids.length / 30);
  let y = 4711 + ids.length; const r = () => { y = (y * 1103515245 + 12345) % 2147483648; return y / 2147483648; };
  const out = [], seen = new Set();
  while (out.length < k) {
    let pair;
    if (process.env.KONFLIKT && out.length % 2 === 0) { const w = prefer[Math.floor(r() * prefer.length)]; pair = [w[0], w[w.length - 1]]; }
    else { pair = [ids[Math.floor(r() * ids.length)], ids[Math.floor(r() * ids.length)]]; }
    const key = pair.slice().sort().join(',');
    if (pair[0] === pair[1] || seen.has(key)) continue;
    seen.add(key); out.push(pair);
  }
  return out;
}

const TOPICS = ['Klima', 'Energi', 'Migration', 'Demokrati'];
const RECIPES = {
  'emne': { source: 'topic', size: { mode: 'full' }, rules: [] },
  'emne+fordel-koen': { source: 'topic', size: { mode: 'full' }, rules: [{ type: 'distribute', column: 'Køn' }] },
  'stamgruppe-4': { source: 'homeGroup', size: { mode: 'perGroup', target: 4, adjust: 'plus' }, rules: [] },
  'stamgruppe-4+fordel-niveau': { source: 'homeGroup', size: { mode: 'perGroup', target: 4, adjust: 'plus' }, rules: [{ type: 'distribute', column: 'Niveau' }] },
};

function unmet(groups, prefer) {
  const g = new Map();
  groups.forEach((list, i) => list.forEach((id) => g.set(id, i)));
  return prefer.filter(([m, ...p]) => !p.some((o) => g.get(o) === g.get(m))).length;
}
// Par fra samme kilde i samme gruppe (0 er "højst én fra hver kilde").
function sourcePairs(groups, sourceOf) {
  let n = 0;
  for (const l of groups) { const c = new Map(); for (const id of l) { const s = sourceOf.get(id); n += c.get(s) || 0; c.set(s, (c.get(s) || 0) + 1); } }
  return n;
}
// Brudte undgåelser (par i samme gruppe), så bytterne ikke køber ønsker med brud.
function avoidPairs(groups, avoid) {
  const g = new Map();
  groups.forEach((list, i) => list.forEach((id) => g.set(id, i)));
  return avoid.filter(([a, b]) => g.get(a) === g.get(b)).length;
}
function improve(groups, prefer, sourceOf, avoid = []) {
  const G = groups.map((l) => l.slice());
  let cur = unmet(G, prefer), src = sourcePairs(G, sourceOf), av = avoidPairs(G, avoid);
  for (let changed = true; changed;) {
    changed = false;
    for (let a = 0; a < G.length && !changed; a++) for (let b = a + 1; b < G.length && !changed; b++)
      for (let i = 0; i < G[a].length && !changed; i++) for (let j = 0; j < G[b].length && !changed; j++) {
        [G[a][i], G[b][j]] = [G[b][j], G[a][i]];
        const v = unmet(G, prefer), s = sourcePairs(G, sourceOf), w = avoidPairs(G, avoid);
        if (v < cur && s <= src && w <= av) { cur = v; src = s; av = w; changed = true; } else [G[a][i], G[b][j]] = [G[b][j], G[a][i]];
      }
  }
  return cur;
}

const sizes = (process.env.HOLD || '30,60,120').split(',').map(Number);
const seeds = Number(process.env.FROE || 3);
const only = process.env.KUN ? new RegExp(process.env.KUN) : null;
for (const n of sizes) {
  const students = makeClass(n);
  const ids = students.map((s) => s._rowId);
  for (const kind of ['venner', 'tilfaeldig']) {
    const prefer = makeWishes(ids, kind);
    const avoid = makeAvoid(ids, prefer, Number(process.env.UNDGAA || 0));
    const homeInput = {
      contractVersion: 2, view: 'home', students, rules: [], columnOrders: {},
      agreements: { together: [], avoid, prefer }, lockedGroups: [],
      size: { mode: 'perGroup', target: 4, adjust: 'plus' },
      topics: TOPICS, matrix: null, budget: appBudget(n), seed: 1,
    };
    const home = await run(homeInput, {});
    const homeGrade = judge(homeInput, home, { samples: 20 });
    const homeBetter = improve(home.groups.map((g) => g.members), prefer, new Map(ids.map((id) => [id, id])), avoid);
    const homeGroups = home.groups.map((g, i) => ({ id: 'Gruppe ' + (i + 1), members: g.members, topic: g.topic }));
    console.log(`\n${n} elever, ${kind}: stamgrupper uden ønske ${homeGrade.prefer.value}${homeBetter < homeGrade.prefer.value ? '→' + homeBetter : ''} (best ${homeGrade.prefer.best}), ${homeGroups.length} stamgrupper, ${avoid.length} undgåelser (brudt ${homeGrade.avoid.value})${homeGrade.failures.length ? ' AFVIGELSE ' + homeGrade.failures.map((f) => f.check).join(',') : ''}`);
    for (const [name, r] of Object.entries(RECIPES)) {
      if (only && !only.test(kind + '/' + name)) continue;
      const sourceOf = new Map();
      homeGroups.forEach((g) => g.members.forEach((id) => sourceOf.set(id, r.source === 'topic' ? g.topic : g.id)));
      const cells = [];
      let ms = 0, notes = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const input = {
          contractVersion: 2, view: 'matrix', students, rules: r.rules, columnOrders: {},
          agreements: { together: [], avoid, prefer: process.env.UDEN ? [] : prefer }, lockedGroups: [], size: r.size, topics: [],
          matrix: { source: r.source, homeGroups }, budget: appBudget(n), seed,
        };
        const t0 = Date.now();
        const answer = await run(input, {});
        ms += Date.now() - t0;
        if (answer.status !== 'ok') { cells.push(answer.status); continue; }
        const grade = judge(input, answer, { samples: 20 });
        if (grade.failures.length) console.log('  AFVIGELSE', name, seed, grade.failures.map((f) => f.check + ' ' + f.text));
        const groups = answer.groups.map((g) => g.members);
        const u = grade.prefer.value;
        notes = answer.messages.filter((m) => m.code === 'prefer-unavoidable').length;
        const b = improve(groups, prefer, sourceOf, avoid);
        const rs = grade.rules.map((q) => (q.met ? '✓' : '✗' + (q.distance == null ? '' : +q.distance.toFixed(2)))).join('');
        cells.push(`${u}${b < u ? '→' + b : ''}${avoid.length ? ' U' + grade.avoid.value : ''} (best ${grade.prefer.best}, kilde ${grade.matrixSources?.value}/${grade.matrixSources?.best})${rs ? ' ' + rs : ''}`);
        if (process.env.BESKEDER && seed === 1) answer.messages.forEach((m) => console.log('    ', m.code, m.text));
      }
      console.log(`  ${name}: ${cells.join(', ')}; noter ${notes}; ${(ms / seeds / 1000).toFixed(1)} s`);
    }
  }
}
