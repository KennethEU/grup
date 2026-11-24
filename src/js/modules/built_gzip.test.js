// @vitest-environment node
// Det BYGGEDE program: passer .gz-filerne til de rå filer ved siden af?
//
// Nginx (gzip_static) sender .gz-filen til enhver browser, der tager gzip,
// uden at se på den rå fil. Var en .gz-fil fra et ældre build blevet
// liggende, eller kom den ene halvdel af et build ikke med i committen, ville
// browseren få et andet program end det, filnavnet lover. Og manglede
// .gz-filerne helt, gik det bare langsommere, uden at nogen opdagede det.
// (Før 24/11 2026 var det .br-filer, som dida.dk's Node-program sendte.)
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const dir = new URL('../../../dist/assets/', import.meta.url);
const files = readdirSync(dir);
const names = new Set(files);
// Samme grænse som MIN_BYTES i vite.config.js
const MIN_BYTES = 10_000;
const raw = files.filter(name => /\.(js|css)$/.test(name));
const packed = files.filter(name => name.endsWith('.gz'));

describe('gzip-filerne i det byggede program', () => {
    it('hver stor JS- og CSS-fil har en .gz-fil', () => {
        const big = raw.filter(name => readFileSync(new URL(name, dir)).length >= MIN_BYTES);
        // Motorens to trådfiler er blandt dem — de hentes ved hver gruppedannelse.
        expect(big.some(name => /^engine-worker-/.test(name))).toBe(true);
        expect(big.some(name => /^worker-/.test(name))).toBe(true);
        for (const name of big) expect(names.has(name + '.gz'), name).toBe(true);
    });

    it.each(packed)('%s pakker præcis den rå fil ud', (name) => {
        const original = name.slice(0, -'.gz'.length);
        expect(names.has(original), `${original} mangler`).toBe(true);
        const unpacked = gunzipSync(readFileSync(new URL(name, dir)));
        expect(unpacked.equals(readFileSync(new URL(original, dir)))).toBe(true);
    });
});
