#!/usr/bin/env node
// Laver testinput med Gerne med én af ud fra sæt 1 (302. gennemsyn, 9/12 2026).
// Sæt 1 og 2 er fra før aftalen (2/12), så de prøver den ikke af.
//
//   node tools/fable/gerne-input.mjs testdata/saet-1 <ud-mappe>
//
// Tager de rigtige klasser 001-019 (21-29 elever, 4 aftaler hver) og elleve
// tilfældige klasser med 92-189 elever (12 aftaler hver), to udgaver af hver.
// Makkerne er tilfældige, så nogle aftaler går på tværs af Opdel, Undgå
// hinanden og Skal sammen. Budgettet er appens (appBudget i engineInput.js).
// Læg ud-mappen i scratchpad, ikke i testdata/. Kør så run-set.mjs
// --unseeded, deep.mjs --max-n 300, analyse-run.mjs --json og compare-deep.mjs.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const [setDir, outDir] = process.argv.slice(2);
const appBudget = (n) => ({ maxSeconds: n > 100 ? 30 : 10, maxAttempts: 20, minAttempts: n <= 60 ? 3 : 2 });
const normal = readdirSync(setDir).filter((f) => /^0(0\d|1\d)-rigtig/.test(f));
const big = ['119','130','144','160','170','201','234','241','266','271','191'].map((p) => readdirSync(setDir).find((f) => f.startsWith(p + '-')));
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (const [files, lists] of [[normal, 4], [big, 12]]) {
  for (const f of files) {
    for (const variant of ['a', 'b']) {
      const input = JSON.parse(readFileSync(join(setDir, f), 'utf8'));
      const ids = input.students.map((s) => s._rowId);
      const prefer = [];
      const used = new Set();
      for (let k = 0; k < lists && used.size < ids.length - 4; k++) {
        let main;
        do main = ids[Math.floor(rnd() * ids.length)]; while (used.has(main));
        used.add(main);
        const list = [main];
        const size = 2 + Math.floor(rnd() * 2);
        while (list.length < 1 + size) {
          const id = ids[Math.floor(rnd() * ids.length)];
          if (!list.includes(id)) list.push(id);
        }
        prefer.push(list);
      }
      input.agreements = { ...input.agreements, prefer };
      input.budget = appBudget(ids.length);
      writeFileSync(join(outDir, f.replace('.json', `-gerne${variant}.json`)), JSON.stringify(input));
    }
  }
}
console.log(readdirSync(outDir).length, 'input');
