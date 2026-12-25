// Regelmodulerne: mål, bedst mulige og opfyldt (specifikation afsnit 6 og 16).
//
// Her måles en færdig gruppedeling præcist, regel for regel. Grupperne er
// lister af elevnumre, og groupPool[g] er puljen, gruppe g hører til. Alt
// måles inden for hver pulje og lægges sammen.
//
// Hver måling giver { value, best, met, groups } som dommeren:
//   value – det rå tal (0 = perfekt),
//   best  – det bedst mulige (en nedre grænse) eller null, hvis den ikke kendes,
//   met   – opfyldt for hele reglen: true, false eller null ("ikke målt"),
//   groups – pr. gruppe: { met, value }.
// De små tællere, motoren bruger under søgningen, ligger i modules.js og
// skal altid give de samme tal som målingerne her (det tjekker testene).

import { makeRandom, shuffleInPlace } from './random.js';
import { canPack } from './feasibility.js';

// Antal par blandt n elever: 2 → 1, 3 → 3, 4 → 6.
export function pairs(n) {
  return n > 1 ? (n * (n - 1)) / 2 : 0;
}

// Det bedst mulige, når m elever skal spredes på k grupper: så jævnt som muligt.
// 9 elever i 4 grupper → 3/2/2/2 → 3 + 1 + 1 + 1 = 6 par.
export function evenSpreadPairs(m, k) {
  if (m <= 1) return 0;
  if (k <= 0) return pairs(m);
  const base = Math.floor(m / k);
  const extra = m % k;
  return extra * pairs(base + 1) + (k - extra) * pairs(base);
}

// Det bedst mulige, når m markerede elever skal spredes på k grupper, og
// Skal sammen-blokkene allerede binder loads[i] markerede sammen (484.
// gennemsyn). Blokkene står hver i sin gruppe, og resten fyldes på de
// laveste grupper ("vandfyldning"). To blokke i samme gruppe er aldrig
// bedre: man kan altid flytte den ene til en gruppe uden blok uden at få
// flere par. Gruppernes pladser tælles ikke med, så tallet er en nedre
// grænse. Før var grænsen max(jævn spredning, blokkenes egne par), og den
// var for lav, når en blok med flere markerede også tog en gruppe fra de
// andre: 40 i 30 grupper med en blok på 3 gav 10, men 11 er det mindste.
// Så nåede motoren aldrig "det bedst mulige" og prøvede til budgettet.
// Flere blokke end grupper: den gamle grænse.
export function blockedSpreadPairs(m, k, loads) {
  const used = loads.filter((x) => x > 0);
  if (!used.length) return evenSpreadPairs(m, k);
  let forced = 0;
  for (const x of used) forced += pairs(x);
  if (used.length > k) return Math.max(evenSpreadPairs(m, k), forced);
  // Grupperne stigende: de tomme først, så blokkene.
  const xs = new Array(k - used.length).fill(0).concat(used.sort((a, b) => a - b));
  let rest = m;
  for (const x of used) rest -= x;
  // De j laveste grupper står på level; løft dem til den næste.
  let j = 1;
  let level = xs[0];
  while (rest > 0) {
    while (j < k && xs[j] <= level) j++;
    const next = j < k ? xs[j] : Infinity;
    if (rest >= (next - level) * j) {
      rest -= (next - level) * j;
      level = next;
      continue;
    }
    level += Math.floor(rest / j);
    const extra = rest % j;
    let sum = extra * pairs(level + 1) + (j - extra) * pairs(level);
    for (let i = j; i < k; i++) sum += pairs(xs[i]);
    return sum;
  }
  let sum = j * pairs(level);
  for (let i = j; i < k; i++) sum += pairs(xs[i]);
  return sum;
}

// Grænsen for "ensartet nok" (spec. 6.8): varians ≤ max(1; 0,1 · (spænd/2)²).
export function similarityLimit(span) {
  return Math.max(1, 0.1 * (span / 2) * (span / 2));
}

// Er en gruppe "ensartet nok" (Ensartede og Saml med tal)? Med trin (rule.stepped
// i task.js: en rangeret kolonne, eller hele tal med højst 4 fra laveste til
// højeste): ingen er mere end ét trin fra hinanden (Lav og Middel ja, Lav og
// Høj nej; 1 og 2 ja, 1 og 3 nej). Ellers er variansen under grænsen ovenfor.
// Før gjaldt den også rangeringer, men med tre trin er den størst mulige varians
// netop 1, så enhver gruppe var "ensartet nok" (426. gennemsyn, Kenneths ja
// 17/12 2026). Det samme gjaldt tallene 1, 2 og 3 (584., Kenneths ja 22/12).
export function similarEnough(rule, values, v) {
  if (rule.stepped) {
    let min = Infinity;
    let max = -Infinity;
    for (const x of values) {
      if (x < min) min = x;
      if (x > max) max = x;
    }
    return max - min <= 1 + EPSILON;
  }
  return v <= varianceLimit(rule);
}

const EPSILON = 1e-9;

// Konteksten for en måling: opgaven, grupperne og gruppernes puljer.
export function makeContext(task, groups, groupPool) {
  const groupsInPool = task.pools.map(() => []);
  groups.forEach((members, g) => {
    if (groupPool[g] >= 0) groupsInPool[groupPool[g]].push(g);
  });
  return { task, groups, groupPool, groupsInPool };
}

function mean(values) {
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

// Varians "delt med antal" (ikke antal − 1), spec. 6.8 og svar3 21.
export function variance(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  let sum = 0;
  for (const v of values) sum += (v - m) * (v - m);
  return sum / values.length;
}

function numbersOf(rule, members) {
  const values = [];
  for (const s of members) if (!Number.isNaN(rule.num[s])) values.push(rule.num[s]);
  return values;
}

// ---------------------------------------------------------------------------
// Adskil altid og Adskil (6.2, 6.4): højst én med nogen af de valgte værdier
// pr. gruppe. Tælles i par. Bedst mulige: jævn spredning pr. pulje, men aldrig
// under de par, Skal sammen-blokkene tvinger frem.
export function measureSeparate(ctx, rule, blocks) {
  const { task, groups } = ctx;
  const perGroup = groups.map((members) => {
    let count = 0;
    for (const s of members) count += rule.marked[s];
    return { met: count <= 1, value: pairs(count) };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best: separateBest(ctx, rule, blocks), met: value === 0, groups: perGroup };
}

export function separateBest(ctx, rule, blocks) {
  let best = 0;
  ctx.task.pools.forEach((pool, p) => {
    best += separatePoolBest(ctx.task, rule, blocks, p, ctx.groupsInPool[p].length);
  });
  return best;
}

// Det bedst mulige i én pulje med k grupper (bruges også af beskederne).
export function separatePoolBest(task, rule, blocks, p, k) {
  let m = 0;
  for (const s of task.pools[p].members) m += rule.marked[s];
  const loads = [];
  for (const block of blocks) {
    if (task.poolOf[block[0]] !== p) continue;
    let inBlock = 0;
    for (const s of block) inBlock += rule.marked[s];
    loads.push(inBlock);
  }
  return blockedSpreadPairs(m, k, loads);
}

// Undgå hinanden (6.3): alle aftaler som ét tal, i par.
export function measureAvoid(ctx) {
  const { task, groups } = ctx;
  const groupOf = groupIndex(task, groups);
  const perGroup = groups.map(() => ({ met: true, value: 0 }));
  let best = 0;
  for (const list of task.avoid) {
    const counts = new Map();
    for (const s of list) {
      const g = groupOf[s];
      if (g < 0) continue;
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    for (const [g, count] of counts) {
      perGroup[g].value += pairs(count);
      if (count > 1) perGroup[g].met = false;
    }
    best += avoidListBest(ctx, list);
  }
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best, met: value === 0, groups: perGroup };
}

export function avoidListBest(ctx, list) {
  let best = 0;
  ctx.task.pools.forEach((pool, p) => {
    let m = 0;
    for (const s of list) if (ctx.task.poolOf[s] === p) m++;
    best += evenSpreadPairs(m, ctx.groupsInPool[p].length);
  });
  return best;
}

// Gerne med én af: antal aftaler, hvor hovedpersonen IKKE står i gruppe med
// nogen af sine makkere. Tallet står på hovedpersonens gruppe.
// blocks er Skal sammen-blokkene (fra checkFeasibility); de afgør, om
// aftalen overhovedet kan opfyldes (se preferBest).
// avoidKept: er alle Undgå hinanden-aftaler holdt i netop denne deling?
export function measurePrefer(ctx, blocks = [], avoidKept = measureAvoid(ctx).value === 0) {
  const { task, groups } = ctx;
  const groupOf = groupIndex(task, groups);
  const perGroup = groups.map(() => ({ met: true, value: 0 }));
  let best = 0;
  for (const agreement of task.prefer) {
    const g = groupOf[agreement.main];
    if (g < 0) continue;
    if (!agreement.partners.some((s) => groupOf[s] === g)) {
      perGroup[g].value++;
      perGroup[g].met = false;
    }
    best += preferBest(ctx, agreement, blocks, avoidKept);
  }
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best, met: value === 0, groups: perGroup };
}

// 1, når aftalen ikke kan opfyldes med denne opdeling: ingen af makkerne er
// til at nå (se reachablePartners), eller ingen gruppe i hovedpersonens pulje
// har plads til to. Ellers 0.
export function preferBest(ctx, agreement, blocks = [], avoidKept = true) {
  const { task } = ctx;
  const p = task.poolOf[agreement.main];
  const capacities = (ctx.groupsInPool[p] || []).map((g) => ctx.groups[g].length);
  const biggest = capacities.length ? Math.max(...capacities) : 0;
  if (!reachablePartners(task, agreement, ctx.groups.length, blocks, capacities, () => avoidKept).length) return 1;
  return biggest >= 2 ? 0 : 1;
}

// De makkere, hovedpersonen overhovedet kan komme i gruppe med: i samme
// pulje (Opdel), og uden en Undgå hinanden-aftale med hovedpersonen (den
// vejer tungere og vinder altid). Men kan Undgå hinanden ikke holdes (5 elever
// i 4 grupper), ender to af dem sammen alligevel, og så kan det lige så godt
// være de to. Derfor spørges avoidHolds(liste): skiller den aftale dem med
// sikkerhed? Uden den kaldte motoren ønsket umuligt og stoppede for tidligt
// (gennemgang 22/12 2026).
// I matrix også: ikke fra samme kilde (stamgruppe eller emne) som
// hovedpersonen, når kilden kan spredes med højst én i hver af de groupCount
// grupper. Så ville de to stå i samme gruppe på blandingens bekostning, og
// den vejer tungere. Er kilden for stor til det, må nogle fra den stå
// sammen alligevel, og så kan det lige så godt være de to.
// Og til sidst: Skal sammen-blokkene skal kunne være der (se fitsWithBlocks).
// capacities er pladserne i grupperne i hovedpersonens pulje; uden dem
// regnes der, som om der altid er plads.
export function reachablePartners(task, agreement, groupCount, blocks = [], capacities = null, avoidHolds = null) {
  const p = task.poolOf[agreement.main];
  const holds = avoidHolds || ((list) => avoidCanHold(task, list, p, capacities ? capacities.length : groupCount));
  return agreement.partners.filter((s) => task.poolOf[s] === p
    && !task.avoid.some((list) => list.includes(s) && list.includes(agreement.main) && holds(list))
    && !sameSpreadSource(task, agreement.main, s, groupCount)
    && fitsWithBlocks(task, blocks, agreement.main, s, capacities));
}

// Er der grupper nok i puljen til, at alle i aftalen kan få hver sin?
export function avoidCanHold(task, list, pool, groupCount) {
  return list.filter((s) => task.poolOf[s] === pool).length <= groupCount;
}

// Kan a og b stå i samme gruppe, når Skal sammen-blokkene flyttes samlet?
// Står de i samme blok, er de altid sammen. Ellers lægges begges blokke (eller
// dem selv, uden blok) sammen til én blok, og så skal puljens blokke kunne
// pakkes i gruppernes pladser (canPack). Enkelte elever fylder ud bagefter.
// Eksempel: to grupper på 4, blokkene {a, c}, {d, e} og {f, g, h}, og b uden
// blok. {a, c, b} på 3 kan ikke stå med {f, g, h} og heller ikke med {d, e}
// (5 > 4), så a og b kan aldrig stå sammen, selv om 3 ≤ 4.
// Når pakningen rammer loftet (null), tæller det som "kan": så er det bedst
// mulige stadig en sikker nedre grænse.
export function fitsWithBlocks(task, blocks, a, b, capacities) {
  const blockA = blocks.find((block) => block.includes(a));
  const blockB = blocks.find((block) => block.includes(b));
  if (blockA && blockA === blockB) return true;
  if (!capacities) return true;
  const merged = (blockA ? blockA.length : 1) + (blockB ? blockB.length : 1);
  if (merged > Math.max(0, ...capacities)) return false;
  const p = task.poolOf[a];
  const others = [];
  for (const block of blocks) {
    if (block !== blockA && block !== blockB && task.poolOf[block[0]] === p) others.push(block.length);
  }
  if (!others.length) return true;
  // Svaret afhænger kun af blokkene og pladserne, ikke af grupperne. Gem det
  // pr. blokliste (én pr. kørsel), fordi evaluate kører i hver søgning.
  let cache = packCache.get(blocks);
  if (!cache) packCache.set(blocks, (cache = new Map()));
  const key = `${p}|${blocks.indexOf(blockA)}|${blocks.indexOf(blockB)}|${capacities.slice().sort((x, y) => x - y).join(',')}`;
  if (!cache.has(key)) cache.set(key, canPack([merged, ...others], capacities) !== false);
  return cache.get(key);
}

const packCache = new WeakMap();

// Matrix: står a og b i samme kilde, og kan kilden spredes med højst én i
// hver gruppe? Uden matrix altid nej.
export function sameSpreadSource(task, a, b, groupCount) {
  if (task.view !== 'matrix' || !task.matrix) return false;
  const src = task.matrix.sourceOf[a];
  if (src < 0 || task.matrix.sourceOf[b] !== src) return false;
  return evenSpreadPairs(task.matrix.sources[src].members.length, groupCount) === 0;
}

// Matrix: "højst én fra hver kilde" (9.2), i par.
export function measureMatrixSources(ctx) {
  const { task, groups } = ctx;
  const sourceOf = task.matrix.sourceOf;
  const perGroup = groups.map((members) => {
    const counts = new Map();
    for (const s of members) {
      const src = sourceOf[s];
      if (src < 0) continue;
      counts.set(src, (counts.get(src) || 0) + 1);
    }
    let value = 0;
    for (const count of counts.values()) value += pairs(count);
    return { met: value === 0, value };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  let best = 0;
  for (const source of task.matrix.sources) best += evenSpreadPairs(source.members.length, groups.length);
  return { value, best, met: value === 0, groups: perGroup };
}

// Klyng (6.5): antal elever, der står alene med deres værdi i gruppen.
// Bedst mulige: en værdi, kun én elev i puljen har, kan ikke klynges.
export function measureCluster(ctx, rule) {
  const { groups } = ctx;
  const perGroup = groups.map((members) => {
    const counts = new Map();
    for (const s of members) {
      const v = rule.textId[s];
      if (v < 0) continue;
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    let alone = 0;
    for (const count of counts.values()) if (count === 1) alone++;
    return { met: alone === 0, value: alone };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best: clusterBest(ctx.task, rule), met: value === 0, groups: perGroup };
}

export function clusterBest(task, rule) {
  let best = 0;
  task.pools.forEach((pool, p) => {
    best += clusterPoolBest(task, rule, p);
  });
  return best;
}

// Elever i puljen, der er alene om deres værdi (bruges også af beskederne).
export function clusterPoolBest(task, rule, p) {
  const counts = new Map();
  for (const s of task.pools[p].members) {
    const v = rule.textId[s];
    if (v >= 0) counts.set(v, (counts.get(v) || 0) + 1);
  }
  let best = 0;
  for (const count of counts.values()) if (count === 1) best++;
  return best;
}

// Er reglen opfyldt, som læreren ser det (svarets rules og fremgangen)?
// Som met, men Fordel er også opfyldt, når grupperne er så lige, som klassen
// tillader (evenAsPossible, 250. gennemsyn).
export function shownMet(rule, measure) {
  if (rule.type === 'distribute' && measure.met === false && measure.evenAsPossible) return true;
  return measure.met;
}

// Fordel (6.6): afstanden uden for det "retfærdige" spænd ⌊c / k⌋…⌈c / k⌉, hvor
// c er antallet i puljen med værdien, og k er puljens antal grupper. 13 piger i
// 6 grupper: nogle får 3, andre 2 (specifikationens eget eksempel, og det, noten
// før kørslen lover). Puljens grupper er altid højst én elev forskellige i
// størrelse (splitEven i sizes.js), så sådan en deling findes altid.
// Til 22/12 2026 blev spændet regnet efter gruppens størrelse, c · s / N. Så
// måtte en gruppe på 5 få 2 og en på 4 få 0: 6 drenge i 6 grupper blev til
// 2, 2, 2, 0, 0, 0, og mærket var grønt (gennemgangen 22/12).
// "Opfyldt" er dagens test (svar.md 9, svar6 39); det "retfærdige antal" står
// i fair.
export function fairDeviation(n, c, k) {
  const low = Math.floor(c / k);
  const high = c % k === 0 ? low : low + 1;
  return (low > n ? low - n : 0) + (n > high ? n - high : 0);
}

export function poolValueCounts(task, rule) {
  return task.pools.map((pool) => {
    const counts = new Map();
    for (const s of pool.members) {
      const v = rule.textId[s];
      if (v >= 0) counts.set(v, (counts.get(v) || 0) + 1);
    }
    return counts;
  });
}

// Fordel har to mål, der ikke altid er enige: det retfærdige antal (tallet,
// motoren søger efter) og dagens test (det, læreren ser som "opfyldt"). To
// delinger kan begge have tallet 0, mens kun den ene består dagens test. Så
// motoren foretrækker den, står antallet af grupper, der ikke består dagens
// test (misses), som et ekstra sidste trin i rangordenen (levelPlan). Det
// afgør kun mellem delinger, der er lige gode på alt andet. Reglens eget tal
// (value) er uændret, så det stadig er det samme som dommerens.
export function measureDistribute(ctx, rule) {
  const { task, groups, groupPool } = ctx;
  const info = poolValueCounts(task, rule);
  const groupsInPool = task.pools.map(() => 0);
  for (const p of groupPool) groupsInPool[p]++;
  const perGroup = groups.map((members, g) => {
    const p = groupPool[g];
    if (task.pools[p].members.length === 0) return { met: true, value: 0 };
    const counts = info[p];
    const here = new Map();
    for (const s of members) {
      const v = rule.textId[s];
      if (v >= 0) here.set(v, (here.get(v) || 0) + 1);
    }
    const size = members.length;
    let deviation = 0;
    for (const [v, c] of counts) deviation += fairDeviation(here.get(v) || 0, c, groupsInPool[p]);
    // Dagens test: ingen værdi flere gange end ⌈størrelse / antal værdier⌉,
    // og alle værdier med (højst så mange som pladser).
    const valueCount = counts.size;
    let met = true;
    if (valueCount > 0) {
      const maxEach = Math.ceil(size / valueCount);
      for (const count of here.values()) if (count > maxEach) met = false;
      if (here.size < Math.min(valueCount, size)) met = false;
    }
    return { met, value: deviation };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  // Det, læreren ser som "opfyldt" i svaret (250. gennemsyn, Kenneth 6/12):
  // en pulje er i orden, når alle dens grupper består dagens test, ELLER når
  // hver gruppe har sin retfærdige andel af hver værdi (afvigelse 0). Så er
  // grupperne så lige, som klassen tillader. met herunder er stadig dagens
  // test: søgningen og atBestPossible bruger den til at vælge mellem lige
  // retfærdige delinger, så rangordenen er uændret.
  const poolMisses = new Map();
  const poolDeviation = new Map();
  perGroup.forEach((g, i) => {
    const p = groupPool[i];
    if (!g.met) poolMisses.set(p, (poolMisses.get(p) || 0) + 1);
    poolDeviation.set(p, (poolDeviation.get(p) || 0) + g.value);
  });
  const evenAsPossible = [...poolMisses.keys()].every((p) => poolDeviation.get(p) === 0);
  return {
    value,
    best: 0,
    evenAsPossible,
    misses: perGroup.filter((g) => !g.met).length, // grupper, der ikke består dagens test
    met: perGroup.every((g) => g.met),
    groups: perGroup,
    today: todayShare(perGroup),
    fair: { met: value === 0 },
  };
}

// Balancér (6.7): summen af |gruppens snit − puljens snit|. En gruppe uden tal
// er ikke med; færre end to grupper med tal = "ikke målt" (svar4 33).
export function poolMeans(task, rule) {
  return task.pools.map((pool) => {
    const values = numbersOf(rule, pool.members);
    return values.length ? mean(values) : null;
  });
}

// Grænsen for "opfyldt" i én gruppe: Balancérs afstand og Ensartedes varians.
// Søgningen (modules.js) bruger de samme.
export const balanceLimit = (rule) => 0.05 * rule.span + EPSILON;
export const varianceLimit = (rule) => similarityLimit(rule.span) + EPSILON;

export function measureBalance(ctx, rule) {
  const { task, groups, groupPool } = ctx;
  const means = poolMeans(task, rule);
  const limit = balanceLimit(rule);
  let measured = 0;
  const perGroup = groups.map((members, g) => {
    const values = numbersOf(rule, members);
    const target = means[groupPool[g]];
    if (!values.length || target === null) return { met: null, value: 0 };
    measured++;
    const distance = Math.abs(mean(values) - target);
    return { met: distance <= limit, value: distance };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  const met = measured < 2 ? null : perGroup.every((g) => g.met !== false);
  return { value, best: null, met, groups: perGroup };
}

// Ensartede (6.8): summen af gruppernes varians. En gruppe uden tal tæller
// ikke; ingen grupper med tal = "ikke målt" (svar3 21).
export function measureMinimizediff(ctx, rule) {
  let measured = 0;
  const perGroup = ctx.groups.map((members) => {
    const values = numbersOf(rule, members);
    if (!values.length) return { met: null, value: 0 };
    measured++;
    const v = variance(values);
    return { met: similarEnough(rule, values, v), value: v };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  const met = measured === 0 ? null : perGroup.every((g) => g.met !== false);
  return { value, best: null, met, groups: perGroup };
}

// Værditælling til Saml: summen af antal forskellige værdier i grupperne,
// minus det mindst mulige (hver værdi i så få grupper som muligt).
function valueCount(ctx, rule, groupIndexes) {
  const { groups, groupPool } = ctx;
  let distinctSum = 0;
  const poolCounts = new Map(); // pulje → Map(værdi → antal)
  for (const g of groupIndexes) {
    const seen = new Set();
    for (const s of groups[g]) {
      const v = rule.textId[s];
      if (v < 0) continue;
      seen.add(v);
      const p = groupPool[g];
      if (!poolCounts.has(p)) poolCounts.set(p, new Map());
      const counts = poolCounts.get(p);
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    distinctSum += seen.size;
  }
  let bound = 0;
  for (const [p, counts] of poolCounts) {
    const maxSize = Math.max(1, maxSizeInPool(ctx, p));
    for (const c of counts.values()) bound += Math.ceil(c / maxSize);
  }
  return distinctSum - bound;
}

function maxSizeInPool(ctx, p) {
  let max = 0;
  for (const g of ctx.groupsInPool[p] || []) max = Math.max(max, ctx.groups[g].length);
  return max;
}

function distinctTexts(rule, members) {
  const seen = new Set();
  for (const s of members) if (rule.textId[s] >= 0) seen.add(rule.textId[s]);
  return seen.size;
}

// Saml (6.9, svar4 30 og svar5 35).
// - Tekst uden rangering: værditælling.
// - Tal eller rangering: (a) summen af gruppernes varians; (b) værditælling for
//   grupper uden tal.
// met er det nye "opfyldt" (mod det bedst mulige); today er dagens andel.
export function measureGroupSort(ctx, rule) {
  const { groups } = ctx;
  const all = groups.map((_, g) => g);
  if (rule.mode === 'text') {
    const value = valueCount(ctx, rule, all);
    const perGroup = groups.map((members) => {
      const k = distinctTexts(rule, members);
      return { met: k === 0 ? null : k === 1, value: Math.max(0, k - 1) };
    });
    // Værdier for meget i de blandede grupper (0 = alle grupper er rene).
    const mixing = perGroup.reduce((sum, g) => sum + g.value, 0);
    return {
      value,
      best: 0,
      // Opfyldt, når hver gruppe kun har én værdi (519., Kenneth 20/12, og
      // 588., Kenneth 22/12). Tallet afgør det ikke: det kan være 0, selv om
      // en gruppe er blandet (antallene gik ikke op), og 1, selv om ingen er
      // (det regner alle grupper som den største). Så gav to ens kort hver
      // sit mærke.
      met: mixing === 0,
      mixing,
      groups: perGroup,
      parts: { variance: 0, valueCount: value },
      today: todayShare(perGroup),
    };
  }
  let varianceSum = 0;
  const withoutNumbers = [];
  const perGroup = groups.map((members, g) => {
    const values = numbersOf(rule, members);
    if (values.length) {
      const v = variance(values);
      varianceSum += v;
      return { met: similarEnough(rule, values, v), value: v };
    }
    withoutNumbers.push(g);
    const k = distinctTexts(rule, members);
    return { met: k === 0 ? null : k === 1, value: 0 };
  });
  const counted = valueCount(ctx, rule, withoutNumbers);
  const anyMeasured = perGroup.some((g) => g.met !== null);
  const without = new Set(withoutNumbers);
  const numbersOk = perGroup.every((g, i) => without.has(i) || g.met !== false);
  // Grupperne uden tal: som Saml på tekst herover (519.).
  const textOk = counted === 0 || withoutNumbers.every((g) => perGroup[g].met !== false);
  return {
    value: varianceSum,
    best: null,
    met: anyMeasured ? numbersOk && textOk : null,
    groups: perGroup,
    parts: { variance: varianceSum, valueCount: counted },
    today: todayShare(perGroup),
  };
}

function todayShare(perGroup) {
  const measured = perGroup.filter((g) => g.met !== null);
  if (!measured.length) return { share: null, met: null };
  const metCount = measured.filter((g) => g.met).length;
  return { share: metCount / measured.length, met: metCount === measured.length };
}

// Opdel som regel: hvor mange grupper blander puljer? (Er altid 0 hos motoren.)
export function measureSplit(ctx, rule) {
  const perGroup = ctx.groups.map((members) => {
    const values = new Set(members.map((s) => rule.textId[s]));
    return { met: values.size <= 1, value: values.size <= 1 ? 0 : values.size - 1 };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best: 0, met: value === 0, groups: perGroup };
}

export function measureRule(ctx, rule, blocks = []) {
  switch (rule.type) {
    case 'strict_separate':
    case 'separate':
      return measureSeparate(ctx, rule, blocks);
    case 'cluster':
      return measureCluster(ctx, rule);
    case 'distribute':
      return measureDistribute(ctx, rule);
    case 'balance':
      return measureBalance(ctx, rule);
    case 'minimizediff':
      return measureMinimizediff(ctx, rule);
    case 'group_sort':
      return measureGroupSort(ctx, rule);
    case 'aggregate':
      return measureSplit(ctx, rule);
    default:
      return { value: 0, best: null, met: null, groups: [] };
  }
}

function groupIndex(task, groups) {
  const groupOf = new Int32Array(task.n).fill(-1);
  groups.forEach((members, g) => {
    for (const s of members) groupOf[s] = g;
  });
  return groupOf;
}

// ---------------------------------------------------------------------------
// Rangordenen (spec. 7): de tunge trin som hele tal, målene og Saml som ét
// kommatal hver, trinvist vægtet og gjort om til samme skala.

export const GOAL_TYPES = new Set(['distribute', 'balance', 'minimizediff']);
export const BASELINE_SAMPLES = 200;
export const BASELINE_SEED = 20261103;

// ---------------------------------------------------------------------------
// Elever uden værdi spredes (474. og 476. gennemsyn, Kenneths ja 17/12 2026).
// Balancér, Ensartede, Saml og Klyng måler ikke en elev uden værdi i reglens
// kolonne (tom celle, eller en værdi uden for rangeringen). Før lagde motoren
// dem derfor i samme gruppe: en gruppe uden tal tæller ikke under Balancér,
// og under Klyng og Saml blev de tilovers, når de andre blev samlet. Beskeden
// siger "placeres frit", så de skal stå spredt. Ét trin i rangordenen, lige
// to steder, tæller par af elever uden værdi i samme gruppe:
//   - 'blanks' (Balancér og Ensartede) lige før målene. Ellers vinder
//     Balancér ved at samle dem.
//   - 'blanksLate' (Klyng og Saml med tal eller rangering) efter Saml: kun
//     mellem ellers lige gode delinger. Klyng koster det intet.
// Saml på tekst er ikke med, og en liste med præcis de samme elever som en
// Saml på tekst (fx Klyng og Saml på samme kolonne) heller ikke: dér må en
// elev uden værdi ikke tage pladsen fra en værdi (403. og 406. gennemsyn). Med trinnet blev Middel i prøven fra 403.
// kun samlet i 18 af 20 frø (før 20), og de tomme blev alligevel ikke spredt
// på 120 elever (målt 17/12).
//
// Én liste pr. forskellig mængde elever uden værdi (to regler på samme
// kolonne tælles én gang, og en liste for Balancér tæller ikke igen sent).
// En regel, hvor færre end to eller alle elever er uden værdi, giver ingen
// liste. Uden lister er rækken den samme som før.
export const BLANK_TYPES = new Set(['balance', 'minimizediff', 'group_sort', 'cluster']);
const EARLY_BLANK_TYPES = new Set(['balance', 'minimizediff']);

// [{ marked, early }]: early lister først.
export function blankLists(task) {
  if (task.blankLists) return task.blankLists;
  const lists = [];
  const seen = new Set();
  const rules = [...task.rules.filter((r) => EARLY_BLANK_TYPES.has(r.type)), ...task.rules.filter((r) => !EARLY_BLANK_TYPES.has(r.type))];
  // Elever med tom celle under hver Saml på tekst (de lister springes over).
  for (const rule of task.rules) {
    if (rule.type !== 'group_sort' || rule.mode !== 'text') continue;
    let key = '';
    for (let s = 0; s < task.n; s++) key += rule.textId[s] < 0 ? '1' : '0';
    seen.add(key);
  }
  for (const rule of rules) {
    if (!BLANK_TYPES.has(rule.type)) continue;
    if (rule.type === 'group_sort' && rule.mode === 'text') continue;
    // Tal og rangering: et tal mangler. Klyng: en tom celle.
    const byNumber = rule.num !== null;
    const marked = new Uint8Array(task.n);
    let m = 0;
    for (let s = 0; s < task.n; s++) {
      const blank = byNumber ? Number.isNaN(rule.num[s]) : rule.textId[s] < 0;
      if (blank) {
        marked[s] = 1;
        m++;
      }
    }
    if (m < 2 || m === task.n) continue;
    let key = '';
    for (let s = 0; s < task.n; s++) key += marked[s] ? '1' : '0';
    if (seen.has(key)) continue;
    seen.add(key);
    lists.push({ marked, early: EARLY_BLANK_TYPES.has(rule.type) });
  }
  task.blankLists = lists;
  return lists;
}

// Par af elever uden værdi i samme gruppe, listerne for ét trin lagt sammen
// (early: true eller false). Bedst mulige: jævn spredning pr. pulje med
// Skal sammen-blokkene taget med (blockedSpreadPairs, som Adskil).
export function measureBlanks(ctx, blocks = [], early = true) {
  const { task, groups } = ctx;
  let value = 0;
  let best = 0;
  for (const { marked, early: listEarly } of blankLists(task)) {
    if (listEarly !== early) continue;
    for (const members of groups) {
      let count = 0;
      for (const s of members) count += marked[s];
      value += pairs(count);
    }
    task.pools.forEach((pool, p) => {
      let m = 0;
      for (const s of pool.members) m += marked[s];
      const loads = [];
      for (const block of blocks) {
        if (task.poolOf[block[0]] !== p) continue;
        let inBlock = 0;
        for (const s of block) inBlock += marked[s];
        loads.push(inBlock);
      }
      best += blockedSpreadPairs(m, ctx.groupsInPool[p].length, loads);
    });
  }
  return { value, best };
}

// Saml på tekst med tomme celler (588., 22/12 2026). To delinger kan have
// samme tal, selv om kun den ene er ren: med 2 A, 2 B og 4 uden værdi i to
// grupper på 4 tæller både "A A B B" + fire uden værdi og "A A" + "B B" to
// forskellige. Læreren vil have den rene, så gruppernes blanding (mixing) er
// med i det sidste trin i rangordenen, som Fordels test: kun mellem ellers
// lige gode delinger. Uden tomme celler er blandingen givet af tallet, og så
// er reglen ikke med.
export function mayHideMixing(task, rule) {
  if (rule.type !== 'group_sort' || rule.mode !== 'text') return false;
  for (let s = 0; s < task.n; s++) if (rule.textId[s] < 0) return true;
  return false;
}

// Trinenes rækkefølge for en opgave: [{ kind, rule? }]. Bruges både af den
// præcise måling og af søgningens tællere, så de altid står ens.
export function levelPlan(task) {
  const levels = [];
  for (const rule of task.rules) if (rule.type === 'strict_separate') levels.push({ kind: 'heavy', rule: rule.index });
  levels.push({ kind: 'avoid', rule: null });
  // Gerne med én af: kun et trin, når der er sådan en aftale. Så får en
  // klasse uden aftalen præcis samme række som før. I stamgrupper står den
  // lige efter Undgå hinanden. I matrix står den under "højst én fra hver
  // kilde": aftalen må aldrig gøre blandingen af stamgrupperne værre. Den
  // bruges kun, når der er en makker fra en anden kilde at tage med.
  const matrixSources = task.view === 'matrix' && task.matrix;
  if (task.prefer.length && !matrixSources) levels.push({ kind: 'prefer', rule: null });
  if (matrixSources) levels.push({ kind: 'sources', rule: null });
  if (task.prefer.length && matrixSources) levels.push({ kind: 'prefer', rule: null });
  for (const rule of task.rules) {
    if (rule.type === 'separate' || rule.type === 'cluster') levels.push({ kind: 'heavy', rule: rule.index });
  }
  // Elever uden værdi spredes (se measureBlanks).
  const blanks = blankLists(task);
  if (blanks.some((l) => l.early)) levels.push({ kind: 'blanks', rule: null });
  // Målene: først om hver regel er opfyldt, i opskriftens rækkefølge (545.,
  // se goalUnmet), derefter den vægtede sum.
  for (const rule of task.rules) if (GOAL_TYPES.has(rule.type)) levels.push({ kind: 'goalMet', rule: rule.index });
  levels.push({ kind: 'goals', rule: null });
  levels.push({ kind: 'collect', rule: null });
  if (blanks.some((l) => !l.early)) levels.push({ kind: 'blanksLate', rule: null });
  // Fordels dagens test og Samls blanding ved tomme celler (mayHideMixing):
  // kun til at vælge mellem ellers lige gode delinger.
  if (task.rules.some((rule) => rule.type === 'distribute' || mayHideMixing(task, rule))) levels.push({ kind: 'today', rule: null });
  return levels;
}

// Er et mål opfyldt? (545., Kenneths ja 21/12 2026.) Giver antallet af puljer,
// hvor reglen IKKE er opfyldt; uden Opdel er det 0 eller 1. "Opfyldt" er det,
// læreren ser (shownMet): Balancér og Ensartede har ingen røde grupper, og
// Fordel har ingen, der ikke består dagens test, eller er så lige, som puljen
// tillader. Før var målene kun én vægtet sum. Så kunne den øverste regel være
// rød, selv om den kunne opfyldes, fordi reglerne under den blev lidt pænere.
// En regel, der ikke kan opfyldes, giver det samme tal i alle delinger, så
// den står ikke i vejen for dem under sig.
export function goalUnmet(rule, measure, groupPool) {
  const red = new Set();
  const uneven = new Set();
  measure.groups.forEach((g, i) => {
    if (g.met === false) red.add(groupPool[i]);
    if (g.value > 0) uneven.add(groupPool[i]);
  });
  let pools = 0;
  for (const p of red) if (rule.type !== 'distribute' || uneven.has(p)) pools++;
  return pools;
}

// Vægtene for målene og Saml: med n regler vejer den øverste n … den nederste 1.
export function goalWeights(task) {
  const weights = new Map();
  const goals = task.rules.filter((r) => GOAL_TYPES.has(r.type));
  goals.forEach((r, i) => weights.set(r.index, goals.length - i));
  const collect = task.rules.filter((r) => r.type === 'group_sort');
  collect.forEach((r, i) => weights.set(r.index, collect.length - i));
  return weights;
}

// Tilfældige gyldige gruppedelinger i opdelingens størrelser (spec. 7.3).
export function randomGroupings(task, layout, samples, seed) {
  const random = makeRandom(seed);
  const result = [];
  const poolMembers = layout.wholeTask ? [Array.from({ length: task.n }, (_, i) => i)] : task.pools.map((p) => p.members);
  for (let k = 0; k < samples; k++) {
    const groups = [];
    layout.pools.forEach((pool, p) => {
      const order = shuffleInPlace(random, poolMembers[p].slice());
      let at = 0;
      for (const size of pool.sizes) {
        groups.push(order.slice(at, at + size));
        at += size;
      }
    });
    result.push(groups);
  }
  return result;
}

// "Hvor skæv er en tilfældig gruppedeling" pr. mål og pr. Saml-del.
export function computeBaselines(task, layout, groupPool, samples = BASELINE_SAMPLES, seed = BASELINE_SEED) {
  const goalRules = task.rules.filter((r) => GOAL_TYPES.has(r.type) || r.type === 'group_sort');
  const baselines = new Map();
  if (!goalRules.length || layout.total <= 0) return baselines;
  const sums = new Map(goalRules.map((r) => [r.index, { value: 0, variance: 0, valueCount: 0 }]));
  const groupings = randomGroupings(task, layout, samples, seed);
  for (const groups of groupings) {
    const ctx = makeContext(task, groups, groupPool);
    for (const rule of goalRules) {
      const m = measureRule(ctx, rule);
      const sum = sums.get(rule.index);
      sum.value += m.value;
      if (m.parts) {
        sum.variance += m.parts.variance;
        sum.valueCount += m.parts.valueCount;
      }
    }
  }
  for (const [index, sum] of sums) {
    baselines.set(index, {
      value: sum.value / groupings.length,
      variance: sum.variance / groupings.length,
      valueCount: sum.valueCount / groupings.length,
    });
  }
  return baselines;
}

function scaled(value, baseline) {
  return baseline > 0 ? value / baseline : 0;
}

export function normalizedGoal(rule, measure, baseline) {
  if (!baseline) return 0;
  if (rule.type === 'group_sort' && measure.parts) {
    return scaled(measure.parts.variance, baseline.variance) + scaled(measure.parts.valueCount, baseline.valueCount);
  }
  return scaled(measure.value, baseline.value);
}

// Hele bedømmelsen af en gruppedeling: målingerne pr. regel, Undgå, kilderne
// og rangordens-rækken (vector), som to delinger sammenlignes på.
// options.tieBreak: false giver rækken uden det sidste trin ('today': Fordels
// test og Samls blanding), som dommerens.
export function evaluate(task, groups, groupPool, blocks, baselines, options = {}) {
  const tieBreak = options.tieBreak !== false;
  const ctx = makeContext(task, groups, groupPool);
  const results = task.rules.map((rule) => measureRule(ctx, rule, blocks));
  const avoid = measureAvoid(ctx);
  const prefer = measurePrefer(ctx, blocks, avoid.value === 0);
  const sources = task.view === 'matrix' && task.matrix ? measureMatrixSources(ctx) : null;
  const lists = blankLists(task);
  const blanks = lists.some((l) => l.early) ? measureBlanks(ctx, blocks, true) : null;
  const blanksLate = lists.some((l) => !l.early) ? measureBlanks(ctx, blocks, false) : null;
  const weights = goalWeights(task);
  const vector = [];
  for (const level of levelPlan(task)) {
    if (level.kind === 'heavy') vector.push(results[level.rule].value);
    else if (level.kind === 'goalMet') vector.push(goalUnmet(task.rules[level.rule], results[level.rule], groupPool));
    else if (level.kind === 'avoid') vector.push(avoid.value);
    else if (level.kind === 'prefer') vector.push(prefer.value);
    else if (level.kind === 'sources') vector.push(sources.value);
    else if (level.kind === 'blanks') vector.push(blanks.value);
    else if (level.kind === 'blanksLate') vector.push(blanksLate.value);
    else if (level.kind === 'today') {
      if (!tieBreak) continue;
      let misses = 0;
      for (const rule of task.rules) {
        if (rule.type === 'distribute') misses += results[rule.index].misses;
        else if (mayHideMixing(task, rule)) misses += results[rule.index].mixing;
      }
      vector.push(misses);
    } else {
      let sum = 0;
      for (const rule of task.rules) {
        const isGoal = level.kind === 'goals' ? GOAL_TYPES.has(rule.type) : rule.type === 'group_sort';
        if (!isGoal) continue;
        sum += weights.get(rule.index) * normalizedGoal(rule, results[rule.index], baselines.get(rule.index));
      }
      vector.push(sum);
    }
  }
  return { results, avoid, prefer, sources, blanks, blanksLate, vector, groupPool };
}

// Er en værdi nede på en grænse fra bounds.js? (Lidt luft for afrunding.)
export function atBound(value, bound) {
  return value <= bound + EPSILON * Math.max(1, Math.abs(bound));
}

// Sammenligner to rækker: negativ, hvis a er bedst; positiv, hvis b er bedst.
export function compareVectors(a, b, tolerance = 1e-9) {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (Math.abs(x - y) > tolerance * Math.max(1, Math.abs(x), Math.abs(y))) return x < y ? -1 : 1;
  }
  return 0;
}

// Har alle regler nået det bedst mulige? (Så kan flere forsøg ikke gøre det
// bedre, spec. 11.2.) En regel uden kendt grænse er aldrig "ved grænsen",
// medmindre den er 0. bounds er grænserne fra bounds.js (kan mangle): for
// Balancér, Klyng og Saml på tekst er bound.value det mindst mulige tal
// (Saml: kritisk gennemgang 2.6, gruppernes størrelser er taget med).
// Fordel er først ved det bedst mulige, når den også består dagens test, eller
// når bounds viser, at der i hver pulje ikke kan være færre grupper uden om
// dagens test, end der er nu.
export function atBestPossible(task, evaluation, bounds = null) {
  for (const rule of task.rules) {
    const r = evaluation.results[rule.index];
    if (rule.type === 'aggregate') continue;
    const bound = bounds ? bounds.get(rule.index) : null;
    // Balancér kan have det mindst mulige tal og stadig være rød: én gruppe
    // lidt over grænsen, hvor to lige under også var muligt. Så er det kun
    // det bedste, hvis lige så mange puljer beviseligt må være røde (545.).
    if (rule.type === 'balance' && bound && goalUnmet(rule, r, evaluation.groupPool) > bound.badPools) return false;
    // I hver pulje må der ikke være flere grupper uden om dagens test, end
    // der beviseligt må være (bounds.js minMisses). Før var det nok, at
    // puljen ikke kunne bestå i ALLE grupper; så stoppede motoren også med 2
    // grupper uden om, hvor 1 var nok.
    if (rule.type === 'distribute' && r.met === false) {
      if (!bound || !bound.minMisses) return false;
      const misses = new Int32Array(bound.minMisses.length);
      r.groups.forEach((g, i) => {
        if (g.met === false) misses[bound.groupPool[i]]++;
      });
      if (misses.some((count, p) => count > bound.minMisses[p])) return false;
    }
    // Saml på tekst med tomme celler: samme tal, men måske en renere deling.
    if (bound && bound.mixing !== undefined && r.mixing > bound.mixing) return false;
    if (bound && bound.value !== undefined) {
      if (!atBound(r.value, bound.value)) return false;
    } else if (r.best === null || r.best === undefined) {
      if (r.value > EPSILON) return false;
      if (rule.type === 'group_sort' && r.parts && r.parts.valueCount > 0) return false;
    } else if (r.value > r.best + EPSILON) return false;
  }
  if (evaluation.avoid.value > evaluation.avoid.best) return false;
  if (evaluation.prefer && evaluation.prefer.value > evaluation.prefer.best) return false;
  if (evaluation.sources && evaluation.sources.value > evaluation.sources.best) return false;
  if (evaluation.blanks && evaluation.blanks.value > evaluation.blanks.best) return false;
  if (evaluation.blanksLate && evaluation.blanksLate.value > evaluation.blanksLate.best) return false;
  return true;
}
