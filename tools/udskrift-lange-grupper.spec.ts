import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

// Udskriften med lange grupper, målt som PDF i Chromium (365. gennemsyn, 12/12 2026).
// Udskriftens HTML fanges fra openOverview() i appen (window.open erstattes),
// lægges i en ny side og skrives som A4-PDF med print-medie. pdftotext (poppler)
// læser hver side. Testen tjekker, at ingen elev mangler eller står to gange,
// og at en side aldrig begynder med elevnavne uden gruppenavn over.
// Skriver også de første linjer af hver side ud, så man kan se det selv.
//
//   npx vite --port 5198 --strictPort
//   E2E_BASE_URL=http://localhost:5198 npx playwright test --config tools/udskrift.config.ts
//
// Kræver pdftotext (poppler). Kun Chromium: page.pdf() findes kun dér.
const DATA = resolve(import.meta.dirname, '..', 'testdata');
const C = JSON.parse(readFileSync(resolve(DATA, 'realistisk_klasse.json'), 'utf8'));
const OUT = resolve(process.env.UDSKRIFT_OUT || tmpdir(), 'udskrift-lange-grupper');

// N opdigtede elever fra den realistiske klasse. Hvert navn får et løbenummer
// bagpå ("n17"), så det kan tælles i PDF'en, også når et langt navn ombrydes.
function students(n: number) {
    return Array.from({ length: n }, (_, i) => {
        const r = C.rows[i % C.rows.length];
        return { _rowId: `r${i}`, Navn: `${r.Navn} n${i + 1}` };
    });
}
// Grupperne som størrelser, fx [40, 40, 40].
function groups(sizes: number[], offset = 0) {
    let k = 0;
    return sizes.map((s, gi) => ({ name: `Group ${gi + 1 + offset}`, members: Array.from({ length: s }, () => `r${k++}`) }));
}
// Matrixgrupper med én fra hver stamgruppe: elev i går til matrixgruppe i % m.
function matrix(n: number, m: number) {
    const out = Array.from({ length: m }, (_, gi) => ({ name: `Group ${gi + 1}`, members: [] as string[] }));
    for (let i = 0; i < n; i++) out[i % m].members.push(`r${i}`);
    return out;
}

const CASES = [
    { name: '3-grupper-paa-40', n: 120, std: groups([40, 40, 40]), mtx: null },
    { name: 'smaa-og-en-lang', n: 70, std: groups([4, 4, 4, 4, 4, 50]), mtx: null },
    { name: '120-i-4-matrix-60', n: 120, std: groups(Array(30).fill(4)), mtx: matrix(120, 2) },
    { name: 'en-gruppe-paa-96', n: 96, std: groups([96]), mtx: null },
    { name: 'en-gruppe-paa-150', n: 150, std: groups([150]), mtx: null },
];

for (const c of CASES) {
    test(`udskrift: ${c.name}`, async ({ page, context }) => {
        await page.goto('/');
        const html: string = await page.evaluate(async ({ data, std, mtx }) => {
            const { state } = await import('/src/js/modules/state.js');
            const { openOverview } = await import('/src/js/modules/overview.js');
            state.currentClass = { name: '3.x', data };
            state.displayColumn = 'Navn';
            state.storedStandardGroups = std;
            state.storedMatrixGroups = mtx;
            state.matrixGroupsStale = false;
            let out = '';
            const w = window as any;
            const realOpen = w.open;
            w.open = () => ({ document: { write: (s: string) => { out += s; }, close: () => {} } });
            try { openOverview(); } finally { w.open = realOpen; }
            return out;
        }, { data: students(c.n), std: c.std, mtx: c.mtx });
        expect(html).toContain('Gruppeoversigt');

        const p = await context.newPage();
        await p.setContent(html, { waitUntil: 'networkidle' });
        await p.emulateMedia({ media: 'print' });
        mkdirSync(OUT, { recursive: true });
        const pdf = resolve(OUT, `${c.name}.pdf`);
        writeFileSync(pdf, await p.pdf({ format: 'A4', preferCSSPageSize: true }));

        const text = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' });
        const pages = text.split('\f').filter(s => s.trim());
        console.log(`\n${c.name}: ${pages.length} sider (${pdf})`);
        pages.forEach((pg, i) => {
            const lines = pg.split('\n').filter(l => l.trim());
            console.log(`  side ${i + 1}: ${lines.slice(0, 2).map(l => l.trim().replace(/\s{2,}/g, ' | ')).join(' // ')}`);
        });

        // Hver elev står præcis én gang pr. runde (talt på løbenummeret).
        const rounds = c.mtx ? 2 : 1;
        const count = new Map<string, number>();
        for (const m of pages.join('\n').matchAll(/\bn(\d+)\b/g)) count.set(m[1], (count.get(m[1]) || 0) + 1);
        const wrong = Array.from({ length: c.n }, (_, i) => String(i + 1)).filter(k => count.get(k) !== rounds);
        expect(wrong, 'elever, der mangler eller står to gange').toEqual([]);
        // Hver side efter den første begynder med en overskrift: gruppens
        // navn (evt. "fortsat") eller afsnittets "Runde 2".
        pages.slice(1).forEach((pg, i) => {
            const first = pg.split('\n').find(l => l.trim())!.trim();
            expect(first, `side ${i + 2}`).toMatch(/^(Gruppe \d+|Runde 2|Matrixgrupper)/i);
        });
        await p.close();
    });
}
