// Elever, der var væk ved timens start og kommer tilbage, når grupperne har
// emner (574. gennemsyn, 22/12 2026). Emnet (niveau 3 i placement.js) står
// over elevens egen gruppe (niveau 7), så en elev kan blive flyttet til en
// gruppe med et andet emne. Måler hvor tit, med findBestGroup kaldt som i
// LatecomerModal, og hvor store grupperne bliver, hvis eleven altid bliver.
//
//   node tools/maal-tilbage-emne.mjs [antal forsøg, standard 40]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { findBestGroup } = await import(R + '/src/js/modules/placement.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
let x = 4711; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const trials = Number(process.argv[2] || 40);
const TOPICS = ['Klima', 'Velfærd', 'Medier', 'EU', 'Ulighed'];
const RULES = [{ type: 'distribute', column: 'Køn' }];
for (const [copies, topicCount] of [[1, 3], [1, 4], [1, 5], [3, 5]]) {
  const rows = Array.from({ length: copies }, (_, c) => cls.rows.map((r, i) => ({ ...r, _rowId: `k${c}-${i}` }))).flat();
  const topics = TOPICS.slice(0, topicCount);
  for (const [away, back] of [[2, 1], [4, 2], [6, 6]]) {
    let returned = 0, moved = 0, movedTopic = 0, days = 0, biggest = 0;
    for (let t = 0; t < trials; t++) {
      const students = rows.map((r) => { const o = { ...r }; delete o.Bemærkning; return o; });
      const a = await run({ contractVersion: 2, view: 'home', students, rules: RULES, columnOrders: {},
        agreements: { together: [], avoid: [] }, lockedGroups: [], size: { mode: 'perGroup', target: 4, adjust: 'plus' },
        topics, matrix: null, budget: { ...appBudget(rows.length), maxAttempts: 20 }, seed: t + 1 }, {});
      const groups = a.groups.map((g) => ({ members: [...g.members], topic: g.topic }));
      const biggestHome = Math.max(...groups.map((g) => g.members.length));
      biggest = Math.max(biggest, biggestHome);
      const ids = rows.map((r) => r._rowId).sort(() => rnd() - 0.5).slice(0, away);
      const all = rows.map((r) => ({ ...r, _excluded: ids.includes(r._rowId) }));
      const chosen = ids.slice(0, back);
      chosen.forEach((id) => { all.find((r) => r._rowId === id)._excluded = false; });
      let any = false;
      for (const id of chosen) {
        const home = groups.find((g) => g.members.includes(id));
        home.members = home.members.filter((m) => m !== id);
        const target = findBestGroup(all.find((r) => r._rowId === id), groups, { idCol: '_rowId', rules: RULES,
          separations: [], classTopics: topics, allStudents: all, togetherComponents: [], maxGroupSize: 5, homeGroup: home, pending: 0, random: rnd });
        target.members.push(id);
        returned++;
        if (target !== home) { moved++; any = true; if (target.topic !== home.topic) movedTopic++; }
      }
      if (any) days++;
    }
    console.log(`${rows.length} elever, ${topicCount} emner, ${away} væk, ${back} kommer:`,
      { kommerTilbage: returned, flyttet: moved, nytEmne: movedTopic, timerMedFlytning: `${days} af ${trials}`, størsteGruppeVedDannelsen: biggest });
  }
}
