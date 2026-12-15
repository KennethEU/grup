import { describe, it, expect } from 'vitest';
import { topicsFollowSplit } from './topics.js';

// 413.: følger emnerne Opdel, tier beskederne om "lige mange grupper pr. emne".
describe('topicsFollowSplit (413.)', () => {
    const data = [{ Emne: 'Klima' }, { Emne: ' energi ' }, { Emne: '' }];
    const opdel = [{ type: 'aggregate', column: 'Emne' }];
    it('ja, når et emne står som værdi i en Opdel-kolonne (uden hensyn til store/små bogstaver)', () => {
        expect(topicsFollowSplit({ topics: ['Energi', 'Sport'], rules: opdel, data })).toBe(true);
    });
    it('nej uden Opdel, uden emner eller uden fælles værdi', () => {
        expect(topicsFollowSplit({ topics: ['Klima'], rules: [{ type: 'distribute', column: 'Emne' }], data })).toBe(false);
        expect(topicsFollowSplit({ topics: [], rules: opdel, data })).toBe(false);
        expect(topicsFollowSplit({ topics: ['Sport'], rules: opdel, data })).toBe(false);
        expect(topicsFollowSplit(null)).toBe(false);
    });
});
