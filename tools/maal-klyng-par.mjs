// Klyng med Skal sammen-par, målt mod det eksakt bedste (575. gennemsyn, 22/12 2026).
//
// tools/maal-klyng.mjs måler Klyng alene. Her står nogle elever i par, der
// skal være sammen. Et par med hver sin værdi (Tysk og Fransk) i en gruppe
// på 3 giver altid mindst én, der står alene. Det eksakt bedste regnes med
// parrene som hele enheder (exactWithPairs), og motorens svar og dens note
// holdes op mod det.
//
//   node tools/maal-klyng-par.mjs --selvtest    eksakt mod alle delinger af små hold
//   KOLONNER=Sprog STR=3 HOLD=24,27,30 PAR=1,3,5 FROE=2 node tools/maal-klyng-par.mjs
//
// For hver kolonne og gruppestørrelse skrives, hvor mange dannelser der ender
// på det bedste, og hvor tit noten siger "kunne ikke undgås" og "nok det bedste".
import { readFileSync } from 'node:fs';
import { run } from '../motor/engine/engine.js';
import { appBudget } from '../src/js/modules/engineInput.js';
import { makeRandom, randomInt } from '../motor/engine/random.js';

const base = JSON.parse(readFileSync(new URL('../testdata/realistisk_klasse.json', import.meta.url), 'utf8')).rows;
const numbers = (name, fallback) => (process.env[name] || fallback).split(',').map(Number);

// Det mindste antal alene. values: værdiens nummer pr. elev (-1 = tom celle),
// pairList: [[elev, elev], …] uden overlap, sizes: gruppernes størrelser.
// Fylder én gruppe ad gangen og husker, hvad resten bedst kan ende på.
export function exactWithPairs(values, pairList, sizes) {
  const V = Math.max(0, ...values) + 1;
  const inPair = new Set(pairList.flat());
  const single = new Array(V + 1).fill(0); // sidste plads: uden værdi
  const slot = (s) => (values[s] < 0 ? V : values[s]);
  values.forEach((_, s) => { if (!inPair.has(s)) single[slot(s)]++; });
  const pairs = pairList.map((p) => p.map(slot));
  const memo = new Map();
  function go(at, left, mask) {
    if (at === sizes.length) return 0;
    const key = `${at}|${left}|${mask}`;
    if (memo.has(key)) return memo.get(key);
    let best = Infinity;
    const has = new Array(V + 1).fill(0);
    const takeSingles = (v, room, rest, used) => {
      if (v > V) {
        if (room) return;
        let alone = 0;
        for (let i = 0; i < V; i++) if (has[i] === 1) alone++;
        if (alone >= best) return;
        best = Math.min(best, alone + go(at + 1, rest, used));
        return;
      }
      for (let k = Math.min(rest[v], room); k >= 0; k--) {
        has[v] += k;
        takeSingles(v + 1, room - k, rest.map((c, i) => (i === v ? c - k : c)), used);
        has[v] -= k;
      }
    };
    const takePairs = (i, room, used) => {
      if (i === pairs.length) { takeSingles(0, room, left, used); return; }
      takePairs(i + 1, room, used);
      if (room < 2 || used & (1 << i)) return;
      for (const v of pairs[i]) has[v]++;
      takePairs(i + 1, room - 2, used | (1 << i));
      for (const v of pairs[i]) has[v]--;
    };
    takePairs(0, sizes[at], mask);
    memo.set(key, best);
    return best;
  }
  return go(0, single, 0);
}

const aloneIn = (group, values) => {
  const count = new Map();
  for (const s of group) if (values[s] >= 0) count.set(values[s], (count.get(values[s]) || 0) + 1);
  return [...count.values()].filter((c) => c === 1).length;
};

function selfTest() {
  const random = makeRandom(4242);
  let wrong = 0;
  for (let t = 0; t < 400; t++) {
    const sizes = Array.from({ length: 2 + randomInt(random, 2) }, () => 2 + randomInt(random, 3));
    const n = sizes.reduce((a, b) => a + b, 0);
    const values = Array.from({ length: n }, () => randomInt(random, 4) - (randomInt(random, 5) ? 0 : 1));
    const pairs = [[0, 1], [2, 3]].slice(0, randomInt(random, 3));
    let best = Infinity;
    const groups = sizes.map(() => []);
    (function place(s) {
      if (s === n) {
        if (pairs.some(([a, b]) => !groups.some((g) => g.includes(a) && g.includes(b)))) return;
        best = Math.min(best, groups.reduce((sum, g) => sum + aloneIn(g, values), 0));
        return;
      }
      groups.forEach((g, i) => {
        if (g.length === sizes[i]) return;
        g.push(s);
        place(s + 1);
        g.pop();
      });
    })(0);
    const exact = exactWithPairs(values, pairs, sizes);
    if (exact !== best) { wrong++; console.log('FEJL', { sizes, values, pairs, best, exact }); }
  }
  console.log(`Selvtest: 400 små hold, ${wrong} forkerte.`);
  if (wrong) process.exitCode = 1;
}

async function measure() {
  for (const column of (process.env.KOLONNER || 'Sprog,Niveau').split(',')) for (const target of numbers('STR', '3')) {
    let total = 0, atBest = 0, unavoidable = 0, likely = 0, again = 0, slowest = 0;
    for (const n of numbers('HOLD', '24,27,28,30,32,35')) for (const pairCount of numbers('PAR', '1,3,5')) for (let seed = 1; seed <= numbers('FROE', '2')[0]; seed++) {
      const students = Array.from({ length: n }, (_, i) => ({ ...base[i % base.length], _rowId: 'r' + i }));
      const random = makeRandom(seed * 100 + pairCount);
      const order = students.map((_, i) => i);
      for (let i = n - 1; i > 0; i--) { const j = randomInt(random, i + 1); [order[i], order[j]] = [order[j], order[i]]; }
      const pairs = Array.from({ length: pairCount }, (_, i) => [order[2 * i], order[2 * i + 1]]);
      const names = new Map();
      const values = students.map((s) => {
        const key = String(s[column] ?? '').trim().toLowerCase();
        if (!key) return -1;
        if (!names.has(key)) names.set(key, names.size);
        return names.get(key);
      });
      const start = Date.now();
      const answer = await run({
        contractVersion: 3, view: 'home', students, rules: [{ type: 'cluster', column }], columnOrders: {},
        agreements: { together: pairs.map((p) => p.map((s) => 'r' + s)), avoid: [] }, lockedGroups: [],
        size: { mode: 'perGroup', target, adjust: 'plus' }, topics: [], matrix: null, budget: appBudget(n), seed,
      }, {});
      slowest = Math.max(slowest, Date.now() - start);
      const groups = answer.groups.map((g) => g.members.map((id) => Number(id.slice(1))));
      const value = groups.reduce((sum, g) => sum + aloneIn(g, values), 0);
      const best = exactWithPairs(values, pairs, groups.map((g) => g.length));
      const note = answer.messages.find((m) => m.rule === 0 && m.code === 'rule-not-met');
      total++;
      if (value === best) atBest++;
      else console.log(`  over det bedste: ${column} ${n} elever, ${pairCount} par, frø ${seed}: ${value} mod ${best}. ${note?.text}`);
      if (note?.unavoidable) {
        unavoidable++;
        if (value > best) console.log('  FALSK "kunne ikke undgås" ovenfor');
      } else if (note?.likelyBest) likely++;
      else if (note) { again++; console.log(`  "Prøv igen", bedst er ${best}: ${n} elever, ${pairCount} par, frø ${seed}. ${note.text}`); }
    }
    console.log(`Klyng ${column}, grupper på ${target}: ${atBest}/${total} på det bedste, "kunne ikke undgås" ${unavoidable}, "nok det bedste" ${likely}, "prøv igen" ${again}, højst ${(slowest / 1000).toFixed(1)} s.`);
  }
}

if (process.argv.includes('--selvtest')) selfTest();
else await measure();
