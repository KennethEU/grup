// Listetegn fra Word i en klasseliste (2.4 i den kritiske gennemgang 12/12 2026).
import { describe, it, expect } from 'vitest';
import { stripListMarkers, parseCSV } from './csv.js';
import { readClassText } from './importData.js';
import { bestReplacePlan } from './replaceList.js';

const read = (text) => readClassText(text, 'auto', 40);
const names = (r) => r.data.map(d => d[r.headers[0]]);

describe('stripListMarkers og readClassText: listetegn fra Word', () => {
    it('en nummereret liste: "1.\\tAne Bo" bliver eleven Ane Bo, og det siges', () => {
        const r = read('1.\tAne Bo\n2.\tBo Dahl\n3.\tCarl Holm\n');
        expect(r.headers).toEqual(['Navn']);
        expect(names(r)).toEqual(['Ane Bo', 'Bo Dahl', 'Carl Holm']);
        expect(r.warnings.join(' ')).toMatch(/Listetegnet \("1\."\) foran 3 linjer er fjernet/);
    });

    it('en punktliste med tabulator og med mellemrum', () => {
        expect(names(read('•\tAne Bo\n•\tBo Dahl\n'))).toEqual(['Ane Bo', 'Bo Dahl']);
        expect(names(read('\tAne Bo\n\tBo Dahl\n'))).toEqual(['Ane Bo', 'Bo Dahl']);
        const space = read('• Ane Bo\n• Bo Dahl\n• Carl Holm');
        expect(names(space)).toEqual(['Ane Bo', 'Bo Dahl', 'Carl Holm']);
        expect(space.warnings.join(' ')).toMatch(/Listetegnet \("•"\)/);
    });

    it('kolonnenavne over listen: tegnet fjernes, de andre kolonner bliver', () => {
        const r = read('Navn\tKøn\n1.\tAne Bo\tPige\n2.\tBo Dahl\tDreng\n3.\tCarl Holm\tDreng');
        expect(r.headers).toEqual(['Navn', 'Køn']);
        expect(r.data[0]).toEqual({ Navn: 'Ane Bo', Køn: 'Pige' });
    });

    it('en rigtig Nr-kolonne med kolonnenavn overlever', () => {
        const r = read('Nr.\tNavn\n1.\tAne Bo\n2.\tBo Dahl\n3.\tCarl Holm');
        expect(r.headers).toEqual(['Nr.', 'Navn']);
        expect(r.data[0]).toEqual({ 'Nr.': '1.', Navn: 'Ane Bo' });
        expect(r.warnings.join(' ')).not.toMatch(/Listetegnet/);
        // Også når kolonnenavnet over numrene er et andet ord: linjen øverst
        // har lige så mange celler som listen.
        const other = read('Plads\tNavn\n1.\tAne Bo\n2.\tBo Dahl');
        expect(other.headers).toEqual(['Plads', 'Navn']);
    });

    it('tegnet skal stå på næsten alle linjer', () => {
        // Kun to af fem linjer: ingenting fjernes.
        const rows = parseCSV('1.\tAne Bo\nBo Dahl\tx\nCarl Holm\tx\n2.\tDina Krog\nEmil Berg\tx');
        expect(stripListMarkers(rows).stripped).toBe(0);
        // Én linje alene er ikke en liste.
        expect(stripListMarkers(parseCSV('o\tAne Bo')).stripped).toBe(0);
        // Linjer uden tegn midt i listen: ingenting fjernes.
        expect(stripListMarkers(parseCSV('1.\tAne\nBo\tx\n2.\tCarl\n3.\tDina')).stripped).toBe(0);
    });

    it('"1. Ane Bo" med mellemrum, fra en mail eller en PDF: tallet er ikke en del af navnet', () => {
        const r = read('1. Ane Bo\n2. Bo Dahl\n3. Carl Holm');
        expect(names(r)).toEqual(['Ane Bo', 'Bo Dahl', 'Carl Holm']);
        expect(r.warnings.join(' ')).toMatch(/Tallet foran 3 navne er fjernet \("1\."/);
        // Med kolonnenavn, flere kolonner, et hul i numrene og "1)"
        const more = read('Navn;Køn\n1) Ane Bo;Pige\n2) Bo Dahl;Dreng\n4) Dina Krog;Pige\n5) Emil Berg;Dreng');
        expect(more.data[2]).toEqual({ Navn: 'Dina Krog', Køn: 'Pige' });
        // To klasser under hinanden, hvor numrene starter forfra
        expect(names(read('1. Ane Bo\n2. Bo Dahl\n3. Carl Holm\n1. Dina Krog\n2. Emil Berg\n3. Fie Lund'))[3]).toBe('Dina Krog');
    });

    it('et tal, der betyder noget, bliver stående', () => {
        const untouched = (text) => expect(stripListMarkers(parseCSV(text)).stripped).toBe(0);
        untouched('1. Ane Bo\n2. Bo Dahl');                                  // for få
        untouched('1. g;Ane\n1. g;Bo\n1. g;Carl\n1. g;Dina');               // klassetrin
        untouched('1. g;Ane\n2. g;Bo\n3. g;Carl');                          // klassetrin, der tæller op
        untouched('1. elev\n2. elev\n3. elev\n4. elev');                    // tallet skiller dem ad
        untouched('3. Ane Bo\n1. Bo Dahl\n2. Carl Holm\n7. Dina Krog');     // tæller ikke op
        untouched('1. Ane Bo\nBo Dahl\n2. Carl Holm\n3. Dina Krog');        // ikke på alle
        untouched('1. 12\n2. 7\n3. 10');                                    // intet navn
    });
});

// En klasse fra før 645. gennemsyn hedder stadig "1. Anna Holm" i lageret.
describe('Erstat elevlisten: listens nummer er ikke en del af navnet', () => {
    const NAMES = ['Ane Bo', 'Bo Dahl', 'Carl Holm', 'Dina Krog'];
    const numbered = NAMES.map((n, i) => ({ Navn: `${i + 1}. ${n}` }));
    const plan = (rows, text) => bestReplacePlan(rows, ['Navn'], read(text), 'Navn');
    const counts = (p) => [p.kept.length, p.added.length, p.removed.length, p.ambiguous.length];

    it('en gammel klasse med numre genkendes i den samme liste, i en ny og i en uden numre', () => {
        const same = plan(numbered, NAMES.map((n, i) => `${i + 1}. ${n}`).join('\n'));
        expect(counts(same)).toEqual([4, 0, 0, 0]);
        expect(same.kept[0]).toBe(numbered[0]);   // samme række, så grupper og aftaler følger med
        expect(counts(plan(numbered, '1. Ane Bo\n2. Asta Ny\n3. Bo Dahl\n4. Carl Holm'))).toEqual([3, 1, 1, 0]);
        expect(counts(plan(numbered, 'Bo Dahl\nCarl Holm\nDina Krog'))).toEqual([3, 0, 1, 0]);
        // Med efternavnet først i listen
        expect(counts(plan(numbered, 'Fornavn;Efternavn\nAne;Bo\nBo;Dahl'))).toEqual([2, 0, 2, 0]);
    });

    it('en klasse uden numre genkendes, også når importen lader listens numre stå', () => {
        const rows = NAMES.map(n => ({ Navn: n }));
        expect(counts(plan(rows, '1. Ane Bo\n2. Bo Dahl'))).toEqual([2, 0, 2, 0]);
    });

    it('to med samme navn er i tvivl, og "1. elev" holdes adskilt', () => {
        const twins = [...numbered, { Navn: '5. Ane Bo' }];
        expect(plan(twins, 'Ane Bo\nBo Dahl').ambiguous).toHaveLength(1);
        const anonymous = [1, 2, 3, 4].map(i => ({ Navn: `${i}. elev` }));
        expect(counts(plan(anonymous, '1. elev\n2. elev\n3. elev'))).toEqual([3, 0, 1, 0]);
    });
});

// 646. gennemsyn: afslutningen på en mail og de andre måder at skrive tallet på.
describe('listetegn: linjer nederst, tomme punkter og andre numre', () => {
    const NAMES = ['Ane Bo', 'Bo Dahl', 'Carl Holm', 'Dina Krog'];
    const list = (mark, names = NAMES) => names.map((n, i) => mark(i + 1) + n).join('\n');
    const MARKS = {
        '1. ': i => `${i}. `, '1.': i => `${i}.`, '1 ': i => `${i} `, '1) ': i => `${i}) `,
        '(1) ': i => `(${i}) `, '1.\t': i => `${i}.\t`, '• ': () => '• ', '•\t': () => '•\t',
    };

    it('siger, at linjerne under listen er taget med som elever, men ikke om en sumlinje (647.)', () => {
        const about = (text) => read(text).warnings.filter(w => w.includes('taget med som elev'));
        expect(about(`${list(MARKS['1. '])}\nMvh Hanne`)).toEqual([expect.stringContaining('Linjen "Mvh Hanne" nederst')]);
        expect(about(`${list(MARKS['• '])}\nMvh\nHanne`)).toEqual([expect.stringContaining('Linjerne "Mvh" og "Hanne" nederst')]);
        expect(read(`${list(MARKS['1. '])}\nMvh Hanne`).infoWarnings.join()).not.toContain('Mvh');
        expect(about(list(MARKS['1. ']))).toEqual([]);
        expect(about(`${list(MARKS['1. '])}\nI alt: 4`)).toEqual([]);
    });

    for (const [shown, mark] of Object.entries(MARKS)) {
        it(`${JSON.stringify(shown)}: tegnet er væk, også med en hilsen eller et tomt punkt nederst`, () => {
            expect(names(read(list(mark)))).toEqual(NAMES);
            // Hilsnen bliver stående: vi ved ikke, om det er en elev
            expect(names(read(`${list(mark)}\nMvh Hanne`))).toEqual([...NAMES, 'Mvh Hanne']);
            expect(names(read(`${list(mark)}\n${mark(5).trimEnd()}`))).toEqual(NAMES);
        });

        it(`${JSON.stringify(shown)}: Erstat genkender en gammel klasse med tegnet, og igen bagefter`, () => {
            const old = NAMES.map((n, i) => ({ Navn: `${mark(i + 1).trim()} ${n}` }));
            const next = [...NAMES, 'Emma Lund'];
            const p = bestReplacePlan(old, ['Navn'], read(list(mark, next)), 'Navn');
            expect([p.kept.length, p.added.length, p.removed.length]).toEqual([4, 1, 0]);
            expect(p.kept[0]).toBe(old[0]);
            // Klassen er nu blandet: gamle med tegn, den nye uden
            const again = bestReplacePlan([...old, { Navn: 'Emma Lund' }], ['Navn'], read(list(mark, next)), 'Navn');
            expect([again.kept.length, again.added.length, again.removed.length]).toEqual([5, 0, 0]);
        });
    }

    it('"Nr. Navn" i én celle over listen er kolonnenavnet Navn', () => {
        const r = read(`Nr. Navn\n${list(MARKS['1 '])}`);
        expect(r.headers).toEqual(['Navn']);
        expect(names(r)).toEqual(NAMES);
    });

    it('beskeden viser kun tallet', () => {
        expect(read(list(MARKS['1.'])).warnings.join(' ')).toContain('("1." og så videre)');
        expect(read(list(MARKS['(1) '])).warnings.join(' ')).toContain('("(1)" og så videre)');
    });

    it('et tal, der hører til, og for mange linjer nederst bliver stående', () => {
        const untouched = (text) => expect(stripListMarkers(parseCSV(text)).stripped).toBe(0);
        untouched('1.g\n2.g\n3.g');
        untouched('1 A\n2 B\n3 C');
        untouched('2a\n2b\n2c');
        untouched('1 Elev\n2 Elev\n3 Elev');
        untouched('1. Ane Bo\n2. Bo Dahl\nMvh Hanne');                       // for få
        untouched(`${list(MARKS['1. '])}\nEn\nTo\nTre`);
        untouched('1.\tPige\n2.\tDreng\n3.\tPige\nEmma\tPige');              // rigtige kolonner
        // To, der kun skilles ad af tallet, blandes ikke sammen i Erstat
        const twins = [{ Navn: '1 Bo' }, { Navn: '2 Bo' }];
        expect(bestReplacePlan(twins, ['Navn'], read('Navn\n1 Bo\n2 Bo'), 'Navn').kept).toHaveLength(2);
    });
});
