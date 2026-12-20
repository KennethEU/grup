// hints.test.js — beskederne ved måltalsfeltet.
//
// De tre der prøves her, handler alle om det samme regnestykke: hvor mange
// grupper der er plads til, når man tæller de elever der faktisk er til stede
// og ikke låst fast. Beskederne skal kunne følges — et råd der peger på et
// tal, loftet i generation.js afviser i samme øjeblik, er værre end tavshed.
import { describe, it, expect, beforeEach, vi } from 'vitest';

// Knapperne i emne-beskederne gemmer klassen; testen skal ikke kalde serveren.
vi.mock('./classActions.js', () => ({ autoSave: vi.fn() }));

// generateMatrixGroups importeres af hints.js (knappen i matrix-hintet), og
// den trækker hele api-kæden med sig. Her måles der kun på tekst, så kæden
// erstattes af en attrap.
vi.mock('./generation.js', () => ({ generateMatrixGroups: vi.fn(), generateWithoutTogether: vi.fn() }));

import { state } from './state.js';
import { allHints, hintsFor, ANCHOR_TARGET, lockedMatrixText } from './hints.js';
import { isRecipeHint } from './recipe.js';
import { generateWithoutTogether } from './generation.js';

/** Teksterne på de beskeder der hører til måltalsfeltet. */
function targetTexts() {
    return hintsFor(ANCHOR_TARGET).map(h => h.text);
}

/** n elever, hvoraf de første `absent` er markeret fraværende. */
function students(n, absent = 0) {
    return Array.from({ length: n }, (_, i) => ({
        Navn: `S${i}`, _rowId: `r${i}`, _excluded: i < absent,
    }));
}

describe('hints — for mange grupper til for få elever', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'test',
            data: students(28, 20),          // 8 til stede
            columns: ['Navn'],
            rules: [],
            settings: { groupTarget: '14', groupMod: '+' },
            separations: [],
            topics: [],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'number';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('siger til, når tallet ikke kan fyldes op', () => {
        const t = targetTexts().join('\n');
        expect(t).toMatch(/Du beder om 14 grupper, men der er kun 8 elever/);
        expect(t).toMatch(/Der dannes højst 8 grupper/);
    });

    it('tier, når tallet kan lade sig gøre', () => {
        state.currentClass.data = students(28, 0);
        expect(targetTexts().join('\n')).not.toMatch(/Du beder om/);
    });

    it('tier i størrelses-tilstand — dér betyder tallet noget andet', () => {
        state.groupMode = 'size';
        expect(targetTexts().join('\n')).not.toMatch(/Du beder om/);
    });

    it('regner låste grupper med, så loftet er det samme som motorens', () => {
        // 6 elever: 2 låst fast, 4 frie. 9 ønskede grupper → 8 nye til 4 elever.
        state.currentClass.data = students(6, 0);
        state.currentClass.settings = { groupTarget: '9', groupMod: '+' };
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['r0', 'r1'], locked: true },
        ];
        const t = targetTexts().join('\n');
        expect(t).toMatch(/kun 4 elever til rådighed ud over den gruppe, du har låst/);
        expect(t).toMatch(/Der dannes højst 5 grupper/);
    });
});

describe('hints — emne-afrundingen lover kun det, loftet lader den holde', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'test',
            data: students(30, 0),
            columns: ['Navn'],
            rules: [],
            settings: { groupTarget: '3', groupMod: '+' },
            separations: [],
            topics: ['Liberalisme', 'Socialisme', 'Konservatisme'],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'size';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('siger "multiplum", når totalen FAKTISK er et multiplum', () => {
        // 30 elever, størrelse 3, "+1" → 10 rundes ned til 9 (3 × 3).
        const t = targetTexts().join('\n');
        expect(t).toMatch(/3 emner: antal grupper rundes ned fra 10 til 9/);
        expect(t).toMatch(/multiplum af 3/);
    });

    it('lover IKKE et multiplum, når der er færre elever end emner', () => {
        // Kun 2 elever til stede og 3 emner: motoren danner én gruppe og
        // skriver selv, at to emner ingen gruppe får. Herfra kommer intet —
        // før stod der en besked om et antal, motoren ikke dannede.
        state.currentClass.data = students(30, 28);
        const t = targetTexts().join('\n');
        expect(t).not.toMatch(/multiplum/);
        expect(t).not.toMatch(/emner/);
    });
});

describe('hints — emner og gruppestørrelse', () => {
    const hint = (id) => hintsFor(ANCHOR_TARGET).find(h => h.id === id);
    beforeEach(() => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'test',
            data: students(28, 0),
            columns: ['Navn'],
            rules: [],
            settings: { groupTarget: '4', groupMod: '+' },
            separations: [],
            topics: ['A', 'B', 'C', 'D', 'E'],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'size';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('holder størrelsen og tilbyder multiplerne, når tallet ikke går op', () => {
        const h = hint('hint:topic-uneven');
        expect(h.text).toMatch(/7 grupper går ikke lige op med 5 emner/);
        expect(h.actions.map(a => a.label)).toEqual(['Brug 5 grupper (5–6 elever)', 'Brug 10 grupper (2–3 elever)']);
    });

    it('siger prisen ved færre grupper end emner ("én elev mindre"), og knappen vælger det rå antal', () => {
        // 24 elever i grupper på 6 med "én elev mindre" er 4 grupper, men der
        // er 5 emner: motoren giver hvert emne én gruppe (svar 41).
        state.currentClass.data = students(24, 0);
        state.currentClass.settings = { groupTarget: '6', groupMod: '-' };
        const h = hint('hint:topic-floor');
        expect(h.text).toMatch(/mindst 5 grupper/);
        expect(h.text).toMatch(/4–5 elever i stedet for 6/);
        expect(h.text).not.toMatch(/multiplum/);
        expect(h.actions[0].label).toBe('Brug 4 grupper (1 emne udgår)');
        h.actions[0].run();
        expect(state.groupMode).toBe('number');
        expect(state.currentClass.settings.groupTarget).toBe(4);
    });

    it('lover ikke én gruppe pr. emne ved "én elev ekstra" — motoren holder størrelsen', () => {
        // Fundet 12/11 2026: her stod "der skal være mindst 5 grupper", mens
        // motoren dannede 4 og selv skrev, at et emne ingen gruppe fik.
        state.currentClass.data = students(24, 0);
        state.currentClass.settings = { groupTarget: '5', groupMod: '+' };
        expect(hint('hint:topic-floor')).toBeUndefined();
        expect(hint('hint:topic-rounding')).toBeUndefined();
        expect(hint('hint:topic-uneven')).toBeUndefined();
    });

    it('regner pr. pulje, når klassen har en "Opdel"', () => {
        // 28 elever, "4+", 2 emner. Uden Opdel: 7 grupper (går ikke op med 2).
        // Med Opdel på 13 + 15: 3 + 3 = 6 grupper — det går op, så ingen besked.
        state.currentClass.topics = ['A', 'B'];
        expect(hint('hint:topic-rounding').text).toMatch(/rundes ned fra 7 til 6/);
        state.currentClass.data = students(28, 0).map((r, i) => ({ ...r, Hold: i < 13 ? 'x' : 'y' }));
        state.currentClass.columns = ['Navn', 'Hold'];
        state.currentClass.rules = [{ type: 'aggregate', column: 'Hold', value: '' }];
        expect(hint('hint:topic-rounding')).toBeUndefined();
        expect(hint('hint:topic-uneven')).toBeUndefined();
    });

    it('tier, når tallet går op', () => {
        state.currentClass.data = students(25, 0);
        state.currentClass.settings = { groupTarget: '5', groupMod: '+' };
        expect(hint('hint:topic-uneven')).toBeUndefined();
        expect(hint('hint:topic-floor')).toBeUndefined();
    });
});

describe('hints — forslaget skal kunne følges', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'test',
            data: students(28, 0),
            columns: ['Navn'],
            rules: [],
            settings: { groupTarget: '12', groupMod: '+' },
            separations: [],
            topics: ['A', 'B', 'C', 'D', 'E'],   // 12 er ikke et multiplum af 5
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'number';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('foreslår næste multiplum, når der er elever nok', () => {
        expect(targetTexts().join('\n')).toMatch(/Brug 15 grupper for ligelig fordeling/);
    });

    it('foreslår IKKE 15 grupper til 8 elever', () => {
        state.currentClass.data = students(28, 20);   // 8 til stede
        const t = targetTexts().join('\n');
        expect(t).not.toMatch(/Brug 15 grupper/);
        // Det ægte problem siges stadig — af den anden besked.
        expect(t).toMatch(/Du beder om 12 grupper, men der er kun 8 elever/);
    });
});

// Aftaler kan begrænse søgningen; de beviser ikke i sig selv, at en regel
// er umulig.
describe('hints — aftalens pris på de øvrige regler', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'test',
            data: [
                { Navn: 'Anna', _rowId: 'r1', Niveau: '1' },
                { Navn: 'Bob', _rowId: 'r2', Niveau: '8' },
                { Navn: 'Clara', _rowId: 'r3', Niveau: '1' },
            ],
            columns: ['Navn', 'Niveau'],
            rules: [{ type: 'group_sort', column: 'Niveau' }],
            settings: { groupTarget: '2' },
            separations: [],
            togetherGroups: [],
            topics: [],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'size';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    const hintTexts = () => allHints.value.map(h => h.text).join('\n');

    it('tier, når aftalen ikke koster noget', () => {
        state.currentClass.togetherGroups = [{ ids: ['r1', 'r3'] }];   // begge niveau 1
        expect(hintTexts()).not.toMatch(/Aftalen kan begrænse/);
    });

    it('nævner regel og elever uden at erklære fordelingen umulig', () => {
        state.currentClass.togetherGroups = [{ ids: ['r1', 'r2'] }];   // niveau 1 og 8
        const t = hintTexts();
        expect(t).toMatch(/Saml på "Niveau"/);
        expect(t).toMatch(/Anna og Bob skal sammen/);
        expect(t).toMatch(/forskellige værdier/);
        expect(t).toMatch(/kan begrænse fordelingen/);
        expect(t).not.toMatch(/kan ikke gå helt op|ikke en fejl/);
    });

    // 504. gennemsyn: Fordel advarer kun, når blokken har flere af én værdi
    // end den største gruppes retfærdige andel (fairDeviation i
    // motor/engine/rules.js).
    const kids = (pattern) => pattern.split('').map((sex, i) => ({ Navn: `Elev ${i + 1}`, _rowId: `k${i + 1}`, Køn: sex }));

    it('vender regnestykket om for Fordel — dér er det de ENS værdier', () => {
        // 8 piger og 8 drenge i grupper på 2: hver gruppe skal have én af hver.
        state.currentClass.data = kids('PPPPPPPPDDDDDDDD');
        state.currentClass.columns = ['Navn', 'Køn'];
        state.currentClass.rules = [{ type: 'distribute', column: 'Køn' }];
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k2'] }];
        expect(hintTexts()).toMatch(/Fordel på "Køn".*deler samme værdi/s);
        expect(hintTexts()).not.toMatch(/kan ikke gå helt op/);
    });

    it('Fordel tier om et par med samme værdi, når gruppen alligevel skal have to af dem', () => {
        // 8 piger og 8 drenge i grupper på 4: to piger i en gruppe er retfærdigt.
        state.currentClass.data = kids('PPPPPPPPDDDDDDDD');
        state.currentClass.columns = ['Navn', 'Køn'];
        state.currentClass.settings = { groupTarget: '4' };
        state.currentClass.rules = [{ type: 'distribute', column: 'Køn' }];
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k2'] }];
        expect(hintTexts()).not.toMatch(/Aftalen kan begrænse|deler samme værdi/);
        // Tre piger sammen er en mere end andelen.
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k2', 'k3'] }];
        expect(hintTexts()).toMatch(/Fordel på "Køn".*deler samme værdi/s);
    });

    it('Fordel advarer om to med en sjælden værdi, selv om der er plads', () => {
        // 8 værdier med 2 af hver i grupper på 4: højst én af hver pr. gruppe.
        state.currentClass.data = 'AABBCCDDEEFFGGHH'.split('').map((v, i) => ({ Navn: `Elev ${i + 1}`, _rowId: `k${i + 1}`, Hold: v }));
        state.currentClass.columns = ['Navn', 'Hold'];
        state.currentClass.settings = { groupTarget: '4' };
        state.currentClass.rules = [{ type: 'distribute', column: 'Hold' }];
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k3'] }];
        expect(hintTexts()).not.toMatch(/deler samme værdi/);
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k2'] }];
        expect(hintTexts()).toMatch(/Fordel på "Hold".*deler samme værdi/s);
    });

    // 505. gennemsyn: gruppens størrelse regnes som motorens, med emnernes
    // afrunding og i blokkens egen Opdel-pulje.
    it('Fordel regner med emnernes afrunding af antallet af grupper', () => {
        // 4 A, 4 B og 4 C, "4 -1" og to emner: motoren runder 3 grupper op
        // til 4 grupper på 3, så hver gruppe skal have én af hver værdi.
        state.currentClass.data = 'AAAABBBBCCCC'.split('').map((v, i) => ({ Navn: `Elev ${i + 1}`, _rowId: `k${i + 1}`, Hold: v }));
        state.currentClass.columns = ['Navn', 'Hold'];
        state.currentClass.settings = { groupTarget: '4', groupMod: '-' };
        state.currentClass.rules = [{ type: 'distribute', column: 'Hold' }];
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k2'] }];
        expect(hintTexts()).not.toMatch(/deler samme værdi/);
        state.currentClass.topics = ['Klima', 'Energi'];
        expect(hintTexts()).toMatch(/Fordel på "Hold".*deler samme værdi/s);
    });

    it('Fordel regner med gruppernes størrelse i blokkens egen Opdel-pulje', () => {
        // Opdel på Køn: 10 piger i grupper på 5, 6 drenge i grupper på 3.
        // To drenge med samme Hold er én for mange i en gruppe på 3.
        const girls = 'PPPPPPPPPP'.split('').map((k, i) => ({ Navn: `Pige ${i + 1}`, _rowId: `p${i + 1}`, Køn: 'P', Hold: 'XXYYZZXXYY'[i] }));
        const boys = 'XXYYZZ'.split('').map((h, i) => ({ Navn: `Dreng ${i + 1}`, _rowId: `d${i + 1}`, Køn: 'D', Hold: h }));
        state.currentClass.data = [...girls, ...boys];
        state.currentClass.columns = ['Navn', 'Køn', 'Hold'];
        state.currentClass.settings = { groupTarget: '4' };
        state.currentClass.rules = [{ type: 'aggregate', column: 'Køn' }, { type: 'distribute', column: 'Hold' }];
        state.currentClass.togetherGroups = [{ ids: ['d1', 'd2'] }];
        expect(hintTexts()).toMatch(/Fordel på "Hold".*Dreng 1 og Dreng 2.*deler samme værdi/s);
        // To piger med samme Hold i en gruppe på 5 er deres andel.
        state.currentClass.togetherGroups = [{ ids: ['p1', 'p2'] }];
        expect(hintTexts()).not.toMatch(/deler samme værdi/);
    });

    it('Fordel advarer, når blokken fylder gruppen, så en værdi ikke kan få sin andel', () => {
        // 4 A, 4 B og 4 C i grupper på 4: hver gruppe skal have 1 eller 2 af
        // hver. A+A+B lader plads til en C; A+A+B+B fylder gruppen uden C.
        state.currentClass.data = 'AAAABBBBCCCC'.split('').map((v, i) => ({ Navn: `Elev ${i + 1}`, _rowId: `k${i + 1}`, Hold: v }));
        state.currentClass.columns = ['Navn', 'Hold'];
        state.currentClass.settings = { groupTarget: '4' };
        state.currentClass.rules = [{ type: 'distribute', column: 'Hold' }];
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k2', 'k5'] }];
        expect(hintTexts()).not.toMatch(/deler samme værdi/);
        state.currentClass.togetherGroups = [{ ids: ['k1', 'k2', 'k5', 'k6'] }];
        expect(hintTexts()).toMatch(/Fordel på "Hold".*deler samme værdi/s);
    });

    it('tier på matrixfladen, hvor aftalerne ikke gælder', () => {
        state.currentClass.togetherGroups = [{ ids: ['r1', 'r2'] }];
        state.activeView = 'matrix';
        expect(hintTexts()).not.toMatch(/Aftalen kan begrænse/);
    });
});

// Konkrete falske alarmer fra dobbelttjekket 7/9.
describe('hints — Adskil uden en valgt værdi', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'test',
            data: [
                { Navn: 'Anna', _rowId: 'r1', Hold: 'A' },
                { Navn: 'Bob', _rowId: 'r2', Hold: 'B' },
            ],
            columns: ['Navn', 'Hold'],
            rules: [],
            settings: { groupTarget: '2' },
            separations: [],
            togetherGroups: [],
            topics: [],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'size';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    const texts = () => allHints.value.map(h => h.text);

    it('siger fra, mens reglen bliver skrevet — ikke først efter kørslen', () => {
        state.currentClass.rules = [{ type: 'separate', column: 'Hold', value: '' }];
        expect(texts().some(t => /Adskil på "Hold" gør ingenting/.test(t))).toBe(true);
    });

    it('tier, så snart der er valgt en værdi', () => {
        state.currentClass.rules = [{ type: 'separate', column: 'Hold', value: 'A' }];
        expect(texts().some(t => /gør ingenting/.test(t))).toBe(false);
    });

    it('tier for undgåelserne, der får deres værdier af sig selv', () => {
        // Undgåelser bliver til strict_separate-regler MED elev-id'er i
        // generation.js; de står aldrig tomme i lærerens regelliste.
        state.currentClass.rules = [{ type: 'strict_separate', column: '_rowId', values: ['r1', 'r2'] }];
        expect(texts().some(t => /gør ingenting/.test(t))).toBe(false);
    });
});

describe('hints — aftalens værdier måles som motorens', () => {
    beforeEach(() => {
        state.currentClass = {
            filename: 'hint-values', columns: ['Name', 'Value'],
            data: [{ _rowId: 'r1', Name: 'Anna', Value: '1' },
                   { _rowId: 'r2', Name: 'Bo', Value: '1,0' },
                   { _rowId: 'r3', Name: 'Clara', Value: '2' }],
            rules: [], togetherGroups: [{ ids: ['r1', 'r2'] }], separations: [],
        };
        state.activeView = 'standard';
        state.displayColumn = 'Name';
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
    });
    const costHints = () => allHints.value.filter(h => h.id.startsWith('hint:together-cost:'));

    it.each(['group_sort', 'minimizediff'])('samme tal med komma giver intet %s-hint', type => {
        state.currentClass.rules = [{ type, column: 'Value' }];
        expect(costHints()).toEqual([]);
    });

    it('et navn med komma ligner ikke to elever i opremsningen', () => {
        // "Emil Hansen, Hansen, Bo skal sammen" læses som tre elever. Med
        // semikolon står "Hansen, Bo" som ét navn (nameList.js).
        state.currentClass.togetherGroups = [{ ids: ['r1', 'r2', 'r3'] }];
        state.currentClass.data[1].Name = 'Hansen, Bo';
        state.currentClass.data[1].Value = '1';
        state.currentClass.rules = [{ type: 'distribute', column: 'Value' }];
        expect(costHints()[0].text).toContain('Anna; Hansen, Bo og Clara skal sammen');
        state.currentClass.data[1].Name = 'Bo';
        expect(costHints()[0].text).toContain('Anna, Bo og Clara skal sammen');
    });

    it('Klyng kan opfyldes med flere værdier i aftalen', () => {
        state.currentClass.rules = [{ type: 'cluster', column: 'Value' }];
        expect(costHints()).toEqual([]);
    });

    it('tomme værdier og forskellig stavning skaber ikke en falsk konflikt', () => {
        state.currentClass.data[0].Value = ' Høj ';
        state.currentClass.data[1].Value = 'høj';
        state.currentClass.rules = [{ type: 'group_sort', column: 'Value' }];
        expect(costHints()).toEqual([]);
        state.currentClass.data[1].Value = '';
        expect(costHints()).toEqual([]);
        state.currentClass.data[0].Value = '';
        state.currentClass.rules = [{ type: 'distribute', column: 'Value' }];
        expect(costHints()).toEqual([]);
    });

    it('Fordel ser også gentagelser i en blandet aftale — en gammel gemt værdi tier ikke hintet', () => {
        state.currentClass.togetherGroups = [{ ids: ['r1', 'r2', 'r3'] }];
        state.currentClass.data[1].Value = '1';
        state.currentClass.rules = [{ type: 'distribute', column: 'Value' }];
        expect(costHints()).toHaveLength(1);
        expect(costHints()[0].text).not.toMatch(/kan ikke gå helt op/);
        // Fordel arbejder på HELE kolonnen (RULES_WITHOUT_VALUES), og
        // værdifeltet findes ikke længere. En værdi, der er blevet stående på
        // en gammel regel, må derfor ikke kunne skjule en aftale, motoren
        // faktisk bliver begrænset af.
        state.currentClass.rules[0].value = '2';
        expect(costHints()).toHaveLength(1);
    });

    it('Ensartede på en rangeret tekstkolonne ser aftalens forskellige niveauer', () => {
        // Gruppedannelsen regner Lav/Høj om til rang 1/3. Læst som tal var
        // begge "ingenting", og hintet tav.
        state.currentClass.data[0].Value = 'Lav';
        state.currentClass.data[1].Value = 'Høj';
        state.currentClass.rules = [{ type: 'minimizediff', column: 'Value' }];
        expect(costHints()).toEqual([]);
        state.currentClass.columnOrders = { Value: ['Lav', 'Middel', 'Høj'] };
        expect(costHints()).toHaveLength(1);
        // Samme niveau i to stavemåder er ét niveau — ingen konflikt.
        state.currentClass.data[1].Value = ' lav ';
        expect(costHints()).toEqual([]);
    });

    it('på en rangeret kolonne er et ord uden for rangeringen tomt, som for motoren', () => {
        // Motoren giver kun rangeringens trin en rang (prepareRule i
        // motor/engine/task.js); "Ukendt" er for den en tom celle og binder
        // ingenting. Før 13/11 2026 talte hintet ordet som et niveau og
        // sagde, at aftalen havde "forskellige værdier".
        state.currentClass.data[0].Value = 'Lav';
        state.currentClass.data[1].Value = 'Ukendt';
        state.currentClass.data[2].Value = 'Høj';
        state.currentClass.columnOrders = { Value: ['Lav', 'Middel', 'Høj'] };
        state.currentClass.rules = [{ type: 'minimizediff', column: 'Value' }];
        expect(costHints()).toEqual([]);
        // En dublet i en håndrettet rækkefølge ændrer ikke trinene (rankSteps):
        // Lav og Høj er nabotrin, ikke to trin fra hinanden, som for motoren.
        state.currentClass.columnOrders = { Value: ['Lav', 'lav', 'Høj'] };
        state.currentClass.data[1].Value = 'Høj';
        expect(costHints()).toEqual([]);
        state.currentClass.columnOrders = { Value: ['Lav', 'lav', 'Middel', 'Høj'] };
        expect(costHints()).toHaveLength(1);
    });

    it.each(['minimizediff', 'group_sort'])('%s på en rangeret kolonne: kun et par mere end ét trin fra hinanden (502.)', type => {
        // Ensartet nok på en rangeret kolonne er højst ét trin (similarEnough,
        // 426.). Et par Lav og Middel kan stå i en grøn gruppe, så advarslen
        // tier, som noten efter kørslen (wideBlocksIn).
        state.currentClass.columnOrders = { Value: ['Lav', 'Middel', 'Høj'] };
        state.currentClass.rules = [{ type, column: 'Value' }];
        state.currentClass.data[0].Value = 'Lav';
        state.currentClass.data[1].Value = 'Middel';
        expect(costHints()).toEqual([]);
        state.currentClass.data[1].Value = 'Høj';
        expect(costHints()).toHaveLength(1);
        const text = costHints()[0].text;
        expect(text).toContain('Anna og Bo skal sammen, men er mere end ét trin fra hinanden');
        expect(text).not.toMatch(/kan begrænse fordelingen/);
        // En blok på tre, der spænder over alle trin, tæller også.
        state.currentClass.togetherGroups = [{ ids: ['r1', 'r2', 'r3'] }];
        state.currentClass.data[1].Value = 'Middel';
        state.currentClass.data[2].Value = 'Høj';
        expect(costHints()).toHaveLength(1);
    });

    it('Saml afgør tal eller tekst ud fra de frie elever, som motoren', () => {
        // Motoren regner Saml som tal, når én af DE FRIE elever har et tal
        // (prepareRule i motor/engine/task.js). Er den eneste med et tal
        // fraværende eller låst fast, er det tekst — og så har Anna og Bo
        // forskellige værdier.
        state.currentClass.data[0].Value = 'Høj';
        state.currentClass.data[1].Value = 'Lav';
        state.currentClass.data[2].Value = '2';
        state.currentClass.rules = [{ type: 'group_sort', column: 'Value' }];
        expect(costHints()).toEqual([]);
        state.currentClass.data[2]._excluded = true;
        expect(costHints()).toHaveLength(1);
        delete state.currentClass.data[2]._excluded;
        state.storedStandardGroups = [{ name: 'Gruppe 1', locked: true, members: ['r3'] }];
        expect(costHints()).toHaveLength(1);
    });

    it('Fordel på en rangeret kolonne ser stadig to ens ord uden for rangeringen', () => {
        // Motoren bruger kun rangeringen til tal-reglerne; Fordel regner på
        // teksten. To i aftalen med "Andet" deler en værdi — også for motoren.
        state.currentClass.data[0].Value = 'Andet';
        state.currentClass.data[1].Value = 'Andet';
        state.currentClass.data[2].Value = 'Pige';
        state.currentClass.data.push({ _rowId: 'r4', Name: 'Dan', Value: 'Dreng' });
        state.currentClass.columnOrders = { Value: ['Pige', 'Dreng'] };
        state.currentClass.rules = [{ type: 'distribute', column: 'Value' }];
        expect(costHints()).toHaveLength(1);
    });
});


// (93), 109. gennemsyn: en gammel "Opdel" i matrix-reglerne gør ingenting
// (motoren får den aldrig), men stod i opskriften som en regel. Nu en
// advarsel i opskriften med en knap, der fjerner den.
describe('hints — en gammel Opdel i matrix-reglerne', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'test',
            data: students(12),
            columns: ['Navn', 'Hold'],
            rules: [{ type: 'aggregate', column: 'Hold' }],
            matrixRules: [{ type: 'aggregate', column: 'Hold' }, { type: 'distribute', column: 'Hold' }],
            settings: { groupTarget: '4', groupMod: '+' },
            matrixSettings: {},
            separations: [],
            topics: [],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'size';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    const excluded = () => allHints.value.filter(h => h.id.startsWith('hint:matrix-excluded:'));

    it('står kun i matrix-runden, og i opskriften', () => {
        state.activeView = 'standard';
        expect(excluded()).toEqual([]);
        state.activeView = 'matrix';
        const [hint] = excluded();
        expect(hint.text).toMatch(/^Opdel på "Hold" gør ingenting i matrix-runden/);
        expect(isRecipeHint(hint)).toBe(true);
    });

    it('knappen fjerner kun Opdel fra matrix-reglerne og gemmer', async () => {
        const { autoSave } = await import('./classActions.js');
        state.activeView = 'matrix';
        excluded()[0].actions[0].run();
        expect(state.currentClass.matrixRules).toEqual([{ type: 'distribute', column: 'Hold' }]);
        expect(state.currentClass.rules).toEqual([{ type: 'aggregate', column: 'Hold' }]);
        expect(autoSave).toHaveBeenCalledTimes(1);
        expect(excluded()).toEqual([]);
    });
});

// 131. gennemsyn: en elev, der var væk, da matrixen blev dannet, og som er
// meldt mødt igen med fluebenet, står i sin stamgruppe, men i ingen
// matrixgruppe. Det sagde intet før.
describe('hints — mødt, men i ingen gruppe', () => {
    const unplaced = () => allHints.value.filter(h => h.id.startsWith('hint:unplaced:'));

    beforeEach(() => {
        state.currentClass = {
            filename: 'test',
            data: students(6, 0),
            columns: ['Navn'],
            rules: [],
            matrixRules: [],
            settings: { groupTarget: '3', groupMod: '+' },
            separations: [],
            topics: [],
        };
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['r0', 'r1', 'r2'] },
            { name: 'Group 2', members: ['r3', 'r4', 'r5'] },
        ];
        // r5 var væk, da matrixen blev dannet.
        state.storedMatrixGroups = [
            { name: 'Group 1', members: ['r0', 'r3'] },
            { name: 'Group 2', members: ['r1', 'r4'] },
            { name: 'Group 3', members: ['r2'] },
        ];
        state.matrixGroupsStale = false;
        state.groupMode = 'size';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('nævner eleven i matrix-visningen og har en knap til "Tilføj efternøler"', () => {
        state.activeView = 'matrix';
        const [h] = unplaced();
        expect(h.text).toMatch(/^S5 er mødt, men står ikke i nogen matrixgruppe/);
        expect(h.action.label).toBe('Tilføj efternøler');
    });

    it('tier i stamgruppe-visningen, når alle står i en stamgruppe', () => {
        state.activeView = 'standard';
        expect(unplaced()).toEqual([]);
    });

    it('tier om en elev, der er meldt væk', () => {
        state.activeView = 'matrix';
        state.currentClass.data[5]._excluded = true;
        expect(unplaced()).toEqual([]);
    });

    it('tier, når matrixen er forældet (den dannes forfra med eleven)', () => {
        state.activeView = 'matrix';
        state.matrixGroupsStale = true;
        expect(unplaced()).toEqual([]);
    });

    it('nævner en ny elev i klasselisten i stamgruppe-visningen', () => {
        state.activeView = 'standard';
        state.currentClass.data.push({ Navn: 'Ny', _rowId: 'r6', _excluded: false });
        const [h] = unplaced();
        expect(h.text).toMatch(/^Ny er mødt, men står ikke i nogen gruppe\./);
    });

    it('tier, før der er dannet grupper', () => {
        state.activeView = 'matrix';
        state.storedMatrixGroups = [];
        expect(unplaced()).toEqual([]);
    });

    it('nævner højst tre navne', () => {
        state.activeView = 'matrix';
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r0'] }];
        expect(unplaced()[0].text).toMatch(/^S1, S2, S3 og 2 mere er mødt/);
    });
});

// 132. gennemsyn: efter en ny dannelse af stamgrupperne står den gamle matrix
// stadig i matrix-runden (et skift dertil danner den ikke forfra). Lukkede
// læreren opskriftens vindue, stod der intet om, at den var forældet.
describe('hints — en forældet matrix', () => {
    const stale = () => allHints.value.filter(h => h.id === 'hint:matrix-stale');
    const avoidBroken = () => allHints.value.filter(h => h.id.startsWith('hint:avoid-broken:'));

    beforeEach(() => {
        state.currentClass = {
            filename: 'test',
            data: students(6, 0),
            columns: ['Navn'],
            rules: [],
            matrixRules: [],
            settings: { groupTarget: '3', groupMod: '+' },
            separations: [{ ids: ['r0', 'r3'] }],
            topics: [],
        };
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['r0', 'r1', 'r2'] },
            { name: 'Group 2', members: ['r3', 'r4', 'r5'] },
        ];
        // r0 og r3 skal undgå hinanden, men står sammen i den gamle matrix.
        state.storedMatrixGroups = [
            { name: 'Group 1', members: ['r0', 'r3'] },
            { name: 'Group 2', members: ['r1', 'r4'] },
            { name: 'Group 3', members: ['r2', 'r5'] },
        ];
        state.matrixGroupsStale = true;
        state.activeView = 'matrix';
        state.groupMode = 'size';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('siger det i matrix-runden og har en knap til at danne matrixen igen', () => {
        const [h] = stale();
        expect(h.kind).toBe('conflict');
        expect(h.text).toMatch(/dannet ud fra de forrige stamgrupper/);
        expect(h.action.label).toBe('Dan matrixen igen');
        // Står over grupperne, ikke i opskriften.
        expect(isRecipeHint(h)).toBe(false);
    });

    it('tier, når matrixen passer til stamgrupperne', () => {
        state.matrixGroupsStale = false;
        expect(stale()).toEqual([]);
    });

    it('tier i stamgruppe-visningen', () => {
        state.activeView = 'standard';
        expect(stale()).toEqual([]);
    });

    it('tier, når der ingen matrix er', () => {
        state.storedMatrixGroups = [];
        expect(stale()).toEqual([]);
    });

    it('tier, når der ingen stamgrupper er at danne den ud fra', () => {
        state.storedStandardGroups = [];
        expect(stale()).toEqual([]);
    });

    // 135. gennemsyn sagde beskeden, at en låst matrixgruppe bliver stående.
    // Siden 7/12 2026 (Kenneths valg) dannes en forældet matrix igen UDEN låse
    // (unlockMatrixGroups), så beskeden lover ikke længere noget om låse.
    // Sætningen bruges stadig af drift-beskeden: lockedMatrixText direkte.
    it('nævner ikke låste matrixgrupper, for de låses op, når matrixen dannes igen', () => {
        state.storedMatrixGroups[0].locked = true;
        expect(stale()[0].text).not.toMatch(/låst|Lås op/);
    });

    it('lockedMatrixText siger, hvad der bliver stående (til drift-beskeden)', () => {
        const gs = state.storedMatrixGroups;
        expect(lockedMatrixText(gs)).toBe('');
        gs[0].locked = true;
        expect(lockedMatrixText(gs)).toMatch(/Den låste matrixgruppe bliver stående.*"Lås op"/);
        gs[1].locked = true;
        expect(lockedMatrixText(gs)).toMatch(/De 2 låste matrixgrupper bliver stående/);
        gs[2].locked = true;
        expect(lockedMatrixText(gs)).toMatch(/Alle matrixgrupperne er låst.*"Lås alle op"/);
    });

    it('undgåelses-advarslen tier om en forældet matrix, men taler om en frisk', () => {
        expect(avoidBroken()).toEqual([]);
        state.matrixGroupsStale = false;
        expect(avoidBroken()).toHaveLength(1);
    });
});

describe('hints — emnerne går ikke op med et nyt antal grupper', () => {
    beforeEach(() => {
        state.currentClass = {
            filename: 'emner', data: students(18), columns: ['Navn'], rules: [],
            settings: { groupTarget: '5', groupMod: '+' },
            separations: [], togetherGroups: [], topics: ['EU', 'FN', 'NATO'],
        };
        // 6 grupper står på skærmen (dannet med det gamle tal 6).
        state.storedStandardGroups = Array.from({ length: 6 }, (_, i) => ({ name: `Group ${i + 1}`, members: [] }));
        state.storedMatrixGroups = [];
        state.groupMode = 'number';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });

    it('advarer, når tallet er ændret siden dannelsen, selv om grupperne på skærmen går op', () => {
        // Ingen kørsel gælder for det, der står nu (tallet er 5): så handler
        // advarslen om næste dannelse, og den skal stå der.
        const ids = allHints.value.map(h => h.id);
        expect(ids).toContain('hint:topic-count-mismatch');
    });
});

// Kritisk gennemgang 2.16: det er ikke altid ét emne, der får færre grupper.
// 7 grupper og 3 emner: to emner får 2. 5 grupper og 4 emner: tre emner får 1.
describe('hints — emnebeskeden tæller emnerne med færre grupper', () => {
    const setTopics = (total, topics) => {
        state.currentClass = {
            filename: 'emner',
            data: students(28),
            columns: ['Navn'],
            rules: [],
            settings: { groupTarget: String(total), groupMod: '+' },
            separations: [],
            togetherGroups: [],
            topics,
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'number';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    };
    const text = () => allHints.value.find(h => h.id === 'hint:topic-count-mismatch')?.text;

    it('7 grupper og 3 emner: to emner får kun 2 grupper', () => {
        setTopics(7, ['A', 'B', 'C']);
        expect(text()).toMatch(/^7 grupper med 3 emner: 2 emner tildeles kun 2 grupper hver/);
        expect(text()).not.toMatch(/ét emne/);
    });

    it('5 grupper og 4 emner: tre emner får kun 1 gruppe', () => {
        setTopics(5, ['A', 'B', 'C', 'D']);
        expect(text()).toMatch(/^5 grupper med 4 emner: 3 emner tildeles kun 1 gruppe hver/);
    });

    it('8 grupper og 3 emner: ét emne får kun 2, som før', () => {
        setTopics(8, ['A', 'B', 'C']);
        expect(text()).toMatch(/^8 grupper med 3 emner: ét emne tildeles kun 2 grupper og begrænser matrix/);
    });
});

// Kritisk gennemgang 2.17: Skal sammen-advarslen regner på de blokke, appen
// faktisk sender til motoren, og kun på de frie elever i dem. En blok med
// kun låste elever sendes ikke, og en låst elevs celler sendes aldrig.
describe('hints — aftalens pris regnes på det, motoren får', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.currentClass = {
            filename: 'aftalepris',
            data: [
                { Navn: 'Anna', _rowId: 'r1', Niveau: '1' },
                { Navn: 'Bob', _rowId: 'r2', Niveau: '8' },
                { Navn: 'Clara', _rowId: 'r3', Niveau: '1' },
                { Navn: 'Dan', _rowId: 'r4', Niveau: '5' },
            ],
            columns: ['Navn', 'Niveau'],
            rules: [{ type: 'group_sort', column: 'Niveau' }],
            settings: { groupTarget: '2' },
            separations: [],
            togetherGroups: [{ ids: ['r1', 'r2'] }],
            topics: [],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = [];
        state.groupMode = 'size';
        state.activeView = 'standard';
        state.idColumn = '_rowId';
        state.displayColumn = 'Navn';
    });
    const hintTexts = () => allHints.value.map(h => h.text).join('\n');

    it('uden låste grupper: advarslen står (kontrol)', () => {
        expect(hintTexts()).toMatch(/Anna og Bob skal sammen/);
    });

    it('en blok, hvor alle er låst fast, sendes ikke og giver ingen advarsel', () => {
        state.storedStandardGroups = [{ name: 'Group 1', locked: true, members: ['r1', 'r2'] }];
        expect(hintTexts()).not.toMatch(/Aftalen kan begrænse/);
    });

    it('en låst elev i blokken tæller ikke med: motoren får ikke elevens celler', () => {
        state.storedStandardGroups = [{ name: 'Group 1', locked: true, members: ['r1'] }];
        expect(hintTexts()).not.toMatch(/Aftalen kan begrænse/);
    });

    it('en fraværende elev i blokken tæller ikke med', () => {
        state.currentClass.togetherGroups = [{ ids: ['r1', 'r2', 'r3'] }];
        state.currentClass.data[1]._excluded = true;
        expect(hintTexts()).not.toMatch(/Aftalen kan begrænse/);
    });

    it('sender appen intet (alle låst), står advarslen heller ikke', () => {
        state.storedStandardGroups = [{ name: 'Group 1', locked: true, members: ['r1', 'r2', 'r3', 'r4'] }];
        expect(hintTexts()).not.toMatch(/Aftalen kan begrænse/);
    });
});
