import { describe, it, expect, beforeEach, vi } from 'vitest';
import { state } from './state.js';
import { ROW_ID_PATTERN } from './students.js';

// Emner slås op i storage — her holder vi det i en simpel map, så testen
// handler om hvad der STÅR på udskriften, ikke om localStorage.
const topics = {};
vi.mock('./storage.js', () => ({
    getTopic: (name, prefix) => topics[`${prefix}${name}`] || null,
}));

import { openOverview, printedLines, LONG_GROUP, LONG_COLUMNS } from './overview.js';

// window.open erstattes af en opsamler, så vi kan læse den genererede HTML.
let written;
function stubWindowOpen() {
    written = '';
    vi.stubGlobal('open', () => ({
        document: {
            write: (html) => { written += html; },
            close: () => {},
        },
    }));
}

beforeEach(() => {
    for (const k of Object.keys(topics)) delete topics[k];
    stubWindowOpen();
    window.notifyInfo = vi.fn();
    window.notifyError = vi.fn();

    state.currentClass = {
        name: '3.a',
        data: [
            { _rowId: 'r1', Navn: 'Anna', Kaldenavn: 'Ann' },
            { _rowId: 'r2', Navn: 'Bo' },
            { _rowId: 'r3', Navn: 'Cecilie' },
        ],
    };
    state.displayColumn = 'Navn';
    state.storedStandardGroups = null;
    state.storedMatrixGroups = null;
    state.matrixGroupsStale = false;
});

// En ny stam-generering lader den gamle matrix blive liggende og sætter kun
// flaget "matrixen skal dannes forfra". Udskriften så ikke på flaget og
// skrev den gamle matrix ud som "Runde 2" under de NYE stamgrupper — med
// oprindelses-mærkater regnet ud fra grupper, matrixen aldrig kom fra.
describe('openOverview — en forældet matrix kommer ikke på papiret', () => {
    it('udskriver kun stamgrupperne, når matrixen er forældet', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1', 'r3'] }];
        state.matrixGroupsStale = true;

        openOverview();

        expect(written).toContain('Stamgrupper');
        expect(written).not.toContain('Matrixgrupper');
        expect(written).not.toContain('Runde 1');
        // Læreren får at vide, hvorfor matrixen mangler.
        expect(window.notifyInfo).toHaveBeenCalledWith(expect.stringContaining('Matrix'));
    });

    it('udskriver stadig en frisk matrix', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1', 'r3'] }];

        openOverview();

        expect(written).toContain('Matrixgrupper');
        expect(window.notifyInfo).not.toHaveBeenCalled();
    });
});

describe('openOverview — udskriften viser navne, ikke interne id\'er', () => {
    it('skriver elevernes navne på stamgrupperne', () => {
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['r1', 'r2'] },
            { name: 'Group 2', members: ['r3'] },
        ];

        openOverview();

        expect(written).toContain('Anna');
        expect(written).toContain('Bo');
        expect(written).toContain('Cecilie');
        expect(written).not.toMatch(new RegExp(`>${ROW_ID_PATTERN.source.slice(1, -1)}<`));
    });

    it('følger lærerens valgte visningskolonne', () => {
        state.displayColumn = 'Kaldenavn';
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];

        openOverview();

        expect(written).toContain('Ann');
    });

    it('skriver navne i matrixgrupper og på oprindelses-badget', () => {
        topics['S_Group 1'] = 'Biologi';
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1', 'r3'] }];

        openOverview();

        expect(written).toContain('Anna');
        expect(written).toContain('Cecilie');
        expect(written).toContain('Biologi');
        expect(written).not.toMatch(new RegExp(`>${ROW_ID_PATTERN.source.slice(1, -1)}<`));
    });

    // Udskriften er den sidste flade der kunne komme til at hente noget
    // udefra. Gør den det, ryger lærerens IP-adresse til en tredjepart hver
    // gang hen printer grupper — og på en skole uden internet får papiret
    // en tilfældig skrifttype. Testen holder den hjemme.
    it('henter skriften fra dida.dk selv — ikke fra et eksternt CDN', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];

        openOverview();

        expect(written).toContain('/fonts/fonts.css');
        expect(written).not.toContain('fonts.googleapis.com');
        expect(written).not.toContain('fonts.gstatic.com');
    });

    it('viser navnet fra dengang gruppen blev dannet, når eleven er slettet', () => {
        state.storedStandardGroups = [
            { name: 'Group 1', members: [{ id: 'r9', name: 'Dorte' }] },
        ];

        openOverview();

        expect(written).toContain('Dorte');
    });

    it('markerer en udmeldt elev (spøgelse) og tæller ikke eleven med (forslag W1)', () => {
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['r1', { id: 'r9', name: 'Dorte', isGhost: true }] },
        ];

        openOverview();

        expect(written).toContain('Dorte</span> <span class="absent-note">ikke i klassen</span>');
        expect(written.replace(/<[^>]+>/g, '')).toContain('1 elev ·');
    });

    // Fluebenet "Til stede" fjerner ikke eleven fra gruppen — kun papirkurven
    // gør det. Uden markeringen sender den udprintede liste læreren ud efter
    // en elev, der er meldt fraværende.
    it('markerer en fraværende elev på udskriften', () => {
        state.currentClass.data[1]._excluded = true; // Bo
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];

        openOverview();

        expect(written).toContain('fraværende');
        expect(written).toContain('class="absent"');
    });

    it('markerer også fraværende i matrixafsnittet', () => {
        state.currentClass.data[2]._excluded = true; // Cecilie
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r3'] }];

        openOverview();

        expect(written).toContain('fraværende');
    });

    it('markerer ikke en elev der er til stede', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];

        openOverview();

        expect(written).not.toContain('fraværende');
    });

    // ── Gennemsyn af udgangene 2/9: hvad der KAN LÆSES på papiret ──────────
    //
    // De tre tests ovenfor beviser, at det RIGTIGE står i HTML'en. De siger
    // intet om, hvad der er tilbage af det, når arket kommer ud af printeren.
    // Målt på en A4-side med Playwright (print-medie): emnet blev klippet af,
    // og navnet blev presset ned på to linjer af et mærkat der ikke kunne give
    // sig. Begge dele er ren CSS, så det er CSS'en der testes.

    it('klipper ikke emnet af på gruppekortet', () => {
        topics['S_Group 1'] = 'Globalisering og ulighed i Danmark';
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];

        openOverview();

        // Hele emnet skal stå i HTML'en …
        expect(written).toContain('Globalisering og ulighed i Danmark');

        // … OG emnet må ikke være sat op til at skjule overskydende tekst.
        // `max-width: 110px` + `text-overflow: ellipsis` + `nowrap` gjorde
        // netop det: "Globalisering og ..." på papiret, mens PRÆCIS samme
        // tekst stod i fuld længde som oprindelses-mærkat i matrixafsnittet.
        // (Siden 12/9 står emnet som en linje under gruppenavnet, .topic.)
        const topicRule = written.match(/\.topic \{[^}]*\}/)[0];
        expect(topicRule).not.toContain('text-overflow');
        expect(topicRule).not.toContain('nowrap');
        expect(topicRule).not.toMatch(/max-(width|inline-size):\s*\d+px/);
        expect(topicRule).toContain('overflow-wrap: break-word');
    });

    // En gruppe højere end en side blev skubbet ned på en ny side af
    // "break-inside: avoid", og første side stod tom under overskriften
    // (120 elever i 3 grupper, målt i print-medie 11/12 2026). Bagefter måtte
    // den deles af browseren, og navnene øverst på næste side stod uden
    // gruppenavn (365. gennemsyn). Nu får en lang gruppe hele bredden og tre
    // spalter, og en meget lang deles her i stykker med "(fortsat)".
    // Målt som PDF: tools/udskrift-lange-grupper.spec.ts.
    it('giver en lang gruppe hele bredden og deler en meget lang med "fortsat"', () => {
        const ids = (n) => Array.from({ length: n }, (_, i) => `x${i}`);
        const perBlock = LONG_GROUP * LONG_COLUMNS;
        topics['S_Group 3'] = 'Klima';
        state.storedStandardGroups = [
            { name: 'Group 1', members: ids(4) },
            { name: 'Group 2', members: ids(LONG_GROUP + 1) },
            { name: 'Group 3', members: ids(perBlock + 1) },
        ];

        openOverview();

        const classes = [...written.matchAll(/<div class="(group[^"]*)">/g)].map(m => m[1]);
        expect(classes).toEqual(['group', 'group long', 'group long', 'group long']);
        // Alle grupper holdes samlet; den lange har hele bredden og spalter.
        expect(written).toMatch(/\.group \{ break-inside: avoid;/);
        expect(written).not.toMatch(/break-inside: auto/);
        // Safari udskriver CSS-spalter som én spalte og deler et gitter midt
        // i en gruppe (400. gennemsyn). Derfor står grupperne i rækker af tre,
        // som ikke deles, og en lang gruppe har tre lister i HTML'en.
        expect(written).not.toMatch(/columns: \d/);
        expect(written).toMatch(/\.row \{[^}]*break-inside: avoid;/);
        const rowsHtml = [...written.matchAll(/<div class="(row[^"]*)">/g)].map(m => m[1]);
        expect(rowsHtml).toEqual(['row', 'row long', 'row long', 'row long']);
        const longBlocks = written.split('<div class="group long">').slice(1);
        longBlocks.forEach(b => expect((b.match(/<ul role="list">/g) || []).length).toBe(LONG_COLUMNS));
        // Gruppe 2 (31 elever): tre lister med 11, 11 og 9, fyldt oppefra og ned.
        const g2Lists = longBlocks[0].split('<ul role="list">').slice(1).map(l => (l.match(/<li>/g) || []).length);
        expect(g2Lists).toEqual([11, 11, 9]);
        // Gruppe 3 er delt i to lige store stykker; kun det første har emnet,
        // og det andet hedder "(fortsat)". Ingen elev mangler eller står to gange.
        const blocks = written.split('<div class="group long">').slice(2);
        expect(blocks[0]).toContain('Klima');
        expect(blocks[1]).not.toContain('Klima');
        expect(blocks[1]).toMatch(/<h3>Gruppe 3 <span class="cont">\(fortsat\)<\/span><\/h3>/);
        const lis = blocks.map(b => (b.match(/<li>/g) || []).length);
        expect(lis).toEqual([46, 45]);
        // Afsnittets overskrift står aldrig alene nederst på en side.
        expect(written).toMatch(/h2 \{ break-after: avoid;/);
    });

    // Rækkerne skal give samme rækkefølge som det gamle gitter: tre grupper
    // pr. række, og en lang gruppe bryder rækken og står alene.
    it('sætter grupperne i rækker af tre og giver en lang gruppe sin egen række', () => {
        const ids = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i}`);
        state.storedStandardGroups = [1, 2, 3, 4, 5, 6, 7].map(k => ({
            name: `Group ${k}`, members: ids(`g${k}_`, k === 5 ? LONG_GROUP + 1 : 2),
        }));

        openOverview();

        const rowsHtml = written.split(/<div class="row( long)?">/).filter(Boolean)
            .filter(r => r !== ' long' && r.includes('<h3>'));
        const names = rowsHtml.map(r => [...r.matchAll(/<h3>Gruppe (\d+)/g)].map(m => +m[1]));
        expect(names).toEqual([[1, 2, 3], [4], [5], [6, 7]]);
    });

    // Et langt emne som oprindelse rykker ned under navnet, så en matrixgruppe
    // på 27 blev for høj til siden, og de sidste elever stod øverst på den
    // næste uden gruppenavn (599. gennemsyn). Højden afgør formen, ikke kun
    // antallet. Målt som PDF: tools/udskrift-lange-grupper.spec.ts.
    describe('højden afgør, om en gruppe får hele bredden', () => {
        // Matrix med m grupper på size elever: én fra hver stamgruppe.
        const setMatrix = (sizes, topic) => {
            const data = [], home = [], mtx = sizes.map((_, g) => ({ name: `Group ${g + 1}`, members: [] }));
            for (let i = 0; i < Math.max(...sizes); i++) {
                home.push({ name: `Group ${i + 1}`, members: [] });
                if (topic) topics[`S_Group ${i + 1}`] = topic;
                sizes.forEach((size, g) => {
                    if (i >= size) return;
                    const id = `e${i}_${g}`;
                    data.push({ _rowId: id, Navn: `Anna Holm ${i}` });
                    home[i].members.push(id);
                    mtx[g].members.push(id);
                });
            }
            state.currentClass = { name: '3x', data };
            state.storedStandardGroups = home;
            state.storedMatrixGroups = mtx;
        };
        const matrixForms = () => [...written.split('Matrixgrupper</h2>')[1]
            .matchAll(/<div class="(group[^"]*)">/g)].map(m => m[1]);

        it('27 med et langt emne får hele bredden, 27 med et kort emne gør ikke', () => {
            setMatrix([27, 27], 'Globalisering og ulighed i Danmark');
            openOverview();
            expect(matrixForms()).toEqual(['group long', 'group long']);

            written = '';
            setMatrix([27, 27], 'Klima');
            openOverview();
            expect(matrixForms()).toEqual(['group', 'group']);
        });

        it('en stor gruppe følger med, når en anden i runden er for høj', () => {
            setMatrix([LONG_GROUP + 1, LONG_GROUP, 4], 'Klima');
            openOverview();
            expect(matrixForms()).toEqual(['group long', 'group long', 'group']);
        });

        it('stykker en lang gruppe, så ingen spalte er for høj', () => {
            setMatrix([80], 'Globalisering og ulighed i Danmark');
            openOverview();
            // 80 elever på halvanden linje er 124 linjer: for meget til 3 x 35.
            expect(matrixForms()).toEqual(['group long', 'group long']);
            const part = written.split('Matrixgrupper</h2>')[1];
            expect((part.match(/<li>/g) || []).length).toBe(80);
        });

        it('præcis 30 på én linje bliver i én kolonne', () => {
            setMatrix([LONG_GROUP, LONG_GROUP, LONG_GROUP], 'Klima');
            openOverview();
            expect(matrixForms()).toEqual(['group', 'group', 'group']);
        });

        // 23 på halvanden linje er 35,7: over kanten. 22 er 34,1: under, men
        // ikke når matrixgruppen selv har et emne på to linjer.
        it('gruppens eget emne tæller med', () => {
            setMatrix([22], 'Globalisering og ulighed i Danmark');
            openOverview();
            expect(matrixForms()).toEqual(['group']);

            written = '';
            topics['M_Group 1'] = 'Er den danske velfærdsstat under pres fra globaliseringen?';
            openOverview();
            expect(matrixForms()).toEqual(['group long']);
        });

        it('side 1 har mindre plads, fordi dokumentets hoved står der', () => {
            const long = 'Karoline Victoria Bøgh Brandstrup-Østergaard';
            // 24 på én linje og 6 på to er 34,3 linjer: mellem 33 og 35.
            const data = Array.from({ length: 30 }, (_, i) => ({ _rowId: `p${i}`, Navn: i < 6 ? long : 'Anna Holm' }));
            const big = [{ name: 'Group 1', members: data.map(d => d._rowId) }];
            state.currentClass = { name: '3x', data };
            state.storedStandardGroups = null;
            state.storedMatrixGroups = big;
            openOverview();
            expect(matrixForms()).toEqual(['group long']);

            written = '';
            state.storedStandardGroups = [{ name: 'Group 1', members: ['p0'] }];
            openOverview();
            expect(matrixForms()).toEqual(['group']);
        });

        it('regner linjerne som på papiret', () => {
            // Målt i de tre browsere: 24,5, 38 og 42 px à 24,5 px pr. linje.
            expect(printedLines('Anna Holm', '', '')).toBe(1);
            expect(printedLines('Anna Holm', '', 'Klima')).toBe(1);
            expect(printedLines('Anna Holm', '', 'Globalisering og ulighed i Danmark')).toBeCloseTo(1.55, 2);
            expect(printedLines('Karoline Victoria Bøgh Brandstrup-Østergaard', '', '')).toBeCloseTo(1.71, 2);
        });
    });

    it('lader navnet få pladsen foran oprindelses-mærkatet', () => {
        topics['S_Group 1'] = 'Globalisering og ulighed i Danmark';
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1'] }];

        openOverview();

        // Navnet og oprindelsen står i hver sit element på elevens linje.
        expect(written).toContain('class="name"');
        expect(written).toContain('class="origin"');

        // Linjen må ombryde: kan de to ikke stå side om side, rykker
        // oprindelsen ned under navnet i stedet for at klemme det. Uden
        // wrap blev "Sebastian Holm" delt over to linjer af et langt emne.
        expect(written).toMatch(/\bli \{[^}]*flex-wrap: wrap/);

        // Oprindelsen må ombryde. Var den `nowrap`, kunne den ikke give sig.
        const originRule = written.match(/\.origin \{[^}]*\}/)[0];
        expect(originRule).not.toContain('nowrap');

        // … men kun mellem ORD. `overflow-wrap: anywhere` delte "Klimapolitik"
        // i "Klimapo / litik", når en lang elev ved siden af pressede på — et
        // halveret emnenavn er lige så ubrugeligt som det klippede.
        expect(originRule).toContain('overflow-wrap: break-word');
        expect(originRule).not.toContain('anywhere');
    });

    // Hovedet siger hvilken klasse, hvornår og hvor mange — og klassens navn
    // er bruger-tekst som alt andet.
    it('skriver omfanget i hovedet og escaper klassens navn', () => {
        state.currentClass.name = '3.a <b>fed</b>';
        state.currentClass.data[1]._excluded = true; // Bo
        state.storedStandardGroups = [
            { name: 'Group 1', members: ['r1', 'r2'] },
            { name: 'Group 2', members: ['r3'] },
        ];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1', 'r2', 'r3'] }];

        openOverview();

        // Eleverne tælles én gang, selv om de står i både stam og matrix.
        // Teksten læses uden tags — hver del står i sit eget span.
        const text = written.replace(/<[^>]+>/g, '');
        expect(text).toContain('3 elever · 2 stamgrupper · 1 matrixgruppe · 1 fraværende');
        expect(written).toContain('<span class="meta-part">1 matrixgruppe</span>');
        expect(written).toContain('Runde 1 · Stamgrupper');
        expect(written).toContain('3.a &lt;b&gt;fed&lt;/b&gt;');
        expect(written).not.toContain('<b>fed</b>');
    });

    // En efternøler, der er tilføjet i matrixen, står kun i en matrixgruppe
    // (ingen stamgruppe). Hovedet talte kun stamgrupperne og sagde "2 elever"
    // over tre navne (lærertur 397. gennemsyn).
    it('tæller en elev, der kun står i matrixen', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1', 'r2', 'r3'] }];

        openOverview();

        const text = written.replace(/<[^>]+>/g, '');
        expect(text).toContain('3 elever · 1 stamgruppe · 1 matrixgruppe');
    });

    // Én forkortelse, tre steder. Udskriften skrev "Gr. 1", mens gruppekortet
    // og den kopierede liste skrev "Grp 1" — og `SOURCE_RE` i restoreGroups.js
    // (den der skræller mærkatet af igen) kender kun grp/gruppe/group.
    it('forkorter stamgruppen som resten af appen — "Grp 1", ikke "Gr. 1"', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1'] }];

        openOverview();

        expect(written).toContain('Grp 1');
        expect(written).not.toContain('Gr. 1');
    });
});

// Udskriften læses også med skærmlæser og bruges med tastatur (gennemgået
// 4/11 2026 i Chromium, Firefox og WebKit med Playwrights tilgængelighedstræ).
describe('openOverview — skærmlæser og tastatur', () => {
    it('har et hovedområde, lister, der forbliver lister, og et tavst ikon', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];

        openOverview();

        expect(written).toMatch(/<main>[\s\S]*Stamgrupper[\s\S]*<\/main>/);
        // VoiceOver i Safari regner en liste uden prikker for almindelig tekst.
        expect(written).toContain('<ul role="list">');
        expect(written).not.toMatch(/<ul>/);
        // Ikonet på knappen er pynt; uden aria-hidden læses det som "billede".
        expect(written).toMatch(/<svg aria-hidden="true"/);
        // Browserens egen fokusring var hvid i Firefox — usynlig på papiret.
        expect(written).toMatch(/\.print-btn:focus-visible \{[^}]*outline: 2px solid/);
    });

    it('læser oprindelsen som "fra …" uden at skrive det på papiret', () => {
        topics['S_Group 1'] = 'Klimapolitik';
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1'] }];

        openOverview();

        expect(written).toContain('<span class="origin"><span class="sr-only">fra </span>Klimapolitik</span>');
        expect(written).toMatch(/\.sr-only \{[^}]*clip-path: inset\(50%\)/);
    });

    it('skriver datoen og omfanget i hver sin blok, ikke adskilt af <br>', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }];

        openOverview();

        expect(written).not.toContain('<br>');
        expect(written).toMatch(/<div class="meta"><div>[^<]+<\/div><div>/);
    });
});

// Elevlisten er reaktiv (Vue), så hvert skridt i et `.find()` går gennem en
// proxy. Udskriften slog hvert navn og hvert fraværs-tjek op ved at gennemløbe
// HELE listen: målt i chromium med 4× neddrosling tog det 102 ms at bygge
// siden ved 300 elever og 1092 ms ved 1200 (180. gennemsyn). Nu bygges ét
// opslagskort. Testen tæller, hvor mange gange en elevrække læses: lineært
// er højst et par gange pr. elev, kvadratisk er titusinder.
describe('openOverview — elevlisten læses kun én gang', () => {
    it('læser hver elevrække et fast antal gange, ikke én gang pr. elev', () => {
        const N = 200;
        const rows = Array.from({ length: N }, (_, i) => ({ _rowId: `r${i + 1}`, Navn: `Elev ${i}` }));
        let reads = 0;
        state.currentClass.data = new Proxy(rows, {
            get(target, key, receiver) {
                if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
                return Reflect.get(target, key, receiver);
            },
        });
        state.storedStandardGroups = Array.from({ length: N / 4 }, (_, g) =>
            ({ name: `Group ${g + 1}`, members: rows.slice(g * 4, g * 4 + 4).map(r => r._rowId) }));
        state.storedMatrixGroups = Array.from({ length: N / 4 }, (_, g) =>
            ({ name: `Group ${g + 1}`, members: rows.filter((_, i) => i % (N / 4) === g).map(r => r._rowId) }));

        openOverview();

        expect(written).toContain('Elev 199');
        expect(reads).toBeLessThanOrEqual(3 * N);
    });
});

// Udskriften skrives med document.write i et vindue med grup.dk's adresse.
// Al tekst, læreren selv har tastet eller indsat (navne, emner, gruppenavne,
// også navne gemt i ældre grupper), skal ind som TEKST. Ellers kunne en
// celle med "<img onerror=…>" fra en indsat liste køre kode på grup.dk med
// adgang til alle klasser i lageret. Klassens navn er dækket ovenfor.
describe('openOverview — bruger-tekst bliver aldrig til HTML', () => {
    const evil = '<img src=x onerror="alert(1)">';

    it('escaper elevnavne, emner, gruppenavne og matrixens oprindelse', () => {
        state.currentClass.data[0].Navn = `Anna ${evil}`;
        state.currentClass.data[1].Navn = 'Bo & Co';
        state.storedStandardGroups = [
            { name: `Group 1 ${evil}`, members: ['r1', 'r2'] },
            // En elev, der ikke længere står i elevlisten: navnet kommer fra
            // gruppen selv (memberDisplayName).
            { name: 'Group 2', members: [{ _rowId: 'gammel', name: `Gammel ${evil}` }] },
        ];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];
        topics[`S_Group 1 ${evil}`] = `Klima ${evil}`;
        topics['M_Group 1'] = `Matrix ${evil}`;

        openOverview();

        // Ingen <img> i dokumentet, og teksten står der stadig. Skriftens
        // <link> tages ud først, ellers prøver happy-dom at hente den.
        const html = written.replace(/<link[^>]*>/g, '');
        const doc = new DOMParser().parseFromString(html, 'text/html');
        expect(doc.querySelectorAll('img').length).toBe(0);
        expect(doc.querySelectorAll('[onerror]').length).toBe(0);
        const text = doc.body.textContent;
        expect(text).toContain(`Anna ${evil}`);
        expect(text).toContain('Bo & Co');
        expect(text).toContain(`Gammel ${evil}`);
        expect(text).toContain(`Klima ${evil}`);
        expect(text).toContain(`Matrix ${evil}`);
        // Oprindelsen i matrixen er stamgruppens emne, også escapet.
        expect(doc.querySelector('.mtx .origin').textContent).toContain(`Klima ${evil}`);
        expect(written).toContain('Bo &amp; Co');
    });
});

// Forslag 405.: en Content-Security-Policy uden 'unsafe-inline' afviser
// kode i selve HTML'en, og udskriftens vindue arver grup.dk's politik.
// Knappens handling kommer derfor fra en fil fra grup.dk (public/udskriv.js).
describe('openOverview — klar til en Content-Security-Policy', () => {
    it('har ingen kode i HTML\'en, kun en script-fil fra grup.dk', () => {
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];

        openOverview();

        expect(written).not.toMatch(/\son[a-z]+\s*=/i);
        const scripts = [...written.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
        expect(scripts).toHaveLength(1);
        expect(scripts[0][1]).toContain(`src="${window.location.origin}/udskriv.js"`);
        expect(scripts[0][2].trim()).toBe('');
        // Filen står efter knappen, så den finder knappen, når den kører.
        expect(written.indexOf('class="print-btn"')).toBeLessThan(written.indexOf('udskriv.js'));
    });
});
