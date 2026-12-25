// Fejlveje for backup: kontrollér indhold og lager, ikke kun kvitteringen.
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { classStore, safeStorageSet } from './classStore.js';
import { exportClasses, inspectBackup, restoreBackup } from './backup.js';
import { writeClassExtras, writeSessions, readClassExtras, getTopic } from './storage.js';
import { renameSession } from './history.js';
import { state } from './state.js';

vi.mock('./classStore.js', async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, safeStorageSet: vi.fn(actual.safeStorageSet) };
});

beforeEach(() => {
    safeStorageSet.mockReset();
    localStorage.clear();
    classStore._invalidateClassesCache();
    window.notifyError = () => {};
});
afterEach(() => {
    vi.restoreAllMocks();
    safeStorageSet.mockClear();
});

const entry = (filename, name = 'Bo') => ({
    filename, data: [{ Navn: name, _rowId: 'r1' }], id_column: 'Navn',
});

describe('backup-integritet', () => {
    it('Importér som kopi overskriver aldrig en tidligere gendannelse med samme tidsstempel', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(1234);
        await restoreBackup([entry('3a.csv', 'Anna'), entry('3a_restored_1234.csv', 'Cecilie'),
            entry('3a_gendannet_1234.csv', 'David')]);
        const res = await restoreBackup([entry('3a.csv', 'Bo'), entry('3a.csv', 'Emma')],
            { collisionMode: 'rename' });
        expect(res.written).toBe(2);
        const names = classStore.getClasses().map(c => c.content.data[0].Navn);
        expect(names.sort()).toEqual(['Anna', 'Bo', 'Cecilie', 'David', 'Emma']);
    });

    it.each([
        ['grupdk_groups_3a.csv', '{'],
        ['grupdk_topics_3a.csv', '[1]'],
        ['grupdk_history_3a.csv', '{}'],
    ])('eksport varsler ulæselige data i %s og bevarer elevlisten', async (key, value) => {
        await restoreBackup([entry('3a.csv')]);
        localStorage.setItem(key, value);
        const res = await exportClasses(['3a.csv']);
        expect(res.data[0].data[0].Navn).toBe('Bo');
        expect(res.warnings).toHaveLength(1);
        expect(res.warnings[0].filename).toBe('3a.csv');
        expect(res.warnings[0].parts.length).toBeGreaterThan(0);
        expect(localStorage.getItem(key)).toBe(value);
    });

    // Siden nævner klassen ved navn ud fra filnavnet i svaret. Før kastede
    // eksporten "Failed to fetch 3a.csv: …" på engelsk med filnøglen.
    it('eksport af en klasse, der er væk, svarer med lagerets danske fejl og filnavnet', async () => {
        await restoreBackup([entry('3a.csv')]);
        const res = await exportClasses(['3a.csv', 'findes_ikke.csv']);
        expect(res.data).toBeUndefined();
        expect(res.filename).toBe('findes_ikke.csv');
        expect(res.error).toMatch(/^Klassen findes ikke længere/);
    });

    // Gendannelsen tjekker altid selv. Før sprang den tjekket over, hvis
    // kalderen havde sat mærket __inspected, og stolede så på kalderen.
    it('gendannelsen tjekker og renser indgangene, også når kalderen allerede har tjekket', async () => {
        const res = await restoreBackup([
            { filename: 'mærket.csv', __inspected: true, data: [7] },
            entry('3A Samf?.CSV'),
            { filename: 'ødelagt.csv', data: 'ikke en liste' },
        ]);
        expect(res.written).toBe(1);
        expect(classStore.getClasses().map(c => c.filename)).toEqual(['3a_samf_.csv']);
    });

    it('eksport varsler en session som listen kender, men som ikke kan læses', async () => {
        await restoreBackup([entry('3a.csv')]);
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ id: 'missing' }]));
        const res = await exportClasses(['3a.csv']);
        expect(res.warnings).toEqual([{ filename: '3a.csv', parts: ['historik'] }]);
    });

    it('gendannelse af manglende sessionsindhold kvitteres som delvis', async () => {
        const res = await restoreBackup([{ ...entry('3a.csv'), history: [{ id: 'missing' }], sessions: {} }]);
        expect(res.written).toBe(1);
        // Tallene følger med pr. klasse: 0 kom ind, 1 manglede (ikke i filen).
        expect(res.partial).toEqual([{
            filename: '3a.csv', parts: ['historik'], sessionsRestored: 0, sessionsMissing: 1,
        }]);
    });

    it('sessionsopslag arver ikke constructor fra Object', () => {
        const res = writeClassExtras('3a.csv', { history: [{ id: 'constructor' }], sessions: {} });
        expect(res.failed).toContain('historik');
        expect(localStorage.getItem('grupdk_history_3a.csv')).toBeNull();
    });

    it('opdager navnesammenstød inde i en backup før der findes klasser lokalt', async () => {
        const res = await inspectBackup([entry('3/a.csv', 'Anna'), entry('3:a.csv', 'Bo')]);
        expect(res.valid).toHaveLength(2);
        expect(res.collisions).toEqual(['3_a.csv']);
        expect(classStore.getClasses()).toEqual([]);
    });

    it('en normal tom klasse får ingen eksportadvarsel', async () => {
        await restoreBackup([entry('3a.csv')]);
        expect((await exportClasses(['3a.csv'])).warnings).toEqual([]);
    });

    it('eksport bevarer en ægte sessionsnøgle med navnet __proto__', async () => {
        await restoreBackup([entry('3a.csv')]);
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ id: '__proto__' }]));
        localStorage.setItem('grupdk_session___proto__', '{"id":"__proto__","name":"Modul 1"}');
        const res = await exportClasses(['3a.csv']);
        const sessions = JSON.parse(JSON.stringify(res.data[0].sessions));
        expect(Object.hasOwn(sessions, '__proto__')).toBe(true);
        expect(sessions.__proto__.name).toBe('Modul 1');
        expect(res.warnings).toEqual([]);
    });

    it('reserverer også originalnavne senere i samme backup', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(1234);
        await restoreBackup([entry('3a.csv', 'Anna')]);
        await restoreBackup([entry('3a.csv', 'Bo'), entry('3a_restored_1234.csv', 'Cecilie')],
            { collisionMode: 'rename' });
        expect(classStore.getClass('3a_restored_1234.csv').content.data[0].Navn).toBe('Cecilie');
        expect(classStore.getClass('3a_restored_1234_2.csv').content.data[0].Navn).toBe('Bo');
    });

    it('en afvist historikliste rydder kun de nye payloads og frigør plads straks', () => {
        localStorage.setItem('grupdk_session_foreign', '{"id":"foreign"}');
        safeStorageSet.mockImplementation((key, value) => {
            if (key === 'grupdk_history_3a.csv') return false;
            localStorage.setItem(key, value);
            return true;
        });
        const res = writeClassExtras('3a.csv', {
            history: [{ id: 'one' }, { id: 'two' }],
            sessions: { one: { id: 'one' }, two: { id: 'two' } },
        });
        expect(safeStorageSet).toHaveBeenCalledWith('grupdk_history_3a.csv', expect.any(String), { quiet: true });
        expect(res.failed).toEqual(['historik']);
        expect(res.sessionsRestored).toBe(0);
        expect(res.sessionsMissing).toBe(2);
        expect(localStorage.length).toBe(1);
        expect(localStorage.getItem('grupdk_session_foreign')).toBe('{"id":"foreign"}');
    });
});

// Målt 3/11 i Chromium: en gendannelse i en browser med næsten fuldt lager
// fik 3 af 12 sessioner ind — og det var de tre ÆLDSTE, fordi listen blev
// skrevet i sin egen rækkefølge (ældst først). Kvitteringen sagde samtidig
// "historik kunne ikke gendannes", hvad der heller ikke var sandt.
describe('gendannelse i et næsten fuldt lager', () => {
    /** Lagerets størrelse i tegn (nøgle + værdi), som browserne tæller. */
    function used() {
        let total = 0;
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            total += k.length + localStorage.getItem(k).length;
        }
        return total;
    }

    /** En kvote: skrivningen lykkes kun, hvis lageret bagefter er under `limit`. */
    function quota(limit) {
        safeStorageSet.mockImplementation((key, value) => {
            const before = localStorage.getItem(key);
            const after = used() - (before == null ? 0 : key.length + before.length)
                + key.length + value.length;
            if (after > limit) return false;
            localStorage.setItem(key, value);
            return true;
        });
    }

    const PAYLOAD = 'x'.repeat(1000);
    const DAY = 24 * 3600 * 1000;

    /** 12 sessioner, ældst først som i lageret: Modul 1 er 12 dage gammel. */
    function twelveSessions() {
        const history = [];
        const sessions = {};
        for (let i = 1; i <= 12; i++) {
            const id = `s${i}`;
            history.push({ id, name: `Modul ${i}`, date: new Date(Date.now() - (13 - i) * DAY).toISOString() });
            sessions[id] = { id, name: `Modul ${i}`, groups: [], pad: PAYLOAD };
        }
        return { history, sessions };
    }

    /** Hvor mange tegn én gendannet payload fylder (nøgle + værdi). Det nye
     *  id er en uuid på 36 tegn. Modul 1–9 er ét tegn kortere. */
    const ONE = 'grupdk_session_'.length + 36
        + JSON.stringify({ id: 'x'.repeat(36), name: 'Modul 10', groups: [], pad: PAYLOAD }).length;

    it('beholder de NYESTE sessioner, når der kun er plads til nogle', () => {
        // Plads til tre payloads og listen (ca. 330 tegn), ikke til en fjerde.
        quota(3 * ONE + 500);
        const res = writeClassExtras('3a.csv', twelveSessions());

        const list = JSON.parse(localStorage.getItem('grupdk_history_3a.csv'));
        expect(list.map(e => e.name)).toEqual(['Modul 10', 'Modul 11', 'Modul 12']);
        // Hver indgang peger på en payload, der findes.
        list.forEach(e => expect(localStorage.getItem(`grupdk_session_${e.id}`)).not.toBeNull());
        expect(res.sessionsRestored).toBe(3);
        expect(res.sessionsMissing).toBe(9);
        expect(res.failed).toEqual(['historik']);
        expect(res.written).not.toContain('historik');
    });

    it('giver de ældste payloads tilbage, når listen selv mangler plads', () => {
        // Præcis plads til tre payloads, men ikke til listen ved siden af.
        quota(3 * ONE + 100);
        const res = writeClassExtras('3a.csv', twelveSessions());

        // Den ældste af de tre (Modul 10) gav plads til listen; de to
        // nyeste er tilbage.
        const list = JSON.parse(localStorage.getItem('grupdk_history_3a.csv'));
        expect(list.map(e => e.name)).toEqual(['Modul 11', 'Modul 12']);
        expect(res.sessionsRestored).toBe(2);
        expect(res.sessionsMissing).toBe(10);
        expect(res.written).not.toContain('historik');
        // Ingen payload ligger tilbage uden en plads i listen.
        const payloadKeys = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k.startsWith('grupdk_session_')) payloadKeys.push(k);
        }
        expect(payloadKeys.sort()).toEqual(list.map(e => `grupdk_session_${e.id}`).sort());
    });

    it('giver payloads tilbage, også når fanen viser en ANDEN klasse skrivebeskyttet (538.)', () => {
        // Fanen viser andet.csv, som en anden fane har låsen til. Før så
        // sletningen af de gendannede payloads på DEN klasse og sprang over:
        // listen kom aldrig ind, ingen sessioner kom med, og alle payloads
        // blev liggende i et fuldt lager.
        state.currentClass = { filename: 'andet.csv', name: 'andet' };
        state.classReadOnly = true;
        state.classReadOnlyFile = 'andet.csv';
        try {
            quota(3 * ONE + 100);
            const res = writeClassExtras('3a.csv', twelveSessions());
            const list = JSON.parse(localStorage.getItem('grupdk_history_3a.csv'));
            expect(list.map(e => e.name)).toEqual(['Modul 11', 'Modul 12']);
            expect(res.sessionsRestored).toBe(2);
            const payloadKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k.startsWith('grupdk_session_')) payloadKeys.push(k);
            }
            expect(payloadKeys.sort()).toEqual(list.map(e => `grupdk_session_${e.id}`).sort());
        } finally {
            state.currentClass = null;
            state.classReadOnly = false;
            state.classReadOnlyFile = null;
        }
    });

    it('ved samme tidspunkt vinder den, der står bagerst i listen', () => {
        quota(ONE + 600);
        const same = new Date(Date.now() - DAY).toISOString();
        const res = writeClassExtras('3a.csv', {
            history: [{ id: 'a', name: 'Først', date: same }, { id: 'b', name: 'Sidst', date: same }],
            sessions: { a: { id: 'a', pad: PAYLOAD }, b: { id: 'b', pad: PAYLOAD } },
        });
        const list = JSON.parse(localStorage.getItem('grupdk_history_3a.csv'));
        expect(list.map(e => e.name)).toEqual(['Sidst']);
        expect(res.sessionsRestored).toBe(1);
        expect(res.sessionsMissing).toBe(1);
    });

    it('listen gemmes i sin egen rækkefølge, når alt er plads til', () => {
        const res = writeClassExtras('3a.csv', twelveSessions());
        const list = JSON.parse(localStorage.getItem('grupdk_history_3a.csv'));
        expect(list.map(e => e.name)).toEqual(Array.from({ length: 12 }, (_, i) => `Modul ${i + 1}`));
        expect(res.sessionsRestored).toBe(12);
        expect(res.sessionsMissing).toBe(0);
        expect(res.written).toContain('historik');
        expect(res.failed).toEqual([]);
    });

    it('kvitteringen fra restoreBackup bærer tallene pr. klasse', async () => {
        // Hvad klassen selv fylder (den skrives af classStore, uden om kvoten
        // her), måles først — så er budgettet det samme som ovenfor.
        quota(Infinity);
        await restoreBackup([entry('3a.csv')]);
        const classSize = used();
        localStorage.clear();
        classStore._invalidateClassesCache();

        quota(classSize + 3 * ONE + 500);
        const res = await restoreBackup([{ ...entry('3a.csv'), ...twelveSessions() }]);
        expect(res.written).toBe(1);
        expect(res.partial).toEqual([{
            filename: '3a.csv', parts: ['historik'], sessionsRestored: 3, sessionsMissing: 9,
            storageFull: true,
        }]);
        const list = JSON.parse(localStorage.getItem('grupdk_history_3a.csv'));
        expect(list.map(e => e.name)).toEqual(['Modul 10', 'Modul 11', 'Modul 12']);
    });

    // Pladsen slap op i de første klassers gamle sessioner, og de sidste
    // klasser kom slet ikke ind (målt i 605.: 4 af 10). Nu skrives alle klasser
    // og grupper først, og sessionerne deler det, der er tilbage (606.).
    it.each([
        ['tom browser', 'overwrite'],
        ['kopi ved siden af', 'rename'],
    ])('alle klasser og grupper kommer ind før sessionerne: %s', async (_, collisionMode) => {
        const files = ['3a.csv', '3b.csv', '3c.csv'];
        // Klasserne skrives af classStore, uden om safeStorageSet, så loftet
        // lægges på selve lageret.
        const real = localStorage.setItem.bind(localStorage);
        let limit = Infinity;
        safeStorageSet.mockImplementation((key, value) => {
            try { localStorage.setItem(key, value); return true; } catch { return false; }
        });
        vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
            const before = localStorage.getItem(key);
            const after = used() - (before == null ? 0 : key.length + before.length) + key.length + String(value).length;
            if (after > limit) throw Object.assign(new Error('fuldt'), { name: 'QuotaExceededError' });
            return real(key, value);
        });
        const groups = { standard: [{ name: 'Group 1', members: ['r1'] }], matrix: null };
        const backup = files.map(f => ({ ...entry(f), groups, groupTopics: { 'S_Group 1': 'Klima' }, ...twelveSessions() }));
        const bare = files.map(f => ({ ...entry(f), groups, groupTopics: { 'S_Group 1': 'Klima' }, history: [], sessions: {} }));
        // Hvad klasserne fylder uden sessioner. Ved kopi findes de i forvejen.
        await restoreBackup(bare);
        if (collisionMode === 'rename') await restoreBackup(bare, { collisionMode });
        const size = used();
        localStorage.clear();
        classStore._invalidateClassesCache();
        if (collisionMode === 'rename') await restoreBackup(bare);

        limit = size + 5 * ONE;   // 5 af de 36 sessioner, og lidt til listen
        const res = await restoreBackup(backup, { collisionMode });

        expect(res.failed).toEqual([]);
        expect(res.written).toBe(3);
        for (const f of res.writtenFilenames) {
            expect(readClassExtras(f).groups).toEqual(groups);
            expect(readClassExtras(f).groupTopics).toEqual({ 'S_Group 1': 'Klima' });
        }
        // Én indgang pr. klasse, så kvitteringen ikke nævner en klasse to gange.
        expect(res.partial.map(p => p.filename)).toEqual(res.writtenFilenames);
        expect(res.partial.every(p => p.storageFull && p.parts.join() === 'historik')).toBe(true);
        expect(res.partial.map(p => p.sessionsRestored + p.sessionsMissing)).toEqual([12, 12, 12]);
        // Pladsen deles: ingen klasse står uden sessioner (608.).
        expect(res.partial.every(p => p.sessionsRestored > 0)).toBe(true);
    });

    // Før fik de første klasser i filen alt, og de sidste intet (608.).
    describe('flere klasser deler pladsen', () => {
        const names = (f) => JSON.parse(localStorage.getItem(`grupdk_history_${f}`) || '[]').map(e => e.name);
        const three = () => ['3a.csv', '3b.csv', '3c.csv'].map(filename => ({ filename, ...twelveSessions() }));
        /** Hver payload har en linje i en liste, og hver linje har en payload. */
        function expectConsistent() {
            const ids = [];
            const payloads = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k.startsWith('grupdk_history_')) JSON.parse(localStorage.getItem(k)).forEach(e => ids.push(e.id));
                if (k.startsWith('grupdk_session_')) payloads.push(k.slice('grupdk_session_'.length));
            }
            expect(payloads.sort()).toEqual(ids.sort());
        }

        it('hver klasse får sine nyeste', () => {
            quota(6 * ONE + 900);
            const res = writeSessions(three());
            for (const f of ['3a.csv', '3b.csv', '3c.csv']) expect(names(f)).toEqual(['Modul 11', 'Modul 12']);
            expect(res.map(r => [r.sessionsRestored, r.sessionsMissing, r.storageFull]))
                .toEqual([[2, 10, true], [2, 10, true], [2, 10, true]]);
            expectConsistent();
        });

        it('en klasse med gamle sessioner får også sin nyeste, og resten fordeles på tur', () => {
            quota(4 * ONE + 700);
            const [a, b, c] = three();
            c.history.forEach(e => { e.date = new Date(new Date(e.date).getTime() - 40 * DAY).toISOString(); });
            writeSessions([a, b, c]);
            expect([names('3a.csv'), names('3b.csv'), names('3c.csv')])
                .toEqual([['Modul 11', 'Modul 12'], ['Modul 12'], ['Modul 12']]);
        });

        it('afvises én klasses liste, er de andre urørte, og intet indhold ligger tilbage', () => {
            safeStorageSet.mockImplementation((key, value) => {
                if (key === 'grupdk_history_3b.csv') return false;
                localStorage.setItem(key, value);
                return true;
            });
            const res = writeSessions(three());
            expect(res.map(r => r.sessionsRestored)).toEqual([12, 0, 12]);
            expect(res.map(r => r.storageFull)).toEqual([false, true, false]);
            expectConsistent();
        });

        it('restoreBackup: en klasse med ødelagt historik stopper ikke de andre', async () => {
            const res = await restoreBackup([
                { ...entry('3a.csv'), history: 'abc', sessions: {} },
                { ...entry('3b.csv'), ...twelveSessions() },
            ]);
            expect(res.partial.map(p => [p.filename, p.parts])).toEqual([['3a.csv', ['historik']]]);
            expect(names('3b.csv')).toHaveLength(12);
        });
    });

    // Grupperne og sessionerne skrives hver for sig, men svaret er samlet (606.).
    it('pladsen slap op ved grupperne, og der er ingen sessioner: storageFull siges stadig', async () => {
        quota(0);
        const groups = { standard: [{ name: 'Group 1', members: ['r1'] }], matrix: null };
        const res = await restoreBackup([{ ...entry('3a.csv'), groups, history: [], sessions: {} }]);
        expect(res.partial).toEqual([expect.objectContaining({ parts: ['grupper'], storageFull: true })]);
    });

    it('grupperne kom ind, men sessionerne ikke: kvitteringen siger ikke, at grupperne er fjernet', async () => {
        const groups = { standard: [{ name: 'Group 1', members: ['r1'] }], matrix: null };
        quota(Infinity);
        await restoreBackup([{ ...entry('3a.csv'), groups }]);
        const res = await restoreBackup([{ ...entry('3a.csv'), groups, history: [{ id: 's1' }], sessions: {} }]);
        expect(res.partial[0].parts).toEqual(['historik']);
        expect(res.partial[0].replacedGroups).toBeUndefined();
    });

    // Målt 6/12 kl. 17 i Chromium: 5 klasser à 150 elever og 50 sessioner
    // gendannet i et halvt fyldt lager. Læreren fik to røde beskeder: den
    // almene "lagerplads er fuld, så det seneste kunne ikke gemmes" og
    // kvitteringen "for Stor 5 kom kun 8 af de 50 gemte sessioner med".
    // Nu skriver gendannelsen stille, og kvitteringen siger selv, at pladsen
    // slap op (storageFull).
    it('skriver stille og melder storageFull, når pladsen slipper op', () => {
        quota(3 * ONE + 500);
        const res = writeClassExtras('3a.csv', {
            groups: { standard: [], matrix: [] }, groupTopics: {}, ...twelveSessions(),
        });
        expect(res.storageFull).toBe(true);
        expect(safeStorageSet.mock.calls.length).toBeGreaterThan(0);
        safeStorageSet.mock.calls.forEach(call => expect(call[2]).toEqual({ quiet: true }));
    });

    it('melder ikke storageFull, når en session bare mangler i filen', () => {
        quota(Infinity);
        const { history, sessions } = twelveSessions();
        delete sessions.s12;
        const res = writeClassExtras('3a.csv', { history, sessions });
        expect(res.sessionsMissing).toBe(1);
        expect(res.storageFull).toBe(false);
    });
});

// Mutationstest af writeClassExtras (492. gennemsyn, 18/12 2026): fem
// ændringer i funktionen gik igennem alle lagertests. Hver test herunder
// bliver rød, hvis den tilsvarende linje fjernes.
describe('writeClassExtras — det, mutationstesten fandt', () => {
    afterEach(() => { state.currentClass = null; });

    // Payloaden skal bære sin nye id. renameSession gemmer payloaden under
    // `payload.id`; havde den stadig den gamle, skrev et omdøb efter en
    // gendannelse oven i den anden klasses session med samme id.
    it('en gendannet session omdøbes uden at røre den anden klasses session', () => {
        localStorage.setItem('grupdk_history_3b.csv', JSON.stringify([{ id: 'old', name: 'Modul B' }]));
        localStorage.setItem('grupdk_session_old', JSON.stringify({ id: 'old', name: 'Modul B', groups: [] }));
        const res = writeClassExtras('3a.csv', {
            history: [{ id: 'old', name: 'Modul A' }],
            sessions: { old: { id: 'old', name: 'Modul A', groups: [] } },
        });
        expect(res.sessionsRestored).toBe(1);
        const [meta] = JSON.parse(localStorage.getItem('grupdk_history_3a.csv'));
        expect(meta.id).not.toBe('old');
        expect(JSON.parse(localStorage.getItem(`grupdk_session_${meta.id}`)).id).toBe(meta.id);

        state.currentClass = { filename: '3a.csv' };
        expect(renameSession(meta.id, 'Modul A, rettet')).toBe(true);
        expect(JSON.parse(localStorage.getItem(`grupdk_session_${meta.id}`)).name).toBe('Modul A, rettet');
        expect(JSON.parse(localStorage.getItem('grupdk_session_old')).name).toBe('Modul B');
    });

    // Emnecachen husker kortet for den åbne klasse. Gendannes den åbne
    // klasse, skal næste opslag vise backuppens emner, ikke de gamle.
    it('den åbne klasses emner læses forfra efter gendannelsen', () => {
        state.currentClass = { filename: '3a.csv' };
        localStorage.setItem('grupdk_topics_3a.csv', JSON.stringify({ 'S_Group 1': 'Gammelt' }));
        expect(getTopic('Group 1', 'S_')).toBe('Gammelt');
        writeClassExtras('3a.csv', { groupTopics: { 'S_Group 1': 'Nyt' } });
        expect(getTopic('Group 1', 'S_')).toBe('Nyt');
    });

    // En linje i listen, der ikke er en session (fx null i en håndrettet
    // fil), kan ikke gendannes. Kvitteringen skal sige, at historikken ikke
    // kom helt med, ikke tie.
    it('en ulæselig linje i historiklisten kvitteres som delvis', () => {
        const res = writeClassExtras('3a.csv', {
            history: [null, { id: 's1', name: 'Modul 1' }],
            sessions: { s1: { id: 's1', groups: [] } },
        });
        expect(res.sessionsRestored).toBe(1);
        expect(res.failed).toEqual(['historik']);
    });

    it('en historik, der ikke er en liste, kvitteres som delvis', () => {
        const res = writeClassExtras('3a.csv', { history: { s1: { id: 's1' } }, sessions: {} });
        expect(res.failed).toEqual(['historik']);
        expect(localStorage.getItem('grupdk_history_3a.csv')).toBeNull();
    });

    // Sessionsopslaget har en prototype (fra JSON.parse). Uden Object.hasOwn
    // gav id'et __proto__ Object.prototype som "payload", og en tom session
    // blev skrevet.
    it('id\'et __proto__ uden session i filen giver ingen tom session', () => {
        const res = writeClassExtras('3a.csv', { history: [{ id: '__proto__' }], sessions: {} });
        expect(res.sessionsRestored).toBe(0);
        expect(res.sessionsMissing).toBe(1);
        expect(Object.keys(localStorage).filter(k => k.startsWith('grupdk_session_'))).toEqual([]);
    });
});

// Samme mutationstest, læsesiden (readClassExtras): en linje i listen, der
// ikke er en session med id, kommer ikke med i backuppen, og eksporten
// varsler den.
describe('readClassExtras — ulæselige linjer i historiklisten', () => {
    it('en null-linje varsles', () => {
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([null]));
        const res = readClassExtras('3a.csv');
        expect(res.history).toEqual([]);
        expect(res.failed).toEqual(['historik']);
    });

    it('en linje uden id kommer ikke med i backuppen', () => {
        localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ name: 'Modul 1' }]));
        const res = readClassExtras('3a.csv');
        expect(res.history).toEqual([]);
        expect(res.failed).toEqual(['historik']);
    });
});
