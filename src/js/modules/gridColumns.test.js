import { describe, it, expect } from 'vitest';
import { pickColumns } from './gridColumns.js';

// Bredden, hvor der lige er plads til `fit` kolonner (280 px og 36 px mellemrum)
const widthFor = fit => fit * 316 - 36;
const rows = (count, columns) => Math.ceil(count / columns);

describe('pickColumns: kolonner i gruppenettet', () => {
    it('25 grupper på en bærbar står i 4 kolonner, ikke 2 (638.)', () => {
        expect(pickColumns(1302, 25)).toBe(4);
    });

    it.each([[10, 4], [13, 4], [14, 4], [22, 4], [26, 4]])(
        '%i grupper med plads til 4 bliver ikke til en lang side', (count, columns) => {
            expect(pickColumns(widthFor(4), count)).toBe(columns);
        });

    it.each([[4, 5, 3], [4, 6, 3], [4, 7, 4], [4, 8, 4], [4, 9, 3], [4, 17, 3], [5, 9, 3], [5, 8, 4], [6, 16, 4]])(
        'plads til %i og %i grupper: %i kolonner som før', (fit, count, columns) => {
            expect(pickColumns(widthFor(fit), count)).toBe(columns);
        });

    it('færre kolonner koster aldrig mere end én række', () => {
        for (let fit = 1; fit <= 8; fit++) {
            for (let count = 1; count <= 80; count++) {
                const columns = pickColumns(widthFor(fit), count);
                const most = Math.min(fit, count);
                expect(columns).toBeGreaterThanOrEqual(1);
                expect(columns).toBeLessThanOrEqual(most);
                expect(rows(count, columns), `${count} grupper, plads til ${fit}`)
                    .toBeLessThanOrEqual(rows(count, most) + 1);
            }
        }
    });

    it('én gruppe eller en meget smal side giver én kolonne', () => {
        expect(pickColumns(1302, 1)).toBe(1);
        expect(pickColumns(1302, 0)).toBe(1);
        expect(pickColumns(200, 12)).toBe(1);
    });
});
