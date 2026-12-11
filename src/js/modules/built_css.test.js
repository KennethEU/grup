// @vitest-environment node
// Det BYGGEDE stilark i public/grupper/assets/ — det, lærerne faktisk henter.
//
// Kilden kan være fin, mens bygget ikke er: minifieren skriver om efter de
// browsere, den får at vide (cssTarget i vite.config.js). Uden målet blev
// `max-width` til range-syntaks, som Safari før 16.4 ikke forstår, og
// `backdrop-filter` stod uden det `-webkit-`, Safari kræver før 18.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../../../dist/assets/', import.meta.url);
const sheets = readdirSync(dir)
    .filter(name => name.endsWith('.css'))
    .map(name => ({ name, css: readFileSync(new URL(name, dir), 'utf8') }));

describe('de byggede stylesheets', () => {
    it('findes', () => {
        expect(sheets.length).toBeGreaterThan(0);
    });

    it.each(sheets.map(s => [s.name, s.css]))('%s has no media range syntax', (_name, css) => {
        // (width<=640px), (width < 1100px), (400px <= width) …
        expect(css).not.toMatch(/@media[^{]*\(\s*[\d.]*\w*\s*[<>]=?\s*(width|height)|@media[^{]*\((width|height)\s*[<>]/);
    });

    it.each(sheets.map(s => [s.name, s.css]))('%s pairs every backdrop-filter with -webkit-', (_name, css) => {
        const plain = css.match(/(?<![-\w])backdrop-filter:/g) || [];
        const prefixed = css.match(/-webkit-backdrop-filter:/g) || [];
        expect(prefixed.length).toBe(plain.length);
    });

    // color-mix() kom i Safari 16.2, og appen skal virke fra 15.4. En
    // ugyldig farve i et token (fx --focus-ring) fjerner den alle steder,
    // tokenet bruges. Brug oklch(var(--x-lch) / 10%) (rolig-tema.css og
    // tjek 7 i tools/check-code.mjs).
    it.each(sheets.map(s => [s.name, s.css]))('%s has no color-mix()', (_name, css) => {
        expect(css).not.toMatch(/color-mix\(/);
    });

    // Træk, der i Safari 15.4 falder væk UDEN at noget ser forkert ud i
    // Playwrights nye WebKit, men ændrer layoutet (11/12 2026, 334.
    // gennemsyn): overflow: clip (Safari 16) bliver til visible, så indhold
    // løber ud over sin kasse; subgrid og @container (Safari 16) giver et
    // andet gitter; light-dark() (Safari 17.5) er en ugyldig farve.
    it.each(sheets.map(s => [s.name, s.css]))('%s has nothing that breaks layout in Safari 15.4', (_name, css) => {
        expect(css).not.toMatch(/overflow(-x|-y|-inline|-block)?:\s*clip\b/);
        expect(css).not.toMatch(/\bsubgrid\b/);
        expect(css).not.toMatch(/@container\b/);
        expect(css).not.toMatch(/light-dark\(/);
    });
});
