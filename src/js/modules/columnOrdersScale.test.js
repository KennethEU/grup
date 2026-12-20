// Ranger værdier: forslaget og "Uden for skalaen" (424., 428. og 430. gennemsyn).
//
// 424: Ranger foreslog værdierne alfabetisk (Høj, Lav, Middel). Trykkede
// læreren bare "Gem rækkefølge", regnede Balancér, Ensartede og Saml med Lav
// i midten. Nu foreslås kendte skalaord i stigende orden.
// 428: en kolonne fra Kategorisér foreslås i reglernes rækkefølge.
// 430: en værdi kan sættes uden for skalaen. Den gemmes ikke i rangeringen,
// men i `scaleNotes`, så den ikke kommer igen som en ny værdi, og så motorens
// note om den ikke vises.
//
// Navnene er opdigtede.
import { describe, it, expect, beforeEach } from 'vitest';
import {
    scaleOrder, categoryOrder, suggestOrder, alphabetical,
    scaleNotesFor, setScaleNote, onlyOutsideScale, outsideScaleOf, outsideScalePlain, restoreRemovedRanking,
} from './columnOrders.js';
import { inputFingerprint } from './engineRun.js';
import { buildEngineInput } from './engineInput.js';
import { coveredByRecipeHint } from './engineAnswer.js';
import { check } from '../../../motor/engine/engine.js';
import { renameColumn, deleteColumn } from './columnActions.js';
import { tidyClassFields } from './classShape.js';
import { classStore } from './classStore.js';
import { exportClasses, restoreBackup } from './backup.js';

describe('scaleOrder: kendte skalaer i stigende orden (424)', () => {
    it('Lav, Middel, Høj står ikke længere med Lav i midten', () => {
        expect(alphabetical(['Lav', 'Middel', 'Høj'])).toEqual(['Høj', 'Lav', 'Middel']);
        expect(scaleOrder(['Høj', 'Lav', 'Middel'])).toEqual(['Lav', 'Middel', 'Høj']);
    });

    it('kender de fire skalaer', () => {
        expect(scaleOrder(['Høj', 'Lav', 'Mellem'])).toEqual(['Lav', 'Mellem', 'Høj']);
        expect(scaleOrder(['Middel', 'Stærk', 'Svag'])).toEqual(['Svag', 'Middel', 'Stærk']);
        expect(scaleOrder(['Lille', 'Mellem', 'Stor'])).toEqual(['Lille', 'Mellem', 'Stor']);
    });

    it('"meget lav" står før og "meget høj" efter, når de findes', () => {
        expect(scaleOrder(['Høj', 'Lav', 'Meget høj', 'Meget lav', 'Middel']))
            .toEqual(['Meget lav', 'Lav', 'Middel', 'Høj', 'Meget høj']);
        expect(scaleOrder(['Lav', 'Meget høj', 'Høj'])).toEqual(['Lav', 'Høj', 'Meget høj']);
    });

    it('store og små bogstaver og mellemrum er ligegyldige, og lærerens stavemåde bliver', () => {
        expect(scaleOrder(['HØJ', ' lav ', 'MEGET  Lav', 'middel']))
            .toEqual(['MEGET  Lav', ' lav ', 'middel', 'HØJ']);
    });

    it('ukendte værdier står nederst i alfabetisk orden', () => {
        expect(scaleOrder(['Ved ikke', 'Høj', 'Andet', 'Lav', 'Middel']))
            .toEqual(['Lav', 'Middel', 'Høj', 'Andet', 'Ved ikke']);
    });

    it('to skalaer blandet sammen: ingen skala (så alfabetisk)', () => {
        expect(scaleOrder(['Lav', 'Mellem', 'Middel', 'Høj'])).toBeNull();
        expect(scaleOrder(['Svag', 'Høj'])).toBeNull();
        expect(scaleOrder(['Lille', 'Middel'])).toBeNull();
        expect(suggestOrder(['Lav', 'Mellem', 'Middel', 'Høj']))
            .toEqual({ order: ['Høj', 'Lav', 'Mellem', 'Middel'], outside: [], source: 'alphabetical' });
    });

    it('kun ét kendt ord er ingen skala', () => {
        expect(scaleOrder(['Høj', 'Andet'])).toBeNull();
        expect(scaleOrder(['Dreng', 'Pige'])).toBeNull();
        expect(scaleOrder([])).toBeNull();
        expect(scaleOrder(undefined)).toBeNull();
    });

    it('suggestOrder bruger skalaen og siger det', () => {
        expect(suggestOrder(['Høj', 'Lav', 'Middel']))
            .toEqual({ order: ['Lav', 'Middel', 'Høj'], outside: [], source: 'scale' });
        // Karakterer: tal-orden, ikke tegn-orden (uændret).
        expect(suggestOrder(['10', '02', '4', '12', '7', '00']).order)
            .toEqual(['00', '02', '4', '7', '10', '12']);
    });
});

describe('suggestOrder: ukendte værdier uden for skalaen (Kenneth 18/12)', () => {
    it('"Andet" og "Ved ikke" ved en kendt skala står uden for, ikke som højeste trin', () => {
        expect(suggestOrder(['Ved ikke', 'Høj', 'Andet', 'Lav', 'Middel'])).toEqual({
            order: ['Lav', 'Middel', 'Høj'], outside: ['Andet', 'Ved ikke'], source: 'scale',
        });
    });

    it('Kategorisérs rest "Andet" står uden for', () => {
        expect(suggestOrder(['Andet', 'Høj', 'Lav', 'Middel'], { categories: ['Lav', 'Middel', 'Høj'] }))
            .toEqual({ order: ['Lav', 'Middel', 'Høj'], outside: ['Andet'], source: 'categories' });
        // Store og små bogstaver er ligegyldige, som overalt i rangeringen.
        expect(suggestOrder(['ANDET', 'høj', 'lav'], { categories: ['Lav', 'Høj'] }))
            .toEqual({ order: ['lav', 'høj'], outside: ['ANDET'], source: 'categories' });
    });

    it('bliver der under to trin tilbage, står de ukendte nederst som før', () => {
        // Kun én kategori har elever: uden "Andet" var der intet at gemme.
        expect(suggestOrder(['Høj', 'Andet'], { categories: ['Lav', 'Høj'] }))
            .toEqual({ order: ['Høj', 'Andet'], outside: [], source: 'categories' });
    });

    it('tekst i en talkolonne står uden for, ikke efter 12 (525.)', () => {
        expect(suggestOrder(['Fritaget', '12', '-3', '00', '7', '02', '4', '10'])).toEqual({
            order: ['-3', '00', '02', '4', '7', '10', '12'], outside: ['Fritaget'], source: 'alphabetical',
        });
        // Decimaltal med komma er også tal.
        expect(suggestOrder(['7,5', 'Syg', '10,2'])).toEqual({
            order: ['7,5', '10,2'], outside: ['Syg'], source: 'alphabetical',
        });
        // Flest tekster: ingen gætteri, alfabetisk som før.
        expect(suggestOrder(['Tysk', 'Fransk', '2', '3', 'Spansk'])).toEqual({
            order: ['2', '3', 'Fransk', 'Spansk', 'Tysk'], outside: [], source: 'alphabetical',
        });
        // Kun ét tal: intet at rangere på, så det står som før.
        expect(suggestOrder(['3', 'Fritaget'])).toEqual({ order: ['3', 'Fritaget'], outside: [], source: 'alphabetical' });
    });

    it('alfabetisk har intet uden for skalaen', () => {
        expect(suggestOrder(['Pige', 'Dreng'])).toEqual({ order: ['Dreng', 'Pige'], outside: [], source: 'alphabetical' });
    });
});

describe('categoryOrder: en kolonne fra Kategorisér (428)', () => {
    it('reglernes rækkefølge, med "Andet" nederst', () => {
        expect(categoryOrder(['Andet', 'Høj', 'Lav', 'Middel'], ['Lav', 'Middel', 'Høj']))
            .toEqual(['Lav', 'Middel', 'Høj', 'Andet']);
    });

    it('går forud for ordlisten', () => {
        // Læreren skrev "Stærk" før "Svag": det er hendes rækkefølge, ikke ordlistens.
        expect(suggestOrder(['Svag', 'Stærk'], { categories: ['Stærk', 'Svag'] }))
            .toEqual({ order: ['Stærk', 'Svag'], outside: [], source: 'categories' });
        expect(suggestOrder(['Lukas', 'Bølge 2', 'Bølge 1'], { categories: ['Bølge 2', 'Bølge 1'] }))
            .toEqual({ order: ['Bølge 2', 'Bølge 1'], outside: ['Lukas'], source: 'categories' });
    });

    it('en kategori, ingen elev har længere, kommer ikke med, og andre værdier står alfabetisk nederst', () => {
        expect(categoryOrder(['Høj', 'Ukendt', 'Andet'], ['Lav', 'Middel', 'Høj']))
            .toEqual(['Høj', 'Andet', 'Ukendt']);
    });

    it('stavemåden er elevernes, og samme navn tæller én gang', () => {
        expect(categoryOrder(['lav', 'HØJ'], ['Lav', 'Høj', 'lav'])).toEqual(['lav', 'HØJ']);
    });

    it('ingen kategori i kolonnen (fx overskrevet siden): intet forslag herfra', () => {
        expect(categoryOrder(['Dreng', 'Pige'], ['Lav', 'Høj'])).toBeNull();
        expect(categoryOrder(['Dreng', 'Pige'], [])).toBeNull();
        expect(categoryOrder(['Dreng', 'Pige'], 'Lav')).toBeNull();
        expect(suggestOrder(['Lav', 'Høj'], { categories: ['Dreng'] }).source).toBe('scale');
    });
});

describe('scaleNotes: noterne om en kolonnes skala (428, 430)', () => {
    it('læser altid lister, også fra skrald', () => {
        const empty = { outside: [], categories: [] };
        for (const notes of [undefined, null, 'x', ['Niveau'], { Niveau: 'x' }, { Niveau: { outside: 'Andet' } }]) {
            expect(scaleNotesFor({ scaleNotes: notes }, 'Niveau')).toEqual(empty);
        }
        expect(scaleNotesFor(null, 'Niveau')).toEqual(empty);
        // En kolonne kaldt "constructor" læser ikke Object's egen funktion.
        expect(scaleNotesFor({ scaleNotes: {} }, 'constructor')).toEqual(empty);
    });

    it('én værdi én gang, uden tomme', () => {
        const cls = { scaleNotes: { Niveau: { outside: ['Andet', ' andet ', '', null, 'Ved ikke'] } } };
        expect(scaleNotesFor(cls, 'Niveau').outside).toEqual(['Andet', 'Ved ikke']);
    });

    it('setScaleNote sætter og fjerner, og efterlader ingen tomme poster', () => {
        const cls = {};
        setScaleNote(cls, 'Niveau', 'outside', []);
        expect(cls).toEqual({});
        setScaleNote(cls, 'Niveau', 'outside', ['Andet']);
        setScaleNote(cls, 'Niveau', 'categories', ['Lav', 'Høj']);
        expect(cls.scaleNotes).toEqual({ Niveau: { outside: ['Andet'], categories: ['Lav', 'Høj'] } });
        setScaleNote(cls, 'Niveau', 'outside', []);
        expect(cls.scaleNotes).toEqual({ Niveau: { categories: ['Lav', 'Høj'] } });
        setScaleNote(cls, 'Niveau', 'categories', null);
        expect(cls.scaleNotes).toEqual({});
    });

    it('"Fortryd" efter "Fjern rangering" lægger også værdierne uden for skalaen tilbage', () => {
        const cls = { filename: 'a.json', columns: ['Navn', 'Niveau'], columnOrders: {} };
        expect(restoreRemovedRanking(cls, 'a.json', 'Niveau', ['Lav', 'Høj'], ['Andet'])).toBe('restored');
        expect(cls.columnOrders.Niveau).toEqual(['Lav', 'Høj']);
        expect(scaleNotesFor(cls, 'Niveau').outside).toEqual(['Andet']);
    });

    it('følger kolonnen ved omdøbning og forsvinder med den ved sletning', () => {
        const cls = {
            columns: ['Navn', 'Niveau'],
            data: [{ _rowId: 'r1', Navn: 'Anna', Niveau: 'Lav' }, { _rowId: 'r2', Navn: 'Bo', Niveau: 'Andet' }],
            rules: [], matrixRules: [], columnOrders: { Niveau: ['Lav', 'Høj'] },
            scaleNotes: { Niveau: { outside: ['Andet'] } },
        };
        const ui = { displayColumn: 'Navn', idColumn: '_rowId', sortState: { col: null, dir: 'asc' } };
        renameColumn(cls, ui, 'Niveau', 'Fagligt niveau');
        expect(cls.scaleNotes).toEqual({ 'Fagligt niveau': { outside: ['Andet'] } });
        deleteColumn(cls, ui, 'Fagligt niveau');
        expect(cls.scaleNotes).toEqual({});
    });

    it('et felt med forkert form bliver et tomt opslag, når klassen læses', () => {
        const cls = { scaleNotes: ['Andet'] };
        tidyClassFields(cls);
        expect(cls.scaleNotes).toEqual({});
    });
});

describe('scaleNotes gemmes og kommer med i backuppen (430)', () => {
    const ROWS = [{ Navn: 'Anna', Niveau: 'Lav', _rowId: 'r1' }, { Navn: 'Bo', Niveau: 'Andet', _rowId: 'r2' }];
    const base = { data: ROWS, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: { Niveau: ['Lav', 'Høj'] } };
    const notes = { Niveau: { outside: ['Andet'], categories: ['Lav', 'Høj'] } };

    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        classStore._seenModified.clear();
        classStore._seenContent.clear();
        window.notifyError = () => {};
        localStorage.setItem('grupdk_classes', JSON.stringify([{
            filename: '3a.csv', name: '3a', last_modified: '2026-12-04T10:00:00.000Z', content: { data: ROWS },
        }]));
        classStore._invalidateClassesCache();
    });

    it('updateClass gemmer feltet, og en vej, der ikke sender det, sletter det ikke', () => {
        classStore.updateClass('3a.csv', { ...base, scaleNotes: notes });
        expect(classStore.getClass('3a.csv').content.scaleNotes).toEqual(notes);
        classStore.updateClass('3a.csv', { ...base, topics: ['Klima'] });
        expect(classStore.getClass('3a.csv').content.scaleNotes).toEqual(notes);
        // Et tomt opslag er lærerens valg og skrives.
        classStore.updateClass('3a.csv', { ...base, scaleNotes: {} });
        expect(classStore.getClass('3a.csv').content.scaleNotes).toEqual({});
    });

    it('en backup bærer noterne tilbage', async () => {
        classStore.updateClass('3a.csv', { ...base, scaleNotes: notes });
        const file = JSON.parse(JSON.stringify((await exportClasses(['3a.csv'])).data));
        localStorage.clear();
        classStore._invalidateClassesCache();
        const res = await restoreBackup(file, { collisionMode: 'overwrite' });
        expect(res.written).toBe(1);
        expect(classStore.getClass(res.writtenFilenames[0]).content.scaleNotes).toEqual(notes);
    });

    it('en backup med noter i forkert form gendannes uden dem, ikke afvist', async () => {
        const file = [{ filename: '3b.csv', name: '3b', content: { ...base, scaleNotes: 'Andet' } }];
        localStorage.clear();
        classStore._invalidateClassesCache();
        const res = await restoreBackup(file, { collisionMode: 'overwrite' });
        expect(res.written).toBe(1);
        expect(classStore.getClass(res.writtenFilenames[0]).content.scaleNotes).toEqual({});
    });
});

describe('motorens note om værdier uden for rækkefølgen (430)', () => {
    // 6 elever: Lav, Middel, Høj og "Andet", som læreren har sat uden for skalaen.
    const data = ['Lav', 'Middel', 'Høj', 'Andet', 'Lav', 'Andet']
        .map((v, i) => ({ _rowId: `r${i + 1}`, Navn: `Elev${i + 1}`, Niveau: v }));
    const makeClass = (extra = {}) => ({
        data: data.map(r => ({ ...r })),
        columnOrders: { Niveau: ['Lav', 'Middel', 'Høj'] },
        rules: [{ type: 'minimizediff', column: 'Niveau' }],
        settings: { groupTarget: 2, groupMod: '+' },
        ...extra,
    });
    const noteOf = (input) => check(input).messages.find(m => m.code === 'unranked-values');

    it('vises ikke, når alle eleverne i den har en værdi uden for skalaen', () => {
        const input = buildEngineInput({ cls: makeClass({ scaleNotes: { Niveau: { outside: ['andet'] } } }), isMatrix: false, groupMode: 'size', viewGroups: [] });
        // Motoren sender stadig kun trinene, og "Andet" er stadig en tom celle.
        expect(input.columnOrders.Niveau).toEqual(['Lav', 'Middel', 'Høj']);
        const note = noteOf(input);
        expect(note).toBeTruthy();
        expect(onlyOutsideScale(note, input, outsideScaleOf.get(input))).toBe(true);
        expect(coveredByRecipeHint(note, input, [])).toBe(true);
    });

    it('vises, når værdien ikke er sat uden for skalaen (en ny værdi)', () => {
        const input = buildEngineInput({ cls: makeClass(), isMatrix: false, groupMode: 'size', viewGroups: [] });
        const note = noteOf(input);
        expect(note).toBeTruthy();
        expect(coveredByRecipeHint(note, input, [])).toBe(false);
    });

    it('vises, når blot én elev har en anden værdi uden for rækkefølgen', () => {
        const cls = makeClass({ scaleNotes: { Niveau: { outside: ['Andet'] } } });
        cls.data[0].Niveau = 'Ukendt';
        const input = buildEngineInput({ cls, isMatrix: false, groupMode: 'size', viewGroups: [] });
        const note = noteOf(input);
        expect(note.students).toHaveLength(3);
        expect(coveredByRecipeHint(note, input, [])).toBe(false);
    });

    it('en ny værdi taget ud af skalaen giver et nyt aftryk, selvom rækkefølgen er den samme', () => {
        // Rækkefølgen er Lav, Middel, Høj før og efter: "Andet" stod aldrig i
        // den. Uden noterne i aftrykket blev tjekket ikke sendt igen, og
        // motorens note om "Andet" blev stående (checkKey og inputFingerprint).
        const before = buildEngineInput({ cls: makeClass(), isMatrix: false, groupMode: 'size', viewGroups: [] });
        const after = buildEngineInput({ cls: makeClass({ scaleNotes: { Niveau: { outside: ['Andet'] } } }), isMatrix: false, groupMode: 'size', viewGroups: [] });
        expect(JSON.stringify(after)).toBe(JSON.stringify(before));
        expect(outsideScalePlain(before)).toBeNull();
        expect(outsideScalePlain(after)).toEqual({ Niveau: ['andet'] });
        expect(inputFingerprint(after)).not.toBe(inputFingerprint(before));
        // Uden noter er aftrykket præcis som før (gemte kørsler passer stadig).
        expect(JSON.parse(inputFingerprint(before))).not.toHaveProperty('outsideScale');
        expect(outsideScalePlain(null)).toBeNull();
        expect(outsideScalePlain({})).toBeNull();
    });

    it('rører kun motorens note om rækkefølgen', () => {
        const byCol = { Niveau: new Set(['andet']) };
        const input = { rules: [{ column: 'Niveau' }], students: [{ _rowId: 'r1', Niveau: 'Andet' }] };
        expect(onlyOutsideScale({ code: 'non-numeric-cells', rule: 0, column: 'Niveau', students: ['r1'] }, input, byCol)).toBe(false);
        expect(onlyOutsideScale({ code: 'unranked-values', rule: 0, column: 'Niveau', students: ['r1'] }, input, byCol)).toBe(true);
        expect(onlyOutsideScale({ code: 'unranked-values', rule: 0, column: 'Niveau', students: ['r1'] }, input, undefined)).toBe(false);
        // Uden elever i beskeden: afgøres på værdierne.
        expect(onlyOutsideScale({ code: 'unranked-values', rule: 0, column: 'Niveau', students: [], values: ['Andet'] }, input, byCol)).toBe(true);
        expect(onlyOutsideScale({ code: 'unranked-values', rule: 0, column: 'Niveau', students: [], values: [] }, input, byCol)).toBe(false);
    });
});
