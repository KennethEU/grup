// Hele klassen tur-retur gennem backup-filen (349. gennemsyn).
//
// De andre backup-tests tjekker ét felt ad gangen. Denne sammenligner HELE
// backuppen af klassen før og efter en gendannelse. Et nyt klassefelt skal
// med tre steder (autoSave, updateClass og restoreBackup). Glemmes det i
// gendannelsen, står det i filen, men ikke i klassen bagefter, og så fejler
// testen her, uden at nogen har skullet huske at skrive en ny test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classStore } from './classStore.js';
import { exportClasses, restoreBackup } from './backup.js';
import { state } from './state.js';
import { autoSave } from './classActions.js';

beforeEach(() => {
    localStorage.clear();
    classStore._invalidateClassesCache();
    classStore._seenModified.clear();
    classStore._seenContent.clear();
    window.notifyError = () => {};
});

// En klasse, hvor hvert felt har et indhold, der ikke er standardværdien.
// Navnene er opdigtede.
const now = new Date().toISOString();
const content = {
    data: [
        { Navn: 'Anna', Niveau: 'Høj', _rowId: 'r1' },
        { Navn: 'Bo', Niveau: 'Lav', _rowId: 'r2', _excluded: true },
    ],
    columns: ['Navn', 'Niveau'],
    rules: [{ type: 'distribute', column: 'Niveau', value: '' }],
    id_column: 'Navn',
    separations: [{ ids: ['r1', 'r2'] }],
    togetherGroups: [{ ids: ['r1', 'r2'] }],
    preferGroups: [{ ids: ['r2', 'r1'] }],
    settings: { groupTarget: '2', displayColumn: 'Navn' },
    matrixSettings: { size: 3 },
    matrixRules: [{ type: 'cluster', column: 'Niveau', value: '' }],
    topics: ['Klima'],
    columnOrders: { Niveau: ['Lav', 'Høj'] },
    hiddenColumns: ['Niveau'],
    scaleNotes: { Niveau: { outside: ['Middel'], categories: ['Lav', 'Høj'] } },
};

function seed() {
    localStorage.setItem('grupdk_classes', JSON.stringify([
        { filename: '3a.csv', name: '3.a', last_modified: now, content },
    ]));
    localStorage.setItem('grupdk_groups_3a.csv', JSON.stringify({
        standard: [{ name: 'Gruppe 1', members: ['r1', 'r2'] }], matrix: [], matrixStale: true,
    }));
    localStorage.setItem('grupdk_topics_3a.csv', JSON.stringify({ 'S_Gruppe 1': 'Klima' }));
    localStorage.setItem('grupdk_history_3a.csv', JSON.stringify([{ id: 's1', date: now, name: 'Første' }]));
    localStorage.setItem('grupdk_session_s1', JSON.stringify({
        id: 's1', groups: [{ name: 'Gruppe 1', members: [{ id: 'r1', name: 'Anna' }] }],
    }));
    classStore._invalidateClassesCache();
}

// Det, der med vilje er anderledes efter en gendannelse: tidsstemplet, og
// sessionerne får nye id'er (writeClassExtras i storage.js).
function comparable(cls) {
    const { last_modified: _stamp, history, sessions, ...rest } = cls;
    return {
        ...rest,
        history: history.map(({ id: _id, ...entry }) => entry),
        sessions: Object.values(sessions).map(({ id: _id, ...payload }) => payload),
    };
}

describe('hele klassen tur-retur gennem backup-filen', () => {
    it.each([
        ['i en tom browser', 'empty'],
        ['med Overskriv mine', 'overwrite'],
        ['med Importér som kopi', 'rename'],
    ])('%s er klassen den samme bagefter', async (_label, mode) => {
        seed();
        const exported = await exportClasses(['3a.csv']);
        // Som filen på disken: kun det, JSON kan bære.
        const file = JSON.parse(JSON.stringify(exported.data));

        if (mode === 'empty') {
            localStorage.clear();
            classStore._invalidateClassesCache();
        } else {
            // Læreren har ændret hvert felt efter backuppen. Så kan et felt,
            // gendannelsen glemmer, ikke skjule sig bag det, der stod i forvejen.
            classStore.updateClass('3a.csv', {
                data: [{ Navn: 'Cecilie', _rowId: 'r9' }], rules: [], id_column: null,
                separations: [], togetherGroups: [], preferGroups: [], settings: {},
                matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {}, hiddenColumns: [],
                scaleNotes: {},
            });
        }

        const res = await restoreBackup(file, { collisionMode: mode === 'rename' ? 'rename' : 'overwrite' });
        expect(res.written).toBe(1);
        expect(res.partial).toEqual([]);

        const again = await exportClasses(res.writtenFilenames);
        const before = comparable(file[0]);
        const after = comparable(again.data[0]);
        if (mode === 'rename') {
            // Kopien har sit eget filnavn og "(gendannet)" bag navnet.
            expect(after.name).toBe('3.a (gendannet)');
            before.filename = after.filename;
            before.name = after.name;
        }
        expect(after).toEqual(before);
    });
});

// Klassens felter er de samme de tre steder, der gemmer en klasse (511.
// gennemsyn). Tur-retur-testen herover ser kun de felter, `content` øverst
// har. Glemmes et nyt felt i autoSave, falder updateClass tilbage på det
// gemte (togetherGroups, preferGroups, hiddenColumns, scaleNotes), og
// lærerens ændring bliver aldrig gemt, uden en fejl. Sådan forsvandt
// hiddenColumns engang. Testene kender ingen feltnavne selv: de spørger
// updateClass, hvilke felter en klasse har i lageret, og kræver, at
// `content`, autoSave og gendannelsen har præcis de samme.
describe('klassens felter er de samme de tre steder', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        state.currentClass = null;
    });

    /** Felterne, updateClass skriver i lageret, når alle felter sendes med. */
    function storedFields() {
        seed();
        const res = classStore.updateClass('3a.csv', JSON.parse(JSON.stringify(content)));
        expect(res.success).toBe(true);
        const cls = JSON.parse(localStorage.getItem('grupdk_classes')).find(c => c.filename === '3a.csv');
        return Object.keys(cls.content).sort();
    }

    const sentKeys = (spy) => Object.keys(spy.mock.calls.at(-1)[1]).sort();

    it('testklassen øverst har hvert felt, updateClass gemmer', () => {
        expect(Object.keys(content).sort()).toEqual(storedFields());
    });

    it('autoSave sender præcis de felter, updateClass gemmer', async () => {
        const fields = storedFields();
        state.activeView = 'standard';
        state.displayColumn = 'Navn';
        state.currentClass = { filename: '3a.csv', name: '3.a', ...JSON.parse(JSON.stringify(content)) };
        const spy = vi.spyOn(classStore, 'updateClass');
        await autoSave();
        expect(spy).toHaveBeenCalled();
        expect(sentKeys(spy)).toEqual(fields);
    });

    it('gendannelsen fra backup sender præcis de felter, updateClass gemmer', async () => {
        const fields = storedFields();
        const file = JSON.parse(JSON.stringify((await exportClasses(['3a.csv'])).data));
        localStorage.clear();
        classStore._invalidateClassesCache();
        const spy = vi.spyOn(classStore, 'updateClass');
        const res = await restoreBackup(file, { collisionMode: 'overwrite' });
        expect(res.written).toBe(1);
        expect(sentKeys(spy)).toEqual(fields);
    });
});
