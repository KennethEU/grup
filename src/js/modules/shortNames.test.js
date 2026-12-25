import { describe, it, expect } from 'vitest';
import { splitName, shortNames, fillShortNames, pickShortNameSource, pickShortNameInput, shortNameInputFrom, previewShortNames, nameTypedAsShort } from './shortNames.js';

describe('splitName', () => {
    it('første og sidste ord', () => {
        expect(splitName('Mads Peter Lund')).toEqual({ first: 'Mads', last: 'Lund' });
        expect(splitName('  Bo  ')).toEqual({ first: 'Bo', last: '' });
        expect(splitName('')).toEqual({ first: '', last: '' });
    });
    it('Efternavn, Fornavn', () => {
        expect(splitName('Due Hansen, Anne Sofie')).toEqual({ first: 'Anne', last: 'Hansen' });
        expect(splitName('Lund, Mads')).toEqual({ first: 'Mads', last: 'Lund' });
    });
    it('bindestregen holder sammen', () => {
        expect(splitName('Anne-Marie Hansen').first).toBe('Anne-Marie');
    });
});

describe('shortNames', () => {
    it('kun fornavnet, når det er alene i klassen', () => {
        expect(shortNames(['Mads Peter Lund', 'Bo Berg'])).toEqual(['Mads', 'Bo']);
    });
    it('ens fornavne får efternavnets første bogstav', () => {
        expect(shortNames(['Emil Hansen', 'Emil Jensen', 'Bo Berg'])).toEqual(['Emil H.', 'Emil J.', 'Bo']);
    });
    it('flere bogstaver, til de kan skilles ad, lige mange for alle', () => {
        expect(shortNames(['Emil Hansen', 'Emil Holm', 'Emil Jensen'])).toEqual(['Emil Ha.', 'Emil Ho.', 'Emil Je.']);
    });
    it('hele efternavnet uden punktum, når det er kort nok', () => {
        expect(shortNames(['Emil Ho', 'Emil Holm'])).toEqual(['Emil Ho', 'Emil Hol.']);
    });
    it('store og små bogstaver og Efternavn, Fornavn tæller som ens fornavn', () => {
        expect(shortNames(['emil Hansen', 'Jensen, Emil'])).toEqual(['emil H.', 'Emil J.']);
    });
    it('to med helt samme navn, og én uden efternavn', () => {
        expect(shortNames(['Emil Hansen', 'Emil Hansen', 'Emil'])).toEqual(['Emil H.', 'Emil H.', 'Emil']);
    });
    it('en tilføjelse sidst i cellen er ikke efternavnet', () => {
        expect(shortNames(['Emil Hansen (fraværende)', 'Emil Holm'])).toEqual(['Emil Ha.', 'Emil Ho.']);
        expect(splitName('Bo (2.b)')).toEqual({ first: 'Bo', last: '' });
        expect(splitName('Hansen (x), Emil').last).toBe('Hansen');
    });
    it('bogstaverne ender ikke på en bindestreg', () => {
        expect(shortNames(['Emil Holm-Hansen', 'Emil Holm'])).toEqual(['Emil Holm-H.', 'Emil Holm']);
        expect(shortNames(['Emil Holm-I', 'Emil Holm'])).toEqual(['Emil Holm-I', 'Emil Holm']);
    });
    it('tomme navne bliver tomme', () => {
        expect(shortNames(['', 'Bo Berg'])).toEqual(['', 'Bo']);
    });
});

describe('fillShortNames', () => {
    it('fylder kun tomme celler og lader lærerens rettelse stå', () => {
        const rows = [
            { Navn: 'Anne Marie Hansen', 'Kort navn': 'Anne Marie' },
            { Navn: 'Mads Peter Lund' },
            { Navn: 'Emil Holm', 'Kort navn': '' },
            { Navn: 'Emil Jensen' },
        ];
        expect(fillShortNames(rows, 'Navn', 'Kort navn')).toBe(3);
        expect(rows.map(r => r['Kort navn'])).toEqual(['Anne Marie', 'Mads', 'Emil H.', 'Emil J.']);
        expect(fillShortNames(rows, 'Navn', 'Kort navn')).toBe(0);
    });
});

describe('pickShortNameSource', () => {
    const rows = [
        { ID: '17', Elevnavne: 'Bo Berg', Køn: 'd', Navn: 'Bo Berg' },
        { ID: '18', Elevnavne: 'Sara Lund', Køn: 'p', Navn: 'Sara Lund' },
        { ID: '19', Elevnavne: 'Emil Holm', Køn: 'd', Navn: 'Emil Holm' },
    ];
    it('kolonnen under Vis:, uanset navnet, når den ligner navne', () => {
        expect(pickShortNameSource(['ID', 'Elevnavne', 'Køn', 'Navn'], rows, 'Elevnavne')).toBe('Elevnavne');
    });
    it('ikke et ID-felt eller Køn: så Navn-kolonnen', () => {
        expect(pickShortNameSource(['ID', 'Elevnavne', 'Køn', 'Navn'], rows, 'ID')).toBe('Navn');
        expect(pickShortNameSource(['ID', 'Elevnavne', 'Køn', 'Navn'], rows, 'Køn')).toBe('Navn');
    });
    it('uden en Navn-kolonne: den første, der ligner navne', () => {
        expect(pickShortNameSource(['ID', 'Køn', 'Elevnavne'], rows, 'ID')).toBe('Elevnavne');
    });
    it('ingen kolonne ligner navne', () => {
        expect(pickShortNameSource(['ID', 'Køn'], rows, 'ID')).toBeUndefined();
    });
});

describe('pickShortNameInput: Fornavn og Efternavn i hver sin kolonne', () => {
    const rows = [
        { Nr: '1', Fornavn: 'Emil', Efternavn: 'Hansen' },
        { Nr: '2', Fornavn: 'Emil Peter', Efternavn: 'Holm Jensen' },
        { Nr: '3', Fornavn: 'Sara', Efternavn: '' },
        { Nr: '4', Fornavn: '', Efternavn: 'Lund' },
    ];
    it('bruger begge kolonner, når Vis: står på Fornavn', () => {
        const input = pickShortNameInput(['Nr', 'Fornavn', 'Efternavn'], rows, 'Fornavn');
        expect(input.after).toBe('Efternavn');
        const copy = rows.map(r => ({ ...r }));
        expect(fillShortNames(copy, input.source, 'Kort navn')).toBe(4);
        expect(copy.map(r => r['Kort navn'])).toEqual(['Emil H.', 'Emil J.', 'Sara', 'Lund']);
    });
    it('også når Vis: står på et ID-felt', () => {
        expect(pickShortNameInput(['Nr', 'Fornavn', 'Efternavn'], rows, 'Nr').after).toBe('Efternavn');
    });
    it('en kolonne med fulde navne under Vis: går forud', () => {
        const full = rows.map((r, i) => ({ ...r, Navn: ['Bo Berg', 'Ida Dahl', 'Sara Ali', 'Mia Lund'][i] }));
        expect(pickShortNameInput(['Navn', 'Fornavn', 'Efternavn'], full, 'Navn')).toMatchObject({ source: 'Navn', after: 'Navn' });
    });
    it('kun én navnekolonne: som før', () => {
        expect(pickShortNameInput(['Nr', 'Fornavn'], rows, 'Nr')).toMatchObject({ source: 'Fornavn' });
        expect(pickShortNameInput(['Nr'], rows, 'Nr')).toBeNull();
    });
});

describe('shortNameInputFrom og previewShortNames: lærerens eget valg', () => {
    const rows = [
        { ID: '1', Fornavn: 'Emil', Efter: 'Hansen', 'Kort navn': '' },
        { ID: '2', Fornavn: 'Emil', Efter: 'Jensen', 'Kort navn': 'Emil Jens' },
        { ID: '3', Fornavn: 'Sara', Efter: 'Lund', 'Kort navn': '' },
    ];
    const cols = ['ID', 'Fornavn', 'Efter'];
    it('to kolonner, også når efternavnet hedder noget andet', () => {
        const input = shortNameInputFrom(cols, 'Fornavn', 'Efter');
        expect(input.after).toBe('Efter');
        expect(previewShortNames(rows, input, 'Kort navn')).toEqual([
            { full: 'Emil Hansen', short: 'Emil H.', kept: false },
            { full: 'Emil Jensen', short: 'Emil Jens', kept: true },
            { full: 'Sara Lund', short: 'Sara', kept: false },
        ]);
    });
    it('samme kolonne eller tom: hele navnet i én kolonne', () => {
        expect(shortNameInputFrom(cols, 'Fornavn', 'Fornavn')).toMatchObject({ last: '', source: 'Fornavn' });
        expect(shortNameInputFrom(cols, 'Fornavn', '')).toMatchObject({ last: '', after: 'Fornavn' });
        expect(shortNameInputFrom(cols, 'Findes ikke', '')).toBeNull();
    });
    it('læreren kan vælge et ID-felt, og forhåndsvisningen viser det', () => {
        expect(previewShortNames(rows, shortNameInputFrom(cols, 'ID', ''), 'Nyt', 2))
            .toEqual([{ full: '1', short: '1', kept: false }, { full: '2', short: '2', kept: false }]);
    });
});

describe('forfra', () => {
    it('overwrite skriver også de udfyldte celler om', () => {
        const rows = [{ Navn: 'Emil Hansen', K: '101' }, { Navn: 'Sara Lund', K: 'Sara' }];
        expect(fillShortNames(rows, 'Navn', 'K', { overwrite: true })).toBe(1);
        expect(rows.map(r => r.K)).toEqual(['Emil', 'Sara']);
        const prev = previewShortNames([{ Navn: 'Bo Berg', K: 'x' }], shortNameInputFrom(['Navn'], 'Navn', ''), 'K', 6, { overwrite: true });
        expect(prev).toEqual([{ full: 'Bo Berg', short: 'Bo', kept: false }]);
    });
});

// 624. gennemsyn: skrevet ind med "+ Elev", mens "Vis:" stod på "Kort navn",
// har eleven kun sit navn dér. "Lav dem forfra" tømte cellen, og navnet var væk.
describe('en elev, der kun har et kort navn', () => {
    it('overwrite sletter ikke elevens eneste navn', () => {
        const rows = [{ Navn: 'Emil Hansen', K: 'E' }, { Navn: '', K: 'Theo Sen' }];
        expect(fillShortNames(rows, 'Navn', 'K', { overwrite: true })).toBe(1);
        expect(rows.map(r => r.K)).toEqual(['Emil', 'Theo Sen']);
    });

    // 626. gennemsyn: en celle med kun et nul-bredt tegn ligner et navn, men er
    // det ikke, og "Lav dem forfra" tømte det korte navn.
    it('overwrite sletter ikke navnet, når Navn kun har et usynligt tegn', () => {
        const rows = [{ Navn: '\u200B', K: 'Theo' }, { Navn: 'Ida Lund', K: '' }];
        expect(fillShortNames(rows, 'Navn', 'K', { overwrite: true })).toBe(1);
        expect(rows.map(r => r.K)).toEqual(['Theo', 'Ida']);
    });

    // 625. gennemsyn: før fik begge "Emil", og kortene kunne ikke skilles ad.
    it('tæller med, når en anden med samme fornavn får et kort navn', () => {
        const rows = [{ Navn: '', K: 'Emil' }, { Navn: 'Emil Hansen', K: '' }, { Navn: 'Ida Lund', K: '' }];
        const prev = previewShortNames(rows, shortNameInputFrom(['Navn'], 'Navn', ''), 'K');
        expect(prev.map(p => p.short)).toEqual(['Emil H.', 'Ida']);
        expect(fillShortNames(rows, 'Navn', 'K')).toBe(2);
        expect(rows.map(r => r.K)).toEqual(['Emil', 'Emil H.', 'Ida']);
    });
});

// 624. (Kenneths ja 25/12 2026): et helt navn skrevet i "Kort navn" på en ny elev.
describe('nameTypedAsShort', () => {
    const COLS = ['Navn', 'Kort navn', 'Køn'];
    const klass = (name = '') => [{ Navn: name, 'Kort navn': '' }, { Navn: 'Emil Hansen', 'Kort navn': 'Emil' }, { Navn: 'Bo Berg', 'Kort navn': 'Bo' }];
    const typed = (text, rows = klass(), cols = COLS) => nameTypedAsShort(rows[0], text, rows, cols);

    it('hele navnet til Navn og et kort navn regnet for hele klassen', () => {
        expect(typed(' Theo  Sen ')).toEqual({ column: 'Navn', full: 'Theo Sen', short: 'Theo' });
        expect(typed('Emil Juul').short).toBe('Emil J.');
        expect(typed('Sen, Theo')).toEqual({ column: 'Navn', full: 'Sen, Theo', short: 'Theo' });
    });
    it('rører intet, når det kan være et rigtigt kort navn, eller navnet står der', () => {
        expect(typed('Theo')).toBeNull();
        expect(typed('Theo 2')).toBeNull();
        expect(typed('')).toBeNull();
        expect(typed('Theo Sen', klass('Theo Bak'))).toBeNull();
    });
    it('rører ikke Fornavn og Efternavn, og gætter ikke på en anden kolonne', () => {
        const split = [{ Fornavn: '', Efternavn: '', 'Kort navn': '' }, { Fornavn: 'Emil', Efternavn: 'Hansen', 'Kort navn': 'Emil' }];
        expect(typed('Theo Sen', split, ['Fornavn', 'Efternavn', 'Kort navn'])).toBeNull();
        const contact = [{ Kontaktlærer: '', 'Kort navn': '' }, { Kontaktlærer: 'Ulla Bak', 'Kort navn': 'Emil' }];
        expect(typed('Theo Sen', contact, ['Kontaktlærer', 'Kort navn'])).toBeNull();
    });
});
