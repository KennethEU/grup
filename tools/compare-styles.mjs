#!/usr/bin/env node
// Sammenlign to kørsler af rolig-gennemgangen med ROLIG_STYLES=1.
//
//   node tools/compare-styles.mjs <før> <efter> [<før-igen>]
//
// Med en tredje mappe (samme kode som <før>, kørt igen) springes de
// egenskaber over, der skifter fra kørsel til kørsel af sig selv, fx bredden
// på et kort med tilfældige grupper. Udskriver hver forskel og slutter med 1,
// hvis der er nogen.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [a, b, again] = process.argv.slice(2);
const props = s => Object.fromEntries(s.split(';').filter(Boolean).map(p => {
    const i = p.indexOf(':'); return [p.slice(0, i), p.slice(i + 1)];
}));
const load = (dir, f) => existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), 'utf8')) : null;

let diffs = 0;
for (const f of readdirSync(a).filter(f => f.endsWith('-stil.json')).sort()) {
    const x = load(a, f), y = load(b, f), z = again ? load(again, f) : null;
    if (!y) { console.log(`${f}: mangler i ${b}`); diffs++; continue; }
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (!(k in x) || !(k in y)) {
            if (z && (k in z) !== (k in x)) continue;
            console.log(`${f} ${k}: findes kun i ${k in x ? 'før' : 'efter'}`); diffs++; continue;
        }
        if (x[k] === y[k]) continue;
        const px = props(x[k]), py = props(y[k]), pz = z && z[k] ? props(z[k]) : null;
        for (const p of new Set([...Object.keys(px), ...Object.keys(py)])) {
            if (px[p] === py[p]) continue;
            if (pz && pz[p] !== px[p]) continue; // skifter af sig selv
            console.log(`${f} ${k}\n    ${p}: ${px[p]}  →  ${py[p]}`); diffs++;
        }
    }
}
console.log(diffs ? `${diffs} forskelle` : 'Ingen forskelle');
process.exit(diffs ? 1 : 0);
