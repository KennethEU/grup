// Grænser for Balancér: hvor godt kan det overhovedet blive? Og for Fordel:
// kan dagens test overhovedet bestås (se fordelBound nederst)?
// Klyng og Saml på tekst har også en grænse (clusterBound og collectBound).
//
// Målingen af Balancér (rules.js) kender ikke det bedst mulige. Her regnes en
// nedre grænse, som er billig og altid gyldig (den kan være for lav, aldrig for
// høj). Den bruges to steder:
//   - beskeden siger "Det kunne ikke undgås", når grænsen er nået,
//   - motoren stopper, når alle regler er ved det bedst mulige.
//
// Idéen: er alle tal hele tal (rangeringer er altid 1, 2, 3 …), er hver gruppes
// sum også et helt tal. En gruppe med 4 tal kan kun have snit 2,00, 2,25, 2,50
// … Og summerne for alle grupper i puljen skal tilsammen give puljens sum.
// Eksempel: 23 tal med summen 47 (snit 2,04) i fem grupper med 4 tal og én med
// 3. Inden for 5 % kræver sum 8 (fire tal) og 6 (tre tal), men 5 · 8 + 6 = 46,
// ikke 47. Så mindst én gruppe må ligge uden for, uanset hvordan man deler.
//
// Udregningen går gruppe for gruppe og husker, hvor meget af puljens sum (og
// hvor mange elever uden tal) der er brugt. Hvilke tal der findes, ser den
// kun på som "mindste og største mulige sum"; det gør grænsen lidt lavere,
// men stadig gyldig. Skal sammen og låste grupper ses der bort fra af samme
// grund.

import { poolMeans, poolValueCounts, clusterPoolBest } from './rules.js';

const EPSILON = 1e-9;
// Højst så mange regneskridt pr. regel; ellers ingen grænse (null).
const WORK_LIMIT = 30000000;

// Map(regelnummer → grænse):
//   Balancér: { value, minBad }
//     value  – den mindst mulige sum af afstande (samme mål som reglen),
//     minBad – det mindst mulige antal grupper uden for de 5 %.
//   Fordel: { todayImpossible, pools, groups, minMisses, groupPool }
//     minMisses[p] – så mange grupper i pulje p må MINDST falde uden om
//                    dagens test (0 = vi ved ikke, om nogen må),
//     pools[p]     – true, når det er mindst én (dagens test kan ikke bestås
//                    i alle puljens grupper); groups[g] er det samme for
//                    gruppe g's pulje, og groupPool[g] er gruppens pulje,
//     todayImpossible – true, når det gælder mindst én pulje.
//   Klyng: { value, pools }
//     pools[p] – så mange elever i pulje p må MINDST stå alene med deres
//                værdi (clusterMinAlone og clusterOddGroups), value er summen.
//   Saml på tekst: { value, pools }
//     value – det mindst mulige tal for reglen (samme mål som valueCount i
//             rules.js), pools[p] er puljens del (collectBound).
export function computeBounds(task, layout) {
  const bounds = new Map();
  if (layout.wholeTask) return bounds;
  for (const rule of task.rules) {
    if (rule.type === 'distribute') {
      const minMisses = fordelMinMisses(task, layout, rule);
      const pools = minMisses.map((count) => count > 0);
      // Stopreglen kender kun grupperne, så den får hver gruppes pulje med.
      const groupPool = layout.groups.map((g) => g.pool);
      const groups = groupPool.map((p) => pools[p]);
      bounds.set(rule.index, { todayImpossible: pools.some(Boolean), pools, groups, minMisses, groupPool });
      continue;
    }
    if (rule.type === 'cluster') {
      bounds.set(rule.index, clusterBound(task, layout, rule));
      continue;
    }
    // Saml på tekst (kritisk gennemgang 2.6). Med tal måler reglen varians,
    // og dén har ingen grænse her.
    if (rule.type === 'group_sort' && rule.mode === 'text') {
      bounds.set(rule.index, collectBound(task, layout, rule));
      continue;
    }
    if (rule.type !== 'balance') continue;
    const bound = balanceBound(task, layout, rule);
    if (bound) bounds.set(rule.index, bound);
  }
  return bounds;
}

// Klyng: hvor mange elever må MINDST stå alene med deres værdi? (244)
// Målingen (rules.js clusterPoolBest) tæller kun værdier, som én elev har.
// Den ser bort fra gruppernes størrelser, så "3 med samme værdi i grupper på
// 2" fik grænsen 0, selv om én af de tre altid står alene. Motoren stoppede
// så ikke ved det bedste, og beskeden sagde "Prøv at danne igen".
// Her bruges puljens størrelser på to måder, og den højeste grænse gælder:
// clusterMinAlone (par og grupper på 3) og clusterOddGroups (alle størrelser,
// 210. gennemsyn).
export function clusterBound(task, layout, rule) {
  const counts = poolValueCounts(task, rule);
  const pools = task.pools.map((_, p) => clusterPoolBest(task, rule, p));
  for (const pool of layout.pools) {
    const values = [...counts[pool.index].values()];
    // Elever uden værdi i puljen (samme test som measureCluster: textId < 0).
    const withoutValue = task.pools[pool.index].members.filter((s) => rule.textId[s] < 0).length;
    const tighter = Math.max(clusterMinAlone(values, pool.sizes), clusterOddGroups(values, pool.sizes, withoutValue));
    if (tighter > pools[pool.index]) pools[pool.index] = tighter;
  }
  return { value: pools.reduce((sum, v) => sum + v, 0), pools };
}

// Én pulje, alle gruppestørrelser (210. gennemsyn).
// En gruppe med et ulige antal pladser (1, 3, 5 …) kan ikke fyldes alene med
// par og andre klynger af lige størrelse. Skal ingen i gruppen stå alene, må
// den have en klynge på 3 eller flere med et ulige antal (fx 3 eller 5 med
// samme værdi) eller en elev uden værdi. En værdi med c elever kan højst give
// ⌊c/3⌋ sådanne klynger, og hver elev uden værdi kan kun redde én gruppe.
// Så: mindst (antal ulige grupper − klynger på 3 − elever uden værdi)
// grupper har en elev, der står alene.
// Eksempel: 24 elever i 8 grupper på 3 med værdierne 8, 4, 5, 6 og 1 giver
// højst 2 + 1 + 1 + 2 = 6 grupper på 3 med samme værdi, så 2 står alene.
// withoutValue SKAL være det rigtige antal: for få gør grænsen for høj, og
// så siger beskeden "kunne ikke undgås" om noget, der kunne undgås.
export function clusterOddGroups(valueCounts, sizes, withoutValue) {
  const oddGroups = sizes.filter((size) => size % 2 === 1).length;
  let trios = 0;
  for (const count of valueCounts) trios += Math.floor(count / 3);
  return Math.max(0, oddGroups - trios - withoutValue);
}

// Én pulje. valueCounts: hvor mange elever, der har hver værdi; sizes:
// gruppernes størrelser.
// En "klynge" er to eller flere med samme værdi i samme gruppe. To klynger
// fylder mindst 4 pladser, så i en gruppe på højst 3 er der plads til én.
// En værdi med et ulige antal (3, 5 …) kan kun stå uden nogen alene, hvis en
// af dens klynger er på 3 (kun klynger på 2 giver et lige antal). Den klynge
// fylder en hel gruppe på 3, og hver gruppe på 3 kan kun tage én. Så: de
// værdier med ulige antal, der ikke kan få en gruppe på 3, har hver mindst én
// elev alene. Værdier med kun én elev står altid alene.
// Elever uden værdi tæller ikke og ændrer intet ved grænsen.
// Grupper større end 3: 0 ud over enlige værdier (to klynger kan dele en
// gruppe, og så holder argumentet ikke).
export function clusterMinAlone(valueCounts, sizes) {
  let single = 0;
  let oddMany = 0;
  for (const count of valueCounts) {
    if (count === 1) single++;
    else if (count % 2 === 1) oddMany++;
  }
  if (sizes.some((size) => size > 3)) return single;
  const trios = sizes.filter((size) => size === 3).length;
  return single + Math.max(0, oddMany - trios);
}

// Saml på tekst: hvor lavt kan reglens tal komme? (Kritisk gennemgang 2.6.)
// Reglens tal (valueCount i rules.js) er summen af antal forskellige værdier
// i grupperne minus Σ ⌈antal / største gruppe⌉ pr. værdi. Den sidste del ser
// hver værdi for sig og kender ikke gruppernes størrelser. Med 10 Lav, 10
// Middel og 10 Høj i grupper på 5, 5, 4, 4, 4, 4, 4 trækker den 6 fra, men
// det bedste er 8 forskellige (én gruppe må blandes), så tallet kan aldrig
// komme under 2. Uden grænsen sagde beskeden "Prøv at danne igen", og
// motoren brugte hele sin tid på at lede efter et 0, der ikke findes.
// Her regnes det mindst mulige antal forskellige (collectMinDistinct) pr.
// pulje, og det samme fradrag trækkes fra. Skal sammen, Undgå og de andre
// regler ses der bort fra; det gør grænsen lavere, aldrig for høj.
export function collectBound(task, layout, rule) {
  const counts = poolValueCounts(task, rule);
  const pools = task.pools.map(() => 0);
  // Puljerne deler ét budget af skridt, så Opdel i flere puljer ikke koster
  // det mangedobbelte (402. gennemsyn). Hver pulje får en lige stor del af
  // det, der er tilbage, så en dyr pulje ikke tager det hele fra de andre.
  let left = COLLECT_WORK_LIMIT;
  const todo = layout.pools.filter((pool) => pool.sizes.some((size) => size > 0) && counts[pool.index].size > 0);
  todo.forEach((pool, i) => {
    const sizes = pool.sizes.filter((size) => size > 0);
    const values = [...counts[pool.index].values()];
    const budget = { steps: Math.floor(left / (todo.length - i)) };
    const share = budget.steps;
    const least = collectMinDistinct(values, sizes, budget);
    left -= share - Math.max(0, budget.steps);
    // For meget arbejde: puljen får 0, som før (tallet er aldrig under 0).
    if (least === null) return;
    const maxSize = Math.max(...sizes);
    let naive = 0;
    for (const c of values) naive += Math.ceil(c / maxSize);
    pools[pool.index] = Math.max(0, least - naive);
  });
  return { value: pools.reduce((sum, v) => sum + v, 0), pools };
}

// Én pulje: det mindst mulige antal forskellige værdier, lagt sammen over
// grupperne. valueCounts: hvor mange elever, der har hver værdi; sizes:
// gruppernes størrelser. Elever uden værdi fylder de pladser, der er tilbage,
// og tæller ikke.
//
// Beviset. Tegn en deling som et net: en prik for hver værdi og hver gruppe,
// og en streg mellem værdi og gruppe, når værdien står i gruppen. Antal
// streger er netop summen af forskellige værdier i grupperne. Nettet falder i
// stykker (sammenhængende dele). Et stykke med a værdier og b grupper har
// mindst a + b − 1 streger, og værdiernes elever får plads i stykkets
// grupper: summen af antallene er højst summen af størrelserne. Så er
//   streger ≥ antal værdier + Σ (b − 1) over stykkerne,
// og det mindste, der kan lade sig gøre for den sum, er en nedre grænse.
// (Det er også det bedste, når hvert stykke kan lægges som en kæde; det
// prøves mod alle delinger i bounds-exhaustive.test.mjs.)
//
// Udregningen deler værdierne i stykker på alle måder og giver hvert stykke
// så få grupper som muligt. Værdier med samme antal er ens, og grupper med
// samme størrelse er ens, så der regnes på antal af hver slags, ikke på
// hver enkelt. Svarer null, hvis det kræver for mange regneskridt.
// budget.steps (valgfri) er de skridt, der er tilbage; det tælles ned.
export function collectMinDistinct(valueCounts, sizes, budget = { steps: COLLECT_WORK_LIMIT }) {
  // Værdierne som slags: antal → hvor mange værdier har det antal.
  const valueKinds = countKinds(valueCounts);
  const groupKinds = countKinds(sizes);
  const vNeed = valueKinds.map(([, m]) => m);
  const gHave = groupKinds.map(([, m]) => m);
  const vRadix = radixes(vNeed);
  const gRadix = radixes(gHave);
  const vStates = vRadix.total;
  const gStates = gRadix.total;
  // Hvert stykke: et udvalg af værdier og et udvalg af grupper. Alle udvalg
  // skrives op først, så der må ikke være for mange af hver slags (fx 2^k for
  // k værdier, der alle har forskellige antal).
  if (vStates > COLLECT_PICK_LIMIT || gStates > COLLECT_PICK_LIMIT) return null;

  // Alle udvalg af grupper én gang: plads i alt, antal og mindste størrelse.
  const groupPicks = [];
  forEachVector(gHave, (pick) => {
    let room = 0;
    let count = 0;
    let smallest = Infinity;
    pick.forEach((k, i) => {
      if (!k) return;
      room += k * groupKinds[i][0];
      count += k;
      smallest = Math.min(smallest, groupKinds[i][0]);
    });
    if (count) groupPicks.push({ pick: pick.slice(), room, count, smallest, code: encode(pick, gRadix) });
  });
  // Alle udvalg af værdier, med summen af deres antal.
  const valuePicks = [];
  forEachVector(vNeed, (pick) => {
    let sum = 0;
    pick.forEach((k, i) => (sum += k * valueKinds[i][0]));
    if (sum) valuePicks.push({ pick: pick.slice(), sum, code: encode(pick, vRadix) });
  });

  // best(rest af værdierne, rest af grupperne) = mindste Σ (b − 1).
  // Arbejdet tælles i skridt (aldrig i tid), så grænsen er den samme på
  // enhver maskine. Bliver det for meget, gives der op (null).
  const memo = new Map();
  let tooMuch = false;
  const best = (vLeft, gLeft) => {
    if (tooMuch) return Infinity;
    const vCode = encode(vLeft, vRadix);
    if (vCode === 0) return 0;
    const key = vCode * gStates + encode(gLeft, gRadix);
    if (memo.has(key)) return memo.get(key);
    if (memo.size >= COLLECT_MEMO_LIMIT) {
      tooMuch = true;
      return Infinity;
    }
    // Stykket med den første værdi, der er tilbage. Så tælles hver opdeling
    // én gang (rækkefølgen af stykkerne er ligegyldig).
    const first = vLeft.findIndex((k) => k > 0);
    let result = Infinity;
    for (const v of valuePicks) {
      if (--budget.steps < 0) {
        tooMuch = true;
        return Infinity;
      }
      if (!v.pick[first] || v.pick.some((k, i) => k > vLeft[i])) continue;
      for (const g of groupPicks) {
        if (--budget.steps < 0) {
          tooMuch = true;
          return Infinity;
        }
        if (g.room < v.sum) continue;
        // Kun udvalg, hvor ingen gruppe kan undværes: en gruppe mere koster
        // én mere og tager plads fra de andre stykker.
        if (g.room - g.smallest >= v.sum) continue;
        if (g.count - 1 >= result) continue;
        if (g.pick.some((k, i) => k > gLeft[i])) continue;
        const rest = best(vLeft.map((k, i) => k - v.pick[i]), gLeft.map((k, i) => k - g.pick[i]));
        if (g.count - 1 + rest < result) result = g.count - 1 + rest;
      }
    }
    memo.set(key, result);
    return result;
  };
  const extra = best(vNeed, gHave);
  // Et delresultat fra før opgivelsen kan være for højt (ikke det mindste),
  // så det må aldrig bruges som grænse.
  if (tooMuch) return null;
  // Ingen opdeling, der kan rummes: tallene passer ikke sammen (flere elever
  // med værdi end pladser). Så siger vi intet.
  if (!Number.isFinite(extra)) return null;
  return valueCounts.length + extra;
}

// Lofterne for Saml-grænsen pr. pulje. Før var loftet et groft overslag
// (udvalg af værdier² × udvalg af grupper²), og det afviste store hold, der i
// praksis regnes på få ms. Så stod grænsen på 0, motoren kunne ikke se, at den
// var ved det bedste: den brugte alle forsøg, og beskeden sagde aldrig "Det
// kunne ikke undgås" (402. gennemsyn).
// Nu tælles de skridt, der faktisk tages (begge løkker), og alle puljer i
// én regel deler budgettet. Målt i node: 300 elever med op til 5 værdier og
// to gruppestørrelser regnes færdige i alle prøvede (6 til 8 på mindre hold); det
// værste fundne (14 værdier med hver sit antal, også i 3 puljer) giver op
// efter omkring 50 ms. Loftet for udvalg holder optællingen nede (2^k for k
// forskellige antal).
const COLLECT_PICK_LIMIT = 20000; // udvalg af værdier eller af grupper
const COLLECT_MEMO_LIMIT = 200000; // delresultater, der huskes
const COLLECT_WORK_LIMIT = 5000000; // skridt pr. regel, alle puljer tilsammen

// [værdi, hvor mange gange] for hver forskellig værdi, største først.
function countKinds(list) {
  const map = new Map();
  for (const x of list) map.set(x, (map.get(x) || 0) + 1);
  return [...map.entries()].sort((a, b) => b[0] - a[0]);
}

// Blandet talsystem til at give hver vektor (k₀ ≤ m₀, k₁ ≤ m₁ …) ét nummer.
function radixes(limits) {
  const steps = [];
  let total = 1;
  for (const m of limits) {
    steps.push(total);
    total *= m + 1;
  }
  return { steps, total };
}

function encode(vector, radix) {
  let code = 0;
  vector.forEach((k, i) => (code += k * radix.steps[i]));
  return code;
}

// Kald fn med hver vektor fra (0, 0 …) til limits.
function forEachVector(limits, fn) {
  const v = limits.map(() => 0);
  for (;;) {
    fn(v);
    let i = 0;
    while (i < v.length && v[i] === limits[i]) v[i++] = 0;
    if (i === v.length) return;
    v[i]++;
  }
}

// Fordel: hvor mange grupper i hver pulje må MINDST falde uden om dagens
// test? (Dagens test: ingen værdi flere gange end ⌈størrelse / antal værdier⌉,
// og alle værdier med, højst så mange som pladser.) Svarer med ét tal pr.
// pulje. Tallet er en nedre grænse: færre kan aldrig lade sig gøre, men det
// kan være, at endnu flere må falde uden om (fx på grund af andre regler).
export function fordelMinMisses(task, layout, rule) {
  const counts = poolValueCounts(task, rule);
  return layout.pools.map((pool) => minMissesInPool([...counts[pool.index].values()], pool.sizes));
}

// Én pulje. valueCounts: hvor mange elever, der har hver værdi; sizes:
// gruppernes størrelser. Vi prøver f = 0, 1, 2 … grupper uden om og tager det
// første f, som to enkle tælleregler ikke kan afvise:
//   1. Plads: en gruppe, der består, har højst ⌈størrelse / antal værdier⌉ af
//      hver værdi; en gruppe uden om kan rumme hvad som helst. Lader vi de f
//      største grupper falde uden om, er der mest plads. Er en værdi stadig
//      for stor, er f for lille.
//   2. Dækning: en gruppe, der består, skal have alle værdier (højst så mange
//      som pladser), og en værdi kan højst stå i én gruppe pr. elev. Lader vi
//      de f grupper med størst krav falde uden om, er kravet mindst. Kan
//      værdierne stadig ikke række, er f for lille.
// Eksempel: 6 A og 1 B i grupper på 4 og 3. Hver gruppe må have 2 A, så der
// er plads til 4. Én gruppe må falde uden om (4 + 2 = 6 A), og så går det op:
// AAAA + AAB. Svaret er 1.
export function minMissesInPool(valueCounts, sizes) {
  const V = valueCounts.length;
  const k = sizes.length;
  if (V === 0) return 0;
  const largestFirst = sizes.slice().sort((a, b) => b - a);
  const needs = sizes.map((size) => Math.min(V, size)).sort((a, b) => a - b);
  for (let f = 0; f < k; f++) {
    let room = 0;
    for (let i = 0; i < k; i++) room += i < f ? largestFirst[i] : Math.ceil(largestFirst[i] / V);
    if (valueCounts.some((c) => c > room)) continue;
    let need = 0;
    for (let i = 0; i < k - f; i++) need += needs[i];
    const reach = valueCounts.reduce((sum, c) => sum + Math.min(c, k - f), 0);
    if (need > reach) continue;
    return f;
  }
  return k;
}

// Fordel, når hver gruppe har det retfærdige antal (reglens tal er 0): hvor
// mange grupper kan slet ikke bestå dagens test uden at blive mindre
// retfærdige? (213. gennemsyn)
// En gruppe på s pladser skal have mindst ⌊c · s / N⌋ af en værdi med c af
// puljens N elever (fairDeviation i rules.js). Er det flere end dagens grænse
// ⌈s / antal værdier⌉, falder gruppen uden om dagens test i enhver retfærdig
// deling. Eksempel: 93 piger, 51 drenge og 6 "Andet" af 150 i grupper på 5:
// mindst 3 piger i hver, og grænsen er 2 (⌈5/3⌉; med kun to værdier var den 3). Så kan ingen gruppe bestå, og en ny dannelse hjælper ikke.
// Gælder KUN, når delingen er retfærdig. minMissesInPool kender ikke det
// retfærdige antal og når derfor kun en lavere grænse (her 24 af 30).
export function fairForcedMisses(valueCounts, poolSize, groupSizes) {
  const V = valueCounts.length;
  if (V === 0 || poolSize <= 0) return 0;
  let forced = 0;
  for (const size of groupSizes) {
    const maxEach = Math.ceil(size / V);
    if (valueCounts.some((c) => Math.floor((c * size) / poolSize) > maxEach)) forced++;
  }
  return forced;
}

function balanceBound(task, layout, rule) {
  const scale = integerScale(task, rule);
  if (!scale) return null;
  const means = poolMeans(task, rule);
  const tolerance = 0.05 * rule.span;
  let value = 0;
  let minBad = 0;
  for (const pool of layout.pools) {
    const target = means[pool.index];
    if (target === null) continue;
    const numbers = [];
    let missing = 0;
    for (const s of task.pools[pool.index].members) {
      if (Number.isNaN(rule.num[s])) missing++;
      else numbers.push(Math.round(rule.num[s] * scale));
    }
    const part = poolBound(numbers, missing, pool.sizes, target * scale, tolerance * scale, scale);
    if (!part) return null;
    value += part.value;
    minBad += part.minBad;
  }
  return { value, minBad };
}

// Ganger tallene med 1, 10 eller 100, så de bliver hele tal. Ellers null.
function integerScale(task, rule) {
  for (const scale of [1, 10, 100]) {
    let ok = true;
    for (let s = 0; s < task.n && ok; s++) {
      const v = rule.num[s];
      if (Number.isNaN(v)) continue;
      if (Math.abs(v * scale - Math.round(v * scale)) > 1e-6) ok = false;
    }
    if (ok) return scale;
  }
  return null;
}

// Én pulje. numbers er de hele tal, missing antal elever uden tal, sizes
// gruppernes størrelser. Afstandene regnes tilbage i reglens egne enheder.
function poolBound(numbers, missing, sizes, target, tolerance, scale) {
  if (!numbers.length) return { value: 0, minBad: 0 };
  const sorted = numbers.slice().sort((a, b) => a - b);
  const low = sorted[0];
  const shifted = sorted.map((x) => x - low); // alle ≥ 0
  const total = shifted.reduce((a, b) => a + b, 0);
  // Mindste og største sum af m tal (forskudt).
  const prefixLow = [0];
  const prefixHigh = [0];
  for (let m = 1; m <= shifted.length; m++) {
    prefixLow.push(prefixLow[m - 1] + shifted[m - 1]);
    prefixHigh.push(prefixHigh[m - 1] + shifted[shifted.length - m]);
  }
  const maxSize = Math.max(...sizes);
  const work = sizes.length * (total + 1) * (missing + 1) * (Math.min(maxSize, missing) + 1) * (prefixHigh[Math.min(maxSize, shifted.length)] + 1);
  if (work > WORK_LIMIT) return null;

  // Omkostningen for en gruppe med m tal og forskudt sum t.
  const distance = (m, t) => Math.abs((t + m * low) / m - target) / scale;
  const run = (cost) => {
    const width = total + 1;
    let best = new Float64Array(width * (missing + 1)).fill(Infinity);
    best[0] = 0;
    for (const size of sizes) {
      const next = new Float64Array(width * (missing + 1)).fill(Infinity);
      for (let used = 0; used <= missing; used++) {
        for (let sum = 0; sum <= total; sum++) {
          const here = best[used * width + sum];
          if (here === Infinity) continue;
          for (let empty = 0; empty <= Math.min(size, missing - used); empty++) {
            const m = size - empty;
            const row = (used + empty) * width;
            if (m === 0) {
              if (here < next[row + sum]) next[row + sum] = here;
              continue;
            }
            if (m > shifted.length) continue;
            const from = prefixLow[m];
            const to = Math.min(prefixHigh[m], total - sum);
            for (let t = from; t <= to; t++) {
              const c = here + cost(m, t);
              if (c < next[row + sum + t]) next[row + sum + t] = c;
            }
          }
        }
      }
      best = next;
    }
    return best[missing * width + total];
  };
  const value = run(distance);
  const minBad = run((m, t) => (distance(m, t) > tolerance / scale + EPSILON ? 1 : 0));
  if (!Number.isFinite(value) || !Number.isFinite(minBad)) return null;
  return { value, minBad };
}
