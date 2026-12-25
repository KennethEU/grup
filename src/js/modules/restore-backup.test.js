// Gendannelse af backup er lærerens sidste udvej — der er ingen server med en
// kopi. Derfor to værn: en fejlet skrivning må ikke tælles som gendannet, og
// en klasse der skrives OVEN I en eksisterende må ikke arve den gamle klasses
// gemte grupper (elev-id'erne peger på helt andre elever i den nye klasse).
import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from 'vitest';
import { classStore } from './classStore.js';
import * as api from './api.js';
import { exportClasses, inspectBackup, restoreBackup } from './backup.js';

const BACKUP = (filename, className) => ([{
    filename,
    name: className,
    data: [{ Navn: className, _rowId: 'r1' }],
    columns: ['Navn'],
    rules: [],
    id_column: 'Navn',
}]);

describe('restoreBackup', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });
    afterEach(() => vi.restoreAllMocks());

    it('en klasse der ikke kunne skrives tælles ikke som gendannet', async () => {
        vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
            const e = new Error('QuotaExceededError');
            e.name = 'QuotaExceededError';
            throw e;
        });

        const res = await restoreBackup(BACKUP('3a.csv', 'Anna'), { collisionMode: 'overwrite' });

        expect(res.written).toBe(0);
        expect(res.success).toBe(false);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].filename).toBe('3a.csv');
    });

    it('siger til for hver klasse, lige når den er skrevet, og ikke for en, der fejlede (632.)', async () => {
        const stored = () => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map(c => c.filename);
        const seen = [];
        const entries = [...BACKUP('3a.csv', 'Anna'), ...BACKUP('3b.csv', 'Bo')];
        await restoreBackup(entries, { onWritten: f => seen.push([f, stored()]) });
        // Den anden klasse er ikke skrevet endnu, når den første meldes.
        expect(seen).toEqual([['3a.csv', ['3a.csv']], ['3b.csv', ['3a.csv', '3b.csv']]]);

        vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
            throw Object.assign(new Error('fuldt'), { name: 'QuotaExceededError' });
        });
        await restoreBackup(BACKUP('3c.csv', 'Cille'), { onWritten: f => seen.push(f) });
        expect(seen).toHaveLength(2);
    });

    it('melder filnavnene den skrev — også når en klasse overskrives på sin gamle plads', async () => {
        // "3a" står FØRST i listen. Overskrives den, bliver den stående dér,
        // så den der kalder, kan ikke gætte klassen ud fra listens rækkefølge.
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        classStore.createClass('3b', 'Navn\nBo\n', true);
        const [first] = classStore.getClasses().map(c => c.filename);

        const res = await restoreBackup(BACKUP(first, 'Cecilie'), { collisionMode: 'overwrite' });

        expect(res.writtenFilenames).toEqual([first]);
        expect(classStore.getClasses()[0].filename).toBe(first);

        // Ved "Importér som kopi" er det det NYE filnavn, der meldes.
        const renamed = await restoreBackup(BACKUP(first, 'Dorte'), { collisionMode: 'rename' });
        expect(renamed.writtenFilenames).toHaveLength(1);
        expect(renamed.writtenFilenames[0]).not.toBe(first);
        expect(classStore.getClass(renamed.writtenFilenames[0])).toBeTruthy();
    });

    it('"Overskriv mine" rammer kun de klasser, læreren så på listen (shownCollisions)', async () => {
        // 3a stod på listen i "Disse klasser findes allerede". 3b blev oprettet
        // i en anden fane, MENS vinduet stod åbent — den må ikke overskrives.
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        classStore.createClass('3b', 'Navn\nBo\n', true);
        const backup = [...BACKUP('3a.csv', 'Cecilie'), ...BACKUP('3b.csv', 'Dorte')];

        const res = await restoreBackup(backup,
            { collisionMode: 'overwrite', shownCollisions: ['3a.csv'] });

        expect(res.written).toBe(2);
        expect(res.keptBoth).toEqual(['3b.csv']);
        expect(classStore.getClass('3a.csv').content.data[0].Navn).toBe('Cecilie');
        // Lærerens egen 3b er urørt; backuppens står ved siden af som kopi.
        expect(classStore.getClass('3b.csv').content.data[0].Navn).toBe('Bo');
        const copy = res.writtenFilenames.find(f => f !== '3a.csv');
        expect(copy).not.toBe('3b.csv');
        expect(classStore.getClass(copy).content.data[0].Navn).toBe('Dorte');
        expect(classStore.getClass(copy).name).toBe('Dorte (gendannet)');

        // "Spring over" springer heller ikke en klasse over, læreren ikke så.
        const skip = await restoreBackup([...BACKUP('3a.csv', 'Frida'), ...BACKUP('3b.csv', 'Gorm')],
            { collisionMode: 'skip', shownCollisions: ['3a.csv'] });
        expect(skip.skipped).toBe(1);
        expect(skip.keptBoth).toEqual(['3b.csv']);
        expect(classStore.getClass('3a.csv').content.data[0].Navn).toBe('Cecilie');
        expect(classStore.getClass('3b.csv').content.data[0].Navn).toBe('Bo');
        expect(skip.writtenFilenames.map(f => classStore.getClass(f).content.data[0].Navn)).toEqual(['Gorm']);

        // Uden feltet overskrives alle sammenstød, som før.
        const all = await restoreBackup(BACKUP('3b.csv', 'Erik'), { collisionMode: 'overwrite' });
        expect(all.keptBoth).toEqual([]);
        expect(classStore.getClass('3b.csv').content.data[0].Navn).toBe('Erik');
    });

    it('samme filnavn to gange i backuppen: ingen af dem skriver den anden væk', async () => {
        // Fx to klasser med samme filnavn fra før 69c7449, eller "3a" og "3A".
        const twice = () => [...BACKUP('3a.csv', 'Anna'), ...BACKUP('3A.csv', 'Bo')];
        const names = (res) => res.writtenFilenames.map(f => classStore.getClass(f).content.data[0].Navn);

        // Tom browser, "Overskriv mine": begge kommer ind.
        const over = await restoreBackup(twice(), { collisionMode: 'overwrite', shownCollisions: ['3a.csv'] });
        expect(over.written).toBe(2);
        expect(new Set(over.writtenFilenames).size).toBe(2);
        expect(names(over)).toEqual(['Anna', 'Bo']);
        expect(over.repeatedInFile).toEqual(['3a.csv']);
        expect(over.keptBoth).toEqual([]);
        expect(classStore.getClass(over.writtenFilenames[1]).name).toBe('Bo (gendannet)');

        // Lærerens 3a findes: den første overskriver den, den anden står ved siden af.
        localStorage.clear();
        classStore._invalidateClassesCache();
        classStore.createClass('3a', 'Navn\nCecilie\n', true);
        const mine = await restoreBackup(twice(), { collisionMode: 'overwrite', shownCollisions: ['3a.csv'] });
        expect(mine.written).toBe(2);
        expect(classStore.getClass('3a.csv').content.data[0].Navn).toBe('Anna');
        expect(names(mine)).toEqual(['Anna', 'Bo']);
        expect(classStore.getClasses()).toHaveLength(2);

        // "Spring over" i en tom browser: den anden er ikke lærerens, så den springes ikke over.
        localStorage.clear();
        classStore._invalidateClassesCache();
        const skip = await restoreBackup(twice(), { collisionMode: 'skip', shownCollisions: ['3a.csv'] });
        expect(skip.skipped).toBe(0);
        expect(names(skip)).toEqual(['Anna', 'Bo']);

        // "Spring over" med lærerens 3a: begge springes over, hendes er urørt.
        localStorage.clear();
        classStore._invalidateClassesCache();
        classStore.createClass('3a', 'Navn\nCecilie\n', true);
        const skipMine = await restoreBackup(twice(), { collisionMode: 'skip', shownCollisions: ['3a.csv'] });
        expect(skipMine.skipped).toBe(2);
        expect(skipMine.written).toBe(0);
        expect(classStore.getClass('3a.csv').content.data[0].Navn).toBe('Cecilie');
    });

    it('gendannelse oven i en klasse rydder den gamle klasses gemte grupper', async () => {
        // Klassen findes allerede og har gemte grupper + historik.
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        localStorage.setItem(`grupdk_groups_${file}`, JSON.stringify({
            standard: [{ name: 'Gruppe 1', members: ['r1'] }], matrix: null,
        }));
        localStorage.setItem(`grupdk_topics_${file}`, JSON.stringify({ 'S_Gruppe 1': 'Gammelt emne' }));

        const res = await restoreBackup(BACKUP(file, 'Bo'), { collisionMode: 'overwrite' });

        expect(res.written).toBe(1);
        expect(res.success).toBe(true);
        // Grupperne pegede på den FORRIGE klasses r1 — de skal være væk, ikke
        // hænge ved og vise et forkert navn på gruppekortet.
        expect(localStorage.getItem(`grupdk_groups_${file}`)).toBeNull();
        expect(localStorage.getItem(`grupdk_topics_${file}`)).toBeNull();
        expect(classStore.getClass(file).content.data[0].Navn).toBe('Bo');
    });

    it('en gammel backup uden grupper oven i en klasse med grupper siges i svaret (emptied)', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        localStorage.setItem(`grupdk_groups_${file}`, JSON.stringify({
            standard: [{ name: 'Gruppe 1', members: ['r1'] }], matrix: null,
        }));

        // BACKUP har slet ikke felterne groups/history/sessions (gammelt format)
        const res = await restoreBackup(BACKUP(file, 'Bo'), { collisionMode: 'overwrite' });

        expect(res.emptied).toEqual([{ filename: file, hadGroups: true, hadSessions: false }]);
    });

    it('en backup MED grupper-felterne, eller en klasse uden grupper, giver ingen emptied', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        // Klassen har intet: intet at sige
        let res = await restoreBackup(BACKUP(file, 'Bo'), { collisionMode: 'overwrite' });
        expect(res.emptied).toEqual([]);

        // Nyt format: felterne findes (også tomme) — så er tomheden backuppens egen
        localStorage.setItem(`grupdk_groups_${file}`, JSON.stringify({
            standard: [{ name: 'Gruppe 1', members: ['r1'] }], matrix: null,
        }));
        const [entry] = BACKUP(file, 'Cecilie');
        res = await restoreBackup([{ ...entry, groups: null, groupTopics: {}, history: [], sessions: {} }],
            { collisionMode: 'overwrite' });
        expect(res.emptied).toEqual([]);
    });

    // Backuppen er taget, før læreren trykkede "Dan grupper". "Overskriv mine"
    // fjernede grupperne uden et ord (604. gennemsyn).
    const team = [{ name: 'Group 1', members: ['r1'] }];
    it.each([
        ['ingen grupper i backuppen', { standard: team, matrix: null }, null, 'all'],
        ['tomme lister i backuppen', { standard: team, matrix: null }, { standard: [], matrix: null }, 'all'],
        ['begge slags mangler', { standard: team, matrix: team }, null, 'all'],
        ['kun matrixgrupperne mangler', { standard: team, matrix: team }, { standard: team, matrix: null }, 'matrix'],
        ['kun stamgrupperne mangler', { standard: team, matrix: team }, { standard: null, matrix: team }, 'standard'],
        ['backuppen har grupper selv', { standard: team, matrix: null }, { standard: team, matrix: null }, null],
        ['klassen har ingen grupper', null, null, null],
    ])('grupper, backuppen ikke har, siges før og efter "Overskriv mine": %s', async (_, stored, inFile, which) => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        if (stored) localStorage.setItem(`grupdk_groups_${file}`, JSON.stringify(stored));
        const backup = [{ ...BACKUP(file, 'Bo')[0], groups: inFile, groupTopics: {}, history: [], sessions: {} }];
        const expected = which ? [{ filename: file, which }] : [];

        expect((await inspectBackup(backup)).groupsAtRisk).toEqual(expected);
        for (const collisionMode of ['skip', 'rename']) {
            expect((await restoreBackup(backup, { collisionMode })).lostGroups).toEqual([]);
        }
        expect((await restoreBackup(backup, { collisionMode: 'overwrite' })).lostGroups).toEqual(expected);
    });

    // Aftaler, læreren har lavet efter backuppen, forsvandt uden et ord ved
    // "Overskriv mine" (606. gennemsyn). `have` er klassens aftaler, `file`
    // backuppens; tallene er elevernes plads i listen (Anna 0, Bo 1 …).
    describe('aftaler, backuppen ikke har', () => {
        const make = (have, inFile, { fresh = false, names = false, gone = null } = {}) => {
            classStore.createClass('3a', 'Navn\nAnna\nBo\nCille\nDan\n', true);
            const file = classStore.getClasses()[0].filename;
            const content = classStore.getClass(file).content;
            const rows = content.data.map(r => ({ ...r }));
            const backupRows = rows.map((r, i) => (fresh ? { ...r, _rowId: `x${i}` } : { ...r }));
            const refs = (lists, idOf) => Object.fromEntries(Object.entries(lists)
                .map(([key, list]) => [key, list.map(ids => ({ ids: ids.map(idOf) }))]));
            classStore.updateClass(file, { ...content, ...refs(have, i => rows[i]._rowId),
                data: rows.filter((_, i) => i !== gone) });
            const backup = [{ ...BACKUP(file, '3a')[0], data: backupRows, groups: null, groupTopics: {}, history: [], sessions: {},
                ...refs(inFile, i => (names ? rows[i].Navn : backupRows[i]._rowId)) }];
            return { file, backup };
        };
        it.each([
            ['ingen aftaler i backuppen', { separations: [[0, 1]], togetherGroups: [[2, 3]], preferGroups: [[0, 2]] }, {}, {}, 3],
            ['de samme aftaler', { separations: [[0, 1]], togetherGroups: [[2, 3]], preferGroups: [[0, 2, 3]] },
                { separations: [[1, 0]], togetherGroups: [[3, 2]], preferGroups: [[0, 3, 2]] }, {}, 0],
            ['klassen oprettet på ny (nye id\'er)', { separations: [[0, 1]], preferGroups: [[0, 2]] },
                { separations: [[0, 1]], preferGroups: [[0, 2]] }, { fresh: true }, 0],
            ['en gammel backup med navne', { separations: [[0, 1]] }, { separations: [[0, 1]] }, { names: true }, 0],
            ['en elev føjet til en undgåelse', { separations: [[0, 1, 2]] }, { separations: [[0, 1]] }, {}, 1],
            ['backuppens undgåelse er større', { separations: [[0, 1]] }, { separations: [[0, 1, 2]] }, {}, 0],
            ['undgåelsen står som tre par', { separations: [[0, 1, 2]] }, { separations: [[0, 1], [1, 2], [0, 2]] }, {}, 0],
            ['Skal sammen gennem en fælles elev', { togetherGroups: [[0, 1, 2]] }, { togetherGroups: [[0, 1], [1, 2]] }, {}, 0],
            ['Gerne med én af: en anden hovedperson', { preferGroups: [[0, 1]] }, { preferGroups: [[1, 0]] }, {}, 1],
            ['Undgå er ikke Skal sammen', { separations: [[0, 1]] }, { togetherGroups: [[0, 1]] }, {}, 1],
            ['en elev slettet siden backuppen', { separations: [[0, 1, 2]], togetherGroups: [[0, 1, 2]], preferGroups: [[0, 1, 2]] },
                { separations: [[0, 1, 2]], togetherGroups: [[0, 1, 2]], preferGroups: [[0, 1, 2]] }, { gone: 2 }, 0],
            ['en aftale med kun én elev tilbage', { separations: [[0, 2]], togetherGroups: [[0, 2]], preferGroups: [[0, 2]] }, {}, { gone: 2 }, 0],
            ['Gerne med én af uden sin hovedperson', { preferGroups: [[2, 0, 1]] }, {}, { gone: 2 }, 0],
            ['aftaler, kun backuppen har', {}, { separations: [[0, 1]] }, {}, 0],
        ])('%s', async (_, have, inFile, opts, count) => {
            const { file, backup } = make(have, inFile, opts);
            const expected = count ? [{ filename: file, count }] : [];
            expect((await inspectBackup(backup)).agreementsAtRisk).toEqual(expected);
            for (const collisionMode of ['skip', 'rename']) {
                expect((await restoreBackup(backup, { collisionMode })).lostAgreements).toEqual([]);
            }
            expect((await restoreBackup(backup, { collisionMode: 'overwrite' })).lostAgreements).toEqual(expected);
        });

        it('en aftale i backuppen, der ikke kan læses, tæller ikke som med', async () => {
            const { file, backup } = make({ separations: [[0, 1]] }, {});
            backup[0].separations = [null, { ids: 'Anna' }];
            expect((await inspectBackup(backup)).agreementsAtRisk).toEqual([{ filename: file, count: 1 }]);
        });
    });

    // En backup i nyt format bærer klassens gemte sessioner, som de var, da
    // den blev taget. "Overskriv mine" rydder klassens Historik og lægger
    // backuppens ind. Sessioner, læreren har gemt EFTER backuppen, er derfor
    // væk bagefter. Før 292. gennemsyn sagde hverken vinduet eller
    // kvitteringen det; `emptied` gælder kun backups helt uden felterne.
    const sessionMeta = (id, date, name) => ({ id, date, name, type: 'STANDARD_ONLY' });
    const storeSessions = (file, metas) => {
        localStorage.setItem(`grupdk_history_${file}`, JSON.stringify(metas));
        metas.forEach(m => localStorage.setItem(`grupdk_session_${m.id}`, JSON.stringify({ ...m, groups: [] })));
    };
    const backupWith = (file, metas) => {
        const [entry] = BACKUP(file, 'Bo');
        return [{
            ...entry, groups: null, groupTopics: {}, history: metas,
            sessions: Object.fromEntries(metas.map(m => [m.id, { ...m, groups: [] }])),
        }];
    };

    it('sessioner gemt efter backuppen siges både før og efter "Overskriv mine"', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        const old = sessionMeta('s1', '2026-12-01T10:00:00.000Z', 'Uge 1');
        storeSessions(file, [old,
            sessionMeta('s2', '2026-12-03T10:00:00.000Z', 'Uge 2'),
            sessionMeta('s3', '2026-12-05T10:00:00.000Z', 'Uge 3')]);
        const backup = backupWith(file, [old]);

        const inspected = await inspectBackup(backup);
        expect(inspected.sessionsAtRisk).toEqual([{ filename: file, count: 2 }]);

        const res = await restoreBackup(backup, { collisionMode: 'overwrite' });
        expect(res.lostSessions).toEqual([{ filename: file, count: 2 }]);
        expect(res.emptied).toEqual([]);
    });

    it('en klasse, der allerede er gendannet fra samme backup, mister intet (nye id\'er)', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        const metas = [sessionMeta('s1', '2026-12-01T10:00:00.000Z', 'Uge 1'),
            sessionMeta('s2', '2026-12-03T10:00:00.000Z', 'Uge 2')];
        const backup = backupWith(file, metas);
        // Første gendannelse giver sessionerne nye id'er (writeClassExtras).
        await restoreBackup(backup, { collisionMode: 'overwrite' });
        const stored = JSON.parse(localStorage.getItem(`grupdk_history_${file}`));
        expect(stored.map(m => m.id)).not.toContain('s1');
        // Læreren omdøber en af dem i Historik. Det er stadig samme session.
        stored[0].name = 'Uge 1 (rettet)';
        localStorage.setItem(`grupdk_history_${file}`, JSON.stringify(stored));

        expect((await inspectBackup(backup)).sessionsAtRisk).toEqual([]);
        const res = await restoreBackup(backup, { collisionMode: 'overwrite' });
        expect(res.lostSessions).toEqual([]);
    });

    // Elever, læreren har tilføjet efter backuppen, forsvinder også ved
    // "Overskriv mine". Vinduet skal sige det (410. gennemsyn).
    const localRows = (file) => classStore.getClass(file).content.data;
    const backupOfRows = (file, rows) => [{ ...BACKUP(file, 'Bo')[0], data: rows }];

    it('en elev tilføjet efter backuppen tælles i studentsAtRisk', async () => {
        classStore.createClass('3a', 'Navn\nAnna\nBo\nCille\n', true);
        const file = classStore.getClasses()[0].filename;
        const rows = localRows(file);
        // Backuppen er taget, før Cille kom til: samme _rowId'er for de to andre.
        const backup = backupOfRows(file, rows.slice(0, 2));
        expect((await inspectBackup(backup)).studentsAtRisk).toEqual([{ filename: file, count: 1 }]);
    });

    // Kvitteringen efter "Overskriv mine" siger, hvem der blev fjernet
    // (414. gennemsyn). Navnene læses før skrivningen.
    it('"Overskriv mine" svarer med navnene på de fjernede elever', async () => {
        classStore.createClass('3a', 'Navn\nAnna\nBo\nCille\n', true);
        const file = classStore.getClasses()[0].filename;
        const rows = localRows(file);
        const res = await restoreBackup(backupOfRows(file, rows.slice(0, 2)), { collisionMode: 'overwrite' });
        expect(res.lostStudents).toEqual([{ filename: file, names: ['Cille'] }]);
        expect(localRows(file).map(r => r.Navn)).toEqual(['Anna', 'Bo']);
    });

    it('"Importér som kopi" og "Spring over" melder ingen fjernede elever', async () => {
        classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
        const file = classStore.getClasses()[0].filename;
        for (const collisionMode of ['rename', 'skip']) {
            const res = await restoreBackup(backupOfRows(file, []), { collisionMode });
            expect(res.lostStudents).toEqual([]);
        }
    });

    it('samme navne med nye _rowId\'er (klassen oprettet på ny) mister ingen', async () => {
        classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
        const file = classStore.getClasses()[0].filename;
        const backup = backupOfRows(file, [
            { Navn: ' anna ', _rowId: 'x1' }, { Navn: 'Bo', _rowId: 'x2' },
        ]);
        expect((await inspectBackup(backup)).studentsAtRisk).toEqual([]);
    });

    it('samme _rowId med et rettet navn mister ingen', async () => {
        classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
        const file = classStore.getClasses()[0].filename;
        const rows = localRows(file);
        const backup = backupOfRows(file, rows.map(r => ({ ...r, Navn: r.Navn + ' Holm' })));
        expect((await inspectBackup(backup)).studentsAtRisk).toEqual([]);
    });

    // To elever med samme navn: backuppen har kun den ene. Navnet må ikke
    // dække begge (412. gennemsyn).
    it('to ens navne, men backuppen har kun den ene: én tælles som tabt', async () => {
        classStore.createClass('3a', 'Navn\nAnna Holm\nAnna Holm\nBo\n', true);
        const file = classStore.getClasses()[0].filename;
        const rows = localRows(file);
        // Ny klasse fra samme liste: nye _rowId'er, så kun navnet parrer.
        const fresh = [{ Navn: 'Anna Holm', _rowId: 'n1' }, { Navn: 'Bo', _rowId: 'n2' }];
        expect((await inspectBackup(backupOfRows(file, fresh))).studentsAtRisk)
            .toEqual([{ filename: file, count: 1 }]);
        // Samme _rowId for den første Anna: den anden mangler stadig.
        const byId = [rows[0], { Navn: 'Bo', _rowId: 'n2' }];
        expect((await inspectBackup(backupOfRows(file, byId))).studentsAtRisk)
            .toEqual([{ filename: file, count: 1 }]);
        // Begge med (den ene på id, den anden på navn): intet tab.
        const both = [rows[0], { Navn: 'Anna Holm', _rowId: 'n9' }, rows[2]];
        expect((await inspectBackup(backupOfRows(file, both))).studentsAtRisk).toEqual([]);
    });

    // Fornavn og Efternavn i hver sin kolonne (464. gennemsyn). Vis står på
    // Fornavn, og før parrede advarslen kun på den: Emil Berg i klassen så
    // ud til at være med, fordi backuppen havde en Emil (Emil Hansen).
    it('Fornavn og Efternavn: en anden Emil i backuppen dækker ikke Emil Berg', async () => {
        classStore.createClass('3a', 'Fornavn,Efternavn\nEmil,Berg\nAnna,Holm\n', true);
        const file = classStore.getClasses()[0].filename;
        expect(classStore.getClass(file).content.id_column).toBe('Fornavn');
        // Klassen er oprettet på ny siden backuppen: kun navnene parrer.
        const backup = backupOfRows(file, [
            { Fornavn: 'Emil', Efternavn: 'Hansen', _rowId: 'x1' },
            { Fornavn: 'anna', Efternavn: ' Holm ', _rowId: 'x2' },
        ]);
        expect((await inspectBackup(backup)).studentsAtRisk).toEqual([{ filename: file, count: 1 }]);
        const res = await restoreBackup(backup, { collisionMode: 'overwrite' });
        // Kvitteringen nævner hele navnet, ikke kun "Emil".
        expect(res.lostStudents).toEqual([{ filename: file, names: ['Emil Berg'] }]);
    });

    it('Fornavn og Efternavn: en gammel backup uden Efternavn parrer på Vis-kolonnen som før', async () => {
        classStore.createClass('3a', 'Fornavn,Efternavn\nEmil,Berg\nAnna,Holm\n', true);
        const file = classStore.getClasses()[0].filename;
        const backup = backupOfRows(file, [{ Fornavn: 'Emil', _rowId: 'x1' }, { Fornavn: 'Anna', _rowId: 'x2' }]);
        expect((await inspectBackup(backup)).studentsAtRisk).toEqual([]);
    });

    // Et kort navn kan være det samme for to elever på hver sin tid: "Emil"
    // var Emil Hansen i backuppen og er Emil Berg i klassen nu (464.).
    it('Vis på Kort navn: parrer på de fulde navne, ikke på det korte', async () => {
        classStore.createClass('3a', 'Navn,Kort navn\nEmil Berg,Emil\nAnna Holm,Anna\n', true);
        const file = classStore.getClasses()[0].filename;
        const cls = classStore.getClass(file);
        if (cls.content.id_column !== 'Kort navn') {
            classStore.updateClass(file, { ...cls.content, id_column: 'Kort navn' });
        }
        expect(classStore.getClass(file).content.id_column).toBe('Kort navn');
        const backup = backupOfRows(file, [
            { Navn: 'Emil Hansen', 'Kort navn': 'Emil', _rowId: 'x1' },
            { Navn: 'Anna Holm', 'Kort navn': 'Anna H', _rowId: 'x2' },
        ]);
        const res = await restoreBackup(backup, { collisionMode: 'overwrite' });
        expect(res.lostStudents).toEqual([{ filename: file, names: ['Emil Berg'] }]);
    });

    // En elev, der kun har et navn i "Kort navn" (624. gennemsyn).
    it('Vis på Kort navn: en elev uden Navn parres og nævnes på det korte navn', async () => {
        classStore.createClass('3a', 'Navn,Kort navn\nAnna Holm,Anna\n', true);
        const file = classStore.getClasses()[0].filename;
        const cls = classStore.getClass(file);
        classStore.updateClass(file, { ...cls.content, id_column: 'Kort navn',
            data: [...cls.content.data, { Navn: '', 'Kort navn': 'Theo Sen', _rowId: 't1' }, { Navn: '', 'Kort navn': 'Selma Ny', _rowId: 't2' }] });
        const backup = backupOfRows(file, [
            { Navn: 'Anna Holm', 'Kort navn': 'Anna', _rowId: 'x1' },
            { Navn: '', 'Kort navn': 'Selma Ny', _rowId: 'x2' },
        ]);
        const res = await restoreBackup(backup, { collisionMode: 'overwrite' });
        expect(res.lostStudents).toEqual([{ filename: file, names: ['Theo Sen'] }]);
    });

    it('står klassen to gange i filen, tælles tabet kun for den første udgave', async () => {
        classStore.createClass('3a', 'Navn\nAnna\nBo\n', true);
        const file = classStore.getClasses()[0].filename;
        const rows = localRows(file);
        const old = sessionMeta('s1', '2026-12-01T10:00:00.000Z', 'Uge 1');
        storeSessions(file, [old]);
        // Første udgave har alt; den anden (som gendannes som kopi) mangler alt.
        const first = { ...backupWith(file, [old])[0], data: rows };
        const second = { ...backupWith(file, [])[0], data: [{ Navn: 'Ny', _rowId: 'z' }] };
        const inspected = await inspectBackup([first, second]);
        expect(inspected.studentsAtRisk).toEqual([]);
        expect(inspected.sessionsAtRisk).toEqual([]);
    });

    it('en gammel backup uden felterne siges kun én gang (emptied, ikke også lostSessions)', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        storeSessions(file, [sessionMeta('s9', '2026-12-05T10:00:00.000Z', 'Uge 3')]);

        const res = await restoreBackup(BACKUP(file, 'Bo'), { collisionMode: 'overwrite' });

        expect(res.emptied).toEqual([{ filename: file, hadGroups: false, hadSessions: true }]);
        expect(res.lostSessions).toEqual([]);
    });

    it('"Importér som kopi" og "Spring over" melder ingen tabte sessioner', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        storeSessions(file, [sessionMeta('s9', '2026-12-05T10:00:00.000Z', 'Uge 3')]);
        for (const collisionMode of ['rename', 'skip']) {
            const res = await restoreBackup(backupWith(file, []), { collisionMode });
            expect(res.lostSessions).toEqual([]);
        }
        expect(JSON.parse(localStorage.getItem(`grupdk_history_${file}`))).toHaveLength(1);
    });

    it('omdøbning ved sammenstød rører ikke den eksisterende klasses grupper', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        localStorage.setItem(`grupdk_groups_${file}`, JSON.stringify({ standard: [], matrix: null }));

        const res = await restoreBackup(BACKUP(file, 'Bo'), { collisionMode: 'rename' });

        expect(res.written).toBe(1);
        // Den gamle klasse er urørt — backuppen landede under et nyt navn.
        expect(localStorage.getItem(`grupdk_groups_${file}`)).not.toBeNull();
        expect(classStore.getClass(file).content.data[0].Navn).toBe('Anna');
    });
});

// Import fra Excel/CSV har altid afvist ulæselige rækker og for store hold.
// Gendannelse fra backup gik uden om begge dele og skrev direkte i lageret.
describe('inspectBackup — en ødelagt backup skal afvises, ikke gemmes', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    it('afviser en klasse hvis elevrækker ikke er objekter', async () => {
        const res = await inspectBackup([{
            filename: '3a.csv', name: '3.a', data: ['Anna', 'Bo'],
        }]);

        expect(res.valid).toHaveLength(0);
        expect(res.invalid[0].reason).toContain('objekter');
    });

    // 595. gennemsyn: med "+ Elev" kan en klasse komme over importens 500, og så
    // blev dens egen backup afvist. Hele turen: klasse, backup, tom browser, gendan.
    it('en klasse, der er vokset over importgrænsen, kan gendannes fra sin egen backup', async () => {
        const list = Array.from({ length: 500 }, (_, i) => `Elev ${i}`).join('\n');
        const { filename } = classStore.createClass('Årgang', `Navn\n${list}\n`, true);
        const content = classStore.getClass(filename).content;
        content.data.unshift({ Navn: 'Ny Elev', _rowId: 'ny' });
        classStore.updateClass(filename, content);
        const { data } = await exportClasses([filename]);
        localStorage.clear();
        classStore._invalidateClassesCache();

        const inspected = await inspectBackup(JSON.parse(JSON.stringify(data)));
        expect(inspected.invalid).toEqual([]);
        const res = await restoreBackup(inspected.valid);
        expect(res.written).toBe(1);
        expect(classStore.getClass(filename).content.data).toHaveLength(501);
    });

    it('afviser en klasse med flere elever end backuppens grænse', async () => {
        const data = Array.from({ length: 2001 }, (_, i) => ({ Navn: `Elev ${i}` }));
        const res = await inspectBackup([{ filename: '3a.csv', name: '3.a', data }]);

        expect(res.valid).toHaveLength(0);
        expect(res.invalid[0].reason).toContain('2001');
    });

    it('lader en almindelig klasse passere', async () => {
        const res = await inspectBackup([{
            filename: '3a.csv', name: '3.a', data: [{ Navn: 'Anna', _rowId: 'r1' }],
        }]);

        expect(res.valid).toHaveLength(1);
        expect(res.invalid).toHaveLength(0);
    });
});

// Navnet i menuen ligger UDEN FOR klassens `content`, så det følger ikke med
// de felter et almindeligt gem skriver. Gendannelsen opretter klassen forfra,
// og indtil 6/9 fandt updateClass() derfor selv på et navn ud fra filnavnet:
// "3.b Samfundsfag A" kom tilbage som "3_b_samfundsfag_a" — netop i den
// browser hvor backuppen var det eneste, læreren havde tilbage.
describe('restoreBackup — klassens navn følger med tilbage', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    it('en gendannet klasse hedder det den hed, ikke sit filnavn', async () => {
        const res = await restoreBackup([{
            filename: '3_b_samfundsfag_a.csv',
            name: '3.b Samfundsfag A',
            data: [{ Navn: 'Anna', _rowId: 'r1' }],
            rules: [],
            id_column: 'Navn',
        }], { collisionMode: 'overwrite' });

        expect(res.written).toBe(1);
        expect(classStore.getClasses()[0].name).toBe('3.b Samfundsfag A');
    });

    it('"Erstat" lader også backuppens navn træde i stedet', async () => {
        classStore.createClass('3b', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;

        await restoreBackup([{
            filename: file, name: '3.b Samfundsfag A',
            data: [{ Navn: 'Bo', _rowId: 'r1' }], rules: [], id_column: 'Navn',
        }], { collisionMode: 'overwrite' });

        expect(classStore.getClasses()[0].name).toBe('3.b Samfundsfag A');
    });

    it('"Behold begge" mærker den gendannede kopi, så de to kan skelnes', async () => {
        classStore.createClass('3b', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;

        await restoreBackup([{
            filename: file, name: '3.b Samfundsfag A',
            data: [{ Navn: 'Bo', _rowId: 'r1' }], rules: [], id_column: 'Navn',
        }], { collisionMode: 'rename' });

        const names = classStore.getClasses().map(c => c.name);
        expect(names).toHaveLength(2);
        expect(names).toContain('3.b Samfundsfag A (gendannet)');
    });

    it('et almindeligt gem rører ikke navnet — heller ikke efter et omdøb', async () => {
        classStore.createClass('3b', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        classStore.renameClass(file, 'Mit eget navn');

        await api.saveClassData(file, { data: [{ Navn: 'Anna', _rowId: 'r1' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(classStore.getClasses()[0].name).toBe('Mit eget navn');
    });
});

// Gerne med én af (ny 2/12 2026) ligger kun i lærerens browser. Backuppen er
// eneste kopi, så aftalen skal hele vejen: gem, eksport, tjek og gendannelse,
// både ved "Erstat" og ved "Behold begge" (182. gennemsyn).
describe('restoreBackup — Gerne med én af kommer med tilbage', () => {
    const PREFER = [{ ids: ['r1', 'r2', 'r3'], timestamp: 1 }];
    let file;
    beforeEach(async () => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        // Fanens "sidst sete udgave" er fælles for testene. Uden nulstilling
        // ligner gemmet nedenfor "intet nyt" (_hasOwnChange) i test nr. 2.
        classStore._seenModified.clear();
        classStore._seenContent.clear();
        window.notifyError = () => {};
        classStore.createClass('3b', 'Navn\nAnna\nBo\nAli\n', true);
        file = classStore.getClasses()[0].filename;
        const data = classStore.getClass(file).content.data.map((row, i) => ({ ...row, _rowId: `r${i + 1}` }));
        await api.saveClassData(file, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {}, preferGroups: PREFER });
        expect(classStore.getClass(file).content.preferGroups).toEqual(PREFER);
    });

    async function backupEntries() {
        const exported = await exportClasses([file]);
        // Som filen: tekst og tilbage, og gennem samme tjek som "Import & backup".
        const inspected = await inspectBackup(JSON.parse(JSON.stringify(exported.data)));
        expect(inspected.invalid).toEqual([]);
        return inspected.valid;
    }

    it('"Erstat" giver aftalen tilbage, også efter den er slettet i appen', async () => {
        const entries = await backupEntries();
        const cls = classStore.getClass(file).content;
        await api.saveClassData(file, { data: cls.data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {}, preferGroups: [] });
        expect(classStore.getClass(file).content.preferGroups).toEqual([]);

        const res = await restoreBackup(entries, { collisionMode: 'overwrite' });
        expect(res.written).toBe(1);
        expect(classStore.getClass(file).content.preferGroups).toEqual(PREFER);
    });

    it('"Behold begge" giver kopien aftalen og lader originalen stå', async () => {
        const entries = await backupEntries();
        const res = await restoreBackup(entries, { collisionMode: 'rename' });
        const copy = res.writtenFilenames.find(f => f !== file);
        expect(classStore.getClass(copy).content.preferGroups).toEqual(PREFER);
        expect(classStore.getClass(file).content.preferGroups).toEqual(PREFER);
    });

    it('i en tom browser kommer aftalen med', async () => {
        const entries = await backupEntries();
        localStorage.clear();
        classStore._invalidateClassesCache();
        await restoreBackup(entries, { collisionMode: 'overwrite' });
        expect(classStore.getClass(file).content.preferGroups).toEqual(PREFER);
    });
});

// En backup er tekst, som alle kan rette i. Før blev regler, aftaler, grupper
// og emner skrevet, bare den yderste form passede ("rules er en liste"), og
// en sonde med 23 forkerte former fandt fire, der gav en grøn kvittering og
// en klasse, der ikke virkede (121. gennemsyn, tematik 112). Nu gendannes
// eleverne altid, og det, der ikke har formen, lades ude og nævnes.
describe('restoreBackup — forkerte former inde i en klasse', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    const ENTRY = (extra) => ({ ...BACKUP('form.csv', 'Form')[0], ...extra });

    it('regler og "Undgå hinanden"-aftaler uden formen lades ude og nævnes', async () => {
        const good = { type: 'distribute', column: 'Navn' };
        const res = await restoreBackup([ENTRY({
            rules: [null, good, 'abc', { type: 42 }],
            matrixRules: [{ column: { x: 1 } }],
            separations: [null, { ids: 'r1' }, { ids: ['r1', 'r2'] }, { ids: ['Anna', 7, null] }],
        })], { collisionMode: 'overwrite' });

        expect(res.written).toBe(1);
        const stored = classStore.getClass('form.csv').content;
        expect(stored.data[0].Navn).toBe('Form');
        expect(stored.rules).toEqual([good]);
        expect(stored.matrixRules).toEqual([]);
        // En aftale med et tal eller et hul i listen beholdes — kun formen
        // { ids: [...] } kræves (gamle klasser kan have elevnavne dér).
        expect(stored.separations).toEqual([{ ids: ['r1', 'r2'] }, { ids: ['Anna', 7, null] }]);
        expect(res.partial).toEqual([expect.objectContaining({
            filename: 'form.csv', parts: ['nogle regler', 'nogle "Undgå hinanden"-aftaler'],
        })]);
    });

    // Før afviste tjekket HELE klassen (også eleverne), hvis én Skal sammen-
    // eller Gerne med én af-aftale havde forkert form, eller et id var et tal.
    // En ødelagt "Undgå hinanden" blev bare ladt ude (183. gennemsyn, (223)).
    it('Skal sammen og Gerne med én af uden formen lades ude og nævnes, eleverne kommer ind', async () => {
        const entry = ENTRY({
            togetherGroups: [null, { ids: 'r1' }, { ids: ['r1', 'r2'] }, { ids: ['r1', 7] }],
            preferGroups: [null, { ids: ['r1', 'r2'] }],
        });
        const inspected = await inspectBackup([entry]);
        expect(inspected.invalid).toEqual([]);

        const res = await restoreBackup([entry], { collisionMode: 'overwrite' });
        expect(res.written).toBe(1);
        const stored = classStore.getClass('form.csv').content;
        expect(stored.data[0].Navn).toBe('Form');
        // Et tal i listen er ikke en grund til at miste aftalen (String(id) overalt).
        expect(stored.togetherGroups).toEqual([{ ids: ['r1', 'r2'] }, { ids: ['r1', 7] }]);
        expect(stored.preferGroups).toEqual([{ ids: ['r1', 'r2'] }]);
        expect(res.partial).toEqual([expect.objectContaining({
            filename: 'form.csv',
            parts: ['nogle "Skal sammen"-aftaler', 'nogle "Gerne med én af"-aftaler'],
        })]);
    });

    // Modstykket: er feltet slet ikke en liste, ville keepShaped give en tom
    // liste uden at tælle noget, og aftalerne forsvandt uden et ord. Den
    // indgang afvises stadig, så læreren ser det før gendannelsen.
    it('Skal sammen eller Gerne med én af, der ikke er en liste, afviser stadig indgangen', async () => {
        for (const extra of [{ togetherGroups: { ids: ['r1'] } }, { preferGroups: 'r1,r2' }]) {
            const inspected = await inspectBackup([ENTRY(extra)]);
            expect(inspected.valid).toEqual([]);
            expect(inspected.invalid).toHaveLength(1);
        }
    });

    it('grupper uden formen skrives ikke, og kvitteringen siger det', async () => {
        for (const groups of [{ standard: 'abc' }, { standard: [null] },
            { standard: [{ name: 'Gruppe 1', members: 'r1' }] }, { matrix: [{ name: 'M', members: [null] }] }]) {
            localStorage.clear();
            classStore._invalidateClassesCache();
            const res = await restoreBackup([ENTRY({ groups })], { collisionMode: 'overwrite' });
            expect(res.written).toBe(1);
            expect(localStorage.getItem('grupdk_groups_form.csv')).toBeNull();
            expect(res.partial[0].parts).toEqual(['grupper']);
        }
    });

    it('rigtige grupper og emner kommer stadig med', async () => {
        const groups = { standard: [{ name: 'Group 1', members: ['r1', { id: 'r2', name: 'Bo' }] }], matrix: null };
        const res = await restoreBackup([ENTRY({ groups, groupTopics: { 'S_Group 1': 'Klima', 'S_Group 2': null } })],
            { collisionMode: 'overwrite' });
        expect(res.partial).toEqual([]);
        expect(JSON.parse(localStorage.getItem('grupdk_groups_form.csv'))).toEqual(groups);
        expect(JSON.parse(localStorage.getItem('grupdk_topics_form.csv'))).toEqual({ 'S_Group 1': 'Klima', 'S_Group 2': null });
    });

    it('emner, der ikke er tekst, skrives ikke', async () => {
        const res = await restoreBackup([ENTRY({ groupTopics: { 'S_Group 1': { a: 1 } } })],
            { collisionMode: 'overwrite' });
        expect(localStorage.getItem('grupdk_topics_form.csv')).toBeNull();
        expect(res.partial[0].parts).toEqual(['emner']);
    });

    it('"Overskriv mine" med ødelagte grupper melder, at klassens egne er væk', async () => {
        classStore.createClass('3a', 'Navn\nAnna\n', true);
        const file = classStore.getClasses()[0].filename;
        localStorage.setItem(`grupdk_groups_${file}`, JSON.stringify({
            standard: [{ name: 'Gruppe 1', members: ['r1'] }], matrix: null,
        }));
        const [entry] = BACKUP(file, 'Bo');
        const res = await restoreBackup([{ ...entry, groups: { standard: [null] } }],
            { collisionMode: 'overwrite' });
        expect(res.partial).toEqual([expect.objectContaining({ filename: file, parts: ['grupper'], replacedGroups: true })]);

        // Havde klassen INGEN grupper, er der intet fjernet at melde om.
        localStorage.removeItem(`grupdk_groups_${file}`);
        const none = await restoreBackup([{ ...entry, groups: { standard: [null] } }],
            { collisionMode: 'overwrite' });
        expect(none.partial[0].parts).toEqual(['grupper']);
        expect(none.partial[0].replacedGroups).toBeUndefined();

        // Som kopi rører den ikke klassens egne grupper — intet at melde.
        localStorage.setItem(`grupdk_groups_${file}`, JSON.stringify({
            standard: [{ name: 'Gruppe 1', members: ['r1'] }], matrix: null,
        }));
        const copy = await restoreBackup([{ ...entry, groups: { standard: [null] } }],
            { collisionMode: 'rename' });
        expect(copy.partial[0].replacedGroups).toBeUndefined();
    });
});

// 490. gennemsyn: writeClassExtras siger, hvor mange sessioner lofterne (50
// sessioner, 90 dage) tog, men en mutant, der lod restoreBackup glemme tallet,
// overlevede. Kvitteringen ville så sige "gendannet" uden at nævne tabet.
// To klasser, så tallene lægges sammen og ikke bare den sidste står.
describe('restoreBackup — sessioner, lofterne tog, tælles på tværs af klasser', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });

    it('lægger tallene fra hver klasse sammen', async () => {
        const old = new Date(Date.now() - 200 * 24 * 3600 * 1000).toISOString();
        const recent = new Date().toISOString();
        const entry = (filename, metas) => ({
            filename,
            name: filename.replace(/\.csv$/, ''),
            data: [{ Navn: 'Bo', _rowId: 'r1' }],
            columns: ['Navn'],
            rules: [],
            id_column: 'Navn',
            groups: null,
            groupTopics: {},
            history: metas,
            sessions: Object.fromEntries(metas.map(m => [m.id, { ...m, groups: [] }])),
        });
        const meta = (id, date) => ({ id, date, name: id, type: 'STANDARD_ONLY' });
        const res = await restoreBackup([
            entry('3a.csv', [meta('a1', old), meta('a2', recent)]),
            entry('3b.csv', [meta('b1', old), meta('b2', old), meta('b3', recent)]),
        ], { collisionMode: 'overwrite' });

        expect(res.written).toBe(2);
        expect(res.prunedSessions).toBe(3);
    });
});

describe('restoreBackup: et navn, en anden klasse har, får et tal bag (571. gennemsyn)', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });
    const names = () => classStore.getClasses().map(c => c.name);

    it('en backup fra en anden computer med "3.a" under et andet filnavn giver "3.a (2)" og siger det', async () => {
        classStore.createClass('3.a', 'Navn\nAnna\n', true);
        const res = await restoreBackup(BACKUP('anden_computer.csv', '3.a'), { collisionMode: 'rename' });
        expect(names()).toEqual(['3.a', '3.a (2)']);
        expect(res.renamedTaken).toEqual([{ from: '3.a', to: '3.a (2)' }]);
    });

    it('samme backup to gange med "Behold begge" giver ikke to ens "(gendannet)"', async () => {
        const c = classStore.createClass('3.a', 'Navn\nAnna\n', true);
        await restoreBackup(BACKUP(c.filename, '3.a'), { collisionMode: 'rename' });
        await restoreBackup(BACKUP(c.filename, '3.a'), { collisionMode: 'rename' });
        expect(names()).toEqual(['3.a', '3.a (gendannet)', '3.a (gendannet) (2)']);
    });

    it('"Overskriv mine" beholder navnet: klassen, der skrives oven i, tæller ikke', async () => {
        const c = classStore.createClass('3.a', 'Navn\nAnna\n', true);
        const res = await restoreBackup(BACKUP(c.filename, '3.A'), { collisionMode: 'overwrite' });
        expect(names()).toEqual(['3.A']);
        expect(res.renamedTaken).toEqual([]);
    });

    // 595. gennemsyn: "3.a" er omdøbt siden backuppen, og en ny klasse hedder "3.a".
    // Filnavnet følger ikke med et omdøb, så backuppen rammer den omdøbte.
    it('inspectBackup siger, hvad en omdøbt klasse hedder her', async () => {
        const old = classStore.createClass('3.a', 'Navn\nAnna\n', true);
        const backup = BACKUP(old.filename, '3.a');
        expect((await inspectBackup(backup)).renamedHere).toEqual([]);
        classStore.renameClass(old.filename, '3.a sidste år');
        classStore.createClass('3.a', 'Navn\nBo\n', true);
        const res = await inspectBackup(backup);
        expect(res.collisions).toEqual([old.filename]);
        expect(res.renamedHere).toEqual([{ filename: old.filename, name: '3.a sidste år', backupName: '3.a' }]);
        // Kun store og små bogstaver til forskel er ikke et andet navn.
        expect((await inspectBackup(BACKUP(old.filename, '3.A SIDSTE ÅR'))).renamedHere).toEqual([]);
    });

    it('en omdøbt klasse, der ikke kunne overskrives, nævnes ved sit navn her', async () => {
        const old = classStore.createClass('3.a', 'Navn\nAnna\n', true);
        classStore.renameClass(old.filename, '3.a sidste år');
        classStore.createClass('3.a', 'Navn\nBo\n', true);
        const write = vi.spyOn(classStore, '_saveClasses').mockReturnValue(false);
        const res = await restoreBackup(BACKUP(old.filename, '3.a'), { collisionMode: 'overwrite' });
        write.mockRestore();
        expect(res.failed.map(f => f.name)).toEqual(['3.a sidste år']);
    });

    it('en klasse, der ikke kunne skrives, meldes hverken som omdøbt eller som kopi', async () => {
        classStore.createClass('3.a', 'Navn\nAnna\n', true);
        const write = vi.spyOn(classStore, '_saveClasses').mockReturnValue(false);
        const res = await restoreBackup(BACKUP('anden_computer.csv', '3.a'), { collisionMode: 'overwrite' });
        write.mockRestore();
        expect(res.written).toBe(0);
        expect(res.failed).toHaveLength(1);
        expect(res.renamedTaken).toEqual([]);
        expect(res.repeatedInFile).toEqual([]);
    });
});
