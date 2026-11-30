// page.js: siden gøres klar, og knappernes navne står ét sted.
import { describe, it, expect } from 'vitest';
import { preparePage, UI_NAMES } from './page.js';

describe('preparePage', () => {
    it('sætter Rolig-temaet og klassen grup på <html>', () => {
        preparePage();
        expect(document.documentElement.classList.contains('grup')).toBe(true);
        expect(document.documentElement.getAttribute('data-theme')).toBe('rolig');
    });
});

describe('UI_NAMES', () => {
    it('nævner knapperne, som de står på skærmen', () => {
        expect(UI_NAMES.generate).toBe('Dan grupper');
        expect(UI_NAMES.generateMatrix).toBe('Dan matrixgrupper');
    });
});
