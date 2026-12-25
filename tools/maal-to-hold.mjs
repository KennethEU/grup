// To hold samlet i én klasse (607. gennemsyn, 23/12 2026).
//
// 56 elever, 28 fra hvert hold, bygget af testdata/realistisk_klasse.json
// (opdigtede navne). Læreren vil blande holdene: Fordel Hold øverst, så
// Fordel Køn og Balancér Karakter, grupper på 4. Målt med appens budget
// (appBudget) og ét stort budget, og dømt af dommeren (motor/judge).
// ✓ er opfyldt, ✗ med afstanden bagefter, i reglernes rækkefølge.
//
// Målt 23/12 kl. 15: frø 1 til 4 med appens budget (0,9 sek.) og 1 til 3 med
// det store (9,5 sek.) giver alle ✓ ✗0 ✓. Afstand 0 er så jævnt, som klassen
// tillader (Køn går ikke helt op), så motoren giver ikke efter.
//
//   node tools/maal-to-hold.mjs [app|stor] [frø]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));

const [kind = 'app', seed = '1'] = process.argv.slice(2);
const students = Array.from({ length: 56 }, (_, i) => {
  // Hold b læser rækkerne forskudt og med en anden karakter, så det ikke er en kopi.
  const row = { ...cls.rows[(i < 28 ? i : i * 5 + 3) % cls.rows.length] };
  delete row.Bemærkning;
  if (i >= 28) row.Karakter = cls.rows[(i * 7) % cls.rows.length].Karakter;
  return { ...row, Hold: i < 28 ? '2a' : '2b', _rowId: 'r' + i };
});
const input = {
  contractVersion: 2, view: 'home', students, columnOrders: {},
  rules: [{ type: 'distribute', column: 'Hold' }, { type: 'distribute', column: 'Køn' }, { type: 'balance', column: 'Karakter' }],
  agreements: { together: [], avoid: [], prefer: [] }, lockedGroups: [],
  size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
  budget: kind === 'stor' ? { maxSeconds: 45, maxAttempts: 200, minAttempts: 50 } : appBudget(56),
  seed: Number(seed),
};
const t0 = Date.now();
const answer = await run(input, {});
const grade = judge(input, answer, { samples: 20 });
const marks = grade.rules.map((r) => (r.met ? '✓' : '✗' + (r.distance == null ? '' : +r.distance.toFixed(3)))).join(' ');
console.log(`${kind} frø ${seed}: ${answer.status} ${marks} (${((Date.now() - t0) / 1000).toFixed(1)} s)${grade.failures.length ? ' AFVIGELSE ' + JSON.stringify(grade.failures) : ''}`);
