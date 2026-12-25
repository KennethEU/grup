// Værn om det, et klasseskift SKAL rydde.
//
// Hver test her svarer til noget, der overlevede skiftet, indtil
// clearClassMemory() samlede listen ét sted. Fejler en af dem, er der igen
// noget fra den forrige klasse, der beskriver den klasse, læreren kigger på.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { state, pushUndo, canUndo } from './state.js';
import { clearClassMemory } from './classMemory.js';
import * as replay from './replay.js';
import { dismissedIds, dismiss } from './dismissedHints.js';
import { lastRunStatus, lastRunInputIsCurrent, inputFingerprint } from './engineRun.js';
import { buildEngineInput } from './engineInput.js';

// storage.js rører localStorage gennem classStore; her handler testene kun om
// state, så lageret stubbes væk.
vi.mock('./storage.js', () => ({
    readTopicMap: () => ({}),
    replaceTopicMap: () => true,
    hydrateGroupTopics: () => {},
    saveGroupsToStorage: () => true,
    getTopic: () => null,
}));

function makeClass(filename = '2a') {
    return {
        filename,
        name: filename,
        data: [{ _rowId: 'r1', Navn: 'Anna' }, { _rowId: 'r2', Navn: 'Bo' }],
        columns: ['Navn'],
        rules: [], matrixRules: [],
        settings: {}, matrixSettings: {},
        separations: [], topics: [],
    };
}

// En optagelse med to uddelinger — nok til at afspilleren kan startes.
const recording = {
    runs: [{ seed: [[], []], deal: [['r1', 0], ['r2', 1]], events: [] }],
    best_run_index: 0,
};

beforeEach(() => {
    state.currentClass = makeClass();
    state.displayColumn = 'Navn';
    state.storedStandardGroups = null;
    state.storedMatrixGroups = null;
});

describe('clearClassMemory', () => {
    it('rydder flaget der ellers ville danne den næste klasses matrix om', () => {
        // Læreren danner stamgrupper i 2.a: matrixen er nu forældet DÉR.
        state.matrixGroupsStale = true;

        clearClassMemory();

        // Flaget må ikke følge med over i 3.b — switchGroupMode() ville se det
        // og danne 3.b's matrix om oven i den, læreren havde rettet i hånden.
        expect(state.matrixGroupsStale).toBe(false);
    });

    it('rydder optagelsen og dens aftryk', () => {
        state.lastRecording = { standard: recording, matrix: null };
        state.lastRecordingFingerprint = { standard: 'Gruppe 1::r1,r2', matrix: null };

        clearClassMemory();

        expect(state.lastRecording).toEqual({ standard: null, matrix: null });
        expect(state.lastRecordingFingerprint).toEqual({ standard: null, matrix: null });
    });

    it('stopper en afspilning der er i gang', () => {
        expect(replay.start(recording, ['Gruppe 1', 'Gruppe 2'], [], 'standard')).toBe(true);
        replay.play();
        expect(state.replay).not.toBeNull();

        clearClassMemory();

        expect(state.replay).toBeNull();
    });

    it('sætter visningen tilbage til stamgrupper', () => {
        state.activeView = 'matrix';
        clearClassMemory();
        // Matrix-knappen tegnes kun i en klasse med stamgrupper. Blev visningen
        // stående, mødte læreren et matrix-bånd uden en knap, der så valgt ud.
        expect(state.activeView).toBe('standard');
    });

    // Kritisk gennemgang 15/12 (F19): "Vis skjult" i 2.a viste 3.b's skjulte kolonne.
    it('slår "Vis skjult" og Tags fra, så den næste klasses skjulte kolonne forbliver skjult', () => {
        state.showHiddenContent = true;
        state.showGroupTags = true;
        clearClassMemory();
        expect(state.showHiddenContent).toBe(false);
        expect(state.showGroupTags).toBe(false);
    });

    it('rydder forhåndsvisningen af en tidligere kørsel', () => {
        state.previewRunIndex = 0;
        clearClassMemory();
        expect(state.previewRunIndex).toBeNull();
    });

    it('rydder fortryd-stakken, kørselshistorikken og markeringen', () => {
        pushUndo();
        state._runHistory.push({ classFile: '2a' });
        state.matrixSourceFingerprint = 'noget';
        state._lastGeneratedFingerprint = 'noget';
        state._lastRunInputs = { rules: [] };
        state.selectedForAction.add('r1');

        clearClassMemory();

        expect(canUndo()).toBe(false);
        expect(state._runHistory.length).toBe(0);
        expect(state.matrixSourceFingerprint).toBeNull();
        expect(state._lastGeneratedFingerprint).toBeNull();
        expect(state._lastRunInputs).toBeNull();
        expect(state.selectedForAction.size).toBe(0);
    });

    it('lukker Aftaler-vinduet og stiller fanen tilbage', () => {
        // Vinduet viser den AKTUELLE klasses aftaler. Blev det stående åbent
        // hen over et skifte, stod læreren med en liste, hun ikke havde bedt
        // om — og på den fane, den forrige klasse efterlod.
        state.showAgreementsModal = true;
        state.agreementTab = 'separate';

        clearClassMemory();

        expect(state.showAgreementsModal).toBe(false);
        expect(state.agreementTab).toBe('prefer');
    });

    it('rydder mærkerne fra sidste dannelse: en kopi af klassen har samme aftryk', () => {
        // 2a er dannet. En kopi ("2a_kopi") har de samme elev-id'er, så det
        // input, appen ville sende, er tegn for tegn det samme.
        state.groupMode = 'size';
        state.activeView = 'standard';
        state.storedStandardGroups = [];
        const input = buildEngineInput({ cls: state.currentClass, isMatrix: false, groupMode: 'size' });
        lastRunStatus.standard = { input: inputFingerprint(input), groups: '', skipTogether: [] };
        expect(lastRunInputIsCurrent(false)).toBe(true);

        clearClassMemory();
        state.currentClass = makeClass('2a_kopi');
        state.storedStandardGroups = [];

        expect(lastRunStatus).toEqual({ standard: null, matrix: null });
        expect(lastRunInputIsCurrent(false)).toBe(false);
    });

    it('viser lukkede advarsler igen i den næste klasse', () => {
        // Læreren lukker "for mange grupper" i 2a. Id'et er det samme i alle
        // klasser, så uden rydningen var advarslen også skjult i 3b.
        dismiss('hint:too-many-groups');
        expect(dismissedIds.value.has('hint:too-many-groups')).toBe(true);

        clearClassMemory();

        expect(dismissedIds.value.size).toBe(0);
    });

    it('glemmer elevlistens sortering, som en genindlæsning gør', () => {
        state.sortState = { col: 'Navn', dir: 'desc' };
        clearClassMemory();
        expect(state.sortState).toEqual({ col: null, dir: 'asc' });
    });
});
