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

import { poolMeans, poolValueCounts, clusterPoolBest, fairDeviation, variance } from './rules.js';

const EPSILON = 1e-9;
// Højst så mange regneskridt pr. regel; ellers ingen grænse (null).
const WORK_LIMIT = 30000000;

// Map(regelnummer → grænse):
//   Balancér: { value, minBad, badPools }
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
//   Saml på tekst: { value, pools, mixing }
//     value  – det mindst mulige tal for reglen (samme mål som valueCount i
//              rules.js), pools[p] er puljens del (collectBound),
//     mixing – så mange værdier for meget må der MINDST være i de blandede
//              grupper (samme mål som mixing i rules.js). 0: vi ved ikke, om
//              en gruppe må blandes.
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
// clusterMinAlone (grupper på højst 4) og clusterOddGroups (alle størrelser,
// 210. gennemsyn).
export function clusterBound(task, layout, rule) {
  const counts = poolValueCounts(task, rule);
  const pools = task.pools.map((_, p) => clusterPoolBest(task, rule, p));
  for (const pool of layout.pools) {
    const values = [...counts[pool.index].values()];
    // Elever uden værdi i puljen (samme test som measureCluster: textId < 0).
    const withoutValue = task.pools[pool.index].members.filter((s) => rule.textId[s] < 0).length;
    const tighter = Math.max(clusterMinAlone(values, pool.sizes, withoutValue), clusterOddGroups(values, pool.sizes, withoutValue));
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
// gruppernes størrelser; withoutValue: elever uden værdi i puljen.
// En "klynge" er to eller flere med samme værdi i samme gruppe.
// En værdi med et ulige antal (3, 5 …) har mindst én klynge med et ulige
// antal i sig (kun klynger på 2 og 4 giver et lige antal). I en gruppe på
// højst 4 er en ulige klynge enten én elev alene eller en klynge på 3, og der
// er højst én klynge på 3 i hver gruppe (to fylder 6). Så hver værdi med et
// ulige antal klares på én af tre måder:
//   - en af dens elever står alene,
//   - en klynge på 3 fylder en gruppe på 3,
//   - en klynge på 3 står i en gruppe på 4. Den sidste plads har så en elev
//     uden værdi eller en elev, der står alene (en anden værdi). Hver af dem
//     kan kun tage én gruppes sidste plads.
// Værdier med kun én elev står altid alene. Grænsen er det mindste antal
// ekstra elever alene, der får regnestykket til at gå op (561. gennemsyn:
// 120 elever i grupper på 4 med 71 Tysk og 15 Spansk giver mindst 1 alene;
// før gav grænsen 0, og noten sagde "nok det bedste").
// Grupper større end 4: kun de enlige værdier (to klynger på 3 kan dele en
// gruppe, og så holder argumentet ikke).
// withoutValue SKAL være det rigtige antal: for få gør grænsen for høj.
export function clusterMinAlone(valueCounts, sizes, withoutValue) {
  let single = 0;
  let oddMany = 0;
  for (const count of valueCounts) {
    if (count === 1) single++;
    else if (count % 2 === 1) oddMany++;
  }
  if (sizes.some((size) => size > 4)) return single;
  const trios = sizes.filter((size) => size === 3).length;
  const fours = sizes.filter((size) => size === 4).length;
  // extra: elever alene ud over de enlige værdier. Hver af dem klarer sin egen
  // værdi og kan samtidig fylde den sidste plads i en gruppe på 4.
  let extra = 0;
  while (extra < oddMany && oddMany > extra + trios + Math.min(fours, single + extra + withoutValue)) extra++;
  return single + extra;
}

// Klyng med Undgå hinanden (563. gennemsyn): hvor mange af én værdis elever
// må mindst stå alene, når nogle af dem skal undgå hinanden?
// count: hvor mange i puljen har værdien; apart: par [a, b] (0 … count-1)
// af dem, der skal i hver sin gruppe; biggest: puljens største gruppe.
// Eleverne deles i klynger, hvor ingen skal undgå hinanden. En klynge på 4
// eller mere kan altid deles i klynger på 2 og 3, så kun klynger på 2 og 3
// (3 kun, når en gruppe har plads) regnes. Gruppernes antal og de andre
// værdier ses der bort fra, så tallet kan være for lavt, aldrig for højt.
// Det regnes eksakt over alle delmængder, så kun op til APART_MAX elever;
// ellers null (ingen grænse).
// Kun til noten efter kørslen (messages.js). Søgningen ser den ikke, så
// sæt 1 og 2 er uændrede.
// Den svære testklasse (30 elever): 3 Spansk, hvoraf Tilde og William skal
// undgå hinanden, så én står altid alene. Noten sagde "nok det bedste, denne
// klasse tillader" uden at nævne aftalen.
const APART_MAX = 14;
export function clusterApartMinAlone(count, apart, biggest) {
  if (count > APART_MAX) return null;
  if (count === 0) return 0;
  if (biggest < 2) return count;
  const ok = new Array(count).fill(0).map(() => new Array(count).fill(true));
  for (const [a, b] of apart) { ok[a][b] = false; ok[b][a] = false; }
  const full = (1 << count) - 1;
  const best = new Int8Array(1 << count).fill(-1);
  best[0] = 0;
  const solve = (mask) => {
    if (best[mask] >= 0) return best[mask];
    let i = 0;
    while (!(mask & (1 << i))) i++;
    const rest = mask & ~(1 << i);
    let result = 1 + solve(rest);
    for (let j = i + 1; j < count && result > 0; j++) {
      if (!(rest & (1 << j)) || !ok[i][j]) continue;
      const without = rest & ~(1 << j);
      result = Math.min(result, solve(without));
      if (biggest < 3) continue;
      for (let k = j + 1; k < count && result > 0; k++) {
        if ((without & (1 << k)) && ok[i][k] && ok[j][k]) result = Math.min(result, solve(without & ~(1 << k)));
      }
    }
    best[mask] = result;
    return result;
  };
  return solve(full);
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
  let mixing = 0;
  const todo = layout.pools.filter((pool) => pool.sizes.some((size) => size > 0) && counts[pool.index].size > 0);
  todo.forEach((pool, i) => {
    const sizes = pool.sizes.filter((size) => size > 0);
    const values = [...counts[pool.index].values()];
    const budget = { steps: Math.floor(left / (todo.length - i)) };
    const share = budget.steps;
    const least = collectMinDistinct(values, sizes, budget);
    left -= share - Math.max(0, budget.steps);
    const maxSize = Math.max(...sizes);
    let naive = 0;
    for (const c of values) naive += Math.ceil(c / maxSize);
    // For meget arbejde: puljen får 0, som før (tallet er aldrig under 0).
    if (least !== null) pools[pool.index] = Math.max(0, least - naive);
    // Hvor meget må der mindst blandes (588.)? Uden tomme celler har alle
    // grupper en værdi, så det er tallet minus én pr. gruppe. Med tomme celler
    // kan en gruppe stå helt uden værdi, og så regnes det for sig, med sit
    // eget budget. Bliver det for meget, bruges den simple grænse: hver værdi
    // skal i mindst ⌈antal / største gruppe⌉ grupper, og er det flere pladser,
    // end der er grupper, må resten stå i blandede grupper. Før var svaret 0,
    // og så kunne motoren ikke se, at den var ved det bedste, når der var
    // mange værdier (593. gennemsyn).
    const simple = Math.max(0, naive - sizes.length);
    const students = values.reduce((sum, c) => sum + c, 0);
    if (students === sizes.reduce((sum, size) => sum + size, 0)) mixing += least === null ? simple : least - sizes.length;
    else mixing += collectMinMixing(values, sizes, { steps: Math.floor(COLLECT_WORK_LIMIT / todo.length) }) ?? simple;
  });
  return { value: pools.reduce((sum, v) => sum + v, 0), pools, mixing };
}

// Én pulje: hvor mange værdier for meget må der mindst være i de blandede
// grupper (Σ antal værdier − 1 over grupperne med en værdi)? 0 betyder, at en
// ren deling kan lade sig gøre. Nettet er det samme som i collectMinDistinct:
// et stykke med a værdier og b grupper har mindst a + b − 1 streger, og så er
// der mindst (a + b − 1) − b = a − 1 værdier for meget i stykkets grupper.
// Svarer null, hvis det kræver for mange regneskridt.
export function collectMinMixing(valueCounts, sizes, budget = { steps: COLLECT_WORK_LIMIT }) {
  return leastPieces(valueCounts, sizes, budget, (values) => values - 1);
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
  const extra = leastPieces(valueCounts, sizes, budget, (values, groups) => groups - 1);
  return extra === null ? null : valueCounts.length + extra;
}

// Fælles for de to: den mindste sum af cost(antal værdier, antal grupper) over
// stykkerne, når værdierne deles i stykker, der hver får sine egne grupper med
// plads nok. Null: for meget arbejde, eller tallene passer ikke sammen.
function leastPieces(valueCounts, sizes, budget, cost) {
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
    let count = 0;
    pick.forEach((k, i) => {
      sum += k * valueKinds[i][0];
      count += k;
    });
    if (sum) valuePicks.push({ pick: pick.slice(), sum, count, code: encode(pick, vRadix) });
  });

  // best(rest af værdierne, rest af grupperne) = mindste sum af cost.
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
        const own = cost(v.count, g.count);
        if (own >= result) continue;
        if (g.pick.some((k, i) => k > gLeft[i])) continue;
        const rest = best(vLeft.map((k, i) => k - v.pick[i]), gLeft.map((k, i) => k - g.pick[i]));
        if (own + rest < result) result = own + rest;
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
  return Number.isFinite(extra) ? extra : null;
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

function balanceBound(task, layout, rule) {
  const scale = integerScale(task, rule);
  if (!scale) return null;
  const means = poolMeans(task, rule);
  const tolerance = 0.05 * rule.span;
  let value = 0;
  let minBad = 0;
  let badPools = 0; // puljer, hvor mindst én gruppe må være uden for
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
    if (part.minBad > 0) badPools++;
  }
  return { value, minBad, badPools };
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

// Balancér: gør en Skal sammen-blok sin gruppe rød i enhver deling (582.
// gennemsyn)? Fire elever med 12 i en gruppe på 4 har snittet 12, og ingen ny
// dannelse kan ændre det. inside er blokkens tal og outside de andres i puljen
// (NaN = elev uden tal), sizes er puljens gruppestørrelser, og target og limit
// er puljens snit og grænsen (balanceLimit i rules.js).
// For hver størrelse med plads til blokken regnes det laveste og det højeste
// snit, gruppen kan få, når de tomme pladser fyldes med de laveste eller de
// højeste af de andre (og med elever uden tal). Kan snittet ligge inden for
// grænsen, er svaret nej, også når tallene imellem ikke går op. Et ja er
// altså altid sandt, men et nej beviser ingenting.
export function balanceBlockForced(inside, outside, sizes, target, limit) {
  const isNumber = (v) => !Number.isNaN(v);
  const own = inside.filter(isNumber);
  const others = outside.filter(isNumber).sort((a, b) => a - b);
  const blanks = outside.length - others.length;
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  let fits = false;
  for (const size of new Set(sizes)) {
    const room = size - inside.length;
    if (room < 0) continue;
    for (let empty = 0; empty <= Math.min(room, blanks); empty++) {
      const fill = room - empty;
      if (fill > others.length) continue;
      fits = true;
      const count = own.length + fill;
      if (!count) return false; // en gruppe uden tal måles ikke
      const low = (sum(own) + sum(others.slice(0, fill))) / count;
      const high = (sum(own) + sum(others.slice(others.length - fill))) / count;
      if (low <= target + limit && high >= target - limit) return false;
    }
  }
  return fits;
}

// Ensartede og Saml på en talkolonne: gør en Skal sammen-blok sin gruppe rød i
// enhver deling (584. gennemsyn)? To elever med 12 og 02 i en gruppe på 5 giver
// en varians over grænsen, uanset hvem de andre er. inside, outside og sizes er
// som i balanceBlockForced, og limit er varianceLimit i rules.js.
// For hver størrelse med plads til blokken findes den mindste varians, gruppen
// kan få. De bedste at fylde op med er dem, der ligger tættest på gruppens snit,
// og de står altid ved siden af hinanden i den sorterede liste. Derfor er det
// nok at prøve hvert sammenhængende stykke. For én blok alene er svaret eksakt;
// andre blokke ses der bort fra, så et ja er altid sandt.
export function spreadBlockForced(inside, outside, sizes, limit) {
  const isNumber = (v) => !Number.isNaN(v);
  const own = inside.filter(isNumber);
  const others = outside.filter(isNumber).sort((a, b) => a - b);
  const blanks = outside.length - others.length;
  let fits = false;
  for (const size of new Set(sizes)) {
    const room = size - inside.length;
    if (room < 0) continue;
    for (let empty = 0; empty <= Math.min(room, blanks); empty++) {
      const fill = room - empty;
      if (fill > others.length) continue;
      fits = true;
      if (!own.length && !fill) return false; // en gruppe uden tal måles ikke
      for (let start = 0; start + fill <= others.length; start++) {
        if (variance([...own, ...others.slice(start, start + fill)]) <= limit) return false;
        if (!fill) break; // intet at fylde op med: ét stykke er nok
      }
    }
  }
  return fits;
}

// ------------------------------------------- Fordel med Skal sammen-blokke

// Fordel: det mindst mulige tal for reglen i én pulje, når nogle elever skal
// være sammen (509. gennemsyn). Reglens tal er summen af afstandene fra den
// retfærdige andel ⌊c / k⌋…⌈c / k⌉ i puljens k grupper (fairDeviation i
// rules.js). Uden blokke er det altid 0 (grupperne er højst én elev forskellige
// i størrelse, så sådan en deling findes altid), så
// det er blokkene, der kan tvinge tallet op: tre piger, der skal sammen i en
// gruppe på 4 med halvt piger, giver 4 for meget i den gruppe og for lidt
// i de andre.
//
// Tallet er EKSAKT for gruppernes størrelser (andre regler og låste grupper
// ses der bort fra, så motoren kan aldrig gøre det bedre). Fremgangsmåde:
//   1. Prøv hver måde at lægge blokkene i grupperne (to blokke kan dele en
//      gruppe, hvis de kan være der). Grupper uden blok og med samme
//      størrelse er ens, så de prøves kun én gang.
//   2. For hver placering er resten en transportopgave: puljens elever pr.
//      værdi skal ud i grupperne, og prisen pr. (værdi, gruppe) er konveks
//      i antallet. Den løses med korteste veje, én elev ad gangen. Ens
//      grupper uden blok slås sammen til én knude; en jævn deling mellem
//      dem er altid bedst og kan altid lade sig gøre.
// Det mindste af placeringerne er svaret. Prøvet mod alle delinger af små
// klasser i fordel-blocks.test.mjs.
//
// valueCounts[v]: elever med værdi v i puljen; blanks: elever uden værdi;
// sizes: gruppernes størrelser (summen er puljens størrelse);
// blocks: [{ counts: [antal pr. værdi v], blanks }].
// Svarer null, hvis det bliver for meget arbejde (så ingen grænse).
// Arbejdet tælles i skridt i korteste veje, samlet for alle placeringer
// (510. gennemsyn): før talte kun placeringerne, og 5000 placeringer med
// 120 elever tog 2 til 8 sek. i motorens tråd efter kørslen. Noten venter
// på det, så skridtene holdes til ca. 50 ms (budget.steps kan sættes i
// tests).
const FORDEL_PLACEMENT_LIMIT = 5000;
export const FORDEL_WORK_LIMIT = 300000;

export function fordelBlockMinDeviation(valueCounts, blanks, sizes, blocks, budget = { steps: FORDEL_WORK_LIMIT }) {
  const N = valueCounts.reduce((a, b) => a + b, 0) + blanks;
  if (N === 0 || !sizes.length) return 0;
  if (sizes.reduce((a, b) => a + b, 0) !== N) return null;
  const V = valueCounts.length;
  const fair = (n, v) => fairDeviation(n, valueCounts[v], sizes.length);
  const list = blocks
    .map((b) => ({ counts: b.counts, blanks: b.blanks, size: b.counts.reduce((x, y) => x + y, 0) + b.blanks }))
    .filter((b) => b.size > 0)
    .sort((a, b) => b.size - a.size);
  // Ledige grupper pr. størrelse.
  const free = new Map();
  for (const s of sizes) free.set(s, (free.get(s) || 0) + 1);
  const opened = []; // { size, counts, blanks, used }
  let best = Infinity;
  let placements = 0;
  let tooMuch = false;

  const evaluatePlacement = () => {
    placements++;
    if (placements > FORDEL_PLACEMENT_LIMIT) {
      tooMuch = true;
      return;
    }
    const nodes = opened.map((g) => ({ size: g.size, m: 1, counts: g.counts.slice(), blanks: g.blanks }));
    for (const [s, m] of free) if (m > 0) nodes.push({ size: s, m, counts: new Array(V).fill(0), blanks: 0 });
    const cost = transportMin(nodes, valueCounts, blanks, fair, budget);
    if (Number.isNaN(cost)) {
      tooMuch = true;
      return;
    }
    if (cost < best) best = cost;
  };

  const place = (i) => {
    if (tooMuch || best === 0) return;
    if (i === list.length) {
      evaluatePlacement();
      return;
    }
    const block = list[i];
    // a) i en gruppe, der allerede har en blok
    for (const g of opened) {
      if (g.used + block.size > g.size) continue;
      g.used += block.size;
      g.blanks += block.blanks;
      for (let v = 0; v < V; v++) g.counts[v] += block.counts[v];
      place(i + 1);
      g.used -= block.size;
      g.blanks -= block.blanks;
      for (let v = 0; v < V; v++) g.counts[v] -= block.counts[v];
    }
    // b) i en ny gruppe, én gang pr. størrelse
    for (const [s, m] of free) {
      if (m === 0 || block.size > s) continue;
      free.set(s, m - 1);
      opened.push({ size: s, counts: block.counts.slice(), blanks: block.blanks, used: block.size });
      place(i + 1);
      opened.pop();
      free.set(s, m);
    }
  };
  place(0);
  if (tooMuch) return null;
  return best === Infinity ? null : best;
}

// Blokkene, der koster noget i ENHVER gruppestørrelse i puljen (510.
// gennemsyn). En blok koster i en gruppe på s, når en værdi har flere end
// ⌈c / k⌉, eller når blokkens elever uden værdi og de mindste andele
// ⌊c / k⌋ ikke kan være der (samme regnestykke som costlyFordelBlocks
// i messages.js). Grænsen med færre blokke er aldrig højere end med dem
// alle (færre bånd), så fordelBlockMinDeviation med kun disse er stadig en
// nedre grænse, og "Det kunne ikke undgås" er stadig bevist: tallet ≥ det
// sande minimum ≥ grænsen. Uden filteret tog 3 piger og 12 blandede par
// med 120 elever 7 sek. ekstra efter kørslen og gav ingen grænse.
export function fordelCostlyBlocks(valueCounts, blanks, sizes, blocks) {
  const N = valueCounts.reduce((a, b) => a + b, 0) + blanks;
  if (N === 0) return [];
  const costs = (block, s) => {
    let needed = block.blanks;
    for (let v = 0; v < valueCounts.length; v++) {
      const low = Math.floor(valueCounts[v] / sizes.length);
      const high = valueCounts[v] % sizes.length === 0 ? low : low + 1;
      if (block.counts[v] > high) return true;
      needed += Math.max(block.counts[v], low);
    }
    return needed > s;
  };
  return blocks.filter((block) => sizes.every((s) => costs(block, s)));
}

// Transportopgaven for én placering. nodes: grupper (m ens grupper slået
// sammen) med det, blokkene allerede har lagt i dem. Svarer det mindst
// mulige tal, eller Infinity, hvis eleverne ikke kan være der, eller NaN,
// hvis budget.steps løber op.
function transportMin(nodes, valueCounts, blanks, fair, budget) {
  const V = valueCounts.length;
  const G = nodes.length;
  // Prisen for x elever med værdi v i knude j (m ens grupper: jævnt delt).
  const price = (v, j, x) => {
    const { m } = nodes[j];
    const q = Math.floor(x / m);
    const r = x - q * m;
    return r * fair(q + 1, v) + (m - r) * fair(q, v);
  };
  // Hvad er tilbage at fordele, og hvor meget plads er der?
  const left = valueCounts.slice();
  let blanksLeft = blanks;
  const room = nodes.map((nd) => nd.m * nd.size - nd.blanks - nd.counts.reduce((a, b) => a + b, 0));
  const n = nodes.map((nd) => nd.counts.slice()); // n[j][v]
  const forced = nodes.map((nd) => nd.counts.slice());
  for (let j = 0; j < G; j++) {
    blanksLeft -= nodes[j].blanks;
    for (let v = 0; v < V; v++) left[v] -= nodes[j].counts[v];
  }
  if (blanksLeft < 0 || left.some((c) => c < 0) || room.some((r) => r < 0)) return Infinity;
  // Elever uden værdi koster intet, men de tager plads. De går gennem
  // knuden B uden pris.
  let base = 0;
  for (let j = 0; j < G; j++) for (let v = 0; v < V; v++) base += price(v, j, n[j][v]);
  // Knuder i grafen: 0 = kilde, 1..V = værdier, V+1 = "uden værdi",
  // V+2..V+1+G = grupper, V+2+G = dræn.
  const S = 0;
  const B = V + 1;
  const gNode = (j) => V + 2 + j;
  const T = V + 2 + G;
  const total = left.reduce((a, b) => a + b, 0) + blanksLeft;
  const free = room.slice();
  const supply = left.slice();
  let blankSupply = blanksLeft;
  const blankIn = new Array(G).fill(0);
  const count = T + 1;
  for (let unit = 0; unit < total; unit++) {
    // Bellman-Ford fra kilden i restgrafen.
    const dist = new Float64Array(count).fill(Infinity);
    const prev = new Int32Array(count).fill(-1);
    dist[S] = 0;
    for (let round = 0; round < count; round++) {
      // Én runde er ca. 2 · V · G afslapninger.
      budget.steps -= 2 * (V + 1) * G + V + 1;
      if (budget.steps < 0) return NaN;
      let changed = false;
      const relax = (a, b, w) => {
        if (dist[a] === Infinity) return;
        const d = dist[a] + w;
        if (d < dist[b] - 1e-12) {
          dist[b] = d;
          prev[b] = a;
          changed = true;
        }
      };
      for (let v = 0; v < V; v++) if (supply[v] > 0) relax(S, 1 + v, 0);
      if (blankSupply > 0) relax(S, B, 0);
      for (let j = 0; j < G; j++) {
        for (let v = 0; v < V; v++) {
          relax(1 + v, gNode(j), price(v, j, n[j][v] + 1) - price(v, j, n[j][v]));
          if (n[j][v] > forced[j][v]) relax(gNode(j), 1 + v, price(v, j, n[j][v] - 1) - price(v, j, n[j][v]));
        }
        relax(B, gNode(j), 0);
        if (blankIn[j] > 0) relax(gNode(j), B, 0);
        if (free[j] > 0) relax(gNode(j), T, 0);
      }
      if (!changed) break;
    }
    if (dist[T] === Infinity) return Infinity;
    base += dist[T];
    // Gå vejen baglæns og flyt én elev. Er priserne konvekse, er vejen
    // enkel; værnet sikrer, at en fejl aldrig kan hænge motoren.
    let b = T;
    let steps = 0;
    while (b !== S) {
      if (++steps > count) return NaN;
      const a = prev[b];
      if (b === T) free[a - V - 2]--;
      else if (a === S) {
        if (b === B) blankSupply--;
        else supply[b - 1]--;
      } else if (a === B) blankIn[b - V - 2]++;
      else if (b === B) blankIn[a - V - 2]--;
      else if (a <= V) n[b - V - 2][a - 1]++;
      else n[a - V - 2][b - 1]--;
      b = a;
    }
  }
  return Math.round(base);
}
