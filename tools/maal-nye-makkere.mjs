// Guidens opskrift 5, "Nye makkere hver gang", målt over UGER uger (652. gennemsyn, 25/12 2026). Hver uge dannes nye grupper med én regel
// pr. tidligere uge, og gengangerne (par, der har været sammen før) tælles.
//
//   node tools/maal-nye-makkere.mjs
//   HOLD=28 STR=4 UGER=6 FROE=5 KUN=fordel node tools/maal-nye-makkere.mjs
//
// Pr. uge: gengangere fra sidste uge / fra alle tidligere uger, snit over frø.
// Kør varianterne side om side med KUN, én proces hver, så tager det ca. 1 minut.
//
// Målt 25/12 (28 elever, 2 væk, grupper på 4; gengangere fra sidste uge):
// Fordel på alle uger med den nyeste nederst (sådan lander en ny regel) giver
// 0 til og med 5. uge, men 3 i 6. og 7 i 7. uge. Med Køn og Karakter øverst er
// det 7 og 18, altså værre end tilfældigt (4 til 7): de samme mål giver de
// samme grupper igen. Med den nyeste øverst er det 0 i alle uger. Med de 3
// seneste uger er det 0 i 8 uger, også med Køn og Karakter øverst. Par fra de
// tre seneste uger: 0 med ugerne øverst, men 0 til 4 med Køn og Karakter øverst. Grupper på
// 3: 0. Grupper på 5 (én på 6 i 5 grupper) 1 og 30 elever med grupper på 6
// ca. 10, for flere i en gruppe, end der er grupper, må mødes igen.
//
// Fast frø giver højst 20 forsøg. Appen kører uden frø og leder videre, så
// længe det bliver bedre (inden for 10 sek.), så lærerens tal kan være bedre.
// UDEN_FROE=1 måler som appen, men kun på en maskine uden anden last. Det er
// IKKE gjort endnu (25/12 var maskinen for presset).
//
// "tilfældigt" er uden regler. Den nyeste uge står øverst eller nederst.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const base = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8')).rows;
const N = Number(process.env.HOLD || 28), STR = Number(process.env.STR || 4);
const WEEKS = Number(process.env.UGER || 6), SEEDS = Number(process.env.FROE || 5);
const AWAY = Number(process.env.VAEK || 2);
const only = process.env.KUN ? new RegExp(process.env.KUN) : null;
const goals = [{ type: 'distribute', column: 'Køn' }, { type: 'balance', column: 'Karakter' }];
const newestFirst = (type) => (w) => Array.from({ length: w }, (_, i) => ({ type, column: `Uge ${w - 1 - i}` }));
const newestLast = (type) => (w) => newestFirst(type)(w).reverse();
const VARIANTS = {
  'tilfældigt': () => [],
  'fordel, kun sidste uge': (w) => newestFirst('distribute')(w).slice(0, 1),
  'fordel, nyeste øverst': newestFirst('distribute'),
  'fordel, nyeste nederst': newestLast('distribute'),
  'køn+karakter, så fordel nyeste øverst': (w) => [...goals, ...newestFirst('distribute')(w)],
  'køn+karakter, så fordel nyeste nederst': (w) => [...goals, ...newestLast('distribute')(w)],
  'fordel nyeste øverst, så køn+karakter': (w) => [...newestFirst('distribute')(w), ...goals],
  '3 seneste uger, så køn+karakter': (w) => [...newestFirst('distribute')(w).slice(0, 3), ...goals],
  '4 seneste uger, så køn+karakter': (w) => [...newestFirst('distribute')(w).slice(0, 4), ...goals],
  '4 seneste uger, nyeste nederst, så køn+karakter': (w) => [...newestFirst('distribute')(w).slice(0, 4).reverse(), ...goals],
  'køn+karakter, så 3 seneste uger': (w) => [...goals, ...newestFirst('distribute')(w).slice(0, 3)],
};
const pairs = (g) => g.flatMap((a, i) => g.slice(i + 1).map((b) => [a, b].sort().join('|')));
for (const [name, rulesFor] of Object.entries(VARIANTS)) {
  if (only && !only.test(name)) continue;
  const last = Array(WEEKS).fill(0), all = Array(WEEKS).fill(0), triples = Array(WEEKS).fill(0), recent = Array(WEEKS).fill(0);
  let slowest = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const rows = Array.from({ length: N }, (_, i) => ({ ...base[i % base.length], _rowId: 'r' + i }));
    const history = [];
    for (let w = 0; w < WEEKS; w++) {
      const away = new Set(Array.from({ length: AWAY }, (_, i) => 'r' + ((w * AWAY + i + seed) % N)));
      const students = rows.filter((r) => !away.has(r._rowId));
      const input = {
        contractVersion: 2, view: 'home', students, rules: rulesFor(w), columnOrders: {},
        agreements: { together: [], avoid: [] }, lockedGroups: [],
        size: { mode: 'perGroup', target: STR, adjust: 'plus' },
        topics: [], matrix: null, budget: appBudget(students.length), seed: process.env.UDEN_FROE ? null : seed * 100 + w,
      };
      const t0 = Date.now();
      const answer = await run(input, {});
      slowest = Math.max(slowest, Date.now() - t0);
      if (answer.status !== 'ok') { console.log('AFVIGELSE', name, seed, w, answer.status, JSON.stringify(answer.messages)); break; }
      const groups = answer.groups.map((g) => g.members.map((m) => String(m?.id ?? m)));
      const now = groups.flatMap(pairs);
      const before = new Set(history.flat());
      last[w] += now.filter((p) => history.at(-1)?.includes(p)).length;
      const near = new Set(history.slice(-3).flat());
      recent[w] += now.filter((p) => near.has(p)).length;
      all[w] += now.filter((p) => before.has(p)).length;
      if (w) triples[w] += groups.filter((g) => {
        const c = {}; for (const id of g) { const v = rows.find((r) => r._rowId === id)[`Uge ${w - 1}`]; if (v) c[v] = (c[v] || 0) + 1; }
        return Object.values(c).some((k) => k > 2);
      }).length;
      history.push(now);
      for (const r of rows) r[`Uge ${w}`] = '';
      groups.forEach((g, i) => g.forEach((id) => { rows.find((r) => r._rowId === id)[`Uge ${w}`] = `Gruppe ${i + 1}`; }));
    }
  }
  const f = (a) => a.slice(1).map((v) => (v / SEEDS).toFixed(1).padStart(5)).join('');
  console.log(`${name.padEnd(48)} sidste uge ${f(last)}   3 seneste ${f(recent)}   alle uger ${f(all)}   tre fra samme ${f(triples)}   (længst ${(slowest / 1000).toFixed(1)} sek.)`);
}
