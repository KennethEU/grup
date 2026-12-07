// Advarslen om næsten fuld lagerplads i en fane, der står åben længe.
// Før kom den kun, når siden åbnede. Nu tjekkes der også 2 sekunder efter
// et gem, én gang pr. fane, og igen, når der er ryddet op under 70 %.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    safeStorageSet, warnStoragePressureOnce, withoutPressureCheck, cancelStoragePressureCheck,
} from './classStore.js';
import { STORAGE_WARNED_KEY } from './storageKeys.js';

const LIMIT = 5 * 1024 * 1024;

/** Fyld lageret til `ratio` af grænsen med én stor værdi. */
function fillTo(ratio) {
    localStorage.removeItem('fyld');
    let used = 0;
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        used += k.length + (localStorage.getItem(k) || '').length;
    }
    localStorage.setItem('fyld', 'x'.repeat(Math.max(0, Math.round(LIMIT * ratio) - used - 4)));
}

let errors;
beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    errors = [];
    window.notifyError = (msg) => errors.push(msg);
});
afterEach(() => {
    cancelStoragePressureCheck();
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
});

describe('advarslen om næsten fuld lagerplads', () => {
    it('kommer 2 sekunder efter et gem, der bringer lageret over 80 %', () => {
        fillTo(0.81);
        expect(safeStorageSet('grupdk_x', 'a')).toBe(true);
        expect(errors).toHaveLength(0);
        vi.advanceTimersByTime(1999);
        expect(errors).toHaveLength(0);
        vi.advanceTimersByTime(1);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/Browserens lagerplads er 81 % fuld/);
        expect(sessionStorage.getItem(STORAGE_WARNED_KEY)).toBe('1');
    });

    it('kommer kun én gang pr. fane, også efter flere gem', () => {
        fillTo(0.81);
        safeStorageSet('grupdk_x', 'a');
        vi.advanceTimersByTime(2000);
        safeStorageSet('grupdk_x', 'b');
        vi.advanceTimersByTime(2000);
        fillTo(0.9);
        safeStorageSet('grupdk_x', 'c');
        vi.advanceTimersByTime(2000);
        expect(errors).toHaveLength(1);
    });

    it('slår en byge af gem sammen til ét tjek', () => {
        fillTo(0.81);
        for (let i = 0; i < 5; i++) {
            safeStorageSet('grupdk_x', String(i));
            vi.advanceTimersByTime(500);
        }
        expect(errors).toHaveLength(0);
        vi.advanceTimersByTime(1500);
        expect(errors).toHaveLength(1);
    });

    it('kan komme igen, når der er ryddet op under 70 % og fyldt op igen', () => {
        fillTo(0.81);
        safeStorageSet('grupdk_x', 'a');
        vi.advanceTimersByTime(2000);
        expect(errors).toHaveLength(1);

        // Mellem 70 og 80 %: flaget bliver stående (ingen advarsel ved at vippe).
        fillTo(0.75);
        safeStorageSet('grupdk_x', 'b');
        vi.advanceTimersByTime(2000);
        expect(sessionStorage.getItem(STORAGE_WARNED_KEY)).toBe('1');
        fillTo(0.81);
        safeStorageSet('grupdk_x', 'c');
        vi.advanceTimersByTime(2000);
        expect(errors).toHaveLength(1);

        // Under 70 %: flaget fjernes, og næste gang over 80 % advares der igen.
        fillTo(0.5);
        safeStorageSet('grupdk_x', 'd');
        vi.advanceTimersByTime(2000);
        expect(sessionStorage.getItem(STORAGE_WARNED_KEY)).toBeNull();
        fillTo(0.85);
        safeStorageSet('grupdk_x', 'e');
        vi.advanceTimersByTime(2000);
        expect(errors).toHaveLength(2);
    });

    it('et gem, der fejler på fuldt lager, giver kun beskeden om fuldt lager', () => {
        fillTo(0.9);
        sessionStorage.setItem(STORAGE_WARNED_KEY, '1');
        const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
            throw Object.assign(new Error('Full'), { name: 'QuotaExceededError' });
        });
        try {
            expect(safeStorageSet('grupdk_x', 'a')).toBe(false);
        } finally {
            spy.mockRestore();
        }
        vi.advanceTimersByTime(2000);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/lagerplads er fuld, så det seneste kunne ikke gemmes/);
    });

    it('et gem, der fejler, efter et gem, der lykkedes: kun beskeden om fuldt lager', () => {
        fillTo(0.9);
        safeStorageSet('grupdk_x', 'a');
        const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
            throw Object.assign(new Error('Full'), { name: 'QuotaExceededError' });
        });
        try {
            expect(safeStorageSet('grupdk_y', 'b')).toBe(false);
        } finally {
            spy.mockRestore();
        }
        safeStorageSet('grupdk_x', 'c');
        vi.advanceTimersByTime(2000);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/lagerplads er fuld, så det seneste kunne ikke gemmes/);
    });

    it('tier under en gendannelse, som selv siger det i kvitteringen', async () => {
        fillTo(0.81);
        await withoutPressureCheck(async () => {
            safeStorageSet('grupdk_x', 'a');
            vi.advanceTimersByTime(2000);
        });
        expect(errors).toHaveLength(0);
    });

    it('ved opstart: advarer over 80 % og ikke under', () => {
        fillTo(0.5);
        expect(warnStoragePressureOnce()).toBe(false);
        fillTo(0.85);
        expect(warnStoragePressureOnce()).toBe(true);
        expect(warnStoragePressureOnce()).toBe(false);
        expect(errors).toHaveLength(1);
    });
});
