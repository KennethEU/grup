// Efternølere sat ind fra stamgrupperne, når der også er en matrix (375.
// gennemsyn, 13/12 2026). LatecomerModal placerer dem i en matrixgruppe med
// findBestGroup (`toMatrix`), men uden reparationsrunden. Måler, hvor tit en
// ny elev står alene med sin Klyng-værdi i matrixen, med og uden
// improveClusterPlacements på matrixgrupperne.
//
//   node tools/maal-efternoelere-matrix.mjs [antal forsøg, standard 20]
//
// Målt 13/12 (25 forsøg, 4 til 6 efternølere, ca. 123 nye elever pr. linje):
// Klyng Niveau 2 og 4 alene uden runde (0 og 2 med), Klyng Sprog 0, Klyng
// Karakter 15 og 17 (5 og 8 med), ved 3 og 4 pr. stamgruppe.
// Siden 620. (24/12) er runden settlePlacements(), som vinduet bruger (Klyng,
// størrelserne og Klyng igen). Tallene ovenfor er fra før.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { findBestGroup, aloneInClusterRules, settlePlacements } = await import(R + '/src/js/modules/placement.js');
const { matrixSourceById } = await import(R + '/src/js/modules/matrix.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const rows = cls.rows.map((r, i) => ({ ...r, _rowId: 'k' + i }));
const sr = (r) => { const o = { ...r }; delete o.Bemærkning; return o; };
let x = 777; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const trials = Number(process.argv[2] || 20);
const HOME = [{ type: 'distribute', column: 'Køn' }];
for (const [name, mrules] of Object.entries({ 'klyng-niveau': [{ type: 'cluster', column: 'Niveau' }], 'klyng-sprog': [{ type: 'cluster', column: 'Sprog' }], 'klyng-karakter': [{ type: 'cluster', column: 'Karakter' }] })) {
  for (const per of [3, 4]) {
  let cases = 0, aloneNo = 0, aloneRep = 0, newTotal = 0;
  for (let t = 0; t < trials; t++) {
    const k = 4 + Math.floor(rnd() * 3);
    const ids = rows.map((r) => r._rowId).sort(() => rnd() - 0.5).slice(0, k);
    const present = rows.filter((r) => !ids.includes(r._rowId)).map(sr);
    const h = await run({ contractVersion: 2, view: 'home', students: present, rules: HOME, columnOrders: {},
      agreements: { together: [], avoid: [] }, lockedGroups: [], size: { mode: 'perGroup', target: per, adjust: 'plus' },
      topics: [], matrix: null, budget: appBudget(present.length), seed: t + 1 }, {});
    if (!h.groups) continue;
    const home = h.groups.map((g, i) => ({ name: `Gruppe ${i + 1}`, members: [...g.members] }));
    const m = await run({ contractVersion: 2, view: 'matrix', students: present, rules: mrules, columnOrders: {},
      agreements: { together: [], avoid: [] }, lockedGroups: [], size: { mode: 'full' }, topics: [],
      matrix: { source: 'topic', homeGroups: home.map((g, i) => ({ id: 'S' + (i + 1), members: g.members, topic: g.name })) },
      budget: appBudget(present.length), seed: t + 1 }, {});
    if (!m.groups) continue;
    cases++;
    const all = rows.map((r) => ({ ...r }));
    // Stamgrupperne først (som vinduet): bedste stamgruppe for hver ny
    const hctx = { idCol: '_rowId', rules: HOME, separations: [], classTopics: [], allStudents: all, togetherComponents: [], maxGroupSize: per + 1, random: rnd };
    for (const [ix, sid] of ids.entries()) {
      const s = all.find((r) => r._rowId === sid);
      findBestGroup(s, home, { ...hctx, pending: ids.length - ix - 1 }).members.push(sid);
    }
    const sourceById = matrixSourceById(home, 'topic', null);
    const mctx = { idCol: '_rowId', rules: mrules, separations: [], classTopics: [], allStudents: all, togetherComponents: [], maxGroupSize: null, sourceById, random: rnd };
    for (const rep of [false, true]) {
      const mtx = m.groups.map((g) => ({ members: [...g.members] }));
      const moves = [];
      for (const [ix, sid] of ids.entries()) {
        const s = all.find((r) => r._rowId === sid);
        const g = findBestGroup(s, mtx, { ...mctx, pending: ids.length - ix - 1 });
        g.members.push(sid); moves.push({ student: s, group: g });
      }
      if (rep) settlePlacements(moves, mtx, mctx);
      const n = moves.filter((mv) => aloneInClusterRules(mv.student, mv.group, mctx).length).length;
      if (rep) aloneRep += n; else { aloneNo += n; newTotal += ids.length; }
    }
  }
  console.log(name, `${per} pr. stamgruppe`, { forsøg: cases, nyeElever: newTotal, aleneUdenRunde: aloneNo, aleneMedRunde: aloneRep });
  }
}
