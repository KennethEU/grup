// Motorens beskeder EFTER kørslen mod appens advarsler over grupperne
// (gennemsyn 102, 13/11 2026) — søster til hintsVsEngine.test.js, som tog
// tjekket FØR kørslen.
//
// Efter "Dan grupper" står der tre slags beskeder om det samme resultat:
//   1. motorens resultat under "Sidste dannelse" ("Undgå hinanden: Anna og Bo
//      … står i samme gruppe (Gruppe 3)"),
//   2. appens egne advarsler over grupperne, målt på kortene
//      ("Undgåelse brudt: Anna og Bo i Gruppe 3 står sammen"),
//   3. motorens tjek af opskriften, som den ser ud nu (check()).
// De må ikke sige hver sit: samme elever, samme gruppe, og en advarsel fra
// tjekket skal vige for resultatet — men KUN mens resultatet handler om det,
// der står nu.
//
// Her køres motoren rigtigt (kort budget, fast frø) på tilfældige klasser, og
// svaret lægges på skærmen, som landAnswer gør det (numre uden om de låste,
// noterne med deres nøgler, aftrykket af kørslens input).
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./classActions.js', () => ({ autoSave: vi.fn() }));
vi.mock('./generation.js', () => ({ generateMatrixGroups: vi.fn(), generateWithoutTogether: vi.fn() }));
// engineCheck er normalt svaret fra motorens tråd. Her er det en ref, testen
// selv fylder med svaret fra check() — resten af engineCheck.js er den ægte.
vi.mock('./engineCheck.js', async (importOriginal) => {
    const original = await importOriginal();
    const { ref } = await import('vue');
    return { ...original, engineCheck: ref(null) };
});

import { buildEngineInput, ruleSources } from './engineInput.js';
import { engineCheck } from './engineCheck.js';
import { APP_OWNED_CODES, fillMessageText, severityOf, noteKeys, dedupeAnswerMessages, replacedByResult, issueKey, isResultNote, ruleAnchorFor } from './engineAnswer.js';
import { freeNumbers, lastRunStatus, inputFingerprint, shownLastNotes, lastRunApplies } from './engineRun.js';
import { state } from './state.js';
import { brokenSeparations, groupDisplayName, groupSetFingerprint } from './groups.js';
import { valueKey } from './cells.js';
import { beginRun, announce, commitRun, clearSetupNotices, setupNotices, forgetRunResults } from './setupNotices.js';
import { allHints, hints as shownHints, dismiss, bannerHints, ruleHints } from './hints.js';
import { countsAsWarning } from './recipe.js';
import { check, run } from '../../../motor/engine/engine.js';

function rng(seed) {
    return () => {
        seed |= 0; seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
const pick = (R, list) => list[Math.floor(R() * list.length)];
const BUDGET = { maxSeconds: 1, maxAttempts: 2, minAttempts: 1 };

function randomClass(R) {
    const n = 6 + Math.floor(R() * 19);
    const data = Array.from({ length: n }, (_, k) => ({
        _rowId: 'r' + (k + 1), Navn: 'Elev ' + (k + 1),
        Køn: pick(R, ['Dreng', 'Pige', 'Pige', '']), Hold: pick(R, ['a', 'a', 'b']),
        _excluded: R() < 0.1,
    }));
    const rules = [];
    const ruleCount = Math.floor(R() * 3);
    for (let i = 0; i < ruleCount; i++) {
        const type = pick(R, ['separate', 'strict_separate', 'cluster', 'distribute', 'aggregate']);
        const rule = { type, column: type === 'aggregate' ? 'Hold' : 'Køn' };
        if (type === 'separate' || type === 'strict_separate') rule.value = pick(R, ['Dreng', 'Pige']);
        rules.push(rule);
    }
    // Undgå hinanden: op til tre aftaler med 2–5 elever (også fraværende).
    const someIds = (count) => {
        const ids = new Set();
        while (ids.size < count) ids.add(pick(R, data)._rowId);
        return [...ids];
    };
    const separations = Array.from({ length: Math.floor(R() * 4) }, () => ({ ids: someIds(2 + Math.floor(R() * 4)) }));
    const groupMode = R() < 0.6 ? 'size' : 'number';
    const cls = {
        filename: 'tilfaeldig', columns: ['Navn', 'Køn', 'Hold'], data, rules,
        togetherGroups: [], separations, topics: [], columnOrders: {},
        settings: { groupTarget: String(groupMode === 'size' ? 2 + Math.floor(R() * 4) : 2 + Math.floor(R() * 5)), groupMod: pick(R, ['+', '-']), groupMode },
    };
    // Indimellem en låst gruppe 2 (så de nye numre springer over 2).
    const present = data.filter(r => !r._excluded);
    const locked = (R() < 0.35 && present.length > 5)
        ? [{ name: 'Group 2', locked: true, members: present.slice(0, 2 + Math.floor(R() * 2)).map(r => r._rowId) }]
        : [];
    return { cls, groupMode, locked };
}

function setClass({ cls, groupMode }, groups) {
    state.currentClass = cls;
    state.activeView = 'standard';
    state.groupMode = groupMode;
    state.idColumn = '_rowId';
    state.displayColumn = 'Navn';
    state.storedStandardGroups = groups;
    state.storedMatrixGroups = [];
}

const inputNow = ({ cls, groupMode }, isMatrix = false) => buildEngineInput({
    cls, isMatrix, groupMode,
    viewGroups: isMatrix ? state.storedMatrixGroups : state.storedStandardGroups,
    homeGroups: state.storedStandardGroups,
});

/** Giv hints.js motorens tjek af det, der står nu (som engineCheck gør). */
function refreshCheck(setup, isMatrix = false) {
    const input = inputNow(setup, isMatrix);
    const answer = input ? check(input) : null;
    const usable = answer && answer.status !== 'error' && answer.status !== 'unsupported';
    engineCheck.value = usable
        ? { input, status: answer.status, messages: answer.messages.filter(m => !APP_OWNED_CODES.has(m.code)) }
        : null;
    return usable ? answer : null;
}

/**
 * Læg et svar på skærmen som landAnswer (den rene del): numre uden om de
 * låste, noterne under "Sidste dannelse" med deres nøgler, og kørslens aftryk.
 * Ændres landAnswers numre eller noter, så ret den med.
 */
function land(setup, input, answer, { isMatrix = false, locked = setup.locked } = {}) {
    const view = isMatrix ? 'matrix' : 'standard';
    const numbers = freeNumbers(answer.groups.length, input.lockedGroups.map(g => g.number));
    const newGroups = answer.groups.map((g, i) => ({ name: `Group ${numbers[i]}`, members: g.members.slice(), topic: (!isMatrix && g.topic) || null }));
    const groupNames = newGroups.map(g => g.name);
    const nameOf = (id) => setup.cls.data.find(r => r._rowId === id)?.Navn;
    const fill = { studentName: nameOf, groupName: (i) => (groupNames[i] ? groupDisplayName(groupNames[i]) : null) };
    beginRun(view);
    const texts = [];
    const sources = ruleSources.get(input) || [];
    for (const m of dedupeAnswerMessages(answer.messages)) {
        if (APP_OWNED_CODES.has(m.code)) continue;
        const text = fillMessageText(m, fill);
        texts.push({ m, text });
        const type = severityOf(m, answer.status);
        announce(text, type, noteKeys(m), isResultNote(m), type !== 'error' && ruleAnchorFor(m, sources) !== undefined);
    }
    commitRun();
    const finalGroups = [...locked, ...newGroups];
    if (isMatrix) state.storedMatrixGroups = finalGroups;
    else state.storedStandardGroups = finalGroups;
    lastRunStatus[view] = { input: inputFingerprint(input), groups: groupSetFingerprint(finalGroups), skipTogether: [] };
    return { finalGroups, groupNames, texts };
}

/**
 * Tjekkets advarsler i stakken (motorens check()), uden noterne fra sidste
 * dannelse, som siden 13/11 2026 står i samme stak (lastRunHints, source 'last').
 */
const checkHints = () => allHints.value.filter(h => h.id.startsWith('engine:') && h.source !== 'last');

/** Gruppenavnene ("Gruppe 3"), en udfyldt besked nævner. */
const namedGroups = (text) => [...text.matchAll(/Gruppe \d+/g)].map(x => x[0]);

beforeEach(() => {
    clearSetupNotices();
    lastRunStatus.standard = null;
    lastRunStatus.matrix = null;
    engineCheck.value = null;
});

const N = Number(process.env.N) || 300;
const SEED = Number(process.env.SEED) || 102;

describe('efter kørslen siger motoren og appen det samme', () => {
    it('Undgå hinanden: samme elever i samme gruppe, og gruppenavnet er kortets (også med en låst gruppe)', async () => {
        const R = rng(SEED);
        let runs = 0, brokenRuns = 0, withLock = 0, adskilNamed = 0, leftovers = 0;
        for (let i = 0; i < N; i++) {
            const setup = randomClass(R);
            clearSetupNotices();
            lastRunStatus.standard = null;
            setClass(setup, setup.locked);
            const input = inputNow(setup);
            if (!input) continue;
            const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
            if (answer.status !== 'ok') continue;
            runs++;
            const { finalGroups, texts } = land(setup, input, answer);
            const context = () => JSON.stringify({ i, setup, groups: finalGroups, texts: texts.map(t => t.text) });
            const byId = new Map(setup.cls.data.map(r => [r._rowId, r]));
            const byName = new Map(finalGroups.map(g => [groupDisplayName(g.name), g]));

            // (a) + (c): motorens resultat om en aftale nævner netop de kort,
            // hvor to af aftalens elever står sammen.
            const appBroken = brokenSeparations(finalGroups, setup.cls.separations, byId).filter(b => !b.locked);
            const motorAvoid = texts.filter(t => t.m.code === 'rule-not-met' && t.m.rule === null && t.m.students.length > 0);
            if (appBroken.length) brokenRuns++;
            if (setup.locked.length && motorAvoid.length) withLock++;
            for (const { m, text } of motorAvoid) {
                const named = namedGroups(text);
                expect(named.length, context()).toBeGreaterThan(0);
                for (const name of named) {
                    const group = byName.get(name);
                    expect(group, context()).toBeTruthy();
                    expect(group.locked, context()).toBeFalsy();
                    const together = group.members.filter(id => m.students.includes(id));
                    expect(together.length, context()).toBeGreaterThanOrEqual(2);
                }
            }
            for (const b of appBroken) {
                const name = groupDisplayName(b.groupName);
                const said = motorAvoid.some(t => namedGroups(t.text).includes(name) && b.ids.every(id => t.m.students.includes(id)));
                expect(said, context()).toBe(true);
            }

            // Appens advarsel over grupperne står der netop, når kortene har et brud.
            refreshCheck(setup);
            const hints = allHints.value;
            const anyBroken = brokenSeparations(finalGroups, setup.cls.separations, byId).length > 0;
            expect(hints.some(h => h.id.startsWith('hint:avoid-broken:')), context()).toBe(anyBroken);

            // (c) Adskil: de nævnte kort har mindst to med den valgte værdi.
            for (const { m, text } of texts) {
                const rule = Number.isInteger(m.rule) ? input.rules[m.rule] : null;
                if (m.code !== 'rule-not-met' || !rule || !['separate', 'strict_separate'].includes(rule.type)) continue;
                const keys = new Set(rule.values.map(valueKey));
                for (const name of namedGroups(text)) {
                    const group = byName.get(name);
                    expect(group, context()).toBeTruthy();
                    const marked = group.members.filter(id => keys.has(valueKey(byId.get(id)[rule.column])));
                    expect(marked.length, context()).toBeGreaterThanOrEqual(2);
                    adskilNamed++;
                }
            }

            // (b) Lige efter kørslen står ingen rød advarsel fra tjekket i
            // opskriften om noget, resultatet allerede har sagt: hver advarsel
            // om "kan ikke undgås" er afløst af resultatet på samme plads.
            const lastKeys = new Set(setupNotices.last.standard.flatMap(n => n.keys || []));
            for (const m of engineCheck.value?.messages || []) {
                if (!['separate-unavoidable', 'cluster-unavoidable', 'avoid-unavoidable'].includes(m.code)) continue;
                const gone = lastKeys.has(issueKey(m)) || replacedByResult(m, lastKeys);
                expect(gone, context()).toBe(true);
            }
            leftovers += hints.filter(h => h.id.startsWith('engine:') && h.source !== 'last' && h.kind === 'conflict').length;
        }
        // Udsnittet skal nå det, testen handler om.
        expect(runs).toBeGreaterThan(100);
        expect(brokenRuns).toBeGreaterThan(10);
        expect(withLock).toBeGreaterThan(2);
        expect(adskilNamed).toBeGreaterThan(5);
        expect(leftovers).toBe(0);
    }, 600000);
});

describe('et gammelt resultat skjuler ikke en ny advarsel', () => {
    // Otte drenge i fire grupper: Adskil kan ikke gå op, og resultatet siger
    // det. Låser læreren bagefter to grupper UDEN drenge, skal de otte drenge
    // i de to grupper, der er tilbage — det er en ny og værre advarsel, og den
    // skal ses, selv om "Sidste dannelse" har et resultat om samme regel.
    const makeSetup = () => {
        const data = Array.from({ length: 16 }, (_, k) => ({
            _rowId: 'r' + (k + 1), Navn: 'Elev ' + (k + 1), Køn: k < 12 ? 'Dreng' : 'Pige',
        }));
        const cls = {
            filename: 'laas', columns: ['Navn', 'Køn'], data,
            rules: [{ type: 'separate', column: 'Køn', value: 'Dreng' }],
            togetherGroups: [], separations: [], topics: [], columnOrders: {},
            settings: { groupTarget: '4', groupMod: '+', groupMode: 'size' },
        };
        return { cls, groupMode: 'size', locked: [] };
    };

    it('lige efter kørslen er advarslen afløst af resultatet; efter en låsning kommer den nye advarsel', async () => {
        const setup = makeSetup();
        setClass(setup, []);
        const input = inputNow(setup);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        expect(answer.status).toBe('ok');
        land(setup, input, answer);
        expect(setupNotices.last.standard.some(n => /par ender i samme gruppe/.test(n.text))).toBe(true);

        refreshCheck(setup);
        expect(checkHints()).toEqual([]);

        // Resultatet er mærket som et resultat; det kommer af kørslens grupper.
        expect(setupNotices.last.standard.find(n => /par ender i samme gruppe/.test(n.text)).result).toBe(true);

        // Lås de to første grupper (samme opskrift, samme antal til stede —
        // aftrykket for "Sidste dannelse" er uændret).
        state.storedStandardGroups = state.storedStandardGroups.map((g, i) => (i < 2 ? { ...g, locked: true } : g));
        const after = refreshCheck(setup);
        expect(after.messages.some(m => m.code === 'separate-unavoidable')).toBe(true);
        const shown = checkHints();
        expect(shown.map(h => h.kind)).toContain('conflict');
    });

    // Forslag 78 (Kenneths ja 13/11 2026): efter en låsning handler sidste
    // dannelse om noget andet end det, der skal dannes nu. Så er noterne væk,
    // og prøvekørslen må gå i gang (samme svar: lastRunApplies).
    it('efter en låsning gælder sidste dannelse ikke længere: noterne går', async () => {
        const setup = makeSetup();
        setClass(setup, []);
        const input = inputNow(setup);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        land(setup, input, answer);
        expect(lastRunApplies(false)).toBe(true);
        expect(shownLastNotes(false).some(n => /par ender i samme gruppe/.test(n.text))).toBe(true);

        // En elev flyttet i hånden ændrer ikke, hvad der skal dannes. Men
        // noten om resultatet nævner grupper, der ikke står der længere, så
        // den går, og tjekkets advarsel om reglen kommer igen (580.).
        refreshCheck(setup);
        expect(checkHints()).toEqual([]);
        const landed = state.storedStandardGroups;
        const [g1, g2] = landed;
        state.storedStandardGroups = [
            { ...g1, members: g1.members.slice(1) },
            { ...g2, members: [...g2.members, g1.members[0]] },
            ...state.storedStandardGroups.slice(2),
        ];
        expect(lastRunApplies(false)).toBe(true);
        expect(shownLastNotes(false).some(n => /par ender i samme gruppe/.test(n.text))).toBe(false);
        expect(checkHints().map(h => h.text)).toEqual([expect.stringMatching(/12 elever skal adskilles, men der er kun 4 grupper/)]);

        // Flyttet tilbage: samme grupper, samme note.
        const moved = state.storedStandardGroups;
        state.storedStandardGroups = landed;
        expect(shownLastNotes(false).some(n => /par ender i samme gruppe/.test(n.text))).toBe(true);
        expect(checkHints()).toEqual([]);
        state.storedStandardGroups = moved;

        state.storedStandardGroups = state.storedStandardGroups.map((g, i) => (i === 0 ? { ...g, locked: true } : g));
        expect(lastRunApplies(false)).toBe(false);
        expect(shownLastNotes(false)).toEqual([]);
    });

    // Siden 13/11 2026 står noterne i stakken i opskriften, ikke under
    // "Sidste dannelse" nederst (Kenneths ja).
    it('noterne står i stakken; et lukket kryds gælder kun den kørsel', async () => {
        const setup = makeSetup();
        setClass(setup, []);
        const input = inputNow(setup);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        land(setup, input, answer);
        const last = () => shownHints.value.filter(h => h.source === 'last');
        const note = last().find(h => /par ender i samme gruppe/.test(h.text));
        expect(note).toBeTruthy();
        expect(note.id.startsWith('engine:last:')).toBe(true);
        expect(note.kind).toBe('info');

        dismiss(note.id);
        expect(last().some(h => h.text === note.text)).toBe(false);

        // Næste dannelse med samme resultat: noten kommer igen.
        land(setup, input, answer);
        expect(last().some(h => h.text === note.text)).toBe(true);
    });

    // 109. gennemsyn: id'et havde notens plads i listen. Når noterne om
    // resultatet fjernes (fx en gendannet session), rykker en note om
    // opsætningen op, fik et nyt id — og en lukket note kom igen.
    it('en lukket note om opsætningen bliver lukket, når noterne om resultatet går', async () => {
        const setup = makeSetup();
        setClass(setup, []);
        const input = inputNow(setup);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        land(setup, input, answer);
        expect(lastRunApplies(false)).toBe(true);
        setupNotices.last.standard = [
            { text: 'Et resultat om Gruppe 3', type: 'info', result: true },
            { text: 'Fordel på "Køn" kan ikke gå helt lige op', type: 'info' },
        ];
        const last = () => shownHints.value.filter(h => h.source === 'last');
        const setupNote = last().find(h => /Fordel på/.test(h.text));
        dismiss(setupNote.id);
        expect(last().map(h => h.text)).toEqual(['Et resultat om Gruppe 3']);

        forgetRunResults(['standard']);
        expect(last()).toEqual([]);
    });

    it('en rettet celle i en regels kolonne: noterne går', async () => {
        const setup = makeSetup();
        setClass(setup, []);
        const input = inputNow(setup);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        land(setup, input, answer);
        expect(shownLastNotes(false).length).toBeGreaterThan(0);
        state.currentClass.data[0].Køn = 'Pige';
        expect(shownLastNotes(false)).toEqual([]);
    });
});

// 206. gennemsyn: "Fordel på Køn går ikke helt op … Det kunne ikke undgås"
// var før kørslen et stille i ved reglen, men efter kørslen "1 advarsel" med
// en prik i advarselsfarve i bjælken. Noten bliver i stakken (den nævner
// grupperne, Kenneths ja 13/11), men tæller ikke som en advarsel.
// Siden 250. gennemsyn (Kenneth 6/12) siger noten i stedet "grupperne er så
// lige, som klassen tillader", og reglen er opfyldt.
describe('en uundgåelig Fordel-note efter kørslen tæller ikke som en advarsel (206. gennemsyn)', () => {
    const makeSetup = () => {
        const data = [...'PPPPPPPDDDDX'].map((k, i) => ({ _rowId: 'r' + (i + 1), Navn: 'Elev ' + (i + 1), Køn: k }));
        const cls = {
            filename: 'uundgaaelig', columns: ['Navn', 'Køn'], data,
            rules: [{ type: 'distribute', column: 'Køn', value: '' }],
            togetherGroups: [], separations: [], topics: [], columnOrders: {},
            settings: { groupTarget: '3', groupMod: '+', groupMode: 'size' },
        };
        return { cls, groupMode: 'size', locked: [] };
    };

    it('står i stakken, men ikke i bjælkens tal; en gemt note uden flaget tæller som før', async () => {
        const setup = makeSetup();
        setClass(setup, []);
        refreshCheck(setup);
        const input = inputNow(setup);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        const msg = answer.messages.find(m => m.code === 'rule-not-met');
        expect(msg?.unavoidable).toBe(true);
        land(setup, input, answer);

        const note = bannerHints.value.find(h => h.source === 'last' && /Fordel på "Køn"/.test(h.text));
        expect(note).toBeTruthy();
        expect(note.text).toBe('Fordel på "Køn": grupperne er så lige, som klassen tillader (7 med "P", 4 med "D" og 1 med "X" i 4 grupper).');
        expect(answer.rules[0].met).toBe(true);
        expect(note.unavoidable).toBe(true);
        expect(countsAsWarning(note)).toBe(false);
        expect(bannerHints.value.filter(countsAsWarning)).toEqual([]);
        // Ikke også et i ved reglen efter kørslen: mærket i margenen siger det.
        expect(Object.keys(ruleHints.value)).toEqual([]);

        // En note fra en session gemt før 5/12 2026 (uden flaget) tæller som før.
        setupNotices.last.standard = setupNotices.last.standard.map(({ unavoidable, ...n }) => n);
        const old = bannerHints.value.find(h => h.source === 'last' && /Fordel på "Køn"/.test(h.text));
        expect(countsAsWarning(old)).toBe(true);
    });
});

describe('en hentet kørsel: resultatet går, og tjekkets advarsel kommer igen (106. gennemsyn)', () => {
    it('efter forgetRunResults skjuler intet gammelt resultat advarslen om reglen', async () => {
        const data = Array.from({ length: 16 }, (_, k) => ({
            _rowId: 'r' + (k + 1), Navn: 'Elev ' + (k + 1), Køn: k < 12 ? 'Dreng' : 'Pige',
        }));
        const setup = {
            cls: {
                filename: 'hentet', columns: ['Navn', 'Køn'], data,
                rules: [{ type: 'separate', column: 'Køn', value: 'Dreng' }],
                togetherGroups: [], separations: [], topics: [], columnOrders: {},
                settings: { groupTarget: '4', groupMod: '+', groupMode: 'size' },
            },
            groupMode: 'size', locked: [],
        };
        setClass(setup, []);
        const input = inputNow(setup);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        land(setup, input, answer);
        refreshCheck(setup);
        expect(checkHints()).toEqual([]);

        // Fordelingen skiftes ud (en ældre kørsel med samme opskrift hentes):
        // resultatet om "Gruppe N" går, og tjekkets advarsel om, at Adskil
        // ikke kan gå op, står i opskriften i stedet — den er stadig sand.
        forgetRunResults(['standard']);
        expect(setupNotices.last.standard.some(n => /par ender i samme gruppe/.test(n.text))).toBe(false);
        refreshCheck(setup);
        expect(checkHints().length).toBeGreaterThan(0);
    });
});

// ─── Matrix-runden (gennemsyn 103, 13/11 2026) ──────────────────────────────
// Det samme som ovenfor, men i runde 2: kortene er matrixgrupper, kilderne er
// stamgrupperne fra en RIGTIG stamkørsel (eller deres emner), og Undgå
// hinanden gælder også her. Hver anden gang låses en matrixgruppe, og
// matrix dannes én gang til, så de nye numre springer over den låste.
describe('matrix: efter kørslen siger motoren og appen det samme', () => {
    const MATRIX_RULES = ['separate', 'strict_separate', 'cluster', 'distribute'];

    it('Undgå hinanden nævner matrixkortene, og tjekkets advarsler er afløst af resultatet', async () => {
        const R = rng(SEED + 1);
        let runs = 0, brokenRuns = 0, withLock = 0, withTopics = 0, leftovers = 0;
        for (let i = 0; i < N; i++) {
            const setup = randomClass(R);
            setup.locked = [];
            const { cls } = setup;
            if (R() < 0.5) cls.topics = ['Klima', 'EU', 'Velfærd'].slice(0, 1 + Math.floor(R() * 3));
            cls.matrixRules = Array.from({ length: Math.floor(R() * 3) }, () => {
                const type = pick(R, MATRIX_RULES);
                const rule = { type, column: pick(R, ['Køn', 'Hold']) };
                if (type === 'separate' || type === 'strict_separate') rule.value = pick(R, ['Dreng', 'Pige', 'a']);
                return rule;
            });
            cls.matrixSettings = {
                groupTarget: String(2 + Math.floor(R() * 4)), groupMod: pick(R, ['+', '-']),
                matrixStrategy: pick(R, ['full_strict', 'size', 'count']),
                matrixRepresentationType: pick(R, ['topic', 'group']),
            };
            clearSetupNotices();
            lastRunStatus.standard = null;
            lastRunStatus.matrix = null;
            setClass(setup, []);

            // Runde 1: stamgrupperne, dannet af motoren.
            const homeInput = inputNow(setup, false);
            if (!homeInput) continue;
            const home = await run({ ...homeInput, seed: 7, budget: BUDGET }, {});
            if (home.status !== 'ok') continue;
            land(setup, homeInput, home);

            // Runde 2: matrix — og indimellem én gang til med en låst gruppe.
            state.activeView = 'matrix';
            let landed = null;
            let input = null;
            for (let round = 0; round < 2; round++) {
                const locked = round === 1
                    ? state.storedMatrixGroups.filter(g => g.name === 'Group 2').map(g => ({ ...g, locked: true }))
                    : [];
                if (round === 1) {
                    if (!locked.length || R() < 0.5) break;
                    state.storedMatrixGroups = state.storedMatrixGroups.map(g => (g.name === 'Group 2' ? locked[0] : g));
                }
                const next = inputNow(setup, true);
                if (!next) break;
                const answer = await run({ ...next, seed: 7, budget: BUDGET }, {});
                if (answer.status !== 'ok') break;
                input = next;
                landed = land(setup, input, answer, { isMatrix: true, locked });
                if (round === 1) withLock++;
            }
            if (!landed) continue;
            runs++;
            if (input.matrix.homeGroups.some(g => g.topic)) withTopics++;
            const { finalGroups, texts } = landed;
            const context = () => JSON.stringify({ i, cls, home: state.storedStandardGroups, groups: finalGroups, texts: texts.map(t => t.text) });
            const byId = new Map(cls.data.map(r => [r._rowId, r]));
            const byName = new Map(finalGroups.map(g => [groupDisplayName(g.name), g]));

            // Motorens resultat om en aftale nævner netop de MATRIXkort, hvor
            // to af aftalens elever står sammen — og omvendt.
            const appBroken = brokenSeparations(finalGroups, cls.separations, byId).filter(b => !b.locked);
            const motorAvoid = texts.filter(t => t.m.code === 'rule-not-met' && t.m.rule === null && t.m.students.length > 0);
            if (appBroken.length) brokenRuns++;
            for (const { m, text } of motorAvoid) {
                const named = namedGroups(text);
                expect(named.length, context()).toBeGreaterThan(0);
                for (const name of named) {
                    const group = byName.get(name);
                    expect(group, context()).toBeTruthy();
                    expect(group.locked, context()).toBeFalsy();
                    expect(group.members.filter(id => m.students.includes(id)).length, context()).toBeGreaterThanOrEqual(2);
                }
            }
            for (const b of appBroken) {
                const name = groupDisplayName(b.groupName);
                const said = motorAvoid.some(t => namedGroups(t.text).includes(name) && b.ids.every(id => t.m.students.includes(id)));
                expect(said, context()).toBe(true);
            }

            // Appens advarsel over matrixkortene står der netop, når de har et brud.
            refreshCheck(setup, true);
            const hints = allHints.value;
            const anyBroken = brokenSeparations(finalGroups, cls.separations, byId).length > 0;
            expect(hints.some(h => h.id.startsWith('hint:avoid-broken:')), context()).toBe(anyBroken);

            // Lige efter kørslen er hver "kan ikke undgås" fra tjekket afløst.
            const lastKeys = new Set(setupNotices.last.matrix.flatMap(n => n.keys || []));
            for (const m of engineCheck.value?.messages || []) {
                if (!['separate-unavoidable', 'cluster-unavoidable', 'avoid-unavoidable'].includes(m.code)) continue;
                expect(lastKeys.has(issueKey(m)) || replacedByResult(m, lastKeys), context()).toBe(true);
            }
            leftovers += hints.filter(h => h.id.startsWith('engine:') && h.source !== 'last' && h.kind === 'conflict').length;
        }
        expect(runs).toBeGreaterThan(100);
        expect(brokenRuns).toBeGreaterThan(10);
        expect(withLock).toBeGreaterThan(10);
        expect(withTopics).toBeGreaterThan(20);
        expect(leftovers).toBe(0);
    }, 600000);
});

describe('matrix: "Sidste dannelse" gælder kun den opskrift, kørslen fik', () => {
    // Otte elever i to stamgrupper, to matrixgrupper, og tre elever, der skal
    // undgå hinanden: to af dem må stå sammen, og resultatet siger det.
    const makeSetup = () => {
        const data = Array.from({ length: 8 }, (_, k) => ({ _rowId: 'r' + (k + 1), Navn: 'Elev ' + (k + 1) }));
        const cls = {
            filename: 'matrix', columns: ['Navn'], data, rules: [], matrixRules: [],
            togetherGroups: [], separations: [{ ids: ['r1', 'r2', 'r3'] }], topics: [], columnOrders: {},
            settings: { groupTarget: '2', groupMod: '+', groupMode: 'number' },
            matrixSettings: { groupTarget: '2', groupMod: '+', matrixStrategy: 'count', matrixRepresentationType: 'group' },
        };
        return { cls, groupMode: 'number', locked: [] };
    };
    const runMatrix = async () => {
        const setup = makeSetup();
        // Stamgrupperne lagt i hånden, så aftalen ikke er brudt i runde 1.
        setClass(setup, [
            { name: 'Group 1', members: ['r1', 'r4', 'r5', 'r6'] },
            { name: 'Group 2', members: ['r2', 'r3', 'r7', 'r8'] },
        ]);
        state.activeView = 'matrix';
        const input = inputNow(setup, true);
        const answer = await run({ ...input, seed: 7, budget: BUDGET }, {});
        expect(answer.status).toBe('ok');
        land(setup, input, answer, { isMatrix: true, locked: [] });
        expect(setupNotices.last.matrix.some(n => /står i samme gruppe/.test(n.text))).toBe(true);
        return setup;
    };
    // Ændringerne går gennem state.currentClass (den reaktive udgave), som
    // i appen: shownLastNotes er en computed og ser kun reaktive ændringer.
    const notesNow = () => shownLastNotes(true);

    it('flyttes en elev i en matrixgruppe, går noten om resultatet, og den kommer igen, når eleven er tilbage', async () => {
        await runMatrix();
        const broken = () => notesNow().some(n => /står i samme gruppe/.test(n.text));
        expect(broken()).toBe(true);
        const landed = state.storedMatrixGroups;
        const [a, b] = landed;
        state.storedMatrixGroups = [
            { ...a, members: a.members.slice(1) },
            { ...b, members: [...b.members, a.members[0]] },
        ];
        expect(lastRunApplies(true)).toBe(true);
        expect(broken()).toBe(false);
        state.storedMatrixGroups = landed;
        expect(broken()).toBe(true);
    });

    it('fjernes aftalen bagefter, står resultatet om den ikke længere under "Sidste dannelse"', async () => {
        await runMatrix();
        expect(notesNow().length).toBeGreaterThan(0);
        state.currentClass.separations = [];
        expect(notesNow()).toEqual([]);
    });

    it('skiftes der fra "én fra hver stamgruppe" til "ét fra hvert emne", gælder noterne ikke mere', async () => {
        await runMatrix();
        expect(notesNow().length).toBeGreaterThan(0);
        state.currentClass.matrixSettings = { ...state.currentClass.matrixSettings, matrixRepresentationType: 'topic' };
        expect(notesNow()).toEqual([]);
    });
});
