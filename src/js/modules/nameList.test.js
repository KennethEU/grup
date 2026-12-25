import { describe, it, expect } from 'vitest';
import { nameSeparator, joinNames, namesText, fewNamesText, endSentence } from './nameList.js';

// Et navn med komma ("Hansen, Bo") må ikke ligne to elever i en opremsning.
describe('nameList', () => {
    it('bruger komma, når ingen navne har et komma', () => {
        expect(nameSeparator(['Anna', 'Bo'])).toBe(', ');
        expect(joinNames(['Anna', 'Bo', 'Clara'])).toBe('Anna, Bo, Clara');
        expect(namesText(['Anna', 'Bo', 'Clara'])).toBe('Anna, Bo og Clara');
    });

    it('bruger semikolon, når ét navn har et komma', () => {
        expect(joinNames(['Emil Hansen', 'Hansen, Bo', 'Ida'])).toBe('Emil Hansen; Hansen, Bo; Ida');
        expect(namesText(['Emil Hansen', 'Hansen, Bo', 'Ida'])).toBe('Emil Hansen; Hansen, Bo og Ida');
        expect(namesText(['Anna', 'Hansen, Bo'], 'eller')).toBe('Anna eller Hansen, Bo');
    });

    it('klarer tomme lister, ét navn og tomme pladser', () => {
        expect(namesText([])).toBe('');
        expect(namesText(['Hansen, Bo'])).toBe('Hansen, Bo');
        expect(namesText(['Anna', '', null, 'Bo'])).toBe('Anna og Bo');
        expect(joinNames([])).toBe('');
        expect(nameSeparator([null, undefined])).toBe(', ');
    });

    it('"eller" i stedet for "og"', () => {
        expect(namesText(['Bo', 'Sara', 'Ali'], 'eller')).toBe('Bo, Sara eller Ali');
    });
});

// Menuen under "Lav aftale" (640.).
describe('fewNamesText', () => {
    it('viser alle op til fire, ellers de første og antallet', () => {
        expect(fewNamesText(['Anna', 'Bo'])).toBe('Anna og Bo');
        expect(fewNamesText(['Anna', 'Bo', 'Eva', 'Ida'])).toBe('Anna, Bo, Eva og Ida');
        expect(fewNamesText(['Anna', 'Bo', 'Eva', 'Ida', 'Per'])).toBe('Anna, Bo, Eva og 2 andre');
        expect(fewNamesText(['Holm, Anna', 'Bo', 'Eva', 'Ida', '', 'Per'])).toBe('Holm, Anna; Bo; Eva og 2 andre');
    });
});

// Et kort navn ender tit på punktum ("Emil H."). Før stod der "Emil H.." (624.).
describe('endSentence', () => {
    it('sætter ét punktum, aldrig to', () => {
        expect(endSentence('Emil Hansen')).toBe('Emil Hansen.');
        expect(endSentence('Emil H.')).toBe('Emil H.');
    });
});
