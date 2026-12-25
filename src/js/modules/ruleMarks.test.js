import { describe, it, expect } from 'vitest';
import { ruleMarks, poolCount, preferKey, avoidKey } from './ruleMarks.js';
import { severityOf } from './engineAnswer.js';

// Et lille input: regel 0 Adskil, 1 Fordel, 2 Balancér, 3 Klyng. Sources
// siger, hvor i klassens liste hver regel stod (input er sorteret efter trin).
const input = (extra = {}) => ({
    rules: [
        { type: 'separate', column: 'Niveau', values: ['Høj'] },
        { type: 'distribute', column: 'Køn' },
        { type: 'balance', column: 'Karakter' },
        { type: 'cluster', column: 'Sprog' },
    ],
    students: [{ _rowId: 'a' }, { _rowId: 'b' }],
    agreements: { together: [], avoid: [] },
    ...extra,
});
const sources = [2, 0, 3, 1];
const rnm = (rule, extra = {}) => ({ type: 'note', code: 'rule-not-met', rule, pool: null, values: [], students: [], ...extra });

describe('ruleMarks — fra svaret til mærker pr. regel', () => {
    it('opfyldt, det bedst mulige, ikke opfyldt, ikke målt — på klassens pladser', () => {
        const answer = {
            status: 'ok',
            rules: [{ rule: 0, met: false }, { rule: 1, met: true }, { rule: 2, met: null }, { rule: 3, met: false }],
            messages: [rnm(0, { unavoidable: true }), rnm(3, { unavoidable: false, likelyBest: false })],
        };
        const { rules } = ruleMarks(input(), answer, sources, severityOf);
        expect(rules[2]).toEqual({ state: 'best', label: 'Ikke helt (det bedst mulige)' });
        expect(rules[0]).toEqual({ state: 'met', label: 'Opfyldt' });
        expect(rules[3]).toEqual({ state: 'unmeasured', label: 'Ikke målt' });
        expect(rules[1]).toEqual({ state: 'open', label: 'Ikke opfyldt' });
    });

    it('"nok det bedste" (likelyBest) er også det bedst mulige; rød kun for det, der skal rettes', () => {
        const answer = {
            status: 'ok',
            rules: [{ rule: 0, met: false }, { rule: 1, met: false }],
            messages: [rnm(0, { likelyBest: true }), rnm(1, { type: 'impossible' })],
        };
        const { rules } = ruleMarks(input(), answer, sources, severityOf);
        expect(rules[2].state).toBe('best');
        expect(rules[0]).toEqual({ state: 'fix', label: 'Ikke opfyldt (skal rettes)' });
    });

    it('en regel, motoren ikke fik (fx uden kolonne), får intet mærke', () => {
        const answer = { status: 'ok', rules: [{ rule: 0, met: true }], messages: [] };
        const { rules } = ruleMarks(input(), answer, [5], severityOf);
        expect(Object.keys(rules)).toEqual(['5']);
    });
});

describe('ruleMarks — Opdel: pr. pulje', () => {
    const opdel = () => input({
        rules: [{ type: 'aggregate', column: 'Hold' }, { type: 'separate', column: 'Niveau', values: ['Høj'] }, { type: 'balance', column: 'Karakter' }],
        students: [{ Hold: '2.a' }, { Hold: '2.b' }, { Hold: '2.c' }, { Hold: '2.a' }],
    });

    it('tæller puljerne ud fra Opdel-kolonnerne — som motoren: "Klima" og " klima" er én', () => {
        expect(poolCount(opdel())).toBe(3);
        expect(poolCount(input({ rules: [{ type: 'aggregate', column: 'Emne' }], students: [{ Emne: 'Klima' }, { Emne: ' klima' }, { Emne: 'Migration' }] }))).toBe(2);
        expect(poolCount(input())).toBe(0);
    });

    it('med en låst gruppe gælder "Opfyldt" kun de nye grupper (gennemgang 22/12)', () => {
        const answer = { status: 'ok', rules: [{ rule: 0, met: true }], messages: [], groups: [{ members: ['c', 'd'] }] };
        const withLock = { rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }], students: [{ _rowId: 'c' }, { _rowId: 'd' }], lockedGroups: [{ id: 'Group 1', number: 1, members: ['a', 'b'] }] };
        expect(ruleMarks(withLock, answer, [0], severityOf).rules[0]).toEqual({ state: 'met', label: 'Opfyldt i de nye grupper' });
        expect(ruleMarks({ ...withLock, lockedGroups: [] }, answer, [0], severityOf).rules[0]).toEqual({ state: 'met', label: 'Opfyldt' });
    });

    it('"Opfyldt i 2 af 3 puljer" — med "det bedst mulige", når puljen ikke kunne mere', () => {
        const answer = {
            status: 'ok',
            rules: [{ rule: 0, met: true }, { rule: 1, met: false }, { rule: 2, met: true }],
            messages: [rnm(1, { pool: '2.b', unavoidable: true })],
        };
        const { rules } = ruleMarks(opdel(), answer, [0, 1, 2], severityOf);
        expect(rules[1]).toEqual({ state: 'best', label: 'Opfyldt i 2 af 3 puljer (det bedst mulige)', pools: { met: 2, total: 3 } });
        expect(rules[2].state).toBe('met');
    });

    it('to puljer uden om, den ene kan måske gøres bedre: "Opfyldt i 1 af 3 puljer"', () => {
        const answer = {
            status: 'ok',
            rules: [{ rule: 1, met: false }],
            messages: [rnm(1, { pool: '2.a', unavoidable: true }), rnm(1, { pool: '2.c', unavoidable: false })],
        };
        const { rules } = ruleMarks(opdel(), answer, [0, 1, 2], severityOf);
        expect(rules[1]).toEqual({ state: 'open', label: 'Opfyldt i 1 af 3 puljer', pools: { met: 1, total: 3 } });
    });

    it('Fordel: en pulje, hvor grupperne er så lige, som klassen tillader, tæller som opfyldt (250. gennemsyn)', () => {
        const fordel = () => input({
            rules: [{ type: 'aggregate', column: 'Hold' }, { type: 'distribute', column: 'Køn' }],
            students: [{ Hold: '2.a' }, { Hold: '2.b' }, { Hold: '2.c' }],
        });
        const answer = {
            status: 'ok',
            rules: [{ rule: 1, met: false }],
            messages: [rnm(1, { pool: '2.a', unavoidable: true, evenAsPossible: true }), rnm(1, { pool: '2.c', unavoidable: false })],
        };
        const { rules } = ruleMarks(fordel(), answer, [0, 1], severityOf);
        expect(rules[1]).toEqual({ state: 'open', label: 'Opfyldt i 2 af 3 puljer', pools: { met: 2, total: 3 } });
        // Er alle puljer så lige, som klassen tillader, er reglen opfyldt.
        const even = { status: 'ok', rules: [{ rule: 1, met: true }], messages: [rnm(1, { pool: '2.a', unavoidable: true, evenAsPossible: true })] };
        expect(ruleMarks(fordel(), even, [0, 1], severityOf).rules[1]).toEqual({ state: 'met', label: 'Opfyldt' });
    });
});

describe('ruleMarks — aftalerne', () => {
    const withAgreements = () => input({ agreements: { together: [['a', 'b']], avoid: [['c', 'd'], ['e', 'f', 'g']] } });

    it('alle holdt', () => {
        const { agreements } = ruleMarks(withAgreements(), { status: 'ok', rules: [], messages: [] }, sources, severityOf);
        expect(agreements).toEqual({ total: 3, broken: 0, brokenPrefer: 0, brokenTogether: 0, brokenTogetherIds: [], brokenAvoidKeys: [], brokenPreferKeys: [], mark: { state: 'met', label: 'Alle aftaler holdt' } });
    });

    it('en brudt Undgå hinanden (også i to puljer) tæller som én, med dens elever', () => {
        const answer = {
            status: 'ok', rules: [],
            messages: [rnm(null, { students: ['g', 'e', 'f'], pool: '2.a', unavoidable: true }), rnm(null, { students: ['e', 'f', 'g'], pool: '2.b', unavoidable: true })],
        };
        const { agreements } = ruleMarks(withAgreements(), answer, sources, severityOf);
        expect(agreements).toEqual({ total: 3, broken: 1, brokenPrefer: 0, brokenTogether: 0, brokenTogetherIds: [], brokenAvoidKeys: [avoidKey(['e', 'f', 'g'])], brokenPreferKeys: [],
            mark: { state: 'best', label: '1 aftale brudt (det bedst mulige)' } });
    });

    it('Gerne med én af: tælles med i alt, og en brudt tælles som brudt (og som brudt Gerne)', () => {
        const inp = input({ agreements: { together: [], avoid: [['c', 'd']], prefer: [['a', 'b', 'e'], ['f', 'g']] } });
        const answer = {
            status: 'ok', rules: [],
            // Hovedpersonen står først i motorens besked; makkernes orden er ligegyldig.
            messages: [rnm(null, { agreement: 'prefer', students: ['a', 'e', 'b'], unavoidable: false })],
        };
        const { agreements } = ruleMarks(inp, answer, sources, severityOf);
        expect(agreements.total).toBe(3);
        expect(agreements.broken).toBe(1);
        expect(agreements.brokenPrefer).toBe(1);
        expect(agreements.brokenAvoidKeys).toEqual([]);
        expect(agreements.brokenPreferKeys).toEqual([preferKey(['a', 'b', 'e'])]);
    });

    it('to ens Undgå-aftaler, begge brudt: to brud, selv om motoren sender én besked', () => {
        const twice = input({ agreements: { together: [], avoid: [['c', 'd'], ['d', 'c']] } });
        const answer = { status: 'ok', rules: [], messages: [rnm(null, { students: ['c', 'd'] })] };
        const { agreements } = ruleMarks(twice, answer, sources, severityOf);
        expect(agreements.broken).toBe(2);
        // Ikke uundgåeligt: blå pil ("en ny dannelse kan måske mere"), ikke "det bedst mulige".
        expect(agreements.mark).toEqual({ state: 'open', label: '2 aftaler brudt' });
    });

    it('matrix-kildernes resultat (uden elever) er ikke en aftale', () => {
        const answer = { status: 'ok', rules: [], messages: [rnm(null, { values: ['Ukraine'] })] };
        expect(ruleMarks(withAgreements(), answer, sources, severityOf).agreements.broken).toBe(0);
    });
});

// Kritisk gennemgang 15/12 (F8 og F13): aftalerne måles på grupperne, én for én.
describe('ruleMarks — aftalerne målt på grupperne', () => {
    // Ane (a), Bo (b), Cille (c) og Dan (d) i grupper på to. Tre "Gerne med én
    // af" med hver sin hovedperson. Kun to af de tre kan få deres ønske.
    const three = { avoid: [], together: [], prefer: [['a', 'b', 'c'], ['b', 'a', 'c'], ['c', 'a', 'b']] };
    const pairInput = () => input({ students: ['a', 'b', 'c', 'd'].map(id => ({ _rowId: id })), lockedGroups: [],
        agreements: { together: [], avoid: [], prefer: three.prefer } });
    const answerWith = (groups, messages = []) => ({ status: 'ok', rules: [], messages, groups: groups.map(members => ({ members })) });

    for (const [pairs, alone] of [[[['a', 'c'], ['b', 'd']], 'b'], [[['a', 'b'], ['c', 'd']], 'c'], [[['b', 'c'], ['a', 'd']], 'a']]) {
        it(`tre ønsker med de samme tre elever: kun ${alone} er brudt`, () => {
            // Motoren nævner hovedpersonen først; alle tre ønsker har samme elever.
            const msg = rnm(null, { agreement: 'prefer', students: three.prefer.find(ids => ids[0] === alone) });
            const { agreements } = ruleMarks(pairInput(), answerWith(pairs, [msg]), sources, severityOf, three);
            expect(agreements.total).toBe(3);
            expect(agreements.broken).toBe(1);
            expect(agreements.brokenPrefer).toBe(1);
            // Kun den brudte aftale får en nøgle, så Aftaler kun markerer den (616.).
            expect(agreements.brokenPreferKeys).toEqual([preferKey(three.prefer.find(ids => ids[0] === alone))]);
            // Uden grupperne: samme svar ud fra beskederne.
            const byMessage = ruleMarks(pairInput(), { ...answerWith(pairs, [msg]), groups: null }, sources, severityOf).agreements;
            expect(byMessage.brokenPreferKeys).toEqual(agreements.brokenPreferKeys);
        });
    }

    it('et ønske og en undgåelse for samme par bedømmes hver for sig', () => {
        const judged = { avoid: [['a', 'b']], together: [], prefer: [['a', 'b']] };
        const together = ruleMarks(pairInput(), answerWith([['a', 'b'], ['c', 'd']]), sources, severityOf, judged).agreements;
        expect(together.broken).toBe(1);
        expect(together.brokenPrefer).toBe(0);
        const apart = ruleMarks(pairInput(), answerWith([['a', 'c'], ['b', 'd']]), sources, severityOf, judged).agreements;
        expect(apart.broken).toBe(1);
        expect(apart.brokenPrefer).toBe(1);
    });

    it('en undgåelse i en låst gruppe er brudt og rød, selv om motoren aldrig fik den', () => {
        // Gruppe 1 (a, b) er låst; undgåelsen a–b sendes ikke til motoren. c–d holdes.
        const locked = input({ students: ['c', 'd', 'e', 'f'].map(id => ({ _rowId: id })),
            lockedGroups: [{ id: 'Group 1', number: 1, members: ['a', 'b'] }],
            agreements: { together: [], avoid: [['c', 'd']] } });
        const judged = { avoid: [['a', 'b'], ['c', 'd']], together: [], prefer: [] };
        const { agreements } = ruleMarks(locked, answerWith([['c', 'e'], ['d', 'f']]), sources, severityOf, judged);
        expect(agreements.total).toBe(2);
        expect(agreements.broken).toBe(1);
        expect(agreements.brokenAvoidKeys).toEqual([avoidKey(['b', 'a'])]);
        expect(agreements.mark).toEqual({ state: 'fix', label: '1 aftale brudt (skal rettes)' });
    });

    // 622.: a–b og c–d er brudt. a–c deler elever med begge, men holder.
    it('kun de brudte undgåelser får en nøgle, også når de deler elever med en, der holder', () => {
        const judged = { avoid: [['a', 'b'], ['a', 'c'], ['c', 'd']], together: [], prefer: [] };
        const { agreements } = ruleMarks(pairInput(), answerWith([['a', 'b'], ['c', 'd']]), sources, severityOf, judged);
        expect(agreements.broken).toBe(2);
        expect(agreements.brokenAvoidKeys).toEqual([avoidKey(['a', 'b']), avoidKey(['c', 'd'])]);
        expect(agreements.brokenTogetherIds).toEqual([]);
    });

    it('Skal sammen på tværs af to grupper tæller som brudt', () => {
        const judged = { avoid: [], together: [['a', 'b']], prefer: [] };
        expect(ruleMarks(pairInput(), answerWith([['a', 'c'], ['b', 'd']]), sources, severityOf, judged).agreements.broken).toBe(1);
        expect(ruleMarks(pairInput(), answerWith([['a', 'b'], ['c', 'd']]), sources, severityOf, judged).agreements.broken).toBe(0);
    });

    // "Vis den brudte" åbner fanen Skal sammen, når det kun er dem (491.).
    it('brudte Skal sammen tælles for sig', () => {
        const judged = { avoid: [['c', 'd']], together: [['a', 'b']], prefer: [] };
        const one = ruleMarks(pairInput(), answerWith([['a', 'c'], ['b', 'd']]), sources, severityOf, judged).agreements;
        expect([one.broken, one.brokenTogether]).toEqual([1, 1]);
        const both = ruleMarks(pairInput(), answerWith([['a', 'c', 'd'], ['b']]), sources, severityOf, judged).agreements;
        expect([both.broken, both.brokenTogether]).toEqual([2, 1]);
        expect(both.brokenTogetherIds).toEqual(['a', 'b']);
        expect(both.brokenAvoidKeys).toEqual([avoidKey(['c', 'd'])]);
    });
});
