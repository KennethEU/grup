// @vitest-environment node
// Det BYGGEDE program: kan det køre under en Content-Security-Policy?
//
// Forslag 405. (TODO.md): serveren kan sende en politik, der kun tillader
// kode og forbindelser fra grup.dk selv:
//   script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline' …
// Så afviser browseren al kode, der står i selve HTML'en (et <script> uden
// src, onclick="…"), og al kode, der laves af tekst (eval, new Function).
// 14/12 2026 (411.) kørte hele e2e under den politik (på koden før
// rettelsen), og den fandt udskriftens Udskriv-knap. Privatlivssidens
// kontaktlink blev fundet ved at læse koden; ingen test ramte det. Begge
// ligger nu i filer (public/udskriv.js og public/privatliv.js). Denne test
// holder det sådan, også før politikken er slået til.
//
// Testen læser kun bygget. Byg før den (CLAUDE.md, "Kommandoer").
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../../dist/', import.meta.url);
const pages = readdirSync(root).filter(name => name.endsWith('.html'));
const assets = new URL('assets/', root);
const scripts = readdirSync(assets)
    .filter(name => name.endsWith('.js'))
    .map(name => ({ name, code: readFileSync(new URL(name, assets), 'utf8') }));

describe('det byggede program under en Content-Security-Policy', () => {
    it('finder siderne', () => {
        expect(pages).toEqual(expect.arrayContaining(['index.html', 'privatliv.html']));
    });

    it.each(pages)('%s har ingen kode i selve HTML\'en', (page) => {
        // Kommentarer først væk: de må gerne nævne et script.
        const html = readFileSync(new URL(page, root), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
        for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
            expect(attrs, `${page}: <script${attrs}>`).toMatch(/\ssrc=/);
            expect(body.trim(), `${page}: kode i <script>`).toBe('');
        }
        expect(html, page).not.toMatch(/<[^>]*\son[a-z]+\s*=/i);
        expect(html, page).not.toMatch(/javascript:/i);
    });

    it('filerne, siderne og udskriften henter, findes', () => {
        expect(existsSync(new URL('udskriv.js', root))).toBe(true);
        expect(existsSync(new URL('privatliv.js', root))).toBe(true);
    });

    it.each(scripts.map(s => [s.name, s]))('%s laver ikke kode af tekst og skriver intet onclick', (_name, { code }) => {
        expect(code).not.toMatch(/\bnew Function\s*\(/);
        expect(code).not.toMatch(/(?<![\w.$])eval\s*\(/);
        expect(code).not.toMatch(/\sonclick=/i);
    });
});
