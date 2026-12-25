// 650. gennemsyn (25/12 2026): det, der står rundt om eleverne i et rigtigt
// ark, er ikke elever. Se listEdges.js.
import { describe, it, expect } from 'vitest';
import * as XLSX from '../../vendor/xlsx.mjs';
import { readClassText, sheetToImport } from './importData.js';
import { pickDisplayColumn } from './students.js';

const NAMES = ['Anna Holm', 'Mads Ærø', 'Emil Hansen', 'Bo Friis', 'Åse Lind', 'Liva Dam'];
const SEX = ['Pige', 'Dreng', 'Dreng', 'Dreng', 'Pige', 'Pige'];
const MARKS = [7, 10, 4, 2, 12, 7];

const read = (rows) => readClassText(rows.map(r => r.map(c => c ?? '').join('\t')).join('\n'), 'auto', 500);
const readFile = (rows) => {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    return readClassText(sheetToImport(sheet, XLSX.utils, 500).csv, 'auto', 500);
};
const shownNames = (r) => r.data.map(row => row[pickDisplayColumn(r.headers, r.data)]);
const withSex = NAMES.map((n, i) => [n, SEX[i]]);

// Indsat tekst og en Excel-fil skal give det samme.
describe.each([['indsat', read], ['Excel-fil', readFile]])('listens kanter: %s', (_way, importRows) => {
    describe('tomme pladser i et skema', () => {
        const places = Array.from({ length: 12 }, (_, i) => [i + 1, NAMES[i] ?? null, SEX[i] ?? null]);

        it('Nr uden navn er ingen elev, og det siges', () => {
            const r = importRows([['Nr', 'Navn', 'Køn'], ...places]);
            expect(shownNames(r)).toEqual(NAMES);
            expect(r.infoWarnings.join()).toContain('6 linjer uden navn er sprunget over');
        });

        it('uden kolonnenavne: navnene kommer på gruppekortene, ikke 1, 2, 3', () => {
            const r = importRows(places.map(p => p.slice(0, 2)));
            expect(r.headers).toEqual(['Nr', 'Navn']);
            expect(shownNames(r)).toEqual(NAMES);
        });

        it('0 fra en formel tæller ikke som indhold', () => {
            const r = importRows([['Navn', 'Karakter', 'Snit'], ...NAMES.map((n, i) => [n, MARKS[i], MARKS[i]]), [null, null, 0], [null, null, 0]]);
            expect(shownNames(r)).toEqual(NAMES);
        });

        it('en sumlinje under de tomme pladser', () => {
            const r = importRows([['Nr', 'Navn', 'Køn'], ...places, ['Antal', null, 6]]);
            expect(shownNames(r)).toEqual(NAMES);
        });

        it('en linje uden navn, men med noget andet, bliver stående med en advarsel', () => {
            const r = importRows([['Nr', 'Navn', 'Køn'], [1, 'Anna Holm', 'Pige'], [2, null, 'Dreng'], [3, 'Bo Friis', 'Dreng']]);
            expect(r.data).toHaveLength(3);
            expect(r.warnings.join()).toContain('1 række har ingen værdi i "Navn"');
        });

        it('en anonym liste, hvor numrene er eleverne, røres ikke', () => {
            expect(importRows([['Nr', 'Køn'], ...SEX.map((s, i) => [i + 1, s]), [7, null]]).data).toHaveLength(7);
            expect(importRows([...SEX.map((s, i) => [i + 1, s]), [7, null]]).data).toHaveLength(7);
        });

        it('et skema helt uden navne siger det', () => {
            expect(importRows([['Nr', 'Navn'], [1, null], [2, null], [3, null]]).error).toContain('ingen navne');
        });
    });

    describe('linjer over kolonnenavnene', () => {
        it.each([
            ['Skole og Klasse', [['Skole', 'Prøvegym'], ['Klasse', '2b']]],
            ['kun Klasse, som selv er et kolonnenavn', [['Klasse', '2b']]],
            ['klasse og dato', [['2b Samfundsfag', '25-12-2026']]],
            ['en titel over dem', [['Årgang 2.g', null], ['Klasse', '2b']]],
        ])('%s', (_label, intro) => {
            const r = importRows([...intro, ['Navn', 'Køn'], ...withSex]);
            expect(r.headers).toEqual(['Navn', 'Køn']);
            expect(shownNames(r)).toEqual(NAMES);
            expect(r.infoWarnings.join()).toContain(intro.at(-1)[0]);
        });

        it('en linje med en værdi, der går igen nedenunder, er nok en elev', () => {
            const r = importRows([['Kim Dahl', 'Pige'], ['Navn', 'Køn'], ...withSex]);
            expect(shownNames(r)).toContain('Kim Dahl');
        });

        // 651. gennemsyn: nye elever skrevet øverst, over den indsatte liste.
        it.each([
            ['ét navn over "Navn"', [['Kim Dahl']], [['Navn'], ...NAMES.map(n => [n])], ['Kim Dahl']],
            ['to navne', [['Kim Dahl'], ['Ida de Wit']], [['Navn'], ...NAMES.map(n => [n])], ['Kim Dahl', 'Ida de Wit']],
            ['navn og mail', [['Kim Dahl', 'kim@x.dk']], [['Navn', 'Mail'], ...NAMES.map((n, i) => [n, `e${i}@x.dk`])], ['Kim Dahl']],
            ['navn og en værdi, der går igen', [['Kim Dahl', 'Pige']], [['Navn', 'Køn'], ...withSex], ['Kim Dahl']],
            ['en titel og en elev', [['Klasse', '2b'], ['Kim Dahl', 'ny']], [['Navn', 'Køn'], ...withSex], ['Kim Dahl']],
        ])('en elev over kolonnenavnene forsvinder ikke: %s', (_label, above, list, people) => {
            const r = importRows([...above, ...list]);
            expect(r.headers).toEqual(list[0]);
            expect(shownNames(r)).toEqual([...people, ...NAMES]);
            const said = r.warnings.find(w => w.includes('står over kolonnenavnene'));
            expect(said).toContain('Kim Dahl');
            expect(r.infoWarnings).not.toContain(said);
        });

        it.each([
            [[['Kim Dahl']], [['Navn', 'Køn'], ...withSex]],
            [[['Kim Dahl'], ['Ida Bro']], [['Navn', 'Køn'], ...withSex]],
            [[['Kim Dahl']], [['Nr', 'Navn', 'Køn'], ...withSex.map((s, i) => [i + 1, ...s])]],
        ])('et navn alene over flere kolonner springes over med en rigtig advarsel', (above, list) => {
            const r = importRows([...above, ...list]);
            expect(shownNames(r)).toEqual(NAMES);
            const said = r.warnings.filter(w => w.includes('Kim Dahl'));
            expect(said).toHaveLength(1);
            expect(said[0]).toContain('flyt');
            expect(r.infoWarnings).not.toContain(said[0]);
        });

        it('en titel over navnet nævnes også', () => {
            const r = importRows([['Årgang 2.g'], ['Kim Dahl'], ['Navn', 'Køn'], ...withSex]);
            expect(shownNames(r)).toEqual(NAMES);
            expect(r.warnings.join()).toContain('Linjen "Kim Dahl" over kolonnenavnene');
            expect(r.infoWarnings.join()).toContain('Årgang 2.g');
        });

        it.each([
            [[['Samfundsfag A']], [['Navn'], ...NAMES.map(n => [n])]],
            [[['Prøveby Gymnasium']], [['Navn'], ...NAMES.map(n => [n])]],
            [[['Dansk A', '2b']], [['Navn', 'Køn'], ...withSex]],
            [[['Samfundsfag A']], [['Navn', 'Køn'], ...withSex]],
        ])('et fag eller en skole er en titel, ikke en elev: %j', (above, list) => {
            const r = importRows([...above, ...list]);
            expect(shownNames(r)).toEqual(NAMES);
            expect(r.warnings).toEqual(r.infoWarnings);
        });

        it('kolonnenavnene findes stadig rigtigt, når en advarsel måler på dem', () => {
            const ragged = (r) => r.warnings.some(w => w.includes('flere kolonner end overskrifterne'));
            const list = [['Navn', 'Køn'], ...withSex.map(s => [...s, 'ny'])];
            expect(ragged(read(list))).toBe(true);
            expect(ragged(read([['Kim Dahl', 'k', 'x'], ['Ida Bro', 'k', 'x'], ...list]))).toBe(true);
            expect(ragged(read([['Kim Dahl', 'k'], ['Ida Bro', 'k'], ['Navn', 'Køn'], ...withSex]))).toBe(false);
        });

        it('en elev over Fornavn og Efternavn kommer med, og "Skole  Prøvegym" gør ikke', () => {
            const r = importRows([['Skole', 'Prøvegym'], ['Kim', 'Dahl'], ['Fornavn', 'Efternavn'], ...NAMES.map(n => n.split(' '))]);
            expect(r.data).toHaveLength(NAMES.length + 1);
            expect(r.data[0]).toMatchObject({ Fornavn: 'Kim', Efternavn: 'Dahl' });
        });

        it('"Navn" og "Student" længere nede flytter ikke kolonnenavnene', () => {
            const r = importRows([['Anna Holm', 'Lærling'], ['Bo Friis', 'Student'], ['Liva Dam', 'Kursist']]);
            expect(r.data.length).toBe(3);
        });
    });

    it('"Elev" alene midt i en liste tager ikke linjerne over sig med', () => {
        expect(importRows([...NAMES.slice(0, 3), 'Elev', ...NAMES.slice(3)].map(n => [n])).data).toHaveLength(7);
        expect(importRows([['Anna Holm', 7], ['Elev', 4], ['Bo Friis', 10], ['Liva Dam', 2]]).data).toHaveLength(4);
    });

    describe('en titel over bare navne', () => {
        it.each(['2b samfundsfag', '1.g Dansk', '3x Samf A', 'Klasseliste', 'Elevliste 2b'])('%s', (title) => {
            const r = importRows([[title], ...NAMES.map(n => [n])]);
            expect(shownNames(r)).toEqual(NAMES);
            expect(r.infoWarnings.join()).toContain(title);
        });

        it('også over "Navn"', () => {
            expect(shownNames(importRows([['2b hos KM'], ['Navn'], ...NAMES.map(n => [n])]))).toEqual(NAMES);
        });

        it('et almindeligt navn øverst er en elev', () => {
            expect(importRows(NAMES.map(n => [n])).data).toHaveLength(NAMES.length);
        });
    });

    describe('kolonnenavne på to linjer', () => {
        const rows = NAMES.map((n, i) => [n, '2b', MARKS[i], MARKS[i], MARKS[i], MARKS[i]]);

        it('Navn flettet over to linjer: ens underkolonner får overskriften med', () => {
            const r = importRows([['Navn', 'Klasse', 'Dansk', null, 'Engelsk', null], [null, null, 'Skr', 'Mdt', 'Skr', 'Mdt'], ...rows]);
            expect(r.headers).toEqual(['Navn', 'Klasse', 'Dansk Skr', 'Dansk Mdt', 'Engelsk Skr', 'Engelsk Mdt']);
            expect(shownNames(r)).toEqual(NAMES);
            expect(r.warnings.join()).not.toContain('flere kolonner end overskrifterne');
        });

        it('Elev over Fornavn og Efternavn', () => {
            const r = importRows([['Elev', null, 'Karakterer', null], ['Fornavn', 'Efternavn', 'Skr', 'Mdt'],
                ...NAMES.map((n, i) => [...n.split(' '), MARKS[i], MARKS[i]])]);
            expect(r.headers).toEqual(['Fornavn', 'Efternavn', 'Skr', 'Mdt']);
            expect(r.data).toHaveLength(NAMES.length);
        });

        it('en elev uden navn lige under kolonnenavnene bliver ikke til kolonnenavne', () => {
            const r = importRows([['Navn', 'Køn', null], [null, 'Pige', 'ny'], ...withSex.map(s => [...s, null])]);
            expect(r.data).toHaveLength(NAMES.length + 1);
            expect(r.headers.slice(0, 2)).toEqual(['Navn', 'Køn']);
        });
    });

    describe('"Kursist" og "Deltager"', () => {
        it('øverst over navnene er det kolonnens navn', () => {
            expect(shownNames(importRows([['Kursist'], ...NAMES.map(n => [n])]))).toEqual(NAMES);
            const r = importRows([['Deltager', 'Tlf'], ...NAMES.map((n, i) => [n, 20123450 + i])]);
            expect(shownNames(r)).toEqual(NAMES);
            expect(r.warnings).toEqual([]);
        });

        it('som værdi hos første elev er linjen stadig en elev', () => {
            expect(importRows([['Anna Holm', 'Kursist'], ['Bo Friis', 'Student'], ['Liva Dam', 'Gæst']]).data).toHaveLength(3);
        });
    });

    it('en note nederst er stadig med, men læreren får det at vide', () => {
        const r = importRows([['Navn', 'Køn'], ...withSex, ['Lærer: KM', null], ['* = ny elev', null]]);
        expect(r.data).toHaveLength(NAMES.length + 2);
        expect(r.warnings.join()).toContain('Linjerne "Lærer: KM" og "* = ny elev" nederst ligner noter');
        expect(r.infoWarnings.join()).not.toContain('Lærer: KM');
    });

    it('to klasser ved siden af hinanden med kolonnenavne giver en advarsel', () => {
        const r = importRows([['Navn', 'Køn', 'Navn', 'Køn'], ...withSex.slice(0, 3).map((s, i) => [...s, ...withSex[i + 3]])]);
        expect(r.warnings.join()).toContain('Kolonnen "Navn" står der to gange');
    });
});
