import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock classStore.js before importing storage.
// Nøglerne der skrives, samles op i `writtenKeys`: flere af testene handler om
// HVOR MANGE skrivninger en handling koster, ikke kun hvad der står bagefter.
const writtenKeys = [];
vi.mock('./classStore.js', () => ({
    safeStorageSet: (key, value) => {
        writtenKeys.push(key);
        localStorage.setItem(key, value);
        return true;
    },
}));

import { state } from './state.js';
import * as storage from './storage.js';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Storage Module Tests
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('storage', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = {
            filename: 'test-class',
            name: 'Test Class',
            data: [{ Navn: 'Anna' }, { Navn: 'Bob' }],
            columns: ['Navn'],
        };
        state.storedStandardGroups = null;
        state.storedMatrixGroups = null;
    });

    // --- Topics ---

    describe('emner', () => {
        it('saveTopic og getTopic giver det samme tilbage', () => {
            storage.saveTopic('Group 1', 'Tema A', 'S_');
            expect(storage.getTopic('Group 1', 'S_')).toBe('Tema A');
        });

        it('getTopic svarer null for et emne, der mangler', () => {
            expect(storage.getTopic('missing', 'S_')).toBeNull();
        });

        it('saveTopic med tom tekst sletter emnet', () => {
            storage.saveTopic('Group 1', 'Tema', 'S_');
            storage.saveTopic('Group 1', '', 'S_');
            expect(storage.getTopic('Group 1', 'S_')).toBeNull();
        });

        it('emnerne hører til den aktuelle klasse', () => {
            storage.saveTopic('G1', 'Tema', 'S_');
            // Læs én gang, så kortet ligger i læsecachen. Et klasseskift
            // tømmer IKKE cachen — det er nøgletjekket i getTopicMap(), der
            // holder klasserne adskilt (fundet ved en mutationstest 2026-09-24:
            // uden den her linje blev tjekket aldrig prøvet).
            expect(storage.getTopic('G1', 'S_')).toBe('Tema');

            state.currentClass.filename = 'other-class';
            expect(storage.getTopic('G1', 'S_')).toBeNull();
        });
    });

    // --- replaceTopicsForPrefix: ÉN skrivning i stedet for N ---
    //
    // Kortet er ÉN nøgle i lageret. Skrives det én gang pr. gruppe, kan den
    // fjerde skrivning blive afvist alene og efterlade kortet halvt fra i dag
    // og halvt fra i forgårs. De fire tests her låser det fast: ét kald, én
    // skrivning, udrensningen med, og det andet prefix urørt.
    describe('replaceTopicsForPrefix', () => {
        it('skriver ALLE gruppers emner i én setItem', () => {
            writtenKeys.length = 0;
            storage.replaceTopicsForPrefix('S_', [
                { name: 'Group 1', topic: 'Alpha' },
                { name: 'Group 2', topic: 'Beta' },
                { name: 'Group 3', topic: 'Gamma' },
            ]);
            expect(writtenKeys).toEqual(['grupdk_topics_test-class']);
            expect(storage.getTopic('Group 2', 'S_')).toBe('Beta');
        });

        it('rydder emner ud for grupper der ikke er med længere', () => {
            storage.saveTopic('Group 9', 'Forældet', 'S_');
            storage.replaceTopicsForPrefix('S_', [{ name: 'Group 1', topic: 'Alpha' }]);
            expect(storage.getTopic('Group 9', 'S_')).toBeNull();
            expect(storage.getTopic('Group 1', 'S_')).toBe('Alpha');
        });

        it('rører ikke det andet prefix', () => {
            storage.saveTopic('MGroup 1', 'Matrix-emne', 'M_');
            storage.replaceTopicsForPrefix('S_', [{ name: 'Group 1', topic: 'Alpha' }]);
            expect(storage.getTopic('MGroup 1', 'M_')).toBe('Matrix-emne');
        });

        it('tomme og manglende emner skrives ikke som nøgler', () => {
            storage.replaceTopicsForPrefix('S_', [
                { name: 'Group 1', topic: '   ' },
                { name: 'Group 2', topic: null },
                { name: 'Group 3' },
            ]);
            expect(storage.getTopic('Group 1', 'S_')).toBeNull();
            expect(storage.getTopic('Group 2', 'S_')).toBeNull();
            expect(storage.getTopic('Group 3', 'S_')).toBeNull();
        });
    });

    // --- Groups ---

    describe('grupper', () => {
        it('saveGroupsToStorage og loadGroupsFromStorage giver det samme tilbage', () => {
            state.storedStandardGroups = [
                { name: 'Group 1', members: ['Anna', 'Bob'] },
            ];
            state.storedMatrixGroups = [
                { name: 'MGroup 1', members: ['Anna'] },
            ];

            storage.saveGroupsToStorage();
            const loaded = storage.loadGroupsFromStorage();

            expect(loaded.standard).toHaveLength(1);
            expect(loaded.standard[0].name).toBe('Group 1');
            expect(loaded.matrix).toHaveLength(1);
        });

        // Flaget "matrixen skal dannes forfra" levede kun i hukommelsen. Efter
        // en genindlæsning stod det på false, og den gamle matrix blev vist,
        // udskrevet og gemt som om den hørte til de nye stamgrupper.
        it('husker at matrixen er forældet til næste genindlæsning', () => {
            state.storedStandardGroups = [{ name: 'Group 1', members: ['Anna'] }];
            state.storedMatrixGroups = [{ name: 'MGroup 1', members: ['Anna'] }];
            state.matrixGroupsStale = true;

            storage.saveGroupsToStorage();
            state.matrixGroupsStale = false;

            expect(storage.loadGroupsFromStorage().matrixStale).toBe(true);
        });

        it('loadGroupsFromStorage svarer null, når intet er gemt', () => {
            expect(storage.loadGroupsFromStorage()).toBeNull();
        });

        // En gruppe, der er null, eller en elevliste, der er tekst, væltede
        // selve åbningen af klassen ("Fejl ved indlæsning af klasse"). Den
        // forkerte form behandles nu som en ulæselig nøgle (121. gennemsyn).
        it('loadGroupsFromStorage svarer null på grupper uden den rigtige form', () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const key = `grupdk_groups_${state.currentClass.filename}`;
            for (const bad of [{ standard: 'abc' }, { standard: [null] },
                { standard: [{ name: 'G', members: 'x' }] }, { matrix: [{ name: 'M', members: [null] }] }]) {
                localStorage.setItem(key, JSON.stringify(bad));
                expect(storage.loadGroupsFromStorage()).toBeNull();
            }
            // Et medlem fra en gammel session ({ id, name }) er stadig i orden.
            const ok = { standard: [{ name: 'Group 1', members: ['r1', { id: 'r2', name: 'Bo' }] }], matrix: null };
            localStorage.setItem(key, JSON.stringify(ok));
            expect(storage.loadGroupsFromStorage()).toEqual(ok);
        });

        it('saveGroupsToStorage gør intet uden currentClass', () => {
            state.currentClass = null;
            storage.saveGroupsToStorage(); // should not throw
        });
    });

    // --- Last Class Index ---

    describe('lastClassIndex', () => {
        it('gemmer og henter indekset', () => {
            storage.saveLastClassIndex(3);
            expect(storage.getLastClassIndex()).toBe(3);
        });

        it('er 0, når intet er sat', () => {
            expect(storage.getLastClassIndex()).toBe(0);
        });
    });

    // --- History ---

    describe('historik', () => {
        it('saveHistory og getHistory giver det samme tilbage', () => {
            const meta = [
                { id: 'abc', date: new Date().toISOString(), name: 'Session 1', type: 'STANDARD_ONLY' },
            ];
            storage.saveHistory(meta);
            const loaded = storage.getHistory();
            expect(loaded).toHaveLength(1);
            expect(loaded[0].name).toBe('Session 1');
        });

        it('getHistory svarer en tom liste, når intet er gemt', () => {
            expect(storage.getHistory()).toEqual([]);
        });

        it('getHistory svarer en tom liste uden currentClass', () => {
            state.currentClass = null;
            expect(storage.getHistory()).toEqual([]);
        });

        // Gyldig JSON i forkert form skal behandles som ulæselig JSON: en tom
        // liste. Før fik Historik-fanen en fejl ved `[...liste]`.
        it('getHistory svarer en liste, også når lageret har gyldig JSON i forkert form', () => {
            const key = `grupdk_history_${state.currentClass.filename}`;
            for (const raw of ['{"id":"x"}', 'null', '"tekst"', '42']) {
                localStorage.setItem(key, raw);
                expect(storage.getHistory()).toEqual([]);
            }
            localStorage.setItem(key, JSON.stringify([null, { id: 'ok' }, 'r1']));
            expect(storage.getHistory()).toEqual([{ id: 'ok' }]);
        });

        it('rydder selv poster ældre end 90 dage', () => {
            const oldDate = new Date();
            oldDate.setDate(oldDate.getDate() - 91);

            const entries = [
                { id: 'old', date: oldDate.toISOString(), name: 'Old' },
                { id: 'new', date: new Date().toISOString(), name: 'New' },
            ];
            storage.saveHistory(entries);

            const result = storage.getHistory();
            expect(result).toHaveLength(1);
            expect(result[0].id).toBe('new');
        });

        it('holdes på højst 50 sessioner', () => {
            const entries = [];
            for (let i = 0; i < 55; i++) {
                const d = new Date();
                d.setMinutes(d.getMinutes() - i); // vary dates
                entries.push({
                    id: `session-${i}`,
                    date: d.toISOString(),
                    name: `Session ${i}`,
                });
            }
            storage.saveHistory(entries);

            const result = storage.getHistory();
            expect(result.length).toBeLessThanOrEqual(50);
        });
    });

    // --- Session Payloads ---

    describe('gemte sessioners data', () => {
        it('en gemt session kan hentes uændret', () => {
            const payload = {
                id: 'test-123',
                name: 'Test Session',
                groups: [{ name: 'G1', members: [] }],
            };
            storage.saveSessionPayload(payload);

            const loaded = storage.loadSessionPayload('test-123');
            expect(loaded.name).toBe('Test Session');
        });

        it('loadSessionPayload svarer null for en session, der mangler', () => {
            expect(storage.loadSessionPayload('nonexistent')).toBeNull();
        });

        it('deleteSessionPayload sletter dataene', () => {
            storage.saveSessionPayload({ id: 'del-test', name: 'X' });
            storage.deleteSessionPayload('del-test');
            expect(storage.loadSessionPayload('del-test')).toBeNull();
        });
    });

    // --- Cleanup ---
    // saveHistory auto-prunes — verify directly rather than through a wrapper.

    describe('saveHistory rydder selv op', () => {
        it('dropper poster ældre end MAX_HISTORY_AGE_DAYS', () => {
            const oldDate = new Date();
            oldDate.setDate(oldDate.getDate() - 100);

            const entries = [
                { id: 'old1', date: oldDate.toISOString(), name: 'Old1' },
                { id: 'old2', date: oldDate.toISOString(), name: 'Old2' },
                { id: 'new1', date: new Date().toISOString(), name: 'New1' },
            ];

            storage.saveHistory(entries);
            const remaining = storage.getHistory();
            expect(remaining.length).toBe(1);
            expect(remaining[0].id).toBe('new1');
        });
    });
    describe('pruneHistoryMeta loftet på antal', () => {
        it('beholder en session uden læsbar dato, når loftet er ramt (den tæller som nyeste)', () => {
            // 50 sessioner med dato + én med ulæselig dato = 51 > loftet på 50.
            // Med en NaN-sammenligning i sorteringen var rækkefølgen tilfældig,
            // og en frisk session kunne blive smidt ud.
            const entries = [];
            for (let i = 0; i < 50; i++) {
                entries.push({ id: `d${i}`, date: new Date(Date.now() - i * 60000).toISOString() });
            }
            entries.push({ id: 'ukendt', date: 'ikke en dato' });

            const { kept, dropped } = storage.pruneHistoryMeta(entries);
            expect(kept.length).toBe(50);
            expect(kept.some(e => e.id === 'ukendt')).toBe(true);
            // Den ældste med dato er den, der ryger.
            expect(dropped.map(e => e.id)).toEqual(['d49']);
        });
    });

    describe('adoptForeignGroups', () => {
        it('siger til, når beskeden handler om en klasse, der ikke er åben', () => {
            const info = vi.fn();
            window.notifyInfo = info;
            try {
                expect(storage.adoptForeignGroups('en-anden-klasse')).toBe(false);
                expect(info).toHaveBeenCalledTimes(1);
                expect(info.mock.calls[0][0]).toMatch(/ikke er åben/);
            } finally {
                delete window.notifyInfo;
            }
        });

        // 267. gennemsyn: en ny elev i den anden fane gav et id på gruppekortet.
        it('henter ikke grupper med en elev, fanen ikke kender, og siger hvorfor', () => {
            state.currentClass.data = [{ Navn: 'Anna', _rowId: 'r_a' }, { Navn: 'Bob', _rowId: 'r_b' }];
            state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r_a', 'r_b'] }];
            localStorage.setItem('grupdk_groups_test-class', JSON.stringify({
                standard: [{ name: 'Gruppe 1', members: ['r_b', 'r_ny'] }, { name: 'Gruppe 2', members: ['r_a'] }],
            }));
            const error = vi.fn();
            window.notifyError = error;
            try {
                expect(storage.adoptForeignGroups('test-class')).toBe(false);
                expect(state.storedStandardGroups).toEqual([{ name: 'Gruppe 1', members: ['r_a', 'r_b'] }]);
                expect(error).toHaveBeenCalledTimes(1);
                expect(error.mock.calls[0][0]).toMatch(/Eleverne i "Test Class" er ændret i en anden fane/);
                expect(error.mock.calls[0][1].label).toBe('Genindlæs siden');
            } finally {
                delete window.notifyError;
            }
        });
    });

    describe('elevsættet ændret i en anden fane (267. gennemsyn)', () => {
        it('groupsHaveUnknownMembers ser både stamgrupper og matrix', () => {
            const rows = [{ _rowId: 'a' }, { _rowId: 'b' }];
            expect(storage.groupsHaveUnknownMembers({ standard: [{ members: ['a', 'b'] }] }, rows)).toBe(false);
            expect(storage.groupsHaveUnknownMembers({ standard: [{ members: ['a'] }], matrix: [{ members: ['c'] }] }, rows)).toBe(true);
            expect(storage.groupsHaveUnknownMembers({ standard: [{ members: ['x'] }] }, rows)).toBe(true);
            expect(storage.groupsHaveUnknownMembers(null, rows)).toBe(false);
        });

        it('rosterSignature er uafhængig af rækkefølgen og null uden id', () => {
            expect(storage.rosterSignature([{ _rowId: 'b' }, { _rowId: 'a' }]))
                .toBe(storage.rosterSignature([{ _rowId: 'a' }, { _rowId: 'b' }]));
            expect(storage.rosterSignature([{ _rowId: 'a' }, { Navn: 'Uden id' }])).toBeNull();
            expect(storage.rosterSignature(undefined)).toBeNull();
        });

        it('noticeForeignRoster siger det én gang pr. nyt elevsæt, og intet om en rettet celle', () => {
            state.currentClass.data = [{ Navn: 'Anna', _rowId: 'r_a' }, { Navn: 'Bob', _rowId: 'r_b' }];
            const error = vi.fn();
            window.notifyError = error;
            try {
                // Samme elever, en rettet celle: ingen besked.
                storage.noticeForeignRoster([{ Navn: 'Anna X', _rowId: 'r_a' }, { Navn: 'Bob', _rowId: 'r_b' }]);
                expect(error).not.toHaveBeenCalled();
                // En ny elev: én besked, også når samme sæt gemmes igen.
                const withNew = [...state.currentClass.data, { Navn: 'Ny', _rowId: 'r_ny' }];
                storage.noticeForeignRoster(withNew);
                storage.noticeForeignRoster(withNew);
                expect(error).toHaveBeenCalledTimes(1);
                // Et andet sæt igen: ny besked.
                storage.noticeForeignRoster([{ Navn: 'Anna', _rowId: 'r_a' }]);
                expect(error).toHaveBeenCalledTimes(2);
                // En klasse fra en ældre udgave uden id'er sammenlignes ikke.
                storage.noticeForeignRoster([{ Navn: 'Anna' }]);
                expect(error).toHaveBeenCalledTimes(2);
                // En gendannelse siges, også med de samme elever, én gang pr. gendannelse.
                storage.noticeForeignRoster(state.currentClass.data, '2026-12-08T10:00:00.000Z');
                storage.noticeForeignRoster(state.currentClass.data, '2026-12-08T10:00:00.000Z');
                expect(error).toHaveBeenCalledTimes(3);
                expect(error.mock.calls[2][0]).toMatch(/"Test Class" er gendannet fra en backup i en anden fane/);
            } finally {
                delete window.notifyError;
            }
        });
    });
});
