// Emnernes fordeling efter dannelsen (specifikation afsnit 14).
//
// Emner er ikke en del af søgningen. Når grupperne er dannet, tages de fra
// den største til den mindste (lige store efter nummer), og hver får det
// emne, der har færrest elever indtil nu (ved lighed det første på klassens
// liste). Låste grupper med et gyldigt emne beholder det og tæller med fra
// starten; uden emne, eller med et emne, der ikke længere er på listen, får
// de et nyt i lockedTopics (svar6 36).
//
// Undtagelse (413., Kenneths ja 15/12 2026): har alle i en ny gruppe samme
// Opdel-værdi, og står den værdi på emnelisten (store/små bogstaver og
// mellemrum før og efter er ligegyldige), får gruppen det emne først. Så passer
// emnet til eleverne, der har valgt det. Gruppen tæller med i emnets antal,
// og resten fordeles som før.
//
// Det gælder også en låst gruppe uden et gyldigt emne (592., Kenneths ja
// 25/12 2026). Motoren kender ikke de låstes celler, så appen sender gruppens
// fælles værdi for hver Opdel-regel (splitValues). Før fik en låst gruppe med
// fire elever på Tysk emnet "Spansk", fordi det havde færrest elever. En låst
// gruppe med et emne beholder det.

import { normalizeText } from './values.js';

// De numre, de nye grupper får: de ledige 1, 2, 3 … uden om de låstes numre.
export function newGroupNumbers(locked, groupCount) {
  const taken = new Set(locked.map((g) => g.number).filter((n) => Number.isInteger(n)));
  const numbers = [];
  let next = 1;
  while (numbers.length < groupCount) {
    if (!taken.has(next)) numbers.push(next);
    next++;
  }
  return numbers;
}

// Emnet fra Opdel: alle i gruppen har samme værdi i en Opdel-kolonne, og
// værdien står på emnelisten. Ellers null. Ved flere Opdel-regler vinder den
// første, hvis værdi er et emne. Værdierne er allerede gjort ens (valueKeys).
export function splitTopic(task, members) {
  if (!members.length) return null;
  for (const rule of task.splitRules || []) {
    const first = rule.textId[members[0]];
    if (first < 0) continue;
    if (!members.every((s) => rule.textId[s] === first)) continue;
    const key = rule.valueKeys[first];
    const topic = task.topics.find((t) => normalizeText(t) === key);
    if (topic !== undefined) return topic;
  }
  return null;
}

// Det samme for en låst gruppe: splitValues har én plads pr. Opdel-regel, null
// når gruppens elever ikke er ens (se task.js). Tom celle tæller ikke.
export function lockedSplitTopic(task, locked) {
  for (const value of locked.splitValues || []) {
    if (value === null) continue;
    const topic = task.topics.find((t) => normalizeText(t) === value);
    if (topic !== undefined) return topic;
  }
  return null;
}

// groups: elevnumrene i hver ny gruppe, i svarets rækkefølge.
// Giver { groupTopics: [emne eller null], lockedTopics: { id: emne } }.
export function assignTopics(task, groups) {
  const groupSizes = groups.map((g) => g.length);
  const groupTopics = groupSizes.map(() => null);
  const lockedTopics = {};
  if (task.view !== 'home' || task.topics.length === 0) return { groupTopics, lockedTopics };

  const counts = new Map(task.topics.map((t) => [t, 0]));
  const items = [];
  const numbers = newGroupNumbers(task.locked, groupSizes.length);
  for (const locked of task.locked) {
    const size = locked.members.length;
    if (locked.topic !== null && counts.has(locked.topic)) {
      counts.set(locked.topic, counts.get(locked.topic) + size);
      continue;
    }
    const fromSplit = lockedSplitTopic(task, locked);
    if (fromSplit !== null) {
      lockedTopics[locked.id] = fromSplit;
      counts.set(fromSplit, counts.get(fromSplit) + size);
    } else {
      items.push({ kind: 'locked', id: locked.id, size, number: locked.number ?? Infinity });
    }
  }
  groupSizes.forEach((size, i) => {
    const fromSplit = splitTopic(task, groups[i]);
    if (fromSplit !== null) {
      groupTopics[i] = fromSplit;
      counts.set(fromSplit, counts.get(fromSplit) + size);
    } else {
      items.push({ kind: 'new', index: i, size, number: numbers[i] });
    }
  });
  items.sort((a, b) => b.size - a.size || a.number - b.number);

  for (const item of items) {
    let chosen = null;
    for (const topic of task.topics) {
      if (chosen === null || counts.get(topic) < counts.get(chosen)) chosen = topic;
    }
    counts.set(chosen, counts.get(chosen) + item.size);
    if (item.kind === 'new') groupTopics[item.index] = chosen;
    else lockedTopics[item.id] = chosen;
  }
  return { groupTopics, lockedTopics };
}
