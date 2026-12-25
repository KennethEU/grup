// Matrixrunden på store hold, når stamgrupperne er dannet med Opdel (596.).
//
// Opdel giver stamgrupper, hvor alle har samme værdi. En lille værdi giver en
// lille kilde, og ved "Én fra hver" bestemmer den mindste kilde antallet af
// matrixgrupper. Tre slags Opdel: "Hold" (tre lige store hold), "Sprog"
// (Spansk er meget lille) og "Niveau". Emnerne er enten fire almindelige
// eller værdierne i Opdel. Målt med appens budget og dommeren (motor/judge).
// For hver matrixopskrift: størrelser, elever fra samme kilde mod dommerens
// bedste, hvor lige Opdel-værdierne er blandet, og motorens noter (frø 1).
//
//   node tools/maal-matrix-opdel.mjs [størrelser, standard 60,81,120] [frø, standard 3]
//
// Målt 23/12 2026 (60, 81 og 120 elever, frø 1-3): ingen fund. Dommeren fandt
// ingen afvigelser, og antallet fra samme kilde er altid lig dommerens bedste.
// Er emnerne værdierne i Opdel, og er en af dem lille, giver "én fra hvert
// emne" få og store grupper (3 med Spansk af 81: 3 grupper på 27). Motorens
// note siger det før dannelsen, og opskriften tilbyder grupper på 4. Klyng i
// matrixen lader 1 til 5 stå alene, når de fleste med en sjælden værdi står i
// samme stamgruppe. Højst 1,3 s pr. dannelse.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const base = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8')).rows;

const makeClass = (n) => Array.from({ length: n }, (_, i) => {
  const r = { ...base[i % base.length] };
  delete r.Bemærkning;
  return { ...r, Hold: 'ABC'[i % 3], _rowId: 'r' + i };
});
const norm = (v) => String(v ?? '').trim().toLowerCase();
const count = (list) => list.reduce((o, v) => { o[v] = (o[v] || 0) + 1; return o; }, {});

const sizes = (process.argv[2] || '60,81,120').split(',').map(Number);
const seeds = Number(process.argv[3] || 3);
for (const n of sizes) {
  const students = makeClass(n);
  const byId = new Map(students.map((s) => [s._rowId, s]));
  for (const column of ['Hold', 'Sprog', 'Niveau']) {
    const values = Object.keys(count(students.map((s) => norm(s[column])).filter(Boolean)));
    for (const [topicName, topics] of [['emner', ['Klima', 'Energi', 'Migration', 'Demokrati']], ['emner = Opdel', values]]) {
      const home = await run({
        contractVersion: 2, view: 'home', students, columnOrders: {}, lockedGroups: [], topics, matrix: null,
        rules: [{ type: 'aggregate', column }, { type: 'distribute', column: 'Køn' }],
        agreements: { together: [], avoid: [] }, size: { mode: 'perGroup', target: 4, adjust: 'plus' },
        budget: appBudget(n), seed: 1,
      }, {});
      console.log(`\n=== ${n} elever, Opdel ${column} ${JSON.stringify(count(students.map((s) => norm(s[column]))))}, ${topicName}: ${home.status}, ${home.groups?.length} stamgrupper`);
      if (home.status !== 'ok') { console.log(JSON.stringify(home.reason || home.messages)); continue; }
      const homeGroups = home.groups.map((g, i) => ({ id: 'Gruppe ' + (i + 1), members: g.members, topic: g.topic }));
      const perTopic = {};
      homeGroups.forEach((g) => { perTopic[g.topic] = (perTopic[g.topic] || 0) + g.members.length; });
      console.log('  elever pr. emne', JSON.stringify(perTopic), 'størrelser', homeGroups.map((g) => g.members.length).join(' '));
      for (const [name, source, size, rules] of [
        ['én fra hvert emne', 'topic', { mode: 'full' }, []],
        ['én fra hvert emne + Fordel', 'topic', { mode: 'full' }, [{ type: 'distribute', column }]],
        ['én fra hver stamgruppe', 'homeGroup', { mode: 'full' }, []],
        ['grupper på 4, emne', 'topic', { mode: 'perGroup', target: 4, adjust: 'plus' }, []],
        ['grupper på 4, stamgruppe + Fordel', 'homeGroup', { mode: 'perGroup', target: 4, adjust: 'plus' }, [{ type: 'distribute', column }]],
        ['grupper på 4, stamgruppe + Klyng', 'homeGroup', { mode: 'perGroup', target: 4, adjust: 'plus' }, [{ type: 'cluster', column }]],
      ]) {
        let line = '';
        for (let seed = 1; seed <= seeds; seed++) {
          const input = {
            contractVersion: 2, view: 'matrix', students, rules, columnOrders: {}, agreements: { together: [], avoid: [] },
            lockedGroups: [], size, topics: [], matrix: { source, homeGroups }, budget: appBudget(n), seed,
          };
          const t0 = Date.now();
          const a = await run(input, {});
          const ms = Date.now() - t0;
          if (a.status !== 'ok') { line += ` [${a.status} ${JSON.stringify(a.reason || a.messages)}]`; continue; }
          const j = judge(input, a, { samples: 50 });
          if (j.failures.length) console.log('  AFVIGELSE', name, seed, j.failures);
          const met = a.rules.map((r, i) => `${r.met ? 'grøn' : 'rød'}/${j.rules[i].met ? 'grøn' : 'rød'} afstand ${j.rules[i].distance?.toFixed?.(3) ?? '-'}`).join(',');
          line += ` [${ms} ms, ${a.groups.length} grupper ${Math.min(...a.groups.map((g) => g.members.length))}-${Math.max(...a.groups.map((g) => g.members.length))}, kilde ${j.matrixSources?.value}/${j.matrixSources?.best} ${met}]`;
          if (seed === 1) {
            line += ` ${column}: ` + a.groups.slice(0, 6).map((g) => Object.values(count(g.members.map((m) => norm(byId.get(m)[column])))).sort((p, q) => q - p).join('+')).join(' ');
            a.messages.forEach((m) => { line += `\n        ${m.code}: ${m.text}`; });
          }
        }
        console.log(`  ${name}:${line}`);
      }
    }
  }
}
