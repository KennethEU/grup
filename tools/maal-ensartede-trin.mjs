// Er "Opfyldt" for Ensartede tomt på en TALkolonne med få trin (584. gennemsyn)?
// Rettet 22/12 2026: hele tal med højst 4 fra laveste til højeste er nu trin, så
// de to linjer nedenfor er ens. Teksten her beskriver det, der blev målt.
//
// Grænsen for "ensartet nok" er varians højst max(1; 0,1·(spænd/2)²)
// (similarityLimit i motor/engine/rules.js). Med tallene 1, 2 og 3 er den størst
// mulige varians netop 1, så enhver gruppe er "ensartet nok". På en RANGERET
// kolonne er grænsen siden 17/12 ét trin (426.). Her dannes samme klasse med
// niveauet skrevet på begge måder, og grupper med både laveste og højeste tælles.
//
//   node tools/maal-ensartede-trin.mjs [frø, standard 3]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const STEPS = { lav: 1, middel: 2, høj: 3 };
const students = cls.rows.map((r, i) => {
  const step = STEPS[r.Niveau.trim().toLowerCase()];
  return { _rowId: `r${i}`, Karakter: r.Karakter, Køn: r.Køn.trim().toLowerCase(), Tal: step ? String(step) : '', Ord: step ? ['Lav', 'Middel', 'Høj'][step - 1] : '' };
});
const stepOf = new Map(students.map((s) => [s._rowId, s.Tal]));
const seeds = Number(process.argv[2] || 3);
const RECIPES = {
  'Ensartede': (c) => [{ type: 'minimizediff', column: c }],
  'Ensartede, Balancér Karakter': (c) => [{ type: 'minimizediff', column: c }, { type: 'balance', column: 'Karakter' }],
  'Fordel Køn, Ensartede': (c) => [{ type: 'distribute', column: 'Køn' }, { type: 'minimizediff', column: c }],
};
for (const [name, rulesFor] of Object.entries(RECIPES)) {
  for (const column of ['Tal', 'Ord']) {
    const out = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const rules = rulesFor(column);
      const answer = await run({
        contractVersion: 2, view: 'home', students, rules, columnOrders: { Ord: ['Lav', 'Middel', 'Høj'] },
        agreements: { together: [], avoid: [] }, lockedGroups: [], topics: [], matrix: null,
        size: { mode: 'perGroup', target: 4, adjust: 'plus' }, seed, budget: appBudget(students.length),
      });
      const both = answer.groups.filter((g) => {
        const v = g.members.map((id) => stepOf.get(id));
        return v.includes('1') && v.includes('3');
      }).length;
      const met = rules.map((_, i) => (answer.rules.find((r) => r.rule === i).met ? 'opfyldt' : 'ikke opfyldt')).join(' og ');
      out.push(`${met}, ${both} af ${answer.groups.length} med både 1 og 3`);
    }
    console.log(`${name} (${column === 'Tal' ? '1, 2, 3' : 'rangeret'}): ${out.join(' | ')}`);
  }
}
process.exit(0);
