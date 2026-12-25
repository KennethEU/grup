// Kvitteringens "Bemærk:"-del skal sige, hvor mange sessioner der kom med —
// ikke "historik kunne ikke gendannes", når 3 af 12 faktisk kom ind.
import { describe, expect, it } from 'vitest';
import { describePartialRestore, rejectedClassesNote, storageFullAdvice } from './restoreReceipt.js';
import { inspectBackup } from './backup.js';

const nameOf = (f) => ({ '3a.csv': '3.a', '2b.csv': '2.b' })[f] || f;

describe('describePartialRestore', () => {
    it('nævner tallet, når nogle sessioner kom med', () => {
        expect(describePartialRestore([
            { filename: '3a.csv', parts: ['historik'], sessionsRestored: 3, sessionsMissing: 9 },
        ], nameOf)).toEqual(['for 3.a kom kun 3 af de 12 gemte sessioner med']);
    });

    it('siger "ingen af", når ingen kom med', () => {
        expect(describePartialRestore([
            { filename: '3a.csv', parts: ['historik'], sessionsRestored: 0, sessionsMissing: 12 },
        ], nameOf)).toEqual(['for 3.a kom ingen af de 12 gemte sessioner med']);
    });

    it('ental, når der kun var én session', () => {
        expect(describePartialRestore([
            { filename: '3a.csv', parts: ['historik'], sessionsRestored: 0, sessionsMissing: 1 },
        ], nameOf)).toEqual(['for 3.a kom den gemte session ikke med']);
    });

    it('andre dele nævnes stadig, og historik kun én gang', () => {
        expect(describePartialRestore([
            { filename: '3a.csv', parts: ['emner', 'historik'], sessionsRestored: 3, sessionsMissing: 9 },
        ], nameOf)).toEqual([
            'for 3.a kom kun 3 af de 12 gemte sessioner med',
            'for 3.a kunne emner ikke gendannes',
        ]);
    });

    it('uden tal (fx en ulæselig liste i filen) bruges det gamle ord', () => {
        expect(describePartialRestore([
            { filename: '3a.csv', parts: ['historik'], sessionsRestored: 0, sessionsMissing: 0 },
            { filename: '2b.csv', parts: ['grupper, emner eller historik'] },
        ], nameOf)).toEqual([
            'for 3.a kunne historik ikke gendannes',
            'for 2.b kunne grupper, emner eller historik ikke gendannes',
        ]);
    });

    it('flere dele bindes sammen med "og", og ryddede grupper nævnes (121. gennemsyn)', () => {
        expect(describePartialRestore([
            { filename: '3a.csv', parts: ['nogle regler', 'grupper'], replacedGroups: true },
        ], nameOf)).toEqual([
            'for 3.a kunne nogle regler og grupper ikke gendannes, og klassens grupper her er fjernet sammen med den gamle udgave',
        ]);
    });

    // 610. gennemsyn: ti ens sætninger skjulte rådet om fuld lagerplads.
    const short = (name, restored, extra = []) =>
        ({ filename: `${name}.csv`, name, parts: ['historik', ...extra], sessionsRestored: restored, sessionsMissing: 12 - restored });

    it('to klasser har hver sin sætning', () => {
        expect(describePartialRestore([short('1.a', 3), short('1.b', 0)])).toEqual([
            'for 1.a kom kun 3 af de 12 gemte sessioner med',
            'for 1.b kom ingen af de 12 gemte sessioner med',
        ]);
    });

    it('tre eller flere samles, og andre tab nævnes stadig pr. klasse', () => {
        expect(describePartialRestore([
            short('1.a', 3), { ...short('1.b', 0, ['grupper']), replacedGroups: true }, short('1.c', 2),
            { filename: '1d.csv', name: '1.d', parts: ['emner'] },
        ])).toEqual([
            'i 3 klasser kom ikke alle gemte sessioner med: 1.a (3 af 12), 1.b (0 af 12) og 1.c (2 af 12)',
            'for 1.b kunne grupper ikke gendannes, og klassens grupper her er fjernet sammen med den gamle udgave',
            'for 1.d kunne emner ikke gendannes',
        ]);
    });

    it('ti klasser: alle ti står der med tal', () => {
        const notes = describePartialRestore(Array.from({ length: 10 }, (_, i) => short(`${i}.x`, i)));
        expect(notes).toHaveLength(1);
        for (let i = 0; i < 10; i++) expect(notes[0]).toContain(`${i}.x (${i} af 12)`);
    });

    it('tåler en tom eller manglende liste', () => {
        expect(describePartialRestore(undefined)).toEqual([]);
        expect(describePartialRestore([])).toEqual([]);
    });
});

// 583. gennemsyn: rådet ved fuldt lager var altid "gendan igen med Overskriv
// mine". Havde læreren valgt kopi for at beholde sin egen klasse, skrev rådet
// netop den væk.
describe('storageFullAdvice', () => {
    const half = [{ filename: '3a_restored_1.csv', name: '3.a (gendannet)', storageFull: true },
        { filename: '2b.csv', name: '2.b' }];

    it('"Overskriv mine" nævnes, når læreren valgte det, eller intet fandtes i forvejen', () => {
        expect(storageFullAdvice(half, { mode: 'overwrite' })).toContain('gendan igen med Overskriv mine');
    });

    it('"Importér som kopi": slet alle fra gendannelsen, også de hele, og aldrig Overskriv mine', () => {
        // 2.b kom helt ind. Blev den stående, kom den ind to gange ved næste kopi.
        const text = storageFullAdvice(half, { mode: 'rename', writtenNames: ['2.b', '3.a (gendannet)'] });
        expect(text).toContain('Slet så "2.b" og "3.a (gendannet)", og gendan filen igen med Importér som kopi');
        expect(text).not.toContain('Overskriv');
    });

    it('mange klasser: rådet først, og bagefter alle navnene (610. gennemsyn)', () => {
        const names = Array.from({ length: 10 }, (_, i) => `${i}.x`);
        const copy = storageFullAdvice(half, { mode: 'rename', writtenNames: names });
        expect(copy).toContain('Slet så de 10 klasser, der lige er gendannet, og gendan filen igen med Importér som kopi for at få resten med. Det er "0.x", ');
        for (const name of names) expect(copy).toContain(`"${name}"`);
        // Spring over: kun de halve slettes, ikke de hele.
        const skip = storageFullAdvice(names.slice(0, 3).map(name => ({ filename: name, name, storageFull: true })),
            { mode: 'skip', writtenNames: names });
        expect(skip).toContain('Slet så de 3 klasser, der kun kom halvt ind, og gendan filen igen med Spring over');
        expect(skip).toContain('Det er "0.x", "1.x" og "2.x".');
        expect(skip).not.toContain('3.x');
    });

    it('"Spring over": samme valg igen', () => {
        const text = storageFullAdvice([{ filename: '2b.csv', storageFull: true }],
            { mode: 'skip', writtenNames: ['1.c', '2.b'] }, nameOf);
        // 1.c er hel og springes over næste gang, så den bliver.
        expect(text).toContain('Slet så "2.b", og gendan filen igen med Spring over');
        expect(text).not.toContain('Overskriv');
    });

    it('en kopi, læreren ikke selv valgte, får rådet om kopi, også ved Overskriv og Spring over', () => {
        for (const mode of ['overwrite', 'skip']) {
            const text = storageFullAdvice(half, { mode, keptCopies: true });
            expect(text).toContain('Importér som kopi');
            expect(text).not.toContain('Overskriv');
        }
    });

    // 585. gennemsyn: en klasse, der slet ikke kom ind, fik kun "prøv igen".
    it('kopi, hvor en klasse slet ikke kom ind: de skrevne slettes, før der prøves igen', () => {
        const text = storageFullAdvice([], { mode: 'rename', writtenNames: ['3.a (gendannet)'] });
        expect(text).toContain('Slet så "3.a (gendannet)", og gendan filen igen med Importér som kopi');
    });

    it('kommer vinduet ikke ved næste forsøg, nævnes "Overskriv mine" ikke', () => {
        const text = storageFullAdvice([], { mode: 'overwrite', asksAgain: false });
        expect(text).toContain('og gendan igen for at få resten med');
        expect(text).not.toContain('Overskriv mine');
    });

    it('er der intet at slette, står der ingen tom liste', () => {
        const skip = storageFullAdvice([], { mode: 'skip', writtenNames: ['1.c'] });
        expect(skip).toContain('Gendan så filen igen med Spring over');
        expect(skip).not.toContain('Slet så');
        const copy = storageFullAdvice([], { mode: 'rename', writtenNames: [] });
        expect(copy).toContain('Gendan så filen igen med Importér som kopi');
        expect(copy).not.toContain('Slet så');
    });
});

describe('rejectedClassesNote', () => {
    it('nævner klassen ved navn, og filnavnet uden endelse som nødløsning', () => {
        expect(rejectedClassesNote([{ filename: '3a.csv', name: '3.a' }]))
            .toBe('1 klasse i filen kunne ikke læses og er IKKE gendannet: 3.a.');
        expect(rejectedClassesNote([{ filename: '3a.csv' }, { name: '2.b' }]))
            .toBe('2 klasser i filen kunne ikke læses og er IKKE gendannet: 3a og 2.b.');
    });

    it('siger antallet, når der er for mange elever, og tæller dem uden navn', () => {
        expect(rejectedClassesNote([{ name: 'Årgang', tooMany: { rows: 612, max: 500 } }, { name: 7 }, {}]))
            .toBe('3 klasser i filen kunne ikke læses og er IKKE gendannet: Årgang (612 elever, højst 500) og 2 uden navn.');
        expect(rejectedClassesNote([{}])).toBe('1 klasse i filen kunne ikke læses og er IKKE gendannet.');
        expect(rejectedClassesNote([])).toBe('');
    });

    it('får navnet og antallet fra inspectBackup', async () => {
        const rows = Array.from({ length: 2001 }, (_, i) => ({ Navn: `Elev ${i}` }));
        const { invalid } = await inspectBackup([
            { filename: 'stor.csv', name: 'Stor', data: rows },
            { filename: '3a.csv', name: '3.a', data: 'ødelagt' }, null]);
        expect(rejectedClassesNote(invalid))
            .toBe('3 klasser i filen kunne ikke læses og er IKKE gendannet: Stor (2001 elever, højst 2000); 3.a og 1 uden navn.');
    });
});
