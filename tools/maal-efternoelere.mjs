// Efternølere og Klyng på testdata/realistisk_klasse.json (371. gennemsyn).
//
// Tager tilfældige fraværssæt på 4 til 6 elever. Motoren danner grupperne
// med de øvrige og appens budget, og de fraværende sættes bagefter ind som
// efternølere med findBestGroup, sådan som LatecomerModal gør (med
// `pending`). Tæller, hvor tit en ny elev står alene med sin Klyng-værdi, og
// om det kunne være undgået med samme spredning i gruppestørrelserne (prøver
// alle placeringer). NB: den prøve ser bort fra emnet, så tallene for
// opskrifterne med emner er for høje.
//
//   node tools/maal-efternoelere.mjs [antal forsøg, standard 20]
//   UDEN_PENDING=1 node tools/maal-efternoelere.mjs    (som før 371.)
//   UDEN_REPARATION=1 node tools/maal-efternoelere.mjs (uden reparationsrunden,
//                                                      settlePlacements)
// Siden 620. (24/12) er runden settlePlacements(), som vinduet bruger (Klyng,
// størrelserne og Klyng igen). Tallene ovenfor er fra før.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { findBestGroup, aloneInClusterRules, settlePlacements } = await import(R + '/src/js/modules/placement.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const rows = cls.rows.map((r, i) => ({ ...r, _rowId: 'k' + i }));
const sr = (r) => { const o = { ...r }; delete o.Bemærkning; return o; };
const TOPICS = ['Klima', 'Energi', 'Migration', 'Demokrati'];
const RECIPES = {
  'klyng-sprog+emner': [{ type: 'cluster', column: 'Sprog' }],
  'klyng-niveau+fordel-koen+emner': [{ type: 'cluster', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }],
  'klyng-niveau+klyng-sprog': [{ type: 'cluster', column: 'Niveau' }, { type: 'cluster', column: 'Sprog' }],
};
let x = 12345; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const trials = Number(process.argv[2] || 20);
for (const [name, rules] of Object.entries(RECIPES)) {
  let over5 = 0, alone = 0, avoidable = 0, cases = 0;
  for (let t = 0; t < trials; t++) {
    const k = 4 + Math.floor(rnd() * 3);
    const ids = rows.map((r) => r._rowId).sort(() => rnd() - 0.5).slice(0, k);
    const present = rows.filter((r) => !ids.includes(r._rowId)).map(sr);
    const topics = name.includes('emner') ? TOPICS : [];
    const a = await run({ contractVersion: 2, view: 'home', students: present, rules, columnOrders: {},
      agreements: { together: [], avoid: [] }, lockedGroups: [], size: { mode: 'perGroup', target: 4, adjust: 'plus' },
      topics, matrix: null, budget: appBudget(present.length), seed: t + 1 }, {});
    if (!a.groups) continue;
    cases++;
    const groups = a.groups.map((g) => ({ members: [...g.members], topic: g.topic }));
    const base = groups.map((g) => [...g.members]);
    const all = rows.map((r) => ({ ...r }));
    const ctx = { idCol: '_rowId', rules, separations: [], classTopics: topics, allStudents: all, togetherComponents: [], maxGroupSize: 5, random: rnd };
    const moves = [];
    for (const [ix, sid] of ids.entries()) {
      const student = all.find((r) => r._rowId === sid);
      const g = findBestGroup(student, groups, { ...ctx, pending: process.env.UDEN_PENDING ? 0 : ids.length - ix - 1 });
      g.members.push(sid);
      moves.push({ student, group: g });
    }
    if (!process.env.UDEN_REPARATION) settlePlacements(moves, groups, ctx);
    { const G = groups.length; const cap = Math.max(5, Math.ceil(rows.length / G)); const sz = groups.map((g) => g.members.length); if (Math.max(...sz) > cap || Math.max(...sz) - Math.min(...sz) > 1 + (cap > 5 ? 0 : 1)) { over5++; console.log('  ujævne størrelser', name, sz.join(','), 'loft', cap); } }
    const countAlone = (gs) => { let n = 0; for (const g of gs) for (const m of g.members) if (aloneInClusterRules(all.find((r) => r._rowId === m), g, { idCol: '_rowId', rules, allStudents: all }).length) n++; return n; };
    const before = countAlone(base.map((m) => ({ members: m })));
    const n = countAlone(groups) - before;
    if (n > 0) {
      alone++;
      // brute force: kan efternølerne sættes, så ingen NY står alene?
      const G = base.length; let found = false; let foundSizes = ''; const appSz = groups.map((g) => g.members.length); const cap = Math.max(...appSz); const appSpread = cap - Math.min(...appSz);
      const rec = (i, gs) => {
        if (found) return;
        if (i === ids.length) { const sz = gs.map((g) => g.members.length); if (Math.max(...sz) - Math.min(...sz) > appSpread) return; if (countAlone(gs) < countAlone(groups)) { found = true; foundSizes = sz.join(','); } return; }
        for (let g = 0; g < G; g++) { if (gs[g].members.length >= cap) continue; gs[g].members.push(ids[i]); rec(i + 1, gs); gs[g].members.pop(); }
      };
      rec(0, base.map((m) => ({ members: [...m] })));
      if (found) { avoidable++; console.log('  undgåeligt:', name, 'fraværende', ids.join(','), 'nye alene', n, 'størrelser', groups.map((g) => g.members.length).join(','), 'før', before, 'muligt', foundSizes); }
    }
  }
  console.log(name, { forsøg: cases, ujævneStørrelser: over5, medNyAlene: alone, kunneUndgås: avoidable });
}
