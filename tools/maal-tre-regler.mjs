// 28 elever med tre regler og aftaler, målt som appen kører dem (566. gennemsyn).
//
// Klassen er de første 28 elever fra testdata/svaer_testklasse.json (navne
// opdigtede) med tre almindelige regler: Klyng Sprog, Fordel Køn og
// Balancér Fagligt niveau. Aftalerne (to "Skal sammen" og to undgåelser)
// tages med, så vidt eleverne er blandt de 28.
//
// For hver gruppestørrelse (3, 4 og 5) dannes grupperne flere gange UDEN frø
// med appBudget(), som i appen. Derefter dannes de én gang med et ti gange
// så stort budget (200 forsøg, 100 sek.). Er det store budget tydeligt
// bedre, giver appens budget efter for meget på en almindelig klasse.
// Dommeren (motor/judge) bedømmer grupperne uden at stole på motorens svar.
//
//   node tools/maal-tre-regler.mjs [dannelser, standard 8] [aftaler: 1/0, standard 1]
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { buildEngineInput } = await import(R + '/src/js/modules/engineInput.js');
const [base] = JSON.parse(readFileSync(R + '/testdata/svaer_testklasse.json', 'utf8'));

const runs = Number(process.argv[2] || 8);
const withAgreements = (process.argv[3] ?? '1') !== '0';

const data = base.data.slice(0, 28);
const have = new Set(data.map((r) => r._rowId));
const keep = (list) => withAgreements
  ? list.map((a) => ({ ...a, ids: a.ids.filter((id) => have.has(id)) })).filter((a) => a.ids.length >= 2)
  : [];
const rules = [
  { type: 'cluster', column: 'Sprog', value: '' },
  { type: 'distribute', column: 'Køn', value: '' },
  { type: 'balance', column: 'Fagligt niveau', value: '' },
];

const label = (r) => `${r.type}/${r.column}`;

/** Én dannelse: dommerens tal for hver regel og aftalerne. */
async function form(cls, budget) {
  const input = buildEngineInput({ cls, isMatrix: false, groupMode: 'size', homeGroups: [] });
  if (budget) input.budget = budget;
  const t0 = Date.now();
  const answer = await run(input, {});
  const ms = Date.now() - t0;
  const grade = judge(input, answer, { samples: 50 });
  if (answer.status !== 'ok' || grade.failures.length) console.log('  AFVIGELSE', answer.status, grade.failures);
  const groupOf = new Map();
  answer.groups.forEach((g, i) => g.members.forEach((id) => groupOf.set(id, i)));
  const together = (input.agreements.together || []).filter((ids) => new Set(ids.map((id) => groupOf.get(id))).size > 1).length;
  return {
    ms,
    attempts: answer.stats?.attempts || 0,
    avoid: grade.avoid?.value ?? 0,
    together,
    rules: grade.rules.map((r, i) => ({
      met: !!r.met,
      dist: r.distance === null || r.distance === undefined ? 0 : r.distance,
      claim: !!answer.rules.find((q) => q.rule === i)?.met,
      unavoid: !!answer.messages.find((q) => q.rule === i && q.code === 'rule-not-met')?.unavoidable,
    })),
    sizes: answer.groups.map((g) => g.members.length).join(','),
  };
}

const fmt = (x) => (+x.toFixed(3)).toString();

console.log(`28 elever, Klyng Sprog + Fordel Køn + Balancér Fagligt niveau, aftaler ${withAgreements ? 'med' : 'uden'}; ${runs} dannelser pr. størrelse`);
for (const target of [3, 4, 5]) {
  const cls = {
    ...base, data, rules,
    settings: { groupMode: 'size', groupTarget: target, groupMod: '+' },
    togetherGroups: keep(base.togetherGroups), separations: keep(base.separations),
    matrixRules: [],
  };
  const app = [];
  for (let k = 0; k < runs; k++) app.push(await form(cls, null));
  const big = await form(cls, { maxSeconds: 100, maxAttempts: 200, minAttempts: 200 });
  console.log(`\nGrupper på ${target} (${app[0].sizes}): ${fmt(app.reduce((s, a) => s + a.ms, 0) / runs / 1000)} s og ca. ${Math.round(app.reduce((s, a) => s + a.attempts, 0) / runs)} forsøg pr. dannelse; stort budget ${fmt(big.ms / 1000)} s, ${big.attempts} forsøg`);
  console.log(`   Undgå brudt ${app.map((a) => a.avoid).join(' ')} (stort: ${big.avoid}); Skal sammen brudt ${app.map((a) => a.together).join(' ')} (stort: ${big.together})`);
  rules.forEach((r, i) => {
    const xs = app.map((a) => a.rules[i]);
    console.log(`   ${label(r)}: dommer opfyldt ${xs.filter((x) => x.met).length}/${runs}, motor opfyldt ${xs.filter((x) => x.claim).length}, "kunne ikke undgås" ${xs.filter((x) => x.unavoid).length}; afstand ${xs.map((x) => fmt(x.dist)).join(' ')}; stort budget ${big.rules[i].met ? 'opfyldt' : 'ikke opfyldt'} ${fmt(big.rules[i].dist)}`);
  });
}
