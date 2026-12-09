import { describe, it, expect } from 'vitest';
import { nameSeparator, joinNames, namesText } from './nameList.js';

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
