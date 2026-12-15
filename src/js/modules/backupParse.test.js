// En tom eller afkortet backup-fil giver en dansk besked, ikke browserens
// engelske fejl fra JSON.parse (407. gennemsyn).
import { describe, expect, it } from 'vitest';
import { parseBackupText } from './backup.js';

describe('parseBackupText', () => {
    it('en tom fil siges som tom', () => {
        expect(parseBackupText('').error).toMatch(/^filen er tom/);
        expect(parseBackupText('  \n').error).toMatch(/^filen er tom/);
        expect(parseBackupText(undefined).error).toMatch(/^filen er tom/);
    });

    it('en afkortet fil siges som afkortet, på dansk', () => {
        const whole = JSON.stringify([{ filename: '3a.csv', data: [{ Navn: 'Bo' }] }]);
        const res = parseBackupText(whole.slice(0, whole.length - 5));
        expect(res.data).toBeUndefined();
        expect(res.error).toMatch(/afkortet/);
        expect(res.error).not.toMatch(/JSON|Unexpected|EOF/);
    });

    it('en hel fil læses uændret', () => {
        const list = [{ filename: '3a.csv', data: [{ Navn: 'Bo' }] }];
        expect(parseBackupText(JSON.stringify(list))).toEqual({ data: list });
    });
});
