// news.test.js: Nyheder er kun nye funktioner (Kenneth 7/12 2026).
import { describe, it, expect } from 'vitest';
import { NEWS } from './news.js';

describe('NEWS', () => {
    it('har kun nye funktioner', () => {
        expect(NEWS.filter(n => n.type !== 'feature')).toEqual([]);
    });

    it('står med den nyeste først, og hver nyhed har dato, titel og tekst', () => {
        for (const [i, n] of NEWS.entries()) {
            expect(n.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
            expect(n.title.trim()).not.toBe('');
            expect(n.body.trim()).not.toBe('');
            if (i > 0) expect(n.date <= NEWS[i - 1].date).toBe(true);
        }
    });

    it('har kun de vigtigste funktioner fra før august 2026', () => {
        const older = NEWS.filter(n => n.date < '2026-08-01');
        expect(older.length).toBeLessThanOrEqual(6);
    });
});
