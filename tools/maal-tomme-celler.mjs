// Elever med tom celle under Balancér og Ensartede, målt med appens budget
// (474. gennemsyn, 17/12 2026).
//
// Motoren siger "… placeres frit" om elever uden tal (tom celle, eller en
// værdi uden for rangeringen som "Andet"). Her måles, om de faktisk står
// spredt, eller om reglen trækker dem sammen i samme gruppe.
// Holdene er de samme som i tools/maal-saml-adskil.mjs; hver sjette elev får
// en tom celle i reglens kolonne. Grupper på 4, seed: null og appBudget(n),
// som appen sender. "Ingen regler" er nulpunktet.
//
// Hver linje viser, hvordan de tomme fordelte sig: "3+1+1" betyder, at tre
// af dem stod i én gruppe og to stod alene i hver sin. Tallet efter er, hvor
// mange dannelser der endte sådan. "maks" er gennemsnittet af det største
// antal tomme i én gruppe.
//
//   node tools/maal-tomme-celler.mjs [størrelser, standard 28,60,120] [dannelser, standard 6] [opskrifter, et regulært udtryk]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const base = cls.rows.map((r) => { const o = { ...r }; delete o.Bemærkning; return o; });

let x = 777; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
function makeClass(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = { ...base[i % base.length] };
    if (i >= base.length) {
      b.Navn = b.Navn + ' ' + Math.floor(i / base.length);
      if (rnd() < 0.4) b.Niveau = pick(['Lav', 'Middel', 'Høj']);
      if (rnd() < 0.3) b.Køn = pick(['Pige', 'Dreng']);
    }
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out;
}

const RECIPES = {
  'ingen regler (Karakter)': { column: 'Karakter', rules: [] },
  'Balancér Karakter': { column: 'Karakter', rules: [{ type: 'balance', column: 'Karakter' }] },
  'Balancér Niveau': { column: 'Niveau', rules: [{ type: 'balance', column: 'Niveau' }] },
  'Ensartede Karakter': { column: 'Karakter', rules: [{ type: 'minimizediff', column: 'Karakter' }] },
  'Balancér Niveau + Fordel Køn': { column: 'Niveau', rules: [{ type: 'balance', column: 'Niveau' }, { type: 'distribute', column: 'Køn' }] },
  // 476.: Fordel, Klyng og Saml på tekst, hvor den tomme celle er i reglens kolonne.
  'ingen regler (Køn)': { column: 'Køn', rules: [] },
  'Fordel Køn': { column: 'Køn', rules: [{ type: 'distribute', column: 'Køn' }] },
  'Fordel Sprog': { column: 'Sprog', rules: [{ type: 'distribute', column: 'Sprog' }] },
  'Klyng Sprog': { column: 'Sprog', rules: [{ type: 'cluster', column: 'Sprog' }] },
  'Klyng Niveau': { column: 'Niveau', rules: [{ type: 'cluster', column: 'Niveau' }] },
  'Saml Sprog': { column: 'Sprog', rules: [{ type: 'group_sort', column: 'Sprog' }] },
};
const only = process.argv[4] ? new RegExp(process.argv[4]) : null;

const sizes = (process.argv[2] || '28,60,120').split(',').map(Number);
const runs = Number(process.argv[3] || 6);
for (const n of sizes) {
  for (const [name, { column, rules }] of Object.entries(RECIPES)) {
    if (only && !only.test(name)) continue;
    const students = makeClass(n).map((s, i) => (i % 6 === 5 ? { ...s, [column]: '' } : s));
    const blanks = new Set(students.filter((s) => s[column] === '').map((s) => s._rowId));
    const hist = {};
    let maxSum = 0;
    let ms = 0;
    for (let k = 0; k < runs; k++) {
      const t0 = Date.now();
      const answer = await run({
        contractVersion: 2, view: 'home', students, rules, columnOrders: { Niveau: ['Lav', 'Middel', 'Høj'] },
        agreements: { together: [], avoid: [] }, lockedGroups: [],
        size: { mode: 'perGroup', target: 4, adjust: 'plus' }, topics: [], matrix: null,
        budget: appBudget(n), seed: null,
      });
      ms = Math.max(ms, Date.now() - t0);
      const per = answer.groups.map((g) => g.members.filter((m) => blanks.has(m)).length).filter((c) => c > 0);
      per.sort((a, b) => b - a);
      maxSum += per[0] || 0;
      const key = per.join('+');
      hist[key] = (hist[key] || 0) + 1;
    }
    const shown = Object.entries(hist).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k}: ${c}`).join(', ');
    console.log(`${n} elever, ${blanks.size} tomme | ${name.padEnd(30)} | maks ${(maxSum / runs).toFixed(1)} | ${shown} | højst ${(ms / 1000).toFixed(1)} sek.`);
  }
}
