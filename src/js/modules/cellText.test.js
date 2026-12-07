// cellTextOf(): teksten i en celle i elevlisten, når der er kommet formatering
// ind i den (Ctrl+B, eller tekst trukket ind som HTML). Se cells.js.
import { describe, it, expect } from 'vitest';
import { cellTextOf } from './cells.js';

function cellWith(html) {
    const td = document.createElement('td');
    td.innerHTML = html;
    return td;
}

describe('cellTextOf', () => {
    it('fed tekst er bare teksten', () => {
        expect(cellTextOf(cellWith('<b>Anna</b>'))).toBe('Anna');
    });

    it('to afsnit bliver to ord med mellemrum, ikke ét ord', () => {
        expect(cellTextOf(cellWith('<div>Carl</div><div>Dan</div>'))).toBe('Carl Dan');
    });

    it('en lille tabel fra et regneark bliver ord med mellemrum', () => {
        const html = '<table>\n <tbody><tr>\n  <td>Anna</td>\n  <td>Bo</td>\n </tr></tbody></table>';
        expect(cellTextOf(cellWith(html))).toBe('Anna Bo');
    });

    it('linjeskift bliver et mellemrum', () => {
        expect(cellTextOf(cellWith('Anna<br>Bo'))).toBe('Anna Bo');
    });

    it('fed midt i et ord limer ikke noget sammen', () => {
        expect(cellTextOf(cellWith('Ma<b>ri</b>e'))).toBe('Marie');
    });

    it('teksten i en <style> kommer ikke med', () => {
        expect(cellTextOf(cellWith('<style>td { color: red }</style><span>Anna</span>'))).toBe('Anna');
    });

    it('formatering med store bogstaver gemmes ikke som store bogstaver', () => {
        expect(cellTextOf(cellWith('<span style="text-transform: uppercase">Anna</span>'))).toBe('Anna');
    });

    it('en tom celle med kun et linjeskift er tom', () => {
        expect(cellTextOf(cellWith('<br>'))).toBe('');
    });
});
