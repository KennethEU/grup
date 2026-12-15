import { describe, it, expect, vi, beforeEach } from 'vitest';

// Et opdigtet emnekort i stedet for lageret.
let topics = {};
vi.mock('./storage.js', () => ({
    getTopic: (name, prefix) => topics[`${prefix}${name}`] || null,
}));

import { groupTopic } from './groupTopic.js';
import { reactive, computed } from 'vue';

describe('groupTopic (kritisk gennemgang 2.23)', () => {
    beforeEach(() => { topics = {}; });

    it('emnekortet først, gruppens felt som reserve, trimmet', () => {
        topics = { 'S_Group 1': ' Klima ' };
        expect(groupTopic({ name: 'Group 1', topic: 'Andet' }, 'S_')).toBe('Klima');
        expect(groupTopic({ name: 'Group 2', topic: '  Energi ' }, 'S_')).toBe('Energi');
        expect(groupTopic({ name: 'Group 3', topic: null }, 'S_')).toBe('');
        expect(groupTopic(null, 'S_')).toBe('');
    });

    it('pladsholderne MATRIX og M_ er intet emne, også i kortet', () => {
        topics = { 'M_Group 1': 'MATRIX' };
        expect(groupTopic({ name: 'Group 1', topic: 'Klima' }, 'M_')).toBe('Klima');
        expect(groupTopic({ name: 'Group 2', topic: 'M_' }, 'M_')).toBe('');
    });

    it('et tal er tekst, et objekt er intet emne', () => {
        expect(groupTopic({ name: 'Group 1', topic: 7 }, 'S_')).toBe('7');
        expect(groupTopic({ name: 'Group 1', topic: { a: 1 } }, 'S_')).toBe('');
    });

    it('en computed ser et nyt emne, også når kortet allerede har et', () => {
        topics = { 'S_Group 1': 'Klima' };
        const g = reactive({ name: 'Group 1', topic: 'Klima' });
        const shown = computed(() => groupTopic(g, 'S_'));
        expect(shown.value).toBe('Klima');
        // Sådan skifter appen et emne: kortet først, så gruppens felt.
        topics = { 'S_Group 1': 'Energi' };
        g.topic = 'Energi';
        expect(shown.value).toBe('Energi');
    });
});
