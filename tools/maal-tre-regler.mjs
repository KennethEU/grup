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
//   OPSKRIFT=A node tools/maal-tre-regler.mjs   (fire regler, A til E, se RECIPES)
//
// Hver opskrift kan køres for sig, så de kan køre samtidig.
//
// Målt 25/12 (643.) med fire regler, A til E, grupper på 3, 4 og 5, 6 dannelser
// hver: ingen brudte aftaler, og det ti gange større budget gav præcis de samme
// tal i alle 15 tilfælde. En dannelse tager 0,5 til 3 sek. Med grupper på 3 og
// Skal sammen står 2 elever alene i Klyng Sprog (0 uden aftalerne), og noten siger
// "nok det bedste, denne klasse tillader". Dommerens "opfyldt" er strengere end
// motorens for Fordel ("så lige, som klassen tillader"); det er med vilje.
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { buildEngineInput } = await import(R + '/src/js/modules/engineInput.js');
const [base] = JSON.parse(readFileSync(R + '/testdata/svaer_testklasse.json', 'utf8'));

const runs = Number(process.argv[2] || 8);
const withAgreements = (process.argv[3] ?? '1') !== '0';

/** Fire regler (643. gennemsyn). D og E bruger realistisk_klasse.json (27 elever og én ny). */
const rule = (type, column, values) => ({ type, column, value: '', ...(values ? { values } : {}) });
const RECIPES = {
  A: [rule('cluster', 'Sprog'), rule('distribute', 'Køn'), rule('balance', 'Fagligt niveau'), rule('distribute', 'Aktivitetsniveau')],
  B: [rule('distribute', 'Køn'), rule('balance', 'Fagligt niveau'), rule('cluster', 'Sprog'), rule('separate', 'Rolle', ['Ordstyrer'])],
  C: [rule('separate', 'Rolle', ['Ordstyrer']), rule('distribute', 'Køn'), rule('distribute', 'Aktivitetsniveau'), rule('balance', 'Fagligt niveau')],
  D: [rule('distribute', 'Køn'), rule('balance', 'Karakter'), rule('distribute', 'Niveau'), rule('cluster', 'Sprog')],
  E: [rule('cluster', 'Emne'), rule('distribute', 'Køn'), rule('balance', 'Snit'), rule('distribute', 'Niveau')],
};
const recipe = process.env.OPSKRIFT || '';
if (recipe && !RECIPES[recipe]) throw new Error(`Ukendt opskrift "${recipe}" (A til E)`);
if (recipe === 'D' || recipe === 'E') {
  const real = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
  const id = (i) => 'r-' + i;
  base.data = [...real.rows, { ...real.rows[1], Navn: 'Theo Sen' }].map((r, i) => ({ ...r, _rowId: id(i) }));
  base.togetherGroups = real.scenario.together.map((ids) => ({ ids: ids.map(id) }));
  base.separations = real.scenario.avoid.map((ids) => ({ ids: ids.map(id) }));
}

const data = base.data.slice(0, 28);
const have = new Set(data.map((r) => r._rowId));
const keep = (list) => withAgreements
  ? list.map((a) => ({ ...a, ids: a.ids.filter((id) => have.has(id)) })).filter((a) => a.ids.length >= 2)
  : [];
const rules = RECIPES[recipe] || [rule('cluster', 'Sprog'), rule('distribute', 'Køn'), rule('balance', 'Fagligt niveau')];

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
    // Appen sender reglerne i sin egen faste rækkefølge (ruleDisplayOrder),
    // så navnet læses af input og ikke af opskriften herover.
    rules: grade.rules.map((r, i) => ({
      name: label(input.rules[i]),
      met: !!r.met,
      dist: r.distance === null || r.distance === undefined ? 0 : r.distance,
      claim: !!answer.rules.find((q) => q.rule === i)?.met,
      unavoid: !!answer.messages.find((q) => q.rule === i && q.code === 'rule-not-met')?.unavoidable,
    })),
    sizes: answer.groups.map((g) => g.members.length).join(','),
  };
}

const fmt = (x) => (+x.toFixed(3)).toString();

console.log(`${data.length} elever, ${rules.map(label).join(' + ')}, aftaler ${withAgreements ? 'med' : 'uden'}; ${runs} dannelser pr. størrelse`);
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
  rules.forEach((_, i) => {
    const xs = app.map((a) => a.rules[i]);
    console.log(`   ${xs[0].name}: dommer opfyldt ${xs.filter((x) => x.met).length}/${runs}, motor opfyldt ${xs.filter((x) => x.claim).length}, "kunne ikke undgås" ${xs.filter((x) => x.unavoid).length}; afstand ${xs.map((x) => fmt(x.dist)).join(' ')}; stort budget ${big.rules[i].met ? 'opfyldt' : 'ikke opfyldt'} ${fmt(big.rules[i].dist)}`);
  });
}
