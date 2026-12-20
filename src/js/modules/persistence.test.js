// Persistens-værn: Grupper har ingen backend. Alt læreren har lavet ligger i
// browserens localStorage, og der findes ingen kopi at gendanne fra. Derfor
// er de fire ting der testes her ikke kosmetik:
//   1. en skrivning der fejler må ALDRIG se ud som om den lykkedes
//   2. to faner må ikke kunne skrive hinandens klasser væk
//   3. en sletning må ikke rydde data, før klassen faktisk ER slettet
//   4. advarslen om fyldt lagerplads skal komme MENS der er plads at rydde
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { classStore } from './classStore.js';
import { state } from './state.js';
import * as storage from './storage.js';
import { exportClasses } from './backup.js';

/** Lad localStorage.setItem fejle som en fyldt kvote. */
function blockWrites() {
    return vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        const e = new Error('QuotaExceededError');
        e.name = 'QuotaExceededError';
        throw e;
    });
}

describe('klasselisten — fejlede skrivninger', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });
    afterEach(() => vi.restoreAllMocks());

    it('en klasse der ikke kunne gemmes, står heller ikke i listen bagefter', () => {
        const spy = blockWrites();
        const res = classStore.createClass('3a', 'Navn\nAnna\n', true);
        expect(res.error).toBeTruthy();

        spy.mockRestore();
        // Før invalideringen lå klassen tilbage i cachen og blev vist i
        // klasse-listen, som om den var gemt — indtil næste reload.
        expect(classStore.getClasses()).toEqual([]);
    });

    it('et omdøb der ikke kunne gemmes, ruller tilbage til det gamle navn', () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;

        const spy = blockWrites();
        expect(classStore.renameClass(file, '3b').error).toBeTruthy();
        spy.mockRestore();

        expect(classStore.getClass(file).name).toBe('3a');
    });

    it('deleteClass melder fejl i stedet for success når skrivningen afvises', () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;

        const spy = blockWrites();
        const res = classStore.deleteClass(file);
        spy.mockRestore();

        expect(res.success).toBeUndefined();
        expect(res.error).toBeTruthy();
        // Klassen er der stadig — så oprydningen af grupper/historik/emner
        // (som kalderen kører BAGEFTER) heller ikke løber.
        expect(classStore.getClass(file)).toBeTruthy();
    });
});

// Én post i klasselisten, der ikke er et objekt (fx `null`), fik hvert
// `c.filename` til at kaste: menuen var tom, og gem, backup og gendannelse
// svarede alle "Intern fejl" (183. gennemsyn, (224)). Klasserne var der,
// men kunne ikke nås.
describe('klasselisten — en post, der ikke er en klasse', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    it('de rigtige klasser kan stadig vises, åbnes, gemmes og tages backup af', async () => {
        const api = await import('./api.js');
        localStorage.setItem('grupdk_classes', JSON.stringify([null, 7,
            { filename: 'a.csv', name: 'A', content: { data: [{ Navn: 'x', _rowId: 'r1' }] } },
            { name: 'uden filnavn', content: {} }]));
        classStore._invalidateClassesCache();

        expect(await api.fetchClasses()).toEqual([expect.objectContaining({ filename: 'a.csv', name: 'A' })]);
        expect((await api.fetchClass('a.csv')).data[0].Navn).toBe('x');
        const exported = await exportClasses(['a.csv']);
        expect(exported.error).toBeUndefined();
        expect(exported.data).toHaveLength(1);

        const saved = await api.saveClassData('a.csv', { data: [{ Navn: 'y', _rowId: 'r1' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        expect(saved.error).toBeUndefined();
        // Posterne uden klasse er væk; klassen og posten med et objekt står.
        const raw = JSON.parse(localStorage.getItem('grupdk_classes'));
        expect(raw.map(c => c.filename ?? c.name)).toEqual(['a.csv', 'uden filnavn']);
        expect(raw[0].content.data[0].Navn).toBe('y');
    });
});

describe('klasselisten — to faner', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        // classStore er en singleton og lever videre mellem testene. En rigtig
        // fane starter tom, så det skal den også gøre her — ellers tier
        // advarslen om en slettet klasse, fordi den blev sagt i forrige test.
        classStore._seenModified.clear();
        classStore._seenContent.clear();
        classStore._foreignEditWarned.clear();
        classStore._deletedElsewhereWarned.clear();
        window.notifyError = () => {};
    });

    // Den anden fane sletter 2.a, importerer 2.a igen (samme filnavn, for det
    // kommer af navnet) og sletter den igen. Fanen her åbnede den nye 2.a
    // imellem. Før huskede fanen, at den allerede havde advaret om filnavnet,
    // så anden sletning lukkede klassen uden et ord (534. gennemsyn).
    it('en klasse, der kommer igen og slettes igen, advarer igen', () => {
        const msgs = [];
        window.notifyError = (m) => msgs.push(m);
        const otherTabDeletes = (file) => {
            const list = JSON.parse(localStorage.getItem('grupdk_classes'));
            localStorage.setItem('grupdk_classes', JSON.stringify(list.filter(c => c.filename !== file)));
            classStore._invalidateClassesCache();
        };

        classStore.createClass('2.a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        classStore.getClass(file, { track: true });
        otherTabDeletes(file);
        classStore.warnClassDeletedElsewhere(file, '2.a');
        classStore.warnClassDeletedElsewhere(file, '2.a');   // samme sletning: én besked
        expect(msgs).toHaveLength(1);

        // Den anden fane opretter 2.a igen (udenom fanens egen createClass).
        const list = JSON.parse(localStorage.getItem('grupdk_classes'));
        list.push({ filename: file, name: '2.a', last_modified: new Date().toISOString(), content: { columns: ['Navn'], data: [{ Navn: 'Bo', _rowId: 'r1' }], rules: [], id_column: 'Navn' } });
        localStorage.setItem('grupdk_classes', JSON.stringify(list));
        classStore._invalidateClassesCache();

        // Fanen her åbner den (selectClass → fetchClass med track).
        classStore.getClass(file, { track: true });
        otherTabDeletes(file);
        classStore.warnClassDeletedElsewhere(file, '2.a');
        expect(msgs).toHaveLength(2);
    });

    // En fane uden egne rettelser må ikke skrive sin gamle udgave over den
    // anden fanes. Det skete før ved hvert gem uden ændring — et klik i en
    // celle, og især når fanen blev lukket (flushPendingWrites). Se
    // _hasOwnChange() i classStore.js.
    describe('en fane uden egne rettelser skriver ikke', () => {
        /** Den anden fane retter Anna til Annika — udenom classStore's cache. */
        function otherTabRenames(file, name) {
            const list = JSON.parse(localStorage.getItem('grupdk_classes'));
            const cls = list.find(c => c.filename === file);
            cls.content.data[0].Navn = name;
            cls.last_modified = new Date(Date.now() + 1000).toISOString();
            localStorage.setItem('grupdk_classes', JSON.stringify(list));
            classStore._invalidateClassesCache();
        }
        const stored = (file) => JSON.parse(localStorage.getItem('grupdk_classes'))
            .find(c => c.filename === file);
        /** Opret og gem én gang med alle felter — som appen gør lige efter oprettelsen. */
        function createSaved(csv) {
            classStore.createClass('3a', csv, true);
            const file = classStore.getClasses()[0].filename;
            const first = classStore.getClass(file, { track: true });
            classStore.updateClass(file, { data: first.content.data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
            return file;
        }

        it('et gem af det, fanen allerede kender, lader den anden fanes rettelse stå', () => {
            const file = createSaved('Navn\nAnna\nBo\n');
            const mine = classStore.getClass(file, { track: true });   // denne fane har klassen åben
            const data = structuredClone(mine.content.data);
            otherTabRenames(file, 'Annika');
            const stamp = stored(file).last_modified;

            const res = classStore.updateClass(file, { data: data, rules: mine.content.rules, id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

            expect(res.success).toBe(true);
            expect(stored(file).content.data[0].Navn).toBe('Annika');
            expect(stored(file).last_modified).toBe(stamp);
        });

        it('en rigtig rettelse i denne fane gemmes stadig — med advarslen', () => {
            const warnings = [];
            window.notifyError = (m) => warnings.push(m);
            const file = createSaved('Navn\nAnna\nBo\n');
            const mine = classStore.getClass(file, { track: true });
            const data = structuredClone(mine.content.data);
            otherTabRenames(file, 'Annika');

            data[1].Navn = 'Bodil';
            classStore.updateClass(file, { data: data, rules: mine.content.rules, id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

            expect(stored(file).content.data[1].Navn).toBe('Bodil');
            expect(warnings.join(' ')).toContain('også åben i en anden fane');
        });

        // 315. gennemsyn: omdøbet rørte ikke indholdet, men advarede (med en
        // tekst, der sagde, at den ANDEN fane var forældet) og flyttede
        // fanens tidsstempel frem. Næste gem i den forældede fane skrev så
        // den anden fanes rettelse væk uden en lyd.
        it('et omdøb i en forældet fane gemmer ikke advarslen væk til næste gem', () => {
            const warnings = [];
            window.notifyError = (m) => warnings.push(m);
            const file = createSaved('Navn\nAnna\nBo\n');
            const mine = classStore.getClass(file, { track: true });
            const data = structuredClone(mine.content.data);
            otherTabRenames(file, 'Annika');

            // Omdøbet sker senere end oprettelsen. Ellers kan dets stempel
            // falde i samme millisekund som det, fanen kender.
            vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5000 });
            try {
                expect(classStore.renameClass(file, '3x').success).toBe(true);
            } finally {
                vi.useRealTimers();
            }
            expect(warnings).toEqual([]);
            expect(stored(file).content.data[0].Navn).toBe('Annika');

            data[1].Navn = 'Bodil';
            classStore.updateClass(file, { data: data, rules: mine.content.rules, id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
            expect(warnings.join(' ')).toContain('også åben i en anden fane');
            expect(stored(file).name).toBe('3x');
        });

        it('et omdøb i en fane, der kender den nyeste udgave, giver ingen advarsel bagefter', () => {
            const warnings = [];
            window.notifyError = (m) => warnings.push(m);
            const file = createSaved('Navn\nAnna\nBo\n');
            const mine = classStore.getClass(file, { track: true });
            const data = structuredClone(mine.content.data);

            classStore.renameClass(file, '3x');
            data[1].Navn = 'Bodil';
            classStore.updateClass(file, { data: data, rules: mine.content.rules, id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
            expect(warnings).toEqual([]);
            expect(stored(file).content.data[1].Navn).toBe('Bodil');
        });

        it('efter et gem er DET den udgave, fanen kender — fortryd tilbage gemmes', () => {
            const file = createSaved('Navn\nAnna\n');
            const mine = classStore.getClass(file, { track: true });
            const data = structuredClone(mine.content.data);

            data[0].Navn = 'Anne';
            classStore.updateClass(file, { data: data, rules: mine.content.rules, id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
            expect(stored(file).content.data[0].Navn).toBe('Anne');

            // Ctrl+Z: tilbage til den udgave, fanen åbnede med. Det ER en ændring.
            data[0].Navn = 'Anna';
            classStore.updateClass(file, { data: data, rules: mine.content.rules, id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
            expect(stored(file).content.data[0].Navn).toBe('Anna');
        });
    });

    it('en klasse oprettet i den anden fane overlever et gem i denne fane', () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file3a = classStore.getClasses()[0].filename;

        // Denne fane har læst listen og holder den i cachen.
        expect(classStore.getClasses()).toHaveLength(1);

        // Den anden fane opretter "3b". Den deler localStorage, men ikke
        // cachen — her simuleret ved at skrive udenom classStore.
        const classList = JSON.parse(localStorage.getItem('grupdk_classes'));
        classList.push({
            filename: '3b.csv', name: '3b', last_modified: new Date().toISOString(),
            content: { columns: ['Navn'], data: [{ Navn: 'Bo' }], rules: [], id_column: 'Navn' },
        });
        localStorage.setItem('grupdk_classes', JSON.stringify(classList));

        // Denne fane gemmer sin egen klasse — hele listen skrives ud på én
        // gang. Læses udgangspunktet fra den forældede cache, forsvinder 3b.
        classStore.updateClass(file3a, { data: [{ Navn: 'Anna' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [] });

        const after = JSON.parse(localStorage.getItem('grupdk_classes')).map(c => c.filename);
        expect(after).toContain('3b.csv');
        expect(after).toContain(file3a);
    });

    // Den modsatte vej af testen ovenfor: dér måtte et gem ikke SLETTE den
    // anden fanes klasse — her må det ikke GENSKABE en, hun har slettet.
    it('en klasse slettet i den anden fane bliver ikke skrevet tilbage', () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        classStore.getClass(file);   // denne fane har klassen åben

        // Den anden fane sletter klassen.
        localStorage.setItem('grupdk_classes', JSON.stringify([]));
        classStore._invalidateClassesCache();

        // …og denne fane gemmer sin ugemte udgave (et tastetryk, eller
        // flushPendingWrites() når fanen lukkes).
        const res = classStore.updateClass(file, { data: [{ Navn: 'Anna' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(res.error).toBeTruthy();
        expect(JSON.parse(localStorage.getItem('grupdk_classes'))).toHaveLength(0);
    });

    it('læreren får det at vide — én gang, ikke ved hvert tastetryk', () => {
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        classStore.getClass(file);
        localStorage.setItem('grupdk_classes', JSON.stringify([]));
        classStore._invalidateClassesCache();

        classStore.updateClass(file, { data: [{ Navn: 'Anna' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        classStore.updateClass(file, { data: [{ Navn: 'Anna B' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        classStore.updateClass(file, { data: [{ Navn: 'Anna C' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('slettet i en anden fane');
    });

    // Værnet må ikke ramme den ene vej, hvor en klasse der ikke findes,
    // SKAL kunne skrives: backuppen er lærerens sidste udvej.
    it('en gendannelse fra backup opretter stadig klassen', () => {
        const res = classStore.updateClass('3a.csv', { data: [{ Navn: 'Anna' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} }, { allowCreate: true });

        expect(res.success).toBe(true);
        expect(JSON.parse(localStorage.getItem('grupdk_classes'))).toHaveLength(1);
    });
});

describe('historik — udrensning efterlader ikke tunge payloads', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
        window.notifyError = () => {};
    });

    it('en session ældre end 90 dage får også sin payload slettet', () => {
        const old = new Date();
        old.setDate(old.getDate() - 200);

        storage.saveSessionPayload({ id: 'gl', name: 'Gammel', groups: [] });
        storage.saveSessionPayload({ id: 'ny', name: 'Ny', groups: [] });
        storage.saveHistory([
            { id: 'gl', date: old.toISOString(), name: 'Gammel' },
            { id: 'ny', date: new Date().toISOString(), name: 'Ny' },
        ]);

        expect(storage.getHistory().map(e => e.id)).toEqual(['ny']);
        // Payloaden er det tunge — den lå før tilbage usynligt og fyldte.
        expect(storage.loadSessionPayload('gl')).toBeNull();
        expect(storage.loadSessionPayload('ny')).toBeTruthy();
    });

    it('en ulæselig dato tæller ikke som "for gammel"', () => {
        storage.saveSessionPayload({ id: 'x', name: 'Skæv', groups: [] });
        storage.saveHistory([{ id: 'x', date: 'ikke-en-dato', name: 'Skæv' }]);

        expect(storage.getHistory().map(e => e.id)).toEqual(['x']);
        expect(storage.loadSessionPayload('x')).toBeTruthy();
    });
});

describe('historik — en session, som en anden klasse også har', () => {
    // Flytningen fra de gamle nøglenavne kan give en kopi ("3a (kopi)") de
    // samme session-id'er som originalen. Payloaden er én nøgle for begge.
    const now = () => new Date().toISOString();
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a_kopi.csv', name: '3a (kopi)', data: [], columns: ['Navn'] };
        window.notifyError = () => {};
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ id: 'delt', date: now(), name: 'Mandag' }]));
        localStorage.setItem('grupdk_history_3a_kopi.csv', JSON.stringify([
            { id: 'delt', date: now(), name: 'Mandag' },
            { id: 'egen', date: now(), name: 'Tirsdag' },
        ]));
        localStorage.setItem('grupdk_session_delt',
            JSON.stringify({ id: 'delt', name: 'Mandag', type: 'STANDARD_ONLY', groups: [{ name: 'Gruppe 1', members: [] }] }));
        localStorage.setItem('grupdk_session_egen',
            JSON.stringify({ id: 'egen', name: 'Tirsdag', type: 'STANDARD_ONLY', groups: [{ name: 'Gruppe 1', members: [] }] }));
    });

    it('slettes den i kopien, kan originalen stadig hente den', async () => {
        const history = await import('./history.js');
        expect(history.deleteSession('delt')).toBe(true);

        expect(storage.getHistory().map(e => e.id)).toEqual(['egen']);
        expect(localStorage.getItem('grupdk_session_delt')).toBeTruthy();
        // En session, kun kopien havde, ryddes som før.
        expect(history.deleteSession('egen')).toBe(true);
        expect(localStorage.getItem('grupdk_session_egen')).toBeNull();
    });

    it('kan en anden klasses liste ikke læses, bliver payloaden liggende', async () => {
        localStorage.setItem('grupdk_history_3a.csv', '{ødelagt');
        const history = await import('./history.js');
        expect(history.deleteSession('egen')).toBe(true);
        expect(localStorage.getItem('grupdk_session_egen')).toBeTruthy();
    });

    // Gyldig JSON, men ikke en liste (fx en håndrettet backup): vi ved heller
    // ikke, hvad den nævner. Mutationstesten i 473. gennemsyn viste, at ingen
    // test holdt øje med den gren.
    it('er en anden klasses liste ikke en liste, bliver payloaden også liggende', async () => {
        localStorage.setItem('grupdk_history_3a.csv', '{"delt":true}');
        const history = await import('./history.js');
        expect(history.deleteSession('egen')).toBe(true);
        expect(localStorage.getItem('grupdk_session_egen')).toBeTruthy();
    });

    it('lugen ud i kopien (over 50) tager ikke originalens session med', () => {
        const old = new Date(Date.now() - 86400000).toISOString();
        const list = [{ id: 'delt', date: old, name: 'Mandag' }];
        for (let i = 0; i < 50; i++) list.push({ id: `n${i}`, date: now(), name: `Ny ${i}` });

        expect(storage.saveHistory(list)).toBe(true);
        expect(storage.getHistory().some(e => e.id === 'delt')).toBe(false);
        expect(localStorage.getItem('grupdk_session_delt')).toBeTruthy();
    });

    it('omdøbes den i kopien, beholder originalen sit navn', async () => {
        const history = await import('./history.js');
        expect(history.renameSession('delt', 'Kopiens navn')).toBe(true);
        expect(storage.getHistory().find(e => e.id === 'delt').name).toBe('Kopiens navn');
        expect(JSON.parse(localStorage.getItem('grupdk_session_delt')).name).toBe('Mandag');
        // Forhåndsvisningen i kopien viser kopiens navn (listens).
        expect(history.loadSessionForPreview('delt').name).toBe('Kopiens navn');
    });
});

describe('historik — omdøb en session, der er blevet for gammel', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
        window.notifyError = () => {};
    });
    afterEach(() => vi.restoreAllMocks());

    // Fanen har stået åben, mens sessionen passerede 90 dage. Omdøbningen
    // skriver listen, og udrensningen tager sessionen. Det skal siges, ikke
    // ligne et omdøb (354. gennemsyn).
    it('svarer expired, og sessionen er væk begge steder', async () => {
        const history = await import('./history.js');
        const old = new Date(Date.now() - 91 * 24 * 3600 * 1000).toISOString();
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([
            { id: 'gammel', date: old, name: 'Forår' },
            { id: 'ny', date: new Date().toISOString(), name: 'Mandag' },
        ]));
        localStorage.setItem('grupdk_session_gammel', JSON.stringify({ id: 'gammel', name: 'Forår', groups: [] }));
        expect(history.renameSession('gammel', 'Forår 2')).toBe('expired');
        expect(storage.getHistory().map(e => e.id)).toEqual(['ny']);
        expect(localStorage.getItem('grupdk_session_gammel')).toBeNull();
        // En session inden for de 90 dage omdøbes som altid.
        expect(history.renameSession('ny', 'Tirsdag')).toBe(true);
    });
});

describe('historik — afvist liste ved udrensning', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
        window.notifyError = () => {};
    });
    afterEach(() => vi.restoreAllMocks());

    it('afvises listen, bliver de sessioner, der skulle luges ud, i lageret', () => {
        const list = [];
        for (let i = 0; i < 50; i++) {
            list.push({ id: `s${i}`, date: new Date(Date.now() - (i + 1) * 60000).toISOString(), name: `S ${i}` });
            localStorage.setItem(`grupdk_session_s${i}`, JSON.stringify({ id: `s${i}`, groups: [] }));
        }
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify(list));

        const original = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (key === 'grupdk_history_3a.csv') { const err = new Error('fuld'); err.name = 'QuotaExceededError'; throw err; }
            return original(key, value);
        });
        expect(storage.saveHistory([...list, { id: 'ny', date: new Date().toISOString(), name: 'Ny' }])).toBe(false);
        vi.restoreAllMocks();

        // Den gamle liste står — og den ældste session i den kan stadig hentes.
        expect(storage.getHistory()).toHaveLength(50);
        expect(localStorage.getItem('grupdk_session_s49')).toBeTruthy();
    });
});

describe('advarsel om fyldt lagerplads', () => {
    beforeEach(() => localStorage.clear());

    it('tier når der er rigeligt plads', async () => {
        const { getStoragePressureWarning } = await import('./classStore.js');
        localStorage.setItem('lidt', 'x'.repeat(1000));
        expect(getStoragePressureWarning()).toBeNull();
    });

    // Browserne tæller grænsen i tegn, ikke bytes (målt 5/12 2026: ca.
    // 5.242.000 tegn i Chromium, Firefox og WebKit). 2,15 mio. tegn er 41 %.
    // Før advarede appen her med "82 % fuld".
    it('tier ved 41 % af de 5 Mi tegn, browserne rummer', async () => {
        const { getStoragePressureWarning } = await import('./classStore.js');
        localStorage.setItem('meget', 'x'.repeat(2_150_000));
        expect(getStoragePressureWarning()).toBeNull();
    });

    it('advarer med procent og en konkret handling over 80 %', async () => {
        const { getStoragePressureWarning } = await import('./classStore.js');
        // 4,3 mio. tegn er 82 % af 5 Mi tegn.
        localStorage.setItem('meget', 'x'.repeat(4_300_000));
        const warning = getStoragePressureWarning();
        expect(warning).toMatch(/82 % fuld \(4,1 af 5 MB\)/);
        expect(warning).toMatch(/backup/i);
        // Handlingen skal hedde noget, læreren kan finde (240): der er ingen
        // knap, der hedder "ryd historikken"; Historik-fanen sletter pr. session.
        expect(warning).toMatch(/gamle sessioner i Historik-fanen/);
        expect(warning).not.toMatch(/ryd historikken/i);
    });

    it('ingen besked om fuld lagerplads peger på "ryd historikken" (240)', async () => {
        // Teksterne står i .vue-filer, så de læses som tekst. Nyhederne må
        // gerne nævne den gamle formulering (de beskriver fortiden).
        const { readFileSync } = await import('node:fs');
        const files = [
            'src/js/modules/classStore.js',
            'src/components/views/RunHistoryMenu.vue',
            'src/components/views/ImportSection.vue',
            'src/components/views/HistoryTab.vue',
        ];
        for (const f of files) {
            expect(readFileSync(f, 'utf8'), f).not.toMatch(/ryd historikken/i);
        }
    });
});

// ── Gennemsyn 2026-08-25: persistens & lagerplads ──────────────────────────
// De fire ting nedenfor har det til fælles, at de kun viser sig når noget
// ANDET allerede er galt — fuld kvote, en ulæselig nøgle, to åbne faner. Det
// er præcis dér, hvor en tavs fejl bliver til et tabt sæt grupper.

describe('gem session — listen er det der tæller', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: [], locked: false }];
        state.storedMatrixGroups = [];
        state.displayColumn = 'Navn';
        window.notifyError = () => {};
    });
    afterEach(() => vi.restoreAllMocks());

    it('en session hvis liste-skrivning afvises, meldes ikke som gemt', async () => {
        const history = await import('./history.js');

        // Payloaden går igennem, listen gør ikke — det er rækkefølgen i
        // saveCurrentSession(), og netop dér lå kvitteringen og løj.
        const original = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (String(key).startsWith('grupdk_history_')) {
                const e = new Error('QuotaExceededError');
                e.name = 'QuotaExceededError';
                throw e;
            }
            original(key, value);
        });

        const res = history.saveCurrentSession('Onsdag', false);
        // Payloaden SKAL være nået frem — ellers tester vi trin 2, ikke trin 3.
        expect(localStorage.setItem).toHaveBeenCalledWith(
            expect.stringContaining('grupdk_session_'), expect.any(String));
        // null → SaveSessionModal springer sin "gemt i historikken!" over.
        expect(res).toBeNull();
    });

    it('payloaden efterlades ikke som spildplads, når listen fejlede', async () => {
        const history = await import('./history.js');
        const original = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (String(key).startsWith('grupdk_history_')) {
                const e = new Error('QuotaExceededError');
                e.name = 'QuotaExceededError';
                throw e;
            }
            original(key, value);
        });

        history.saveCurrentSession('Onsdag', false);
        vi.restoreAllMocks();

        // Ingen grupdk_session_-nøgle må stå tilbage: den er usynlig for
        // læreren og fylder netop den plads, der lige slap op.
        const leftBehind = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('grupdk_session_')) leftBehind.push(k);
        }
        expect(leftBehind).toEqual([]);
    });

    // 386. gennemsyn: session nummer 51 lugede den ældste ud uden et ord.
    // Kvitteringen sagde bare "gemt i historikken!".
    const fiftySessions = (date) => Array.from({ length: 50 }, (_, i) => ({
        id: `old${i}`,
        name: `Uge ${i + 1}`,
        type: 'STANDARD_ONLY',
        date: typeof date === 'function' ? date(i) : date,
    }));

    it('session nummer 51 siger, hvilken session der blev luget ud', async () => {
        const history = await import('./history.js');
        // Den ældste er "Uge 1" (i = 0), de andre er nyere.
        const list = fiftySessions(i => new Date(Date.now() - (50 - i) * 3600 * 1000).toISOString());
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify(list));
        list.forEach(e => storage.saveSessionPayload({ ...e, groups: [] }));

        const res = history.saveCurrentSession('Onsdag', false);
        expect(res).toBeTruthy();
        expect(res.prunedNames).toEqual(['Uge 1']);
        expect(storage.getHistory().map(e => e.name)).not.toContain('Uge 1');
        expect(storage.loadSessionPayload('old0')).toBeNull();
    });

    it('et almindeligt gem siger ikke, at noget er luget ud', async () => {
        const history = await import('./history.js');
        const res = history.saveCurrentSession('Onsdag', false);
        expect(res.prunedNames).toEqual([]);
    });

    it('lugede udrensningen den NYE session ud, meldes den ikke som gemt', async () => {
        // En ulæselig dato tæller som nyeste (pruneHistoryMeta). Med 50 af
        // dem er den nye session den ældste og ryger selv ud.
        const history = await import('./history.js');
        const errors = [];
        window.notifyError = (msg) => errors.push(msg);
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify(fiftySessions('ikke en dato')));

        const res = history.saveCurrentSession('Onsdag', false);
        expect(res).toBeNull();
        expect(errors).toHaveLength(1);
        // Listen er urørt, og ingen payload står tilbage for den nye.
        expect(storage.getHistory()).toHaveLength(50);
        expect(storage.getHistory().map(e => e.name)).not.toContain('Onsdag');
        const payloads = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('grupdk_session_')) payloads.push(k);
        }
        expect(payloads).toEqual([]);
    });
});

describe('oprydning i gemte sessioner', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
        window.notifyError = () => {};
    });

    it('en ulæselig historik-liste får ikke sessionerne slettet', () => {
        storage.saveSessionPayload({ id: 's1', name: 'Mandag', groups: [] });
        storage.saveSessionPayload({ id: 's2', name: 'Tirsdag', groups: [] });
        localStorage.setItem('grupdk_history_3a.csv', '{ikke gyldig json');

        storage.cleanupOrphanedPayloads();

        // En payload-nøgle siger ikke selv hvilken klasse den hører til. Kan
        // listen ikke læses, ved vi ikke hvad den kendte — og før slettede
        // oprydningen så HELE klassens historik, automatisk ved opstart.
        expect(storage.loadSessionPayload('s1')).toBeTruthy();
        expect(storage.loadSessionPayload('s2')).toBeTruthy();
    });

    it('en forældreløs payload ryddes stadig, når listerne kan læses', () => {
        storage.saveSessionPayload({ id: 'spoegelse', name: 'Ingen kender mig', groups: [] });
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([]));

        expect(storage.cleanupOrphanedPayloads()).toBe(1);
        expect(storage.loadSessionPayload('spoegelse')).toBeNull();
    });

    it('en liste-linje uden payload fjernes, så den ikke bliver en blindgyde', () => {
        storage.saveSessionPayload({ id: 'lever', name: 'Mandag', groups: [] });
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([
            { id: 'lever', date: new Date().toISOString(), name: 'Mandag' },
            { id: 'doed', date: new Date().toISOString(), name: 'Tirsdag' },
        ]));

        storage.cleanupOrphanedPayloads();

        // "doed" ville ellers stå i Historik-fanen og svare
        // "Kunne ikke hente session data!" hver eneste gang.
        expect(storage.getHistory().map(e => e.id)).toEqual(['lever']);
    });

    // 494. gennemsyn (mutationstest): de tre næste var ikke prøvet.
    it('en historik, der er gyldig JSON, men ikke en liste, får heller ikke sessionerne slettet', () => {
        storage.saveSessionPayload({ id: 's1', name: 'Mandag', groups: [] });
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify({ id: 's1' }));

        expect(storage.cleanupOrphanedPayloads()).toBe(0);
        expect(storage.loadSessionPayload('s1')).toBeTruthy();
    });

    it('en linje helt uden id bliver stående', () => {
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ name: 'Uden id' }]));

        storage.cleanupOrphanedPayloads();

        expect(storage.getHistory()).toEqual([{ name: 'Uden id' }]);
    });

    it('en ulæselig liste i én klasse stopper ikke fjernelsen af døde linjer i en anden', () => {
        localStorage.setItem('grupdk_history_2b.csv', '{ødelagt');
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([
            { id: 'doed', date: new Date().toISOString(), name: 'Tirsdag' },
        ]));

        storage.cleanupOrphanedPayloads();

        expect(storage.getHistory()).toEqual([]);
        expect(localStorage.getItem('grupdk_history_2b.csv')).toBe('{ødelagt');
    });
});

describe('grupperne — to faner', () => {
    // Advarslen huskes pr. FILNAVN og pr. fane (modulet lever hele testfilen
    // igennem, som en rigtig fane gør). Hver test skal derfor have sin egen
    // klasse — ellers ville test to og tre bestå, fordi test ét allerede har
    // brugt beskeden op, og de ville bestå med værnet fjernet.
    beforeEach(() => {
        localStorage.clear();
        window.notifyError = () => {};
    });

    /** Sæt den klasse, fanen står i. */
    function openClass(filename) {
        state.currentClass = { filename, name: filename.replace('.csv', ''), data: [], columns: ['Navn'] };
    }

    /** Hændelsen browseren sender til alle ANDRE faner. */
    function fromOtherTab(key, newValue) {
        window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    }

    it('en kørsel i den anden fane siges højt — én gang', () => {
        openClass('fane-1a.csv');
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        fromOtherTab('grupdk_groups_fane-1a.csv', JSON.stringify({ standard: [], matrix: null }));
        fromOtherTab('grupdk_groups_fane-1a.csv', JSON.stringify({ standard: [], matrix: null }));

        // Grupper skrives ved hvert træk, hvert emne og hver lås. Én besked
        // pr. fordeling (elever og låse) — ellers dækker de skærmen og bliver klikket væk.
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('ændret i en anden fane');
    });

    // Før huskede fanen bare "sagt til om denne klasse" — til læreren trykkede
    // "Hent de nye grupper". Lukkede hun beskeden med krydset, var den brugt
    // op: en NY kørsel i den anden fane gav ingen besked, og et træk her skrev
    // den væk uden en lyd.
    it('en ny kørsel i den anden fane siges højt igen, selv om den første besked blev lukket', () => {
        openClass('fane-6a.csv');
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = null;
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        const first = JSON.stringify({ standard: [{ name: 'Gruppe 1', members: ['r2', 'r1'] }], matrix: null });
        fromOtherTab('grupdk_groups_fane-6a.csv', first);
        // Samme fordeling igen (den anden fane gemmer et emne eller en lås): ingen ny besked
        fromOtherTab('grupdk_groups_fane-6a.csv', first);
        expect(warnings).toHaveLength(1);

        // Den anden fane danner grupper én gang til
        fromOtherTab('grupdk_groups_fane-6a.csv',
            JSON.stringify({ standard: [{ name: 'Gruppe 1', members: ['r1'] }, { name: 'Gruppe 2', members: ['r2'] }], matrix: null }));
        expect(warnings).toHaveLength(2);
    });

    it('har fanen selv gemt sine grupper siden, siges den samme fordeling højt igen', () => {
        openClass('fane-7a.csv');
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = null;
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        const theirs = JSON.stringify({ standard: [{ name: 'Gruppe 1', members: ['r2', 'r1'] }], matrix: null });
        fromOtherTab('grupdk_groups_fane-7a.csv', theirs);
        // Læreren flytter alligevel her: fanens egne grupper står i lageret igen
        storage.saveGroupsToStorage();
        // Den anden fane gemmer sin fordeling igen (fx en lås): den er væk igen, hvis hun flytter
        fromOtherTab('grupdk_groups_fane-7a.csv', theirs);
        expect(warnings).toHaveLength(2);
    });

    it('går den anden fane tilbage til de viste grupper og så frem igen, siges det højt igen', () => {
        openClass('fane-8a.csv');
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = null;
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        const run1 = JSON.stringify({ standard: [{ name: 'Gruppe 1', members: ['r2', 'r1'] }], matrix: null });
        fromOtherTab('grupdk_groups_fane-8a.csv', run1);
        // Den anden fane henter de grupper frem, denne fane viser (fx fra kørselsmenuen) …
        fromOtherTab('grupdk_groups_fane-8a.csv', JSON.stringify({ standard: state.storedStandardGroups, matrix: null }));
        // … og så kørsel 1 igen: et træk her ville skrive den væk
        fromOtherTab('grupdk_groups_fane-8a.csv', run1);
        expect(warnings).toHaveLength(2);
    });

    // Tilbage-knappen: siden kommer frem fra browserens hurtig-cache og har
    // ikke fået de storage-hændelser, der kom, mens den lå dér. main.js kalder
    // rememberStorageAtHide() på `pagehide` og checkStorageAfterRestore() på
    // `pageshow` — her kaldes de direkte med samme slags hændelse.
    function pageshow(persisted) {
        const ev = new Event('pageshow');
        Object.defineProperty(ev, 'persisted', { value: persisted });
        return ev;
    }

    it('en kørsel i en anden fane, mens siden lå i hurtig-cachen, siges højt ved Tilbage', () => {
        openClass('fane-9a.csv');
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = null;
        storage.saveGroupsToStorage();
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        storage.rememberStorageAtHide();
        // Den anden fane danner grupper — ingen hændelse når hertil
        localStorage.setItem('grupdk_groups_fane-9a.csv',
            JSON.stringify({ standard: [{ name: 'Gruppe 1', members: ['r1'] }, { name: 'Gruppe 2', members: ['r2'] }], matrix: null }));
        storage.checkStorageAfterRestore(pageshow(true));

        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('ændret i en anden fane');
    });

    it('ingen falsk besked ved Tilbage, når fanens eget gem fejlede (fuldt lager)', () => {
        openClass('fane-10a.csv');
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = null;
        storage.saveGroupsToStorage();
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        // Læreren flytter en elev, men lageret er fuldt: skærm og lager er nu forskellige
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1'] }, { name: 'Gruppe 2', members: ['r2'] }];
        const spy = blockWrites();
        storage.saveGroupsToStorage();
        spy.mockRestore();

        // (Det fejlede gem siger selv til om det fulde lager — den besked er ikke den, vi tæller.)
        storage.rememberStorageAtHide();
        storage.checkStorageAfterRestore(pageshow(true));
        expect(warnings.filter(m => m.includes('anden fane'))).toHaveLength(0);
    });

    it('en almindelig indlæsning (ikke fra hurtig-cachen) gør intet', () => {
        openClass('fane-11a.csv');
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = null;
        storage.saveGroupsToStorage();
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);

        storage.rememberStorageAtHide();
        localStorage.setItem('grupdk_groups_fane-11a.csv', JSON.stringify({ standard: [], matrix: null }));
        storage.checkStorageAfterRestore(pageshow(false));
        expect(warnings).toHaveLength(0);
    });

    it('klasselisten læses forfra ved Tilbage — en klasse oprettet i en anden fane imens er med', () => {
        classStore._invalidateClassesCache();
        expect(classStore.getClasses()).toEqual([]);
        storage.rememberStorageAtHide();
        localStorage.setItem('grupdk_classes', JSON.stringify([{ filename: 'ny.csv', name: 'Ny' }]));
        storage.checkStorageAfterRestore(pageshow(true));
        expect(classStore.getClasses().map(c => c.filename)).toEqual(['ny.csv']);
    });

    it('en anden klasses grupper rører os ikke', () => {
        openClass('fane-2a.csv');
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);
        fromOtherTab('grupdk_groups_fane-2b.csv', JSON.stringify({ standard: [], matrix: null }));
        expect(warnings).toHaveLength(0);
    });

    it('en SLETTET nøgle siger ikke noget — klasse-sletningen har sin egen besked', () => {
        openClass('fane-3a.csv');
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);
        fromOtherTab('grupdk_groups_fane-3a.csv', null);
        expect(warnings).toHaveLength(0);
    });

    // "Hent de nye grupper" afløste rådet "Genindlæs siden". Alt, der kun
    // lever i hukommelsen og beskriver grupperne på skærmen, skal se ud, som en
    // genindlæsning ville give — ellers lyver det om de hentede grupper.
    it('"Hent de nye grupper" rydder det, der beskrev fanens egne grupper', () => {
        openClass('fane-4a.csv');
        // Grupperne peger på elever, klassen har. Ellers henter knappen dem
        // ikke: så er klassen selv ændret i den anden fane (267. gennemsyn).
        state.currentClass.data = ['r1', 'r2', 'r3', 'r4'].map(id => ({ Navn: id, _rowId: id }));
        const mine = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }, { name: 'Gruppe 2', members: ['r3', 'r4'] }];
        const theirs = [{ name: 'Gruppe 1', members: ['r1', 'r3'] }, { name: 'Gruppe 2', members: ['r2', 'r4'] }];
        const theirMatrix = [{ name: 'Matrix 1', members: ['r1', 'r2'] }];
        state.storedStandardGroups = mine;
        state.storedMatrixGroups = null;
        state._runHistory.length = 0;
        state.matrixSourceFingerprint = 'fanens-egne-stamgrupper';
        state._lastGeneratedFingerprint = 'fanens-egen-kørsel';
        state._lastRunInputs = { rules: [] };
        state.lastRecording = { standard: { runs: [] }, matrix: null };
        state.lastRecordingFingerprint = { standard: 'x', matrix: null };
        state.replay = { recording: { runs: [] }, runIndex: 0, frameIndex: 0, playing: true };
        state.previewRunIndex = 0;

        const value = JSON.stringify({ standard: theirs, matrix: theirMatrix, matrixStale: false });
        localStorage.setItem('grupdk_groups_fane-4a.csv', value);
        let action = null;
        window.notifyError = (m, a) => { action = a; };
        fromOtherTab('grupdk_groups_fane-4a.csv', value);
        expect(action?.label).toBe('Hent de nye grupper');

        const ok = [];
        window.notifySuccess = (m) => ok.push(m);
        action.run();

        expect(ok).toHaveLength(1);
        expect(state.storedStandardGroups.map(g => g.members)).toEqual(theirs.map(g => g.members));
        expect(state.storedMatrixGroups.map(g => g.members)).toEqual(theirMatrix.map(g => g.members));
        // Fanens egne grupper kan hentes tilbage fra kørselsmenuen
        expect(state._runHistory[0].standard.map(g => g.members)).toEqual(mine.map(g => g.members));
        // Den anden fanes matrix hører til DENS stamgrupper: intet aftryk = ingen falsk drift-advarsel
        expect(state.matrixSourceFingerprint).toBeNull();
        expect(state._lastGeneratedFingerprint).toBeNull();
        expect(state._lastRunInputs).toBeNull();
        expect(state.lastRecording).toEqual({ standard: null, matrix: null });
        expect(state.lastRecordingFingerprint).toEqual({ standard: null, matrix: null });
        expect(state.replay).toBeNull();
        expect(state.previewRunIndex).toBeNull();
    });

    it('"Hent de nye grupper" efter en flytning her siger, at der intet nyt er', () => {
        openClass('fane-5a.csv');
        const mine = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedStandardGroups = mine;
        state.storedMatrixGroups = null;
        let action = null;
        window.notifyError = (m, a) => { action = a; };
        fromOtherTab('grupdk_groups_fane-5a.csv', JSON.stringify({ standard: [{ name: 'Gruppe 1', members: ['r2', 'r1'] }], matrix: null }));
        // Læreren flytter alligevel en elev her: fanens egne grupper gemmes ovenpå
        localStorage.setItem('grupdk_groups_fane-5a.csv', JSON.stringify({ standard: mine, matrix: null }));

        const ok = [];
        const info = [];
        window.notifySuccess = (m) => ok.push(m);
        window.notifyInfo = (m) => info.push(m);
        expect(action.run()).toBe(false);
        expect(ok).toHaveLength(0);
        expect(info[0]).toContain('ingen nyere grupper');
        expect(state.storedStandardGroups.map(g => g.members)).toEqual([['r1', 'r2']]);
    });

    // 269. gennemsyn (8/12 2026): en lås er en del af det, der gemmes. Låste
    // læreren en gruppe i den anden fane uden at flytte nogen, sagde denne fane
    // intet, og næste lås eller emne her skrev låsen væk uden en lyd.
    it('en lås i den anden fane siges højt, også når eleverne står de samme steder', () => {
        openClass('fane-8a.csv');
        state.currentClass.data = ['r1', 'r2', 'r3', 'r4'].map(id => ({ Navn: id, _rowId: id }));
        state.storedStandardGroups = [
            { name: 'Gruppe 1', members: ['r1', 'r2'], locked: false },
            { name: 'Gruppe 2', members: ['r3', 'r4'] },
        ];
        state.storedMatrixGroups = null;
        let action = null;
        const warnings = [];
        window.notifyError = (m, a) => { warnings.push(m); action = a; };

        const theirs = JSON.stringify({ standard: [
            { name: 'Gruppe 1', members: ['r1', 'r2'], locked: false },
            { name: 'Gruppe 2', members: ['r3', 'r4'], locked: true },
        ], matrix: null, matrixStale: false });
        localStorage.setItem('grupdk_groups_fane-8a.csv', theirs);
        fromOtherTab('grupdk_groups_fane-8a.csv', theirs);
        expect(warnings).toHaveLength(1);
        expect(storage.foreignGroupsWaiting()).toBe(true);

        // Knappen henter låsen ind, i stedet for at sige "ingen nyere grupper"
        window.notifySuccess = () => {};
        window.notifyInfo = () => {};
        expect(action.run()).toBe(true);
        expect(state.storedStandardGroups.map(g => g.locked === true)).toEqual([false, true]);
    });

    it('false og en manglende lås er det samme: ingen falsk besked', () => {
        openClass('fane-9a.csv');
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r1', 'r2'] }];
        state.storedMatrixGroups = null;
        const warnings = [];
        window.notifyError = (m) => warnings.push(m);
        fromOtherTab('grupdk_groups_fane-9a.csv',
            JSON.stringify({ standard: [{ name: 'Gruppe 1', members: ['r1', 'r2'], locked: false }], matrix: null }));
        expect(warnings).toHaveLength(0);
    });
});

describe('oprydning efter en slettet klasse', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
        window.notifyError = () => {};
    });

    /** Læg det fulde nøglesæt for en klasse ned i lageret. */
    function classData(filename) {
        localStorage.setItem(`grupdk_groups_${filename}`,
            JSON.stringify({ standard: [{ name: 'Gruppe 1', members: [{ name: 'Anna' }] }], matrix: null }));
        localStorage.setItem(`grupdk_topics_${filename}`, JSON.stringify({ 'S_Gruppe 1': 'Liberalisme' }));
        localStorage.setItem(`grupdk_history_${filename}`,
            JSON.stringify([{ id: `s-${filename}`, date: new Date().toISOString(), name: 'Mandag' }]));
        localStorage.setItem(`grupdk_session_s-${filename}`, JSON.stringify({ id: `s-${filename}`, groups: [] }));
    }

    it('grupper, emner og sessioner fra en klasse der ikke findes, ryddes ved opstart', () => {
        localStorage.setItem('grupdk_classes', JSON.stringify([
            { filename: '3a.csv', name: '3a', content: {} },
        ]));
        classData('3a.csv');
        classData('slettet.csv');   // efterladt af den anden fane

        expect(storage.cleanupOrphanedClassData()).toBe(1);

        // Elevnavnene fra den slettede klasse er væk …
        expect(localStorage.getItem('grupdk_groups_slettet.csv')).toBeNull();
        expect(localStorage.getItem('grupdk_topics_slettet.csv')).toBeNull();
        expect(localStorage.getItem('grupdk_history_slettet.csv')).toBeNull();
        expect(localStorage.getItem('grupdk_session_s-slettet.csv')).toBeNull();
        // … og den klasse der stadig findes, er urørt.
        expect(localStorage.getItem('grupdk_groups_3a.csv')).toBeTruthy();
        expect(localStorage.getItem('grupdk_session_s-3a.csv')).toBeTruthy();
    });

    it('en ulæselig klasseliste rydder ingenting', () => {
        localStorage.setItem('grupdk_classes', '{ikke gyldig json');
        classData('3a.csv');

        expect(storage.cleanupOrphanedClassData()).toBe(0);
        expect(localStorage.getItem('grupdk_groups_3a.csv')).toBeTruthy();
    });

    it('en session, en anden klasses historik også nævner, bliver liggende', () => {
        // Flytningen fra de gamle nøglenavne kan give en kopi ("3a (kopi)")
        // de samme session-id'er som originalen.
        const now = new Date().toISOString();
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ id: 'delt', date: now }]));
        localStorage.setItem('grupdk_history_3a_kopi.csv',
            JSON.stringify([{ id: 'delt', date: now }, { id: 'egen', date: now }]));
        localStorage.setItem('grupdk_session_delt', JSON.stringify({ id: 'delt', groups: [] }));
        localStorage.setItem('grupdk_session_egen', JSON.stringify({ id: 'egen', groups: [] }));

        storage.cleanupClassStorage('3a_kopi.csv');

        expect(localStorage.getItem('grupdk_session_delt')).toBeTruthy();
        expect(localStorage.getItem('grupdk_session_egen')).toBeNull();
        expect(localStorage.getItem('grupdk_history_3a_kopi.csv')).toBeNull();
    });

    it('kan en anden klasses historik ikke læses, slettes ingen sessioner', () => {
        const now = new Date().toISOString();
        localStorage.setItem('grupdk_history_3a.csv', '{ødelagt');
        localStorage.setItem('grupdk_history_slettet.csv', JSON.stringify([{ id: 'x', date: now }]));
        localStorage.setItem('grupdk_session_x', JSON.stringify({ id: 'x', groups: [] }));

        storage.cleanupClassStorage('slettet.csv');

        expect(localStorage.getItem('grupdk_session_x')).toBeTruthy();
        expect(localStorage.getItem('grupdk_history_slettet.csv')).toBeNull();
    });

    it('en klasseliste der slet ikke findes, rydder ingenting', () => {
        // Listen er væk, klassernes data er der endnu. Det er dét tilfælde,
        // hvor appen beder læreren om IKKE at lukke fanen — grupperne og
        // historikken er det eneste, der er tilbage.
        classData('3a.csv');

        expect(storage.cleanupOrphanedClassData()).toBe(0);
        expect(localStorage.getItem('grupdk_history_3a.csv')).toBeTruthy();
    });
});

describe('emnekortet — to faner', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [], columns: ['Navn'] };
        window.notifyError = () => {};
    });

    it('et emne skrevet i den anden fane overlever et emne-gem i denne fane', () => {
        storage.saveTopic('Gruppe 1', 'Liberalisme', 'S_');

        // Fane B skriver direkte i lageret og fyrer det storage-event,
        // browseren sender til alle ANDRE faner.
        const key = 'grupdk_topics_3a.csv';
        const fromTabB = { 'S_Gruppe 1': 'Liberalisme', 'S_Gruppe 2': 'Socialisme' };
        localStorage.setItem(key, JSON.stringify(fromTabB));
        window.dispatchEvent(new StorageEvent('storage', { key }));

        // Denne fane retter nu sit EGET emne. saveTopic læser hele kortet og
        // skriver det hele tilbage — uden invalideringen af cachen ville den
        // sende det forældede kort af sted og slette fane B's emne.
        storage.saveTopic('Gruppe 1', 'Konservatisme', 'S_');

        expect(storage.getTopic('Gruppe 2', 'S_')).toBe('Socialisme');
        expect(storage.getTopic('Gruppe 1', 'S_')).toBe('Konservatisme');
    });
});

describe('gendan session — en gendannelse der ikke blev gemt', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = {
            filename: '3a.csv', name: '3a', columns: ['Navn'],
            data: [{ Navn: 'Anna', _rowId: 'r1' }, { Navn: 'Bo', _rowId: 'r2' }],
        };
        state.storedStandardGroups = [];
        state.storedMatrixGroups = null;
        state.displayColumn = 'Navn';
    });
    afterEach(() => vi.restoreAllMocks());

    it('siger fra, når grupperne ikke kunne skrives til lageret', async () => {
        const history = await import('./history.js');
        storage.saveSessionPayload({
            id: 's1', name: 'Mandag', date: new Date().toISOString(),
            type: 'STANDARD_ONLY',
            groups: [{ name: 'Gruppe 1', members: [{ id: 'r1', name: 'Anna' }], topic: '' }],
            matrixGroups: [],
        });

        const messages = [];
        window.notifyError = (m) => messages.push(m);
        const original = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (String(key).startsWith('grupdk_groups_')) {
                const e = new Error('QuotaExceededError');
                e.name = 'QuotaExceededError';
                throw e;
            }
            original(key, value);
        });

        history.restoreSession('s1');

        // Grupperne står på skærmen …
        expect(state.storedStandardGroups.length).toBe(1);
        // … men de ligger ikke i lageret, og det SKAL siges om SESSIONEN.
        // Den generelle "lagerplads er fuld"-besked fra safeStorageSet er
        // ikke nok: den fortæller ikke læreren, at grupperne på skærmen er
        // væk ved næste genindlæsning.
        expect(messages.join(' ')).toMatch(/genindlæser siden/i);
        // … og kun den. Den almene besked stod før ved siden af (238).
        expect(messages).toHaveLength(1);
    });
});

// (238): de kaldere, der selv siger, hvad der er tabt, beder safeStorageSet
// om at tie. Alle andre får stadig den almene besked.
describe('safeStorageSet med quiet', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
    });
    afterEach(() => vi.restoreAllMocks());

    it('uden quiet: den almene besked; med quiet: ingen besked, men stadig false', async () => {
        const { safeStorageSet } = await import('./classStore.js');
        const messages = [];
        window.notifyError = (m) => messages.push(m);
        blockWrites();

        expect(safeStorageSet('grupdk_x', 'v')).toBe(false);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatch(/lagerplads er fuld, så det seneste kunne ikke gemmes/);

        expect(safeStorageSet('grupdk_x', 'v', { quiet: true })).toBe(false);
        expect(messages).toHaveLength(1);
    });

    it('saveGroupsToStorage sender quiet videre', () => {
        const messages = [];
        window.notifyError = (m) => messages.push(m);
        state.currentClass = { filename: 'q.csv' };
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: [] }];
        blockWrites();

        expect(storage.saveGroupsToStorage({ quiet: true })).toBe(false);
        expect(messages).toHaveLength(0);
        expect(storage.saveGroupsToStorage()).toBe(false);
        expect(messages).toHaveLength(1);
        state.currentClass = null;
    });
});

// Skjulte kolonner: læreren højreklikker en overskrift for at gemme en kolonne
// væk (Lectio-eksporter har let ti, hun er ligeglad med). Valget står i
// `hiddenColumns` på klassen, og `onHeaderContextMenu` gemmer med det samme —
// men feltet blev aldrig skrevet med, så kolonnerne var tilbage efter et
// reload. Se updateClass() i classStore.js.
describe('skjulte kolonner overlever et gem', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    it('en skjult kolonne står der stadig, når klassen læses ind igen', () => {
        classStore.updateClass('3a.csv', { data: [{ Navn: 'Anna', Klasse: '3a' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {}, hiddenColumns: ['Klasse'] }, { allowCreate: true });

        expect(classStore.getClass('3a.csv').content.hiddenColumns).toEqual(['Klasse']);
    });

    // Et gem fra en vej der ikke kender feltet, må ikke tørre det af —
    // samme værn som togetherGroups har.
    it('et gem uden feltet lader den skjulte kolonne stå', () => {
        classStore.updateClass('3a.csv', { data: [{ Navn: 'Anna', Klasse: '3a' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {}, hiddenColumns: ['Klasse'] }, { allowCreate: true });
        classStore.updateClass('3a.csv', { data: [{ Navn: 'Anna B', Klasse: '3a' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(classStore.getClass('3a.csv').content.hiddenColumns).toEqual(['Klasse']);
    });
});

// Kolonnelisten blev udledt af FØRSTE række alene (`Object.keys(data[0])`).
// Manglede den første elev en nøgle — en ældre klasse eller en håndredigeret
// backup — forsvandt kolonnen fra listen ved næste gem, mens cellerne lå
// usynligt tilbage i de andre rækker.
describe('kolonnelisten læses af alle rækker', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        classStore._seenModified.clear();
        classStore._deletedElsewhereWarned.clear();
        window.notifyError = () => {};
    });

    it('en kolonne, den første elev mangler, overlever et gem', () => {
        classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
        const file = classStore.getClasses()[0].filename;
        classStore.getClass(file);

        classStore.updateClass(file, { data: [{ Navn: 'Anna' }, { Navn: 'Bo', Karakter: '7' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(classStore.getClass(file).content.columns).toEqual(['Navn', 'Karakter']);
    });
});

describe('en ulæselig klasseliste skrives ikke væk', () => {
    const BROKEN = '[{"filename":"3a.csv","name":"3a" ØDELAGT';

    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        classStore._unreadableRaw = null;
        window.notifyError = () => {};
        localStorage.setItem('grupdk_classes', BROKEN);
        // Det eneste læsbare, der er tilbage af 3a.
        localStorage.setItem('grupdk_groups_3a.csv', JSON.stringify([{ name: 'Gruppe 1', members: ['r1'] }]));
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ id: 's1', name: 'Mandag' }]));
        localStorage.setItem('grupdk_session_s1', JSON.stringify({ id: 's1', groups: [] }));
    });
    afterEach(() => vi.restoreAllMocks());

    it('en ny klasse lægger de gamle bytes til side, før listen skrives', () => {
        expect(classStore.createClass('2b', 'Navn\nAnna\n', true).error).toBeUndefined();
        expect(localStorage.getItem('grupdk_unreadable_classes')).toBe(BROKEN);
        expect(classStore.getClasses().map(c => c.name)).toEqual(['2b']);
    });

    it('en gendannelse fra backup gør det samme (allowCreate)', () => {
        const res = classStore.updateClass('4c.csv', { data: [{ Navn: 'Bo', _rowId: 'r1' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} }, { allowCreate: true, name: '4c' });
        expect(res.success).toBe(true);
        expect(localStorage.getItem('grupdk_unreadable_classes')).toBe(BROKEN);
    });

    it('også en liste, der kan læses, men ikke er en liste', () => {
        localStorage.setItem('grupdk_classes', '{"3a.csv":{}}');
        classStore._invalidateClassesCache();
        classStore.createClass('2b', 'Navn\nAnna\n', true);
        expect(localStorage.getItem('grupdk_unreadable_classes')).toBe('{"3a.csv":{}}');
    });

    it('den første kopi bliver stående — en senere skrives ikke ovenpå', () => {
        localStorage.setItem('grupdk_unreadable_classes', 'den første');
        classStore.createClass('2b', 'Navn\nAnna\n', true);
        expect(localStorage.getItem('grupdk_unreadable_classes')).toBe('den første');
    });

    it('opstartens oprydning rører ikke de gamle klassers grupper og sessioner', () => {
        classStore.createClass('2b', 'Navn\nAnna\n', true);
        // Næste opstart: listen kan læses igen og kender kun 2b.
        expect(storage.cleanupOrphanedClassData()).toBe(0);
        // Payload-oprydningen går efter historik-listerne, ikke klasselisten:
        // s1 står i 3a's historik og er derfor ikke forældreløs.
        expect(storage.cleanupOrphanedPayloads()).toBe(0);
        expect(localStorage.getItem('grupdk_groups_3a.csv')).not.toBeNull();
        expect(localStorage.getItem('grupdk_history_3a.csv')).not.toBeNull();
        expect(localStorage.getItem('grupdk_session_s1')).not.toBeNull();
    });

    it('kan kopien ikke gemmes (fuldt lager), skrives listen heller ikke', () => {
        const real = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (key === 'grupdk_unreadable_classes') {
                const e = new Error('QuotaExceededError');
                e.name = 'QuotaExceededError';
                throw e;
            }
            return real(key, value);
        });
        expect(classStore.createClass('2b', 'Navn\nAnna\n', true).error).toBeTruthy();
        expect(localStorage.getItem('grupdk_classes')).toBe(BROKEN);
    });

    it('en læsbar liste lægges ikke til side', () => {
        localStorage.setItem('grupdk_classes', '[]');
        classStore._invalidateClassesCache();
        classStore.createClass('2b', 'Navn\nAnna\n', true);
        expect(localStorage.getItem('grupdk_unreadable_classes')).toBeNull();
    });
});

describe('gamle sessioner i klasser, der ikke bliver åbnet', () => {
    // GDPR-siden og privatlivspolitikken lover "højst 50 pr. klasse, og ingen
    // ældre end 90 dage". Før blev det kun holdt, når læreren gemte en ny
    // session i netop den klasse.
    const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString(); };
    const put = (key, value) => localStorage.setItem(key, JSON.stringify(value));
    const session = (id) => put(`grupdk_session_${id}`, { id, groups: [{ name: 'Gruppe 1', members: [{ name: 'Anna' }] }] });

    beforeEach(() => {
        localStorage.clear();
        state.currentClass = null;
        put('grupdk_classes', [{ filename: 'aug.csv', name: 'aug', content: {} }]);
    });

    it('en session over 90 dage forsvinder ved opstart — med sin payload', () => {
        put('grupdk_history_aug.csv', [
            { id: 'gl', date: daysAgo(120) },
            { id: 'ny', date: daysAgo(3) },
            { id: 'uden-dato' },
        ]);
        ['gl', 'ny', 'uden-dato'].forEach(session);

        expect(storage.pruneStaleHistories()).toBe(1);

        const ids = JSON.parse(localStorage.getItem('grupdk_history_aug.csv')).map(e => e.id);
        expect(ids).toEqual(['ny', 'uden-dato']);
        expect(localStorage.getItem('grupdk_session_gl')).toBeNull();
        expect(localStorage.getItem('grupdk_session_ny')).toBeTruthy();
    });

    it('højst 50 pr. klasse', () => {
        const list = Array.from({ length: 53 }, (_, i) => ({ id: `s${i}`, date: daysAgo(i) }));
        put('grupdk_history_aug.csv', list);
        list.forEach(e => session(e.id));

        expect(storage.pruneStaleHistories()).toBe(3);
        expect(JSON.parse(localStorage.getItem('grupdk_history_aug.csv'))).toHaveLength(50);
        expect(localStorage.getItem('grupdk_session_s52')).toBeNull();
        expect(localStorage.getItem('grupdk_session_s0')).toBeTruthy();
    });

    it('en payload, en anden klasse stadig bruger, bliver liggende', () => {
        put('grupdk_history_aug.csv', [{ id: 'delt', date: daysAgo(120) }]);
        put('grupdk_history_ny.csv', [{ id: 'delt', date: daysAgo(1) }]);
        session('delt');

        storage.pruneStaleHistories();

        expect(JSON.parse(localStorage.getItem('grupdk_history_aug.csv'))).toEqual([]);
        expect(localStorage.getItem('grupdk_session_delt')).toBeTruthy();
    });

    it('en ulæselig historik røres ikke, og så slettes ingen payloads', () => {
        localStorage.setItem('grupdk_history_ny.csv', '{ødelagt');
        put('grupdk_history_aug.csv', [{ id: 'gl', date: daysAgo(120) }]);
        session('gl');

        storage.pruneStaleHistories();

        expect(localStorage.getItem('grupdk_history_ny.csv')).toBe('{ødelagt');
        expect(localStorage.getItem('grupdk_session_gl')).toBeTruthy();
    });

    it('ligger der en ulæselig klasseliste til side, ryddes intet', () => {
        localStorage.setItem('grupdk_unreadable_classes', '{gammel liste');
        put('grupdk_history_aug.csv', [{ id: 'gl', date: daysAgo(120) }]);
        session('gl');

        expect(storage.pruneStaleHistories()).toBe(0);
        expect(JSON.parse(localStorage.getItem('grupdk_history_aug.csv'))).toHaveLength(1);
        expect(localStorage.getItem('grupdk_session_gl')).toBeTruthy();
    });

    it('en session, en anden fane gemmer midt i oprydningen, skrives ikke væk', () => {
        put('grupdk_history_aug.csv', [{ id: 'gl', date: daysAgo(120) }]);
        session('gl');
        // Anden fane gemmer en ny session, efter listen er læst, men før den
        // skrives: ved andet getItem på listen ligger den nye udgave der.
        const newer = JSON.stringify([{ id: 'gl', date: daysAgo(120) }, { id: 'ny', date: daysAgo(0) }]);
        const real = localStorage.getItem.bind(localStorage);
        let reads = 0;
        const spy = vi.spyOn(localStorage, 'getItem').mockImplementation((k) => {
            if (k === 'grupdk_history_aug.csv' && ++reads === 2) localStorage.setItem(k, newer);
            return real(k);
        });
        try {
            expect(storage.pruneStaleHistories()).toBe(0);
        } finally {
            spy.mockRestore();
        }
        expect(localStorage.getItem('grupdk_history_aug.csv')).toBe(newer);
        expect(localStorage.getItem('grupdk_session_gl')).toBeTruthy();
    });

    it('afvises skrivningen, står listen og sessionerne, som de stod', () => {
        put('grupdk_history_aug.csv', [{ id: 'gl', date: daysAgo(120) }]);
        session('gl');
        const spy = blockWrites();
        try {
            expect(storage.pruneStaleHistories()).toBe(0);
        } finally {
            spy.mockRestore();
        }
        expect(JSON.parse(localStorage.getItem('grupdk_history_aug.csv'))).toHaveLength(1);
        expect(localStorage.getItem('grupdk_session_gl')).toBeTruthy();
    });

    // 494. gennemsyn (mutationstest): en historik, der er gyldig JSON, men
    // ikke en liste, kan ikke læses. Så ved vi ikke, hvad den nævner.
    it('en historik, der ikke er en liste, røres ikke, og så slettes ingen payloads', () => {
        put('grupdk_history_ny.csv', { id: 'gl' });
        put('grupdk_history_aug.csv', [{ id: 'gl', date: daysAgo(120) }]);
        session('gl');

        expect(storage.pruneStaleHistories()).toBe(1);

        expect(JSON.parse(localStorage.getItem('grupdk_history_ny.csv'))).toEqual({ id: 'gl' });
        expect(localStorage.getItem('grupdk_session_gl')).toBeTruthy();
    });

    // 494.: et id rettet i hånden kan stå som tallet 5 i én liste og "5" i en
    // anden. Nøglen er den samme, så payloaden bruges stadig.
    it('en payload, en anden liste nævner med et tal-id, bliver liggende', () => {
        put('grupdk_history_aug.csv', [{ id: '5', date: daysAgo(120) }]);
        put('grupdk_history_ny.csv', [{ id: 5, date: daysAgo(1) }]);
        session('5');

        expect(storage.pruneStaleHistories()).toBe(1);

        expect(localStorage.getItem('grupdk_session_5')).toBeTruthy();
    });
});

// 494. gennemsyn (mutationstest): opstartens oprydning efter slettede klasser
// blev kun prøvet med alle tre nøgler på én gang. Den anden fane skriver
// typisk kun én af dem ned igen efter sletningen.
describe('oprydning efter en slettet klasse — kun én nøgle er tilbage', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = null;
        localStorage.setItem('grupdk_classes', JSON.stringify([{ filename: '3a.csv', name: '3a', content: {} }]));
    });

    it('kun grupperne', () => {
        localStorage.setItem('grupdk_groups_slettet.csv', JSON.stringify({ standard: [], matrix: null }));
        expect(storage.cleanupOrphanedClassData()).toBe(1);
        expect(localStorage.getItem('grupdk_groups_slettet.csv')).toBeNull();
    });

    it('kun emnerne', () => {
        localStorage.setItem('grupdk_topics_slettet.csv', JSON.stringify({ 'S_Gruppe 1': 'Liberalisme' }));
        expect(storage.cleanupOrphanedClassData()).toBe(1);
        expect(localStorage.getItem('grupdk_topics_slettet.csv')).toBeNull();
    });

    it('kun historikken, med sin session', () => {
        localStorage.setItem('grupdk_history_slettet.csv', JSON.stringify([{ id: 'x', date: new Date().toISOString() }]));
        localStorage.setItem('grupdk_session_x', JSON.stringify({ id: 'x', groups: [] }));
        expect(storage.cleanupOrphanedClassData()).toBe(1);
        expect(localStorage.getItem('grupdk_history_slettet.csv')).toBeNull();
        expect(localStorage.getItem('grupdk_session_x')).toBeNull();
    });

    it('en klasseliste, der ikke er en liste, rydder ingenting', () => {
        localStorage.setItem('grupdk_classes', JSON.stringify({ filename: '3a.csv' }));
        localStorage.setItem('grupdk_groups_3a.csv', JSON.stringify({ standard: [], matrix: null }));
        expect(storage.cleanupOrphanedClassData()).toBe(0);
        expect(localStorage.getItem('grupdk_groups_3a.csv')).toBeTruthy();
    });

    it('sletningen glemmer også emnerne, fanen har læst', () => {
        // Får en ny klasse samme filnavn, må den ikke se den slettede klasses emner.
        state.currentClass = { filename: 'slettet.csv', name: 'slettet', data: [], columns: ['Navn'] };
        localStorage.setItem('grupdk_topics_slettet.csv', JSON.stringify({ 'S_Gruppe 1': 'Liberalisme' }));
        expect(storage.getTopic('Gruppe 1', 'S_')).toBe('Liberalisme');
        storage.cleanupClassStorage('slettet.csv');
        expect(storage.getTopic('Gruppe 1', 'S_')).toBeNull();
    });
});

// 319. gennemsyn: ved fuldt lager fik læreren to røde beskeder (safeStorageSets
// generelle og den præcise fra Historik), og et omdøb, der kun kom halvt
// igennem, lod det nye navn stå, mens beskeden sagde, at det ikke var gemt.
describe('historik — fuldt lager giver én besked, og et halvt omdøb rulles tilbage', () => {
    let errors;
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: '3a.csv', name: '3a', data: [{ Navn: 'Anna', _rowId: 'r_a' }], columns: ['Navn'] };
        state.storedStandardGroups = [{ name: 'Gruppe 1', members: ['r_a'] }];
        state.storedMatrixGroups = null;
        errors = [];
        window.notifyError = (msg) => errors.push(msg);
    });
    afterEach(() => vi.restoreAllMocks());

    it('Gem session med fuldt lager: én rød besked, ingen linje i listen', async () => {
        const history = await import('./history.js');
        blockWrites();
        expect(history.saveCurrentSession('Mandag', false)).toBeNull();
        vi.restoreAllMocks();
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/Kunne ikke gemme sessionen/);
        expect(storage.getHistory()).toEqual([]);
    });

    it('Gem session, hvor kun listen afvises: én besked, og payloaden ryddes', async () => {
        const history = await import('./history.js');
        const original = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (key === 'grupdk_history_3a.csv') { const e = new Error('fuld'); e.name = 'QuotaExceededError'; throw e; }
            return original(key, value);
        });
        expect(history.saveCurrentSession('Mandag', false)).toBeNull();
        vi.restoreAllMocks();
        expect(errors).toHaveLength(1);
        // length og key(i), ikke Object.keys: se snapshot i classLock.test.js.
        const payloads = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
            .filter(k => k.startsWith('grupdk_session_'));
        expect(payloads).toEqual([]);
    });

    it('omdøb, hvor payloaden afvises: listen beholder det gamle navn, og lageret tier', async () => {
        const history = await import('./history.js');
        const meta = history.saveCurrentSession('Mandag', false);
        const original = localStorage.setItem.bind(localStorage);
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            if (key.startsWith('grupdk_session_')) { const e = new Error('fuld'); e.name = 'QuotaExceededError'; throw e; }
            return original(key, value);
        });
        expect(history.renameSession(meta.id, 'Mandag med et meget længere navn')).toBe(false);
        vi.restoreAllMocks();
        // HistoryTab.vue siger selv "Kunne ikke gemme det nye navn".
        expect(errors).toEqual([]);
        expect(storage.getHistory().find(e => e.id === meta.id).name).toBe('Mandag');
        expect(storage.loadSessionPayload(meta.id).name).toBe('Mandag');
    });

    it('slet med fuldt lager: lageret tier, og sessionen står', async () => {
        const history = await import('./history.js');
        const meta = history.saveCurrentSession('Mandag', false);
        blockWrites();
        expect(history.deleteSessions([meta.id])).toBe(false);
        vi.restoreAllMocks();
        expect(errors).toEqual([]);
        expect(storage.getHistory().map(e => e.id)).toEqual([meta.id]);
    });
});
