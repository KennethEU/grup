import { describe, it, expect, beforeEach, vi } from 'vitest';

// Former i klassens egne nøgler (grupper, emner, historik), som appen ikke
// selv skriver, men som en håndrettet backup eller et rørt lager kan have
// (227. gennemsyn). Hver test var rød før rettelsen.
vi.mock('./classStore.js', () => ({
    safeStorageSet: (key, value) => { localStorage.setItem(key, value); return true; },
}));

import { state } from './state.js';
import * as storage from './storage.js';
import { tidyTopicMap } from './classShape.js';

beforeEach(() => {
    localStorage.clear();
    state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
    localStorage.setItem('grupdk_classes', JSON.stringify([{ filename: '3a.csv', name: '3a', content: {} }]));
});

describe('en session med et tal som id', () => {
    beforeEach(() => {
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ id: 5, name: 'Uge 34', date: new Date().toISOString() }]));
        localStorage.setItem('grupdk_session_5', JSON.stringify({ id: 5, groups: [{ name: 'A', members: [] }] }));
    });

    it('oprydningen ved opstart sletter hverken indholdet eller linjen', () => {
        expect(storage.cleanupOrphanedPayloads()).toBe(0);
        expect(localStorage.getItem('grupdk_session_5')).not.toBeNull();
        expect(JSON.parse(localStorage.getItem('grupdk_history_3a.csv'))).toHaveLength(1);
    });

    it('en anden klasse med samme session tæller som "bruges andetsteds"', () => {
        localStorage.setItem('grupdk_history_kopi.csv', JSON.stringify([{ id: 5, name: 'Uge 34' }]));
        expect(storage.sessionUsedElsewhere('5')).toBe(true);
        expect(storage.sessionUsedElsewhere(5)).toBe(true);
    });
});

describe('låst i de gemte grupper', () => {
    it('kun et rigtigt true låser; teksten "false" gør ikke', () => {
        localStorage.setItem('grupdk_groups_3a.csv', JSON.stringify({
            standard: [{ name: 'Group 1', members: ['r1'], locked: 'false' }, { name: 'Group 2', members: ['r2'], locked: true }],
        }));
        const saved = storage.loadGroupsFromStorage();
        expect(saved.standard.map(g => g.locked)).toEqual([false, true]);
    });
});

describe('emnekort med et emne, der ikke er tekst', () => {
    it('tidyTopicMap: tal bliver tekst; et objekt som emne eller en liste er ulæseligt', () => {
        expect(tidyTopicMap({ 'S_Group 1': 5, 'S_Group 2': 'Klima', 'S_Group 4': null }))
            .toEqual({ 'S_Group 1': '5', 'S_Group 2': 'Klima', 'S_Group 4': null });
        expect(tidyTopicMap({ 'S_Group 1': 5, 'S_Group 3': { a: 1 } })).toBeNull();
        expect(tidyTopicMap(['a'])).toBeNull();
        expect(tidyTopicMap('abc')).toBeNull();
    });

    it('emnerne kan læses og gemmes igen', () => {
        localStorage.setItem('grupdk_topics_3a.csv', JSON.stringify({ 'S_Group 1': 5, 'S_Group 2': 'Klima' }));
        expect(storage.getTopic('Group 1', 'S_')).toBe('5');
        expect(storage.saveTopic('Group 3', 'Energi', 'S_')).toBe(true);
        expect(JSON.parse(localStorage.getItem('grupdk_topics_3a.csv')))
            .toEqual({ 'S_Group 1': '5', 'S_Group 2': 'Klima', 'S_Group 3': 'Energi' });
    });

    it('backuppen tager emnerne med, og gendannelsen skriver dem', () => {
        localStorage.setItem('grupdk_topics_3a.csv', JSON.stringify({ 'S_Group 1': 5 }));
        const extras = storage.readClassExtras('3a.csv');
        expect(extras.failed).toEqual([]);
        expect(extras.groupTopics).toEqual({ 'S_Group 1': '5' });
        const res = storage.writeClassExtras('3b.csv', { groupTopics: { 'S_Group 1': 7 } });
        expect(res.failed).toEqual([]);
        expect(JSON.parse(localStorage.getItem('grupdk_topics_3b.csv'))).toEqual({ 'S_Group 1': '7' });
    });

    it('et kort, der er en liste, er stadig ulæseligt og røres ikke', () => {
        localStorage.setItem('grupdk_topics_3a.csv', JSON.stringify(['a']));
        expect(storage.saveTopic('Group 1', 'X', 'S_')).toBe(false);
        expect(localStorage.getItem('grupdk_topics_3a.csv')).toBe('["a"]');
    });
});
