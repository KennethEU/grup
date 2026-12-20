// Beskeder til læreren, fra ét sted (specifikation afsnit 8).
//
// Alle beskeder bliver først til et "fund" med samme form (regel, pulje,
// slags, tal, elever), og én funktion laver fundet om til kontraktens besked
// med en dansk tekst uden fagudtryk (kontrakt 3.4). Før kørslen bruges det
// bedst mulige ("Mindst to ender i samme gruppe"); efter kørslen det faktiske
// tal med samme skabelon ("To ender i samme gruppe ({gruppe:2})").
//
// Teksterne nævner aldrig en elevs navn eller _rowId: {elever} sættes ind af
// appen, og {gruppe:N} er gruppens plads i svarets groups. Gerne med én af
// bruger {elev} (den første i students, hovedpersonen) og {andre} (resten,
// med "eller").

import { fordelBlockMinDeviation, fordelCostlyBlocks } from './bounds.js';
import { evenSpreadPairs, atBound, pairs, separatePoolBest, clusterPoolBest, reachablePartners, sameSpreadSource, poolValueCounts } from './rules.js';

const MAX_GROUPS_IN_TEXT = 5;

// ------------------------------------------------------------ hjælpere

function quote(text) {
  return `"${text}"`;
}

// Hvad læreren kalder matrixens kilder (spec. 9.2): stamgrupper — eller emner,
// når der blandes på emne. "Kilde" er motorens eget ord; læreren ser det
// aldrig i appen, så det står ikke i beskederne (Kenneth 4/11 2026). En
// stamgruppe uden emne er sit eget emne og hedder sit eget navn.
function sourceWords(task) {
  const topics = task.matrix?.source === 'topic' && task.matrix.sources.some((s) => s.key.startsWith('topic:'));
  return topics
    ? { each: 'hvert emne', one: 'emne', an: 'ét emne', the: 'Emnet', theMany: 'emnerne', many: 'emner' }
    : { each: 'hver stamgruppe', one: 'stamgruppe', an: 'én stamgruppe', the: 'Stamgruppen', theMany: 'stamgrupperne', many: 'stamgrupper' };
}

// Hvilke kilder en besked handler om: "Stamgruppen "X"", ""X" og "Y"" eller,
// når der er mange (et stort hold med 30 stamgrupper), "30 af de 34
// stamgrupper". En remse med 30 gruppenavne fyldte hele opskriftens vindue
// (målt 10/12 2026, 318. gennemsyn, 135 elever i grupper på 4).
const MAX_SOURCES_IN_TEXT = 5;
function sourcesText(task, labels, w) {
  if (labels.length === 1) return `${w.the} ${quote(labels[0])}`;
  if (labels.length <= MAX_SOURCES_IN_TEXT) return joinAnd(labels.map(quote));
  return `${labels.length} af de ${task.matrix.sources.length} ${w.many}`;
}

// "1 gruppe" / "3 grupper": "kun 1 grupper" stod i beskeden om emnerne, når
// der kun blev én gruppe (rettet 13/11 2026).
function groupsWord(count) {
  return count === 1 ? '1 gruppe' : `${count} grupper`;
}

// "1 elev" / "3 elever" — samme slags rettelse (24/11 2026).
function studentsWord(count) {
  return count === 1 ? '1 elev' : `${count} elever`;
}

function spelling(rule, valueId) {
  const key = rule.valueKeys[valueId];
  return rule.spellings.get(key) ?? key;
}

function inPool(task, p) {
  return p !== null && p !== undefined && task.splitRules.length ? ` inden for ${quote(task.pools[p].name)}` : '';
}

function groupList(indexes) {
  const shown = indexes.slice(0, MAX_GROUPS_IN_TEXT).map((g) => `{gruppe:${g}}`);
  if (indexes.length > MAX_GROUPS_IN_TEXT) shown.push('…');
  return shown.join(', ');
}

function students(task, list) {
  return list.map((s) => (typeof s === 'number' ? task.ids[s] : s));
}

function message(task, finding, text) {
  const rule = finding.rule ?? null;
  const p = finding.pool ?? null;
  const msg = {
    type: finding.type,
    code: finding.code,
    rule,
    column: finding.column ?? (rule !== null ? task.rules[rule].column : null),
    pool: p !== null && task.splitRules.length ? task.pools[p].name : null,
    poolValues: p !== null && task.splitRules.length ? task.pools[p].values : null,
    students: students(task, finding.students || []),
    values: (finding.values || []).slice(0, 3),
    text,
  };
  if (finding.code === 'rule-not-met') msg.unavoidable = Boolean(finding.unavoidable);
  // Fordel, når grupperne er så lige, som klassen tillader: ikke et brud.
  if (finding.evenAsPossible) msg.evenAsPossible = true;
  return msg;
}

// Grupperne i hver pulje, når opdelingen er kendt.
function groupsPerPool(task, layout) {
  const counts = task.pools.map(() => 0);
  if (layout.wholeTask) return [layout.total];
  for (const g of layout.groups) counts[g.pool]++;
  return counts;
}

// ------------------------------------------------- før kørslen (opskriften)

// Skal sammen og matrix-kilder: grunde til at stoppe (spec. 5.1).
export function stopMessages(task, reasons) {
  return reasons.map((r) => {
    const finding = { type: 'impossible', code: r.code, rule: r.rule ?? null, students: r.students };
    let text;
    switch (r.code) {
      case 'together-too-big':
        text = `Skal sammen samler ${r.count} elever ({elever}), men den største gruppe har ${r.biggest === 1 ? '1 plads' : `${r.biggest} pladser`}.`;
        break;
      case 'together-cannot-pack':
        finding.pool = r.pool;
        text = `Skal sammen-aftalerne${inPool(task, r.pool)} kan ikke fordeles i grupperne, fordi der ikke er plads nok i hver gruppe ({elever}).`;
        break;
      case 'together-vs-avoid':
        text = 'Skal sammen og Undgå hinanden siger det modsatte om de samme elever ({elever}).';
        break;
      case 'together-vs-separate': {
        const rule = task.rules[r.rule];
        text = `{elever} skal være sammen, men ${rule.name} på ${quote(rule.column)} holder nogle af dem adskilt.`;
        // Adskil (den almindelige) stopper kun, når blokken koster ekstra par.
        if (rule.type === 'separate') text += ' Sammen giver de flere par i samme gruppe, end klassen ellers er nødt til.';
        break;
      }
      case 'together-across-lock':
        text = '{elever} skal være sammen, men nogle af dem står i en låst gruppe og andre ikke.';
        break;
      case 'together-across-pool':
        finding.values = r.pools.map((p) => task.pools[p].name);
        text = `{elever} skal være sammen, men Opdel deler dem i hver sin pulje (${r.pools.map((p) => quote(task.pools[p].name)).join(' og ')}).`;
        break;
      case 'matrix-empty-source':
        finding.values = r.source !== null ? [r.source] : [];
        text =
          r.source !== null
            ? `${sourceWords(task).the} ${quote(r.source)} har ingen elever, så der kan ikke dannes matrixgrupper med én fra ${sourceWords(task).each}.`
            : 'Der er ingen stamgrupper at danne matrixgrupper ud fra.';
        break;
      default:
        text = 'Grupperne kan ikke dannes.';
    }
    if (r.code.startsWith('together-')) text += ' Du kan danne grupperne uden aftalen denne ene gang.';
    return message(task, finding, text);
  });
}

// Alt, opskriften kan sige på forhånd. Bruges af check(input) og af run().
// withRuleLimits: også "kan ikke opfyldes"-beskederne (de bedst mulige).
// separatePairs: blokke med flere fra en Adskil-regel, som ikke stopper
// dannelsen (fra checkFeasibility).
export function preRunMessages(task, layout, blocks, withRuleLimits = true, separatePairs = []) {
  const out = [];
  const perPool = groupsPerPool(task, layout);
  const poolCount = (p) => (layout.wholeTask ? layout.total : perPool[p]);

  // Opdel (3.5): tomme celler og små puljer.
  const smallest =
    task.splitRules.length && task.size.mode === 'perGroup'
      ? task.size.adjust === 'minus' ? task.size.target - 1 : task.size.target
      : 0;
  // Med én Opdel-regel er de tomme celler selv en pulje. Er den for lille til
  // en hel gruppe, siger beskeden om tomme celler det, og "har kun 1 elev"
  // springes over for den pulje. Før kom to advarsler om den samme ene elev
  // (417. gennemsyn: én ny elev uden Emne gav "2 advarsler").
  const emptyPoolIsSmall = (members) => task.splitRules.length === 1 && members.length < smallest;
  for (const rule of task.splitRules) {
    const empty = [];
    for (let s = 0; s < task.n; s++) if (rule.textId[s] < 0) empty.push(s);
    if (empty.length) {
      const who = empty.length === 1 ? '1 elev har' : `${empty.length} elever har`;
      const what = !emptyPoolIsSmall(empty)
        ? 'danner grupper for sig'
        : empty.length === 1
          ? 'står derfor alene i en gruppe'
          : 'danner derfor en mindre gruppe for sig';
      out.push(
        message(
          task,
          { type: 'note', code: 'split-empty-cells', rule: rule.index, students: empty },
          `Opdel på ${quote(rule.column)}: ${who} ikke udfyldt ${quote(rule.column)} og ${what} ({elever}).`,
        ),
      );
    }
  }
  if (smallest) {
    task.pools.forEach((pool, p) => {
      const emptyPool = task.splitRules.length === 1 && pool.values[0] === '';
      if (pool.members.length < smallest && !emptyPool) {
        // Én elev i puljen står alene i sin gruppe. "Gruppen bliver mindre"
        // sagde det ikke tydeligt nok (237. gennemsyn: den eneste med "Andet"
        // i en Køn-kolonne stod alene, og beskeden lød som en lille skævhed).
        // Eleverne nævnes, så læreren kan se, hvem det gælder.
        const alone = pool.members.length === 1;
        out.push(
          message(
            task,
            { type: 'note', code: 'small-pool', rule: task.splitRules[0].index, pool: p, students: pool.members },
            alone
              ? `Opdel: ${quote(pool.name)} har kun 1 elev, som derfor står alene i en gruppe ({elever}).`
              : `Opdel: ${quote(pool.name)} har kun ${pool.members.length} elever, så gruppen bliver mindre end de andre ({elever}).`,
          ),
        );
      }
    });
  }

  // Antal grupper (4): færre/flere end bedt om, emner.
  for (const note of layout.notes) {
    if (note.code === 'fewer-groups-than-asked') {
      out.push(message(task, { type: 'note', code: note.code }, `Der blev bedt om ${task.size.count} grupper, men der er kun ${studentsWord(task.n)} at fordele. Der dannes ${layout.total === 1 ? '1 ny gruppe' : `${layout.total} nye grupper`}.`));
    } else if (note.code === 'fewer-groups-than-pools') {
      out.push(
        message(
          task,
          { type: 'note', code: note.code, rule: task.splitRules[0]?.index ?? null },
          `Der blev bedt om ${groupsWord(task.size.count)}, men Opdel giver ${task.pools.length} puljer, og hver pulje skal have mindst én gruppe. Der dannes derfor ${layout.total} nye grupper.`,
        ),
      );
    } else if (note.code === 'topic-rounding') {
      const T = task.topics.length;
      out.push(
        message(
          task,
          { type: 'note', code: note.code },
          note.smaller
            ? `Der er ${T} emner, så der dannes ${note.to} grupper i alt (én pr. emne), selvom grupperne så kun får ${studentsWord(note.smallest)}. Vil du hellere have større grupper, bliver der færre grupper, og et emne udgår.`
            : `Antallet af grupper er rundet fra ${note.from} til ${note.to}, så det går op med de ${T} emner.`,
        ),
      );
    }
  }
  const allGroups = layout.total + task.locked.length;
  if (task.view === 'home' && task.topics.length > allGroups && allGroups > 0) {
    out.push(
      message(
        task,
        { type: 'note', code: 'more-topics-than-groups', values: task.topics.slice(allGroups) },
        `Der er ${task.topics.length} emner, men kun ${groupsWord(allGroups)}, så ${task.topics.length - allGroups === 1 ? 'et emne får' : `${task.topics.length - allGroups} emner får`} ingen gruppe.`,
      ),
    );
  }

  // Matrix (9): kilden, der sætter loftet, og elever uden stamgruppe.
  if (task.view === 'matrix' && task.matrix) {
    const sources = task.matrix.sources;
    if (task.size.mode === 'full' && sources.length) {
      // Den fulde størrelse (med dagens fraværende): det er den, der sætter
      // antallet (computeLayout). Fravær giver sin egen note herunder.
      const sizes = sources.map((s) => s.full);
      const min = Math.min(...sizes);
      if (min > 0 && sizes.some((x) => x > min)) {
        const limiting = sources.filter((s) => s.full === min).map((s) => s.label);
        const w = sourceWords(task);
        // Hvor mange fra samme stamgruppe en matrixgruppe højst kan få
        const most = Math.ceil(Math.max(...sizes) / min);
        out.push(
          message(
            task,
            { type: 'note', code: 'matrix-limited-by', values: limiting },
            `Hver matrixgruppe får én elev fra ${w.each}. ` +
              `${sourcesText(task, limiting, w)} har kun ${min} ${min === 1 ? 'elev' : 'elever'}, så der bliver ${min} ${min === 1 ? 'matrixgruppe' : 'matrixgrupper'}. ` +
              `Eleverne til overs fra de større ${w.many} fordeles, så nogle matrixgrupper får ${most === 2 ? 'to' : `op til ${most}`} fra samme ${w.one}. ` +
              `Vil du have præcis én fra hver, skal ${w.theMany} være lige store${w.one === 'stamgruppe' ? ': dan dem fx igen med et andet antal grupper' : ''}.`,
          ),
        );
      }
      // Fravær (Kenneth 8/12 2026, forslag 255): en kilde med færre til stede,
      // end der er matrixgrupper, giver nogle grupper uden en fra den i dag.
      // Antallet af grupper er det samme som uden fravær.
      const groupCount = Math.min(min, task.n);
      const short = sources.filter((s) => s.absent > 0 && s.members.length < groupCount && groupCount > 0);
      if (short.length) {
        const w = sourceWords(task);
        const parts = short.map((s) => {
          const missing = groupCount - s.members.length;
          return `${missing === 1 ? '1 matrixgruppe' : `${missing} matrixgrupper`} ingen fra ${quote(s.label)}`;
        });
        out.push(
          message(
            task,
            { type: 'note', code: 'matrix-absent', values: short.map((s) => s.label) },
            (short.length > MAX_SOURCES_IN_TEXT
              ? `Der er fravær i ${sourcesText(task, short.map((s) => s.label), w)}, så i dag mangler nogle matrixgrupper en fra én af dem. `
              : `Der er fravær i ${short.length === 1 ? `${w.the.toLowerCase()} ${quote(short[0].label)}` : `${w.theMany} ${joinAnd(short.map((s) => quote(s.label)))}`}, ` +
                `så i dag får ${joinAnd(parts)}. `) +
              `Der bliver stadig ${groupCount} matrixgrupper, ` +
              `så en elev, der kommer senere, kan sættes i en gruppe, der mangler en fra ${w.the.toLowerCase()}.`,
          ),
        );
      }
    }
    if (task.matrix.outside.length) {
      // Uden tid i teksten: noten står også i prøvekørslen før "Dan matrixgrupper",
      // hvor eleven endnu ikke er placeret ("er placeret" stod ved siden af
      // beskeden om, at eleven ikke står i nogen matrixgruppe).
      const k = task.matrix.outside.length;
      out.push(
        message(
          task,
          { type: 'note', code: 'not-in-home-group', students: task.matrix.outside },
          `${k === 1 ? '1 elev står' : `${k} elever står`} ikke i nogen stamgruppe ({elever}) og kommer alligevel med i en matrixgruppe.`,
        ),
      );
    }
  }

  // Tal og tekst (3.3).
  const seenColumns = new Set();
  for (const rule of task.rules) {
    if (!rule.num) continue;
    const key = `${rule.column}\u0000${rule.ranked}`;
    if (rule.ranked) {
      const off = [];
      const values = new Set();
      for (let s = 0; s < task.n; s++) {
        if (rule.textId[s] >= 0 && Number.isNaN(rule.num[s])) {
          off.push(s);
          values.add(spelling(rule, rule.textId[s]));
        }
      }
      if (off.length && !seenColumns.has(key)) {
        seenColumns.add(key);
        out.push(
          message(
            task,
            { type: 'note', code: 'unranked-values', rule: rule.index, students: off, values: [...values] },
            `${off.length === 1 ? '1 elev har' : `${off.length} elever har`} en værdi i ${quote(rule.column)}, som ikke står i rækkefølgen (${[...values].slice(0, 3).map(quote).join(', ')}), og placeres frit.`,
          ),
        );
      }
    } else if (rule.hasNumbers) {
      const off = [];
      const values = new Set();
      for (let s = 0; s < task.n; s++) {
        if (rule.textId[s] >= 0 && Number.isNaN(rule.num[s])) {
          off.push(s);
          values.add(spelling(rule, rule.textId[s]));
        }
      }
      if (off.length && !seenColumns.has(key)) {
        seenColumns.add(key);
        out.push(
          message(
            task,
            { type: 'note', code: 'non-numeric-cells', rule: rule.index, students: off, values: [...values] },
            `${off.length === 1 ? '1 elev har' : `${off.length} elever har`} en værdi i ${quote(rule.column)}, der ikke er et tal (${[...values].slice(0, 3).map(quote).join(', ')}), og placeres frit.`,
          ),
        );
      }
    } else if (rule.type !== 'group_sort' && rule.valueKeys.length) {
      out.push(
        message(
          task,
          { type: 'note', code: 'text-only-column', rule: rule.index },
          `${rule.name} på ${quote(rule.column)}: kolonnen har ingen tal, så reglen gør ingenting. Giv værdierne en rækkefølge (fx Lav < Middel < Høj), så kan reglen bruge dem.`,
        ),
      );
    }
  }

  // Regler, der trækker hver sin vej, og regler, der står to gange (6.10).
  for (let j = 0; j < task.rules.length; j++) {
    const b = task.rules[j];
    for (let i = 0; i < j; i++) {
      const a = task.rules[i];
      if (a.column !== b.column) continue;
      const types = new Set([a.type, b.type]);
      let code = null;
      if (a.type === b.type) {
        const same = a.type !== 'separate' && a.type !== 'strict_separate' ? true : sameSet(a.selected, b.selected);
        code = same ? 'duplicate-rule' : 'opposing-rules';
      } else if (types.has('balance') && types.has('minimizediff')) code = 'opposing-rules';
      else if ((types.has('separate') || types.has('strict_separate')) && (types.has('cluster') || types.has('group_sort'))) code = 'opposing-rules';
      if (!code) continue;
      out.push(
        message(
          task,
          { type: 'conflict', code, rule: b.index },
          code === 'duplicate-rule'
            ? `${b.name} på ${quote(b.column)} står to gange i opskriften, så den tæller dobbelt.`
            : `${a.name} og ${b.name} på ${quote(b.column)} trækker hver sin vej. Den øverste vejer tungest.`,
        ),
      );
      break;
    }
  }

  if (withRuleLimits) {
    out.push(...ruleLimitMessages(task, layout, blocks, poolCount));
    // Skal sammen og Adskil: ingen grund til at stoppe, men læreren skal vide,
    // at parret i blokken bliver et af de par, der ikke kan undgås (spørgsmål 51).
    for (const pair of separatePairs) {
      const rule = task.rules[pair.rule];
      out.push(
        message(
          task,
          { type: 'note', code: 'together-separate-pair', rule: rule.index, pool: pair.pool, students: pair.students, values: selectedSpellings(rule) },
          `{elever} skal være sammen og har ${pair.students.length === 2 ? 'begge' : 'alle'} en værdi, som ${rule.name} på ${quote(rule.column)}${inPool(task, pair.pool)} holder adskilt. Det giver ikke flere par i samme gruppe, end klassen alligevel er nødt til, så de bliver et af parrene.`,
        ),
      );
    }
  }
  return out;
}

function sameSet(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

// Det bedst mulige for de tunge regler og Fordel, før kørslen.
function ruleLimitMessages(task, layout, blocks, poolCount) {
  const out = [];
  for (const rule of task.rules) {
    if (rule.type === 'separate' || rule.type === 'strict_separate') {
      task.pools.forEach((pool, p) => {
        const marked = pool.members.filter((s) => rule.marked[s]);
        const k = poolCount(p);
        if (marked.length <= k) return;
        const best = evenSpreadPairs(marked.length, k);
        out.push(
          message(
            task,
            { type: 'impossible', code: 'separate-unavoidable', rule: rule.index, pool: layout.wholeTask ? null : p, students: marked, values: selectedSpellings(rule) },
            `${rule.name} på ${quote(rule.column)}${inPool(task, layout.wholeTask ? null : p)}: ${marked.length} elever skal adskilles, men der er kun ${k} ${k === 1 ? 'gruppe' : 'grupper'}. ${best === 1 ? 'Mindst to ender i samme gruppe.' : `Det giver mindst ${best} par i samme gruppe.`}`,
          ),
        );
      });
    } else if (rule.type === 'cluster') {
      task.pools.forEach((pool, p) => {
        const counts = new Map();
        for (const s of pool.members) if (rule.textId[s] >= 0) counts.set(rule.textId[s], (counts.get(rule.textId[s]) || 0) + 1);
        const lonely = [...counts].filter(([, c]) => c === 1).map(([v]) => v);
        if (lonely.length) {
          const who = pool.members.filter((s) => lonely.includes(rule.textId[s]));
          out.push(
            message(
              task,
              { type: 'impossible', code: 'cluster-unavoidable', rule: rule.index, pool: p, students: who, values: lonely.map((v) => spelling(rule, v)) },
              lonely.length === 1
                ? `Klyng på ${quote(rule.column)}${inPool(task, p)}: kun én elev har ${quote(spelling(rule, lonely[0]))} ({elever}), så eleven kan ikke klynges.`
                : `Klyng på ${quote(rule.column)}${inPool(task, p)}: ${lonely.length} værdier har kun én elev hver (${lonely.slice(0, 3).map((v) => quote(spelling(rule, v))).join(', ')}), så de elever kan ikke klynges ({elever}).`,
            ),
          );
        }
        // Plads til par: en gruppe med s pladser kan rumme ⌊s/2⌋ værdier med mindst to.
        const shared = [...counts.values()].filter((c) => c >= 2).length;
        const sizes = layout.wholeTask ? layout.pools[0].sizes : layout.pools[p].sizes;
        const room = sizes.reduce((sum, s) => sum + Math.floor(s / 2), 0);
        if (shared > room) {
          out.push(
            message(
              task,
              { type: 'impossible', code: 'cluster-unavoidable', rule: rule.index, pool: p },
              `Klyng på ${quote(rule.column)}${inPool(task, p)}: der er ${shared} forskellige værdier, men grupperne har kun plads til ${room} par. Nogle elever kommer til at stå alene med deres værdi.`,
            ),
          );
        }
      });
    } else if (rule.type === 'distribute') {
      task.pools.forEach((pool, p) => {
        const k = poolCount(p);
        if (k < 2) return;
        const uneven = unevenValues(task, rule, p, k);
        if (!uneven.length) return;
        const parts = uneven.slice(0, 3).map(([v, c]) => {
          const low = Math.floor(c / k);
          return `${c} med ${quote(spelling(rule, v))} i ${k} grupper, så nogle får ${low + 1}, andre ${low}`;
        });
        out.push(
          message(
            task,
            { type: 'note', code: 'rule-not-met', rule: rule.index, pool: p, values: uneven.map(([v]) => spelling(rule, v)), unavoidable: true },
            `Fordel på ${quote(rule.column)}${inPool(task, p)} kan ikke gå helt lige op: ${parts.join('; ')}.`,
          ),
        );
      });
    }
  }
  // Undgå hinanden: flere i en aftale end grupper (6.3).
  for (const list of task.avoid) {
    task.pools.forEach((pool, p) => {
      const inside = list.filter((s) => task.poolOf[s] === p);
      const k = poolCount(p);
      if (inside.length <= k || inside.length < 2) return;
      const best = evenSpreadPairs(inside.length, k);
      // students er hele aftalen (appen genkender aftalen på den), men tallet
      // tæller kun dem i puljen. Går aftalen på tværs af Opdel, står der
      // derfor "3 af eleverne", ikke "3 elever" foran fire navne (193.).
      const who = inside.length < list.length ? `${inside.length} af eleverne` : `${inside.length} elever`;
      out.push(
        message(
          task,
          { type: 'impossible', code: 'avoid-unavoidable', pool: p, students: list },
          `Undgå hinanden${inPool(task, p)}: ${who} ({elever}) skal i hver sin gruppe, men der er kun ${k} ${k === 1 ? 'gruppe' : 'grupper'}. ${best === 1 ? 'Mindst to ender i samme gruppe.' : `Det giver mindst ${best} par i samme gruppe.`}`,
        ),
      );
    });
  }
  // Gerne med én af: kan aftalen slet ikke opfyldes med denne opdeling? Det
  // er en note, ikke en rød besked: aftalen er blød og stopper intet.
  for (const agreement of task.prefer) {
    const p = task.poolOf[agreement.main];
    const sameSide = agreement.partners.some((s) => task.poolOf[s] === p);
    const sizes = layout.wholeTask ? layout.pools[0]?.sizes || [] : layout.pools[p]?.sizes || [];
    const biggest = sizes.length ? Math.max(...sizes) : 0;
    const reachable = reachablePartners(task, agreement, layout.total, blocks, sizes).length > 0;
    const room = biggest >= 2;
    if (reachable && room) continue;
    // Matrix: står alle makkerne, der ellers kunne nås, i samme kilde som
    // hovedpersonen? Så er det blandingen af stamgrupperne, der skiller dem.
    const avoided = (s) => task.avoid.some((list) => list.includes(s) && list.includes(agreement.main));
    const bySource = agreement.partners.some((s) => task.poolOf[s] === p && !avoided(s)
      && sameSpreadSource(task, agreement.main, s, layout.total));
    // Skal sammen: er der en makker, som kun blokkene skiller fra hovedpersonen?
    const byBlock = agreement.partners.some((s) => task.poolOf[s] === p && !avoided(s)
      && !sameSpreadSource(task, agreement.main, s, layout.total));
    let reason;
    if (!sameSide) reason = 'fordi Opdel deler dem i hver sin pulje';
    else if (!room) reason = 'fordi ingen gruppe har plads til to';
    else if (bySource) reason = `fordi matrixen tager højst én fra ${sourceWords(task).each}, og de står i samme ${sourceWords(task).one}`;
    else if (byBlock) reason = 'fordi Skal sammen-aftalerne fylder grupperne';
    else reason = 'fordi en Undgå hinanden-aftale holder dem adskilt';
    out.push(
      message(
        task,
        { type: 'note', code: 'prefer-unavoidable', pool: p, students: [agreement.main, ...agreement.partners] },
        `Gerne med én af${sameSide ? inPool(task, p) : ''}: {elev} kan ikke komme i gruppe med {andre}, ${reason}.`,
      ),
    );
  }
  // Matrix uden "Fuld": flere fra en kilde end matrixgrupper (9.3).
  const spread = sourceSpreadMessage(task, layout.total);
  if (spread) out.push(spread);
  return out;
}

// Matrix uden "Fuld", når en kilde har flere elever end der er matrixgrupper:
// så kan "højst én fra hver kilde" ikke holde, og det er klassens
// sammensætning, ikke en fejl i opsætningen. Beskeden siger, hvad læreren får
// i stedet: hvor mange fra hver af de store kilder, hver gruppe får. Det er en
// note (ikke rød). check(input) og svaret efter kørslen giver præcis den
// samme besked (samme code, values og tekst), så appen kan vise den én gang.
function sourceSpreadMessage(task, groupCount) {
  if (task.view !== 'matrix' || !task.matrix || task.size.mode === 'full' || groupCount <= 0) return null;
  const big = task.matrix.sources.filter((source) => source.members.length > groupCount);
  if (!big.length) return null;
  const range = (source) => {
    const low = Math.floor(source.members.length / groupCount);
    const high = Math.ceil(source.members.length / groupCount);
    return low === high ? String(low) : `${low}–${high}`;
  };
  const w = sourceWords(task);
  let parts = big.map((source) => `${range(source)} fra ${quote(source.label)}`);
  // Mange store kilder (et stort hold med få matrixgrupper): ét led pr.
  // spænd i stedet for ét pr. stamgruppe, fx "1–2 fra hver stamgruppe" eller
  // "1–2 fra hver af 30 stamgrupper og 2 fra hver af 4 stamgrupper".
  if (big.length > MAX_SOURCES_IN_TEXT) {
    const byRange = new Map();
    for (const source of big) byRange.set(range(source), (byRange.get(range(source)) || 0) + 1);
    parts = byRange.size === 1 && big.length === task.matrix.sources.length
      ? [`${[...byRange.keys()][0]} fra ${w.each}`]
      : [...byRange].map(([r, count]) => (count === 1 ? `${r} fra ${w.an}` : `${r} fra hver af ${count} ${w.many}`));
  }
  const others = task.matrix.sources.length > big.length ? ` De andre ${w.many} har højst én i hver gruppe.` : '';
  // Så mange matrixgrupper skal der til, før hver kan nøjes med én fra hver
  const needed = Math.max(...big.map((source) => source.members.length));
  return message(
    task,
    { type: 'note', code: 'matrix-sources-spread', values: big.map((source) => source.label) },
    `Højst én fra ${w.each} kan ikke lade sig gøre med ${groupCount === 1 ? '1 matrixgruppe' : `${groupCount} matrixgrupper`}: nogle ${w.many} har flere elever, end der er grupper. ` +
      `Hver gruppe får ${joinAnd(parts)}, så jævnt som det kan blive.${others} ` +
      `Vil du have højst én fra hver, skal der være mindst ${needed} matrixgrupper.`,
  );
}

function joinAnd(list) {
  return list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} og ${list[list.length - 1]}`;
}

// Fordel: de værdier i puljen, hvis antal ikke går op i k grupper, som
// [værdi, antal]. Samme liste i check og efter kørslen, så beskedens values
// er de samme begge steder (spørgsmål 47).
function unevenValues(task, rule, p, k) {
  const counts = new Map();
  for (const s of task.pools[p].members) if (rule.textId[s] >= 0) counts.set(rule.textId[s], (counts.get(rule.textId[s]) || 0) + 1);
  return k > 0 ? [...counts].filter(([, c]) => c % k !== 0) : [];
}

// Fordel: eleverne i de Skal sammen-blokke i puljen p, der står i en gruppe,
// som ikke har sin retfærdige andel (deviant), og som selv koster noget dér:
// blokken har flere af én værdi end gruppens retfærdige andel ⌈c · s / N⌉,
// eller fylder så meget, at en anden værdi ikke kan få sin mindste andel
// ⌊c · s / N⌋ (fairDeviation i rules.js). Samme regnestykke som advarslen
// før kørslen (fordelCosts i src/js/modules/hints.js), men med gruppens
// faktiske størrelse. Tom liste, hvis ingen blok forklarer noget.
// Blokken kan også skubbe en anden gruppe skævt (tre piger i én gruppe
// efterlader for få til de andre), så forklaringen kræver kun ÉN dyr blok
// i en skæv gruppe, ikke at hver skæv gruppe har sin egen.
function costlyFordelBlocks(task, rule, blocks, groups, deviant, p) {
  const N = task.pools[p].members.length;
  if (!N) return [];
  const counts = poolValueCounts(task, rule)[p];
  const students = [];
  // En skæv gruppe i puljen rummer kun puljens elever, så blokke fra andre
  // puljer falder fra her af sig selv.
  for (const block of blocks) {
    const g = deviant.find((h) => groups[h].includes(block[0]));
    if (g === undefined) continue;
    const size = groups[g].length;
    const inBlock = new Map();
    let needed = 0;
    for (const s of block) {
      const v = rule.textId[s];
      if (v >= 0) inBlock.set(v, (inBlock.get(v) || 0) + 1);
      else needed++;
    }
    let costly = false;
    for (const [v, c] of counts) {
      const low = Math.floor((c * size) / N);
      const high = (c * size) % N === 0 ? low : low + 1;
      const here = inBlock.get(v) || 0;
      if (here > high) costly = true;
      needed += Math.max(here, low);
    }
    if (costly || needed > size) students.push(...block);
  }
  return students;
}

// Fordel: det mindst mulige tal i puljen p med puljens Skal sammen-blokke
// og gruppernes størrelser, eller null (ingen grænse). Se
// fordelBlockMinDeviation i bounds.js.
function fordelPoolLeast(task, rule, blocks, groups, poolGroups, p) {
  const counts = poolValueCounts(task, rule)[p];
  const index = new Map([...counts.keys()].map((v, i) => [v, i]));
  const valueCounts = [...counts.values()];
  let blanks = task.pools[p].members.length;
  for (const c of valueCounts) blanks -= c;
  const sizes = poolGroups.map((g) => groups[g].length);
  const inPool = blocks
    .filter((block) => block.every((s) => task.poolOf[s] === p))
    .map((block) => {
      const c = new Array(valueCounts.length).fill(0);
      let none = 0;
      for (const s of block) {
        const v = rule.textId[s];
        if (v >= 0 && index.has(v)) c[index.get(v)]++;
        else none++;
      }
      return { counts: c, blanks: none };
    });
  // Kun blokke, der koster noget i enhver gruppestørrelse (510. gennemsyn,
  // se fordelCostlyBlocks i bounds.js).
  return fordelBlockMinDeviation(valueCounts, blanks, sizes, fordelCostlyBlocks(valueCounts, blanks, sizes, inPool));
}

// "66 med "M" og 54 med "K"": hvor mange i puljerne har hver værdi, flest
// først. Store og små bogstaver tæller ens, som i motoren. Højst fire
// værdier; resten bliver til "og 3 andre værdier".
const MAX_VALUES_IN_TEXT = 4;
function valueCountText(task, rule, pools) {
  const counts = new Map();
  const all = poolValueCounts(task, rule);
  for (const q of pools) for (const [v, c] of all[q]) counts.set(v, (counts.get(v) || 0) + c);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const parts = sorted.slice(0, MAX_VALUES_IN_TEXT).map(([v, c]) => `${c} med ${quote(spelling(rule, v))}`);
  const rest = sorted.length - MAX_VALUES_IN_TEXT;
  if (rest > 0) parts.push(rest === 1 ? '1 anden værdi' : `${rest} andre værdier`);
  return joinAnd(parts);
}

// Eleverne i de Skal sammen-blokke, der står i de røde grupper `bad` og er
// mere end ét trin fra hinanden på rule's rangering, eller null, hvis bare én
// rød gruppe står uden sådan en blok (så kunne den være undgået).
function wideBlocksIn(rule, blocks, groups, bad) {
  if (!bad.length) return null;
  const wide = blocks.filter((block) => {
    let min = Infinity;
    let max = -Infinity;
    for (const s of block) {
      const v = rule.num[s];
      if (Number.isNaN(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return max - min > 1 + 1e-9;
  });
  const students = [];
  for (const g of bad) {
    const inside = wide.filter((block) => groups[g].includes(block[0]));
    if (!inside.length) return null;
    for (const block of inside) students.push(...block);
  }
  return students;
}

// Saml på tekst: eleverne i de Skal sammen-blokke, der står i de blandede
// grupper `bad` og har mindst to forskellige værdier (tomme celler tæller
// ikke), eller null, hvis bare én blandet gruppe står uden sådan en blok.
function mixedBlocksIn(rule, blocks, groups, bad) {
  if (!bad.length) return null;
  const mixed = blocks.filter((block) => {
    const seen = new Set();
    for (const s of block) if (rule.textId[s] >= 0) seen.add(rule.textId[s]);
    return seen.size > 1;
  });
  const students = [];
  for (const g of bad) {
    const inside = mixed.filter((block) => groups[g].includes(block[0]));
    if (!inside.length) return null;
    for (const block of inside) students.push(...block);
  }
  return students;
}

function selectedSpellings(rule) {
  const out = [];
  rule.valueKeys.forEach((key, v) => {
    if (rule.selected.has(key)) out.push(spelling(rule, v));
  });
  return out;
}

// -------------------------------------------------- efter kørslen

// Hvordan gik det? Én besked pr. regel, der ikke er opfyldt (spec. 8.1):
//   - "Det kunne ikke undgås", når tallet er det bedst mulige (unavoidable),
//   - "det er nok det bedste, klassen tillader", når mange forsøg hver for
//     sig endte med præcis samme resultat (likelyBest; så hjælper det næppe
//     at danne igen),
//   - ellers "Prøv at danne igen".
// Adskil, Adskil altid, Klyng og Fordel får én besked pr. pulje (med Opdel),
// og Undgå hinanden én pr. aftale og pulje, så nøglen er den samme som
// advarslen før kørslen (spørgsmål 47). De andre regler får én besked i alt.
// info: { layout, blocks (Skal sammen, fra checkFeasibility), bounds (fra bounds.js), likelyBest }.
export function postRunMessages(task, groups, evaluation, info = {}) {
  const bounds = info.bounds || new Map();
  const likelyBest = Boolean(info.likelyBest);
  const layout = info.layout;
  const wholeTask = Boolean(layout && layout.wholeTask);
  // Puljen for hver gruppe og antallet af grupper i hver pulje.
  const groupPool = groups.map((_, g) => (layout && !wholeTask ? layout.groups[g].pool : 0));
  const poolCount = (p) => (wholeTask ? groups.length : groupPool.filter((q) => q === p).length);
  // Med "Fuld" i matrix er hele opgaven én pulje (som før kørslen).
  const poolList = wholeTask ? [null] : task.pools.map((_, p) => p);
  const groupsIn = (p) => groups.map((_, g) => g).filter((g) => p === null || groupPool[g] === p);
  const ending = (unavoidable, short = false) => {
    if (unavoidable) return short ? ' Det kunne ikke undgås.' : ' Det kunne ikke undgås med denne klasse.';
    if (likelyBest) return ' Mange forsøg endte samme sted, så det er nok det bedste, denne klasse tillader.';
    return ' Prøv at danne igen.';
  };
  const note = (finding, text) => {
    const msg = message(task, { type: 'note', code: 'rule-not-met', ...finding }, text);
    msg.likelyBest = !finding.unavoidable && likelyBest;
    return msg;
  };
  const out = [];
  const { results, avoid, sources } = evaluation;
  for (const rule of task.rules) {
    const r = results[rule.index];
    if (rule.type === 'aggregate' || r.met !== false) continue;
    if (['strict_separate', 'separate', 'cluster', 'distribute'].includes(rule.type)) {
      for (const p of poolList) {
        const bad = groupsIn(p).filter((g) => r.groups[g].met === false);
        if (!bad.length) continue;
        const value = groupsIn(p).reduce((sum, g) => sum + r.groups[g].value, 0);
        let text;
        let unavoidable;
        let values = [];
        // Fordel: elever i en Skal sammen-blok, der forklarer bruddet.
        let fordelBlock = [];
        if (rule.type === 'distribute') {
          // values er de samme som i check (værdierne, der ikke går lige op).
          // Er tallet 0, har hver gruppe sin retfærdige andel (fairDeviation i
          // rules.js), og så er grupperne så lige, som klassen tillader. Det
          // gælder også, når nogle grupper falder uden om dagens test
          // (⌈størrelse / antal værdier⌉): med 66 "M" og 54 "K" i 6 grupper
          // får hver gruppe 11 og 9, og dagens grænse er 10. Før stod der
          // "går ikke helt op … Det kunne ikke undgås" (213. gennemsyn), nu
          // tæller det ikke som et brud (250. gennemsyn, Kenneth 6/12).
          // Er tallet over 0, kan en ny dannelse måske gøre det bedre.
          const pools = p === null ? task.pools.map((_, q) => q) : [p];
          values = [...new Set(pools.flatMap((q) => unevenValues(task, rule, q, poolCount(q)).map(([v]) => spelling(rule, v))))];
          if (value === 0) {
            // Svarets met er true her (ruleLine i engine.js), og noten er
            // blå og "det bedst mulige" (unavoidable).
            out.push(note({ rule: rule.index, pool: p, values, unavoidable: true, evenAsPossible: true, students: [] },
              `Fordel på ${quote(rule.column)}${inPool(task, p)}: grupperne er så lige, som klassen tillader (${valueCountText(task, rule, pools)} i ${groupsIn(p).length === 1 ? '1 gruppe' : `${groupsIn(p).length} grupper`}).`));
            continue;
          }
          unavoidable = false;
          text = `Fordel på ${quote(rule.column)}${inPool(task, p)} går ikke helt op i ${bad.length === 1 ? '1 gruppe' : `${bad.length} grupper`} (${groupList(bad)}).`;
          // Står en Skal sammen-blok med for mange af én værdi i en af de
          // skæve grupper, siger beskeden det. Før stod der kun "nok det
          // bedste" eller "Prøv at danne igen", og læreren kunne ikke se, at
          // aftalen var grunden (506. gennemsyn).
          // Er tallet det mindst mulige med blokkene (fordelBlockMinDeviation
          // i bounds.js, eksakt for gruppernes størrelser), slutter noten med
          // "Det kunne ikke undgås" (509. gennemsyn).
          if (p !== null) {
            const deviant = groupsIn(p).filter((g) => r.groups[g].value > 0);
            fordelBlock = costlyFordelBlocks(task, rule, info.blocks || [], groups, deviant, p);
            const least = fordelPoolLeast(task, rule, info.blocks || [], groups, groupsIn(p), p);
            unavoidable = least !== null && value <= least;
          }
        } else if (rule.type === 'cluster') {
          // Grænsen fra bounds.js tager gruppernes størrelser med (244 og
          // 210. gennemsyn: grupper med et ulige antal pladser).
          // Uden den (matrix "Fuld") gælder den gamle.
          const bound = bounds.get(rule.index);
          const best = p === null
            ? Math.max(r.best, bound?.value ?? 0)
            : Math.max(clusterPoolBest(task, rule, p), bound?.pools?.[p] ?? 0);
          unavoidable = value <= best;
          text = `Klyng på ${quote(rule.column)}${inPool(task, p)}: ${value === 1 ? '1 elev står alene med sin værdi' : `${value} elever står alene med deres værdi`} (${groupList(bad)}).`;
        } else {
          const best = p === null ? r.best : separatePoolBest(task, rule, info.blocks || [], p, poolCount(p));
          unavoidable = value <= best;
          text = `${rule.name} på ${quote(rule.column)}${inPool(task, p)}: ${value === 1 ? 'to ender i samme gruppe' : `${value} par ender i samme gruppe`} (${groupList(bad)}).`;
        }
        // Skal sammen-blokke med flere fra Adskil: beskeden nævner dem som et
        // af parrene (spørgsmål 51), og eleverne står i students.
        const inBlocks = (info.separatePairs || []).filter((x) => x.rule === rule.index && x.pool === p);
        const students = inBlocks.flatMap((x) => x.students);
        let blockText = '';
        if (inBlocks.length === 1 && students.length === 2) blockText = ' {elever} er et af parrene, fordi de skal være sammen.';
        else if (students.length) blockText = ' Parrene mellem {elever} kommer af, at de skal være sammen.';
        else if (fordelBlock.length) {
          // Appen sætter navnene sammen med komma (joinNames), så de står i
          // parentes, som ved Ensartede og Saml (wideBlocksIn).
          students.push(...fordelBlock);
          blockText = ' Det kommer af elever, der skal være sammen og har flere af samme værdi, end én gruppe skal have ({elever}).';
        }
        out.push(note({ rule: rule.index, pool: p, values, unavoidable, students }, text + ending(unavoidable) + blockText));
      }
      continue;
    }
    const bad = r.groups.map((g, i) => (g.met === false ? i : -1)).filter((i) => i >= 0);
    const unavoidable = r.best !== null && r.best !== undefined && r.value <= r.best + 1e-9;
    let text;
    switch (rule.type) {
      case 'balance':
        text = `Balancér på ${quote(rule.column)}: ${bad.length === 1 ? '1 gruppe ligger' : `${bad.length} grupper ligger`} mere end 5 % fra snittet (${groupList(bad)}).`;
        break;
      case 'minimizediff':
        // På en rangeret kolonne er grænsen ét trin (rules.js similarEnough,
        // 426.), og det siges med det samme.
        text = rule.ranked
          ? `Ensartede på ${quote(rule.column)}: i ${bad.length === 1 ? '1 gruppe' : `${bad.length} grupper`} er nogen mere end ét trin fra hinanden (${groupList(bad)}).`
          : `Ensartede på ${quote(rule.column)}: ${bad.length === 1 ? '1 gruppe er' : `${bad.length} grupper er`} ikke ensartede nok (${groupList(bad)}).`;
        break;
      case 'group_sort':
        text = `Saml på ${quote(rule.column)} er ikke helt opfyldt${bad.length ? ` (${groupList(bad)})` : ''}.`;
        break;
      default:
        continue;
    }
    // Balancér: nået grænsen fra bounds.js, eller så få grupper uden for de
    // 5 %, som klassens tal overhovedet tillader.
    // Saml på tekst: nået grænsen fra bounds.js (collectBound), der tager
    // gruppernes størrelser med (kritisk gennemgang 2.6). Med 10 Lav,
    // 10 Middel og 10 Høj i 7 grupper må én gruppe blandes.
    const bound = rule.type === 'balance' || (rule.type === 'group_sort' && rule.mode === 'text')
      ? bounds.get(rule.index) : null;
    const boundReached = Boolean(bound) && (atBound(r.value, bound.value)
      || (rule.type === 'balance' && bad.length <= bound.minBad));
    // Ensartede og Saml på en rangeret kolonne: en Skal sammen-blok, hvis
    // elever er mere end ét trin fra hinanden (fx Lav og Høj), gør sin gruppe
    // rød i enhver deling (similarEnough, 426.). Står der sådan en blok i
    // hver af de røde grupper, kunne reglen ikke opfyldes, og beskeden siger
    // hvorfor. Før stod der kun "nok det bedste" eller "Prøv at danne igen",
    // som ingen ny dannelse kan rette (500. gennemsyn).
    const wide = rule.ranked && (rule.type === 'minimizediff' || rule.type === 'group_sort')
      ? wideBlocksIn(rule, info.blocks || [], groups, bad) : null;
    if (wide) {
      // "Det kunne ikke undgås" kun, når så få grupper er røde, som blokkene
      // mindst kræver: de kan dele en gruppe, så to par Lav og Høj i hver sin
      // gruppe på 4 kunne have været én rød gruppe. Ellers står forklaringen
      // stadig, men med den almindelige slutning.
      const biggest = Math.max(1, ...groups.map((members) => members.length));
      const forced = bad.length <= Math.ceil(wide.length / biggest);
      // Appen sætter navnene sammen med komma (joinNames), så de står i
      // parentes og ikke som sætningens grundled.
      const blockText = wide.length === 2
        ? ' Det kommer af et par, der skal være sammen, men er mere end ét trin fra hinanden ({elever}).'
        : ' Det kommer af elever, der skal være sammen, men er mere end ét trin fra hinanden ({elever}).';
      out.push(note({ rule: rule.index, unavoidable: forced, students: wide }, text + ending(forced) + blockText));
      continue;
    }
    const isUnavoidable = unavoidable || boundReached;
    // Saml på tekst: et Skal sammen-par med hver sin værdi (fx Lav og Middel)
    // blander sin gruppe i enhver deling. Står der sådan et par i hver af de
    // blandede grupper, siger noten det, som ved en rangeret kolonne
    // herover. Før stod der kun "nok det bedste" eller "Prøv at danne igen"
    // (519. gennemsyn). Slutningen er den samme som før: reglen måler også,
    // hvor mange grupper hver værdi fordeles på, så parret alene beviser ikke,
    // at resten var det bedst mulige.
    const mixed = rule.type === 'group_sort' && rule.mode === 'text'
      ? mixedBlocksIn(rule, info.blocks || [], groups, bad) : null;
    if (mixed) {
      const blockText = mixed.length === 2
        ? ' Det kommer af et par, der skal være sammen, men har hver sin værdi ({elever}).'
        : ' Det kommer af elever, der skal være sammen, men har forskellige værdier ({elever}).';
      out.push(note({ rule: rule.index, unavoidable: isUnavoidable, students: mixed }, text + ending(isUnavoidable) + blockText));
      continue;
    }
    out.push(note({ rule: rule.index, unavoidable: isUnavoidable }, text + ending(isUnavoidable)));
  }
  // Undgå hinanden: én besked pr. aftale og pulje, med aftalens elever (som
  // advarslen før kørslen).
  if (avoid.value > 0) {
    const groupOf = new Int32Array(task.n).fill(-1);
    groups.forEach((members, g) => {
      for (const s of members) groupOf[s] = g;
    });
    for (const list of task.avoid) {
      for (const p of task.pools.map((_, q) => q)) {
        const inside = list.filter((s) => task.poolOf[s] === p && groupOf[s] >= 0);
        const counts = new Map();
        for (const s of inside) counts.set(groupOf[s], (counts.get(groupOf[s]) || 0) + 1);
        let value = 0;
        const bad = [];
        for (const [g, c] of counts) {
          value += pairs(c);
          if (c > 1) bad.push(g);
        }
        if (!value) continue;
        bad.sort((a, b) => a - b);
        const k = wholeTask ? groups.length : poolCount(p);
        const unavoidable = value <= evenSpreadPairs(inside.length, k);
        out.push(
          note(
            { pool: p, students: list, unavoidable },
            `Undgå hinanden${inPool(task, p)}: {elever} skal i hver sin gruppe, men ${value === 1 ? 'to af dem står' : `${value} par af dem står`} i samme gruppe (${groupList(bad)}).${ending(unavoidable)}`,
          ),
        );
      }
    }
  }
  // Gerne med én af: én besked pr. aftale, hvor hovedpersonen står uden
  // nogen af sine makkere. Eleverne er aftalens (hovedpersonen først), som i
  // noten før kørslen, så de to har samme plads i appen.
  if (evaluation.prefer && evaluation.prefer.value > 0) {
    const groupOf = new Int32Array(task.n).fill(-1);
    groups.forEach((members, g) => {
      for (const s of members) groupOf[s] = g;
    });
    for (const agreement of task.prefer) {
      const g = groupOf[agreement.main];
      if (g < 0 || agreement.partners.some((s) => groupOf[s] === g)) continue;
      const p = task.poolOf[agreement.main];
      const capacities = [];
      groups.forEach((members, h) => {
        if (wholeTask || groupPool[h] === p) capacities.push(members.length);
      });
      const biggest = capacities.length ? Math.max(...capacities) : 0;
      const reachable = reachablePartners(task, agreement, groups.length, info.blocks || [], capacities).length > 0;
      const unavoidable = !reachable || biggest < 2;
      out.push(
        note(
          { pool: p, students: [agreement.main, ...agreement.partners], unavoidable },
          `Gerne med én af: {elev} står ikke i gruppe med {andre} ({gruppe:${g}}).${ending(unavoidable)}`,
        ),
      );
    }
  }
  // Matrix-kilder: er de spredt så jævnt, som det kan lade sig gøre, siger
  // noten fra før kørslen (matrix-sources-spread) det hele. Ellers nævnes
  // de grupper, hvor en kilde har flere end ⌈antal / grupper⌉.
  if (sources && sources.value > sources.best && task.size.mode !== 'full') {
    const k = groups.length;
    const sourceOf = task.matrix.sourceOf;
    const bad = [];
    const labels = new Set();
    groups.forEach((members, g) => {
      const counts = new Map();
      for (const s of members) if (sourceOf[s] >= 0) counts.set(sourceOf[s], (counts.get(sourceOf[s]) || 0) + 1);
      let over = false;
      for (const [src, c] of counts) {
        const source = task.matrix.sources[src];
        if (c > Math.ceil(source.members.length / k)) {
          over = true;
          labels.add(source.label);
        }
      }
      if (over) bad.push(g);
    });
    const names = [...labels].map(quote);
    out.push(
      note(
        { unavoidable: false, values: [...labels] },
        `Højst én fra ${sourceWords(task).each}: ${names.length ? `${joinAnd(names)} er ikke spredt så jævnt, som det kan lade sig gøre` : `${sourceWords(task).theMany} er ikke spredt så jævnt, som det kan lade sig gøre`}${bad.length ? ` (${groupList(bad)})` : ''}.${ending(false, true)}`,
      ),
    );
  }
  return out;
}

// "Samme besked" (spørgsmål 47): code + rule + pool + values + eleverne
// (sorteret). To beskeder med samme nøgle i ét svar er det samme forhold.
export function messageKey(m) {
  return JSON.stringify([m.code, m.rule, m.pool, m.values, [...m.students].sort()]);
}

// Sorterer beskederne som appen viser dem: røde, så konflikter, så noter.
// En besked med samme nøgle som en tidligere sendes kun én gang (fx to
// Undgå hinanden-aftaler med de samme elever).
export function sortMessages(list) {
  const order = { impossible: 0, conflict: 1, note: 2 };
  const seen = new Set();
  return list
    .filter((m) => {
      const key = messageKey(m);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((m, i) => ({ m, i }))
    .sort((a, b) => order[a.m.type] - order[b.m.type] || a.i - b.i)
    .map((x) => x.m);
}

