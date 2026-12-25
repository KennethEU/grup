import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { planPaste, readClassText, classNameFromSheet, classNamesForSheets } from './importData.js';
import { isClassHeading } from './headerWords.js';
import { readLectio } from './lectio.js';
import { pickDisplayColumn } from './students.js';
import { bestReplacePlan } from './replaceList.js';

// 601. gennemsyn: en hel årgang (100+ elever) sat ind på de måder, en lærer
// har den liggende. Alle navne er opdigtede og forskellige.
const FIRST = ['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frederik', 'Gry', 'Hans', 'Ida', 'Jonas', 'Karla', 'Lars'];
const LAST = ['Holm', 'Juul', 'Krag', 'Lund', 'Møller', 'Nørgaard', 'Olsen', 'Prøve', 'Riis', 'Storm'];
const CLASSES = ['2a', '2b', '2c', '2d'];
const students = Array.from({ length: 120 }, (_, i) => ({
    name: `${FIRST[i % 12]} ${LAST[Math.floor(i / 12)]}`, class: CLASSES[Math.floor(i / 30)], gender: i % 3 ? 'Pige' : 'Dreng',
}));
const names = students.map(s => s.name);
const perClass = (make) => CLASSES.map(k => make(k, students.filter(s => s.class === k))).join('\n');

function read(text) {
    const plan = planPaste(text);
    const out = readClassText(plan.content, plan.hasHeaders, 500);
    const column = pickDisplayColumn(out.headers, out.data);
    return { ...out, shown: out.data.map(r => r[column]), text: out.warnings.join(' ') };
}

describe('klassen står før navnet, uden kolonnenavne', () => {
    it('gruppekortene viser navnene, ikke "2a"', () => {
        const r = read(students.map(s => `${s.class}\t${s.name}`).join('\n'));
        expect(r.headers).toEqual(['Info 1', 'Navn']);
        expect(r.shown).toEqual(names);
        expect(r.data[0]['Info 1']).toBe('2a');
    });
    it('også med et nummer imellem eller et løbenummer først', () => {
        expect(read(students.map((s, i) => `${s.class}\t${i % 30 + 1}\t${s.name}`).join('\n')).shown).toEqual(names);
        expect(read(students.map((s, i) => `${i + 1}\t${s.class}\t${s.name}`).join('\n')).shown).toEqual(names);
    });
    it('numre, der starter forfra ved hver klasse, også med kun to klasser', () => {
        for (const count of [60, 120]) {
            const some = students.slice(0, count);
            const r = read(some.map((s, i) => `${i % 30 + 1}\t${s.name}\t${s.gender}`).join('\n'));
            expect(r.headers).toEqual(['Nr', 'Navn', 'Info 1']);
            expect(r.shown).toEqual(names.slice(0, count));
        }
        const headed = read(['2a', '1\tAnna Holm', '2\tBo Juul', '3\tClara Krag', '2b', '1\tDavid Lund', '2\tEmma Riis', '3\tIda Storm'].join('\n'));
        expect(headed.shown).toEqual(['Anna Holm', 'Bo Juul', 'Clara Krag', 'David Lund', 'Emma Riis', 'Ida Storm']);
        // Niveauer (1, 2, 1 …) er ikke løbenumre.
        const levels = read('1\tAnna Holm\n2\tBo Juul\n1\tClara Krag\n1\tDavid Lund\n2\tEmma Riis');
        expect(levels.headers).toEqual(['Navn', 'Info 1']);
    });
    it('brugernavn og mail er ikke navne', () => {
        const r = read(students.map((s, i) => `${s.class}\telev${i}\te${i}@skole.test\t${s.name}`).join('\n'));
        expect(r.shown).toEqual(names);
    });
    it('navnet først er som før', () => {
        const r = read(students.map(s => `${s.name}\t${s.class}\t${s.gender}`).join('\n'));
        expect(r.headers).toEqual(['Navn', 'Info 1', 'Info 2']);
        expect(r.shown).toEqual(names);
    });
    it('en anonym liste og en liste uden en tydelig navnekolonne er som før', () => {
        const anonymous = read(students.map((s, i) => `${i + 1}\t${s.gender}`).join('\n'));
        expect(anonymous.shown[0]).toBe('1');
        const unclear = read(students.map(s => `${s.class}\t${s.gender}`).join('\n'));
        expect(unclear.headers).toEqual(['Navn', 'Info 1']);
        const split = read(['Anna\tHolm\t2a', 'Bo\tHolm\t2a', 'Clara\tKrag\t2b', 'Anna\tLund\t2b'].join('\n'));
        expect(split.shown).toEqual(['Anna', 'Bo', 'Clara', 'Anna']);
    });
});

describe('klassenavne på deres egen linje', () => {
    it('isClassHeading: klasser ja, elever nej', () => {
        for (const t of ['2a', '2bx', '7A', '2.b', '10. c', 'Klasse 2a', 'Hold: 3b', '2bx SA', '2a:']) expect(isClassHeading(t), t).toBe(true);
        for (const t of ['Anna', '1 Bo', '1. Bo', '1.Bo', '12', '2a Ida', 'Bo 2a', 'Klasse', '', '1Anna']) expect(isClassHeading(t), t).toBe(false);
    });
    it('bliver ikke elever, og det siges', () => {
        for (const body of [
            perClass((k, a) => [k, ...a.map(s => s.name)].join('\n')),
            'Navn\tKøn\n' + perClass((k, a) => [`${k}\t`, ...a.map(s => `${s.name}\t${s.gender}`)].join('\n')),
            perClass((k, a) => [`Klasse ${k}`, 'Navn\tKøn', ...a.map(s => `${s.name}\t${s.gender}`)].join('\n')),
        ]) {
            const r = read(body);
            expect(r.shown).toEqual(names);
            for (const k of CLASSES) expect(r.text).toContain(k);
        }
        const one = read('2a\nAnna Holm\nBo Juul\nClara Krag');
        expect(one.shown).toEqual(['Anna Holm', 'Bo Juul', 'Clara Krag']);
        expect(one.text).toContain('Linjen "2a" er sprunget over');
    });
    it('en nummereret liste fra Word, der starter forfra under hver klasse', () => {
        const r = read(perClass((k, a) => [k, ...a.map((s, i) => `${i + 1}.\t${s.name}`)].join('\n')));
        expect(r.shown).toEqual(names);
    });
    it('anonyme elever ("1a", "1b" …) og en elev uden navn i klassen 2a bliver', () => {
        expect(read('1a\n1b\n1c\n1d').shown).toEqual(['1a', '1b', '1c', '1d']);
        const r = read('Klasse\tNavn\n2a\tAnna Holm\n2a\t\n2a\tBo Juul\n2b\tClara Krag');
        expect(r.data).toHaveLength(4);
        expect(r.text).toContain('1 række har ingen værdi i "Navn"');
    });
    it('et meget stort ark vælter ikke læsningen', () => {
        const r = readClassText(Array.from({ length: 200000 }, (_, i) => `Elev x${i}`).join('\n'), 'auto', 500);
        expect(r.error).toContain('For mange rækker');
    });
    it('mellem to hold fra Lectios lektionsside', () => {
        const page = (k) => [k, ...students.slice(0, 20).map((s, i) => `${s.name}, ${k} ${i + 1} (${k})`)].join('\n');
        expect(readLectio(`${page('2a')}\n${page('2b')}`).names).toEqual([...names.slice(0, 20), ...names.slice(0, 20)]);
    });
});

describe('flere titler over kolonnenavnene', () => {
    const body = 'Navn\tKøn\n' + students.map(s => `${s.name}\t${s.gender}`).join('\n');
    it('to og tre titler springes over og nævnes', () => {
        for (const titles of [['Årgang 2.g', 'Samfundsfag'], ['Prøveskolen', 'Årgang 2.g', 'Samfundsfag']]) {
            const r = read([...titles, body].join('\n'));
            expect(r.headers).toEqual(['Navn', 'Køn']);
            expect(r.shown).toEqual(names);
            for (const t of titles) expect(r.text).toContain(`"${t}"`);
            expect(r.text).not.toContain('flere kolonner end overskrifterne');
        }
    });
    it('titlerne gentaget på næste side bliver ikke elever', () => {
        const page = (nr, list) => `Prøveskolen\nSamfundsfag side ${nr}\nNavn\tKøn\n` + list.map(s => `${s.name}\t${s.gender}`).join('\n');
        const r = read(page(1, students.slice(0, 30)) + '\n' + page(2, students.slice(30, 60)));
        expect(r.shown).toEqual(names.slice(0, 60));
        // "Prøveskolen" uden resten af titlerne under sig springes ikke over.
        expect(read(page(1, students.slice(0, 30)) + '\nPrøveskolen\nAnna Ny\tPige').shown).toContain('Prøveskolen');
    });
    it('uden rigtige kolonnenavne under forsvinder ingen', () => {
        const r = read('Anna Holm\nBo Juul\nClara Krag\tPige\nDavid Lund\tDreng\nEmma Riis\tPige');
        expect(r.shown).toHaveLength(5);
    });
});

describe('klasser ved siden af hinanden', () => {
    const grid = Array.from({ length: 30 }, (_, i) => CLASSES.map((_, k) => names[k * 30 + i]).join('\t')).join('\n');
    it('giver en advarsel, også med klassen øverst', () => {
        expect(read(grid).text).toContain('Alle 4 kolonner ligner navne');
        expect(read(CLASSES.join('\t') + '\n' + grid).text).toContain('Alle 4 kolonner ligner navne');
    });
    it('men ikke Fornavn og Efternavn eller navn og køn', () => {
        expect(read(students.map(s => s.name.replace(' ', '\t')).join('\n')).text).not.toContain('ligner navne');
        expect(read(students.map(s => `${s.name}\t${s.gender}`).join('\n')).text).not.toContain('ligner navne');
    });
});

describe('Lectios tabel kopieret uden overskriften', () => {
    const load = (f) => readFileSync(resolve(import.meta.dirname, '../../../testdata', f), 'utf8');
    for (const file of ['lectio_laerere_og_elever.txt', 'lectio_laerere_og_elever_tomme_kolonner.txt']) {
        const all = load(file);
        const lines = all.split('\n');
        const header = lines.findIndex(l => l.startsWith('Type\t'));
        it(`giver de samme elever som hele siden (${file})`, () => {
            const expected = readLectio(all).names;
            expect(expected).toHaveLength(29);
            expect(readLectio(lines.slice(header + 1).join('\n')).names).toEqual(expected);   // med læreren
            expect(readLectio(lines.slice(header + 2).join('\n')).names).toEqual(expected);   // kun eleverne
        });
    }
    it('et regneark med "Elev" først er ikke Lectio', () => {
        expect(readLectio('Elev\tAnna\tHolm\tPige\nElev\tBo\tJuul\tDreng\nElev\tClara\tKrag\tPige')).toBe(null);
    });
});

// 601. (Kenneths ja 25/12 2026): klassenavnene over eleverne bliver til en
// kolonne, så en regel kan bruge dem.
describe('klasserne under hinanden giver kolonnen Klasse', () => {
    const classes = (r) => r.data.map(d => d.Klasse);
    const expected = students.map(s => s.class);

    it('bare navne, også med numre, punkter og kolonnenavne under hver klasse', () => {
        for (const make of [
            (k, list) => [k, ...list.map(s => s.name)],
            (k, list) => [`Klasse ${k}:`, ...list.map(s => s.name)],
            (k, list) => [k, ...list.map((s, i) => `${i + 1}. ${s.name}`)],
            (k, list) => [k, ...list.map(s => `• ${s.name}`)],
            (k, list) => [k, 'Navn\tKøn', ...list.map(s => `${s.name}\t${s.gender}`)],
            (k, list) => [k, 'Nr\tNavn\tKøn', ...list.map((s, i) => `${i + 1}\t${s.name}\t${s.gender}`)],
        ]) {
            const r = read(perClass((k, list) => make(k, list).join('\n')));
            expect(r.shown).toEqual(names);
            expect(r.headers.at(-1)).toBe('Klasse');
            expect(classes(r)).toEqual(expected);
            expect(r.text).toContain('Klassenavnene over eleverne ("2a", "2b", "2c", "2d") er sat ind i kolonnen "Klasse"');
            expect(r.text).not.toContain('sprunget over: den ligner');
            expect(r.text).not.toContain('Første linje');
        }
    });
    it('kolonnenavne øverst, og en titel over det hele', () => {
        const top = read('Årgang 2.g\nNavn\tKøn\n' + perClass((k, list) => [k, ...list.map(s => `${s.name}\t${s.gender}`)].join('\n')));
        expect(top.headers).toEqual(['Navn', 'Køn', 'Klasse']);
        expect(classes(top)).toEqual(expected);
        expect(top.text).toContain('("Årgang 2.g") er sprunget over');
    });
    it('sumlinjer og tomme pladser under hver klasse flytter ikke eleverne til en anden klasse', () => {
        const r = read('Nr\tNavn\tKarakter\n' + perClass((k, list) => [k, ...list.map((s, i) => `${i + 1}\t${s.name}\t7`), '31\t\t', '32\t\t'].join('\n')));
        expect(r.shown).toEqual(names);
        expect(classes(r)).toEqual(expected);
    });
    it('samme klasse på to sider er én klasse, skrevet som første gang', () => {
        const page = (k, from) => [k, ...names.slice(from, from + 10)];
        const r = read([...page('2a', 0), ...page('2A', 10), ...page('2b', 20)].join('\n'));
        expect(new Set(classes(r))).toEqual(new Set(['2a', '2b']));
        expect(classes(r).filter(c => c === '2a')).toHaveLength(20);
        // Er alle siderne samme klasse, siger en kolonne ingenting.
        const one = read([...page('2a', 0), ...page('2a', 10)].join('\n'));
        expect(one.headers).toEqual(['Navn']);
        expect(one.text).toContain('er sprunget over: de ligner klassenavne');
    });
    it('elever over det første klassenavn får en tom celle, og det siges som noget at se efter', () => {
        const r = read(['Asta Prøve', 'Bent Prøve', '2a', ...names.slice(0, 10), '2b', ...names.slice(10, 20)].join('\n'));
        expect(classes(r).slice(0, 3)).toEqual(['', '', '2a']);
        const note = r.warnings.find(w => w.startsWith('2 linjer ("Asta Prøve", "Bent Prøve") står over det første klassenavn'));
        expect(note).toBeTruthy();
        expect(r.infoWarnings).not.toContain(note);
    });
    it('en titel over det hele uden kolonnenavne nævnes, så læreren kan slette linjen (654.)', () => {
        const r = read(['Årgang 2026', '2a', ...names.slice(0, 10), '2b', ...names.slice(10, 20)].join('\n'));
        expect(r.shown).toHaveLength(21);   // hellere en elev for meget end en for lidt
        expect(r.warnings).toContain('Linjen "Årgang 2026" står over det første klassenavn og er taget med som elev uden klasse. '
            + 'Er det en titel, så slet linjen. Er det en elev, så skriv en linje med klassen over.');
        // Med numre forrest nævnes hele linjen, ikke kun nummeret.
        const numbered = read(['1\tAsta Prøve', '2a', ...names.slice(0, 10).map((n, i) => `${i + 2}\t${n}`), '2b', ...names.slice(10, 20).map((n, i) => `${i + 12}\t${n}`)].join('\n'));
        expect(numbered.warnings.some(w => w.startsWith('Linjen "1 Asta Prøve" står over det første klassenavn'))).toBe(true);
    });
    it('har listen selv en Klasse-kolonne, laves der ingen', () => {
        const r = read('Navn\tklasse\n2x\t\n' + names.slice(0, 10).map(n => `${n}\t2a`).join('\n') + '\n2y\t\n' + names.slice(10, 20).map(n => `${n}\t2b`).join('\n'));
        expect(r.headers).toEqual(['Navn', 'klasse']);
        expect(r.data.map(d => d.klasse)).toEqual([...Array(10).fill('2a'), ...Array(10).fill('2b')]);
    });
    it('Erstat elevlisten genkender klassen, og de nye får deres klasse', () => {
        const list = (all) => readClassText(['2a', ...all.slice(0, 30), '2b', ...all.slice(30, 60)].join('\n'), 'auto', 500);
        const made = list(names);
        const plan = bestReplacePlan(made.data, made.headers, list([...names.slice(0, 59), 'Sofie Ny']), 'Navn');
        expect([plan.kept.length, plan.added.length]).toEqual([59, 1]);
        expect(plan.sharedColumns).toEqual(['Klasse']);
        expect(plan.added[0].Klasse).toBe('2b');
        // Klassenavn over og nummer foran: listens to udgaver af kolonnenavnene har begge Klasse.
        const numbered = readClassText(CLASSES.slice(0, 2).map((k, c) => [k, ...names.slice(c * 30, c * 30 + 30).map((n, i) => `${i + 1}\t${n}`)].join('\n')).join('\n'), 'auto', 500);
        expect(numbered.headers).toEqual(['Nr', 'Navn', 'Klasse']);
        expect(numbered.firstColumnHeaders).toEqual(['Navn', 'Info 1', 'Klasse']);
        const old = bestReplacePlan(students.slice(0, 60).map((s, i) => ({ _rowId: `r${i}`, Navn: String(i % 30 + 1), 'Info 1': s.name })), ['Navn', 'Info 1'], numbered, 'Info 1');
        expect(old.kept).toHaveLength(60);
        expect(old.unusedColumns).toEqual(['Klasse']);
    });
});

describe('Erstat elevlisten uden kolonnenavne', () => {
    // Begge former: klassen før navnet, og numre forfra ved hver klasse.
    for (const [label, before] of [['klassen først', s => s.class], ['numre først', (s, i) => String(i % 30 + 1)]]) {
        const line = (s, i) => `${before(s, i)}\t${s.name}`;
        const oldClass = students.slice(0, 60).map((s, i) => ({ _rowId: `r${i}`, Navn: before(s, i), 'Info 1': s.name }));
        const next = [...students.slice(0, 59), { name: 'Sofie Ny', class: '2b' }];
        const list = readClassText(next.map(line).join('\n'), 'auto', 500);

        it(`en klasse fra før 601. med navnene i "Info 1" genkendes (${label})`, () => {
            const plan = bestReplacePlan(oldClass, ['Navn', 'Info 1'], list, 'Info 1');
            expect([plan.kept.length, plan.added.length, plan.removed.length]).toEqual([59, 1, 1]);
            expect(plan.added[0]).toEqual({ Navn: before(next[59], 59), 'Info 1': 'Sofie Ny' });
            expect(plan.listColumnNumber).toBe(2);
        });
        it(`en klasse oprettet nu genkendes også (${label})`, () => {
            const made = readClassText(students.slice(0, 60).map(line).join('\n'), 'auto', 500);
            const plan = bestReplacePlan(made.data, made.headers, list, 'Navn');
            expect([plan.kept.length, plan.added.length, plan.removed.length]).toEqual([59, 1, 1]);
            expect(plan.added[0].Navn).toBe('Sofie Ny');
        });
    }
});

// 603. gennemsyn: en Excel-fil med ét ark pr. klasse. Alle fire klasser hed
// før "Årgang 2026", "Årgang 2026 (2)" …, efter filen.
describe('classNameFromSheet: arkets navn, når det er en klasse', () => {
    it.each([['2b', '2b'], [' 2.b ', '2.b'], ['2bx SA', '2bx SA'], ['Klasse 2a', 'Klasse 2a']])('"%s" bliver klassens navn', (sheet, name) => {
        expect(classNameFromSheet(sheet)).toBe(name);
    });
    it.each(['Elever', 'Ark1', 'Sheet2', 'Forside', '2026', '1. halvår', '', undefined])('"%s" bruges ikke', (sheet) => {
        expect(classNameFromSheet(sheet)).toBeNull();
    });
});

// 603. (Kenneths ja 25/12 2026): flere ark fra samme fil på én gang.
describe('classNamesForSheets: hvert valgt ark skal kunne kendes', () => {
    it('ét ark er som før', () => {
        expect(classNamesForSheets(['2b'], 'Årgang 2026', false)).toEqual(['2b']);
        expect(classNamesForSheets(['Elever'], 'Årgang 2026', false)).toEqual(['Årgang 2026']);
        expect(classNamesForSheets(['2b'], 'Mit hold', true)).toEqual(['Mit hold']);
    });
    it('flere ark: arkets navn står altid i klassens', () => {
        expect(classNamesForSheets(['2a', 'Hold  1 ', 'Ark3'], 'Årgang 2026', false)).toEqual(['2a', 'Årgang 2026 Hold 1', 'Årgang 2026 Ark3']);
        expect(classNamesForSheets(['2a', '2b'], 'Samf', true)).toEqual(['Samf 2a', 'Samf 2b']);
    });
});
