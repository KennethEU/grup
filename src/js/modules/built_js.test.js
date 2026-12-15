// @vitest-environment node
// Det BYGGEDE JavaScript i dist/assets/: kan Safari 15.4 køre det?
//
// Vite bygger med `target: 'esnext'` (vite.config.js), så intet bliver
// oversat til ældre browsere. Appens gulv er Safari 15.4, Chrome/Edge 111 og
// Firefox 115 (ESR). Et nyere sprogtræk i koden eller i et bibliotek giver en
// hvid side (syntaks) eller en fejl midt i en handling (en metode, der ikke
// findes). Gennemsynet 24/9 og 6/12 2026 læste bygget med en parser og fandt
// intet; denne test holder det sådan.
//
// Testen læser kun bygget. Byg før den (CLAUDE.md, "Kommandoer").
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { babelParse } from '@vue/compiler-sfc';

const dir = new URL('../../../dist/assets/', import.meta.url);
const scripts = readdirSync(dir)
    .filter(name => name.endsWith('.js'))
    .map(name => ({ name, code: readFileSync(new URL(name, dir), 'utf8') }));

// Metoder, gulvet ikke har. Tallet er den første udgave med metoden.
const TOO_NEW_METHODS = {
    toSorted: 'Safari 16', toReversed: 'Safari 16', toSpliced: 'Safari 16', with: 'Safari 16',
    groupBy: 'Safari 17.4, Firefox 119', withResolvers: 'Safari 17.4, Firefox 121',
    union: 'Safari 17', intersection: 'Safari 17', difference: 'Safari 17',
    symmetricDifference: 'Safari 17', isSubsetOf: 'Safari 17', isSupersetOf: 'Safari 17',
    isDisjointFrom: 'Safari 17', fromAsync: 'Safari 16.4', isWellFormed: 'Safari 16.4, Firefox 119',
    toWellFormed: 'Safari 16.4, Firefox 119', checkVisibility: 'Safari 17.4',
    showPopover: 'Safari 17', hidePopover: 'Safari 17', togglePopover: 'Safari 17',
    requestIdleCallback: 'findes ikke i Safari', canParse: 'Safari 17',
    startViewTransition: 'Safari 18', requestClose: 'Safari 26',
    adoptedStyleSheets: 'Safari 16.4', computedStyleMap: 'Safari 16.4', waitAsync: 'Safari 16.4',
};

// Globale navne, gulvet ikke har (11/12 2026, 334. gennemsyn).
const TOO_NEW_GLOBALS = {
    requestIdleCallback: 'findes ikke i Safari',
    CompressionStream: 'Safari 16.4', DecompressionStream: 'Safari 16.4',
    OffscreenCanvas: 'Safari 16.4', CloseWatcher: 'findes ikke i Safari',
};

// Statiske metoder på et bestemt globalt navn (13/12 2026, 387. gennemsyn).
// Navnene alene (`timeout`, `any`, `try`) er for almindelige til listen ovenfor.
const TOO_NEW_STATICS = {
    'AbortSignal.timeout': 'Safari 16', 'AbortSignal.any': 'Safari 17.4, Firefox 124',
    'Promise.try': 'Safari 18.2, Firefox 134', 'RegExp.escape': 'Safari 18.2, Firefox 134',
    'Iterator.from': 'Safari 18.4, Firefox 131', 'Uint8Array.fromBase64': 'Safari 18.2',
    'Error.isError': 'findes ikke i Safari', 'Math.sumPrecise': 'findes ikke i Safari',
};

// Iterator-hjælpere (Safari 18.4, Firefox 131): `m.values().map(f)` læses
// som en Array-metode, men `.values()`, `.keys()` og `.entries()` giver en
// iterator, og dens `.map` findes ikke i Firefox 115 ESR eller Safari før
// 18.4. Playwrights nye browsere kører det uden fejl, så kun testen ser det.
const ITERATOR_SOURCES = new Set(['values', 'keys', 'entries', 'matchAll']);
const ITERATOR_HELPERS = new Set(['map', 'filter', 'take', 'drop', 'flatMap', 'reduce',
    'toArray', 'forEach', 'some', 'every', 'find']);

// Vues reaktivitet pakker ALLE Array-metoder ind, også de nye, men kalder
// dem kun, hvis appen selv gør. requestIdleCallback bruges kun, hvis den
// findes (hydrering, som appen ikke bruger).
const ALLOWED = [
    { file: /^runtime-core\.esm-bundler-/, names: ['toSorted', 'toReversed', 'toSpliced', 'requestIdleCallback'] },
];

/** Alt i koden, Safari 15.4 ikke kan, som en liste af tekster. */
function tooNew(code, fileName = '') {
    const found = [];
    const allowed = new Set(ALLOWED.filter(a => a.file.test(fileName)).flatMap(a => a.names));
    const ast = babelParse(code, { sourceType: 'module' });
    const lookbehind = /\(\?<[=!]/;
    const visit = (node) => {
        if (!node || typeof node.type !== 'string') return;
        if (node.type === 'StaticBlock') found.push('static-blok i en klasse (Safari 16.4)');
        if (node.type === 'RegExpLiteral') {
            if (node.flags.includes('v')) found.push(`/${node.pattern}/v (Safari 17)`);
            if (lookbehind.test(node.pattern)) found.push(`/${node.pattern}/ med lookbehind (Safari 16.4)`);
        }
        if (node.type === 'NewExpression' && node.callee.name === 'RegExp'
            && node.arguments[0]?.type === 'StringLiteral' && lookbehind.test(node.arguments[0].value)) {
            found.push(`new RegExp med lookbehind (Safari 16.4)`);
        }
        const name = node.type === 'MemberExpression' && !node.computed ? node.property.name
            : node.type === 'Identifier' && Object.hasOwn(TOO_NEW_GLOBALS, node.name) ? node.name : null;
        // En metode slås op i den ene liste, et globalt navn i den anden.
        const list = node.type === 'MemberExpression' ? TOO_NEW_METHODS : TOO_NEW_GLOBALS;
        const why = name && Object.hasOwn(list, name) ? list[name] : null;
        if (why && !allowed.has(name)) found.push(`${name} (${why})`);
        if (node.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier') {
            const full = `${node.object.name}.${node.property.name}`;
            if (Object.hasOwn(TOO_NEW_STATICS, full)) found.push(`${full} (${TOO_NEW_STATICS[full]})`);
        }
        if (node.type === 'MemberExpression' && !node.computed && ITERATOR_HELPERS.has(node.property.name)
            && node.object.type === 'CallExpression' && node.object.callee.type === 'MemberExpression'
            && !node.object.callee.computed && ITERATOR_SOURCES.has(node.object.callee.property.name)
            // Object.keys/values/entries giver et array, ikke en iterator.
            && !(node.object.callee.object.type === 'Identifier' && node.object.callee.object.name === 'Object')) {
            found.push(`.${node.object.callee.property.name}().${node.property.name} (iterator-hjælper, Safari 18.4, Firefox 131)`);
        }
        for (const key of Object.keys(node)) {
            if (key === 'loc' || key === 'start' || key === 'end') continue;
            const child = node[key];
            if (Array.isArray(child)) child.forEach(visit);
            else if (child && typeof child === 'object') visit(child);
        }
    };
    visit(ast.program);
    return [...new Set(found)];
}

describe('det byggede JavaScript', () => {
    it('findes', () => {
        expect(scripts.length).toBeGreaterThan(0);
    });

    it('testen fanger det, den leder efter', () => {
        const code = 'class A { static { x() } }\n'
            + 'const a = b.toSorted(); const c = Object.groupBy(d, f);\n'
            + 'const r = /(?<=a)b/; const s = new RegExp("(?<!x)y"); const t = /[a]/v;\n'
            + 'requestIdleCallback(g); e.showPopover();\n'
            + 'new CompressionStream("gzip"); document.adoptedStyleSheets = [];';
        expect(tooNew(code)).toHaveLength(10);
        // Iterator-hjælpere og statiske metoder (387.).
        expect(tooNew('m.values().map(f); s.keys().filter(g); a.entries().toArray(); t.matchAll(r).forEach(h);\n'
            + 'AbortSignal.timeout(5); Promise.try(f); Iterator.from(x);')).toHaveLength(7);
        // Det samme gennem et array er fint: Array.from(m.values()).map(f), [...m.keys()].filter(g).
        expect(tooNew('Array.from(m.values()).map(f); [...m.keys()].filter(g); x.timeout; p.try; Promise.all(a);\n'
            + 'Object.keys(o).map(f); Object.entries(o).filter(g); Object.values(o).some(h);')).toEqual([]);
        // Det, Safari 15.4 kan, må gerne stå der.
        expect(tooNew('a.at(-1); Object.hasOwn(o, "k"); structuredClone(o); a.findLast(f); crypto.randomUUID();')).toEqual([]);
        // Undtagelsen gælder kun Vues egen fil.
        expect(tooNew('a.toSorted()', 'runtime-core.esm-bundler-abc.js')).toEqual([]);
    });

    it.each(scripts.map(s => [s.name, s.code]))('%s bruger intet nyere end Safari 15.4', (name, code) => {
        expect(tooNew(code, name)).toEqual([]);
    });
});
