// Målingerne: hvad dommeren tæller for hver regel (specifikation afsnit 16).
//
// Hver målefunktion får en "kontekst" (opgaven og grupperne) og giver:
//   value    – det rå tal (0 = perfekt),
//   best     – det bedst mulige (en nedre grænse), eller null, hvis den ikke kendes,
//   met      – opfyldt for hele reglen: true, false eller null ("ikke målt"),
//   groups   – pr. gruppe: { met, value } (met kan være null: tæller ikke).
// Alt måles inden for hver pulje og lægges sammen.

import { poolOfGroup } from './task.mjs';
import { canPack } from './feasibility.mjs';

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

// Det bedst mulige, når Skal sammen-blokkene allerede binder loads[i]
// markerede sammen (484. gennemsyn): hver blok i sin gruppe, og resten lægges
// én ad gangen i den gruppe, der har færrest. Motoren regner det samme med
// vandfyldning (engine/rules.js blockedSpreadPairs); her er det bevidst den
// enkle vej. Flere blokke end grupper: max(jævn spredning, blokkenes par).
export function blockedSpreadPairs(m, k, loads) {
  const used = loads.filter((x) => x > 0);
  const forced = used.reduce((sum, x) => sum + pairs(x), 0);
  if (!used.length) return evenSpreadPairs(m, k);
  if (used.length > k) return Math.max(evenSpreadPairs(m, k), forced);
  const groups = [...used, ...new Array(k - used.length).fill(0)];
  let rest = m - used.reduce((sum, x) => sum + x, 0);
  for (; rest > 0; rest--) {
    let low = 0;
    for (let g = 1; g < k; g++) if (groups[g] < groups[low]) low = g;
    groups[low]++;
  }
  return groups.reduce((sum, x) => sum + pairs(x), 0);
}

// Skal sammen-listerne lagt sammen, når de deler en elev (A+B og B+C er én
// blok), kun med elever i dannelsen. Bruges af grænsen ovenfor, så en elev
// ikke tælles i to blokke.
function mergedTogether(task) {
  const known = new Set(task.ids);
  let blocks = [];
  for (const list of task.together) {
    let block = new Set(list.filter((id) => known.has(id)));
    if (!block.size) continue;
    const rest = [];
    for (const other of blocks) {
      if ([...other].some((id) => block.has(id))) block = new Set([...block, ...other]);
      else rest.push(other);
    }
    blocks = [...rest, block];
  }
  return blocks.map((block) => [...block]);
}

// Konteksten: grupperne som lister af elev-id'er, og hvilken pulje hver gruppe
// hører til.
export function makeContext(task, groups) {
  const groupPools = groups.map((members) => poolOfGroup(task, members));
  const groupsInPool = new Map();
  groupPools.forEach((key, i) => {
    if (!groupsInPool.has(key)) groupsInPool.set(key, []);
    groupsInPool.get(key).push(i);
  });
  return { task, groups, groupPools, groupsInPool };
}

function groupCountInPool(ctx, key) {
  return (ctx.groupsInPool.get(key) || []).length;
}

function maxSizeInPool(ctx, key) {
  let max = 0;
  for (const i of ctx.groupsInPool.get(key) || []) max = Math.max(max, ctx.groups[i].length);
  return max;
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

const EPSILON = 1e-9;

// ---------------------------------------------------------------------------
// Adskil altid og Adskil: højst én elev med nogen af de valgte værdier pr.
// gruppe. Tælles i par.
export function measureSeparate(ctx, rule) {
  const { task, groups } = ctx;
  const marked = (id) => rule.values.has(rule.textOf.get(id));
  const perGroup = groups.map((members) => {
    const count = members.filter(marked).length;
    return { met: count <= 1, value: pairs(count) };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);

  // Bedst mulige: jævn spredning pr. pulje med Skal sammen-blokkene taget med.
  let best = 0;
  for (const pool of task.pools.values()) {
    const m = pool.ids.filter(marked).length;
    const loads = mergedTogether(task).map((block) => block.filter((id) => task.poolKeyOf.get(id) === pool.key && marked(id)).length);
    best += blockedSpreadPairs(m, groupCountInPool(ctx, pool.key), loads);
  }
  return { value, best, met: value === 0, groups: perGroup };
}

// Undgå hinanden: alle aftaler som ét tal. Tælles i par.
export function measureAvoid(ctx) {
  const { task, groups } = ctx;
  const groupOf = new Map();
  groups.forEach((members, i) => members.forEach((id) => groupOf.set(id, i)));
  const perGroup = groups.map(() => ({ met: true, value: 0 }));
  let best = 0;
  for (const list of task.avoid) {
    const counts = new Map();
    for (const id of list) {
      if (!groupOf.has(id)) continue;
      const g = groupOf.get(id);
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    for (const [g, count] of counts) {
      perGroup[g].value += pairs(count);
      if (count > 1) perGroup[g].met = false;
    }
    for (const pool of task.pools.values()) {
      const m = list.filter((id) => task.poolKeyOf.get(id) === pool.key).length;
      best += evenSpreadPairs(m, groupCountInPool(ctx, pool.key));
    }
  }
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best, met: value === 0, groups: perGroup };
}

// Gerne med én af: antal aftaler, hvor hovedpersonen (listens første) ikke
// står i gruppe med nogen af de andre på listen. Elever uden for dannelsen
// tæller ikke. Bedst mulige: 1 for en aftale, hvor ingen makker er i
// hovedpersonens pulje uden en Undgå hinanden-aftale med hovedpersonen (og
// med plads til begges Skal sammen-blokke, se blocksAllow), eller ingen
// gruppe i puljen har plads til to. I matrix kan en makker heller ikke
// nås, når den står i samme kilde som hovedpersonen, og kilden kan spredes
// med højst én i hver gruppe (kilderne vejer tungere). Er en Undgå hinanden
// brudt i svaret, skiller den ikke længere nogen med sikkerhed.
export function measurePrefer(ctx) {
  const { task, groups } = ctx;
  const avoidKept = measureAvoid(ctx).value === 0;
  const groupOf = new Map();
  groups.forEach((members, i) => members.forEach((id) => groupOf.set(id, i)));
  const perGroup = groups.map(() => ({ met: true, value: 0 }));
  // Skal sammen-blokkene (kun uden matrix), lagt sammen, når to aftaler deler
  // en elev, også en fraværende (som motoren: først sammen, så filtreret).
  // En bloks størrelse tæller kun elever, der står i grupperne og ikke er låst.
  const blockOf = new Map();
  const members = [];
  if (task.view !== 'matrix') {
    for (const list of task.together) {
      const joined = new Set(list);
      for (const id of list) {
        if (!blockOf.has(id)) continue;
        for (const other of members[blockOf.get(id)]) joined.add(other);
      }
      const b = members.length;
      members.push(joined);
      for (const id of joined) blockOf.set(id, b);
    }
  }
  const blockSize = (id) => {
    if (!blockOf.has(id)) return 1;
    let size = 0;
    for (const other of members[blockOf.get(id)]) if (groupOf.has(other) && !task.lockedIds.has(other)) size++;
    return Math.max(1, size);
  };
  // Kan main og id stå i samme gruppe, når blokkene flyttes samlet? Samme
  // blok: altid. Ellers lægges deres blokke sammen til én, og puljens blokke
  // skal kunne pakkes i gruppernes frie pladser (låste elever tæller ikke).
  // Loftet (null) tæller som "kan", så det bedst mulige er en nedre grænse.
  const blocksAllow = (main, id, key) => {
    const bm = blockOf.get(main);
    const bi = blockOf.get(id);
    if (bm !== undefined && bm === bi) return true;
    const capacities = (ctx.groupsInPool.get(key) || [])
      .map((i) => groups[i].filter((x) => !task.lockedIds.has(x)).length);
    const merged = blockSize(main) + blockSize(id);
    if (merged > Math.max(0, ...capacities)) return false;
    const others = [];
    for (const b of new Set(blockOf.values())) {
      if (b === bm || b === bi) continue;
      const present = [...members[b]].filter((x) => groupOf.has(x) && !task.lockedIds.has(x));
      if (present.length >= 2 && task.poolKeyOf.get(present[0]) === key) others.push(present.length);
    }
    return !others.length || canPack([merged, ...others], capacities) !== false;
  };
  let best = 0;
  for (const list of task.prefer) {
    const [main, ...rest] = list;
    if (!groupOf.has(main)) continue;
    const partners = rest.filter((id) => id !== main && groupOf.has(id));
    if (!partners.length) continue;
    const g = groupOf.get(main);
    if (!partners.some((id) => groupOf.get(id) === g)) {
      perGroup[g].value++;
      perGroup[g].met = false;
    }
    const key = task.poolKeyOf.get(main);
    const biggest = maxSizeInPool(ctx, key);
    // Til at nå: samme pulje, ingen Undgå hinanden-aftale med hovedpersonen,
    // og plads til begges Skal sammen-blokke (se blocksAllow).
    const reachable = partners.some((id) => task.poolKeyOf.get(id) === key
      && !(avoidKept && task.avoid.some((list) => list.includes(id) && list.includes(main)))
      && !spreadSameSource(task, main, id, groups.length)
      && blocksAllow(main, id, key));
    if (!reachable || biggest < 2) best++;
  }
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best, met: value === 0, groups: perGroup };
}

// Matrix: står a og b i samme kilde, og kan kilden spredes med højst én i
// hver af de k grupper?
function spreadSameSource(task, a, b, k) {
  if (task.view !== 'matrix' || !task.matrix) return false;
  const src = task.matrix.sourceOf.get(a);
  if (src === undefined || task.matrix.sourceOf.get(b) !== src) return false;
  return evenSpreadPairs(task.matrix.sources.get(src).ids.length, k) === 0;
}

// Matrix: "højst én fra hver kilde". Tælles i par.
export function measureMatrixSources(ctx) {
  const { task, groups } = ctx;
  const sourceOf = task.matrix.sourceOf;
  const perGroup = groups.map((members) => {
    const counts = new Map();
    for (const id of members) {
      const s = sourceOf.get(id);
      if (s === undefined) continue;
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    let value = 0;
    for (const count of counts.values()) value += pairs(count);
    return { met: value === 0, value };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  let best = 0;
  for (const source of task.matrix.sources.values()) {
    best += evenSpreadPairs(source.ids.length, groups.length);
  }
  return { value, best, met: value === 0, groups: perGroup };
}

// Klyng: antal elever, der står alene med deres værdi i gruppen.
export function measureCluster(ctx, rule) {
  const { task, groups } = ctx;
  const perGroup = groups.map((members) => {
    const counts = new Map();
    for (const id of members) {
      const v = rule.textOf.get(id);
      if (v === null || v === undefined) continue;
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    let alone = 0;
    for (const count of counts.values()) if (count === 1) alone++;
    return { met: alone === 0, value: alone };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  // Bedst mulige: en værdi, kun én elev i puljen har, kan ikke klynges.
  let best = 0;
  for (const pool of task.pools.values()) {
    const counts = new Map();
    for (const id of pool.ids) {
      const v = rule.textOf.get(id);
      if (v !== null) counts.set(v, (counts.get(v) || 0) + 1);
    }
    for (const count of counts.values()) if (count === 1) best++;
  }
  return { value, best, met: value === 0, groups: perGroup };
}

// Fordel: afstanden uden for det "retfærdige" spænd ⌊f⌋…⌈f⌉, hvor
// f = (antal i puljen med værdien) / (puljens antal grupper).
export function measureDistribute(ctx, rule) {
  const { task, groups, groupPools } = ctx;
  const poolInfo = new Map();
  for (const pool of task.pools.values()) {
    const counts = new Map();
    for (const id of pool.ids) {
      const v = rule.textOf.get(id);
      if (v !== null) counts.set(v, (counts.get(v) || 0) + 1);
    }
    poolInfo.set(pool.key, { size: pool.ids.length, counts });
  }
  const perGroup = groups.map((members, i) => {
    const info = poolInfo.get(groupPools[i]);
    if (!info || info.size === 0) return { met: true, value: 0 };
    const here = new Map();
    for (const id of members) {
      const v = rule.textOf.get(id);
      if (v !== null && v !== undefined) here.set(v, (here.get(v) || 0) + 1);
    }
    const s = members.length;
    // Det retfærdige spænd: c elever med værdien i puljens k grupper giver
    // ⌊c / k⌋ eller ⌈c / k⌉ i hver (spec. 6.6: 13 piger i 6 grupper er 2 eller 3).
    const k = groupPools.filter((key) => key === groupPools[i]).length;
    let deviation = 0;
    for (const [v, c] of info.counts) {
      const n = here.get(v) || 0;
      deviation += Math.max(0, Math.floor(c / k) - n, n - Math.ceil(c / k));
    }
    // "Opfyldt" som i dag (svar.md 9): ingen værdi flere gange end
    // ⌈størrelse / antal værdier⌉, og alle værdier med (højst så mange som pladser).
    const valueCount = info.counts.size;
    let met = true;
    if (valueCount > 0) {
      const maxEach = Math.ceil(s / valueCount);
      for (const count of here.values()) if (count > maxEach) met = false;
      if (here.size < Math.min(valueCount, s)) met = false;
    }
    return { met, value: deviation };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  // met er dagens test (spec. 6.6). Ved siden af: dagens andel af opfyldte
  // grupper og det nye "retfærdige antal" (svar6 39), som ved Saml.
  return {
    value,
    best: 0,
    met: perGroup.every((g) => g.met),
    groups: perGroup,
    today: todayShare(perGroup),
    fair: { met: value === 0 },
  };
}

// Fælles for talreglerne: gruppens tal (kun elever med et tal).
function numbersOf(rule, members) {
  const values = [];
  for (const id of members) {
    const v = rule.numberOf.get(id);
    if (v !== null && v !== undefined) values.push(v);
  }
  return values;
}

// Balancér: summen af |gruppens snit − puljens snit|. En gruppe uden tal er
// ikke med; færre end to grupper med tal = "ikke målt" (svar4 33).
export function measureBalance(ctx, rule) {
  const { task, groups, groupPools } = ctx;
  const poolMean = new Map();
  for (const pool of task.pools.values()) {
    const values = numbersOf(rule, pool.ids);
    poolMean.set(pool.key, values.length ? mean(values) : null);
  }
  const tolerance = 0.05 * rule.span;
  let measured = 0;
  const perGroup = groups.map((members, i) => {
    const values = numbersOf(rule, members);
    const target = poolMean.get(groupPools[i]);
    if (!values.length || target === null || target === undefined) return { met: null, value: 0 };
    measured++;
    const distance = Math.abs(mean(values) - target);
    return { met: distance <= tolerance + EPSILON, value: distance };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  const met = measured < 2 ? null : perGroup.every((g) => g.met !== false);
  return { value, best: null, met, groups: perGroup };
}

// Grænsen for "ensartet nok" (spec. 6.8): varians ≤ max(1; 0,1 · (spænd/2)²).
export function similarityLimit(span) {
  return Math.max(1, 0.1 * (span / 2) * (span / 2));
}

// Er en gruppe "ensartet nok" (Ensartede og Saml med tal)? Med trin (stepped i
// task.mjs: en rangering eller små hele tal): ingen er mere end ét trin fra
// hinanden (Lav og Middel ja, Lav og Høj nej; 1 og 2 ja, 1 og 3 nej). Ellers er
// variansen under grænsen ovenfor. Før gjaldt grænsen
// også rangeringer, men med tre trin er den størst mulige varians netop 1,
// så enhver gruppe var "ensartet nok" (426. gennemsyn, Kenneths ja 17/12 2026).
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
  return v <= similarityLimit(rule.span) + EPSILON;
}

// Ensartede: summen af gruppernes varians. En gruppe uden tal tæller ikke;
// ingen grupper med tal = "ikke målt" (svar3 21).
export function measureMinimizediff(ctx, rule) {
  const { groups } = ctx;
  let measured = 0;
  const perGroup = groups.map((members) => {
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
function valueCount(ctx, rule, groupIndexes, includeStudent) {
  const { groups, groupPools } = ctx;
  let distinctSum = 0;
  const poolCounts = new Map(); // puljenøgle → Map(værdi → antal)
  for (const i of groupIndexes) {
    const seen = new Set();
    for (const id of groups[i]) {
      if (!includeStudent(id)) continue;
      const v = rule.textOf.get(id);
      if (v === null || v === undefined) continue;
      seen.add(v);
      const key = groupPools[i];
      if (!poolCounts.has(key)) poolCounts.set(key, new Map());
      const counts = poolCounts.get(key);
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    distinctSum += seen.size;
  }
  let bound = 0;
  for (const [key, counts] of poolCounts) {
    const maxSize = Math.max(1, maxSizeInPool(ctx, key));
    for (const c of counts.values()) bound += Math.ceil(c / maxSize);
  }
  return distinctSum - bound;
}

// Saml (spec. 6.9, svar4 30 og svar5 35).
// - Tekst uden rangering: værditælling.
// - Tal eller rangering: (a) summen af gruppernes varians; (b) værditælling for
//   grupper uden tal.
// Giver både det nye "opfyldt" (mod det bedst mulige) og dagens andel af
// opfyldte grupper (today).
export function measureGroupSort(ctx, rule) {
  const { groups } = ctx;
  const all = groups.map((_, i) => i);
  if (rule.mode === 'text') {
    const value = valueCount(ctx, rule, all, () => true);
    const perGroup = groups.map((members) => {
      const seen = new Set(members.map((id) => rule.textOf.get(id)).filter((v) => v !== null && v !== undefined));
      return { met: seen.size === 0 ? null : seen.size === 1, value: Math.max(0, seen.size - 1) };
    });
    return {
      value,
      best: 0,
      // Opfyldt, når hver gruppe kun har én værdi (519. og 588., Kenneth
      // 20/12 og 22/12). Tallet kan være 0 med en blandet gruppe og 1 uden.
      met: perGroup.every((g) => g.met !== false),
      groups: perGroup,
      parts: { variance: 0, valueCount: value },
      today: todayShare(perGroup),
    };
  }
  let varianceSum = 0;
  const withoutNumbers = [];
  const perGroup = groups.map((members, i) => {
    const values = numbersOf(rule, members);
    if (values.length) {
      const v = variance(values);
      varianceSum += v;
      return { met: similarEnough(rule, values, v), value: v };
    }
    withoutNumbers.push(i);
    const seen = new Set(members.map((id) => rule.textOf.get(id)).filter((v) => v !== null && v !== undefined));
    return { met: seen.size === 0 ? null : seen.size === 1, value: 0 };
  });
  const counted = valueCount(ctx, rule, withoutNumbers, () => true);
  const anyMeasured = perGroup.some((g) => g.met !== null);
  const numbersOk = perGroup.every((g, i) => withoutNumbers.includes(i) || g.met !== false);
  // Grupperne uden tal: som Saml på tekst herover (519.).
  const textOk = counted === 0 || withoutNumbers.every((i) => perGroup[i].met !== false);
  return {
    value: varianceSum,
    best: null,
    met: anyMeasured ? numbersOk && textOk : null,
    groups: perGroup,
    parts: { variance: varianceSum, valueCount: counted },
    today: todayShare(perGroup),
  };
}

// Dagens "opfyldt" for Saml: andelen af grupper, der er opfyldt.
function todayShare(perGroup) {
  const measured = perGroup.filter((g) => g.met !== null);
  if (!measured.length) return { share: null, met: null };
  const metCount = measured.filter((g) => g.met).length;
  return { share: metCount / measured.length, met: metCount === measured.length };
}

// Opdel som regel: hvor mange grupper blander puljer? (Er også en fast kontrol.)
export function measureSplit(ctx, rule) {
  const perGroup = ctx.groups.map((members) => {
    const values = new Set(members.map((id) => rule.textOf.get(id) ?? ''));
    return { met: values.size <= 1, value: values.size <= 1 ? 0 : values.size - 1 };
  });
  const value = perGroup.reduce((sum, g) => sum + g.value, 0);
  return { value, best: 0, met: value === 0, groups: perGroup };
}

// Vælger den rigtige målefunktion til en regel.
// Elever uden værdi spredes (474. og 476. gennemsyn, 17/12 2026). Balancér,
// Ensartede, Saml og Klyng måler ikke en elev uden værdi i reglens kolonne
// (tom celle, eller en værdi uden for rangeringen). Her tælles par af den
// slags elever i samme gruppe, som ved Adskil. To trin i rangordenen:
// Balancér og Ensartede lige før målene ("early"), Klyng og Saml med tal
// eller rangering efter Saml. Saml på tekst er ikke med (403. gennemsyn: en
// elev uden værdi må ikke tage pladsen fra en værdi), og heller ikke de samme
// elever, når der også er en Saml på tekst.
// Én liste pr. forskellig mængde elever; færre end to eller alle uden værdi
// giver ingen liste.
const EARLY_BLANK = new Set(['balance', 'minimizediff']);
const LATE_BLANK = new Set(['cluster', 'group_sort']);

export function blankSets(task) {
  const out = [];
  const seen = new Set();
  const ordered = [...task.rules.filter((r) => EARLY_BLANK.has(r.type)), ...task.rules.filter((r) => LATE_BLANK.has(r.type))];
  // Samme elever som en Saml på tekst: Saml vinder, der spredes ikke.
  for (const rule of task.rules) {
    if (rule.type !== 'group_sort' || rule.mode !== 'text') continue;
    seen.add(task.ids.filter((id) => rule.textOf.get(id) === null || rule.textOf.get(id) === undefined).sort().join('|'));
  }
  for (const rule of ordered) {
    if (rule.type === 'group_sort' && rule.mode === 'text') continue;
    const byText = rule.type === 'cluster';
    const blank = task.ids.filter((id) => {
      const v = byText ? rule.textOf.get(id) : rule.numberOf.get(id);
      return v === null || v === undefined;
    });
    if (blank.length < 2 || blank.length === task.ids.length) continue;
    const key = blank.slice().sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ids: new Set(blank), early: EARLY_BLANK.has(rule.type) });
  }
  return out;
}

export function measureBlanks(ctx, early) {
  const { task, groups } = ctx;
  let value = 0;
  let best = 0;
  for (const set of blankSets(task)) {
    if (set.early !== early) continue;
    for (const members of groups) value += pairs(members.filter((id) => set.ids.has(id)).length);
    for (const pool of task.pools.values()) {
      const m = pool.ids.filter((id) => set.ids.has(id)).length;
      const loads = mergedTogether(task).map((block) => block.filter((id) => task.poolKeyOf.get(id) === pool.key && set.ids.has(id)).length);
      best += blockedSpreadPairs(m, groupCountInPool(ctx, pool.key), loads);
    }
  }
  return { value, best };
}

export function measureRule(ctx, rule) {
  switch (rule.type) {
    case 'strict_separate':
    case 'separate':
      return measureSeparate(ctx, rule);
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
      return { value: 0, best: null, met: null, groups: [], unknownType: true };
  }
}
