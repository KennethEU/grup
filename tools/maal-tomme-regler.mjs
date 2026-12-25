// Et stort hold med mange tomme celler og flere regler på én gang (617.
// gennemsyn, 24/12 2026). tools/maal-tomme-celler.mjs måler én regel ad
// gangen; her skal Klyng og Balancér være med samtidig.
//
// Hver kolonne får sine egne tomme celler (andelen vælges, tilfældigt trukket
// med fast frø). Hver opskrift dannes med appens budget og én gang med et
// stort budget (standard 3 gange tiden), og dommeren (motor/judge) bedømmer.
// Alt i det store budget ganges med det samme tal, for arbejdet pr. forsøg er
// maxSeconds / maxAttempts (attemptParams i solve.js): kun flere forsøg giver
// svagere forsøg. Noten bagefter er motorens råd for hver uopfyldt regel.
// "tomme" er det største og det mindst mulige antal tomme i én gruppe pr. kolonne.
//
//   node tools/maal-tomme-regler.mjs [elever, standard 100] [andel tomme, standard 0.4] [dannelser, standard 3] [stort budget, gange, standard 3] [opskrifter, et regulært udtryk]
//
// Hurtigst: en proces pr. opskrift på samme tid (højst halvdelen af kernerne,
// ellers tager de tid fra hinandens budget), fx med udtrykket '^klyng Sprog, bal'.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const base = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8')).rows;

const n = Number(process.argv[2] || 100);
const share = Number(process.argv[3] || 0.4);
const runs = Number(process.argv[4] || 3);
const times = Number(process.argv[5] ?? 3);
const only = process.argv[6] ? new RegExp(process.argv[6]) : null;

let x = 4711; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const COLS = ['Køn', 'Karakter', 'Niveau', 'Sprog'];
const students = Array.from({ length: n }, (_, i) => {
  const out = { _rowId: 'r' + i };
  for (const c of COLS) out[c] = rnd() < (c === 'Køn' ? 0 : share) ? '' : pick(base)[c] ?? '';
  return out;
});

const T = { balancér: 'balance', fordel: 'distribute', klyng: 'cluster', ensartede: 'minimizediff' };
const RECIPES = [
  'klyng Sprog, balancér Karakter',
  'klyng Sprog, fordel Køn, balancér Karakter',
  'fordel Køn, balancér Karakter, balancér Niveau',
  'klyng Sprog, klyng Niveau, balancér Karakter',
];

for (const recipe of RECIPES) {
  if (only && !only.test(recipe)) continue;
  const rules = recipe.split(', ').map((r) => { const [t, column] = r.split(' '); return { type: T[t], column }; });
  for (let k = 0; k < runs + (times ? 1 : 0); k++) {
    const big = k === runs;
    const b = appBudget(n);
    const input = {
      contractVersion: 3, view: 'home', students: students.map((s) => {
        const o = { _rowId: s._rowId }; rules.forEach((r) => { o[r.column] = s[r.column]; }); return o;
      }), rules, columnOrders: { Niveau: ['Lav', 'Middel', 'Høj'] },
      agreements: { together: [], avoid: [] }, lockedGroups: [],
      size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
      budget: big ? { maxSeconds: b.maxSeconds * times, maxAttempts: b.maxAttempts * times, minAttempts: b.maxAttempts * times } : b,
      seed: null,
    };
    for (const c of Object.keys(input.columnOrders)) if (!rules.some((r) => r.column === c && r.type !== 'cluster')) delete input.columnOrders[c];
    const t0 = Date.now();
    const answer = await run(input, {});
    const ms = Date.now() - t0;
    const grade = judge(input, answer, { samples: 20 });
    if (answer.status !== 'ok' || grade.failures.length) console.log('  AFVIGELSE', answer.status, grade.failures);
    const marks = grade.rules.map((r) => (r.met ? 'grøn' : `rød i ${r.groupsMet.filter((m) => m === false).length} gr.`)).join(' | ');
    const goals = grade.precedence.steps.find((q) => q.step === 5)?.value ?? 0;
    const said = answer.messages.filter((m) => m.code === 'rule-not-met').map((m) => `${m.rule}:${m.unavoidable ? 'uundgåelig' : m.likelyBest ? 'nok det bedste' : 'prøv igen'}`).join(' ');
    const byId = new Map(students.map((s) => [s._rowId, s]));
    const blanks = [...new Set(rules.map((r) => r.column))].filter((c) => c !== 'Køn').map((c) => {
      const per = answer.groups.map((g) => g.members.filter((m) => byId.get(m)[c] === '').length);
      const total = per.reduce((a, v) => a + v, 0);
      return `${c} ${Math.max(...per)} (${Math.ceil(total / per.length)})`;
    }).join(', ');
    console.log(`${n} | ${recipe} | ${big ? 'stort' : 'appen'} | ${marks} | mål ${goals.toFixed(2)} | tomme ${blanks} | ${said} | ${answer.stats?.attempts} forsøg, ${(ms / 1000).toFixed(1)} sek.`);
  }
}
