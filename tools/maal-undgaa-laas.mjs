// Undgå hinanden og låste grupper, når efternølere kommer (576. gennemsyn,
// 22/12 2026). Vinduet "Tilføj efternøler" sætter eleverne ind én ad gangen.
// Kan rækkefølgen give en brudt aftale, som en anden fordeling af de samme
// nye elever havde undgået? Beskeden siger så "Der var ingen bedre plads".
//
// Klassen er testdata/realistisk_klasse.json. Nogle elever er væk, når
// motoren danner grupperne (nye), andre bliver meldt væk bagefter og står
// stadig i deres gruppe (tilbage). Læreren låser nogle grupper, og alle
// kommer på én gang. findBestGroup kaldes i samme rækkefølge som i
// LatecomerModal. Til sidst prøves alle placeringer af de NYE elever i de
// ulåste grupper, med de andre stående og ingen gruppe større end appens største.
//
// Målt 22/12 med 100 forsøg pr. linje på grenen fordel-jaevn (main ligger tæt
// på): uden emner og låste grupper brydes stort set intet. Med 3 emner er
// aftalen brudt i 19 af 100 med 10 undgåelser og 2 låste grupper, og alle 19
// kunne undgås: emnet vejer tungere end undgåelsen (niveau 3 og 6 i
// placement.js). Med emnet under undgåelsen (prøvet i en kopi, hvor L_TOPIC
// er flyttet ned under L_AVOID) er det 0 af 100, og forskellen
// mellem emnerne vokser fra 0,21 til 0,40 elev pr. gruppe. Kenneth sagde ja
// 22/12, og nu ligger emnet under undgåelsen. Med 20 undgåelser og 2 låste gik
// brud, der kunne undgås, fra 29 til 2. Med 4 af 6 grupper låst er der få pladser, og
// dér kan rækkefølgen også koste en aftale (2 til 7 af 100 uden emner).
// En elev, der kommer tilbage samtidig med de andre, flyttes aldrig.
//
//   node tools/maal-undgaa-laas.mjs [antal forsøg, standard 100]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { findBestGroup, returningFirst, separationConflictIds } = await import(R + '/src/js/modules/placement.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
let x = 4711; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const shuffle = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const trials = Number(process.argv[2] || 100);
const TOPICS = ['Klima', 'Velfærd', 'Medier'];
const RULES = [{ type: 'distribute', column: 'Køn' }];
const rows = cls.rows.map((r, i) => { const o = { ...r, _rowId: `k${i}` }; delete o.Bemærkning; return o; });

/** Antal brudte aftaler i grupperne. */
const broken = (groups, separations) => groups.reduce((n, g) => n + separations.filter((s) => s.ids.every((id) => g.members.includes(id))).length, 0);

/** Færrest brud, når de nye elever må stå hvor som helst i de ulåste grupper. */
function fewestBroken(groups, fresh, separations, cap) {
  const work = groups.map((g) => ({ ...g, members: g.members.filter((m) => !fresh.includes(m)) }));
  let best = Infinity;
  const place = (i) => {
    const now = broken(work, separations);
    if (now >= best) return;
    if (i === fresh.length) { best = now; return; }
    for (const g of work) {
      if (g.locked || g.members.length >= cap) continue;
      g.members.push(fresh[i]); place(i + 1); g.members.pop();
    }
  };
  place(0);
  return best;
}

for (const topicCount of [0, 3]) for (const pairs of [4, 10, 20]) for (const locks of [0, 2, 4]) {
  const topics = TOPICS.slice(0, topicCount);
  const sum = { forsøg: 0, medBrud: 0, undgåeligt: 0, tilbageFlyttet: 0, flyttetUdenGrund: 0, størsteGruppe: 0, overLoftet: 0, emneForskel: 0 };
  for (let t = 0; t < trials; t++) {
    const order = shuffle(rows.map((r) => r._rowId));
    const fresh = order.slice(0, 3), back = order.slice(3, 5);
    const separations = [];
    // Halvdelen af aftalerne har mindst én af de fem med, så de kan mærkes.
    while (separations.length < pairs) {
      const a = separations.length % 2 ? order[Math.floor(rnd() * 5)] : order[Math.floor(rnd() * order.length)];
      const b = order[Math.floor(rnd() * order.length)];
      if (a !== b && !separations.some((s) => s.ids.includes(a) && s.ids.includes(b))) separations.push({ ids: [a, b] });
    }
    const present = rows.filter((r) => !fresh.includes(r._rowId));
    const inClass = new Set(present.map((r) => r._rowId));
    const a = await run({ contractVersion: 2, view: 'home', students: present, rules: RULES, columnOrders: {},
      agreements: { together: [], avoid: separations.map((s) => s.ids).filter((ids) => ids.every((id) => inClass.has(id))) },
      lockedGroups: [], size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics, matrix: null,
      budget: { ...appBudget(present.length), maxAttempts: 20 }, seed: t + 1 }, {});
    if (!a.groups) continue;
    sum.forsøg++;
    const groups = a.groups.map((g) => ({ members: [...g.members], topic: g.topic, locked: false }));
    shuffle(groups).slice(0, locks).forEach((g) => { g.locked = true; });
    const before = broken(groups, separations);
    for (const id of returningFirst(shuffle([...fresh, ...back]), groups)) {
      const home = groups.find((g) => g.members.includes(id)) || null;
      if (home?.locked) continue;
      if (home) home.members = home.members.filter((m) => m !== id);
      const student = rows.find((r) => r._rowId === id);
      const target = findBestGroup(student, groups, { idCol: '_rowId', rules: RULES, separations, classTopics: topics,
        allStudents: rows, togetherComponents: [], maxGroupSize: 5, homeGroup: home, pending: 0, random: rnd });
      if (home && target !== home) {
        sum.tilbageFlyttet++;
        if (!separationConflictIds(student, home, { idCol: '_rowId', separations }).length) sum.flyttetUdenGrund++;
      }
      target.members.push(id);
    }
    sum.størsteGruppe = Math.max(sum.størsteGruppe, ...groups.map((g) => g.members.length));
    // Opskriftens loft er 5 ("4 elever, én elev ekstra").
    if (groups.some((g) => g.members.length > 5)) sum.overLoftet++;
    if (topicCount) {
      // Elever pr. gruppe i hvert emne: hvor langt er der fra det største til det mindste?
      const per = topics.map((name) => groups.filter((g) => g.topic === name)).filter((list) => list.length)
        .map((list) => list.reduce((n, g) => n + g.members.length, 0) / list.length);
      sum.emneForskel += (Math.max(...per) - Math.min(...per)) / trials;
    }
    const now = broken(groups, separations);
    if (now > before) {
      sum.medBrud++;
      const cap = Math.max(...groups.filter((g) => !g.locked).map((g) => g.members.length));
      if (fewestBroken(groups, fresh, separations, cap) < now) sum.undgåeligt++;
    }
  }
  sum.emneForskel = Number(sum.emneForskel.toFixed(2));
  console.log(`${topicCount} emner, ${pairs} undgåelser, ${locks} låste:`, JSON.stringify(sum));
}
