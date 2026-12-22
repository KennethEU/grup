// Klyng alene, målt mod det eksakt bedste (521. gennemsyn, 19/12 2026).
//
// Dommerens "bedst mulige" for Klyng tæller kun værdier, som én elev har.
// Den er en nedre grænse og ofte for lav. Her regnes det eksakt bedste for
// hver dannelse (exactAlone herunder): det mindste antal elever, der må stå
// alene med deres værdi, når kun gruppernes størrelser og elever uden værdi
// tæller. Motorens tal sammenlignes med det, og motorens egen grænse
// (clusterMinAlone og clusterOddGroups i motor/engine/bounds.js) med det.
//
// Holdene bygges som i tools/maal-fordel-klyng.mjs ud fra
// testdata/realistisk_klasse.json, men hvert hold fra et nulstillet frø,
// så et hold på 60 elever er det samme fra kørsel til kørsel. Under 27
// elever er holdet de første n i testklassen.
//
//   node tools/maal-klyng.mjs                 hele målingen
//   node tools/maal-klyng.mjs --selvtest      eksakt mod alle delinger af små hold
//   KOLONNER=Sprog STR=3 HOLD=24,60 FROE=3 node tools/maal-klyng.mjs
//
// For hver kolonne og gruppestørrelse skrives:
//   - hvor mange dannelser der ender på det eksakt bedste
//   - hvor tit motoren siger "kunne ikke undgås" (!) og "nok det bedste" (~)
//   - tilfælde, hvor motorens grænse er under det eksakt bedste: dér kan
//     motoren ikke bevise, at den er færdig, og noten siger "nok det bedste".
//
// Målt 19/12 kl. 19 (Sprog, Niveau og Køn; 18 til 120 elever; grupper på
// 3, 4 og 5; frø 1 til 3): motoren ender på det eksakt bedste i alle 270
// dannelser, og den siger aldrig "kunne ikke undgås" om noget, der kunne
// undgås. Højst 0,1 sek. pr. dannelse. Selvtesten (300 små hold) er grøn.
// Motorens grænse er under det eksakt bedste i 6 hold, fx 7 Høj, 9 Middel,
// 7 Lav og én uden værdi i grupper på 3 (24 elever: grænse 0, bedst 1;
// hver værdi med et antal, der ikke går op i 3, kræver et par med en elev
// uden værdi, og der er kun én), og 31 Tysk, 26 Fransk og 3 Spansk i
// grupper på 4 (60 elever: grænse 0, bedst 1; grupperne har et lige antal
// pladser, så de tre spanske må dele gruppe med én, der står alene).
// Dér siger noten "Mange forsøg endte samme sted, så det er nok det bedste"
// i stedet for "Det kunne ikke undgås", aldrig "Prøv at danne igen".
// Regellinjen er den samme blå ("det bedst mulige") i begge tilfælde.
// En strammere grænse i motoren er ikke bygget: den ændrer, hvornår
// søgningen stopper, så sæt 1 og 2 skal måles igen, og en grænse, der er
// for høj, ville sige "kunne ikke undgås" om noget, der kunne undgås.
// Bygget 21/12 for grupper på 4 (561. gennemsyn, clusterMinAlone): sæt 1 og
// 2 er uændrede, og grupper på 4 har ikke længere "nok det bedste". Hullet
// ved grupper på 3 med elever uden værdi (24 elever ovenfor) er der stadig.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { clusterMinAlone, clusterOddGroups } = await import(R + '/motor/engine/bounds.js');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const base = cls.rows.map((r) => { const o = { ...r }; delete o.Bemærkning; return o; });

let x = 777;
const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
function makeClass(n) {
  x = 777; // nulstil, så holdet ikke afhænger af, hvad der er bygget før
  const out = [];
  for (let i = 0; i < Math.max(n, base.length); i++) {
    const b = { ...base[i % base.length] };
    if (i >= base.length) {
      b.Navn = b.Navn + ' ' + Math.floor(i / base.length);
      if (rnd() < 0.4) b.Sprog = pick(['Tysk', 'Fransk', 'Tysk', 'Fransk', 'Spansk']);
      if (rnd() < 0.4) b.Niveau = pick(['Lav', 'Middel', 'Høj']);
      if (rnd() < 0.3) b.Køn = pick(['Pige', 'Dreng']);
    }
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out.slice(0, n);
}

// Som motoren læser en tekstværdi i Klyng: mellemrum udenom og store/små
// bogstaver tæller ikke ("Pige " = "pige"), og en tom celle er uden værdi.
const norm = (v) => { const t = String(v ?? '').trim().toLowerCase(); return t === '' ? null : t; };

// Det mindste antal alene, når counts er antal elever pr. værdi, blanks er
// elever uden værdi, og sizes er gruppernes størrelser. Gennemgår alle måder
// at fylde grupperne på, med husken af ens tilstande (værdier med samme
// antal er ens, grupper med samme størrelse er ens). Svarer null, hvis det
// tager mere end limitMs.
export function exactAlone(counts, blanks, sizes, limitMs = 20000) {
  const memo = new Map();
  const t0 = Date.now();
  let aborted = false;
  function go(cs, b, sz) {
    if (!sz.length) return 0;
    if (aborted || Date.now() - t0 > limitMs) { aborted = true; return 0; }
    const key = cs.join(',') + '|' + b + '|' + sz.join(',');
    if (memo.has(key)) return memo.get(key);
    const s = sz[0], rest = sz.slice(1);
    let best = Infinity;
    const take = new Array(cs.length).fill(0);
    (function rec(i, left, alone) {
      if (alone >= best) return;
      if (i === cs.length) {
        if (left > b) return;
        const nc = cs.map((c, j) => c - take[j]).filter((c) => c > 0).sort((a, z) => z - a);
        const r = alone + go(nc, b - left, rest);
        if (r < best) best = r;
        return;
      }
      for (let k = Math.min(cs[i], left); k >= 0; k--) {
        take[i] = k;
        rec(i + 1, left - k, alone + (k === 1 ? 1 : 0));
      }
      take[i] = 0;
    })(0, s, 0);
    memo.set(key, best);
    return best;
  }
  const r = go([...counts].sort((a, z) => z - a), blanks, [...sizes].sort((a, z) => z - a));
  return aborted ? null : r;
}

// Motorens grænse for én pulje uden andre regler (som clusterBound).
function engineBound(counts, blanks, sizes) {
  const singles = counts.filter((c) => c === 1).length;
  return Math.max(singles, clusterMinAlone(counts, sizes, blanks), clusterOddGroups(counts, sizes, blanks));
}

// Selvtest: alle delinger af små hold mod exactAlone, og exactAlone ≥ grænsen.
function selfTest() {
  let y = 4242;
  const r2 = () => { y = (y * 1103515245 + 12345) % 2147483648; return y / 2147483648; };
  let cases = 0;
  for (let t = 0; t < 300; t++) {
    const groupCount = 2 + Math.floor(r2() * 2);
    const sizes = Array.from({ length: groupCount }, () => 2 + Math.floor(r2() * 3));
    const n = sizes.reduce((a, b) => a + b, 0);
    const kinds = 1 + Math.floor(r2() * 4);
    const labels = Array.from({ length: n }, () => (r2() < 0.15 ? null : Math.floor(r2() * kinds)));
    // Alle delinger: hver elev i en gruppe, så gruppernes størrelser passer.
    let best = Infinity;
    const fill = new Array(groupCount).fill(0);
    const inGroup = Array.from({ length: groupCount }, () => []);
    (function place(i) {
      if (i === n) {
        let alone = 0;
        for (const g of inGroup) {
          const m = new Map();
          for (const v of g) if (v !== null) m.set(v, (m.get(v) || 0) + 1);
          for (const c of m.values()) if (c === 1) alone++;
        }
        if (alone < best) best = alone;
        return;
      }
      for (let g = 0; g < groupCount; g++) {
        if (fill[g] === sizes[g]) continue;
        fill[g]++; inGroup[g].push(labels[i]);
        place(i + 1);
        fill[g]--; inGroup[g].pop();
      }
    })(0);
    const m = new Map(); let blanks = 0;
    for (const v of labels) if (v === null) blanks++; else m.set(v, (m.get(v) || 0) + 1);
    const counts = [...m.values()];
    const exact = exactAlone(counts, blanks, sizes);
    const bound = engineBound(counts, blanks, sizes);
    if (exact !== best || bound > exact) {
      console.log('FEJL', { sizes, counts, blanks, alleDelinger: best, exact, bound });
      process.exitCode = 1;
    }
    cases++;
  }
  console.log(`Selvtest: ${cases} små hold, eksakt = alle delinger, og motorens grænse ≤ eksakt${process.exitCode ? ' (FEJL, se ovenfor)' : ''}.`);
}

if (process.argv.includes('--selvtest')) {
  selfTest();
} else {
  const COLS = (process.env.KOLONNER || 'Sprog,Niveau,Køn').split(',');
  const SIZES = (process.env.STR || '3,4,5').split(',').map(Number);
  const NS = (process.env.HOLD || '18,20,22,24,26,27,30,34,60,120').split(',').map(Number);
  const seeds = Number(process.env.FROE || 3);
  for (const col of COLS) for (const target of SIZES) {
    let total = 0, atExact = 0, unavoid = 0, likely = 0, maxMs = 0;
    const worse = [], loose = new Set();
    for (const n of NS) {
      const students = makeClass(n);
      const m = new Map(); let blanks = 0;
      for (const s of students) { const v = norm(s[col]); if (v === null) blanks++; else m.set(v, (m.get(v) || 0) + 1); }
      const counts = [...m.values()];
      for (let seed = 1; seed <= seeds; seed++) {
        const input = {
          contractVersion: 2, view: 'home', students, rules: [{ type: 'cluster', column: col }], columnOrders: {},
          agreements: { together: [], avoid: [] }, lockedGroups: [],
          size: { mode: 'perGroup', target, adjust: 'plus' },
          topics: [], matrix: null, budget: appBudget(n), seed,
        };
        const t0 = Date.now();
        const answer = await run(input, {});
        const ms = Date.now() - t0;
        if (ms > maxMs) maxMs = ms;
        const grade = judge(input, answer, { samples: 50 });
        if (answer.status !== 'ok' || grade.failures.length) console.log('  AFVIGELSE', col, target, n, seed, answer.status, grade.failures);
        const sizes = answer.groups.map((g) => (g.members || g.students || g).length);
        const exact = exactAlone(counts, blanks, sizes);
        const bound = engineBound(counts, blanks, sizes);
        const value = grade.rules[0].value;
        const msg = answer.messages.find((q) => q.rule === 0 && q.code === 'rule-not-met');
        total++;
        if (msg?.unavoidable) unavoid++;
        if (msg?.likelyBest) likely++;
        if (exact === null) { worse.push(`${n}/${seed}: eksakt tog for lang tid`); continue; }
        if (value < exact || bound > exact) console.log('  FEJL i målingen', col, target, n, seed, { value, exact, bound });
        if (value === exact) atExact++;
        else worse.push(`${n}/${seed}: ${value} mod ${exact}${msg?.unavoidable ? ' (siger "kunne ikke undgås")' : ''}`);
        if (bound < exact) loose.add(`${n}: grænse ${bound}, bedst ${exact}`);
      }
    }
    console.log(`Klyng ${col}, grupper på ${target}: ${atExact}/${total} på det eksakt bedste, "kunne ikke undgås" ${unavoid}, "nok det bedste" ${likely}, højst ${(maxMs / 1000).toFixed(1)} s.`);
    if (worse.length) console.log(`   over det bedste: ${worse.join('; ')}`);
    if (loose.size) console.log(`   motorens grænse for lav: ${[...loose].join('; ')}`);
  }
}
