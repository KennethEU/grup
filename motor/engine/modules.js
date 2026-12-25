// Regelmodulernes små tællere (spec. 10.2): ændringen ved et bytte regnes ud
// fra tællere pr. gruppe (antal piger, sum af karakterer …), ikke ved at måle
// hele klassen igen.
//
// Hvert modul har:
//   add(s, g) / remove(s, g) – en elev kommer ind i / går ud af gruppe g,
//   value(g)                 – gruppens bidrag til modulets trin lige nu,
//   level, weight            – hvilket trin i rangordenen, og vægten (målene
//                              er allerede delt med det tilfældige, spec. 7.3).
//   after(g, out, in)        – gruppens bidrag, HVIS elev out gik ud af gruppe g
//                              og elev in kom ind i stedet. Intet flyttes;
//                              tallet regnes ud fra tællerne, som de står.
//                              Det er sådan, søgningen prøver et bytte af to
//                              elever (state.js trySwap), og det skal altid
//                              give det samme som at flytte dem og læse
//                              value(g) (det tjekker tests/swap.test.mjs).
// Summen af value(g) · weight over grupperne er trinnets tal. For de tunge
// regler er det præcis dommerens tal; for målene er det samme tal på nær en
// fast størrelse (som ikke ændrer sig ved bytning). Saml med tal og grupper
// uden tal er den eneste undtagelse: der bruges værditællingen uden det
// faste fradrag, og den præcise måling (rules.js) afgør til sidst.
//
// Fordel har desuden settle(g, committed, v): state.js kalder den, når et
// forsøg er sat tilbage eller et bytte er gjort, så Fordel kan gemme gruppens
// bidrag og kun regne de rørte værdier om næste gang. after() regner selv
// hele gruppen, hvis gruppen ikke er gjort op siden sidst (det prøver
// tests/modules-fresh.test.mjs).
//
// Fordi modulerne kun ser på én gruppe ad gangen, kan de også bedømme "én
// elev i én bestemt gruppe" uden at måle alt forfra (spec. 13): læg eleven
// ind, læs value(g), tag eleven ud igen.

import { balanceLimit, varianceLimit, pairs, fairDeviation, poolMeans, poolValueCounts, levelPlan, goalWeights, GOAL_TYPES, blankLists, mayHideMixing } from './rules.js';

export function buildModules(task, layout, baselines) {
  const G = layout.total;
  const groupPool = Int32Array.from(layout.groups.map((g) => g.pool));
  const plan = levelPlan(task);
  const levelOfRule = new Map();
  const metLevelOfRule = new Map();
  let avoidLevel = -1;
  let preferLevel = -1;
  let sourcesLevel = -1;
  let goalsLevel = -1;
  let collectLevel = -1;
  let todayLevel = -1;
  let blanksLevel = -1;
  let blanksLateLevel = -1;
  plan.forEach((level, i) => {
    if (level.kind === 'heavy') levelOfRule.set(level.rule, i);
    else if (level.kind === 'avoid') avoidLevel = i;
    else if (level.kind === 'prefer') preferLevel = i;
    else if (level.kind === 'sources') sourcesLevel = i;
    else if (level.kind === 'goalMet') metLevelOfRule.set(level.rule, i);
    else if (level.kind === 'goals') goalsLevel = i;
    else if (level.kind === 'today') todayLevel = i;
    else if (level.kind === 'collect') collectLevel = i;
    else if (level.kind === 'blanks') blanksLevel = i;
    else if (level.kind === 'blanksLate') blanksLateLevel = i;
    else throw new Error(`Ukendt trin i rangordenen: ${level.kind}`);
  });
  const weights = goalWeights(task);
  const modules = [];
  // Målenes "opfyldt" (goalUnmet i rules.js). Pr. regel: trinet, modulet der
  // siger, om en gruppe er rød (tallet er over limit), og for Fordel også
  // modulet med afstanden fra det retfærdige antal (uneven, ellers -1).
  const gates = [];
  const size = new Int32Array(G); // deles med state.js
  // Lægger et modul til og giver dets plads i listen.
  const push = (module) => modules.push(module) - 1;

  for (const rule of task.rules) {
    switch (rule.type) {
      case 'strict_separate':
      case 'separate':
        modules.push(separateModule(rule, G, levelOfRule.get(rule.index)));
        break;
      case 'cluster':
        modules.push(clusterModule(rule, G, levelOfRule.get(rule.index)));
        break;
      case 'distribute': {
        const w = scale(weights.get(rule.index), baselines.get(rule.index)?.value);
        const uneven = push(distributeModule(task, rule, G, groupPool, size, goalsLevel, w));
        const today = push(todayModule(task, rule, G, groupPool, size, todayLevel));
        gates.push({ rule: rule.index, level: metLevelOfRule.get(rule.index), bad: today, limit: 0.5, uneven });
        break;
      }
      case 'balance': {
        const w = scale(weights.get(rule.index), baselines.get(rule.index)?.value);
        const distance = push(balanceModule(task, rule, G, groupPool, goalsLevel, w));
        gates.push({ rule: rule.index, level: metLevelOfRule.get(rule.index), bad: distance, limit: balanceLimit(rule), uneven: -1 });
        break;
      }
      case 'minimizediff': {
        const w = scale(weights.get(rule.index), baselines.get(rule.index)?.value);
        const spread = push(varianceModule(rule, G, goalsLevel, w));
        const gate = { rule: rule.index, level: metLevelOfRule.get(rule.index), bad: spread, limit: varianceLimit(rule), uneven: -1 };
        if (rule.stepped) {
          gate.bad = push(rangeModule(rule, G, goalsLevel));
          gate.limit = 0.5;
        }
        gates.push(gate);
        break;
      }
      case 'group_sort': {
        const base = baselines.get(rule.index);
        const weight = weights.get(rule.index);
        if (rule.mode === 'text') {
          const w = scale(weight, base?.valueCount);
          if (w > 0) modules.push(collectTextModule(rule, G, collectLevel, w));
          if (mayHideMixing(task, rule)) modules.push(mixingModule(rule, G, todayLevel));
        } else {
          const wv = scale(weight, base?.variance);
          const wc = scale(weight, base?.valueCount);
          if (wv > 0 || wc > 0) modules.push(collectNumericModule(rule, G, collectLevel, wv, wc));
        }
        break;
      }
      default:
        break;
    }
  }
  if (task.avoid.length) modules.push(avoidModule(task, G, avoidLevel));
  if (preferLevel >= 0) modules.push(preferModule(task, G, preferLevel));
  if (sourcesLevel >= 0) modules.push(sourcesModule(task, G, sourcesLevel));
  // Elever uden værdi (rules.js measureBlanks): som Adskil, par af markerede.
  for (const { marked, early } of blankLists(task)) {
    modules.push(marksModule(marked, G, early ? blanksLevel : blanksLateLevel, null));
  }
  return { modules, gates, levels: plan, size, groupPool, G };
}

function scale(weight, baseline) {
  return baseline > 0 ? weight / baseline : 0;
}

// Adskil altid / Adskil: antal par af markerede elever i gruppen.
function separateModule(rule, G, level) {
  return marksModule(rule.marked, G, level, rule.index);
}

// Par af markerede elever i gruppen. Bruges af Adskil og af trinnet for
// elever uden værdi (ruleIndex null: trinnet hører ikke til én regel).
function marksModule(marked, G, level, ruleIndex) {
  const count = new Int32Array(G);
  return {
    rule: ruleIndex,
    level,
    weight: 1,
    marks: marked,
    add(s, g) {
      count[g] += marked[s];
    },
    remove(s, g) {
      count[g] -= marked[s];
    },
    value(g) {
      return pairs(count[g]);
    },
    after(g, out, inn) {
      return pairs(count[g] - marked[out] + marked[inn]);
    },
  };
}

// Undgå hinanden: par fra samme aftale i samme gruppe, alle aftaler lagt sammen.
function avoidModule(task, G, level) {
  const listsOf = Array.from({ length: task.n }, () => []);
  task.avoid.forEach((list, L) => {
    for (const s of list) listsOf[s].push(L);
  });
  const count = new Int32Array(task.avoid.length * G);
  const pairSum = new Int32Array(G);
  // inList[L · n + s] = 1, når elev s er med i aftale L (bruges af after).
  const n = task.n;
  const inList = new Uint8Array(Math.max(1, task.avoid.length) * n);
  task.avoid.forEach((list, L) => {
    for (const s of list) inList[L * n + s] = 1;
  });
  return {
    rule: null,
    level,
    weight: 1,
    listsOf,
    add(s, g) {
      for (const L of listsOf[s]) {
        pairSum[g] += count[L * G + g];
        count[L * G + g]++;
      }
    },
    remove(s, g) {
      for (const L of listsOf[s]) {
        count[L * G + g]--;
        pairSum[g] -= count[L * G + g];
      }
    },
    value(g) {
      return pairSum[g];
    },
    after(g, out, inn) {
      let sum = pairSum[g];
      // out går ud: parrene med de andre fra samme aftale forsvinder.
      for (const L of listsOf[out]) sum -= count[L * G + g] - 1;
      // inn kommer ind: et par med hver fra samme aftale, der stadig er der
      // (out er gået, så den tæller ikke med).
      for (const L of listsOf[inn]) sum += count[L * G + g] - inList[L * n + out];
      return sum;
    },
  };
}

// Gerne med én af: antal aftaler, hvor hovedpersonen står i gruppen uden
// nogen af sine makkere.
//
// Tællerne pr. aftale L:
//   mainGroup[L]        – gruppen, hovedpersonen står i (−1 = ingen),
//   partners[L · G + g] – antal af aftalens makkere i gruppe g.
// unmet[g] er antallet af aftaler, hvis hovedperson står i g uden makkere.
// En elev kan være hovedperson i én aftale og makker i andre.
function preferModule(task, G, level) {
  const n = task.n;
  const count = task.prefer.length;
  const mainOf = Array.from({ length: n }, () => []);
  const partnerOf = Array.from({ length: n }, () => []);
  // isPartner[L · n + s] = 1, når elev s er makker i aftale L.
  const isPartner = new Uint8Array(Math.max(1, count) * n);
  const mainStudent = new Int32Array(count);
  task.prefer.forEach((agreement, L) => {
    mainStudent[L] = agreement.main;
    mainOf[agreement.main].push(L);
    for (const s of agreement.partners) {
      partnerOf[s].push(L);
      isPartner[L * n + s] = 1;
    }
  });
  const mainGroup = new Int32Array(count).fill(-1);
  const partners = new Int32Array(Math.max(1, count) * G);
  const unmet = new Int32Array(G);
  // Til after: hver aftale skal kun regnes én gang pr. kald.
  const seen = new Int32Array(Math.max(1, count));
  let stamp = 0;
  return {
    rule: null,
    level,
    weight: 1,
    add(s, g) {
      for (const L of mainOf[s]) {
        mainGroup[L] = g;
        if (partners[L * G + g] === 0) unmet[g]++;
      }
      for (const L of partnerOf[s]) {
        if (partners[L * G + g] === 0 && mainGroup[L] === g) unmet[g]--;
        partners[L * G + g]++;
      }
    },
    remove(s, g) {
      for (const L of mainOf[s]) {
        if (partners[L * G + g] === 0) unmet[g]--;
        mainGroup[L] = -1;
      }
      for (const L of partnerOf[s]) {
        partners[L * G + g]--;
        if (partners[L * G + g] === 0 && mainGroup[L] === g) unmet[g]++;
      }
    },
    value(g) {
      return unmet[g];
    },
    after(g, out, inn) {
      // out går ud af g, inn kommer ind. Kun aftaler, som en af de to er med
      // i, kan skifte; for hver af dem regnes "uden makker" før og efter.
      let sum = unmet[g];
      stamp++;
      const visit = (L) => {
        if (seen[L] === stamp) return;
        seen[L] = stamp;
        const before = mainGroup[L] === g && partners[L * G + g] === 0;
        const mainHere = mainStudent[L] === inn || (mainGroup[L] === g && mainStudent[L] !== out);
        const left = partners[L * G + g] - isPartner[L * n + out] + isPartner[L * n + inn];
        const after = mainHere && left === 0;
        sum += (after ? 1 : 0) - (before ? 1 : 0);
      };
      for (const L of mainOf[out]) visit(L);
      for (const L of partnerOf[out]) visit(L);
      for (const L of mainOf[inn]) visit(L);
      for (const L of partnerOf[inn]) visit(L);
      return sum;
    },
  };
}

// Matrix: par fra samme kilde i samme gruppe.
function sourcesModule(task, G, level) {
  const sourceOf = task.matrix.sourceOf;
  const count = new Int32Array(Math.max(1, task.matrix.sources.length) * G);
  const pairSum = new Int32Array(G);
  return {
    rule: null,
    level,
    weight: 1,
    add(s, g) {
      const src = sourceOf[s];
      if (src < 0) return;
      pairSum[g] += count[src * G + g];
      count[src * G + g]++;
    },
    remove(s, g) {
      const src = sourceOf[s];
      if (src < 0) return;
      count[src * G + g]--;
      pairSum[g] -= count[src * G + g];
    },
    value(g) {
      return pairSum[g];
    },
    after(g, out, inn) {
      const a = sourceOf[out];
      const b = sourceOf[inn];
      if (a === b) return pairSum[g];
      let sum = pairSum[g];
      if (a >= 0) sum -= count[a * G + g] - 1;
      if (b >= 0) sum += count[b * G + g];
      return sum;
    },
  };
}

// Klyng: antal elever, der står alene med deres værdi.
function clusterModule(rule, G, level) {
  const V = Math.max(1, rule.valueKeys.length);
  const count = new Int32Array(V * G);
  const alone = new Int32Array(G);
  const textId = rule.textId;
  return {
    rule: rule.index,
    level,
    weight: 1,
    textId,
    count,
    V,
    add(s, g) {
      const v = textId[s];
      if (v < 0) return;
      const c = count[v * G + g];
      if (c === 0) alone[g]++;
      else if (c === 1) alone[g]--;
      count[v * G + g] = c + 1;
    },
    remove(s, g) {
      const v = textId[s];
      if (v < 0) return;
      const c = count[v * G + g];
      if (c === 1) alone[g]--;
      else if (c === 2) alone[g]++;
      count[v * G + g] = c - 1;
    },
    value(g) {
      return alone[g];
    },
    after(g, out, inn) {
      const v = textId[out];
      const u = textId[inn];
      let a = alone[g];
      if (v === u) return a;
      if (v >= 0) {
        // Værdien mister én: var der 1, er den enlige væk; var der 2, står én alene.
        const c = count[v * G + g];
        if (c === 1) a--;
        else if (c === 2) a++;
      }
      if (u >= 0) {
        // Værdien får én: var der 0, står den nye alene; var der 1, er de nu to.
        const c = count[u * G + g];
        if (c === 0) a++;
        else if (c === 1) a--;
      }
      return a;
    },
  };
}

// Fordel: afvigelsen fra det retfærdige antal. Når gruppens størrelse er den
// samme som sidst, regnes kun de værdier om, der er rørt; ellers hele gruppen.
function distributeModule(task, rule, G, groupPool, size, level, weight) {
  const V = Math.max(1, rule.valueKeys.length);
  const count = new Int32Array(V * G);
  const textId = rule.textId;
  const poolCounts = poolValueCounts(task, rule);
  const poolValues = poolCounts.map((m) => [...m.entries()]);
  const poolTotal = new Int32Array(V * task.pools.length);
  poolCounts.forEach((m, p) => {
    for (const [v, c] of m) poolTotal[v * task.pools.length + p] = c;
  });
  const P = task.pools.length;
  // Puljens antal grupper: spændet er ⌊c / k⌋…⌈c / k⌉ (fairDeviation i rules.js),
  // så gruppens egen størrelse er uden betydning for reglens tal.
  const poolGroups = new Int32Array(P);
  for (let g = 0; g < G; g++) poolGroups[groupPool[g]]++;
  const cachedDev = new Float64Array(G);
  const cachedSize = new Int32Array(G).fill(-1);
  const touched = Array.from({ length: G }, () => []);
  const original = new Int32Array(V * G);
  const isTouched = new Uint8Array(V * G);

  function touch(v, g) {
    const k = v * G + g;
    if (!isTouched[k]) {
      isTouched[k] = 1;
      original[k] = count[k];
      touched[g].push(v);
    }
  }
  function full(g) {
    const p = groupPool[g];
    const inPool = poolGroups[p];
    let dev = 0;
    for (const [v, c] of poolValues[p]) dev += fairDeviation(count[v * G + g], c, inPool);
    return dev;
  }

  return {
    rule: rule.index,
    level,
    weight,
    add(s, g) {
      const v = textId[s];
      if (v < 0) return;
      touch(v, g);
      count[v * G + g]++;
    },
    remove(s, g) {
      const v = textId[s];
      if (v < 0) return;
      touch(v, g);
      count[v * G + g]--;
    },
    value(g) {
      if (size[g] !== cachedSize[g]) return full(g);
      const p = groupPool[g];
      const inPool = poolGroups[p];
      let dev = cachedDev[g];
      for (const v of touched[g]) {
        const c = poolTotal[v * P + p];
        if (c === 0) continue;
        dev += fairDeviation(count[v * G + g], c, inPool) - fairDeviation(original[v * G + g], c, inPool);
      }
      return dev;
    },
    after(g, out, inn) {
      const v = textId[out];
      const u = textId[inn];
      const p = groupPool[g];
      const inPool = poolGroups[p];
      if (size[g] !== cachedSize[g]) {
        // Størrelsen er ændret siden sidst: regn hele gruppen med de nye antal.
        let dev = 0;
        for (const [val, c] of poolValues[p]) dev += fairDeviation(count[val * G + g] - (val === v ? 1 : 0) + (val === u ? 1 : 0), c, inPool);
        return dev;
      }
      let dev = cachedDev[g];
      if (v === u) return dev;
      if (v >= 0) {
        const c = poolTotal[v * P + p];
        const k = count[v * G + g];
        if (c > 0) dev += fairDeviation(k - 1, c, inPool) - fairDeviation(k, c, inPool);
      }
      if (u >= 0) {
        const c = poolTotal[u * P + p];
        const k = count[u * G + g];
        if (c > 0) dev += fairDeviation(k + 1, c, inPool) - fairDeviation(k, c, inPool);
      }
      return dev;
    },
    // Efter et forsøg (tællerne er sat tilbage) eller en bytning (nyt bidrag).
    settle(g, committed, v) {
      for (const val of touched[g]) isTouched[val * G + g] = 0;
      touched[g].length = 0;
      if (committed) {
        cachedDev[g] = v;
        cachedSize[g] = size[g];
      }
    },
  };
}

// Fordels dagens test (som i rules.js): 1 for en gruppe, hvor en værdi står
// flere gange end ⌈størrelse / antal værdier⌉, eller hvor ikke alle værdier
// er med (højst så mange som pladser); ellers 0. Står på det sidste trin i
// rangordenen. Holdes ved lige ved hver add/remove: hvor mange værdier
// gruppen har (distinct), og hvor mange der står flere gange end overMax
// (over). overMax tælles kun forfra, når størrelsen har ændret grænsen.
function todayModule(task, rule, G, groupPool, size, level) {
  const V = Math.max(1, rule.valueKeys.length);
  const count = new Int32Array(V * G);
  const textId = rule.textId;
  const poolValues = poolValueCounts(task, rule).map((m) => [...m.keys()]);
  const distinct = new Int32Array(G);
  const over = new Int32Array(G);
  const overMax = new Int32Array(G).fill(-1);
  return {
    rule: rule.index,
    level,
    weight: 1,
    add(s, g) {
      const v = textId[s];
      if (v < 0) return;
      const c = ++count[v * G + g];
      if (c === 1) distinct[g]++;
      if (c === overMax[g] + 1) over[g]++;
    },
    remove(s, g) {
      const v = textId[s];
      if (v < 0) return;
      const c = --count[v * G + g];
      if (c === 0) distinct[g]--;
      if (c === overMax[g]) over[g]--;
    },
    value,
    after(g, out, inn) {
      const n = poolValues[groupPool[g]].length;
      if (n === 0) return 0;
      const s = size[g];
      const maxEach = Math.ceil(s / n);
      if (maxEach !== overMax[g]) value(g); // sørger for, at over[g] passer til størrelsen
      const v = textId[out];
      const u = textId[inn];
      let d = distinct[g];
      let o = over[g];
      if (v !== u) {
        if (v >= 0) {
          const c = count[v * G + g];
          if (c === 1) d--;
          if (c === maxEach + 1) o--;
        }
        if (u >= 0) {
          const c = count[u * G + g];
          if (c === 0) d++;
          if (c === maxEach) o++;
        }
      }
      return o > 0 || d < Math.min(n, s) ? 1 : 0;
    },
  };

  function value(g) {
    const values = poolValues[groupPool[g]];
    const n = values.length;
    if (n === 0) return 0;
    const s = size[g];
    const maxEach = Math.ceil(s / n);
    if (maxEach !== overMax[g]) {
      overMax[g] = maxEach;
      let k = 0;
      for (const v of values) if (count[v * G + g] > maxEach) k++;
      over[g] = k;
    }
    return over[g] > 0 || distinct[g] < Math.min(n, s) ? 1 : 0;
  }
}

// Balancér: |gruppens snit − puljens snit|.
function balanceModule(task, rule, G, groupPool, level, weight) {
  const num = rule.num;
  const cnt = new Int32Array(G);
  const sum = new Float64Array(G);
  const means = poolMeans(task, rule);
  return {
    rule: rule.index,
    level,
    weight,
    add(s, g) {
      const x = num[s];
      if (x !== x) return;
      cnt[g]++;
      sum[g] += x;
    },
    remove(s, g) {
      const x = num[s];
      if (x !== x) return;
      cnt[g]--;
      sum[g] -= x;
      if (cnt[g] === 0) sum[g] = 0;
    },
    value(g) {
      const target = means[groupPool[g]];
      if (cnt[g] === 0 || target === null) return 0;
      return Math.abs(sum[g] / cnt[g] - target);
    },
    after(g, out, inn) {
      const x = num[out];
      const y = num[inn];
      let c = cnt[g];
      let total = sum[g];
      if (x === x) {
        c--;
        total = c === 0 ? 0 : total - x;
      }
      if (y === y) {
        c++;
        total += y;
      }
      const target = means[groupPool[g]];
      if (c === 0 || target === null) return 0;
      return Math.abs(total / c - target);
    },
  };
}

// Ensartede: gruppens varians (delt med antal).
function varianceModule(rule, G, level, weight) {
  const num = rule.num;
  const cnt = new Int32Array(G);
  const sum = new Float64Array(G);
  const sumSq = new Float64Array(G);
  return {
    rule: rule.index,
    level,
    weight,
    add(s, g) {
      const x = num[s];
      if (x !== x) return;
      cnt[g]++;
      sum[g] += x;
      sumSq[g] += x * x;
    },
    remove(s, g) {
      const x = num[s];
      if (x !== x) return;
      cnt[g]--;
      sum[g] -= x;
      sumSq[g] -= x * x;
      if (cnt[g] === 0) sum[g] = sumSq[g] = 0;
    },
    value(g) {
      const c = cnt[g];
      if (c < 2) return 0;
      const m = sum[g] / c;
      const v = sumSq[g] / c - m * m;
      return v > 0 ? v : 0;
    },
    after(g, out, inn) {
      const x = num[out];
      const y = num[inn];
      let c = cnt[g];
      let total = sum[g];
      let squares = sumSq[g];
      if (x === x) {
        c--;
        total = c === 0 ? 0 : total - x;
        squares = c === 0 ? 0 : squares - x * x;
      }
      if (y === y) {
        c++;
        total += y;
        squares += y * y;
      }
      if (c < 2) return 0;
      const m = total / c;
      const v = squares / c - m * m;
      return v > 0 ? v : 0;
    },
  };
}

// Ensartede med trin (rangeret, eller små hele tal): 1, når to elever i gruppen
// er mere end ét trin fra hinanden (similarEnough i rules.js), ellers 0. Vægten
// er 0: tallet bruges kun til at se, om reglen er opfyldt. Der tælles fra det
// laveste trin, så tallene også kan være 0, minus eller store (2024, 2025).
function rangeModule(rule, G, level) {
  let low = Infinity;
  for (const x of rule.num) if (x < low) low = x;
  const num = rule.num.map((x) => x - low);
  let R = 1;
  for (const x of num) if (x > R) R = x;
  const count = new Int32Array((R + 1) * G);
  const wide = (g, out, inn) => {
    let min = -1;
    let max = -1;
    for (let r = 0; r <= R; r++) {
      if (count[r * G + g] - (r === out ? 1 : 0) + (r === inn ? 1 : 0) <= 0) continue;
      if (min < 0) min = r;
      max = r;
    }
    return max - min > 1 ? 1 : 0;
  };
  return {
    rule: rule.index,
    level,
    weight: 0,
    add(s, g) {
      if (num[s] === num[s]) count[num[s] * G + g]++;
    },
    remove(s, g) {
      if (num[s] === num[s]) count[num[s] * G + g]--;
    },
    value(g) {
      return wide(g, -1, -1);
    },
    after(g, out, inn) {
      return wide(g, num[out], num[inn]);
    },
  };
}

// Saml på tekst: antal forskellige værdier i gruppen.
function collectTextModule(rule, G, level, weight) {
  const V = Math.max(1, rule.valueKeys.length);
  const count = new Int32Array(V * G);
  const distinct = new Int32Array(G);
  const textId = rule.textId;
  return {
    rule: rule.index,
    level,
    weight,
    add(s, g) {
      const v = textId[s];
      if (v < 0) return;
      if (count[v * G + g]++ === 0) distinct[g]++;
    },
    remove(s, g) {
      const v = textId[s];
      if (v < 0) return;
      if (--count[v * G + g] === 0) distinct[g]--;
    },
    value(g) {
      return distinct[g];
    },
    after(g, out, inn) {
      const v = textId[out];
      const u = textId[inn];
      let d = distinct[g];
      if (v === u) return d;
      if (v >= 0 && count[v * G + g] === 1) d--;
      if (u >= 0 && count[u * G + g] === 0) d++;
      return d;
    },
  };
}

// Saml på tekst med tomme celler: værdier for meget i gruppen (det sidste
// trin, mayHideMixing i rules.js). Samme tæller som herover, men en gruppe
// uden værdier tæller 0 og ikke "én mindre end en ren".
function mixingModule(rule, G, level) {
  const inner = collectTextModule(rule, G, level, 1);
  return {
    ...inner,
    value: (g) => Math.max(0, inner.value(g) - 1),
    after: (g, out, inn) => Math.max(0, inner.after(g, out, inn) - 1),
  };
}

// Saml med tal: gruppens varians; en gruppe uden tal tæller sine
// tekstværdier i stedet (de to dele har hver sin skala).
function collectNumericModule(rule, G, level, weightVariance, weightCount) {
  const num = rule.num;
  const textId = rule.textId;
  const V = Math.max(1, rule.valueKeys.length);
  const cnt = new Int32Array(G);
  const sum = new Float64Array(G);
  const sumSq = new Float64Array(G);
  const count = new Int32Array(V * G);
  const distinct = new Int32Array(G);
  return {
    rule: rule.index,
    level,
    weight: 1,
    add(s, g) {
      const x = num[s];
      if (x === x) {
        cnt[g]++;
        sum[g] += x;
        sumSq[g] += x * x;
      } else if (textId[s] >= 0) {
        if (count[textId[s] * G + g]++ === 0) distinct[g]++;
      }
    },
    remove(s, g) {
      const x = num[s];
      if (x === x) {
        cnt[g]--;
        sum[g] -= x;
        sumSq[g] -= x * x;
        if (cnt[g] === 0) sum[g] = sumSq[g] = 0;
      } else if (textId[s] >= 0) {
        if (--count[textId[s] * G + g] === 0) distinct[g]--;
      }
    },
    value(g) {
      const c = cnt[g];
      if (c === 0) return weightCount * distinct[g];
      if (c < 2) return 0;
      const m = sum[g] / c;
      const v = sumSq[g] / c - m * m;
      return weightVariance * (v > 0 ? v : 0);
    },
    after(g, out, inn) {
      const x = num[out];
      const y = num[inn];
      let c = cnt[g];
      let total = sum[g];
      let squares = sumSq[g];
      let d = distinct[g];
      let outText = -1; // out's tekstværdi, hvis den tælles som tekst
      if (x === x) {
        c--;
        total = c === 0 ? 0 : total - x;
        squares = c === 0 ? 0 : squares - x * x;
      } else if (textId[out] >= 0) {
        outText = textId[out];
        if (count[outText * G + g] === 1) d--;
      }
      if (y === y) {
        c++;
        total += y;
        squares += y * y;
      } else if (textId[inn] >= 0) {
        const u = textId[inn];
        if (count[u * G + g] - (u === outText ? 1 : 0) === 0) d++;
      }
      if (c === 0) return weightCount * d;
      if (c < 2) return 0;
      const m = total / c;
      const v = squares / c - m * m;
      return weightVariance * (v > 0 ? v : 0);
    },
  };
}

export { GOAL_TYPES };
