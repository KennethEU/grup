// Forslag 255 (Kenneth 8/12 2026): dagens fraværende tæller med i
// stamgruppens fulde størrelse, når matrixen dannes.
import { describe, it, expect } from 'vitest';
import { homeGroupAbsentCounts, matrixSourceById } from './matrix.js';

describe('homeGroupAbsentCounts', () => {
    it('tæller fraværende, der står i stamgruppen (fluebenet i elevlisten)', () => {
        const groups = [{ members: ['a', 'b'] }, { members: [{ id: 'c' }, 'd'] }];
        expect(homeGroupAbsentCounts(groups, new Set(['b', 'c']))).toEqual([1, 1]);
    });

    it('tæller de huskede fra papirkurven, mens de er fraværende', () => {
        const groups = [{ members: ['a'], absentIds: ['b'] }, { members: ['c'] }];
        expect(homeGroupAbsentCounts(groups, new Set(['b']))).toEqual([1, 0]);
        // Kommet igen: tæller ikke længere.
        expect(homeGroupAbsentCounts(groups, new Set())).toEqual([0, 0]);
    });

    it('en husket elev, der står i en stamgruppe nu, tæller ikke', () => {
        const groups = [{ members: ['a'], absentIds: ['b'] }, { members: ['c', 'b'] }];
        // b er fraværende igen, men står i gruppe 2: den tæller dér, ikke i gruppe 1.
        expect(homeGroupAbsentCounts(groups, new Set(['b']))).toEqual([0, 1]);
    });

    it('samme elev tæller kun én gang', () => {
        const groups = [{ members: [], absentIds: ['b'] }, { members: [], absentIds: ['b'] }];
        expect(homeGroupAbsentCounts(groups, new Set(['b']))).toEqual([1, 0]);
    });

    it('uden stamgrupper: tom liste', () => {
        expect(homeGroupAbsentCounts(null, new Set(['a']))).toEqual([]);
    });
});

describe('matrixSourceById og de huskede fraværende', () => {
    it('en elev fra papirkurven får sin stamgruppe som kilde (efternøleren)', () => {
        const groups = [{ name: 'Group 1', members: ['a'], absentIds: ['b'] }, { name: 'Group 2', members: ['c'] }];
        const map = matrixSourceById(groups, 'group');
        expect(map.get('b')).toBe(map.get('a'));
        expect(map.get('b')).not.toBe(map.get('c'));
    });

    it('står eleven i en stamgruppe nu, vinder den', () => {
        const groups = [{ name: 'Group 1', members: ['a'], absentIds: ['b'] }, { name: 'Group 2', members: ['c', 'b'] }];
        const map = matrixSourceById(groups, 'group');
        expect(map.get('b')).toBe(map.get('c'));
    });
});
