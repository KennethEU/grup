import { describe, it, expect } from 'vitest';
import { separationConflictIds, partnersOutside, partnersInGroup, findBestGroup, placementRules, brokenSeparateRules, brokenSplitRule, preferWishesFor, aloneInClusterRules, improveClusterPlacements, evenOutSizes, settlePlacements, rememberedHomeGroup, returningFirst, placementOrder, conflictReason, aloneToday } from './placement.js';
import { matrixSourceById } from './matrix.js';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// placement.js — efternøler-placering
//
// Kernesemantik der låses fast her: niveauerne sammenlignes ét ad gangen
// (aftaler > Opdel > emne > "Adskil altid" > stamgrupper > undgåelser og
// Adskil > elevens egen gruppe > Gerne med én af > Klyng med plads >
// størrelse > de bløde
// regler — se toppen af
// placement.js; ved helt lige score trækkes der lod); en
// undgåelse brydes KUN når et højere hensyn tvinger det — og kun dér
// advares læreren.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const student = (id, extra = {}) => ({ Navn: id, ...extra });
const group = (name, memberIds, opts = {}) => ({
    name,
    members: memberIds,
    locked: false,
    topic: null,
    ...opts,
});

// `random: () => 0` gør lodtrækningen ved lige score forudsigelig: den første
// af de lige gode grupper vinder. Testene nedenfor måler altså scoren; selve
// lodtrækningen har sine egne tests ("lige score trækker lod").
const baseCtx = (overrides = {}) => ({
    random: () => 0,
    idCol: 'Navn',
    rules: [],
    separations: [],
    classTopics: [],
    allStudents: [],
    ...overrides,
});

describe('separationConflictIds', () => {
    const seps = [{ ids: ['Anna', 'Bob'] }, { ids: ['Anna', 'Carl'] }];

    it('finder alle de medlemmer, eleven skal undgå', () => {
        const g = group('G1', ['Bob', 'Carl', 'Dina']);
        const ids = separationConflictIds(student('Anna'), g, { idCol: 'Navn', separations: seps });
        expect(ids.sort()).toEqual(['Bob', 'Carl']);
    });

    it('svarer tomt, når der ingen konflikt er', () => {
        const g = group('G1', ['Dina', 'Erik']);
        const ids = separationConflictIds(student('Anna'), g, { idCol: 'Navn', separations: seps });
        expect(ids).toEqual([]);
    });

    it('tæller aldrig eleven som en konflikt med sig selv', () => {
        // Tilbagevendende elev der stadig står i gruppen
        const g = group('G1', ['Anna', 'Dina']);
        const ids = separationConflictIds(student('Anna'), g, { idCol: 'Navn', separations: seps });
        expect(ids).toEqual([]);
    });
});

describe('findBestGroup — grundregler', () => {
    it('svarer null uden grupper eller uden ulåste grupper', () => {
        expect(findBestGroup(student('Ny'), [], baseCtx())).toBe(null);
        expect(findBestGroup(student('Ny'), null, baseCtx())).toBe(null);
        const allLocked = [group('G1', ['A'], { locked: true })];
        expect(findBestGroup(student('Ny'), allLocked, baseCtx())).toBe(null);
    });

    it('vælger aldrig en låst gruppe', () => {
        const groups = [
            group('Låst lille', [], { locked: true }),
            group('Åben stor', ['A', 'B', 'C']),
        ];
        expect(findBestGroup(student('Ny'), groups, baseCtx()).name).toBe('Åben stor');
    });

    it('foretrækker den mindste gruppe, når hverken emner eller regler gælder', () => {
        const groups = [group('Stor', ['A', 'B', 'C']), group('Lille', ['D'])];
        expect(findBestGroup(student('Ny'), groups, baseCtx()).name).toBe('Lille');
    });
});

describe('findBestGroup — undgåelse brydes kun når den SKAL, og emnet kommer lige efter', () => {
    const seps = [{ ids: ['Ny', 'Bob'] }];

    it('inden for samme emne vælges den konfliktfri gruppe (ingen advarsel nødvendig)', () => {
        const groups = [
            group('A-med-Bob', ['Bob'], { topic: 'EmneA' }),
            group('A-fri', ['Carl'], { topic: 'EmneA' }),
            group('B-stor', ['D', 'E', 'F', 'G'], { topic: 'EmneB' }),
        ];
        const ctx = baseCtx({ separations: seps, classTopics: ['EmneA', 'EmneB'] });
        // EmneA (2 elever) er mindst belastet → vælg A-gruppe; den konflikt-
        // fri af de to skal vinde, så undgåelsen overholdes.
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('A-fri');
    });

    it('undgåelsen vejer tungere end emnet (576., Kenneths ja 22/12)', () => {
        const groups = [
            group('A-med-Bob', ['Bob'], { topic: 'EmneA' }),
            group('B-fri', ['D', 'E', 'F'], { topic: 'EmneB' }),
        ];
        const ctx = baseCtx({ separations: seps, classTopics: ['EmneA', 'EmneB'] });
        // EmneA har 1 elev, EmneB har 3. Før afgjorde emnet det, og Ny kom
        // sammen med Bob, selv om B var fri for konflikten.
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('B-fri');
    });

    it('en almindelig Adskil vejer også tungere end emnet', () => {
        const all = [student('Ny', { Rolle: 'Leder' }), student('Bob', { Rolle: 'Leder' }), ...['D', 'E', 'F'].map(id => student(id))];
        const groups = [
            group('A-med-Bob', ['Bob'], { topic: 'EmneA' }),
            group('B-fri', ['D', 'E', 'F'], { topic: 'EmneB' }),
        ];
        const ctx = baseCtx({ rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }], classTopics: ['EmneA', 'EmneB'], allStudents: all });
        expect(findBestGroup(all[0], groups, ctx).name).toBe('B-fri');
    });

    it('bryder undgåelsen, når alle ulåste grupper har en konflikt', () => {
        const groups = [
            group('A-med-Bob', ['Bob'], { topic: 'EmneA' }),
            group('B-fri', ['D', 'E', 'F'], { topic: 'EmneB', locked: true }),
        ];
        const ctx = baseCtx({ separations: seps, classTopics: ['EmneA', 'EmneB'] });
        // Den frie gruppe er låst. Det er PRÆCIS her advarslen skal fyre.
        const chosen = findBestGroup(student('Ny'), groups, ctx);
        expect(chosen.name).toBe('A-med-Bob');
        expect(separationConflictIds(student('Ny'), chosen, { idCol: 'Navn', separations: seps }))
            .toEqual(['Bob']);
    });

    it('ved emne-uafgjort afgør undgåelsen valget', () => {
        const groups = [
            group('A-med-Bob', ['Bob'], { topic: 'EmneA' }),
            group('B-fri', ['Carl'], { topic: 'EmneB' }),
        ];
        const ctx = baseCtx({ separations: seps, classTopics: ['EmneA', 'EmneB'] });
        // Begge emner har 1 elev → samme emne-score → konfliktfri vinder.
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('B-fri');
    });

    it('emne-match er case-insensitivt', () => {
        const groups = [
            group('A', ['x', 'y', 'z'], { topic: 'liberalisme' }),
            group('B', ['v'], { topic: 'KONSERVATISME' }),
        ];
        const ctx = baseCtx({ classTopics: ['Liberalisme', 'Konservatisme'] });
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('B');
    });

    it('låste gruppers elever tæller med i emne-regnskabet (som LPT i generation)', () => {
        const groups = [
            group('A-låst', ['p', 'q', 'r', 'v', 'w'], { topic: 'EmneA', locked: true }),
            group('A-åben', ['s'], { topic: 'EmneA' }),
            group('B-åben', ['t', 'u'], { topic: 'EmneB' }),
        ];
        const ctx = baseCtx({ classTopics: ['EmneA', 'EmneB'] });
        // EmneA har reelt 3 elever pr. gruppe (5 låste + 1 i to grupper),
        // EmneB 2 → B-åben skal vinde. Taltes låste ikke med, så EmneA falsk
        // underbelastet ud (1 < 2).
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('B-åben');
    });

    it('undgåelse vejer tungere end gruppestørrelse', () => {
        const groups = [
            group('Lille-med-Bob', ['Bob'], {}),
            group('Stor-fri', ['C', 'D', 'E', 'F', 'G', 'H']),
        ];
        const ctx = baseCtx({ separations: seps });
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('Stor-fri');
    });
});

describe('findBestGroup — fordel/klyng som tiebreaker', () => {
    const allStudents = [
        student('Bob', { Køn: 'M' }),
        student('Carl', { Køn: 'M' }),
        student('Dina', { Køn: 'K' }),
    ];

    it('distribute foretrækker gruppen med færrest samme værdi', () => {
        const groups = [group('M-tung', ['Bob', 'Carl']), group('Blandet', ['Dina', 'Bob'])];
        const ctx = baseCtx({
            rules: [{ type: 'distribute', column: 'Køn' }],
            allStudents,
        });
        // Begge har 2 medlemmer (samme størrelses-score); 'M-tung' har 2 M'er,
        // 'Blandet' 1 → distribute peger på 'Blandet' for en M-elev.
        expect(findBestGroup(student('Ny', { Køn: 'M' }), groups, ctx).name).toBe('Blandet');
    });

    it('cluster foretrækker gruppen med flest samme værdi', () => {
        const groups = [group('M-tung', ['Bob', 'Carl']), group('Blandet', ['Dina', 'Bob'])];
        const ctx = baseCtx({
            rules: [{ type: 'cluster', column: 'Køn' }],
            allStudents,
        });
        expect(findBestGroup(student('Ny', { Køn: 'M' }), groups, ctx).name).toBe('M-tung');
    });

    // Prioriteringen øverst i placement.js lover at "mindste gruppe" (niveau 3)
    // står HØJERE end reglerne (niveau 4). Talte reglerne rå medlemmer, holdt
    // det ikke: to klyng-regler i en stor gruppe kunne samle nok point til at
    // sende efternøleren hen i den gruppe, der i forvejen var størst.
    it('kan ikke overtrumfe gruppestørrelsen, uanset hvor mange klyng-regler der er', () => {
        const manyGroups = [];
        for (let i = 0; i < 8; i++) manyGroups.push(student(`m${i}`, { Køn: 'M', Linje: 'A' }));
        manyGroups.push(student('sol', { Køn: 'M', Linje: 'A' }));

        const groups = [
            group('Stor-og-ens', ['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']),
            group('Lille', ['sol']),
        ];
        const ctx = baseCtx({
            rules: [
                { type: 'cluster', column: 'Køn' },
                { type: 'cluster', column: 'Linje' },
            ],
            allStudents: manyGroups,
        });
        // Begge grupper er 100 % ens på begge regler — så reglerne er uafgjorte,
        // og størrelsen skal afgøre det.
        expect(findBestGroup(student('Ny', { Køn: 'M', Linje: 'A' }), groups, ctx).name)
            .toBe('Lille');
    });

    it('en tom gruppe straffes ikke af en fordel-regel', () => {
        const groups = [group('Tom', []), group('Blandet', ['Dina'])];
        const ctx = baseCtx({
            rules: [{ type: 'distribute', column: 'Køn' }],
            allStudents,
        });
        expect(findBestGroup(student('Ny', { Køn: 'M' }), groups, ctx).name).toBe('Tom');
    });

    it('forstår legacy regel-felter (attribute/name)', () => {
        const groups = [group('M-tung', ['Bob', 'Carl']), group('Blandet', ['Dina', 'Bob'])];
        const ctx = baseCtx({
            rules: [{ name: 'distribute', attribute: 'Køn' }],
            allStudents,
        });
        expect(findBestGroup(student('Ny', { Køn: 'M' }), groups, ctx).name).toBe('Blandet');
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Fund fra efternøler-gennemsynet 2026-09-01.
//
// Modalen er lavet til at sætte en FRAVÆRENDE elev tilbage — så en klasse
// med fravær er normaltilfældet, ikke undtagelsen. Alligevel talte alle tre
// størrelses-følsomme niveauer (emne, gruppestørrelse, regler) de fraværende
// med, som om de sad der. Og regel-leddet sammenlignede rå celleværdier, så
// det kunne se to kategorier ("Dreng"/"dreng") eller en kategori for meget
// (den tomme celle), hvor gruppedannelsen så én henholdsvis ingen.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('findBestGroup — fraværende sidder der ikke', () => {
    const absentIds = (id, extra = {}) => student(id, { _excluded: true, ...extra });

    it('gruppestørrelsen tæller kun dem der er til stede', () => {
        const allStudents = [
            student('a1'), student('a2'), student('a3'),
            absentIds('b1'), absentIds('b2'), student('b3'), student('b4'),
        ];
        const groups = [
            group('Tre-til-stede', ['a1', 'a2', 'a3']),
            group('Fire-men-to-væk', ['b1', 'b2', 'b3', 'b4']),
        ];
        // Rå medlemstal: 3 mod 4 → den første. Til stede: 3 mod 2 → den anden.
        expect(findBestGroup(student('Ny'), groups, baseCtx({ allStudents })).name)
            .toBe('Fire-men-to-væk');
    });

    it('emne-regnskabet tæller kun dem der er til stede', () => {
        const allStudents = [
            absentIds('a1'), absentIds('a2'), student('a3'), student('a4'),
            student('b1'), student('b2'), student('b3'),
        ];
        const groups = [
            group('Klima', ['a1', 'a2', 'a3', 'a4'], { topic: 'Klima' }),
            group('EU', ['b1', 'b2', 'b3'], { topic: 'EU' }),
        ];
        // Rå: Klima 4, EU 3 → EU er mindst belastet. Til stede: Klima 2, EU 3
        // → Klima er den der mangler elever.
        const ctx = baseCtx({ allStudents, classTopics: ['Klima', 'EU'] });
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('Klima');
    });

    it('regel-tiebreakeren ser bort fra fraværende gruppekammerater', () => {
        const allStudents = [
            absentIds('a1', { Køn: 'M' }), student('a2', { Køn: 'K' }),
            student('b1', { Køn: 'M' }), absentIds('b2', { Køn: 'K' }),
        ];
        const groups = [
            group('M-er-væk', ['a1', 'a2']),
            group('M-er-her', ['b1', 'b2']),
        ];
        const ctx = baseCtx({ allStudents, rules: [{ type: 'cluster', column: 'Køn' }] });
        // Begge har én til stede. Klyng skal pege på gruppen hvor det er
        // drengen der SIDDER der — ikke den hvor han er meldt fraværende.
        expect(findBestGroup(student('Ny', { Køn: 'M' }), groups, ctx).name)
            .toBe('M-er-her');
    });

    it('et spøgelse (medlem uden elevrække) sidder ikke i lokalet, når der er elevrækker', () => {
        // Efter W1 bliver slettede og udmeldte stående i grupperne. En gruppe
        // med én elev og tre spøgelser har én i lokalet (workflow-gennemsynet 12/12).
        const ghosts = ['spøgelse1', 'spøgelse2', { id: 'spøgelse3', name: 'Bo', isGhost: true }];
        const groups = [group('To-rigtige', ['a1', 'a2']), group('Én-og-spøgelser', ['b1', ...ghosts])];
        const ctx = baseCtx({ allStudents: [student('a1'), student('a2'), student('b1')] });
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('Én-og-spøgelser');
        // Er der KUN spøgelser, sad eleven alene dér (621.).
        groups[1].members = ghosts;
        expect(findBestGroup(student('Ny'), groups, ctx).name).toBe('To-rigtige');
    });

    it('uden elevrækker i ctx tælles et medlem uden række med', () => {
        // Ellers ville hver gruppe klappe ned til størrelse nul.
        const groups = [group('To', ['x1', 'x2']), group('Én', ['y1'])];
        expect(findBestGroup(student('Ny'), groups, baseCtx({ allStudents: [] })).name).toBe('Én');
    });
});

describe('findBestGroup — værdierne måles som gruppedannelsen måler dem', () => {
    it('store og små bogstaver er samme værdi', () => {
        // canonicalizeCategoricalCasing() folder dem, FØR motoren ser dataene.
        // Den matchende gruppe står bevidst SIDST: med rå sammenligning var
        // begge grupper uafgjorte, og den første vandt.
        const allStudents = [student('p1', { Køn: 'Pige' }), student('d1', { Køn: '  dreng ' })];
        const groups = [group('Piger', ['p1']), group('Drenge', ['d1'])];
        const ctx = baseCtx({ allStudents, rules: [{ type: 'cluster', column: 'Køn' }] });
        expect(findBestGroup(student('Ny', { Køn: 'Dreng' }), groups, ctx).name)
            .toBe('Drenge');
    });

    it('en tom celle samler ikke eleven med de andre tomme celler', () => {
        // "Ikke udfyldt" er ikke en kategori — hverken her eller i
        // scoring.normalize_value(). Den tomme gruppe står sidst: før vandt
        // den på et klyng-match, nu er reglen tavs og de to er lige store.
        const allStudents = [student('m1', { Køn: 'M' }), student('e1', { Køn: '' })];
        const groups = [group('Med-svar', ['m1']), group('Uden-svar', ['e1'])];
        const ctx = baseCtx({ allStudents, rules: [{ type: 'cluster', column: 'Køn' }] });
        expect(findBestGroup(student('Ny', { Køn: '' }), groups, ctx).name)
            .toBe('Med-svar');
    });

    it('en tom celle gør ikke gruppen mindre ens', () => {
        // Nævneren er de medlemmer der HAR svaret (samme regnestykke som
        // n_valued i scoring._score_distribute), ikke gruppestørrelsen: en
        // gruppe med én dreng og én tom celle er 100 % drenge, ikke 50 %.
        const allStudents = [
            student('m1', { Køn: 'M' }), student('e1', { Køn: '' }),
            student('m2', { Køn: 'M' }), student('m3', { Køn: 'M' }),
        ];
        const groups = [
            group('Dreng-og-tom', ['m1', 'e1']),
            group('To-drenge', ['m2', 'm3']),
        ];
        const ctx = baseCtx({ allStudents, rules: [{ type: 'cluster', column: 'Køn' }] });
        // Begge er nu 100 % ens for en dreng, og lige store — så klyng-reglen
        // afgør ikke længere noget, og den første gruppe bliver stående.
        expect(findBestGroup(student('Ny', { Køn: 'M' }), groups, ctx).name)
            .toBe('Dreng-og-tom');
    });

    it('en elev uden svar i kolonnen bliver ikke flyttet af reglen', () => {
        const allStudents = [student('m1', { Køn: 'M' }), student('m2', { Køn: 'M' })];
        const groups = [group('Lille', ['m1']), group('Stor', ['m1', 'm2'])];
        const ctx = baseCtx({ allStudents, rules: [{ type: 'distribute', column: 'Køn' }] });
        expect(findBestGroup(student('Ny', { Køn: null }), groups, ctx).name).toBe('Lille');
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Hele regelsættet, ikke kun fordel/klyng
//
// Dialogen lover læreren, at systemet finder den bedste gruppe. Indtil nu så
// den kun på emne, undgåelser, størrelse, Fordel og Klyng — så en efternøler
// kunne bryde en aftale, en Opdel-regel, en Adskil-regel eller matrixens
// én-pr.-stamgruppe, uden at noget sagde fra.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('partnersOutside — hvem mangler eleven at sidde hos?', () => {
    const ctx = { idCol: 'Navn', togetherComponents: [['Anna', 'Bob', 'Carl']] };

    it('nævner kun de partnere der IKKE sidder i gruppen', () => {
        expect(partnersOutside(student('Anna'), group('G1', ['Bob']), ctx)).toEqual(['Carl']);
    });

    it('tom liste når aftalen er hel', () => {
        expect(partnersOutside(student('Anna'), group('G1', ['Bob', 'Carl']), ctx)).toEqual([]);
    });

    it('tom liste når eleven slet ikke har en aftale', () => {
        expect(partnersOutside(student('Dina'), group('G1', ['Bob']), ctx)).toEqual([]);
    });
});

describe('findBestGroup — Skal sammen vejer tungest', () => {
    const ctx = (extra = {}) => baseCtx({
        togetherComponents: [['Anna', 'Bob']],
        ...extra,
    });

    it('vælger partnerens gruppe, selv om den er størst', () => {
        const groups = [group('G1', ['Carl']), group('G2', ['Bob', 'Dina', 'Erik'])];
        expect(findBestGroup(student('Anna'), groups, ctx()).name).toBe('G2');
    });

    it('slår både emnet og en undgåelse', () => {
        // Emnet "Klima" har færrest elever OG ingen undgåelse — men Bob sidder
        // i EU-gruppen, og aftalen er et krav, ikke en vægt.
        const groups = [
            group('G1', [], { topic: 'Klima' }),
            group('G2', ['Bob', 'Carl'], { topic: 'EU' }),
        ];
        const found = findBestGroup(student('Anna'), groups, ctx({
            classTopics: ['Klima', 'EU'],
            separations: [{ ids: ['Anna', 'Carl'] }],
        }));
        expect(found.name).toBe('G2');
    });

    it('en FRAVÆRENDE partner tæller stadig — han sidder der jo stadig', () => {
        // Vinduet er lavet til at sætte en fraværende tilbage, og partneren kan
        // udmærket selv være væk i dag. Gruppen er hans alligevel. G2 er
        // mindst (én til stede mod to), så uden aftalen ville den vinde.
        const groups = [group('G1', ['Bob', 'Dina', 'Erik']), group('G2', ['Carl'])];
        const found = findBestGroup(student('Anna'), groups, ctx({
            allStudents: [
                student('Bob', { _excluded: true }), student('Dina'),
                student('Erik'), student('Carl'),
            ],
        }));
        expect(found.name).toBe('G1');
    });

    it('en aftale i en LÅST gruppe kan ikke opfyldes — og siges videre', () => {
        const locked = group('G1', ['Bob'], { locked: true });
        const groups = [locked, group('G2', ['Carl'])];
        const found = findBestGroup(student('Anna'), groups, ctx());
        expect(found.name).toBe('G2');
        expect(partnersOutside(student('Anna'), found, ctx())).toEqual(['Bob']);
    });
});

// Gerne med én af (ny aftale 2/12 2026): før kendte efternøler-vinduet den
// ikke, så en elev med et ønske blev bare sat i den mindste gruppe.
describe('findBestGroup — Gerne med én af', () => {
    const ctx = (extra = {}) => baseCtx({
        preferGroups: [{ ids: ['Anna', 'Bob', 'Carl'] }],
        ...extra,
    });

    it('hovedpersonen går til en makkers gruppe, selv om den er større', () => {
        const groups = [group('G1', ['Dina']), group('G2', ['Carl', 'Erik'])];
        expect(findBestGroup(student('Anna'), groups, ctx()).name).toBe('G2');
    });

    it('en makker går til hovedpersonen, når hovedpersonen ingen makker har', () => {
        const groups = [group('G1', ['Dina']), group('G2', ['Anna', 'Erik'])];
        expect(findBestGroup(student('Bob'), groups, ctx()).name).toBe('G2');
    });

    it('har hovedpersonen allerede en makker, trækkes der ikke flere til', () => {
        // Carl sidder hos Anna, så Bob ændrer intet dér: den mindste gruppe vinder.
        const groups = [group('G1', ['Dina']), group('G2', ['Anna', 'Carl'])];
        expect(findBestGroup(student('Bob'), groups, ctx()).name).toBe('G1');
    });

    it('vejer under en undgåelse', () => {
        const groups = [group('G1', ['Dina']), group('G2', ['Carl', 'Erik'])];
        const found = findBestGroup(student('Anna'), groups, ctx({
            separations: [{ ids: ['Anna', 'Erik'] }],
        }));
        expect(found.name).toBe('G1');
    });

    it('vejer under elevens egen gruppe', () => {
        const home = group('G1', ['Dina']);
        const groups = [home, group('G2', ['Carl'])];
        const found = findBestGroup(student('Anna'), groups, ctx({ homeGroup: home }));
        expect(found.name).toBe('G1');
    });

    it('vejer over gruppestørrelsen og de bløde regler', () => {
        const groups = [group('G1', []), group('G2', ['Carl', 'Erik', 'Dina'])];
        const found = findBestGroup(student('Anna', { Køn: 'P' }), groups, ctx({
            rules: [{ type: 'distribute', column: 'Køn' }],
            allStudents: [student('Carl', { Køn: 'P' }), student('Erik', { Køn: 'P' }),
                student('Dina', { Køn: 'P' }), student('Anna', { Køn: 'P' })],
        }));
        expect(found.name).toBe('G2');
    });

    it('uden aftaler er alt som før', () => {
        const groups = [group('G1', ['Dina']), group('G2', ['Carl', 'Erik'])];
        expect(findBestGroup(student('Anna'), groups, ctx({ preferGroups: [] })).name).toBe('G1');
    });
});

describe('preferWishesFor', () => {
    it('springer ødelagte og tomme aftaler over', () => {
        const wishes = preferWishesFor(student('Anna'), 'Navn',
            [null, { ids: [] }, { ids: ['Anna'] }, { ids: ['Anna', 'Anna'] }, { foo: 1 }]);
        expect(wishes).toEqual([]);
    });
});

describe('findBestGroup — matrixens én pr. stamgruppe', () => {
    const sourceById = new Map([
        ['Anna', 'grp 1'], ['Bob', 'grp 1'], ['Carl', 'grp 2'], ['Dina', 'grp 3'],
    ]);

    it('undgår gruppen der allerede har en fra samme stamgruppe', () => {
        // G1 er MINDST, men har Bob fra "grp 1" — samme kilde som Anna.
        const groups = [group('M1', ['Bob']), group('M2', ['Carl', 'Dina'])];
        const found = findBestGroup(student('Anna'), groups, baseCtx({
            sourceById,
            allStudents: [student('Bob'), student('Carl'), student('Dina')],
        }));
        expect(found.name).toBe('M2');
    });

    it('uden kilde-kort opfører den sig som før (mindste gruppe vinder)', () => {
        const groups = [group('M1', ['Bob']), group('M2', ['Carl', 'Dina'])];
        const found = findBestGroup(student('Anna'), groups, baseCtx({
            allStudents: [student('Bob'), student('Carl'), student('Dina')],
        }));
        expect(found.name).toBe('M1');
    });
});

describe('findBestGroup — Opdel og Adskil', () => {
    it('Opdel: eleven sættes ved bordet med sin egen værdi', () => {
        // G2 er størst, men G1 ville få en fremmed ind på et rent "EU"-bord.
        const students = [
            student('Bob', { Emne: 'EU' }), student('Carl', { Emne: 'EU' }),
            student('Dina', { Emne: 'Klima' }),
        ];
        const groups = [group('G1', ['Bob']), group('G2', ['Carl', 'Dina'])];
        // Dina sidder i G2, så G2 er allerede blandet; G1 er rent EU.
        const found = findBestGroup(student('Ny', { Emne: 'Klima' }), groups, baseCtx({
            rules: [{ type: 'aggregate', column: 'Emne' }],
            allStudents: students,
        }));
        expect(found.name).toBe('G2');
    });

    const roleStudents = [
        student('Bob', { Rolle: 'Ordstyrer' }),
        student('Carl', { Rolle: 'Referent' }),
        student('Dina', { Rolle: 'Referent' }),
    ];
    const roleGroups = () => [group('G1', ['Bob']), group('G2', ['Carl', 'Dina'])];

    it('Adskil: gruppen der allerede har værdien fravælges', () => {
        const found = findBestGroup(student('Ny', { Rolle: 'Ordstyrer' }), roleGroups(), baseCtx({
            rules: [{ type: 'separate', column: 'Rolle', value: 'Ordstyrer' }],
            allStudents: roleStudents,
        }));
        // G1 er MINDST, men har en ordstyrer i forvejen.
        expect(found.name).toBe('G2');
    });

    it('Adskil siger intet om en elev uden den valgte værdi', () => {
        const found = findBestGroup(student('Ny', { Rolle: 'Referent' }), roleGroups(), baseCtx({
            rules: [{ type: 'separate', column: 'Rolle', value: 'Ordstyrer' }],
            allStudents: roleStudents,
        }));
        expect(found.name).toBe('G1');   // igen bare mindste gruppe
    });
});

describe('findBestGroup — Saml, Balancér og Ensartede som tiebreaker', () => {
    it('Saml trækker mod gruppen med samme værdi', () => {
        const students = [student('Bob', { Emne: 'EU' }), student('Carl', { Emne: 'Klima' })];
        const groups = [group('G1', ['Bob']), group('G2', ['Carl'])];
        const found = findBestGroup(student('Ny', { Emne: 'EU' }), groups, baseCtx({
            rules: [{ type: 'group_sort', column: 'Emne' }],
            allStudents: students,
        }));
        expect(found.name).toBe('G1');
    });

    it('Ensartede sætter eleven hos dem, der ligner hende', () => {
        const students = [student('Bob', { Kar: '12' }), student('Carl', { Kar: '2' })];
        const groups = [group('G1', ['Bob']), group('G2', ['Carl'])];
        const found = findBestGroup(student('Ny', { Kar: '11' }), groups, baseCtx({
            rules: [{ type: 'minimizediff', column: 'Kar' }],
            allStudents: [...students, student('Ny', { Kar: '11' })],
        }));
        expect(found.name).toBe('G1');
    });

    it('Balancér trækker gruppens gennemsnit mod klassens', () => {
        // Klassens gennemsnit er 7. G1 ligger lavt (2) og G2 højt (12);
        // en 12-tals-elev hører hjemme i G1, hvis snittet skal nærme sig 7.
        const students = [student('Bob', { Kar: '2' }), student('Carl', { Kar: '12' })];
        const groups = [group('G1', ['Bob']), group('G2', ['Carl'])];
        const found = findBestGroup(student('Ny', { Kar: '12' }), groups, baseCtx({
            rules: [{ type: 'balance', column: 'Kar' }],
            allStudents: [...students, student('Ny', { Kar: '12' })],
        }));
        expect(found.name).toBe('G1');
    });

    it('Balancér under Opdel måles mod elevens eget hold, ikke hele klassen', () => {
        // Hold A ligger højt (G1 snit 70, G2 snit 90), hold B lavt (10).
        // Klassens snit er ca. 42 — så tæt kommer ingen gruppe på hold A.
        // Holdets snit (med Ny) er 68: en svag elev skal i den STÆRKE
        // gruppe, hvis holdets grupper skal ligne hinanden.
        const students = [
            student('a1', { Hold: 'A', Kar: '70' }), student('a2', { Hold: 'A', Kar: '70' }),
            student('a3', { Hold: 'A', Kar: '90' }), student('a4', { Hold: 'A', Kar: '90' }),
            student('b1', { Hold: 'B', Kar: '10' }), student('b2', { Hold: 'B', Kar: '10' }),
            student('b3', { Hold: 'B', Kar: '10' }), student('b4', { Hold: 'B', Kar: '10' }),
        ];
        const ny = student('Ny', { Hold: 'A', Kar: '20' });
        const groups = [
            group('G1', ['a1', 'a2']), group('G2', ['a3', 'a4']),
            group('G3', ['b1', 'b2']), group('G4', ['b3', 'b4']),
        ];
        const found = findBestGroup(ny, groups, baseCtx({
            rules: [{ type: 'aggregate', column: 'Hold' }, { type: 'balance', column: 'Kar' }],
            allStudents: [...students, ny],
        }));
        expect(found.name).toBe('G2');
    });

    it('Balancér måler klassens snit på dem, der er her i dag', () => {
        // Til stede: Bob 2, Carl 12, Ny 8 → snit 7,3; G1 kommer tættest.
        // De to fraværende 12-taller må ikke trække snittet op til 9,2,
        // for så ville G2 vinde — gruppedannelsen ser dem slet ikke.
        const students = [
            student('Bob', { Kar: '2' }), student('Carl', { Kar: '12' }),
            student('Dina', { Kar: '12', _excluded: true }),
            student('Erik', { Kar: '12', _excluded: true }),
        ];
        const ny = student('Ny', { Kar: '8', _excluded: true });
        const groups = [group('G1', ['Bob', 'Dina']), group('G2', ['Carl', 'Erik'])];
        const found = findBestGroup(ny, groups, baseCtx({
            rules: [{ type: 'balance', column: 'Kar' }],
            allStudents: [...students, ny],
        }));
        expect(found.name).toBe('G1');
    });

    it('Balancér på en rangeret tekstkolonne regner med rangen, som motoren', () => {
        // Lav < Middel < Høj = 1 < 2 < 3. G1 er lav (1), G2 er høj (3), og
        // snittet af dem, der er her, er 7/3 ≈ 2,3. En "Høj" hører hjemme i G1.
        // Uden rangeringen læste placeringen "Høj" som ingen tal og sprang
        // reglen over — så afgjorde lodtrækningen.
        const students = [student('Bob', { Niv: 'Lav' }), student('Carl', { Niv: 'Høj' })];
        const ny = student('Ny', { Niv: 'Høj' });
        const groups = [group('G1', ['Bob']), group('G2', ['Carl'])];
        for (const r of [0, 0.99]) {
            const found = findBestGroup(ny, groups, baseCtx({
                rules: [{ type: 'balance', column: 'Niv' }],
                allStudents: [...students, ny],
                columnOrders: { Niv: ['Lav', 'Middel', 'Høj'] },
                random: () => r,
            }));
            expect(found.name).toBe('G1');
        }
    });

    it('Ensartede på en rangeret tekstkolonne — også når eleven ikke står i listen', () => {
        // Rangen læses uden hensyn til store/små bogstaver og mellemrum, som i
        // applyColumnOrders. "Top" (4) ligner "Høj" (3) mere end "lav" (1).
        const students = [student('Bob', { Niv: 'lav' }), student('Carl', { Niv: 'Høj ' })];
        const groups = [group('G1', ['Bob']), group('G2', ['Carl'])];
        for (const r of [0, 0.99]) {
            const found = findBestGroup(student('Ny', { Niv: 'Top' }), groups, baseCtx({
                rules: [{ type: 'minimizediff', column: 'Niv' }],
                allStudents: students,
                columnOrders: { Niv: ['Lav', 'Middel', 'Høj', 'Top'] },
                random: () => r,
            }));
            expect(found.name).toBe('G2');
        }
    });

    it('de bløde regler kan stadig ikke overtrumfe gruppestørrelsen', () => {
        const students = [
            student('Bob', { Emne: 'EU' }), student('Carl', { Emne: 'EU' }),
            student('Dina', { Emne: 'EU' }), student('Erik', { Emne: 'Klima' }),
        ];
        const groups = [group('G1', ['Erik']), group('G2', ['Bob', 'Carl', 'Dina'])];
        const found = findBestGroup(student('Ny', { Emne: 'EU' }), groups, baseCtx({
            rules: [
                { type: 'group_sort', column: 'Emne' },
                { type: 'cluster', column: 'Emne' },
            ],
            allStudents: students,
        }));
        expect(found.name).toBe('G1');
    });
});

describe('findBestGroup — lige score trækker lod', () => {
    const allStudents = [student('a1'), student('b1'), student('c1')];
    const equalGroups = () => [group('G1', ['a1']), group('G2', ['b1']), group('G3', ['c1'])];

    it('kan vælge hver af de 100 % lige gode grupper', () => {
        const pick = r => findBestGroup(student('Ny'), equalGroups(),
            baseCtx({ allStudents, random: () => r })).name;
        expect(pick(0)).toBe('G1');
        expect(pick(0.5)).toBe('G2');
        expect(pick(0.99)).toBe('G3');
    });

    it('trækker ikke lod, når én gruppe er bare en smule bedre', () => {
        // G2 er mindst og vinder på størrelsen, uanset lodtrækningen.
        const groups = [group('G1', ['a1', 'c1']), group('G2', ['b1']), group('G3', ['a1', 'c1'])];
        for (const r of [0, 0.5, 0.99]) {
            expect(findBestGroup(student('Ny'), groups,
                baseCtx({ allStudents, random: () => r })).name).toBe('G2');
        }
    });

    it('bruger Math.random, når kalderen ikke giver en lodtrækning', () => {
        const ctx = baseCtx({ allStudents });
        delete ctx.random;
        const seen = new Set();
        for (let i = 0; i < 200; i++) seen.add(findBestGroup(student('Ny'), equalGroups(), ctx).name);
        expect([...seen].sort()).toEqual(['G1', 'G2', 'G3']);
    });
});

// 108. gennemsyn (13/11 2026): placeringen regner med det samme som motoren.
describe('placementRules — i matrix kun de regler, motoren får', () => {
    const rules = [
        { type: 'aggregate', column: 'Hold' },
        { type: 'balance', column: 'Kar' },
    ];

    it('fjerner en gammel gemt Opdel i matrix, men ikke i stamgrupperne', () => {
        expect(placementRules(rules, true)).toEqual([{ type: 'balance', column: 'Kar' }]);
        expect(placementRules(rules, false)).toBe(rules);
        expect(placementRules(null, true)).toEqual([]);
    });

    it('en efternøler i matrix holdes ikke væk fra en gruppe af en Opdel, motoren ignorerer', () => {
        // M1 er MINDST. Med Opdel på "Hold" ville M2 (rent A-hold) vinde;
        // motoren sender aldrig Opdel i matrix, så størrelsen afgør.
        const students = [
            student('Bob', { Hold: 'B' }), student('Carl', { Hold: 'A' }), student('Dina', { Hold: 'A' }),
        ];
        const groups = [group('M1', ['Bob']), group('M2', ['Carl', 'Dina'])];
        const ctx = (rs) => baseCtx({ rules: rs, allStudents: students });
        const ny = student('Ny', { Hold: 'A' });
        expect(findBestGroup(ny, groups, ctx(placementRules([{ type: 'aggregate', column: 'Hold' }], true))).name)
            .toBe('M1');
        // Stamgrupperne beholder Opdel som før.
        expect(findBestGroup(ny, groups, ctx(placementRules([{ type: 'aggregate', column: 'Hold' }], false))).name)
            .toBe('M2');
    });
});

describe('findBestGroup — "Adskil altid" vejer tungest af reglerne (forslag 91)', () => {
    // Som i motoren (levelPlan i motor/engine/rules.js): "Adskil altid" er
    // første trin, før undgåelserne og før matrixens stamgrupper. En
    // almindelig Adskil ligger UNDER begge.
    const students = [
        student('Bob', { Rolle: 'Ordstyrer' }),
        student('Carl', { Rolle: 'Referent' }),
    ];
    const strict = [{ type: 'strict_separate', column: 'Rolle', values: ['Ordstyrer'] }];
    const loose = [{ type: 'separate', column: 'Rolle', values: ['Ordstyrer'] }];

    it('matrix: hellere to fra samme stamgruppe end at bryde "Adskil altid"', () => {
        // M1 har Bob (ordstyrer, anden stamgruppe). M2 har Carl fra Annas egen stamgruppe.
        const sourceById = new Map([['Anna', 'grp 1'], ['Bob', 'grp 2'], ['Carl', 'grp 1']]);
        const groups = [group('M1', ['Bob']), group('M2', ['Carl'])];
        const found = findBestGroup(student('Anna', { Rolle: 'Ordstyrer' }), groups, baseCtx({
            rules: strict, sourceById, allStudents: students,
        }));
        expect(found.name).toBe('M2');
    });

    it('matrix: en almindelig Adskil viger stadig for stamgrupperne', () => {
        const sourceById = new Map([['Anna', 'grp 1'], ['Bob', 'grp 2'], ['Carl', 'grp 1']]);
        const groups = [group('M1', ['Bob']), group('M2', ['Carl'])];
        const found = findBestGroup(student('Anna', { Rolle: 'Ordstyrer' }), groups, baseCtx({
            rules: loose, sourceById, allStudents: students,
        }));
        expect(found.name).toBe('M1');
    });

    it('hellere bryde en undgåelse end "Adskil altid"', () => {
        // G1 har Bob (ordstyrer). G2 har Carl, som Anna skal undgå.
        const groups = [group('G1', ['Bob']), group('G2', ['Carl'])];
        const found = findBestGroup(student('Anna', { Rolle: 'Ordstyrer' }), groups, baseCtx({
            rules: strict, separations: [{ ids: ['Anna', 'Carl'] }], allStudents: students,
        }));
        expect(found.name).toBe('G2');
    });

    it('"Adskil altid" vejer tungere end emnefordelingen (576.)', () => {
        const topicStudents = [...students, student('Dina'), student('Eva')];
        const groups = [
            group('G1', ['Bob'], { topic: 'EU' }),
            group('G2', ['Carl', 'Dina', 'Eva'], { topic: 'Klima' }),
        ];
        const found = findBestGroup(student('Anna', { Rolle: 'Ordstyrer' }), groups, baseCtx({
            rules: strict, classTopics: ['EU', 'Klima'], allStudents: topicStudents,
        }));
        expect(found.name).toBe('G2');
    });
});

describe('findBestGroup — et lavere niveau kan aldrig lægge sig sammen og slå et højere', () => {
    // Før blev niveauerne lagt sammen med vægte (×20.000.000, ×5.000.000 …),
    // og hvert led blev ganget med et ANTAL (fx hvor mange i gruppen der
    // bryder "Adskil altid"). Så kunne fire brud på et lavere niveau veje som
    // ét på niveauet over. Nu sammenlignes niveauerne ét ad gangen.
    it('Opdel brydes ikke, selv om den anden gruppe bryder "Adskil altid" mange gange', () => {
        const students = [
            student('Bo', { Hold: 'B', Rolle: 'Referent' }),
            ...['O1', 'O2', 'O3', 'O4', 'O5'].map(id => student(id, { Hold: 'A', Rolle: 'Ordstyrer' })),
        ];
        // G1 er lille, men på hold B. G2 er på Annas hold A, men fuld af ordstyrere.
        const groups = [group('G1', ['Bo']), group('G2', ['O1', 'O2', 'O3', 'O4', 'O5'])];
        const found = findBestGroup(student('Anna', { Hold: 'A', Rolle: 'Ordstyrer' }), groups, baseCtx({
            rules: [
                { type: 'aggregate', column: 'Hold' },
                { type: 'strict_separate', column: 'Rolle', values: ['Ordstyrer'] },
            ],
            allStudents: students,
        }));
        expect(found.name).toBe('G2');
    });

    it('matrix: mange undgåelser slår ikke "én pr. stamgruppe"', () => {
        const others = Array.from({ length: 12 }, (_, i) => `U${i + 1}`);
        const students = [student('Carl'), ...others.map(id => student(id))];
        const sourceById = new Map([['Anna', 'grp 1'], ['Carl', 'grp 1'], ...others.map(id => [id, 'grp 2'])]);
        // M1 har Carl fra Annas egen stamgruppe. M2 har tolv, Anna skal undgå.
        const groups = [group('M1', ['Carl']), group('M2', others)];
        const found = findBestGroup(student('Anna'), groups, baseCtx({
            sourceById,
            separations: others.map(id => ({ ids: ['Anna', id] })),
            allStudents: students,
        }));
        expect(found.name).toBe('M2');
    });
});

describe('brokenSeparateRules — advarslen om en brudt Adskil-regel', () => {
    const students = [
        student('Bob', { Rolle: 'Ordstyrer' }),
        student('Carl', { Rolle: 'Referent' }),
        student('Dina', { Rolle: 'ordstyrer ', _excluded: true }),
        student('Eva', { Rolle: 'ORDSTYRER' }),
    ];
    const rules = [{ type: 'strict_separate', column: 'Rolle', values: ['Ordstyrer'] }];
    const ctx = { idCol: 'Navn', rules, allStudents: students };

    it('nævner dem i gruppen med samme valgte værdi — uden forskel på store/små bogstaver', () => {
        const found = brokenSeparateRules(student('Ny', { Rolle: 'Ordstyrer' }), group('G', ['Bob', 'Carl', 'Eva']), ctx);
        expect(found).toEqual([{ column: 'Rolle', strict: true, ids: ['Bob', 'Eva'] }]);
    });

    it('en fraværende tæller ikke (samme som scoringen)', () => {
        expect(brokenSeparateRules(student('Ny', { Rolle: 'Ordstyrer' }), group('G', ['Dina', 'Carl']), ctx))
            .toEqual([]);
    });

    it('intet, når eleven ikke har en af de valgte værdier, og aldrig eleven selv', () => {
        expect(brokenSeparateRules(student('Ny', { Rolle: 'Referent' }), group('G', ['Bob']), ctx)).toEqual([]);
        expect(brokenSeparateRules(student('Bob', { Rolle: 'Ordstyrer' }), group('G', ['Bob']), ctx)).toEqual([]);
    });
});

describe('værdier og kilder sammenlignes i NFC som i motoren', () => {
    // "å" som ét tegn og som a + ring (U+030A) — fx fra en kopi på en Mac.
    // I NFC er de det samme, og det er motorens normalizeText også.
    const composed = 'Bål';
    const decomposed = 'Ba\u030Al';

    it('Opdel ser de to stavemåder som én værdi', () => {
        // G1 er STØRST, men rummer kun elevens egen værdi; G2 er mindst, men
        // en anden værdi. Ses de to stavemåder som to værdier, vinder G2.
        const students = [
            student('Bob', { Hold: decomposed }), student('Bo', { Hold: decomposed }),
            student('Carl', { Hold: 'Andet' }),
        ];
        const groups = [group('G1', ['Bob', 'Bo']), group('G2', ['Carl'])];
        const found = findBestGroup(student('Ny', { Hold: composed }), groups, baseCtx({
            rules: [{ type: 'aggregate', column: 'Hold' }],
            allStudents: students,
        }));
        expect(found.name).toBe('G1');
    });

    it('matrixSourceById giver samme kilde for de to stavemåder', () => {
        const map = matrixSourceById([
            { name: 'Gruppe 1', topic: composed, members: ['a'] },
            { name: 'Gruppe 2', topic: decomposed, members: ['b'] },
        ], 'topic');
        expect(map.get('a')).toBe(map.get('b'));
    });
});

describe('Opdel står over emnet, og et brud siges højt (127. gennemsyn)', () => {
    // Motoren giver grupperne emner, EFTER de er dannet hold for hold, og
    // flytter aldrig en elev over på det andet hold for emnernes skyld.
    const students = [
        student('A1', { Hold: 'A' }), student('A2', { Hold: 'A' }), student('A3', { Hold: 'A' }),
        student('B1', { Hold: 'B' }), student('B2', { Hold: 'B' }),
    ];
    const rules = [{ type: 'aggregate', column: 'Hold' }];

    it('emnet med færrest elever trækker ikke eleven over på det andet hold', () => {
        // Klima har færrest, men kun på hold B's gruppe.
        const groups = [
            group('G1', ['A1', 'A2', 'A3'], { topic: 'EU' }),
            group('G2', ['B1'], { topic: 'Klima' }),
            group('G3', ['B2'], { topic: 'EU' }),
        ];
        const found = findBestGroup(student('Ny', { Hold: 'A' }), groups, baseCtx({
            rules, allStudents: students, classTopics: ['EU', 'Klima'],
        }));
        expect(found.name).toBe('G1');
    });

    it('brokenSplitRule nævner dem fra det andet hold, kun dem der sidder der', () => {
        const rows = [...students, student('B3', { Hold: 'B', _excluded: true }), student('Tom', { Hold: '' })];
        const g = group('G2', ['B1', 'B3', 'Tom', 'A1']);
        const broken = brokenSplitRule(student('Ny', { Hold: 'a ' }), g, { idCol: 'Navn', rules, allStudents: rows });
        // A1 og B1 sad sammen i forvejen: gruppen var allerede blandet (579.).
        expect(broken).toEqual({ column: 'Hold', ids: ['B1'], mixed: true });
    });

    it('brokenSplitRule svarer null, når reglen holder eller intet kan sige', () => {
        const g = group('G1', ['A1', 'A2']);
        const ctx = { idCol: 'Navn', rules, allStudents: students };
        expect(brokenSplitRule(student('Ny', { Hold: 'A' }), g, ctx)).toBe(null);
        expect(brokenSplitRule(student('Ny', { Hold: '' }), group('G2', ['B1']), ctx)).toBe(null);
        expect(brokenSplitRule(student('Ny', { Hold: 'A' }), group('G2', ['B1']),
            { ...ctx, rules: [] })).toBe(null);
        // En gammel Opdel i matrix fjernes af placementRules og advarer ikke.
        expect(brokenSplitRule(student('Ny', { Hold: 'A' }), group('G2', ['B1']),
            { ...ctx, rules: placementRules(rules, true) })).toBe(null);
    });

    it('alle grupper på elevens hold er låst: placeret på det andet hold, og bruddet kan siges', () => {
        const groups = [
            group('G1', ['A1', 'A2'], { locked: true }),
            group('G2', ['B1', 'B2']),
        ];
        const ctx = baseCtx({ rules, allStudents: students });
        const ny = student('Ny', { Hold: 'A' });
        const found = findBestGroup(ny, groups, ctx);
        expect(found.name).toBe('G2');
        expect(brokenSplitRule(ny, found, ctx)).toEqual({ column: 'Hold', ids: ['B1', 'B2'] });
    });
});

describe('findBestGroup — en tilbagevendende elevs egen gruppe (128. gennemsyn, forslag 120)', () => {
    // Fire grupper á fire. Anna (G1) og Bo (G3) er meldt fraværende med
    // fluebenet og står stadig i deres grupper. LatecomerModal tager eleven ud
    // af sin gruppe lige før placeringen og giver gruppen med som homeGroup.
    const rows = () => ['a1', 'a2', 'a3', 'Anna', 'b1', 'b2', 'b3', 'b4',
        'c1', 'c2', 'c3', 'Bo', 'd1', 'd2', 'd3', 'd4']
        .map(id => student(id, { _excluded: id === 'Anna' || id === 'Bo' }));

    it('bliver i sin gruppe, når den står helt lige med en anden — uanset lodtrækningen', () => {
        // Anna er taget ud af G1 (3 til stede). G3 har også 3 til stede (Bo
        // er væk). Før trak lodtrækningen, og halvdelen af gangene endte Anna
        // i G3 — og Bo bagefter i G1: de byttede gruppe uden grund.
        for (const r of [0, 0.5, 0.99]) {
            const groups = [
                group('G1', ['a1', 'a2', 'a3']),
                group('G2', ['b1', 'b2', 'b3', 'b4']),
                group('G3', ['c1', 'c2', 'c3', 'Bo']),
                group('G4', ['d1', 'd2', 'd3', 'd4']),
            ];
            const pick = findBestGroup(student('Anna'), groups,
                baseCtx({ allStudents: rows(), random: () => r, homeGroup: groups[0] }));
            expect(pick.name).toBe('G1');
        }
    });

    // Forslag 120 (Kenneth sagde ja 14/11 2026): egen gruppe er et niveau
    // over gruppestørrelsen og de bløde regler. Før vandt en gruppe, der bare
    // var mindre i lokalet i dag, og eleven blev flyttet — varigt.
    const fourGroups = () => [
        group('G1', ['a1', 'a2', 'a3']),
        group('G2', ['b1', 'b2', 'b3', 'b4']),
        group('G3', ['c1', 'c2', 'c3', 'Bo']),
        group('G4', ['d1', 'd2', 'd3', 'd4']),
    ];

    it('bliver i sin gruppe, også når en anden gruppe er mindre i lokalet i dag', () => {
        // To fraværende i G3 (c3 og Bo): G3 har 2 til stede, G1 3.
        const all = rows().map(s => (s.Navn === 'c3' ? { ...s, _excluded: true } : s));
        const groups = fourGroups();
        const pick = findBestGroup(student('Anna'), groups,
            baseCtx({ allStudents: all, homeGroup: groups[0] }));
        expect(pick.name).toBe('G1');
    });

    it('de bløde regler flytter heller ikke eleven', () => {
        // Fordel på Køn: G1 er fuld af piger, G2 af drenge. Anna er pige, så
        // Fordel peger på G2 — men det er en blød regel, og Anna bliver.
        const køn = { a1: 'P', a2: 'P', a3: 'P', b1: 'D', b2: 'D', b3: 'D', b4: 'D', Anna: 'P' };
        const all = rows().map(s => ({ ...s, Køn: køn[s.Navn] || '' }));
        const groups = [group('G1', ['a1', 'a2', 'a3']), group('G2', ['b1', 'b2', 'b3'])];
        const pick = findBestGroup(student('Anna', { Køn: 'P' }), groups,
            baseCtx({ allStudents: all, rules: [{ type: 'distribute', column: 'Køn' }], homeGroup: groups[0] }));
        expect(pick.name).toBe('G1');
    });

    it('emnet flytter heller ikke eleven, selv om det andet emne har færre i dag (574.)', () => {
        // c2, c3 og Bo er stadig væk, så Klima har 1 til stede og EU 3. Før
        // vejede emnet tungere, og Anna kom tilbage til et nyt emne.
        const all = rows().map(s => (['c2', 'c3'].includes(s.Navn) ? { ...s, _excluded: true } : s));
        const groups = [group('G1', ['a1', 'a2', 'a3'], { topic: 'EU' }), group('G3', ['c1', 'c2', 'c3', 'Bo'], { topic: 'Klima' })];
        const ctx = extra => baseCtx({ allStudents: all, classTopics: ['EU', 'Klima'], ...extra });
        expect(findBestGroup(student('Anna'), groups, ctx({ homeGroup: groups[0] })).name).toBe('G1');
        // En helt ny elev går stadig til emnet med færrest.
        expect(findBestGroup(student('Ny'), groups, ctx()).name).toBe('G3');
    });

    it('en undgåelse med en i den gamle gruppe flytter stadig eleven', () => {
        const groups = fourGroups();
        const pick = findBestGroup(student('Anna'), groups,
            baseCtx({ allStudents: rows(), separations: [{ ids: ['Anna', 'a2'] }], homeGroup: groups[0] }));
        expect(pick.name).not.toBe('G1');
    });

    it('"Adskil altid" flytter stadig eleven', () => {
        const rolle = { a1: 'Ordstyrer', Anna: 'Ordstyrer' };
        const all = rows().map(s => ({ ...s, Rolle: rolle[s.Navn] || '' }));
        const groups = fourGroups();
        const pick = findBestGroup(student('Anna', { Rolle: 'Ordstyrer' }), groups, baseCtx({
            allStudents: all, homeGroup: groups[0],
            rules: [{ type: 'strict_separate', column: 'Rolle', values: ['Ordstyrer'] }],
        }));
        expect(pick.name).not.toBe('G1');
    });

    it('uden homeGroup trækkes der lod som før (en ny efternøler)', () => {
        const groups = [
            group('G1', ['a1', 'a2', 'a3']),
            group('G3', ['c1', 'c2', 'c3', 'Bo']),
        ];
        const pick = findBestGroup(student('Anna'), groups,
            baseCtx({ allStudents: rows(), random: () => 0.99 }));
        expect(pick.name).toBe('G3');
    });
});

describe('returningFirst: de, der har en gruppe, sættes ind før de nye (574.)', () => {
    it('både den, der står i gruppen, og den, gruppen husker, kommer først, ellers samme rækkefølge', () => {
        const groups = [
            { name: 'G1', members: ['a', 'Bo'] },
            { name: 'G2', members: ['b'], absentIds: ['Anna'] },
        ];
        expect(returningFirst(['Ny 1', 'Anna', 'Ny 2', 'Bo'], groups)).toEqual(['Anna', 'Bo', 'Ny 1', 'Ny 2']);
    });
    it('tåler tal som id, tomme grupper og ingen grupper', () => {
        expect(returningFirst([1, 2], [{ members: ['2'] }, null, {}])).toEqual([2, 1]);
        expect(returningFirst(['x', 'y'], null)).toEqual(['x', 'y']);
    });
});

// 578. gennemsyn: to nye elever med "Skal sammen" i samme tryk. Den første
// valgte gruppe uden at se, hvem partneren skal undgå, eller hvilket hold
// partneren er på, og partneren blev trukket med.
describe('et Skal sammen-par, hvor begge er nye (578.)', () => {
    const together = [['Anna', 'Bo']];
    const rows = extra => ['Anna', 'Bo', 'a', 'b', 'c', 'd', 'e', 'f'].map(id => student(id, extra?.[id]));
    const at = (groups, ctx = {}) => findBestGroup(ctx.allStudents[0], groups,
        { idCol: 'Navn', togetherComponents: together, waiting: ['Bo'], random: () => 0, ...ctx }).name;

    it('den første går uden om en, partneren skal undgå', () => {
        const groups = [group('G1', ['a', 'b']), group('G2', ['c', 'd', 'e'])];
        const ctx = { allStudents: rows(), separations: [{ ids: ['Bo', 'a'] }] };
        expect(at(groups, ctx)).toBe('G2');
        expect(at(groups, { ...ctx, waiting: [] })).toBe('G1');
    });
    it('den første følger partnerens hold (Opdel), når hendes egen celle er tom', () => {
        const groups = [group('Drenge', ['a', 'b']), group('Piger', ['c', 'd', 'e'])];
        const boy = { Køn: 'Dreng' }, girl = { Køn: 'Pige' };
        const ctx = { rules: [{ type: 'aggregate', column: 'Køn' }],
            allStudents: rows({ Anna: { Køn: '' }, Bo: girl, a: boy, b: boy, c: girl, d: girl, e: girl }) };
        expect(at(groups, ctx)).toBe('Piger');
    });
    it('partnerens Adskil tæller med', () => {
        const groups = [group('G1', ['a', 'b']), group('G2', ['c', 'd', 'e'])];
        const ctx = { rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }],
            allStudents: rows({ Bo: { Rolle: 'Leder' }, a: { Rolle: 'Leder' } }) };
        expect(at(groups, ctx)).toBe('G2');
    });
    it('Klyng fylder ikke parret i en gruppe, der ikke har plads til begge', () => {
        const groups = [group('G1', ['a', 'b', 'c', 'd']), group('G2', ['e', 'f'])];
        const ctx = { maxGroupSize: 5, rules: [{ type: 'cluster', column: 'Sprog' }],
            allStudents: rows({ Anna: { Sprog: 'Fransk' }, a: { Sprog: 'Fransk' } }) };
        expect(at(groups, ctx)).toBe('G2');
    });
    it('en tilbagevendende bliver i sin egen gruppe', () => {
        const groups = [group('G1', ['a', 'b']), group('G2', ['c', 'd', 'e'])];
        const ctx = { allStudents: rows(), separations: [{ ids: ['Bo', 'a'] }], homeGroup: groups[0] };
        expect(at(groups, ctx)).toBe('G1');
    });

    it('placementOrder: tilbage først, så parret samlet, så de frie', () => {
        const groups = [group('G1', ['a', 'Hjem'])];
        expect(placementOrder(['Anna', 'Fri', 'Bo', 'Hjem'], groups, together)).toEqual(['Hjem', 'Anna', 'Bo', 'Fri']);
        // Partneren sidder allerede i en gruppe: også før de frie.
        expect(placementOrder(['Fri', 'Ny'], groups, [['Ny', 'a']])).toEqual(['Ny', 'Fri']);
        // Partneren er hverken valgt eller i en gruppe: eleven er fri.
        expect(placementOrder(['Fri', 'Anna'], groups, together)).toEqual(['Fri', 'Anna']);
        expect(placementOrder(['Fri', 'Anna', 'Hjem'], groups)).toEqual(['Hjem', 'Fri', 'Anna']);
    });
    it('conflictReason: aftalen eller ingen bedre plads', () => {
        const all = rows();
        const base = { idCol: 'Navn', allStudents: all, random: () => 0 };
        const reason = (groups, extra) => {
            const ctx = { ...base, ...extra };
            return conflictReason(all[0], groups, ctx, g => separationConflictIds(all[0], g, ctx).length > 0);
        };
        const separations = [{ ids: ['Anna', 'a'] }];
        const plain = () => [group('G1', ['a']), group('G2', ['c', 'd'])];
        expect(reason([group('G1', ['a', 'Bo']), group('G2', ['c', 'd'])],
            { separations, togetherComponents: together })).toBe('agreement');
        expect(reason(plain(), { separations: [...separations, { ids: ['Anna', 'c'] }] })).toBe(null);
    });

    // 579.: en undgåelse og en Adskil vejer det samme, så to grupper med hver
    // sin konflikt står lige, og der trækkes lod. Lodtrækningen må ikke
    // afgøre, om beskeden giver emnerne eller en aftale skylden.
    for (const draw of [0, 0.99]) it(`conflictReason giver ikke emnet eller aftalen skylden ved lodtrækning (${draw})`, () => {
        const all = rows({ Anna: { Rolle: 'Leder' }, c: { Rolle: 'Leder' } });
        const base = { idCol: 'Navn', allStudents: all, random: () => draw,
            separations: [{ ids: ['Anna', 'a'] }], rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }] };
        const reason = (groups, extra) => {
            const ctx = { ...base, ...extra };
            return conflictReason(all[0], groups, ctx, g => separationConflictIds(all[0], g, ctx).length > 0);
        };
        // Partneren sidder i en låst gruppe, så aftalen trækker ingen steder hen.
        expect(reason([group('G1', ['a', 'b']), group('G2', ['c', 'd']), group('G3', ['Bo'], { locked: true })],
            { togetherComponents: together })).toBe(null);
        // Emnerne er lige store og afgør ingenting.
        expect(reason([group('G1', ['a', 'b'], { topic: 'EU' }), group('G2', ['c', 'd'], { topic: 'Klima' })],
            { classTopics: ['EU', 'Klima'] })).toBe(null);
    });
});

// 579.: Fordel tæller elever med værdien i gruppen, som motoren
// (fairDeviation i motor/engine/rules.js), ikke andelen af de udfyldte celler.
describe('Fordel med tomme celler (579.)', () => {
    it('eleven kommer i gruppen med én dreng, ikke den med to', () => {
        const boy = { Køn: 'Dreng' }, girl = { Køn: 'Pige' };
        const cells = { Anna: boy, a: boy, b: girl, f: boy, g: boy, h: girl, i: girl, j: girl };
        const all = ['Anna', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(id => student(id, cells[id]));
        const groups = [group('To drenge', ['f', 'g', 'h', 'i', 'j']), group('Én dreng', ['a', 'b', 'c', 'd', 'e'])];
        expect(findBestGroup(all[0], groups, baseCtx({ allStudents: all, rules: [{ type: 'distribute', column: 'Køn' }] })).name).toBe('Én dreng');
    });
});

// Forslag 123 (131. gennemsyn): matrix-visningens efternøler. En elev, der
// står i både en stam- og en matrixgruppe, meldes væk og kommer tilbage med
// "Tilføj efternøler" i matrix-visningen. homeGroup er så MATRIXgruppen, og
// "én pr. stamgruppe" (niveau 5) skal stadig vinde over den (niveau 7).
describe('findBestGroup — en tilbagevendende elev i matrixen', () => {
    const sourceById = new Map([
        ['Anna', 'grp 1'], ['Bob', 'grp 1'],
        ['Carl', 'grp 2'], ['Dina', 'grp 3'], ['Emil', 'grp 2'], ['Fie', 'grp 3'], ['Gro', 'grp 4'],
    ]);
    const all = ['Anna', 'Bob', 'Carl', 'Dina', 'Emil', 'Fie', 'Gro'].map(id => student(id));

    it('bliver i sin matrixgruppe, også når en anden er mindre', () => {
        // Anna er taget ud af M1 lige før placeringen. M1 har tre, M2 to, og
        // ingen af dem har nogen fra grp 1.
        const groups = [group('M1', ['Carl', 'Dina', 'Gro']), group('M2', ['Emil', 'Fie'])];
        const pick = findBestGroup(student('Anna'), groups,
            baseCtx({ sourceById, allStudents: all, homeGroup: groups[0] }));
        expect(pick.name).toBe('M1');
    });

    it('flytter, når en fra elevens stamgruppe er kommet ind i den gamle matrixgruppe', () => {
        // Bob (grp 1) er flyttet ind i M1, mens Anna var væk. M2 har ingen fra grp 1.
        const groups = [group('M1', ['Bob', 'Carl', 'Dina']), group('M2', ['Emil', 'Fie', 'Gro'])];
        const pick = findBestGroup(student('Anna'), groups,
            baseCtx({ sourceById, allStudents: all, homeGroup: groups[0] }));
        expect(pick.name).toBe('M2');
    });
});

describe('partnersInGroup', () => {
    const ctx = { idCol: 'Navn', togetherComponents: [['Anna', 'Bob', 'Carl']] };

    it('finder de partnere, der sidder i gruppen — aldrig eleven selv', () => {
        const g = group('G1', ['Anna', 'Bob', 'Dina']);
        expect(partnersInGroup(student('Anna'), g, ctx)).toEqual(['Bob']);
    });

    it('svarer tomt uden aftale eller uden partnere i gruppen', () => {
        expect(partnersInGroup(student('Dina'), group('G1', ['Bob']), ctx)).toEqual([]);
        expect(partnersInGroup(student('Anna'), group('G1', ['Dina']), ctx)).toEqual([]);
    });
});

describe('aloneInClusterRules — en brudt Klyng siges højt (338. gennemsyn)', () => {
    // Situationen fra lærerturen: grupperne med "Fransk" er fulde, så den
    // nye med "Fransk" lander i den mindste gruppe, hvor alle har "Tysk".
    const rules = [{ type: 'cluster', column: 'Sprog' }];
    const rows = [
        student('T1', { Sprog: 'Tysk' }), student('T2', { Sprog: 'Tysk' }),
        student('F1', { Sprog: 'Fransk' }), student('F2', { Sprog: 'Fransk' }),
        student('F3', { Sprog: 'Fransk' }),
        student('S1', { Sprog: 'Spansk' }),
    ];
    const ctx = { idCol: 'Navn', rules, allStudents: rows };

    it('eleven står alene med sin værdi, og en anden i klassen har den', () => {
        const ny = student('Ny', { Sprog: ' fransk' });
        expect(aloneInClusterRules(ny, group('G1', ['T1', 'T2']), ctx))
            .toEqual([{ column: 'Sprog', value: 'fransk' }]);
    });

    it('holder, når en anden i gruppen har samme værdi (store/små bogstaver er ét)', () => {
        const ny = student('Ny', { Sprog: 'FRANSK' });
        expect(aloneInClusterRules(ny, group('G2', ['T1', 'F1']), ctx)).toEqual([]);
    });

    it('en fraværende i gruppen tæller ikke som selskab', () => {
        const away = rows.map(r => r.Navn === 'F1' ? { ...r, _excluded: true } : r);
        const ny = student('Ny', { Sprog: 'Fransk' });
        expect(aloneInClusterRules(ny, group('G2', ['T1', 'F1']), { ...ctx, allStudents: away }))
            .toEqual([{ column: 'Sprog', value: 'Fransk' }]);
    });

    it('ingen advarsel, når ingen anden i klassen i dag har værdien', () => {
        // S1 er den eneste med Spansk; en ny med Italiensk har ingen at klynge med.
        expect(aloneInClusterRules(student('S1', { Sprog: 'Spansk' }), group('G1', ['T1']), ctx)).toEqual([]);
        expect(aloneInClusterRules(student('Ny', { Sprog: 'Italiensk' }), group('G1', ['T1']), ctx)).toEqual([]);
        // Den eneste anden med værdien er fraværende.
        const away = [...rows, student('I1', { Sprog: 'Italiensk', _excluded: true })];
        expect(aloneInClusterRules(student('Ny', { Sprog: 'Italiensk' }), group('G1', ['T1']),
            { ...ctx, allStudents: away })).toEqual([]);
    });

    it('ingen advarsel uden Klyng, uden værdi eller for andre regeltyper', () => {
        const ny = student('Ny', { Sprog: 'Fransk' });
        const g = group('G1', ['T1', 'T2']);
        expect(aloneInClusterRules(ny, g, { ...ctx, rules: [] })).toEqual([]);
        expect(aloneInClusterRules(ny, g, { ...ctx, rules: [{ type: 'distribute', column: 'Sprog' }] })).toEqual([]);
        expect(aloneInClusterRules(student('Ny', { Sprog: '' }), g, ctx)).toEqual([]);
    });

    it('findBestGroup vælger den mindste gruppe, når Fransk-gruppen er den største, og bruddet kan siges', () => {
        // Uden opskriftens loft må Klyng ikke gøre den største gruppe større (clusterRoom).
        const groups = [
            group('G1', ['F1', 'F2', 'F3']),
            group('G2', ['T1', 'T2']),
        ];
        const ny = student('Ny', { Sprog: 'Fransk' });
        const found = findBestGroup(ny, groups, baseCtx({ rules, allStudents: rows }));
        expect(found.name).toBe('G2');
        expect(aloneInClusterRules(ny, found, ctx)).toEqual([{ column: 'Sprog', value: 'Fransk' }]);
    });
});

describe('Klyng før mindste gruppe, så længe der er plads (forslag 338)', () => {
    const rules = [{ type: 'cluster', column: 'Sprog' }];
    const rows = [
        ...['F1', 'F2', 'F3', 'F4'].map(id => student(id, { Sprog: 'Fransk' })),
        ...['T1', 'T2', 'T3', 'T4', 'T5'].map(id => student(id, { Sprog: 'Tysk' })),
    ];
    const ny = student('Ny', { Sprog: 'Fransk' });

    it('Kenneths eksempel: Fransk på fire og Tysk på tre, "4 elever, én elev ekstra"', () => {
        const groups = [group('Tysk', ['T1', 'T2', 'T3']), group('Fransk', ['F1', 'F2', 'F3', 'F4'])];
        const found = findBestGroup(ny, groups, baseCtx({ rules, allStudents: rows, maxGroupSize: 5 }));
        expect(found.name).toBe('Fransk');
        expect(aloneInClusterRules(ny, found, { idCol: 'Navn', rules, allStudents: rows })).toEqual([]);
    });

    it('opskriftens loft holder: ved "én elev mindre" (højst 4) går eleven til den mindste', () => {
        const groups = [group('Tysk', ['T1', 'T2', 'T3']), group('Fransk', ['F1', 'F2', 'F3', 'F4'])];
        const found = findBestGroup(ny, groups, baseCtx({ rules, allStudents: rows, maxGroupSize: 4 }));
        expect(found.name).toBe('Tysk');
    });

    it('uden loft må Klyng fylde en mindre gruppe op til den største', () => {
        const groups = [
            group('Tysk', ['T1', 'T2']),
            group('Fransk', ['F1', 'F2', 'F3']),
            group('Blandet', ['T3', 'T4', 'F4', 'T5']),
        ];
        const found = findBestGroup(ny, groups, baseCtx({ rules, allStudents: rows }));
        expect(found.name).toBe('Fransk');
    });

    it('fraværende tæller ikke som selskab, men heller ikke i størrelsen', () => {
        const away = rows.map(r => ['F1', 'F2', 'F3', 'F4'].includes(r.Navn) && r.Navn !== 'F1' ? { ...r, _excluded: true } : r);
        // Fransk-gruppen har kun F1 til stede i dag: plads nok, og F1 er selskab.
        const groups = [group('Tysk', ['T1']), group('Fransk', ['F1', 'F2', 'F3', 'F4'])];
        const found = findBestGroup(ny, groups, baseCtx({ rules, allStudents: away, maxGroupSize: 3 }));
        expect(found.name).toBe('Fransk');
    });

    it('emnet og elevens egen gruppe vejer stadig over Klyng', () => {
        const groups = [
            group('Tysk', ['T1', 'T2'], { topic: 'A' }),
            group('Fransk', ['F1', 'F2', 'F3'], { topic: 'B' }),
            group('Fransk2', ['F4', 'T3', 'T4'], { topic: 'B' }),
        ];
        // Emne A har færrest elever pr. gruppe: Tysk vinder trods Klyng.
        const byTopic = findBestGroup(ny, groups, baseCtx({ rules, allStudents: rows, maxGroupSize: 5, classTopics: ['A', 'B'] }));
        expect(byTopic.name).toBe('Tysk');
        const plain = [group('Tysk', ['T1', 'T2']), group('Fransk', ['F1', 'F2'])];
        const home = findBestGroup(ny, plain, baseCtx({ rules, allStudents: rows, maxGroupSize: 5, homeGroup: plain[0] }));
        expect(home.name).toBe('Tysk');
    });
});

describe('huller fra mutationstesten (workflow-gennemsynet 12/12)', () => {
    const rules = [{ type: 'cluster', column: 'Sprog' }];
    const ny = student('Ny', { Sprog: 'Fransk' });

    it('én for stor gruppe giver ikke de andre lov til at vokse forbi opskriften', () => {
        const rows = [
            ...['F1', 'F2', 'F3', 'F4', 'F5'].map(id => student(id, { Sprog: 'Fransk' })),
            ...['T1', 'T2', 'T3', 'X1', 'X2', 'X3', 'X4', 'X5', 'X6'].map(id => student(id, { Sprog: 'Tysk' })),
        ];
        const groups = [
            group('Stor', ['X1', 'X2', 'X3', 'X4', 'X5', 'X6']),
            group('Fransk', ['F1', 'F2', 'F3', 'F4', 'F5']),
            group('Tysk', ['T1', 'T2', 'T3']),
        ];
        const found = findBestGroup(ny, groups, baseCtx({ rules, allStudents: rows, maxGroupSize: 5 }));
        expect(found.name).toBe('Tysk');
    });

    it('loftet uden opskrift måles på dem, der sidder der', () => {
        // "Stor" har fire, men tre er væk: den største til stede er Fransk på 3,
        // så Fransk har ikke plads, og eleven går til en af de mindste.
        const rows = [
            ...['F1', 'F2', 'F3'].map(id => student(id, { Sprog: 'Fransk' })),
            student('T1', { Sprog: 'Tysk' }),
            ...['X1', 'X2', 'X3', 'X4'].map((id, i) => student(id, { Sprog: 'Tysk', _excluded: i > 0 })),
        ];
        const groups = [group('Stor', ['X1', 'X2', 'X3', 'X4']), group('Fransk', ['F1', 'F2', 'F3']), group('Tysk', ['T1'])];
        expect(findBestGroup(ny, groups, baseCtx({ rules, allStudents: rows })).name).not.toBe('Fransk');
    });

    it('en fraværende med samme værdi trækker ikke eleven hen (Klyng-niveauet)', () => {
        const rows = [student('F1', { Sprog: 'Fransk', _excluded: true }), student('T1', { Sprog: 'Tysk' }),
            student('T2', { Sprog: 'Tysk' }), student('T3', { Sprog: 'Tysk' })];
        // Begge grupper har én til stede; kun Klyng kunne skille dem ad, og
        // den eneste med Fransk er væk. Ved lige stilling vinder den første.
        const ctx = baseCtx({ rules, allStudents: rows, maxGroupSize: 5 });
        expect(findBestGroup(ny, [group('A', ['T1']), group('B', ['F1', 'T3'])], ctx).name).toBe('A');
    });

    it('Fordel spreder: eleven går til gruppen uden sin værdi', () => {
        const rows = [student('K1', { Køn: 'K' }), student('M1', { Køn: 'M' })];
        const groups = [group('A', ['K1']), group('B', ['M1'])];
        const k = findBestGroup(student('Ny', { Køn: 'K' }), groups,
            baseCtx({ rules: [{ type: 'distribute', column: 'Køn' }], allStudents: rows }));
        expect(k.name).toBe('B');
    });
});

describe('Klyng, når alle grupper er lige store (371. gennemsyn)', () => {
    // Står alle ulåste grupper på loftet (eller, uden loft, lige store), må
    // eleven gøre én af dem større uanset hvad. Så skal Klyng stadig vælge
    // blandt dem, før de bløde regler gør det. Før målte clusterRoom kun
    // loftet, og Klyng var helt slået fra: her vandt Fordel, og eleven kom
    // til at stå alene med Fransk (efternøler-målingen 13/12).
    const rules = [{ type: 'cluster', column: 'Sprog' }, { type: 'distribute', column: 'Køn' }];
    const rows = [
        student('F1', { Sprog: 'Fransk', Køn: 'Pige' }),
        ...['T1', 'T2', 'T3', 'T4'].map(id => student(id, { Sprog: 'Tysk', Køn: 'Pige' })),
        ...['U1', 'U2', 'U3', 'U4', 'U5'].map(id => student(id, { Sprog: 'Tysk', Køn: 'Dreng' })),
    ];
    const ny = student('Ny', { Sprog: 'Fransk', Køn: 'Pige' });
    const groups = () => [
        group('Drenge', ['U1', 'U2', 'U3', 'U4', 'U5']),
        group('Fransk', ['F1', 'T1', 'T2', 'T3', 'T4']),
    ];

    it('alle på opskriftens loft: Klyng vælger gruppen med selskab', () => {
        const found = findBestGroup(ny, groups(), baseCtx({ rules, allStudents: rows, maxGroupSize: 5 }));
        expect(found.name).toBe('Fransk');
    });

    it('uden loft og alle lige store: Klyng vælger gruppen med selskab', () => {
        const found = findBestGroup(ny, groups(), baseCtx({ rules, allStudents: rows }));
        expect(found.name).toBe('Fransk');
    });

    it('er én gruppe mindre, går eleven stadig dertil (ingen gruppe vokser forbi de andre)', () => {
        const g = [group('Drenge', ['U1', 'U2', 'U3', 'U4']), group('Fransk', ['F1', 'T1', 'T2', 'T3', 'T4'])];
        expect(findBestGroup(ny, g, baseCtx({ rules, allStudents: rows, maxGroupSize: 5 })).name).toBe('Drenge');
        expect(findBestGroup(ny, g, baseCtx({ rules, allStudents: rows })).name).toBe('Drenge');
    });
});

describe('Klyng ved flere efternølere, end der er plads til under loftet (371. gennemsyn)', () => {
    // Grupperne står 4 og 5 med loftet 5. Kommer der to, skal den ene gruppe
    // på 5 alligevel op på 6. Så må Klyng sende den første derhen, hvor
    // eleven har selskab, og den næste fylder gruppen på 4 op.
    const rules = [{ type: 'cluster', column: 'Sprog' }];
    const rows = [
        ...['F1', 'T1', 'T2', 'T3', 'T4'].map(id => student(id, { Sprog: id[0] === 'F' ? 'Fransk' : 'Tysk' })),
        ...['U1', 'U2', 'U3', 'U4'].map(id => student(id, { Sprog: 'Tysk' })),
    ];
    const ny = student('Ny', { Sprog: 'Fransk' });
    const groups = () => [group('Lille', ['U1', 'U2', 'U3', 'U4']), group('Fransk', ['F1', 'T1', 'T2', 'T3', 'T4'])];

    it('én venter: Klyng må bruge pladsen over loftet', () => {
        const found = findBestGroup(ny, groups(), baseCtx({ rules, allStudents: rows, maxGroupSize: 5, pending: 1 }));
        expect(found.name).toBe('Fransk');
    });

    it('ingen venter: loftet holder, og eleven går til den mindste', () => {
        const found = findBestGroup(ny, groups(), baseCtx({ rules, allStudents: rows, maxGroupSize: 5, pending: 0 }));
        expect(found.name).toBe('Lille');
    });

    it('er der plads nok under loftet, holder det også med ventende', () => {
        // 3 + 5 med loftet 5 og to efternølere: begge kan være under loftet.
        const g = [group('Lille', ['U1', 'U2', 'U3']), group('Fransk', ['F1', 'T1', 'T2', 'T3', 'T4'])];
        const found = findBestGroup(ny, g, baseCtx({ rules, allStudents: rows, maxGroupSize: 5, pending: 1 }));
        expect(found.name).toBe('Lille');
    });

    it('ingen gruppe vokser forbi en jævn fordeling: kun én plads over loftet', () => {
        // 5 + 5 + 4 med to efternølere giver 16 = 6 + 5 + 5. Står én gruppe
        // allerede på 6, er den plads brugt, og eleven går til gruppen på 4.
        const more = [...rows, ...['V1', 'V2', 'V3', 'V4', 'V5', 'V6'].map(id => student(id, { Sprog: 'Tysk' }))];
        const g = [
            group('Seks', ['V1', 'V2', 'V3', 'V4', 'V5', 'V6']),
            group('Fransk', ['F1', 'T1', 'T2', 'T3', 'T4']),
            group('Lille', ['U1', 'U2', 'U3', 'U4']),
        ];
        const found = findBestGroup(ny, g, baseCtx({ rules, allStudents: more, maxGroupSize: 5, pending: 0 }));
        expect(found.name).toBe('Lille');
        // Med ét mere på vej (6 + 5 + 4 + 2 = 17 = 6 + 6 + 5) må Fransk gerne blive 6.
        const two = findBestGroup(ny, g, baseCtx({ rules, allStudents: more, maxGroupSize: 5, pending: 1 }));
        expect(two.name).toBe('Fransk');
    });

    it('pladserne over loftet er brugt op: eleven går til den mindste', () => {
        // 7 + 6 + 6 + 4 med to efternølere giver 25 = 7 + 6 + 6 + 6. Den ene
        // plads på 7 er taget, så Fransk (6) må ikke blive 7.
        const more = [...rows,
            ...['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'X1']
                .map(id => student(id, { Sprog: 'Tysk' }))];
        const g = [
            group('Syv', ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7']),
            group('Fransk', ['F1', 'T1', 'T2', 'T3', 'T4', 'X1']),
            group('Seks', ['W1', 'W2', 'W3', 'W4', 'W5', 'W6']),
            group('Lille', ['U1', 'U2', 'U3', 'U4']),
        ];
        const found = findBestGroup(ny, g, baseCtx({ rules, allStudents: more, maxGroupSize: 5, pending: 1 }));
        expect(found.name).toBe('Lille');
    });
});

describe('emnet måles pr. gruppe (workflow-gennemsynet 12/12)', () => {
    it('et emne med én gruppe ser ikke mindst ud, bare fordi det har færre grupper', () => {
        const ids = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4'];
        const rows = ids.map(id => student(id));
        // Klima har to grupper på 4, Migration én på 4: alle lige fulde.
        // Migration-gruppen har 4, Klima-gruppe 2 kun 3 til stede (én væk).
        const away = rows.map(r => (r.Navn === 'B4' ? { ...r, _excluded: true } : r));
        const groups = [
            group('K1', ['A1', 'A2', 'A3', 'A4'], { topic: 'Klima' }),
            group('K2', ['B1', 'B2', 'B3', 'B4'], { topic: 'Klima' }),
            group('M1', ['C1', 'C2', 'C3', 'C4'], { topic: 'Migration' }),
        ];
        const found = findBestGroup(student('Ny'), groups, baseCtx({ allStudents: away, classTopics: ['Klima', 'Migration'] }));
        expect(found.name).toBe('K2');
    });
});

describe('reparationsrunden efter placeringen (efterløbet til 371.)', () => {
    // To hold på to: Tysk-gruppen og Fransk-gruppen. Rækkefølgen har sat en
    // fransk efternøler hos tyskerne og en tysk hos franskmændene. Begge
    // står alene med deres sprog, og et bytte giver begge selskab.
    const rules = [{ type: 'cluster', column: 'Sprog' }];
    const sprog = id => (id[0] === 'T' ? 'Tysk' : 'Fransk');
    const rows = ['T1', 'T2', 'F1', 'F2', 'T9', 'F9', 'T8', 'F7', 'F8'].map(id => student(id, { Sprog: sprog(id) }));
    const setup = () => {
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Fransk', ['T9', 'F1', 'F2']);
        const moves = [
            { student: rows.find(r => r.Navn === 'F9'), group: A },
            { student: rows.find(r => r.Navn === 'T9'), group: B },
        ];
        return { A, B, groups: [A, B], moves };
    };
    const names = g => [...g.members].sort();

    it('to efternølere bytter, når begge får selskab', () => {
        const { A, B, groups, moves } = setup();
        const n = improveClusterPlacements(moves, groups, baseCtx({ rules, allStudents: rows }));
        expect(n).toBe(1);
        expect(names(A)).toEqual(['T1', 'T2', 'T9']);
        expect(names(B)).toEqual(['F1', 'F2', 'F9']);
        expect(moves[0].group).toBe(B);
        expect(moves[1].group).toBe(A);
        // Byttet tager den andens plads i kortet, så rækkefølgen holder.
        expect(A.members).toEqual(['T1', 'T2', 'T9']);
        expect(B.members).toEqual(['F9', 'F1', 'F2']);
    });

    it('uden Klyng i reglerne ændres intet', () => {
        const { A, groups, moves } = setup();
        const n = improveClusterPlacements(moves, groups, baseCtx({ rules: [{ type: 'distribute', column: 'Sprog' }], allStudents: rows }));
        expect(n).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
    });

    it('en undgåelse i den nye gruppe stopper byttet', () => {
        const { A, B, groups, moves } = setup();
        const n = improveClusterPlacements(moves, groups, baseCtx({ rules, allStudents: rows, separations: [{ ids: ['F9', 'F1'] }] }));
        expect(n).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
        expect(B.members).toEqual(['T9', 'F1', 'F2']);
        expect(moves[0].group).toBe(A);
    });

    it('en "Skal sammen"-aftale i den gamle gruppe stopper byttet', () => {
        const { A, groups, moves } = setup();
        const ctx = baseCtx({ rules, allStudents: rows, togetherComponents: [['F9', 'T1']] });
        expect(improveClusterPlacements(moves, groups, ctx)).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
    });

    // Gennemsyn 374: de tre niveauer over Klyng, der ikke havde en test.
    // Hver af dem vejer over Klyng og skal stoppe byttet.
    it('en anden elevs "Gerne med én af", som efternøleren opfylder, stopper byttet', () => {
        // T1 sidder der i forvejen og vil gerne med F9. Flyttes F9 væk,
        // brydes T1's aftale, selvom F9 og T9 begge ville få selskab.
        const { A, groups, moves } = setup();
        const ctx = baseCtx({ rules, allStudents: rows, preferGroups: [{ ids: ['T1', 'F9'] }] });
        expect(improveClusterPlacements(moves, groups, ctx)).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
    });

    it('Opdel stopper byttet: ingen kommer til at sidde ved et andet holds bord', () => {
        // Tysk-gruppen er hold 1, Fransk-gruppen hold 2. F9 er på hold 1 og
        // T9 på hold 2, så byttet ville give selskab på sprog, men sætte
        // begge på det forkerte hold.
        const hold = { T1: '1', T2: '1', F9: '1', T9: '2', F1: '2', F2: '2' };
        const all = rows.map(r => ({ ...r, Hold: hold[r.Navn] ?? '1' }));
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Fransk', ['T9', 'F1', 'F2']);
        const moves = [
            { student: all.find(r => r.Navn === 'F9'), group: A },
            { student: all.find(r => r.Navn === 'T9'), group: B },
        ];
        const ctx = baseCtx({ rules: [{ type: 'aggregate', column: 'Hold' }, ...rules], allStudents: all });
        expect(improveClusterPlacements(moves, [A, B], ctx)).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
        expect(B.members).toEqual(['T9', 'F1', 'F2']);
    });

    it('"Adskil altid" stopper byttet: to ordstyrere kommer ikke i samme gruppe', () => {
        // F9 og F1 er begge ordstyrere. Byttet ville sætte dem sammen.
        const all = rows.map(r => ({ ...r, Rolle: (r.Navn === 'F9' || r.Navn === 'F1') ? 'Ordstyrer' : '' }));
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Fransk', ['T9', 'F1', 'F2']);
        const moves = [
            { student: all.find(r => r.Navn === 'F9'), group: A },
            { student: all.find(r => r.Navn === 'T9'), group: B },
        ];
        const ctx = baseCtx({ rules: [{ type: 'strict_separate', column: 'Rolle', values: ['Ordstyrer'] }, ...rules], allStudents: all });
        expect(improveClusterPlacements(moves, [A, B], ctx)).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
    });

    it('i matrix stopper "én fra hver stamgruppe" byttet', () => {
        // F9 og F1 kommer fra samme stamgruppe. Byttet ville sætte dem i samme
        // matrixgruppe, og kilderne vejer over Klyng.
        const { A, groups, moves } = setup();
        const sourceById = new Map([
            ['T1', 'grp 2'], ['T2', 'grp 3'], ['F9', 'grp 1'],
            ['T9', 'grp 4'], ['F1', 'grp 1'], ['F2', 'grp 5'],
        ]);
        const ctx = baseCtx({ rules, allStudents: rows, sourceById });
        expect(improveClusterPlacements(moves, groups, ctx)).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
    });

    it('en elev, der allerede har selskab, bliver: ingen bytter for byttets skyld', () => {
        const A = group('Tysk', ['T1', 'T2', 'T9']);
        const B = group('Fransk', ['F1', 'F2', 'F9']);
        const moves = [
            { student: rows.find(r => r.Navn === 'T9'), group: A },
            { student: rows.find(r => r.Navn === 'F9'), group: B },
        ];
        expect(improveClusterPlacements(moves, [A, B], baseCtx({ rules, allStudents: rows }))).toBe(0);
    });

    it('et bytte, der ikke giver færre alene, tages ikke (og runden stopper)', () => {
        // F9 står alene hos tyskerne. Byttes F9 med T9, står F9 lige så alene
        // i den anden gruppe (der er ingen franske), og T8 har stadig T7.
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Anden', ['T8', 'T9', 'T7']);
        const all = [...rows, student('T7', { Sprog: 'Tysk' })];
        const moves = [
            { student: all.find(r => r.Navn === 'F9'), group: A },
            { student: all.find(r => r.Navn === 'T9'), group: B },
        ];
        expect(improveClusterPlacements(moves, [A, B], baseCtx({ rules, allStudents: all }))).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
        expect(B.members).toEqual(['T8', 'T9', 'T7']);
    });

    it('flytter til en gruppe med én elev mindre, så størrelserne er de samme bagefter', () => {
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Fransk', ['F1', 'F2']);
        const moves = [{ student: rows.find(r => r.Navn === 'F9'), group: A }];
        expect(improveClusterPlacements(moves, [A, B], baseCtx({ rules, allStudents: rows }))).toBe(1);
        expect(names(A)).toEqual(['T1', 'T2']);
        expect(names(B)).toEqual(['F1', 'F2', 'F9']);
        expect(moves[0].group).toBe(B);
    });

    it('flytter ikke til en gruppe med samme størrelse (så ville størrelserne ændre sig)', () => {
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Fransk', ['F1', 'F2', 'F8']);
        const moves = [{ student: rows.find(r => r.Navn === 'F9'), group: A }];
        expect(improveClusterPlacements(moves, [A, B], baseCtx({ rules, allStudents: rows }))).toBe(0);
    });

    it('flytter ikke til en gruppe med et andet emne (emnefordelingen skal holde)', () => {
        const A = group('Tysk', ['T1', 'T2', 'F9'], { topic: 'Klima' });
        const B = group('Fransk', ['F1', 'F2'], { topic: 'Energi' });
        const moves = [{ student: rows.find(r => r.Navn === 'F9'), group: A }];
        const ctx = baseCtx({ rules, allStudents: rows, classTopics: ['Klima', 'Energi'] });
        expect(improveClusterPlacements(moves, [A, B], ctx)).toBe(0);
        expect(A.members).toEqual(['T1', 'T2', 'F9']);
    });

    it('rører aldrig en låst gruppe', () => {
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Fransk', ['F1', 'F2'], { locked: true });
        const moves = [{ student: rows.find(r => r.Navn === 'F9'), group: A }];
        expect(improveClusterPlacements(moves, [A, B], baseCtx({ rules, allStudents: rows }))).toBe(0);
    });

    it('et bytte, der lader en, der sad der i forvejen, stå alene, tages ikke', () => {
        // T8 har kun T9 som tysker i sin gruppe, og der er ingen franske.
        // Byttes T9 væk, står både T8 og F9 alene: to i stedet for én.
        const A = group('Tysk', ['T1', 'T2', 'F9']);
        const B = group('Anden', ['T8', 'T9']);
        const moves = [
            { student: rows.find(r => r.Navn === 'F9'), group: A },
            { student: rows.find(r => r.Navn === 'T9'), group: B },
        ];
        expect(improveClusterPlacements(moves, [A, B], baseCtx({ rules, allStudents: rows }))).toBe(0);
    });
});

// 391. gennemsyn: en elev i papirkurven huskes af sin stamgruppe (absentIds).
// Den gruppe er elevens egen, når eleven kommer igen.
describe('rememberedHomeGroup', () => {
    it('finder den ulåste gruppe, der husker eleven', () => {
        const a = { name: 'Gruppe 1', members: ['1'], absentIds: ['9'] };
        const b = { name: 'Gruppe 3', members: ['2'], absentIds: ['7', 8] };
        expect(rememberedHomeGroup([a, b], '8')).toBe(b);
        expect(rememberedHomeGroup([a, b], '9')).toBe(a);
    });
    it('null uden hukommelse, ved en låst gruppe og uden grupper', () => {
        const locked = { name: 'Gruppe 2', members: [], absentIds: ['5'], locked: true };
        expect(rememberedHomeGroup([locked], '5')).toBe(null);
        expect(rememberedHomeGroup([{ name: 'G', members: ['5'] }], '5')).toBe(null);
        expect(rememberedHomeGroup(null, '5')).toBe(null);
    });
    it('som homeGroup holder den eleven i sin gruppe, selv om en anden er mindre', () => {
        const byId = { 1: student('1'), 2: student('2'), 3: student('3'), 4: student('4'), 5: student('5'), 9: student('9') };
        const small = { name: 'Gruppe 1', members: ['1', '2'] };
        const own = { name: 'Gruppe 3', members: ['3', '4', '5'], absentIds: ['9'] };
        const ctx = { idCol: 'Navn', rules: [], separations: [], classTopics: [], allStudents: Object.values(byId),
            togetherComponents: [], preferGroups: [] };
        expect(findBestGroup(byId[9], [small, own], ctx)).toBe(small);
        expect(findBestGroup(byId[9], [small, own], { ...ctx, homeGroup: rememberedHomeGroup([small, own], '9') })).toBe(own);
    });
});

// 619. gennemsyn: flere efternølere på én gang i matrixen. "Én fra hver
// stamgruppe" vejer over størrelsen, og eleverne sættes ind én ad gangen, så
// én matrixgruppe kunne ende med to flere end en anden.
describe('evenOutSizes (lige store grupper)', () => {
    // Fyld er elever uden kilde, som aldrig flyttes.
    const setup = (specs, { sources = {}, extra = {}, away = [], ...ctx } = {}) => {
        const groups = specs.map((ids, i) => group(`Group ${i + 1}`, [...ids]));
        const rows = [...new Set([...specs.flat(), ...Object.keys(extra)])]
            .map(id => student(id, { ...(extra[id] || {}), ...(away.includes(id) ? { _excluded: true } : {}) }));
        const moves = ids => ids.map(id => ({
            student: rows.find(r => r.Navn === id), group: groups.find(g => g.members.includes(id)) }));
        return { groups, rows, moves,
            ctx: baseCtx({ allStudents: rows, sourceById: new Map(Object.entries(sources)), ...ctx }) };
    };
    const sizes = groups => groups.map(g => g.members.length);

    it('flytter en ny elev fra den store til den lille gruppe', () => {
        const { groups, moves, ctx } = setup([['a1', 'b2', 'Anna', 'Bo'], ['b1', 'x']],
            { sources: { a1: 'a', b1: 'b', b2: 'c', Anna: 'd', Bo: 'b' } });
        const list = moves(['Bo', 'Anna']);
        expect(evenOutSizes(list, groups, ctx)).toBe(1);
        // Bo kan ikke: Gruppe 2 har allerede en fra hans stamgruppe.
        expect(groups[1].members).toEqual(['b1', 'x', 'Anna']);
        expect(list.map(m => m.group.name)).toEqual(['Group 1', 'Group 2']);
        expect(sizes(groups)).toEqual([3, 3]);
    });

    it('flytter i en kæde over en tredje gruppe', () => {
        // Anna (d) må ikke i Gruppe 3, og Bo (b) må godt.
        const { groups, moves, ctx } = setup([['a1', 'a2', 'a3', 'Anna'], ['c1', 'c2', 'Bo'], ['d1', 'c3']],
            { sources: { Anna: 'd', Bo: 'b', d1: 'd' } });
        const list = moves(['Anna', 'Bo']);
        expect(evenOutSizes(list, groups, ctx)).toBe(1);
        expect(sizes(groups)).toEqual([3, 3, 3]);
        expect(groups[1].members).toContain('Anna');
        expect(groups[2].members).toContain('Bo');
        expect(list.map(m => m.group.name)).toEqual(['Group 2', 'Group 3']);
    });

    it('rører ikke grupper, der kun er én fra hinanden', () => {
        const { groups, moves, ctx } = setup([['a1', 'a2', 'Anna'], ['b1', 'b2']]);
        expect(evenOutSizes(moves(['Anna']), groups, ctx)).toBe(0);
        expect(sizes(groups)).toEqual([3, 2]);
    });

    it('bryder ikke en undgåelse eller en Adskil for at gøre grupperne lige store', () => {
        const avoid = setup([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2']],
            { separations: [{ ids: ['Anna', 'b1'] }] });
        expect(evenOutSizes(avoid.moves(['Anna']), avoid.groups, avoid.ctx)).toBe(0);
        expect(avoid.groups[0].members).toEqual(['a1', 'a2', 'a3', 'Anna']);

        const apart = setup([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2']],
            { extra: { Anna: { Rolle: 'Leder' }, b1: { Rolle: 'Leder' } },
              rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }] });
        expect(evenOutSizes(apart.moves(['Anna']), apart.groups, apart.ctx)).toBe(0);
    });

    it('rører ikke en låst gruppe', () => {
        const { groups, moves, ctx } = setup([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2']]);
        groups[1].locked = true;
        expect(evenOutSizes(moves(['Anna']), groups, ctx)).toBe(0);
        const other = setup([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2'], ['c1', 'c2', 'c3']]);
        other.groups[0].locked = true;
        expect(evenOutSizes(other.moves(['Anna']), other.groups, other.ctx)).toBe(0);
    });

    it('efterlader ikke en siddende elev alene med sin Klyng-værdi', () => {
        const { groups, moves, ctx } = setup([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2']],
            { extra: { Anna: { Sprog: 'Tysk' }, a1: { Sprog: 'Tysk' }, b1: { Sprog: 'Tysk' } },
              rules: [{ type: 'cluster', column: 'Sprog' }] });
        // I Gruppe 2 fik Anna og b1 selskab, men a1 stod alene: lige mange
        // alene, så flyttet tages. Uden b1 stod to alene, og det tages ikke.
        expect(evenOutSizes(moves(['Anna']), groups, ctx)).toBe(1);
        const alone = setup([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2']],
            { extra: { Anna: { Sprog: 'Tysk' }, a1: { Sprog: 'Tysk' } },
              rules: [{ type: 'cluster', column: 'Sprog' }] });
        expect(evenOutSizes(alone.moves(['Anna']), alone.groups, alone.ctx)).toBe(0);
        expect(alone.groups[0].members).toEqual(['a1', 'a2', 'a3', 'Anna']);
    });

    it('tæller kun dem, der er her i dag', () => {
        // Gruppe 1 har fire navne, men to er væk.
        const { groups, moves, ctx } = setup([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2']], { away: ['a1', 'a2'] });
        expect(evenOutSizes(moves(['Anna']), groups, ctx)).toBe(0);
        // Omvendt: Gruppe 2 ser fuld ud, men tre er væk.
        const other = setup([['a1', 'a2', 'Anna'], ['b1', 'b2', 'b3', 'b4']], { away: ['b1', 'b2', 'b3'] });
        expect(evenOutSizes(other.moves(['Anna']), other.groups, other.ctx)).toBe(1);
        expect(other.groups[1].members).toContain('Anna');
    });

    // 620. gennemsyn: også i stamgrupperne, hvor Adskil og emnerne tæller.
    it('stamgrupper med Adskil: 5 og 3 bliver til 4 og 4', () => {
        const { groups, moves, ctx } = setup([['a1', 'a2', 'a3', 'Bo', 'Anna'], ['b1', 'b2', 'b3']],
            { extra: { Bo: { Rolle: 'Leder' }, b1: { Rolle: 'Leder' } },
              rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }], maxGroupSize: 5 });
        expect(evenOutSizes(moves(['Anna', 'Bo']), groups, ctx)).toBe(1);
        expect(sizes(groups)).toEqual([4, 4]);
        expect(groups[0].members).toContain('Bo');
    });

    const withTopics = (specs, topics, options) => {
        const made = setup(specs, { classTopics: ['Klima', 'Energi'], ...options });
        made.groups.forEach((g, i) => { g.topic = topics[i]; });
        return made;
    };

    it('flytter til et andet emne, når emnerne bliver mere ens af det', () => {
        const { groups, moves, ctx } = withTopics([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2']], ['Klima', 'Energi']);
        expect(evenOutSizes(moves(['Anna']), groups, ctx)).toBe(1);
        expect(sizes(groups)).toEqual([3, 3]);
    });

    it('gør ikke forskellen på emnerne større', () => {
        // Klima har 5 og 1, Energi 3: tre pr. gruppe i begge emner. Den lille
        // gruppe er lukket for Anna, og i Energi ville emnerne blive skæve.
        const specs = [['a1', 'a2', 'a3', 'a4', 'Anna'], ['c1'], ['b1', 'b2', 'b3']];
        const separations = [{ ids: ['Anna', 'c1'] }];
        const { groups, moves, ctx } = withTopics(specs, ['Klima', 'Klima', 'Energi'], { separations });
        expect(evenOutSizes(moves(['Anna']), groups, ctx)).toBe(0);
        expect(sizes(groups)).toEqual([5, 1, 3]);
        // Uden emner er det et godt flyt.
        const plain = setup(specs, { separations });
        expect(evenOutSizes(plain.moves(['Anna']), plain.groups, plain.ctx)).toBe(1);
        expect(sizes(plain.groups)).toEqual([4, 1, 4]);
    });

    it('en kæde må gå over en gruppe med et andet emne', () => {
        const { groups, moves, ctx } = withTopics([['a1', 'a2', 'a3', 'Anna'], ['b1', 'b2', 'Bo'], ['c1', 'c2']],
            ['Klima', 'Energi', 'Klima'], { separations: [{ ids: ['Anna', 'c1'] }] });
        expect(evenOutSizes(moves(['Anna', 'Bo']), groups, ctx)).toBe(1);
        expect(groups.map(g => g.members)).toEqual([['a1', 'a2', 'a3'], ['b1', 'b2', 'Anna'], ['c1', 'c2', 'Bo']]);
    });
});

describe('settlePlacements (Klyng, størrelserne og Klyng igen)', () => {
    const rows = [['a1', 'Tysk'], ['a2', 'Tysk'], ['a3', ''], ['Anna', ''], ['Bo', 'Fransk'], ['b1', 'Fransk'], ['c1', 'Tysk'], ['c2', 'Tysk'], ['c3', '']]
        .map(([id, Sprog]) => student(id, { Sprog }));
    const settle = (specs, ids) => {
        const groups = specs.map((m, i) => group(`Group ${i + 1}`, m));
        const moves = ids.map(id => ({ student: rows.find(r => r.Navn === id), group: groups.find(g => g.members.includes(id)) }));
        const changes = settlePlacements(moves, groups, baseCtx({ allStudents: rows, rules: [{ type: 'cluster', column: 'Sprog' }] }));
        return { changes, members: groups.map(g => g.members) };
    };

    it('samler Klyng og gør grupperne lige store i samme runde', () => {
        // Bo hører til b1. Anna kan stå hvor som helst.
        const { changes, members } = settle([['a1', 'a2', 'a3', 'Anna', 'Bo'], ['b1', 'c3']], ['Anna', 'Bo']);
        expect(changes).toBeGreaterThan(0);
        expect(members[1]).toContain('Bo');
        expect(Math.abs(members[0].length - members[1].length)).toBe(1);
    });

    it('er alt i orden, sker der intet', () => {
        expect(settle([['a1', 'a2', 'Anna'], ['b1', 'Bo']], ['Anna', 'Bo']).changes).toBe(0);
    });
});

// ── En ny elev alene, hvor alle er væk (621., Kenneths ja 25/12 2026) ────────

describe('en ny elev sættes ikke alene i en gruppe, hvor alle er væk (621.)', () => {
    const away = (id, extra = {}) => student(id, { _excluded: true, ...extra });
    // G1 og G2 har tre til stede hver, G3 har kun fraværende og er mindst i dag.
    const seated = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'];
    const setup = (news, { extra = {}, ctx = {}, third = {} } = {}) => {
        const rows = [...seated.map(id => student(id, extra[id])), away('C1'), away('C2'), ...news.map(id => student(id, extra[id]))];
        const groups = [group('G1', seated.slice(0, 3)), group('G2', seated.slice(3)), group('G3', ['C1', 'C2'], third)];
        return { rows, groups, ctx: baseCtx({ allStudents: rows, ...ctx }), of: id => rows.find(r => r.Navn === id) };
    };

    it('én ny elev går til en gruppe med nogen i, også når den er større', () => {
        const { groups, ctx, of } = setup(['Ny']);
        expect(findBestGroup(of('Ny'), groups, ctx).name).toBe('G1');
    });

    it('det gælder også, når gruppens emne har færrest elever', () => {
        const { groups, ctx, of } = setup(['Ny'], { ctx: { classTopics: ['Klima', 'EU'] }, third: { topic: 'EU' } });
        groups[0].topic = groups[1].topic = 'Klima';
        expect(findBestGroup(of('Ny'), groups, ctx).name).toBe('G1');
    });

    it('i matrixen trækker "én fra hver stamgruppe" heller ikke eleven derhen', () => {
        // Eleven er fra S1, som G1 og G2 har én fra hver. G3 er kun fri, fordi alle er væk.
        const sourceById = new Map([['Ny', 'S1'], ['A1', 'S1'], ['B1', 'S1'], ['A2', 'S2'], ['A3', 'S3'], ['B2', 'S2'], ['B3', 'S3'], ['C1', 'S1'], ['C2', 'S2']]);
        const { groups, ctx, of } = setup(['Ny'], { ctx: { sourceById } });
        expect(findBestGroup(of('Ny'), groups, ctx).name).toBe('G1');
        // Har G2 ingen fra S1, er det den.
        sourceById.set('B1', 'S4');
        expect(findBestGroup(of('Ny'), groups, ctx).name).toBe('G2');
        // En undgåelse i begge vejer tungere end at sidde alene.
        const separations = [{ ids: ['Ny', 'A1'] }, { ids: ['Ny', 'B1'] }];
        expect(findBestGroup(of('Ny'), groups, { ...ctx, separations }).name).toBe('G3');
    });

    it('gruppen husker en fra papirkurven og har ingen på kortet: også alle væk', () => {
        const { groups, ctx, of } = setup(['Ny']);
        groups[2].members = [];
        expect(findBestGroup(of('Ny'), groups, ctx).name).toBe('G3');   // en ny, tom gruppe skal fyldes
        groups[2].absentIds = ['C1'];
        expect(findBestGroup(of('Ny'), groups, ctx).name).toBe('G1');
        // Er den, gruppen husker, eleven selv eller en, der er her igen, tæller det ikke.
        groups[2].absentIds = ['Ny', 'A1'];
        expect(findBestGroup(of('Ny'), groups, ctx).name).toBe('G3');
    });

    it('en elev, der kommer tilbage til sin egen gruppe, bliver i den', () => {
        const { groups, ctx, of } = setup([]);
        of('C1')._excluded = false;
        groups[2].members = ['C2'];
        expect(findBestGroup(of('C1'), groups, { ...ctx, homeGroup: groups[2] }).name).toBe('G3');
    });

    it('kommer der flere nye, må de sidde der sammen', () => {
        const { groups, ctx, of } = setup(['N1', 'N2']);
        const first = findBestGroup(of('N1'), groups, { ...ctx, pending: 1 });
        expect(first.name).toBe('G3');
        first.members.push('N1');
        expect(findBestGroup(of('N2'), groups, ctx).name).toBe('G3');
    });

    it('et Skal sammen-par, der begge er nye, må også', () => {
        const { groups, ctx, of } = setup(['N1', 'N2'], { ctx: { togetherComponents: [['N1', 'N2']], waiting: ['N2'] } });
        expect(findBestGroup(of('N1'), groups, ctx).name).toBe('G3');
    });

    it('en aftale og en regel vejer tungere: hellere alene end hos en, eleven skal undgå', () => {
        const separations = [{ ids: ['Ny', 'A1'] }, { ids: ['Ny', 'B1'] }];
        const { groups, ctx, of } = setup(['Ny'], { ctx: { separations } });
        const target = findBestGroup(of('Ny'), groups, ctx);
        expect(target.name).toBe('G3');
        target.members.push('Ny');
        expect(aloneToday(of('Ny'), target, ctx)).toBe(true);
        expect(aloneToday(of('A1'), groups[0], ctx)).toBe(false);
    });

    it('er alle grupper tomme for fremmødte, vælges der stadig en', () => {
        const rows = [away('C1'), away('C2'), student('Ny')];
        const groups = [group('G1', ['C1']), group('G2', ['C2'])];
        expect(findBestGroup(rows[2], groups, baseCtx({ allStudents: rows })).name).toBe('G1');
    });

    it('runden bagefter flytter den, der endte alene, og kun den', () => {
        // N1 fik G3, men N2 måtte ikke sidde med N1 og kom i G1.
        const { groups, ctx, of } = setup(['N1', 'N2'], { ctx: { separations: [{ ids: ['N1', 'N2'] }] } });
        groups[2].members.push('N1');
        groups[0].members.push('N2');
        const moves = [{ student: of('N1'), group: groups[2] }, { student: of('N2'), group: groups[0] }];
        expect(settlePlacements(moves, groups, ctx)).toBeGreaterThan(0);
        expect(moves.map(m => m.group.name)).toEqual(['G2', 'G1']);
        expect(groups[2].members).toEqual(['C1', 'C2']);
        expect(groups[1].members).toContain('N1');
    });

    it('runden rører ikke to nye, der sidder der sammen, og jævner ikke en enkelt ned i gruppen', () => {
        const pair = setup(['N1', 'N2']);
        pair.groups[2].members.push('N1', 'N2');
        const moves = [{ student: pair.of('N1'), group: pair.groups[2] }, { student: pair.of('N2'), group: pair.groups[2] }];
        settlePlacements(moves, pair.groups, pair.ctx);
        expect(pair.groups[2].members).toEqual(['C1', 'C2', 'N1', 'N2']);

        const one = setup(['Ny']);
        one.groups[0].members.push('Ny');   // G1 har fire, G3 har ingen til stede
        const move = { student: one.of('Ny'), group: one.groups[0] };
        settlePlacements([move], one.groups, one.ctx);
        expect(move.group.name).toBe('G1');
    });

    it('står eleven alene, og er der ingen bedre plads, bliver kortet, som det er', () => {
        const separations = [{ ids: ['Ny', 'A1'] }, { ids: ['Ny', 'B1'] }];
        const { groups, ctx, of } = setup(['Ny'], { ctx: { separations } });
        groups[2].members.push('Ny');
        const move = { student: of('Ny'), group: groups[2] };
        expect(settlePlacements([move], groups, ctx)).toBe(0);
        expect(groups[2].members).toEqual(['C1', 'C2', 'Ny']);
    });

    it('tilfældige klasser: en ny elev sidder kun alene hos fraværende, når en aftale tvinger det', () => {
        let seed = 7;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        for (let round = 0; round < 400; round++) {
            const nGroups = 2 + Math.floor(rnd() * 4);
            const groups = [];
            const rows = [];
            for (let g = 0; g < nGroups; g++) {
                const gone = g > 0 && rnd() < 0.5;
                const ids = Array.from({ length: 2 + Math.floor(rnd() * 3) }, (_, i) => `g${g}e${i}`);
                ids.forEach(id => rows.push(gone ? away(id) : student(id, { Sprog: rnd() < 0.5 ? 'T' : 'F' })));
                groups.push(group(`G${g + 1}`, ids));
            }
            const news = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => `n${i}`);
            news.forEach(id => rows.push(student(id, { Sprog: rnd() < 0.5 ? 'T' : 'F' })));
            const ctx = baseCtx({ allStudents: rows, random: rnd, rules: [{ type: 'cluster', column: 'Sprog' }], maxGroupSize: 4 });
            const moves = [];
            news.forEach((id, i) => {
                const row = rows.find(r => r.Navn === id);
                const target = findBestGroup(row, groups, { ...ctx, pending: news.length - i - 1 });
                target.members.push(id);
                moves.push({ student: row, group: target });
            });
            settlePlacements(moves, groups, ctx);
            for (const m of moves) {
                expect(m.group.members).toContain(m.student.Navn);
                expect(aloneToday(m.student, m.group, ctx), `runde ${round}`).toBe(false);
            }
            const all = groups.flatMap(g => g.members);
            expect(new Set(all).size).toBe(all.length);
        }
    });
});
