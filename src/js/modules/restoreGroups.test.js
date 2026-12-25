import { describe, it, expect, beforeEach, vi } from 'vitest';
import { state } from './state.js';
import { ROW_ID_PATTERN } from './students.js';
import { setupNotices, beginRun, announce, commitRun, clearSetupNotices } from './setupNotices.js';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// restoreGroups.js — gendan grupper fra tekst eller fra en gemt kolonne
//
// Det der låses fast her: de fire værdiformater læses ens uanset hvilken
// fane de kommer fra, gruppetallet bevares (huller og alt), navne gættes
// aldrig når to elever hedder det samme, og fraværet sættes BEGGE veje.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const savedTopics = new Map();
let storageRejects = false;

vi.mock('./storage.js', () => ({
    // Som den rigtige: beskeden går til window.notifyError (326. gennemsyn).
    notifyGroupsNotSaved: vi.fn((msg) => window.notifyError?.(msg)),
    saveTopic: vi.fn((id, topic, prefix) => {
        if (storageRejects) return false;
        if (topic) savedTopics.set(`${prefix}${id}`, topic);
        else savedTopics.delete(`${prefix}${id}`);
        return true;
    }),
    getTopic: vi.fn((id, prefix) => savedTopics.get(`${prefix}${id}`) || null),
    // Én skrivning for hele prefikset: sætter de nye emner OG rydder dem ud,
    // der ikke har en gruppe længere. Mocken gør begge dele, som den rigtige.
    replaceTopicsForPrefix: vi.fn((prefix, groups) => {
        if (storageRejects) return false;
        [...savedTopics.keys()].forEach(k => {
            if (k.startsWith(prefix)) savedTopics.delete(k);
        });
        (groups || []).forEach(g => {
            const topic = (g && g.topic != null) ? String(g.topic).trim() : '';
            if (topic) savedTopics.set(`${prefix}${g.name}`, topic);
        });
        return true;
    }),
    // Grupperne får det, der står i kortet (saveTopicsOrSettle, når intet kunne skrives).
    hydrateGroupTopics: vi.fn((groups, prefix) => {
        (groups || []).forEach(g => { g.topic = savedTopics.get(`${prefix}${g.name}`) || null; });
    }),
    saveGroupsToStorage: vi.fn(() => !storageRejects),
}));

vi.mock('./classActions.js', () => ({ autoSave: vi.fn() }));
vi.mock('./runHistory.js', () => ({ pushRun: vi.fn(), markClean: vi.fn() }));

const {
    normalizeName, parseGroupValue, parseGroupsText, parseGroupsColumn,
    candidateColumns, bestCandidateColumn, buildNameIndex, nearestStudent,
    resolveTextGroups, candidateDetails, buildPlan, applyPlan,
    MAX_PASTE_LINES, MAX_PASTE_LINE_CHARS
} = await import('./restoreGroups.js');

// Elevrække: navn i kolonnen "Navn", identitet i _rowId.
const student = (rowId, studentName, extra = {}) => ({ _rowId: rowId, Navn: studentName, ...extra });

const CLASS_CSV = [
    student('r1', 'Anna Quist Fassov'),
    student('r2', 'Gustav Føgh'),
    student('r3', 'Melad Sayed'),
    student('r4', 'Sadaq Liban Abdi Hagi-Ali'),
    student('r5', 'Pernille Løvendorf Rørstrøm'),
];

function setClass(data = CLASS_CSV, extra = {}) {
    state.currentClass = {
        filename: 'test.csv',
        columns: ['Navn', 'Klasse', 'Vismandsgrupper'],
        data: data.map(r => ({ ...r })),
        topics: [],
        rules: [],
        separations: [],
        settings: {},
        ...extra
    };
    state.displayColumn = 'Navn';
    state.storedStandardGroups = null;
    state.storedMatrixGroups = null;
    state._undoStack.length = 0;
    return state.currentClass.data;
}

beforeEach(() => {
    savedTopics.clear();
    storageRejects = false;
    window.notifySuccess = vi.fn();
    window.notifyError = vi.fn();
});

// ────────────────────────────────────────────────────────────────────────

describe('parseGroupValue — de fire formater', () => {
    it('læser "Gruppe 6" som gruppe 6 uden emne', () => {
        expect(parseGroupValue('Gruppe 6')).toEqual({ number: 6, topic: null });
        expect(parseGroupValue('  group 6 ')).toEqual({ number: 6, topic: null });
    });

    it('læser et rent tal som gruppenummer', () => {
        expect(parseGroupValue('6')).toEqual({ number: 6, topic: null });
    });

    it('læser "Gruppe 1 - Klima" som nummer og emne', () => {
        expect(parseGroupValue('Gruppe 1 - Klima')).toEqual({ number: 1, topic: 'Klima' });
        expect(parseGroupValue('3 – EU')).toEqual({ number: 3, topic: 'EU' });
    });

    it('læser en ren tekstværdi som emne uden nummer', () => {
        expect(parseGroupValue('Klima')).toEqual({ number: null, topic: 'Klima' });
    });

    it('skærer IKKE et emne over ved dets egen bindestreg', () => {
        // Står der ikke et gruppenavn før stregen, er hele strengen emnet.
        expect(parseGroupValue('EU - og Danmark'))
            .toEqual({ number: null, topic: 'EU - og Danmark' });
    });

    it('giver tom værdi hverken nummer eller emne', () => {
        expect(parseGroupValue('   ')).toEqual({ number: null, topic: null });
    });

    // Del-menuens Excel-fil skriver "Gruppe 1 (Klima)" i kolonnen Stamgruppe
    // (groupLookup i ExportSection.vue). Før blev det et emne uden tal (162.).
    it('læser Excel-eksportens "Gruppe 1 (Klima)" som gruppe 1 med emnet Klima', () => {
        expect(parseGroupValue('Gruppe 1 (Klima)')).toEqual({ number: 1, topic: 'Klima' });
        expect(parseGroupValue('Gruppe 3 (EU - og Danmark)'))
            .toEqual({ number: 3, topic: 'EU - og Danmark' });
        expect(parseGroupValue('Gruppe 2 (EU (og DK))')).toEqual({ number: 2, topic: 'EU (og DK)' });
    });

    it('lader en parentes i et emne være', () => {
        expect(parseGroupValue('Gruppe 1 - Klima (2. del)'))
            .toEqual({ number: 1, topic: 'Klima (2. del)' });
        expect(parseGroupValue('Klima (x)')).toEqual({ number: null, topic: 'Klima (x)' });
    });
});

describe('parseGroupsText', () => {
    const PASTED_TEXT = [
        'Gruppe 1',
        'Anna Quist Fassov',
        'Gustav Føgh',
        '',
        'Gruppe 2',
        'Melad Sayed',
        ''
    ].join('\n');

    it('læser overskrifter og navne', () => {
        const { groups, error } = parseGroupsText(PASTED_TEXT);
        expect(error).toBeNull();
        expect(groups).toHaveLength(2);
        expect(groups[0].number).toBe(1);
        expect(groups[0].names.map(n => n.raw)).toEqual(['Anna Quist Fassov', 'Gustav Føgh']);
        expect(groups[1].names.map(n => n.raw)).toEqual(['Melad Sayed']);
    });

    it('bevarer gruppetallet — også med huller', () => {
        const { groups } = parseGroupsText('Gruppe 3\nAnna\n\nGruppe 7\nBob');
        expect(groups.map(g => g.number)).toEqual([3, 7]);
    });

    // Udskriften deler en gruppe på over 96 elever i stykker med
    // "Gruppe 3 (fortsat)" over det næste (365. gennemsyn).
    it('lægger "Gruppe 3 (fortsat)" fra udskriften til den samme gruppe', () => {
        const { groups } = parseGroupsText('Gruppe 3\nKlima\nAnna\nBo\n\nGruppe 3 (fortsat)\nCecilie\n\nGruppe 4\nDan');
        expect(groups.map(g => g.number)).toEqual([3, 4]);
        expect(groups[0].names.map(n => n.raw)).toEqual(['Klima', 'Anna', 'Bo', 'Cecilie']);
        expect(groups[0].topic).toBe(null);
        // Uden en gruppe 3 før er "(fortsat)" bare en overskrift som før.
        expect(parseGroupsText('Gruppe 3 (fortsat)\nAnna').groups[0].number).toBe(3);
    });

    it('læser emnet efter bindestregen i overskriften', () => {
        const { groups } = parseGroupsText('Gruppe 1 - Klima\nAnna');
        expect(groups[0].topic).toBe('Klima');
    });

    it('læser emnet efter kolon og i parentes, som en lærer selv skriver', () => {
        // Før blev ingen af linjerne læst som overskrifter, og listen gav
        // fejlen "Kunne ikke finde nogen gruppeoverskrifter".
        const { groups, error } = parseGroupsText(
            'Gruppe 1: Klima\nAnna\n\nGruppe 2 (Energi)\nBob\n\nGruppe 3:\nClara\n\nGruppe 4: - EU - og Danmark\nDan');
        expect(error).toBeNull();
        expect(groups.map(g => [g.number, g.topic, g.explicitTopic])).toEqual([
            [1, 'Klima', true], [2, 'Energi', true], [3, null, false], [4, 'EU - og Danmark', true]]);
        expect(groups.map(g => g.names.map(n => n.raw))).toEqual([['Anna'], ['Bob'], ['Clara'], ['Dan']]);
    });

    it('skræller "(fraværende)" af og husker det', () => {
        const { groups } = parseGroupsText('Gruppe 1\nAnna Quist Fassov (fraværende)');
        expect(groups[0].names[0]).toEqual({ raw: 'Anna Quist Fassov', absent: true, gone: false });
    });

    it('skræller matrix-kopiens kilde-parentes af — også med fravær bagefter', () => {
        const { groups } = parseGroupsText(
            'Gruppe 1\nAnna Quist Fassov (Grp 3 - Klima) (fraværende)');
        expect(groups[0].names[0]).toEqual({ raw: 'Anna Quist Fassov', absent: true, gone: false });
    });

    it('rører ikke en parentes midt i navnet', () => {
        const { groups } = parseGroupsText('Gruppe 1\nAnna (Q) Fassov');
        expect(groups[0].names[0].raw).toBe('Anna (Q) Fassov');
    });

    it('melder fejl når der ikke er en eneste overskrift', () => {
        const { groups, error } = parseGroupsText('hej med dig\nog dig');
        expect(groups).toHaveLength(0);
        expect(error).toContain('gruppeoverskrifter');
    });

    it('samler navne før første overskrift som hjemløse', () => {
        const { groups, orphans } = parseGroupsText('Anna\nGruppe 1\nBob');
        expect(orphans).toEqual(['Anna']);
        expect(groups[0].names.map(n => n.raw)).toEqual(['Bob']);
    });
});

describe('nearestStudent', () => {
    const index = buildNameIndex(CLASS_CSV, 'Navn');

    it('finder eleven når et mellemnavn mangler', () => {
        const s = nearestStudent('Sadaq Hagi-Ali', index);
        expect(s.rowId).toBe('r4');
        expect(s.reason).toBe('navnedele');
    });

    it('finder eleven ved en enkelt stavefejl', () => {
        const s = nearestStudent('Gustav Fogh', index);
        expect(s.rowId).toBe('r2');
    });

    it('foreslår intet når to elever ligger lige tæt', () => {
        const doubt = buildNameIndex([
            student('r1', 'Anne Hansen'),
            student('r2', 'Anna Hansen'),
        ], 'Navn');
        expect(nearestStudent('Anny Hansen', doubt)).toBeNull();
    });

    it('foreslår intet når navnet er for langt væk', () => {
        expect(nearestStudent('Bertil Nordmand', index)).toBeNull();
    });

    // Grænsen: den næstbedste skal være MINDST 2 dårligere. Præcis 2 er nok.
    // (Mutationstest 2026-09-24: `< 2` kunne blive til `<= 2` uden at nogen
    // test opdagede det — og så ville en tydelig stavefejl ikke blive rettet.)
    it('finder eleven, når den næstbedste er præcis 2 længere væk', () => {
        const near = buildNameIndex([
            student('r1', 'Karoline Madsen'),   // afstand 1
            student('r2', 'Karina Madsen'),     // afstand 3
        ], 'Navn');
        const s = nearestStudent('Karolin Madsen', near);
        expect(s && s.rowId).toBe('r1');
        expect(s.reason).toBe('stavemåde');
    });

    it('springer elever over der allerede er brugt', () => {
        const s = nearestStudent('Gustav Fogh', index, new Set(['r2']));
        expect(s).toBeNull();
    });

    // 469. gennemsyn: "Jensen" og "Hansen" er kun 2 fra hinanden, så en ny
    // elev blev bundet til en gammel med samme fornavn. Nu måles hvert ord.
    describe('et andet efternavn er ikke en stavefejl', () => {
        const danish = buildNameIndex([
            student('r1', 'Emil Hansen'),
            student('r2', 'Ida Larsen'),
            student('r3', 'Oliver Pedersen'),
            student('r4', 'Freja Kristensen'),
            student('r5', 'Mohammed Ali'),
        ], 'Navn');

        it.each(['Emil Jensen', 'Ida Hansen', 'Emil Hanna'])('%s får intet forslag', (name) => {
            expect(nearestStudent(name, danish)).toBeNull();
        });

        it.each([
            ['Oliver Petersen', 'r3'],
            ['Emil Hnasen', 'r1'],
            ['Emil Hansn', 'r1'],
            ['Freja Christensen', 'r4'],
            ['Muhammad Ali', 'r5'],
        ])('%s er stadig en stavemåde', (name, rowId) => {
            const s = nearestStudent(name, danish);
            expect(s && s.rowId).toBe(rowId);
            expect(s.reason).toBe('stavemåde');
        });
    });
});

// 467. gennemsyn: en klasse med Fornavn og Efternavn har Fornavn under "Vis:"
// (pickDisplayColumn). En indsat liste med fulde navne gav "Tilføj som ny
// elev" for begge Emil'er, og Gendan lavede to ekstra elever.
describe('Gendan med fulde navne, når Vis kun er en del af navnet', () => {
    const parts = [
        { _rowId: 'p1', Fornavn: 'Emil', Efternavn: 'Hansen' },
        { _rowId: 'p2', Fornavn: 'Emil', Efternavn: 'Berg' },
        { _rowId: 'p3', Fornavn: 'Ida', Efternavn: 'Krog' },
        { _rowId: 'p4', Fornavn: 'Maja Sofie', Efternavn: 'Lund' },
    ];
    const cols = ['Fornavn', 'Efternavn'];
    const items = (text, data = parts, vis = 'Fornavn', columns = cols) =>
        resolveTextGroups(parseGroupsText(text).groups, data, vis, [], { columns }).groups.flatMap(g => g.items);

    it('binder fulde navne på Fornavn og Efternavn samlet', () => {
        const r = items('Gruppe 1\nEmil Hansen\nIda Krog\n\nGruppe 2\nEmil Berg\nMaja Sofie Lund');
        expect(r.map(i => [i.status, i.rowId])).toEqual([
            ['bound', 'p1'], ['bound', 'p3'], ['bound', 'p2'], ['bound', 'p4']]);
        // Kortet viser Vis-navnet, som i resten af appen.
        expect(r[0].label).toBe('Emil');
    });

    it('finder kolonnerne af rækkerne, når de ikke er givet', () => {
        const r = resolveTextGroups(parseGroupsText('Gruppe 1\nEmil Berg').groups, parts, 'Fornavn').groups[0].items;
        expect(r[0]).toMatchObject({ status: 'bound', rowId: 'p2' });
    });

    it('lader Vis-navnet vinde over det fulde navn', () => {
        // Appens egen kopi skriver Vis-navnet. To Emil'er er stadig "Hvem er hvem?".
        const r = items('Gruppe 1\nEmil');
        expect(r[0].status).toBe('ambiguous');
        expect(r[0].candidates.map(c => c.rowId)).toEqual(['p1', 'p2']);
    });

    it('gætter ikke mellem to elever med samme fulde navn', () => {
        const twins = [...parts, { _rowId: 'p5', Fornavn: 'Emil', Efternavn: 'Hansen' }];
        const r = items('Gruppe 1\nEmil Hansen', twins);
        expect(r[0].status).toBe('ambiguous');
        expect(r[0].candidates.map(c => c.rowId)).toEqual(['p1', 'p5']);
    });

    it('bruger Navn-kolonnen, når Vis står på Kort navn', () => {
        const data = [
            { _rowId: 'k1', Navn: 'Emil Hansen', 'Kort navn': 'Emil H' },
            { _rowId: 'k2', Navn: 'Emil Berg', 'Kort navn': 'Emil B' },
        ];
        const r = items('Gruppe 1\nEmil Berg\nEmil Hansen', data, 'Kort navn', ['Navn', 'Kort navn']);
        expect(r.map(i => [i.status, i.rowId])).toEqual([['bound', 'k2'], ['bound', 'k1']]);
    });

    // En ny elev med et fornavn, klassen har i forvejen: Vis-navnet "Emil"
    // siger intet, når vi ved, at eleven hedder Emil Hansen.
    it('lader en ny Emil være ny, når der er to Emil\'er', () => {
        const r = items('Gruppe 1\nEmil Jensen');
        expect(r[0]).toMatchObject({ status: 'unmatched', action: 'add', rowId: null });
    });

    it('binder ikke en ny Emil til den eneste Emil i klassen', () => {
        const one = parts.filter(p => p._rowId !== 'p2');
        const r = items('Gruppe 1\nEmil Jensen', one);
        expect(r[0]).toMatchObject({ status: 'unmatched', action: 'add', rowId: null });
    });

    it('skiller to Emil\'er ad på efternavnet, når et mellemnavn mangler i klassen', () => {
        const r = items('Gruppe 1\nEmil Bo Hansen');
        expect(r[0]).toMatchObject({ status: 'unmatched', action: 'bind', rowId: 'p1' });
    });

    it('finder eleven med et mellemnavn ud fra det fulde navn', () => {
        const r = items('Gruppe 1\nIda Marie Krog');
        expect(r[0]).toMatchObject({ status: 'unmatched', action: 'bind', rowId: 'p3' });
        expect(r[0].suggestion.reason).toBe('navnedele');
    });
});

// 468. gennemsyn: "Tilføj som ny elev" skrev hele navnet i Vis-kolonnen.
// Med Fornavn og Efternavn stod "Emil Jensen" i Fornavn med en tom Efternavn,
// og med Vis = "Kort navn" stod det fulde navn som det korte og Navn var tom.
describe('Gendan: en ny elevs navn i klassens navnekolonner', () => {
    const run = (data, columns, vis, text) => {
        setClass(data, { columns });
        state.displayColumn = vis;
        const r = resolveTextGroups(parseGroupsText(text).groups, state.currentClass.data, vis, [], { columns });
        const plan = buildPlan({ groups: r.groups, data: state.currentClass.data, displayColumn: vis,
            markAbsent: false, existingGroups: [] });
        expect(applyPlan(plan)).toBe(true);
        return state.currentClass.data;
    };
    const strip = (rows, cols) => rows.map(r => Object.fromEntries(cols.map(c => [c, r[c]])));

    it('deler navnet på Fornavn og Efternavn, når Vis er Fornavn', () => {
        const cols = ['Fornavn', 'Efternavn'];
        const data = run([
            { _rowId: 'p1', Fornavn: 'Emil', Efternavn: 'Hansen' },
            { _rowId: 'p2', Fornavn: 'Ida', Efternavn: 'Krog' },
        ], cols, 'Fornavn', 'Gruppe 1\nEmil Hansen\nAnna Marie Jensen');
        expect(strip(data, cols)[0]).toEqual({ Fornavn: 'Anna Marie', Efternavn: 'Jensen' });
        expect(data).toHaveLength(3);
    });

    it('bruger Mellemnavn, når klassen har den', () => {
        const cols = ['Fornavn', 'Mellemnavn', 'Efternavn'];
        const data = run([
            { _rowId: 'p1', Fornavn: 'Emil', Mellemnavn: '', Efternavn: 'Hansen' },
        ], cols, 'Efternavn', 'Gruppe 1\nHansen\nAnna Marie Jensen');
        expect(strip(data, cols)[0]).toEqual({ Fornavn: 'Anna', Mellemnavn: 'Marie', Efternavn: 'Jensen' });
    });

    it('et navn på ét ord står i Fornavn som før', () => {
        const cols = ['Fornavn', 'Efternavn'];
        const data = run([{ _rowId: 'p1', Fornavn: 'Emil', Efternavn: 'Hansen' }],
            cols, 'Fornavn', 'Gruppe 1\nEmil\nZara');
        expect(strip(data, cols)[0]).toEqual({ Fornavn: 'Zara', Efternavn: '' });
    });

    it('skriver det fulde navn i Navn og laver det korte, når Vis er Kort navn', () => {
        const cols = ['Navn', 'Kort navn'];
        const data = run([
            { _rowId: 'k1', Navn: 'Emil Hansen', 'Kort navn': 'Emil H.' },
            { _rowId: 'k2', Navn: 'Ida Krog', 'Kort navn': 'Ida' },
        ], cols, 'Kort navn', 'Gruppe 1\nEmil H.\nEmil Berg\nSofie Lund');
        const added = strip(data.slice(0, 2), cols);
        expect(added).toEqual([
            { Navn: 'Emil Berg', 'Kort navn': 'Emil B.' },
            { Navn: 'Sofie Lund', 'Kort navn': 'Sofie' },
        ]);
        // De gamle beholder deres egne korte navne.
        expect(data.find(r => r.Navn === 'Emil Hansen')['Kort navn']).toBe('Emil H.');
    });

    it('det nye korte navn kan skilles fra en elev, der kun har et kort navn (625.)', () => {
        const cols = ['Navn', 'Kort navn'];
        const data = run([
            { _rowId: 'k1', Navn: '', 'Kort navn': 'Emil' },
            { _rowId: 'k2', Navn: 'Ida Krog', 'Kort navn': 'Ida' },
        ], cols, 'Kort navn', 'Gruppe 1\nIda\nEmil\nEmil Berg');
        expect(strip(data, cols)[0]).toEqual({ Navn: 'Emil Berg', 'Kort navn': 'Emil B.' });
    });

    it('deler på Fornavn og Efternavn, når de korte navne er lavet af dem', () => {
        const cols = ['Fornavn', 'Efternavn', 'Kort navn'];
        const data = run([
            { _rowId: 'p1', Fornavn: 'Emil', Efternavn: 'Hansen', 'Kort navn': 'Emil H.' },
            { _rowId: 'p2', Fornavn: 'Ida', Efternavn: 'Krog', 'Kort navn': 'Ida' },
        ], cols, 'Kort navn', 'Gruppe 1\nEmil H.\nEmil Berg');
        expect(strip(data, cols)[0]).toEqual({ Fornavn: 'Emil', Efternavn: 'Berg', 'Kort navn': 'Emil B.' });
    });

    it('et navn på ét ord står i Efternavn, når Vis er Efternavn', () => {
        // Appens egen kopi skriver Vis-navnet: med Vis = Efternavn er hver linje ét ord.
        const cols = ['Fornavn', 'Efternavn'];
        const data = run([{ _rowId: 'p1', Fornavn: 'Emil', Efternavn: 'Hansen' }],
            cols, 'Efternavn', 'Gruppe 1\nHansen\nZara');
        expect(strip(data, cols)[0]).toEqual({ Fornavn: '', Efternavn: 'Zara' });
    });

    it('et navn på to ord står i Mellemnavn, når Vis er Mellemnavn', () => {
        const cols = ['Fornavn', 'Mellemnavn', 'Efternavn'];
        const data = run([{ _rowId: 'p1', Fornavn: 'Emil', Mellemnavn: 'Bo', Efternavn: 'Hansen' }],
            cols, 'Mellemnavn', 'Gruppe 1\nBo\nAnna Jensen');
        expect(strip(data, cols)[0]).toEqual({ Fornavn: '', Mellemnavn: 'Anna Jensen', Efternavn: '' });
    });

    it('en klasse kun med Navn er som før', () => {
        const cols = ['Navn'];
        const data = run([{ _rowId: 'n1', Navn: 'Emil Hansen' }], cols, 'Navn', 'Gruppe 1\nEmil Hansen\nAnna Marie Jensen');
        expect(strip(data, cols)[0]).toEqual({ Navn: 'Anna Marie Jensen' });
    });
});

// 467. gennemsyn: et navn med færre ord, der passer på flere elever, blev
// "Tilføj som ny elev". Nu vælger læreren, som ved ens navne.
describe('et kort navn, der passer på flere elever', () => {
    it('bliver "Hvem er hvem?" og ikke en ny elev', () => {
        const data = [student('r1', 'Emil Hansen'), student('r2', 'Emil Berg'), student('r3', 'Ida Krog')];
        const r = resolveTextGroups(parseGroupsText('Gruppe 1\nEmil\nIda').groups, data, 'Navn').groups[0].items;
        expect(r[0].status).toBe('ambiguous');
        expect(r[0].rowId).toBeNull();
        expect(r[0].candidates.map(c => c.rowId)).toEqual(['r1', 'r2']);
        expect(r[1]).toMatchObject({ status: 'unmatched', action: 'bind', rowId: 'r3' });
        // Uden et valg kan planen ikke bruges.
        const plan = buildPlan({ groups: [{ number: 1, items: r }], data, displayColumn: 'Navn' });
        expect(plan.blocking.join(' ')).toMatch(/passer på flere elever/);
    });

    // 470. gennemsyn: før kunne et tvetydigt navn kun bindes eller springes
    // over. "Emil" alene kan være en ny elev.
    it('kan tilføjes som ny elev, når ingen af dem er den rigtige', () => {
        const data = [student('r1', 'Emil Hansen'), student('r2', 'Emil Berg'), student('r3', 'Ida Krog')];
        const r = resolveTextGroups(parseGroupsText('Gruppe 1\nEmil\nIda').groups, data, 'Navn').groups[0].items;
        r[0].action = 'add';
        const plan = buildPlan({ groups: [{ number: 1, items: r }], data, displayColumn: 'Navn' });
        expect(plan.blocking).toEqual([]);
        expect(plan.newStudents).toEqual([{ name: 'Emil', group: 1 }]);
        expect(plan.groups[0].members).toEqual([{ addName: 'Emil' }, { rowId: 'r3' }]);
        // Skiftes der tilbage til en af eleverne, er den nye elev væk igen.
        r[0].action = 'bind';
        r[0].rowId = 'r2';
        const back = buildPlan({ groups: [{ number: 1, items: r }], data, displayColumn: 'Navn' });
        expect(back.newStudents).toEqual([]);
        expect(back.groups[0].members).toEqual([{ rowId: 'r2' }, { rowId: 'r3' }]);
    });

    it('regner en elev, der allerede er bundet, fra', () => {
        const data = [student('r1', 'Emil Hansen'), student('r2', 'Emil Berg')];
        const r = resolveTextGroups(parseGroupsText('Gruppe 1\nEmil Hansen\nEmil').groups, data, 'Navn').groups[0].items;
        expect(r[0]).toMatchObject({ status: 'bound', rowId: 'r1' });
        expect(r[1]).toMatchObject({ status: 'unmatched', action: 'bind', rowId: 'r2' });
    });
});

describe('resolveTextGroups', () => {
    it('binder entydige navne', () => {
        const { groups } = parseGroupsText('Gruppe 1\nAnna Quist Fassov');
        const r = resolveTextGroups(groups, CLASS_CSV, 'Navn');
        expect(r.groups[0].items[0]).toMatchObject({ status: 'bound', rowId: 'r1' });
    });

    it('er ufølsom for store/små bogstaver og ekstra mellemrum', () => {
        const { groups } = parseGroupsText('Gruppe 1\n  anna   QUIST fassov  ');
        const r = resolveTextGroups(groups, CLASS_CSV, 'Navn');
        expect(r.groups[0].items[0].rowId).toBe('r1');
    });

    it('gætter ALDRIG mellem to elever med samme navn', () => {
        const data = [student('r1', 'Mads Hansen'), student('r2', 'Mads Hansen')];
        const { groups } = parseGroupsText('Gruppe 1\nMads Hansen');
        const r = resolveTextGroups(groups, data, 'Navn');
        expect(r.groups[0].items[0].status).toBe('ambiguous');
        expect(r.groups[0].items[0].rowId).toBeNull();
        expect(r.groups[0].items[0].candidates.map(c => c.rowId)).toEqual(['r1', 'r2']);
    });

    // Før stod det interne id i parentes ("Mads Hansen (r-745df85b…)"), og
    // det kunne læreren ikke kende eleverne fra hinanden på.
    it('skiller ens navne ad med elevens andre celler, ikke med id\'et', () => {
        const data = [
            student('r-aaa', 'Mads Hansen', { Køn: 'Dreng', Karakter: '4', Niveau: 'Lav', Sprog: 'Tysk', _excluded: true }),
            student('r-bbb', 'Mads Hansen', { Køn: 'Dreng', Karakter: '10', Niveau: 'Høj', __MatrixSource__: 'Group 2' })
        ];
        const { groups } = parseGroupsText('Gruppe 1\nMads Hansen');
        const r = resolveTextGroups(groups, data, 'Navn');
        const details = r.groups[0].items[0].candidates.map(c => c.detail);
        expect(details).toEqual(['Dreng, 4, Lav', 'Dreng, 10, Høj']);
        details.forEach(d => expect(d).not.toMatch(/r-|Group|true/));
    });

    it('bruger pladsen i elevlisten, når cellerne ikke skiller eleverne ad', () => {
        const data = [
            student('r0', 'Anna Holm'),
            student('r1', 'Mads Hansen', { Køn: 'Dreng' }),
            student('r2', 'Mads Hansen', { Køn: 'Dreng' }),
            student('r3', 'Mads Hansen')
        ];
        expect(candidateDetails([{ rowId: 'r1', label: 'Mads Hansen' }, { rowId: 'r2', label: 'Mads Hansen' }], data, 'Navn')
            .map(c => c.detail)).toEqual(['nr. 2 i elevlisten', 'nr. 3 i elevlisten']);
        // En elev uden andre celler: også pladsen, for alle.
        expect(candidateDetails([{ rowId: 'r1', label: 'Mads Hansen' }, { rowId: 'r3', label: 'Mads Hansen' }], data, 'Navn')
            .map(c => c.detail)).toEqual(['nr. 2 i elevlisten', 'nr. 4 i elevlisten']);
    });

    it('foreslår nærmeste elev og forvælger den', () => {
        const { groups } = parseGroupsText('Gruppe 1\nGustav Fogh');
        const r = resolveTextGroups(groups, CLASS_CSV, 'Navn');
        const it = r.groups[0].items[0];
        expect(it.status).toBe('unmatched');
        expect(it.action).toBe('bind');
        expect(it.rowId).toBe('r2');
    });

    it('foreslår "tilføj" når ingen elev ligner', () => {
        const { groups } = parseGroupsText('Gruppe 1\nBertil Nordmand');
        const r = resolveTextGroups(groups, CLASS_CSV, 'Navn');
        expect(r.groups[0].items[0].action).toBe('add');
        expect(r.groups[0].items[0].suggestion).toBeNull();
    });

    it('foreslår ikke en elev der allerede er bundet et andet sted', () => {
        const { groups } = parseGroupsText('Gruppe 1\nGustav Føgh\n\nGruppe 2\nGustav Fogh');
        const r = resolveTextGroups(groups, CLASS_CSV, 'Navn');
        expect(r.groups[0].items[0].rowId).toBe('r2');
        expect(r.groups[1].items[0].suggestion).toBeNull();
    });
});

describe('parseGroupsColumn', () => {
    const data = [
        student('r1', 'Anna', { G: 'Gruppe 1' }),
        student('r2', 'Bob', { G: 'Gruppe 6' }),
        student('r3', 'Carl', { G: 'Gruppe 1' }),
        student('r4', 'Dina', { G: '' }),
        student('r5', 'Emil', { G: 'Gruppe 3' }),
    ];

    it('bevarer gruppetallet med huller og sorterer stigende', () => {
        const { groups } = parseGroupsColumn('G', data);
        expect(groups.map(g => g.number)).toEqual([1, 3, 6]);
        expect(groups[0].items.map(i => i.rowId)).toEqual(['r1', 'r3']);
    });

    it('lader tom celle betyde ingen gruppe', () => {
        const { groups } = parseGroupsColumn('G', data);
        const allNamesInPlan = groups.flatMap(g => g.items.map(i => i.rowId));
        expect(allNamesInPlan).not.toContain('r4');
    });

    it('binder direkte på _rowId — aldrig på navnet', () => {
        const duplicateRows = [
            student('r1', 'Mads Hansen', { G: '1' }),
            student('r2', 'Mads Hansen', { G: '2' }),
        ];
        const { groups } = parseGroupsColumn('G', duplicateRows);
        expect(groups[0].items[0].rowId).toBe('r1');
        expect(groups[1].items[0].rowId).toBe('r2');
        expect(groups.every(g => g.items.every(i => i.status === 'bound'))).toBe(true);
    });

    it('læser rene tal som gruppenumre', () => {
        const groupNumber = [
            student('r1', 'Anna', { G: '5' }),
            student('r2', 'Bob', { G: '8' }),
        ];
        expect(parseGroupsColumn('G', groupNumber).groups.map(g => g.number)).toEqual([5, 8]);
    });

    it('nummererer 1..N når værdierne kun er emner', () => {
        const topicList = [
            student('r1', 'Anna', { G: 'Klima' }),
            student('r2', 'Bob', { G: 'EU' }),
            student('r3', 'Carl', { G: 'Klima' }),
        ];
        const { groups } = parseGroupsColumn('G', topicList);
        expect(groups.map(g => g.number)).toEqual([1, 2]);
        expect(groups.map(g => g.topic)).toEqual(['Klima', 'EU']);
    });

    it('læser "Gruppe 1 - Klima" som både nummer og emne', () => {
        const mixed = [
            student('r1', 'Anna', { G: 'Gruppe 1 - Klima' }),
            student('r2', 'Bob', { G: 'Gruppe 2 - EU' }),
        ];
        const { groups } = parseGroupsColumn('G', mixed);
        expect(groups.map(g => [g.number, g.topic])).toEqual([[1, 'Klima'], [2, 'EU']]);
    });

    it('giver værdier uden tal de næste ledige numre', () => {
        const mixed = [
            student('r1', 'Anna', { G: 'Gruppe 2' }),
            student('r2', 'Bob', { G: 'Restgruppen' }),
        ];
        const { groups } = parseGroupsColumn('G', mixed);
        expect(groups.map(g => g.number)).toEqual([2, 3]);
        expect(groups[1].topic).toBe('Restgruppen');
    });
});

describe('candidateColumns', () => {
    const data = [
        student('r1', 'Anna', { Klasse: 'mus', Vismand: 'Gruppe 1' }),
        student('r2', 'Bob', { Klasse: 'ms1', Vismand: 'Gruppe 1' }),
        student('r3', 'Carl', { Klasse: 'mus', Vismand: 'Gruppe 2' }),
        student('r4', 'Dina', { Klasse: 'ms1', Vismand: 'Gruppe 2' }),
    ];
    const columns = ['Navn', 'Klasse', 'Vismand'];

    it('udelader visningskolonnen og programmets egne felter', () => {
        const c = candidateColumns(data, [...columns, '_excluded'], 'Navn');
        expect(c.map(x => x.column)).toEqual(['Klasse', 'Vismand']);
    });

    it('udelader en kolonne med kun én værdi', () => {
        const identicalNames = data.map(r => ({ ...r, Hold: 'A' }));
        const c = candidateColumns(identicalNames, [...columns, 'Hold'], 'Navn');
        expect(c.map(x => x.column)).not.toContain('Hold');
    });

    it('udelader en kolonne med en unik værdi pr. elev', () => {
        const c = candidateColumns(data, columns, 'Klasse');
        expect(c.map(x => x.column)).not.toContain('Navn');
    });

    it('tæller tomme celler med', () => {
        const withEmpty = [...data, student('r5', 'Emil', { Klasse: 'mse', Vismand: '' })];
        const c = candidateColumns(withEmpty, columns, 'Navn');
        expect(c.find(x => x.column === 'Vismand')).toMatchObject({ students: 4, blank: 1 });
    });

    it('markerer om værdierne bærer et gruppetal', () => {
        const c = candidateColumns(data, columns, 'Navn');
        expect(c.find(x => x.column === 'Vismand').numbered).toBe(true);
        expect(c.find(x => x.column === 'Klasse').numbered).toBe(false);
    });

    it('forvælger den kolonne hvis værdier ligner gruppenavne', () => {
        const c = candidateColumns(data, columns, 'Navn');
        expect(bestCandidateColumn(c)).toBe('Vismand');
    });

    it('forvælger IKKE en kategori-kolonne med halvdelen af klassen i hver', () => {
        // Fundet i browseren: "Køn" med 28 elever i to værdier vandt over en
        // rigtig gruppekolonne, dengang målestokken var flest elever pr. gruppe.
        const big = [];
        for (let i = 1; i <= 28; i++) {
            big.push(student('r' + i, 'Elev ' + i, {
                Køn: i % 2 ? 'P' : 'D',
                Grupper: 'Gruppe ' + (1 + (i % 7))
            }));
        }
        const c = candidateColumns(big, ['Navn', 'Køn', 'Grupper'], 'Navn');
        expect(bestCandidateColumn(c)).toBe('Grupper');
    });
});

describe('buildPlan', () => {
    const planFrom = (text, opts = {}) => {
        const data = opts.data || CLASS_CSV;
        const { groups } = parseGroupsText(text);
        const r = resolveTextGroups(groups, data, 'Navn');
        if (opts.ret) opts.ret(r);
        return buildPlan({
            groups: r.groups, data, displayColumn: 'Navn',
            markAbsent: opts.markAbsent !== false,
            existingGroups: opts.existingGroups || []
        });
    };

    it('markerer dem der ikke står på listen som fraværende', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\nGustav Føgh');
        expect(p.willBeAbsent.sort()).toEqual(['r3', 'r4', 'r5']);
    });

    it('sætter en fraværende elev til stede igen når hun står på listen', () => {
        const data = CLASS_CSV.map(r => r._rowId === 'r1' ? { ...r, _excluded: true } : { ...r });
        const p = planFrom('Gruppe 1\nAnna Quist Fassov', { data });
        expect(p.willBePresent).toEqual(['r1']);
    });

    it('blokerer når den samme elev står i to grupper', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\n\nGruppe 2\nAnna Quist Fassov');
        expect(p.duplicates).toHaveLength(1);
        expect(p.blocking.join(' ')).toContain('Anna Quist Fassov');
    });

    it('blokerer når et tvetydigt navn ikke er afgjort', () => {
        const data = [student('r1', 'Mads Hansen'), student('r2', 'Mads Hansen')];
        const p = planFrom('Gruppe 1\nMads Hansen', { data });
        expect(p.blocking.join(' ')).toContain('flere elever');
    });

    it('slipper igennem når læreren HAR valgt hvem det er', () => {
        const data = [student('r1', 'Mads Hansen'), student('r2', 'Mads Hansen')];
        const p = planFrom('Gruppe 1\nMads Hansen', {
            data, ret: r => { r.groups[0].items[0].rowId = 'r2'; }
        });
        expect(p.blocking).toEqual([]);
        expect(p.groups[0].members).toEqual([{ rowId: 'r2' }]);
    });

    it('lægger et ukendt navn op som ny elev', () => {
        const p = planFrom('Gruppe 1\nBertil Nordmand');
        expect(p.newStudents).toEqual([{ name: 'Bertil Nordmand', group: 1 }]);
        expect(p.groups[0].members).toEqual([{ addName: 'Bertil Nordmand' }]);
    });

    it('blokerer et ukendt navn der står i to grupper', () => {
        const p = planFrom('Gruppe 1\nBertil Nordmand\n\nGruppe 2\nBertil Nordmand');
        expect(p.blocking).toEqual(['Bertil Nordmand står i både Gruppe 1 og Gruppe 2.']);
        expect(p.groups.flatMap(g => g.members)).toEqual([
            { addName: 'Bertil Nordmand' },
            { addName: 'Bertil Nordmand' },
        ]);
    });

    // En KENDT elev i flere grupper går en anden vej end et ukendt navn
    // (duplicates, ikke newNameGroups) — den havde ingen test af sin tekst
    // (mutationstest 2026-09-24).
    it('blokerer en kendt elev der står i tre grupper — og nævner alle tre', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\n\nGruppe 2\nAnna Quist Fassov'
            + '\n\nGruppe 3\nAnna Quist Fassov');
        expect(p.blocking).toEqual(['Anna Quist Fassov står i både Gruppe 1, Gruppe 2 og Gruppe 3.']);
    });

    it('blokerer en kendt elev der står to gange i samme gruppe', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\nAnna Quist Fassov');
        expect(p.blocking).toEqual(['Anna Quist Fassov står 2 gange i Gruppe 1.']);
    });

    it('blokerer ukendte navne der kun adskiller sig i mellemrum eller store bogstaver', () => {
        const p = planFrom('Gruppe 1\nBertil Nordmand\n\nGruppe 2\n  bertil  nordmand ');
        expect(p.blocking).toEqual(['Bertil Nordmand står i både Gruppe 1 og Gruppe 2.']);
    });

    it('springer et navn helt over når læreren vælger det', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\nBertil Nordmand', {
            ret: r => { r.groups[0].items[1].action = 'skip'; }
        });
        expect(p.newStudents).toEqual([]);
        expect(p.groups[0].members).toEqual([{ rowId: 'r1' }]);
    });

    it('slår to blokke med SAMME gruppenummer sammen til én', () => {
        // Gruppenummeret ER gruppens identitet ("Group 1" bliver navnet, og
        // emnekort, sletning og Vue-nøgler slår alle op på det). To poster med
        // samme navn gav to kort med samme nøgle.
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\n\nGruppe 1\nGustav Føgh');
        expect(p.groups.map(g => g.name)).toEqual(['Group 1']);
        expect(p.groups[0].members).toEqual([{ rowId: 'r1' }, { rowId: 'r2' }]);
        expect(p.mergedNumbers).toEqual([1]);
        expect(p.blocking).toEqual([]);
    });

    it('siger "står 2 gange i Gruppe 1" — ikke "i både Gruppe 1 og Gruppe 1"', () => {
        // Sker når den samme liste limes ind to gange.
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\nAnna Quist Fassov');
        expect(p.blocking).toEqual(['Anna Quist Fassov står 2 gange i Gruppe 1.']);
    });

    it('lader et tvetydigt navn springe over, så knappen ikke er død for altid', () => {
        const data = [student('r1', 'Mads Hansen'), student('r2', 'Mads Hansen'), student('r3', 'Anna')];
        const blocked = planFrom('Gruppe 1\nAnna\nMads Hansen', { data });
        expect(blocked.blocking.join(' ')).toContain('flere elever');

        const skippedLines = planFrom('Gruppe 1\nAnna\nMads Hansen', {
            data, ret: r => { r.groups[0].items[1].action = 'skip'; }
        });
        expect(skippedLines.blocking).toEqual([]);
        expect(skippedLines.groups[0].members).toEqual([{ rowId: 'r3' }]);
    });

    it('melder en overskrift uden elever under sig', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\n\nGruppe 2');
        expect(p.emptyGroups).toEqual([2]);
        expect(p.groups).toHaveLength(2);
        expect(p.blocking).toEqual([]);   // tomt kort er lovligt, bare værd at nævne
    });

    it('slår også ens numre sammen fra en kolonne ("Gruppe 1" og "1")', () => {
        const mixed = [
            student('r1', 'Anna', { G: 'Gruppe 1' }),
            student('r2', 'Bob', { G: '1' }),
        ];
        const { groups } = parseGroupsColumn('G', mixed);
        const p = buildPlan({ groups, data: mixed, displayColumn: 'Navn' });
        expect(p.groups.map(g => g.name)).toEqual(['Group 1']);
        expect(p.mergedNumbers).toEqual([1]);
    });

    it('advarer når næsten ingen af navnene er i klassen (forkert klasse)', () => {
        const p = planFrom('Gruppe 1\nBertil Nordmand\nCecilie Vang\nDorthe Riis');
        expect(p.mostlyUnknown).toBe(true);
    });

    it('advarer allerede, når præcis halvdelen af navnene er ukendte', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\nGustav Føgh\nMelad Sayed\n'
            + 'Bertil Nordmand\nCecilie Vang\nDorthe Riis');
        expect(p.mostlyUnknown).toBe(true);
    });

    it('advarer IKKE ved en enkelt ny elev i en genkendt liste', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\nGustav Føgh\n'
            + 'Melad Sayed\nSadaq Liban Abdi Hagi-Ali\nBertil Nordmand');
        expect(p.mostlyUnknown).toBe(false);
    });

    it('advarslen forsvinder, når de ukendte springes over i stedet', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov\nBertil Nordmand\n'
            + 'Cecilie Vang\nDorthe Riis', {
            ret: r => { r.groups[0].items.slice(1).forEach(it => { it.action = 'skip'; }); }
        });
        expect(p.mostlyUnknown).toBe(false);
    });

    it('nævner låste grupper der bliver overskrevet', () => {
        const p = planFrom('Gruppe 1\nAnna Quist Fassov', {
            existingGroups: [
                { name: 'Group 3', locked: true, members: [] },
                { name: 'Group 4', locked: false, members: [] }
            ]
        });
        expect(p.replaces).toEqual({ count: 2, lockedNames: ['Gruppe 3'] });
    });

    it('blokerer når der ikke er en eneste elev at placere', () => {
        const p = planFrom('Gruppe 1\nBertil Nordmand', {
            ret: r => { r.groups[0].items[0].action = 'skip'; }
        });
        expect(p.blocking.join(' ')).toContain('ingen elever');
    });
});

describe('applyPlan', () => {
    const restore = (text, opts = {}) => {
        const data = setClass(opts.cls);
        const { groups } = parseGroupsText(text);
        const r = resolveTextGroups(groups, data, 'Navn');
        if (opts.ret) opts.ret(r);
        const plan = buildPlan({
            groups: r.groups, data, displayColumn: 'Navn',
            markAbsent: opts.markAbsent !== false,
            existingGroups: state.storedStandardGroups || []
        });
        return { ok: applyPlan(plan), plan, data: state.currentClass.data };
    };

    // Stamgrupperne skiftes ud; matrixen står. Kun stamgruppernes noter om
    // RESULTATET handler om grupper, der ikke står der længere (106. gennemsyn).
    it('fjerner stamgruppernes resultat-noter, ikke matrixens', () => {
        clearSetupNotices();
        beginRun('standard'); announce('Opsætning'); announce('Resultat stam', 'info', null, true); commitRun();
        beginRun('matrix'); announce('Resultat matrix', 'info', null, true); commitRun();
        restore('Gruppe 1\nAnna Quist Fassov');
        expect(setupNotices.last.standard.map(n => n.text)).toEqual(['Opsætning']);
        expect(setupNotices.last.matrix.map(n => n.text)).toEqual(['Resultat matrix']);
    });

    // 559. gennemsyn: Ctrl+Z tager kun elevlisten tilbage. Ændrer
    // gendannelsen ikke elevlisten, må den ikke lægge et tomt fortryd-trin.
    describe('fortryd-billedet', () => {
        const allFive = 'Gruppe 1\nAnna Quist Fassov\nGustav Føgh\n\nGruppe 2\n'
            + 'Melad Sayed\nSadaq Liban Abdi Hagi-Ali\nPernille Løvendorf Rørstrøm';

        it('lægger intet trin, når alle er med, og ingen skifter fravær', () => {
            restore(allFive);
            expect(state._undoStack.length).toBe(0);
        });

        it('lægger intet trin uden fravær-fluebenet og uden nye elever', () => {
            restore('Gruppe 1\nAnna Quist Fassov', { markAbsent: false });
            expect(state._undoStack.length).toBe(0);
        });

        it('beholder Gentag, når intet blev ændret', () => {
            setClass();
            state._redoStack.length = 0;
            state._redoStack.push([{ _rowId: 'r1', Navn: 'Gammel' }]);
            const { groups } = parseGroupsText(allFive);
            const r = resolveTextGroups(groups, state.currentClass.data, 'Navn');
            const plan = buildPlan({ groups: r.groups, data: state.currentClass.data,
                displayColumn: 'Navn', markAbsent: true, existingGroups: [] });
            applyPlan(plan);
            expect(state._redoStack.length).toBe(1);
            state._redoStack.length = 0;
        });

        it('lægger ét trin, når en elev bliver fraværende', () => {
            restore('Gruppe 1\nAnna Quist Fassov');
            expect(state._undoStack.length).toBe(1);
        });

        it('lægger ét trin, når en fraværende elev kommer tilbage', () => {
            const cls = CLASS_CSV.map(r => ({ ...r, _excluded: r._rowId === 'r3' }));
            restore(allFive, { cls });
            expect(state._undoStack.length).toBe(1);
        });

        it('lægger ét trin, når der kommer en ny elev', () => {
            restore(allFive + '\nBertil Nordmand');
            expect(state._undoStack.length).toBe(1);
        });
    });

    it('skriver grupperne med interne navne og _rowId-medlemmer', () => {
        restore('Gruppe 1\nAnna Quist Fassov\nGustav Føgh\n\nGruppe 6\nMelad Sayed');
        expect(state.storedStandardGroups).toEqual([
            { name: 'Group 1', members: ['r1', 'r2'], locked: false, topic: null },
            { name: 'Group 6', members: ['r3'], locked: false, topic: null },
        ]);
    });

    it('markerer de øvrige elever fraværende — og kun dem', () => {
        const { data } = restore('Gruppe 1\nAnna Quist Fassov');
        const absence = Object.fromEntries(data.map(r => [r._rowId, !!r._excluded]));
        expect(absence).toEqual({ r1: false, r2: true, r3: true, r4: true, r5: true });
    });

    it('lader fraværet være når fluebenet er slået fra', () => {
        const cls = CLASS_CSV.map(r => ({ ...r, _excluded: r._rowId === 'r5' }));
        const { data } = restore('Gruppe 1\nAnna Quist Fassov', { cls, markAbsent: false });
        expect(data.find(r => r._rowId === 'r2')._excluded).toBeFalsy();
        expect(data.find(r => r._rowId === 'r5')._excluded).toBe(true);
    });

    // "(fraværende)" er appens egen markering i den kopierede liste. Indtil
    // 23/9 blev den læst og smidt væk, så gendannelsen satte eleven til stede.
    it('holder en elev med "(fraværende)" på listen fraværende — men i gruppen', () => {
        const { plan, data } = restore('Gruppe 1\nAnna Quist Fassov\nGustav Føgh (fraværende)');
        expect(plan.willStayAbsent).toEqual(['r2']);
        expect(plan.willBeAbsent).not.toContain('r2');
        expect(state.storedStandardGroups[0].members).toEqual(['r1', 'r2']);
        expect(data.find(r => r._rowId === 'r2')._excluded).toBe(true);
        expect(data.find(r => r._rowId === 'r1')._excluded).toBe(false);
    });

    it('sætter ikke en fraværende elev til stede, når listen også siger fraværende', () => {
        const cls = CLASS_CSV.map(r => ({ ...r, _excluded: r._rowId === 'r2' }));
        const { plan, data } = restore('Gruppe 1\nGustav Føgh (fraværende)\nAnna Quist Fassov', { cls });
        expect(plan.willBePresent).toEqual([]);
        expect(data.find(r => r._rowId === 'r2')._excluded).toBe(true);
    });

    it('opretter en ny elev med "(fraværende)" som fraværende', () => {
        const { data } = restore('Gruppe 1\nAnna Quist Fassov\nBertil Nordmand (fraværende)');
        const fresh = data.find(r => r.Navn === 'Bertil Nordmand');
        expect(fresh._excluded).toBe(true);
        expect(state.storedStandardGroups[0].members).toContain(fresh._rowId);
    });

    it('rører ikke fraværet for "(fraværende)", når fluebenet er slået fra', () => {
        const { data } = restore('Gruppe 1\nAnna Quist Fassov\nGustav Føgh (fraværende)',
            { markAbsent: false });
        expect(data.find(r => r._rowId === 'r2')._excluded).toBeFalsy();
    });

    it('opretter nye elever med navnet i visningskolonnen', () => {
        const { data } = restore('Gruppe 1\nAnna Quist Fassov\nBertil Nordmand');
        const fresh = data.find(r => r.Navn === 'Bertil Nordmand');
        expect(fresh).toBeTruthy();
        expect(fresh._rowId).toMatch(ROW_ID_PATTERN);
        expect(fresh.Klasse).toBe('');   // tom celle, ikke en kategori
        expect(state.storedStandardGroups[0].members).toContain(fresh._rowId);
    });

    it('holder nye elever i lærerens rækkefølge øverst i listen', () => {
        const { data } = restore('Gruppe 1\nBertil Nordmand\nCecilie Vang');
        expect(data.slice(0, 2).map(r => r.Navn)).toEqual(['Bertil Nordmand', 'Cecilie Vang']);
    });

    it('gemmer emnet og fletter det ind i klassens emneliste', () => {
        restore('Gruppe 1 - Klima\nAnna Quist Fassov\n\nGruppe 2 - EU\nGustav Føgh');
        expect(state.storedStandardGroups.map(g => g.topic)).toEqual(['Klima', 'EU']);
        expect(savedTopics.get('S_Group 1')).toBe('Klima');
        expect(state.currentClass.topics).toEqual(['Klima', 'EU']);
    });

    it('gør IKKE en kategori-kolonnes værdier til klassens emner', () => {
        // Fundet i browseren 27/8: gendan fra "Aktivitetsniveau" (Høj/Middel/
        // Lav), og klassen fik pludselig tre emner. Så rundede hver senere
        // generering gruppeantallet til et multiplum af 3, og der stod en
        // advarsel om en indstilling læreren aldrig havde foretaget.
        const cls = [
            student('r1', 'Anna', { Niveau: 'Høj' }),
            student('r2', 'Bob', { Niveau: 'Lav' }),
        ];
        const data = setClass(cls);
        const { groups } = parseGroupsColumn('Niveau', data);
        const plan = buildPlan({ groups, data, displayColumn: 'Navn' });

        expect(plan.newTopics).toEqual([]);
        applyPlan(plan);

        // Mærkaten står stadig på kortet …
        expect(state.storedStandardGroups.map(g => g.topic)).toEqual(['Høj', 'Lav']);
        // … men klassens emneliste er urørt.
        expect(state.currentClass.topics).toEqual([]);
    });

    it('gør derimod "Gruppe 1 - Klima" i en kolonne til et rigtigt emne', () => {
        const cls = [
            student('r1', 'Anna', { Runde: 'Gruppe 1 - Klima' }),
            student('r2', 'Bob', { Runde: 'Gruppe 2 - EU' }),
        ];
        const data = setClass(cls);
        const { groups } = parseGroupsColumn('Runde', data);
        const plan = buildPlan({ groups, data, displayColumn: 'Navn' });

        expect(plan.newTopics).toEqual(['Klima', 'EU']);
        applyPlan(plan);
        expect(state.currentClass.topics).toEqual(['Klima', 'EU']);
    });

    it('melder kun de emner der FAKTISK er nye', () => {
        const cls = [
            student('r1', 'Anna', { Runde: 'Gruppe 1 - Klima' }),
            student('r2', 'Bob', { Runde: 'Gruppe 2 - EU' }),
        ];
        const data = setClass(cls);
        const { groups } = parseGroupsColumn('Runde', data);
        // Case-ufølsomt, som fletningen selv.
        const plan = buildPlan({ groups, data, displayColumn: 'Navn', classTopics: ['klima'] });
        expect(plan.newTopics).toEqual(['EU']);
    });

    it('tilføjer ikke et emne klassen allerede har — uanset store/små bogstaver', () => {
        setClass(undefined, { topics: ['klima'] });
        const { groups } = parseGroupsText('Gruppe 1 - Klima\nAnna Quist Fassov');
        const r = resolveTextGroups(groups, state.currentClass.data, 'Navn');
        applyPlan(buildPlan({
            groups: r.groups, data: state.currentClass.data, displayColumn: 'Navn'
        }));
        expect(state.currentClass.topics).toEqual(['klima']);
        // … og gruppen får klassens stavemåde. Emnevælgeren på kortet matcher
        // præcist, så "Klima" mod en emneliste med "klima" gav et TOMT mærkat.
        expect(state.storedStandardGroups[0].topic).toBe('klima');
        expect(savedTopics.get('S_Group 1')).toBe('klima');
    });

    it('lægger "Klima" og "klima" fra samme liste ind som ÉT emne', () => {
        // Forhåndsvisningen (newTopics) sagde ét emne; fletningen tilføjede to,
        // fordi den ikke huskede de emner, den selv lige havde lagt til.
        const { plan } = restore('Gruppe 1 - Klima\nAnna Quist Fassov\n\nGruppe 2 - klima\nGustav Føgh');
        expect(plan.newTopics).toEqual(['Klima']);
        expect(state.currentClass.topics).toEqual(['Klima']);
        expect(state.storedStandardGroups.map(g => g.topic)).toEqual(['Klima', 'Klima']);
    });

    it('lægger et fortryd-punkt og en kørsel FØR den overskriver', async () => {
        const { pushRun } = await import('./runHistory.js');
        restore('Gruppe 1\nAnna Quist Fassov');
        expect(state._undoStack.length).toBe(1);
        expect(pushRun).toHaveBeenCalled();
    });

    it('markerer matrixen forældet', () => {
        state.matrixSourceFingerprint = 'noget-gammelt';
        restore('Gruppe 1\nAnna Quist Fassov');
        expect(state.matrixGroupsStale).toBe(true);
        expect(state.matrixSourceFingerprint).toBeNull();
    });

    it('udfører ikke en plan der er blokeret', () => {
        const { ok } = restore('Gruppe 1\nAnna Quist Fassov\n\nGruppe 2\nAnna Quist Fassov');
        expect(ok).toBe(false);
        expect(state.storedStandardGroups).toBeNull();
    });

    it('kvitterer ikke som gemt når lagerpladsen er fuld', () => {
        storageRejects = true;
        restore('Gruppe 1\nAnna Quist Fassov');
        expect(window.notifyError).toHaveBeenCalled();
        expect(window.notifySuccess).not.toHaveBeenCalled();
    });

    // 520. gennemsyn: klassen (nye elever, fravær, emner) er den største
    // nøgle og kan blive afvist, mens grupperne gemmes. Gemmet har allerede
    // vist den røde besked, og den grønne kvittering må ikke stå under den.
    it('kvitterer ikke som gemt, når klassen blev afvist, men grupperne gemt', async () => {
        const { autoSave } = await import('./classActions.js');
        autoSave.mockReturnValueOnce(Promise.resolve({ error: 'Lagerplads fuld! Slet nogle klasser.', storageFull: true }));
        const { ok } = restore('Gruppe 1\nAnna Quist Fassov\nHelt Ny Elev');
        expect(ok).toBe(true);
        await Promise.resolve();
        await Promise.resolve();
        expect(window.notifySuccess).not.toHaveBeenCalled();
    });

    it('kvitterer grønt, når både klassen og grupperne er gemt', async () => {
        const { autoSave } = await import('./classActions.js');
        autoSave.mockReturnValueOnce(Promise.resolve({ success: true }));
        restore('Gruppe 1\nAnna Quist Fassov');
        await Promise.resolve();
        await Promise.resolve();
        expect(window.notifySuccess).toHaveBeenCalledWith(expect.stringContaining('1 gruppe gendannet'));
    });

    it('gendanner lige så godt fra en kolonne', () => {
        const cls = [
            student('r1', 'Anna', { Vismandsgrupper: 'Gruppe 1' }),
            student('r2', 'Bob', { Vismandsgrupper: 'Gruppe 6' }),
            student('r3', 'Carl', { Vismandsgrupper: 'Gruppe 1' }),
            student('r4', 'Emil', { Vismandsgrupper: '' }),
        ];
        const data = setClass(cls);
        const { groups } = parseGroupsColumn('Vismandsgrupper', data);
        const plan = buildPlan({ groups, data, displayColumn: 'Navn' });
        expect(applyPlan(plan)).toBe(true);
        expect(state.storedStandardGroups).toEqual([
            { name: 'Group 1', members: ['r1', 'r3'], locked: false, topic: null },
            { name: 'Group 6', members: ['r2'], locked: false, topic: null },
        ]);
        expect(state.currentClass.data.find(r => r._rowId === 'r4')._excluded).toBe(true);
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Lofterne — teksten der IKKE er en gruppeliste
//
// Import har altid haft MAX_ROWS_PER_CLASS, og backup-gendannelse fik det
// samme værn ved sikkerhedsreviewet. Den indsatte liste havde intet: hvert
// afsnit blev slået op mod hver eneste elev med Levenshtein-afstand på
// skærmens egen tråd (50.000 linjer mod 300 elever = 33 sekunder frossen
// fane), og navne der ikke passede kunne skrives ind som nye elever uden
// grænse.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('restoreGroups — lofter på den indsatte tekst', () => {
    it('afviser en tekst med for mange linjer', () => {
        const lines = ['Gruppe 1'];
        for (let i = 0; i < MAX_PASTE_LINES; i++) lines.push(`Navn Nummer ${i}`);
        const res = parseGroupsText(lines.join('\n'));
        expect(res.groups).toEqual([]);
        expect(res.error).toContain('for lang');
        expect(res.error).toContain(String(MAX_PASTE_LINES));
    });

    it('lader en liste på præcis loftet slippe igennem', () => {
        const lines = ['Gruppe 1'];
        while (lines.length < MAX_PASTE_LINES) lines.push(`Navn Nummer ${lines.length}`);
        const res = parseGroupsText(lines.join('\n'));
        expect(res.error).toBe(null);
        expect(res.groups[0].names.length).toBe(MAX_PASTE_LINES - 1);
    });

    it('afviser en linje der er for lang til at være et navn', () => {
        const res = parseGroupsText(`Gruppe 1\n${'A'.repeat(MAX_PASTE_LINE_CHARS + 1)}`);
        expect(res.groups).toEqual([]);
        expect(res.error).toContain('tegn');
    });

    it('tomme linjer tæller ikke med i loftet', () => {
        const lines = ['Gruppe 1'];
        for (let i = 0; i < 10; i++) lines.push('Navn ' + i, '', '   ', '');
        const res = parseGroupsText(lines.join('\n'));
        expect(res.error).toBe(null);
        expect(res.groups[0].names.length).toBe(10);
    });

    it('blokerer en plan der ville sprænge klassens elevloft', () => {
        // 5 elever i klassen. 600 navne der ikke findes → alle sat til "add".
        const data = setClass(CLASS_CSV);
        const groups = [{
            number: 1,
            items: Array.from({ length: 600 }, (_, i) => ({
                raw: `Ukendt Elev ${i}`, status: 'unmatched', action: 'add'
            }))
        }];
        const plan = buildPlan({ groups, data, displayColumn: 'Navn' });
        expect(plan.blocking.some(b => b.includes('maks 500'))).toBe(true);
        expect(applyPlan(plan)).toBe(false);
        // Elevlisten er urørt.
        expect(state.currentClass.data.length).toBe(5);
    });

    it('blokerer ikke en almindelig liste med et par nye navne', () => {
        const data = setClass(CLASS_CSV);
        const parsed = parseGroupsText('Gruppe 1\nAnna Quist Fassov\nHelt Ny Elev');
        const { groups } = resolveTextGroups(parsed.groups, data, 'Navn');
        groups[0].items.forEach(it => { if (it.status === 'unmatched') it.action = 'add'; });
        const plan = buildPlan({ groups, data, displayColumn: 'Navn' });
        expect(plan.blocking).toEqual([]);
    });
});

// ────────────────────────────────────────────────────────────────────────
// 162. gennemsyn: appens egne udgange læst tilbage
// ────────────────────────────────────────────────────────────────────────

describe('Gendan fra Del-menuens Excel-kolonne "Stamgruppe"', () => {
    const exported = [
        student('r1', 'Anna Quist Fassov', { Stamgruppe: 'Gruppe 1 (Klima)', Køn: 'Pige' }),
        student('r2', 'Gustav Føgh', { Stamgruppe: 'Gruppe 1 (Klima)', Køn: 'Dreng' }),
        student('r3', 'Melad Sayed', { Stamgruppe: 'Gruppe 2', Køn: 'Dreng' }),
        student('r4', 'Sadaq Liban Abdi Hagi-Ali', { Stamgruppe: 'Gruppe 2', Køn: 'Pige' }),
        student('r5', 'Pernille Løvendorf Rørstrøm', { Stamgruppe: 'Gruppe 3 (EU - og Danmark)', Køn: 'Pige' }),
    ];

    it('beholder gruppernes numre og emner', () => {
        const { groups } = parseGroupsColumn('Stamgruppe', exported);
        expect(groups.map(g => [g.number, g.topic, g.explicitTopic, g.items.map(i => i.rowId)])).toEqual([
            [1, 'Klima', true, ['r1', 'r2']],
            [2, null, false, ['r3', 'r4']],
            [3, 'EU - og Danmark', true, ['r5']],
        ]);
    });

    it('regner kolonnen for nummereret, så den står forvalgt', () => {
        const cands = candidateColumns(exported, ['Navn', 'Køn', 'Stamgruppe'], 'Navn');
        expect(cands.find(c => c.column === 'Stamgruppe').numbered).toBe(true);
        expect(bestCandidateColumn(cands)).toBe('Stamgruppe');
    });
});

describe('Gendan fra teksten på udskriften', () => {
    // Præcis som Chromium gav document.body.innerText på udskriften (Del →
    // Udskriv) 16/11 2026, med testklassens navne og et emne, en fraværende
    // elev og en matrix nedenunder. Tomme linjer og versaler er bevaret.
    const PRINTED = 'GRUPPEOVERSIGT\nProbe\n16. november 2026\n5 elever · 2 stamgrupper\nSTAMGRUPPER\n'
        + 'Gruppe 1\n\nKlima\n\nAnna Quist Fassov fraværende\nGustav Føgh\n'
        + 'Gruppe 2\nMelad Sayed\nSadaq Liban Abdi Hagi-Ali\nPernille Løvendorf Rørstrøm\n'
        + 'RUNDE 2 · MATRIXGRUPPER\nGruppe 1\nAnna Quist Fassov\nfra\nKlima\nGustav Føgh\nfra\nGrp 2\n'
        + 'Gruppe 2\nIngen elever\nUdskriv';

    const read = (text, topics = ['Klima']) => {
        const data = setClass(CLASS_CSV, { topics });
        const parsed = parseGroupsText(text);
        const r = resolveTextGroups(parsed.groups, data, 'Navn', topics);
        const plan = buildPlan({ groups: r.groups, data, displayColumn: 'Navn', classTopics: topics });
        return { parsed, r, plan, data };
    };

    it('giver stamgrupperne tilbage uden nye elever og uden at blande matrixen ind', () => {
        const { parsed, plan } = read(PRINTED);
        expect(parsed.skippedMatrix).toBe(true);
        expect(plan.newStudents).toEqual([]);
        expect(plan.mergedNumbers).toEqual([]);
        expect(plan.blocking).toEqual([]);
        expect(plan.groups.map(g => [g.number, g.topic, g.members.map(m => m.rowId)])).toEqual([
            [1, 'Klima', ['r1', 'r2']],
            [2, null, ['r3', 'r4', 'r5']],
        ]);
    });

    it('holder en elev med "fraværende" bag navnet fraværende', () => {
        const { plan } = read(PRINTED);
        expect(plan.willStayAbsent).toEqual(['r1']);
        expect(plan.willBePresent).toEqual([]);
    });

    it('springer "Ingen elever" og "Udskriv" over', () => {
        const { plan } = read('Gruppe 1\nAnna Quist Fassov\nGruppe 2\nIngen elever\nUdskriv');
        expect(plan.newStudents).toEqual([]);
        expect(plan.emptyGroups).toEqual([2]);
    });

    it('gør kun linjen til et emne, når den er et af klassens emner', () => {
        // "Vand" er ikke et emne i klassen: den gættes ikke væk, men står som
        // et ukendt navn, læreren selv tager stilling til.
        const { r } = read('Gruppe 1\nVand\nAnna Quist Fassov', ['Klima']);
        expect(r.groups[0].topic).toBe(null);
        expect(r.groups[0].items.map(i => [i.raw, i.status])).toEqual([
            ['Vand', 'unmatched'], ['Anna Quist Fassov', 'bound'],
        ]);
    });

    it('lader en elev, der hedder det samme som et emne, være en elev', () => {
        const { r } = read('Gruppe 1\nGustav Føgh\nAnna Quist Fassov', ['Gustav Føgh']);
        expect(r.groups[0].topic).toBe(null);
        expect(r.groups[0].items.map(i => i.rowId)).toEqual(['r2', 'r1']);
    });

    it('rører ikke en overskrift, der allerede har et emne', () => {
        const { r } = read('Gruppe 1 - Klima\nKlima\nAnna Quist Fassov');
        expect(r.groups[0].topic).toBe('Klima');
        expect(r.groups[0].items[0]).toMatchObject({ raw: 'Klima', status: 'unmatched' });
    });

    it('stopper ikke ved en matrix-overskrift før den første gruppe', () => {
        const { parsed } = read('MATRIXGRUPPER\nGruppe 1\nAnna Quist Fassov');
        expect(parsed.skippedMatrix).toBe(false);
        expect(parsed.groups).toHaveLength(1);
    });
});

describe('candidateDetails med klassens kolonner', () => {
    // Højreklik "Skjul indhold" på en kolonne: klassen kan se skærmen, så
    // en skjult karakter må ikke stå i "Hvem er hvem?".
    it('springer skjulte kolonner over', () => {
        const data = [
            { _rowId: 'r1', Navn: 'Mads Hansen', Karakter: '4', Køn: 'Dreng', Niveau: 'Lav' },
            { _rowId: 'r2', Navn: 'Mads Hansen', Karakter: '10', Køn: 'Dreng', Niveau: 'Høj' },
        ];
        const hits = [{ rowId: 'r1', label: 'Mads Hansen' }, { rowId: 'r2', label: 'Mads Hansen' }];
        const opts = { columns: ['Navn', 'Karakter', 'Køn', 'Niveau'], hiddenColumns: ['Karakter'] };
        expect(candidateDetails(hits, data, 'Navn', opts).map(c => c.detail)).toEqual(['Dreng, Lav', 'Dreng, Høj']);
        // Kolonnerækkefølgen er elevlistens, ikke rækkens.
        expect(candidateDetails(hits, data, 'Navn', { columns: ['Navn', 'Niveau', 'Køn'] })
            .map(c => c.detail)).toEqual(['Lav, Dreng', 'Høj, Dreng']);
    });
});

describe('udmeldte elever (forslag W1)', () => {
    it('mærket "ikke i klassen" fra Kopiér og udskriften fjernes fra navnet', () => {
        const { groups } = parseGroupsText('Gruppe 1\nAnna\nDorte (ikke i klassen)\n\nGruppe 2\nBo ikke i klassen');
        expect(groups[0].names.map(n => n.raw)).toEqual(['Anna', 'Dorte']);
        expect(groups[1].names.map(n => n.raw)).toEqual(['Bo']);
        expect(groups[0].names[1].absent).toBe(false);
    });
});

// En elev, der er slettet fra klassen, står i Kopiér-teksten som "Dorte
// (ikke i klassen)". Gendannes teksten senere, findes rækken ikke. Før blev
// linjen et ukendt navn med "Tilføj som ny elev" valgt, så den slettede elev
// kom tilbage i elevlisten, eller "Er det …?" valgt med en ANDEN elev, der
// staves næsten ens (404. gennemsyn).
describe('udmeldte elever i en gendannet tekst (404. gennemsyn)', () => {
    const data = [student('r1', 'Anna Quist Fassov'), student('r2', 'Dorthe Hansen')];

    it('en udmeldt elev uden række springes over, ikke tilføjet', () => {
        const { groups } = parseGroupsText('Gruppe 1\nAnna Quist Fassov\nBo Jensen (ikke i klassen)');
        const r = resolveTextGroups(groups, data, 'Navn');
        const bo = r.groups[0].items[1];
        expect(bo).toMatchObject({ raw: 'Bo Jensen', gone: true, status: 'unmatched', action: 'skip' });
        const plan = buildPlan({ groups: r.groups, data, displayColumn: 'Navn' });
        expect(plan.newStudents).toEqual([]);
        expect(plan.groups[0].members).toEqual([{ rowId: 'r1' }]);
    });

    it('en udmeldt elev bliver ikke foreslået som en anden elev med næsten samme navn', () => {
        const { groups } = parseGroupsText('Gruppe 1\nDorte Hansen ikke i klassen');
        const r = resolveTextGroups(groups, data, 'Navn');
        const dorte = r.groups[0].items[0];
        expect(dorte.suggestion).toBeNull();
        expect(dorte.action).toBe('skip');
        expect(dorte.rowId).toBeNull();
    });

    it('er sletningen fortrudt, og eleven står i klassen igen, bindes eleven som før', () => {
        const { groups } = parseGroupsText('Gruppe 1\nDorthe Hansen (ikke i klassen)');
        const r = resolveTextGroups(groups, data, 'Navn');
        expect(r.groups[0].items[0]).toMatchObject({ status: 'bound', rowId: 'r2' });
    });

    it('læreren kan stadig vælge "Tilføj som ny elev"', () => {
        const { groups } = parseGroupsText('Gruppe 1\nBo Jensen (ikke i klassen)');
        const r = resolveTextGroups(groups, data, 'Navn');
        r.groups[0].items[0].action = 'add';
        const plan = buildPlan({ groups: r.groups, data, displayColumn: 'Navn' });
        expect(plan.newStudents).toEqual([{ name: 'Bo Jensen', group: 1 }]);
    });

    it('et almindeligt ukendt navn er stadig "Tilføj som ny elev"', () => {
        const { groups } = parseGroupsText('Gruppe 1\nBo Jensen');
        const r = resolveTextGroups(groups, data, 'Navn');
        expect(r.groups[0].items[0]).toMatchObject({ gone: false, action: 'add' });
    });
});

// 472. gennemsyn: en gruppeliste, som en lærer selv har skrevet i Word,
// Docs eller en mail. "Gruppe 1: Anna, Bo" blev til emnet "Anna, Bo" og en
// tom gruppe, og listetegn foran navnene blev kun fundet som stavemåder.
describe('Gendan en liste, læreren selv har skrevet (472.)', () => {
    const data = [
        student('a', 'Anna Holm'), student('b', 'Bo Berg'), student('c', 'Carl Lund'),
        student('h', 'Hansen, Bo'), student('i', 'Ida Bjerre'),
    ];
    const resolve = (text, topics = []) => resolveTextGroups(parseGroupsText(text).groups, data, 'Navn', topics);
    const bound = (g) => g.items.map(it => [it.raw, it.status, it.rowId]);

    it('læser navnene efter kolonet som gruppens elever, ikke som emnet', () => {
        const r = resolve('Gruppe 1: Anna Holm, Bo Berg og Carl Lund\nGruppe 2: Ida Bjerre; Hansen, Bo');
        expect(r.groups[0].topic).toBeNull();
        expect(bound(r.groups[0])).toEqual([
            ['Anna Holm', 'bound', 'a'], ['Bo Berg', 'bound', 'b'], ['Carl Lund', 'bound', 'c']]);
        expect(bound(r.groups[1])).toEqual([['Ida Bjerre', 'bound', 'i'], ['Hansen, Bo', 'bound', 'h']]);
    });

    it('beholder emnet foran et kolon og et enkelt navn efter overskriften', () => {
        const r = resolve('Gruppe 1 - Klima: Anna Holm, Bo Berg\nGruppe 2: Ida Bjerre');
        expect(r.groups[0].topic).toBe('Klima');
        expect(r.groups[0].explicitTopic).toBe(true);
        expect(bound(r.groups[0]).map(x => x[2])).toEqual(['a', 'b']);
        expect(r.groups[1].topic).toBeNull();
        expect(bound(r.groups[1])).toEqual([['Ida Bjerre', 'bound', 'i']]);
    });

    it('lader et rigtigt emne med komma være et emne', () => {
        const r = resolve('Gruppe 1: Klima, energi og miljø\nAnna Holm\nGruppe 2: EU, Danmark\nBo Berg');
        expect(r.groups[0].topic).toBe('Klima, energi og miljø');
        expect(r.groups[1].topic).toBe('EU, Danmark');
        expect(bound(r.groups[0])).toEqual([['Anna Holm', 'bound', 'a']]);
        // Også når gruppen er tom: emnet bliver ikke til elever.
        const empty = resolve('Gruppe 1: Klima, energi og miljø\nGruppe 2: Anna Holm, Mette Mus, Rasmus Ræv');
        expect(empty.groups[0].topic).toBe('Klima, energi og miljø');
        expect(empty.groups[0].items).toEqual([]);
        expect(empty.groups[1].topic).toBe('Anna Holm, Mette Mus, Rasmus Ræv');
    });

    it('deler en navnelinje med komma, men ikke "Hansen, Bo"', () => {
        const r = resolve('Gruppe 1\nAnna Holm, Bo Berg (fraværende)\nHansen, Bo');
        expect(bound(r.groups[0])).toEqual([
            ['Anna Holm', 'bound', 'a'], ['Bo Berg', 'bound', 'b'], ['Hansen, Bo', 'bound', 'h']]);
        // Fraværet bag linjen hører kun til det sidste navn.
        expect(r.groups[0].items.map(it => it.absent)).toEqual([false, true, false]);
    });

    it('deler ikke en linje, hvor de fleste stykker ikke er elever', () => {
        const r = resolve('Gruppe 1\nAnna Holm, Mette Mus, Rasmus Ræv');
        expect(r.groups[0].items).toHaveLength(1);
    });

    it('fjerner listetegn og listenumre foran navnene', () => {
        const r = resolve('Gruppe 1\n1. Anna Holm\n2) Bo Berg\n3.\tCarl Lund\nGruppe 2\n• Ida Bjerre\n- Hansen, Bo');
        expect(bound(r.groups[0])).toEqual([
            ['Anna Holm', 'bound', 'a'], ['Bo Berg', 'bound', 'b'], ['Carl Lund', 'bound', 'c']]);
        expect(bound(r.groups[1])).toEqual([['Ida Bjerre', 'bound', 'i'], ['Hansen, Bo', 'bound', 'h']]);
    });

    it('fjerner ikke en bindestreg inde i et navn', () => {
        const d = [student('s', 'Sara El-Amin')];
        const r = resolveTextGroups(parseGroupsText('Gruppe 1\nSara El-Amin').groups, d, 'Navn');
        expect(r.groups[0].items[0]).toMatchObject({ status: 'bound', rowId: 's' });
    });
});

// 647. gennemsyn (25/12 2026): et tal foran navnet er kun et listenummer, når
// klassen ikke selv har det i navnet.
describe('Gendan: tal og listetegn foran navnene (647.)', () => {
    const classOf = (...names) => names.map((n, i) => student('s' + i, n));
    const std = classOf('Anna Holm', 'Bo Berg', 'Carl Lund', 'Ida Bjerre');
    const resolve = (text, data = std, topics = []) =>
        resolveTextGroups(parseGroupsText(text).groups, data, 'Navn', topics).groups;
    const flat = (groups) => groups.flatMap(g => g.items.map(it => [it.raw, it.status, it.rowId]));

    it('læser "1.Anna", "1 Anna", "(1) Anna" og "1<tab>Anna" som eleven, ikke som en ny', () => {
        expect(flat(resolve('Gruppe 1\n1.Anna Holm\n2 Bo Berg\nGruppe 2\n(1) Carl Lund\n2\tIda Bjerre'))).toEqual([
            ['Anna Holm', 'bound', 's0'], ['Bo Berg', 'bound', 's1'],
            ['Carl Lund', 'bound', 's2'], ['Ida Bjerre', 'bound', 's3']]);
        expect(flat(resolve('Gruppe 1: 1.Anna Holm, 2.Bo Berg\nGruppe 2\n1.Carl Lund, 2.Ida Bjerre')).map(x => x[2]))
            .toEqual(['s0', 's1', 's2', 's3']);
    });

    it('appens egen kopi af en klasse med tal eller punkttegn i navnene kan gendannes', async () => {
        const { buildGroupTable } = await import('./groupExport.js');
        // Samme tekst som buildGroupsClipboardText (groupActions.js).
        const copyText = () => buildGroupTable(false).map(g => [g.heading, ...g.members].join('\n')).join('\n\n');
        for (const names of [['1. elev', '2. elev', '3. elev'], ['1. Anna Holm', '2. Bo Berg', '3. Ida'],
            ['• Anna Holm', '- Bo Berg', '• Ida'], ['1', '2', '3']]) {
            const data = setClass(classOf(...names));
            data[1]._excluded = true;
            state.storedStandardGroups = [
                { name: 'Group 1', members: ['s0', 's1'] }, { name: 'Group 2', members: ['s2'] }];
            const groups = resolve(copyText(), data);
            expect(flat(groups)).toEqual(names.map((n, i) => [n, 'bound', 's' + i]));
            expect(groups[0].items.map(it => it.absent)).toEqual([false, true]);
        }
    });

    it('findes eleven både med og uden tallet, gælder linjen, som den står', () => {
        const both = classOf('Anna Holm', '1. Anna Holm');
        expect(flat(resolve('Gruppe 1\n1. Anna Holm\nGruppe 2\nAnna Holm', both)).map(x => x[2])).toEqual(['s1', 's0']);
    });

    it('et ukendt navn mister sit listenummer, men "4. elev" gør ikke', () => {
        expect(flat(resolve('Gruppe 1\n1. Anna Holm\n2.Per Nyberg')).map(x => x[0])).toEqual(['Anna Holm', 'Per Nyberg']);
        expect(flat(resolve('Gruppe 1\n1. elev\n2. elev\n3. elev\n4. elev', classOf('1. elev', '2. elev', '3. elev'))).map(x => x[0]))
            .toEqual(['1. elev', '2. elev', '3. elev', '4. elev']);
        expect(flat(resolve('Gruppe 1\n• Per Nyberg')).map(x => x[0])).toEqual(['Per Nyberg']);
    });

    it('"1. Hansen, Bo" er stadig én elev, også midt på en linje', () => {
        const data = classOf('Hansen, Bo', 'Bo Berg', 'Holm, Anna');
        expect(flat(resolve('Gruppe 1\n1. Hansen, Bo\n2.Holm, Anna\n3. Bo Berg', data)).map(x => x[2])).toEqual(['s0', 's2', 's1']);
        expect(flat(resolve('Gruppe 1: 1. Hansen, Bo; 2.Holm, Anna', data)).map(x => x[2])).toEqual(['s0', 's2']);
        expect(flat(resolve('Gruppe 1: 1.Hansen, Bo', data)).map(x => x[2])).toEqual(['s0']);
    });

    it('et komma eller semikolon sidst på linjen er ikke en del af navnet', () => {
        expect(flat(resolve('Gruppe 1\nAnna Holm,\n1. Bo Berg;\n2.Carl Lund, (fraværende)'))).toEqual([
            ['Anna Holm', 'bound', 's0'], ['Bo Berg', 'bound', 's1'], ['Carl Lund', 'bound', 's2']]);
        expect(resolve('Gruppe 1\nCarl Lund, (fraværende)')[0].items[0].absent).toBe(true);
        expect(flat(resolve('Gruppe 1\nEmil,', classOf('Emil Hansen', 'Emil Berg')))[0].slice(0, 2)).toEqual(['Emil', 'ambiguous']);
    });

    it('et ukendt "A." eller "o" forsvinder ikke i stilhed', () => {
        expect(flat(resolve('Gruppe 1\nAnna Holm\nA.\no')).map(x => x[0])).toEqual(['Anna Holm', 'A.', 'o']);
    });

    it('et tomt listepunkt fra Word er ikke en elev', () => {
        expect(flat(resolve('Gruppe 1\n1.\tAnna Holm\n2.\t\n•\nGruppe 2\n1.\tBo Berg')).map(x => x[0])).toEqual(['Anna Holm', 'Bo Berg']);
    });

    it('emnet "2. verdenskrig" på sin egen linje (udskriften) er et emne', () => {
        const [g] = resolve('Gruppe 1\n2. verdenskrig\nAnna Holm', std, ['2. verdenskrig']);
        expect(g.topic).toBe('2. verdenskrig');
        expect(flat([g])).toEqual([['Anna Holm', 'bound', 's0']]);
    });

    it('"Gruppe 2 Klima" er en overskrift, ikke en ny elev i gruppen før', () => {
        const groups = resolve('Gruppe 1\nAnna Holm\nGruppe 2 Klima\nBo Berg\nGruppe 3. EU (2 elever)\nCarl Lund\nGruppe 4 1 elev\nIda Bjerre');
        expect(groups.map(g => [g.number, g.topic, g.items.map(it => it.rowId)])).toEqual([
            [1, null, ['s0']], [2, 'Klima', ['s1']], [3, 'EU', ['s2']], [4, null, ['s3']]]);
        const inline = resolve('Gruppe 1 Anna Holm, Bo Berg\nGruppe 2.\nIda Bjerre');
        expect(inline.map(g => [g.topic, g.items.map(it => it.rowId)])).toEqual([[null, ['s0', 's1']], [null, ['s3']]]);
        // En sætning er ikke en overskrift.
        expect(parseGroupsText('Gruppe 1 og 2 mødes i dag\nGruppe 1\nAnna Holm').orphans).toEqual(['Gruppe 1 og 2 mødes i dag']);
    });

    it('en overskrift med et listetegn foran er stadig en overskrift', () => {
        expect(resolve('1.\tGruppe 1\na.\tAnna Holm\n2.\tGruppe 2\na.\tBo Berg').map(g => [g.number, g.items.map(it => it.rowId)]))
            .toEqual([[1, ['s0']], [2, ['s1']]]);
        expect(resolve('• Gruppe 1 - Klima\n• Anna Holm\n1. Gruppe 2\n• Bo Berg').map(g => [g.number, g.topic]))
            .toEqual([[1, 'Klima'], [2, null]]);
    });
});

// 649. gennemsyn (25/12 2026): navnet efter overskriften blev til gruppens
// emne, når resten af gruppen stod nedenunder, og eleven faldt ud af gruppen.
describe('Gendan: navne på overskriftens linje og resten nedenunder (649.)', () => {
    const data = ['Anna Holm', 'Bo Berg', 'Carl Lund', 'Ida Bjerre', 'Hansen, Emil'].map((n, i) => student('s' + i, n));
    const read = (text, topics = []) => resolveTextGroups(parseGroupsText(text).groups, data, 'Navn', topics)
        .groups.map(g => [g.topic, g.items.map(it => it.rowId ?? it.raw)]);

    it('eleven kommer med i gruppen, også med komma, listenummer og fravær', () => {
        expect(read('Gruppe 1: Anna Holm\nBo Berg\nGruppe 2 Carl Lund, Hansen, Emil\nIda Bjerre'))
            .toEqual([[null, ['s0', 's1']], [null, ['s2', 's4', 's3']]]);
        expect(read('Gruppe 1: 1. Anna Holm\n2. Bo Berg')).toEqual([[null, ['s0', 's1']]]);
        expect(read('Gruppe 1: Anna, Bo\nCarl')).toEqual([[null, ['s0', 's1', 's2']]]);
        expect(read('Gruppe 1 - Klima: Anna Holm\nBo Berg')).toEqual([['Klima', ['s0', 's1']]]);
        const [g] = resolveTextGroups(parseGroupsText('Gruppe 1: Anna Holm (fraværende)\nBo Berg').groups, data, 'Navn').groups;
        expect(g.items.map(it => [it.rowId, it.absent])).toEqual([['s0', true], ['s1', false]]);
    });

    it('et emne er stadig et emne', () => {
        // Kun en del af et navn, et navn blandt andre ord, og klassens eget emne.
        expect(read('Gruppe 1: Berg\nAnna Holm')).toEqual([['Berg', ['s0']]]);
        expect(read('Gruppe 1: Anna Holm, energi\nBo Berg')).toEqual([['Anna Holm, energi', ['s1']]]);
        expect(read('Gruppe 1 - Anna Holm\nBo Berg', ['Anna Holm'])).toEqual([['Anna Holm', ['s1']]]);
        expect(read('Gruppe 1 - Anna Holm\nGruppe 2\nBo Berg', ['Anna Holm'])).toEqual([['Anna Holm', []], [null, ['s1']]]);
    });

    it('står eleven også på en linje i listen, er navnet gruppens navn', () => {
        expect(read('Gruppe 1 - Anna Holm\nAnna Holm\nBo Berg')).toEqual([['Anna Holm', ['s0', 's1']]]);
        expect(read('Gruppe 1 - Anna Holm\nBo Berg\nGruppe 2\nAnna Holm')).toEqual([['Anna Holm', ['s1']], [null, ['s0']]]);
    });

    it('et komma sidst på linjen er ikke en del af en ny elevs navn', () => {
        expect(read('Gruppe 1\nPer Nyberg,\n2. Mia Friis;')).toEqual([[null, ['Per Nyberg', 'Mia Friis']]]);
    });
});

// 591. gennemsyn (22/12 2026).
describe('Gendan: overskriftens emne', () => {
    const topicsOf = (text) => parseGroupsText(text).groups.map(g => g.topic);

    it('et antal bag gruppens navn er ikke et emne', () => {
        expect(topicsOf('Gruppe 1 (4 elever)\nAnna\nGruppe 2: 1 elev\nBo\nGruppe 3 (4)\nIda\nGruppe 4 - Klima (3 elever)\nEva'))
            .toEqual([null, null, null, 'Klima']);
    });

    it('klassens eget emne beholder sit antal (653.)', () => {
        const topics = ['Klasser (30 elever)', '30 elever'];
        const { groups } = parseGroupsText('Gruppe 1 - Klasser (30 elever)\nAnna Quist Fassov\n'
            + 'Gruppe 2 - 30 elever\nGustav Føgh\nGruppe 3 - Klima (4 elever)\nMelad Sayed\nGruppe 4 (4 elever)\nNy Elev');
        const read = (known) => resolveTextGroups(groups, CLASS_CSV, 'Navn', known).groups
            .map(g => [g.topic, g.explicitTopic]);
        expect(read(topics)).toEqual([['Klasser (30 elever)', true], ['30 elever', true], ['Klima', true], [null, false]]);
        // Kender klassen dem ikke, er tallet et antal.
        expect(read([])).toEqual([['Klasser', true], [null, false], ['Klima', true], [null, false]]);
    });

    it('et emne med et tal er stadig et emne', () => {
        expect(topicsOf('Gruppe 1 - 1984\nAnna\nGruppe 2 (1984)\nBo\nGruppe 3 - Klasser med 30 elever\nIda\nGruppe 4 (Klima)\nEva'))
            .toEqual(['1984', '1984', 'Klasser med 30 elever', 'Klima']);
    });

    it('siger fra ved grupper i kolonner eller rækker i stedet for at gøre cellerne til emner', () => {
        [
            'Gruppe 1 - Klima\tGruppe 2 - EU\nAnna\tIda\nBo\tEva',
            'Gruppe 1\tGruppe 2\nAnna\tIda',
            'Gruppe 1 - Klima\tAnna\tBo\nGruppe 2 - EU\tIda\tEva',
        ].forEach(text => {
            const res = parseGroupsText(text);
            expect(res.groups).toEqual([]);
            expect(res.error).toContain('som i et regneark');
        });
        // Et enkelt emne efter en tabulator er stadig en overskrift.
        expect(topicsOf('Gruppe 1:\tKlima\nAnna')).toEqual(['Klima']);
    });
});
