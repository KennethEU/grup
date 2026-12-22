// "Gerne med én af" på store hold, målt med appens budget (551. gennemsyn, 21/12 2026).
//
// Læreren lader hver elev ønske tre, de gerne vil være i gruppe med, og laver
// en "Gerne med én af" pr. elev (eleven først, så de tre ønsker). Ingen måling
// har før set på aftalen med en hel klasses ønsker; prefer.test.mjs har 1 til
// 5 aftaler. Dommerens "bedst mulige" for aftalen (preferBest) er kun 0, når
// en makker kan nås, så den er en nedre grænse.
//
// Holdene bygges som i tools/maal-fordel-klyng.mjs ud fra
// testdata/realistisk_klasse.json (opdigtede navne). Ønskerne:
//   - venner: eleverne står i vennekredse på 3 til 6; hver ønsker to fra
//     kredsen og én tilfældig uden for (som en rigtig klasse, nogenlunde)
//   - tilfældig: tre tilfældige ønsker hver (det sværeste)
// Hver opskrift dannes med appBudget() og et stort budget (120 sek., 50 til
// 200 forsøg). For hver dannelse skrives antallet af elever uden nogen af
// deres ønsker. Med aftalen alene prøves bagefter alle bytter af to elever
// mellem to grupper (og flyt af én, hvis størrelserne tillader det): sænker
// en serie af dem tallet, har motoren ladet noget ligge (tallet efter →).
//
//   node tools/maal-gerne.mjs
//   DUMP=<sti> ...    (skriver ønskerne til <sti>-<n>-<slags>.json)
//
// Målt 21/12 kl. 1 (grupper på 4, frø 1 til 8):
//   - Vennekredse: højst 1 af 120 elever står uden nogen af sine ønsker
//     (0 eller 1), med og uden regler. En udglødning (uden for repoet) fandt 0.
//   - Tilfældige ønsker: 0 af 30 og 6 af 60, som udglødningen. På 120 elever
//     14 til 17, udglødningen 13 (en øvre grænse for det bedste, så motoren
//     er mindst 1 til 4 fra). Det store budget lukker ikke hullet (18 og 14):
//     dets forsøg er kortere (evaluationLimit er sekunder pr. forsøg), så det
//     er søgningen, ikke budgettet. Bytter og flyt af én finder intet bedre.
//   - Hvad aftalen koster reglerne: op til 30 ønskelister på 60 elever ændrer
//     intet. Har alle 60 ønsker, går Fordel Køn fra 0 til 1 til 3 i afstand
//     og Klyng Sprog fra 1 til 3 til 6 alene (aftalen står i trinnet lige
//     efter Undgå, over alle regler; levelPlan i rules.js). Balancér Karakter
//     med Fordel Køn er rød i 8 af 8 frø på 30 elever med alle ønsker, også
//     med det store budget, men grøn uden ønsker. Balancér alene med ønskerne
//     er grøn. Beskeden siger "Prøv at danne igen". Se forslag 551. i TODO.md.
//   HOLD=60 FROE=2 KUN=venner UDEN_STOR=1 node tools/maal-gerne.mjs
//   ANTAL=10 ...      (kun de første 10 elever har ønsker)
//   BESKEDER=1 ...    (motorens beskeder for frø 1 med appens budget)
import { readFileSync } from 'node:fs';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { run } = await import(R + '/motor/engine/engine.js');
const { judge } = await import(R + '/motor/judge/judge.mjs');
const { appBudget } = await import(R + '/src/js/modules/engineInput.js');
const cls = JSON.parse(readFileSync(R + '/testdata/realistisk_klasse.json', 'utf8'));
const base = cls.rows.map((r) => { const o = { ...r }; delete o.Bemærkning; return o; });

let x = 777; const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
function makeClass(n) {
  x = 777;
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = { ...base[i % base.length] };
    if (i >= base.length) {
      b.Navn = b.Navn + ' ' + Math.floor(i / base.length);
      if (rnd() < 0.4) b.Sprog = pick(['Tysk', 'Fransk', 'Tysk', 'Fransk', 'Spansk']);
      if (rnd() < 0.4) b.Niveau = pick(['Lav', 'Middel', 'Høj']);
      if (rnd() < 0.3) b.Køn = pick(['Pige', 'Dreng']);
    }
    b._rowId = 'r' + i;
    out.push(b);
  }
  return out;
}

// Tre ønsker pr. elev. "venner": kredse på 3 til 6, to ønsker fra kredsen
// (eller alle i en kreds på 3) og resten tilfældige uden for.
function makeWishes(ids, kind) {
  const n = ids.length;
  const order = ids.slice().sort(() => rnd() - 0.5);
  const circleOf = new Map();
  const circles = [];
  for (let i = 0; i < n;) {
    const size = Math.min(3 + Math.floor(rnd() * 4), n - i);
    const c = order.slice(i, i + size);
    c.forEach((id) => circleOf.set(id, c));
    circles.push(c);
    i += size;
  }
  return ids.map((id) => {
    const wish = [];
    if (kind === 'venner') {
      const mates = (circleOf.get(id) || []).filter((o) => o !== id).sort(() => rnd() - 0.5);
      wish.push(...mates.slice(0, 2));
    }
    while (wish.length < 3) {
      const o = ids[Math.floor(rnd() * n)];
      if (o !== id && !wish.includes(o)) wish.push(o);
    }
    return [id, ...wish];
  });
}

const RECIPES = {
  'gerne': [],
  'gerne+fordel-koen': [{ type: 'distribute', column: 'Køn' }],
  'gerne+balancer-karakter+fordel-koen': [{ type: 'balance', column: 'Karakter' }, { type: 'distribute', column: 'Køn' }],
  'gerne+klyng-sprog': [{ type: 'cluster', column: 'Sprog' }],
};
const KINDS = ['venner', 'tilfaeldig'];

// Antal elever uden nogen af deres ønsker i gruppen.
function unmet(groups, prefer) {
  const g = new Map();
  groups.forEach((list, i) => list.forEach((id) => g.set(id, i)));
  return prefer.filter(([m, ...p]) => !p.some((o) => g.get(o) === g.get(m))).length;
}

// Bytter og flyt, indtil intet sænker tallet. Størrelserne holdes inden for
// motorens egne (mindste og største gruppe).
function improve(groups, prefer) {
  const G = groups.map((l) => l.slice());
  const lo = Math.min(...G.map((l) => l.length)), hi = Math.max(...G.map((l) => l.length));
  let cur = unmet(G, prefer);
  for (let changed = true; changed;) {
    changed = false;
    for (let a = 0; a < G.length && !changed; a++) for (let b = a + 1; b < G.length && !changed; b++) {
      for (let i = 0; i < G[a].length && !changed; i++) for (let j = 0; j < G[b].length && !changed; j++) {
        [G[a][i], G[b][j]] = [G[b][j], G[a][i]];
        const v = unmet(G, prefer);
        if (v < cur) { cur = v; changed = true; } else [G[a][i], G[b][j]] = [G[b][j], G[a][i]];
      }
      for (const [s, t] of [[a, b], [b, a]]) {
        if (changed || G[s].length - 1 < lo || G[t].length + 1 > hi) continue;
        for (let i = 0; i < G[s].length && !changed; i++) {
          const [id] = G[s].splice(i, 1); G[t].push(id);
          const v = unmet(G, prefer);
          if (v < cur) { cur = v; changed = true; } else { G[t].pop(); G[s].splice(i, 0, id); }
        }
      }
    }
  }
  return cur;
}

const sizes = (process.env.HOLD || '30,60,120').split(',').map(Number);
const seeds = Number(process.env.FROE || 3);
const only = process.env.KUN ? new RegExp(process.env.KUN) : null;
const STR = Number(process.env.STR || 4);
const BIG = () => ({ maxSeconds: 120, maxAttempts: 200, minAttempts: 50 });
for (const n of sizes) {
  const students = makeClass(n);
  const ids = students.map((s) => s._rowId);
  for (const kind of KINDS) {
    // ANTAL=k: kun de første k elever har ønsker (0 = ingen aftaler).
    const all = makeWishes(ids, kind);
    if (process.env.DUMP) (await import('node:fs')).writeFileSync(`${process.env.DUMP}-${n}-${kind}.json`, JSON.stringify(all));
    const prefer = process.env.ANTAL === undefined ? all : all.slice(0, Number(process.env.ANTAL));
    for (const [rname, rules] of Object.entries(RECIPES)) {
      const name = `${kind}/${rname}`;
      if (only && !only.test(name)) continue;
      const out = {};
      for (const [label, budget] of [['app', appBudget(n)], ['stor', BIG()]]) {
        if (label === 'stor' && process.env.UDEN_STOR) continue;
        const cells = [];
        let ms = 0;
        for (let seed = 1; seed <= seeds; seed++) {
          const input = {
            contractVersion: 2, view: 'home', students, rules, columnOrders: {},
            agreements: { together: [], avoid: [], prefer }, lockedGroups: [],
            size: { mode: 'perGroup', target: STR, adjust: 'plus' },
            topics: [], matrix: null, budget, seed,
          };
          const t0 = Date.now();
          const answer = await run(input, {});
          ms += Date.now() - t0;
          const grade = judge(input, answer, { samples: 20 });
          if (answer.status !== 'ok' || grade.failures.length) console.log('  AFVIGELSE', name, n, seed, answer.status, grade.failures);
          if (process.env.BESKEDER && seed === 1 && label === 'app') answer.messages.forEach((m) => console.log('    ', m.code, m.rule ?? '', m.text));
          const groups = answer.groups.map((g) => g.members);
          const u = unmet(groups, prefer);
          if (u !== grade.prefer.value) console.log('  TÆLLER UENIG', u, grade.prefer.value);
          let cell = String(u);
          if (!rules.length && label === 'app') { const b = improve(groups, prefer); if (b < u) cell += '→' + b; }
          const rs = grade.rules.map((r) => (r.met ? '✓' : '✗' + (r.distance == null ? '' : +r.distance.toFixed(2)))).join('');
          cells.push(cell + (rs ? ' ' + rs : ''));
        }
        out[label] = `${cells.join(', ')} (${(ms / seeds / 1000).toFixed(1)} s)`;
      }
      console.log(`${n} elever, ${name}: app ${out.app}${out.stor ? ' | stor ' + out.stor : ''}`);
    }
  }
}
