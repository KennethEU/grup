// Ensartede målt mod det eksakt bedste, med appens budget (531. gennemsyn).
//
// Dommeren har intet "bedst mulige" for Ensartede (best: null), så ingen måling
// har før sagt, hvor tæt motoren kommer. Her regnes det bedste selv: Ensartede er
// summen af gruppernes varians, og på én talakse er de bedste grupper sammen-
// hængende stykker af den sorterede liste. En dynamisk programmering prøver alle
// rækkefølger af de gruppestørrelser, motoren valgte, og finder den mindste sum.
//
// Med Fordel Køn er det bedste uden Fordel kun en nedre grænse. Derfor prøves
// også alle bytter af to elever med samme køn mellem to grupper (Fordel bliver
// stående): sænker ét bytte summen, har motoren ladet noget ligge.
// Målt 20/12 kl. 5 (531.): alene rammer motoren det bedste hver gang (24 til 120
// elever); med Fordel Køn står Fordel på det bedst mulige, og intet bytte hjælper.
// Målt 20/12 kl. 7 (533.) med emner og aftaler (n/10 Skal sammen og n/10 Undgå):
// emner alene rammer det bedste. Aftaler løfter summen meget (24 elever: 13,3 mod
// 1,7), men det er parrene selv: et Skal sammen-par med Snit-forskel d giver
// mindst d²/10 i en gruppe på højst 5, og den grænse plus resten af klassen ligger
// under 2 fra motoren (120 elever: 21,9 mod cirka 21,3). Intet bytte af en elev
// eller et helt par hjælper, og noten siger "nok det bedste, denne klasse tillader".
//
// Holdet bygges ud fra testdata/realistisk_klasse.json (navnene er opdigtede).
// Kopierne får et tal bag navnet og et lidt andet Snit, og den ene elev uden
// Snit får et, så alle tæller med (ellers passer målestokken ikke).
//
//   node tools/maal-ensartede.mjs [størrelser, standard 24,30,60,120] [frø, standard 3]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const base = cls.rows.map((r) => { const o = { ...r }; delete o.Bemærkning; return o; });

let x = 4242; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const num = (s) => Number(String(s).replace(',', '.'));
const fmt = (v) => v.toFixed(1).replace('.', ',');
function makeClass(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = { ...base[i % base.length] };
    if (b.Snit === '') b.Snit = '6,0';
    // Testklassen har bevidst "dreng" og "Pige " (med mellemrum); appen retter
    // dem, før motoren får dem, så det gør vi også her.
    b.Køn = b.Køn.trim(); b.Køn = b.Køn[0].toUpperCase() + b.Køn.slice(1);
    if (i >= base.length) {
      b.Navn = b.Navn + ' ' + Math.floor(i / base.length);
      b.Snit = fmt(Math.min(12, Math.max(0, num(b.Snit) + (rnd() - 0.5) * 2)));
    }
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out;
}

const variance = (a) => {
  const m = a.reduce((s, v) => s + v, 0) / a.length;
  return a.reduce((s, v) => s + (v - m) * (v - m), 0) / a.length;
};

// Det bedste: sorterede værdier delt i sammenhængende stykker med netop de
// gruppestørrelser, motoren brugte (i enhver rækkefølge). Tilstanden er, hvor
// mange grupper af hver størrelse der er brugt.
function bestSum(values, sizes) {
  const v = [...values].sort((a, b) => a - b);
  const kinds = [...new Set(sizes)].sort((a, b) => a - b);
  const need = kinds.map((k) => sizes.filter((s) => s === k).length);
  const memo = new Map();
  function go(used) {
    const key = used.join(',');
    if (memo.has(key)) return memo.get(key);
    const start = used.reduce((s, c, i) => s + c * kinds[i], 0);
    if (start === v.length) return 0;
    let best = Infinity;
    for (let i = 0; i < kinds.length; i++) {
      if (used[i] >= need[i]) continue;
      const part = v.slice(start, start + kinds[i]);
      const next = [...used]; next[i]++;
      best = Math.min(best, variance(part) + go(next));
    }
    memo.set(key, best);
    return best;
  }
  return go(need.map(() => 0));
}

const RECIPES = {
  'ensartede-snit': [{ type: 'minimizediff', column: 'Snit' }],
  'ensartede-snit+fordel-koen': [{ type: 'minimizediff', column: 'Snit' }, { type: 'distribute', column: 'Køn' }],
  'fordel-koen+ensartede-snit': [{ type: 'distribute', column: 'Køn' }, { type: 'minimizediff', column: 'Snit' }],
  // 533.: samme regel med emner og aftaler (som i maal-fordel-klyng.mjs).
  'ensartede-snit+emner': [{ type: 'minimizediff', column: 'Snit' }],
  'ensartede-snit+aftaler': [{ type: 'minimizediff', column: 'Snit' }],
  'fordel-koen+ensartede-snit+emner+aftaler': [{ type: 'distribute', column: 'Køn' }, { type: 'minimizediff', column: 'Snit' }],
};
const TOPICS = ['Klima', 'Energi', 'Migration', 'Demokrati'];

const sizesArg = (process.argv[2] || '24,30,60,120').split(',').map(Number);
const seeds = Number(process.argv[3] || 3);
for (const n of sizesArg) {
  const students = makeClass(n);
  const snit = new Map(students.map((s) => [s._rowId, num(s.Snit)]));
  const ids = students.map((s) => s._rowId);
  for (const [name, rules] of Object.entries(RECIPES)) {
    // Aftaler: n/10 par "Skal sammen" og n/10 par "Undgå", spredt over holdet.
    const together = [], avoid = [];
    if (name.includes('aftaler')) {
      for (let k = 0; k < Math.floor(n / 10); k++) {
        together.push([ids[(k * 7) % n], ids[(k * 7 + 3) % n]]);
        avoid.push([ids[(k * 11 + 1) % n], ids[(k * 11 + 5) % n]]);
      }
    }
    const paired = new Set(together.flat());
    const fordel = rules.some((r) => r.type === 'distribute');
    const k = rules.findIndex((r) => r.type === 'minimizediff');
    const rows = [];
    let ms = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const input = {
        contractVersion: 2, view: 'home', students, rules, columnOrders: {},
        agreements: { together, avoid }, lockedGroups: [],
        size: { mode: 'perGroup', target: 4, adjust: 'plus' },
        topics: name.includes('emner') ? TOPICS : [], matrix: null, budget: appBudget(n), seed,
      };
      const t0 = Date.now();
      const answer = await run(input, {});
      ms += Date.now() - t0;
      const grade = judge(input, answer, { samples: 20 });
      if (answer.status !== 'ok' || grade.failures.length) console.log('  AFVIGELSE', name, n, seed, answer.status, grade.failures);
      const groups = answer.groups.map((g) => g.members || g.students || g);
      const got = groups.reduce((s, g) => s + variance(g.map((id) => snit.get(id))), 0);
      const best = bestSum([...snit.values()], groups.map((g) => g.length));
      // Bytter af to elever med samme køn: hvor meget lavere kan summen komme?
      const v = (g) => variance(g.map((id) => snit.get(id)));
      const gs = groups.map((g) => [...g]);
      const kon = new Map(students.map((s) => [s._rowId, s.Køn]));
      // Bytter mellem to grupper: en enkelt elev eller et helt Skal sammen-par
      // ad gangen (lige mange hver vej). Fordel bliver stående (samme køn hver
      // vej), og intet Undgå-par må ende i samme gruppe.
      const partner = new Map();
      for (const [u, w] of together) { partner.set(u, w); partner.set(w, u); }
      const units = (g) => {
        const seen = new Set(), out = [];
        for (const id of g) {
          if (seen.has(id)) continue;
          const w = partner.get(id);
          if (w && g.includes(w)) { out.push([id, w]); seen.add(w); }
          else if (!w) out.push([id]);
          seen.add(id);
        }
        return out;
      };
      const kinds = (u) => u.map((id) => kon.get(id)).sort().join();
      const ok = (g) => !avoid.some(([u, w]) => g.includes(u) && g.includes(w));
      let better = true;
      while (better) {
        better = false;
        for (let a = 0; a < gs.length; a++) for (let b = a + 1; b < gs.length; b++) {
          for (const ua of units(gs[a])) for (const ub of units(gs[b])) {
            if (ua.length !== ub.length) continue;
            if (fordel && kinds(ua) !== kinds(ub)) continue;
            const na = gs[a].filter((id) => !ua.includes(id)).concat(ub);
            const nb = gs[b].filter((id) => !ub.includes(id)).concat(ua);
            if (!ok(na) || !ok(nb)) continue;
            if (v(na) + v(nb) < v(gs[a]) + v(gs[b]) - 1e-9) { gs[a] = na; gs[b] = nb; better = true; break; }
          }
        }
      }
      const swapped = gs.reduce((s, g) => s + v(g), 0);
      const r = grade.rules[k];
      const claim = answer.rules.find((q) => q.rule === k);
      rows.push(`${got.toFixed(2)}/${best.toFixed(2)}, bytter ${swapped.toFixed(2)} (dommer ${r.met ? 'opfyldt' : 'ikke'}, motor ${claim?.met ? 'opfyldt' : 'ikke'}${claim?.unavoidable ? ', kunne ikke undgås' : ''})`);
      if (seed === 1 && together.length) console.log('   noter:', answer.messages?.map((m) => m.text).join(' | '));
    }
    console.log(`${n} elever, ${name}: ${(ms / seeds / 1000).toFixed(1)} s; sum varians motor/bedst uden Fordel: ${rows.join('  ')}`);
  }
}
