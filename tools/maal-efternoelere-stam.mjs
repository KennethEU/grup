// Flere efternølere på én gang i stamgrupperne (620. gennemsyn, 24/12 2026).
// Motoren danner grupperne uden 3 til 5 fraværende, og de sættes ind som i
// "Tilføj efternøler". Alle placeringer prøves bagefter: kunne størrelserne,
// emnerne eller Fordel og Balancér være bedre uden flere brud?
//
//   node tools/maal-efternoelere-stam.mjs [antal, standard 60] [opskrift, fx '^adskil']
//   K=4,5 …                 kun så mange nye på én gang
//   UDEN_STOERRELSER=1 …    kun Klyng-runden (som før 620.)
//
// Kør opskrifterne hver for sig samtidig (hver tager under et minut).
// Målt 24/12 (100 forsøg, 3 pr. gruppe, 4 til 5 nye): med Adskil kunne 10 til 21
// være jævnere uden runden, 0 med. "undgåeligt brud" er 0 til 3 for
// adskil+undgaa, både med og uden: en elev med en advarsel flyttes ikke.
// Med Adskil ligger Fordel ca. 1 % og Balancér 4 til 5 % fra den bedste
// placering med samme størrelser; størrelsen vejer over de to regler.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const P = await import(R + '/src/js/modules/placement.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const EVEN = !process.env.UDEN_STOERRELSER;
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const rows = cls.rows.map((r, i) => ({ ...r, _rowId: 'k' + i, Fokus: i % 4 === 0 ? 'Ja' : '' , Hold: i%2? 'A':'B'}));
let x = 4242; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const T = Number(process.argv[2] || 60);
const TOP = ['Klima', 'Energi', 'Migration', 'Demokrati'];
const SET = {
  ingen: {}, fordel: { rules: [{ type: 'distribute', column: 'Køn' }] },
  undgaa: { sep: 8 }, adskil: { rules: [{ type: 'separate', column: 'Fokus', values: ["Ja"] }] },
  'adskil+undgaa': { sep: 8, rules: [{ type: 'separate', column: 'Fokus', values: ["Ja"] }] },
  opdel: { rules: [{ type: 'aggregate', column: 'Hold' }] },
  'opdel+undgaa': { sep: 8, rules: [{ type: 'aggregate', column: 'Hold' }] },
  'adskil+fordel': { rules: [{ type: 'separate', column: 'Fokus', values: ["Ja"] }, { type: 'distribute', column: 'Køn' }] },
  'undgaa+fordel': { sep: 8, rules: [{ type: 'distribute', column: 'Køn' }] },
  'adskil+balancer': { rules: [{ type: 'separate', column: 'Fokus', values: ["Ja"] }, { type: 'balance', column: 'Karakter' }] },
  emner: { topics: TOP }, 'emner+undgaa': { topics: TOP, sep: 8 },
  'emner+adskil': { topics: TOP, rules: [{ type: 'separate', column: 'Fokus', values: ["Ja"] }] },
  klyng: { rules: [{ type: 'cluster', column: 'Niveau' }] }, 'klyng+undgaa': { sep: 8, rules: [{ type: 'cluster', column: 'Niveau' }] },
};
const mark = r => (/^-?\d+$/.test(String(r.Karakter)) ? Number(r.Karakter) : null);
const MARKS = rows.map(mark).filter(z => z !== null);
const MEAN = MARKS.reduce((a, b) => a + b, 0) / MARKS.length;
const BOYS = rows.filter(r => String(r['Køn']).trim().toLowerCase() === 'dreng').length / rows.length;
const val = v => String(v ?? '').trim().toLowerCase();
const only = process.argv[3];
for (const [name, s] of Object.entries(SET)) { if (only && !name.match(only)) continue;
 for (const target of [3, 4]) for (const k of (process.env.K ? process.env.K.split(",").map(Number) : [2, 3, 4])) {
  let n = 0, uneven = 0, viol = 0, alSum = 0, tsSum = 0, vSum = 0, softSum = 0, softBest = 0, violAvoid = 0, topicAvoid = 0; const ex = [];
  for (let t = 0; t < T; t++) {
    const rules = s.rules || [], topics = s.topics || [];
    const sh = rows.map(r => r._rowId).sort(() => rnd() - .5);
    const ids = sh.slice(0, k);
    const seps = []; for (let i = 0; i < (s.sep || 0); i++) { const a = Math.floor(rnd() * 27), b = Math.floor(rnd() * 27); if (a !== b) seps.push({ a: 'k' + a, b: 'k' + b }); }
    const present = rows.filter(r => !ids.includes(r._rowId));
    const here = new Set(present.map(r => r._rowId));
    const avoid = seps.filter(p => here.has(p.a) && here.has(p.b)).map(p => [p.a, p.b]);
    const a = await run({ contractVersion: 2, view: 'home', students: present.map(r => { const o = { ...r }; delete o.Bemærkning; return o; }), rules, columnOrders: {}, agreements: { together: [], avoid }, lockedGroups: [], size: { mode: 'perGroup', target, adjust: 'plus' }, topics, matrix: null, budget: appBudget(present.length), seed: t + 1 }, {});
    if (!a.groups) { if (t === 0) console.log(name, 'motor:', JSON.stringify(a).slice(0, 300)); continue; }
    n++;
    const groups = a.groups.map((g, i) => ({ name: 'Gruppe ' + (i + 1), members: [...g.members], topic: g.topic }));
    const base = groups.map(g => [...g.members]);
    const by = new Map(rows.map(r => [r._rowId, r]));
    const ctx = { idCol: '_rowId', rules, separations: seps.map(p => ({ ids: [p.a, p.b] })), classTopics: topics, allStudents: rows, togetherComponents: [], maxGroupSize: target + 1, random: rnd };
    const moves = [], named = new Set();
    ids.forEach((id, i) => { const student = by.get(id); const c = { ...ctx, pending: k - i - 1, waiting: ids.slice(i + 1) };
      const g = P.findBestGroup(student, groups, c); const con = [...P.separationConflictIds(student, g, c), ...P.brokenSeparateRules(student, g, c).flatMap(b => b.ids)]; const sp = P.brokenSplitRule(student, g, c);
      g.members.push(id); con.forEach(q => named.add(String(q))); if (sp) sp.ids.forEach(q => named.add(q));
      moves.push({ student, group: g, free: !con.length && !sp }); });
    const free = moves.filter(m => m.free && !named.has(m.student._rowId));
    if (free.length) { if (EVEN) P.settlePlacements(free, groups, ctx); else P.improveClusterPlacements(free, groups, ctx); }
    // måling
    const tix = groups.map(g => topics.indexOf(g.topic));
    const measure = gs => {
      let v = 0, al = 0, soft = 0;
      for (const m of gs) { const set = new Set(m);
        for (const p of seps) if (set.has(p.a) && set.has(p.b)) v++;
        for (const r of rules) { if (r.type === 'separate') { const c = m.filter(i => val(by.get(i)[r.column])).length; v += c * (c - 1) / 2; }
          // Fordel: afvigelsen fra den retfærdige andel af drenge. Balancér: fra klassens snit.
          if (r.type === 'distribute') soft += Math.abs(m.filter(i => val(by.get(i)[r.column]) === 'dreng').length - m.length * BOYS);
          if (r.type === 'balance') { const q = m.map(i => mark(by.get(i))).filter(z => z !== null); if (q.length) soft += Math.abs(q.reduce((a, b) => a + b, 0) / q.length - MEAN); }
          if (r.type === 'aggregate') v += 100 * (new Set(m.map(i => val(by.get(i)[r.column])).filter(Boolean)).size > 1 ? 1 : 0);
          if (r.type === 'cluster') { const c = {}; m.forEach(i => { const q = val(by.get(i)[r.column]); if (q) c[q] = (c[q] || 0) + 1; }); al += Object.values(c).filter(q => q === 1).length; } } }
      const sz = gs.map(m => m.length); let ts = 0;
      if (topics.length) { const av = topics.map((_, i) => { const w = gs.filter((_, j) => tix[j] === i); return w.length ? w.reduce((q, m) => q + m.length, 0) / w.length : null; }).filter(q => q !== null); ts = Math.max(...av) - Math.min(...av); }
      return { v, soft, ts: Math.round(ts * 1000) / 1000, al, sp: Math.max(...sz) - Math.min(...sz), sq: sz.reduce((q, z) => q + z * z, 0) };
    };
    const app = measure(groups.map(g => g.members));
    if (app.v) viol++; alSum += app.al; tsSum += app.ts; vSum += app.v;
    let bv = false, bt = false, bs = null, best = app.soft;
    const gs = base.map(m => [...m]);
    const rec = i => { if (i === k) { const q = measure(gs);
        if (q.v < app.v) bv = true;
        if (q.v <= app.v && q.ts <= app.ts && q.al <= app.al && q.sq <= app.sq && q.soft < best) best = q.soft;
        if (q.v <= app.v && q.ts < app.ts - .001) bt = true;
        if (q.v <= app.v && q.ts <= app.ts && q.al <= app.al && q.sp < app.sp && (!bs || q.sp < bs.sp)) bs = { ...q, sz: gs.map(m => m.length).join('') }; return; }
      for (const m of gs) { m.push(ids[i]); rec(i + 1); m.pop(); } };
    rec(0); softSum += app.soft; softBest += best;
    if (bv) violAvoid++; if (bt) topicAvoid++;
    if (bs && app.sp >= 2) { uneven++; if (ex.length < 1) ex.push(groups.map((g, i) => (tix[i] >= 0 ? topics[tix[i]][0] : '') + g.members.length).join(' ') + ' kan ' + bs.sz); }
  }
  console.log(name.padEnd(16), 'pr. gruppe', target, 'nye', k, `| n ${n} brud ${viol} undgåeligt brud ${violAvoid} | emne kan jævnes ${topicAvoid} | størrelse kan jævnes ${uneven} | alene ${alSum} brudsum ${vSum} emneforskel ${tsSum.toFixed(2)} | Fordel/Balancér ${softSum.toFixed(1)}, bedst muligt ${softBest.toFixed(1)}`, ex.join(''));
 } }
