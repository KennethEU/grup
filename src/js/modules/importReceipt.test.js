import { describe, expect, it } from 'vitest';
import { importFailuresText, importNotesText, sheetsNote } from './importReceipt.js';
import { classStore } from './classStore.js';

const cls = (name, important = [], info = []) => ({ file: `${name}.xlsx`, className: name, important, info });

describe('importNotesText', () => {
    it('siger intet, når ingen fil har noter', () => {
        expect(importNotesText([])).toBe('');
        expect(importNotesText([cls('2a')])).toBe('');
        expect(importNotesText([cls('2a'), cls('2b')])).toBe('');
    });

    it('én fil: det vigtige først, uden linjen "Se efter i"', () => {
        expect(importNotesText([cls('2a', ['Skjult.'], ['Titel.'])])).toBe('2a.xlsx: Skjult.\n\nTitel.');
    });

    it('flere filer: klasserne nævnes først, så alt det vigtige, så resten', () => {
        expect(importNotesText([
            cls('2a', [], ['Titel a.']), cls('2b'), cls('2c', ['Skjult.'], ['Titel c.']), cls('2d', ['Ens navne.']),
        ])).toBe([
            'Se efter i 2 af de 4 klasser: 2c og 2d.',
            '2c.xlsx: Skjult.', '2d.xlsx: Ens navne.', '2a.xlsx: Titel a.', '2c.xlsx: Titel c.',
        ].join('\n\n'));
    });

    it('flere filer uden noget at se efter får ingen indledning', () => {
        expect(importNotesText([cls('2a', [], ['Titel.']), cls('2b')])).toBe('2a.xlsx: Titel.');
    });

    it('siger begge og alle, når det gælder dem alle', () => {
        const two = [cls('2a', ['X.']), cls('2b', ['X.'])];
        expect(importNotesText(two)).toMatch(/^Se efter i begge klasser: 2a og 2b\./);
        expect(importNotesText([...two, cls('2c', ['X.'])])).toMatch(/^Se efter i alle 3 klasser: 2a, 2b og 2c\./);
    });

    it('nævner klassens navn i menuen, og filens med, når de to er forskellige', () => {
        const renamed = { ...cls('2a', ['X.']), className: '2a (2)' };
        expect(importNotesText([renamed, cls('2b')])).toMatch(/^Se efter i 1 af de 2 klasser: 2a \(2\)\.\n\n2a \(2\) \(fra 2a\.xlsx\): X\./);
    });

    // 613. gennemsyn: første linje siger "2b", men noten sagde kun "Årgang 2026.xlsx".
    it('en klasse med navn efter arket: noten nævner både klassen og filen', () => {
        const fromSheet = { file: 'Årgang 2026.xlsx', className: '2b', important: ['Skjult.'], info: ['Titel.'] };
        expect(importNotesText([fromSheet, cls('2a')])).toBe([
            'Se efter i 1 af de 2 klasser: 2b.',
            '2b (fra Årgang 2026.xlsx): Skjult.', '2b (fra Årgang 2026.xlsx): Titel.',
        ].join('\n\n'));
    });
});

describe('importFailuresText', () => {
    it('samler filer med samme grund', () => {
        expect(importFailuresText([
            { file: 'a.xlsx', reason: 'Fuldt.' }, { file: 'b.xlsx', reason: 'Tom fil' }, { file: 'c.xlsx', reason: 'Fuldt.' },
        ])).toBe('a.xlsx og c.xlsx: Fuldt.\nb.xlsx: Tom fil');
    });
});

// Fordelingen kommer fra createClass, som får den fra readClassText.
describe('createClass deler noterne', () => {
    it('en titel er kun til orientering, en elev uden navn skal ses efter', () => {
        const res = classStore.createClass('Noter', 'Elevliste 2a\nNavn,Køn\nAnna Holm,Pige\n,Dreng\nBo Lund,Dreng', 'auto');
        expect(res.notes.info).toHaveLength(1);
        expect(res.notes.info[0]).toContain('"Elevliste 2a"');
        expect(res.notes.important).toHaveLength(1);
        expect(res.notes.important[0]).toContain('1 række har ingen værdi i "Navn"');
        // Indsæt-vejen læser stadig den samlede tekst.
        expect(res.warning).toContain(res.notes.info[0]);
        expect(res.warning).toContain(res.notes.important[0]);
    });

    it('et gættet kolonnenavn kan være en elev og skal ses efter', () => {
        const res = classStore.createClass('Gæt', 'Anna Holm\tFritaget\nBo Ek\t7\nCe Lund\t10\nDan Bo\t4', 'auto');
        expect(res.notes.important.join(' ')).toContain('er læst som kolonnenavne');
        expect(res.notes.info).toEqual([]);
    });

    it('et navn, der allerede er taget, er til orientering', () => {
        classStore.createClass('Taget', 'Navn\nAnna Holm\nBo Lund');
        const res = classStore.createClass('Taget', 'Navn\nIda Bæk\nPer Dam');
        expect(res.notes).toEqual({ important: [], info: [expect.stringContaining('Den nye hedder "Taget (2)"')] });
    });
});

// 603. (Kenneths ja 25/12 2026): flere ark fra samme fil.
describe('flere ark fra samme fil', () => {
    it('sheetsNote nævner klasserne og de ark, der ikke blev valgt', () => {
        expect(sheetsNote(['2a', '2b', '2c'], 0)).toBe('3 ark blev til hver sin klasse: 2a, 2b og 2c.');
        expect(sheetsNote(['2a', '2b'], 1)).toBe('2 ark blev til hver sin klasse: 2a og 2b. Det sidste ark i filen blev ikke rørt.');
        expect(sheetsNote(['2a'], 2)).toBe('1 ark blev til klassen 2a. De 2 andre ark i filen blev ikke rørt.');
    });
    it('noten om hele filen står sidst, efter det, læreren skal se efter', () => {
        const file = 'Årgang.xlsx';
        const text = importNotesText([
            { file, className: '2a', important: [], info: ['Titel.'] }, { file, className: '2b', important: ['Skjult.'], info: [] },
        ], [{ file, note: '2 ark blev til hver sin klasse: 2a og 2b.' }]);
        expect(text.split('\n\n')).toEqual([
            'Se efter i 1 af de 2 klasser: 2b.', '2b (fra Årgang.xlsx): Skjult.', '2a (fra Årgang.xlsx): Titel.',
            'Årgang.xlsx: 2 ark blev til hver sin klasse: 2a og 2b.',
        ]);
        expect(importNotesText([{ file, className: '2a', important: [], info: [] }], [{ file, note: '1 ark blev til klassen 2a.' }]))
            .toBe('Årgang.xlsx: 1 ark blev til klassen 2a.');
    });
});
