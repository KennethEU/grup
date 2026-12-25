// "Skal sammen"-par blandt efternølerne (578. gennemsyn, 22/12 2026).
// Vinduet "Tilføj efternøler" sætter eleverne ind én ad gangen. Er begge i et
// par nye, vælger den første gruppen for dem begge. Ser den første ikke,
// hvem den anden skal undgå, eller hvilket hold (Opdel) den anden er på?
//
// Klassen er testdata/realistisk_klasse.json. Et par og én fri elev er nye.
// Nogle grupper låses. Uden emner, så 576. (emnet over undgåelsen) ikke
// tælles med. Bagefter prøves alle placeringer af de nye elever i de ulåste
// grupper med parret samlet: kunne bruddet være undgået?
//
// Målt 22/12 med 100 forsøg, brud der kunne undgås før og efter: Fordel med 0,
// 2 og 4 låste grupper 42, 32 og 10 mod 0, 0 og 0; Opdel med en tom celle 72,
// 55 og 13 mod 0, 0 og 0.
//
//   node tools/maal-par-efternoelere.mjs [antal forsøg, standard 100] [--gammel]
//
// --gammel sætter eleverne ind som før 578.: valgt rækkefølge, og den første
// ved ikke, at den anden venter.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const placement = await import(R + '/src/js/modules/placement.js');
const { findBestGroup, separationConflictIds, brokenSplitRule } = placement;
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
let x = 4711; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const shuffle = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const old = process.argv.includes('--gammel');
const trials = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) || 100);
const CAP = 5;   // "4 elever, én elev ekstra"

for (const split of [false, true]) for (const locks of [0, 2, 4]) {
  const sum = { forsøg: 0, undgåelseBrudt: 0, opdelBrudt: 0, kunneUndgås: 0, overLoftet: 0, loftetKunneHoldes: 0, parretSkilt: 0 };
  for (let t = 0; t < trials; t++) {
    const rows = cls.rows.map((r, i) => { const o = { ...r, _rowId: `k${i}` }; delete o.Bemærkning; return o; });
    const rules = split ? [{ type: 'aggregate', column: 'Køn' }] : [{ type: 'distribute', column: 'Køn' }];
    const [a, free, b, ...rest] = shuffle(rows.map((r) => r._rowId));
    const byId = new Map(rows.map((r) => [r._rowId, r]));
    // Med Opdel har den ene i parret en tom celle: aftalen er lovlig, men kun
    // den anden ved, hvilket hold parret hører til på.
    // "Andet" står alene i klassen og fik sin egen lille gruppe, som trak alle
    // nye til sig; her tælles eleven med på det ene hold.
    if (split) { rows.forEach((r) => { if (r.Køn === 'Andet') r.Køn = 'Dreng'; }); byId.get(a).Køn = ''; }
    const fresh = [a, free, b];
    // Tre undgåelser for hver i parret, mod nogen der sidder i grupperne.
    const separations = [a, b].flatMap((id) => shuffle(rest).slice(0, 3).map((other) => ({ ids: [id, other] })));
    const res = await run({ contractVersion: 2, view: 'home', students: rows.filter((r) => rest.includes(r._rowId)), rules, columnOrders: {},
      agreements: { together: [], avoid: [] }, lockedGroups: [], size: { mode: 'perGroup', target: 4, adjust: 'plus' },
      topics: [], matrix: null, budget: { ...appBudget(rest.length), maxAttempts: 20 }, seed: t + 1 }, {});
    if (!res.groups) continue;
    sum.forsøg++;
    const groups = res.groups.map((g) => ({ members: [...g.members], topic: null, locked: false }));
    shuffle(groups).slice(0, locks).forEach((g) => { g.locked = true; });
    const ctx = { idCol: '_rowId', rules, separations, classTopics: [], allStudents: rows,
      togetherComponents: [[a, b]], maxGroupSize: CAP, random: rnd };
    const seats = groups.map((g) => ({ ...g, members: [...g.members] }));
    const order = old ? fresh : placement.placementOrder(fresh, groups, ctx.togetherComponents);
    order.forEach((id, i) => {
      const waiting = old ? [] : order.slice(i + 1);
      const target = findBestGroup(byId.get(id), groups, { ...ctx, waiting, pending: order.length - i - 1 });
      target.members.push(id);
    });
    // Pris for en fordeling: brudte undgåelser og elever på det forkerte hold.
    const cost = (list) => {
      let avoid = 0, wrong = 0;
      for (const g of list) for (const id of fresh) {
        if (!g.members.includes(id)) continue;
        avoid += separationConflictIds(byId.get(id), g, ctx).length;
        if (brokenSplitRule(byId.get(id), g, ctx)) wrong++;
      }
      return { avoid, wrong, over: list.filter((g) => g.members.length > CAP).length };
    };
    const now = cost(groups);
    if (now.avoid) sum.undgåelseBrudt++;
    if (now.wrong) sum.opdelBrudt++;
    if (now.over) sum.overLoftet++;
    if (!groups.some((g) => g.members.includes(a) && g.members.includes(b))) sum.parretSkilt++;
    // Alle placeringer: parret samlet i én ulåst gruppe, den frie i en ulåst.
    let better = false, roomy = false;
    seats.forEach((g, i) => seats.forEach((h, j) => {
      if (g.locked || h.locked) return;
      const alt = cost(seats.map((s, k) => ({ ...s, members: [...s.members, ...(k === i ? [a, b] : []), ...(k === j ? [free] : [])] })));
      // Opdel vejer tungest, som i placeringen; derefter undgåelserne.
      if (alt.over <= now.over && (alt.wrong < now.wrong || (alt.wrong === now.wrong && alt.avoid < now.avoid))) better = true;
      if (alt.over < now.over && alt.avoid <= now.avoid && alt.wrong <= now.wrong) roomy = true;
    }));
    if (better) sum.kunneUndgås++;
    if (roomy) sum.loftetKunneHoldes++;
  }
  console.log(`${split ? 'Opdel Køn, én tom celle' : 'Fordel Køn'}, ${locks} låste:`, JSON.stringify(sum));
}
