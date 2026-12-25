// Er Fordel jævn på almindelige klasser, som appen danner dem? (580. gennemsyn)
//
// Med én Fordel-regel, ingen aftaler og ingen låse findes der altid en deling,
// hvor hver værdi er i alle grupper antal / grupper gange, rundet op eller ned
// (grupperne er højst én elev forskellige). Er en gruppe skæv, er det en fejl
// eller for lidt søgning. Tallene tælles her uden motorens egne funktioner.
// Med Opdel tælles hver pulje for sig. Med to Fordel-regler eller Balancér
// under er facit kun, at den ØVERSTE Fordel er jævn.
//
//   node tools/maal-fordel-jaevn.mjs [klasser pr. størrelse, standard 3] [regelsæt 1-6, standard alle]
//
// Hvert regelsæt kan køres for sig, så de seks kan køre samtidig.
//
// Målt 22/12 (3 klasser pr. størrelse, 20 til 118 elever, 900 dannelser): 0
// skæve grupper, og motorens "opfyldt" passer med optællingen hver gang.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { buildEngineInput } = await import(R + '/src/js/modules/engineInput.js');
const base = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const trials = Number(process.argv[2] || 3);
let x = 580; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
// Samme værdi skrevet på flere måder ("dreng", "Dreng ") er én, som i motoren.
const norm = (v) => String(v ?? '').normalize('NFC').trim().toLowerCase();
const pick = (list) => list[Math.floor(rnd() * list.length)];

/** En klasse på n opdigtede elever med skæve kolonner og enkelte tomme celler. */
function makeClass(n) {
  const share = 0.15 + rnd() * 0.5;
  return Array.from({ length: n }, (_, i) => ({
    _rowId: `e${i}`, Navn: `Elev ${i + 1}`,
    Køn: rnd() < share ? 'Dreng' : 'Pige',
    Niveau: rnd() < 0.06 ? '' : pick(['Lav', 'Middel', 'Middel', 'Høj']),
    Sprog: pick(['Tysk', 'Tysk', 'Tysk', 'Fransk', 'Fransk', 'Spansk', 'Kinesisk']),
    Hold: i % 2 ? 'A' : 'B',
    Karakter: pick(['02', '4', '7', '7', '10', '12']),
  }));
}
const F = (column) => ({ type: 'distribute', column, value: '' });
const RULES = {
  'Fordel Køn': [F('Køn')],
  'Fordel Niveau (tomme celler)': [F('Niveau')],
  'Fordel Sprog (4 værdier)': [F('Sprog')],
  'Fordel Køn + Fordel Sprog': [F('Køn'), F('Sprog')],
  'Fordel Køn + Balancér Karakter': [F('Køn'), { type: 'balance', column: 'Karakter', value: '' }],
  'Opdel Hold + Fordel Køn': [{ type: 'aggregate', column: 'Hold', value: '' }, F('Køn')],
};
const SIZES = [['size', 3, '+'], ['size', 4, '+'], ['size', 4, '-'], ['size', 5, '-'], ['number', 6, '+'], ['number', 7, '+']];

/** Antal skæve (gruppe, værdi) for kolonnen, talt pr. pulje. */
function uneven(data, groups, col, splitCol) {
  const row = new Map(data.map((r) => [r._rowId, r]));
  const pools = new Map();
  for (const g of groups) {
    const key = splitCol ? row.get(g.members[0])[splitCol] : '';
    if (!pools.has(key)) pools.set(key, []);
    pools.get(key).push(g.members.map((id) => norm(row.get(id)[col])));
  }
  let bad = 0;
  for (const list of pools.values()) for (const v of new Set(list.flat().filter(Boolean))) {
    const c = list.flat().filter((w) => w === v).length;
    for (const g of list) {
      const n = g.filter((w) => w === v).length;
      if (n < Math.floor(c / list.length) || n > Math.ceil(c / list.length)) bad++;
    }
  }
  return bad;
}

const classes = [{ name: 'realistisk', data: base.rows.map((r, i) => ({ ...r, Køn: r.Køn.trim().toLowerCase(), Hold: i % 2 ? 'A' : 'B', _rowId: `k${i}` })) }];
for (const n of [20, 23, 27, 28, 31, 35, 60, 118]) for (let k = 0; k < trials; k++) classes.push({ name: `${n}`, data: makeClass(n) });

const only = Number(process.argv[3] || 0);
for (const [name, rules] of Object.entries(RULES).filter((_, i) => !only || i === only - 1)) {
  const sum = { dannelser: 0, skæv: 0, motorUenig: 0, sekunderMaks: 0 };
  const worst = [];
  for (const { name: cname, data } of classes) for (const [mode, target, mod] of SIZES) {
    const cls = { data, rules, columns: Object.keys(data[0]), topics: [], matrixRules: [],
      settings: { groupMode: mode, groupTarget: target, groupMod: mod } };
    const input = buildEngineInput({ cls, isMatrix: false, groupMode: mode, homeGroups: [] });
    const t0 = Date.now();
    const answer = await run(input, {});
    const s = (Date.now() - t0) / 1000;
    if (answer.status !== 'ok') { console.log('  STOP', cname, mode, target, JSON.stringify(answer.messages?.[0])); continue; }
    sum.dannelser++;
    sum.sekunderMaks = Math.max(sum.sekunderMaks, s);
    const at = rules.findIndex((r) => r.type === 'distribute');
    const bad = uneven(data, answer.groups, rules[at].column, rules.find((r) => r.type === 'aggregate')?.column);
    if (bad) { sum.skæv++; worst.push(`${cname} elever, ${mode} ${target}${mod}: ${bad}`); }
    const said = answer.rules.find((r) => r.rule === at);
    if (!!said.met !== !bad) { sum.motorUenig++; worst.push(`UENIG ${cname} ${mode} ${target}${mod}: motoren siger ${JSON.stringify(said).slice(0, 160)}`); }
  }
  console.log(`${name}:`, JSON.stringify(sum));
  worst.slice(0, 6).forEach((w) => console.log('   ', w));
}
