import { describe, it, expect, beforeEach } from 'vitest';
import { state } from './state.js';
import { studentById, homeGroupOriginById, sameNameDetailById, messageName } from './lookups.js';
import { saveTopic } from './storage.js';
import { ROW_ID } from './students.js';

// Opslagskortene er `computed`. Det interessante ved dem er ikke at de er
// hurtige — det er at de holder sig OPDATEREDE. En stale værdi her ville stå
// som et forkert navn eller et forkert oprindelses-badge på gruppekortet, og
// det ser ud som en fejl i grupperingen, ikke som en fejl i en cache.

describe('studentById', () => {
    beforeEach(() => {
        state.currentClass = {
            filename: 'test.json',
            data: [
                { [ROW_ID]: 'r1', Navn: 'Anna' },
                { [ROW_ID]: 'r2', Navn: 'Bo' },
            ],
        };
    });

    it('slår elevrækken op på dens _rowId', () => {
        expect(studentById.value.get('r1').Navn).toBe('Anna');
        expect(studentById.value.get('r99')).toBeUndefined();
    });

    it('opdager en tilføjet elev', () => {
        state.currentClass.data.push({ [ROW_ID]: 'r3', Navn: 'Clara' });
        expect(studentById.value.get('r3').Navn).toBe('Clara');
    });

    it('opdager en slettet elev', () => {
        state.currentClass.data.splice(0, 1);
        expect(studentById.value.get('r1')).toBeUndefined();
    });

    it('er tomt uden en klasse', () => {
        state.currentClass = null;
        expect(studentById.value.size).toBe(0);
    });
});

describe('homeGroupOriginById', () => {
    beforeEach(() => {
        localStorage.clear();
        state.currentClass = { filename: 'test.json', data: [] };
        state.storedStandardGroups = [
            { name: 'Gruppe 1', topic: null, members: ['r1', 'r2'] },
            { name: 'Gruppe 2', topic: null, members: [{ id: 'r3', name: 'Clara' }] },
        ];
    });

    it('bruger gruppens navn, når den ikke har noget emne', () => {
        expect(homeGroupOriginById.value.get('r1')).toBe('Gruppe 1');
        expect(homeGroupOriginById.value.get('r3')).toBe('Gruppe 2');
    });

    it('bruger emnet, når gruppen har et', () => {
        state.storedStandardGroups[0].topic = 'Klima';
        expect(homeGroupOriginById.value.get('r1')).toBe('Klima');
    });

    it('opdager et emne der skiftes bagefter', () => {
        // Emnet skrives BÅDE til emne-kortet i lageret og til gruppeobjektet.
        // Læste kortet kun lagerets svar, ville badget blive stående med det
        // gamle emne — Vue husker kun de felter, der faktisk blev læst.
        expect(homeGroupOriginById.value.get('r1')).toBe('Gruppe 1');
        saveTopic('Gruppe 1', 'Ulighed', 'S_');
        state.storedStandardGroups[0].topic = 'Ulighed';
        expect(homeGroupOriginById.value.get('r1')).toBe('Ulighed');
    });

    it('opdager en elev der flyttes til en anden stamgruppe', () => {
        state.storedStandardGroups[0].members = ['r2'];
        state.storedStandardGroups[1].members.push('r1');
        expect(homeGroupOriginById.value.get('r1')).toBe('Gruppe 2');
    });

    it('er tomt uden stamgrupper', () => {
        state.storedStandardGroups = null;
        expect(homeGroupOriginById.value.size).toBe(0);
    });
});

// To elever med samme navn i aftalerne, "Gerne med én af" og efternøler-
// vinduet. Teksten bygges over hele klassen, så samme Emil står ens overalt.
describe('sameNameDetailById', () => {
    beforeEach(() => {
        state.displayColumn = 'Navn';
        state.currentClass = {
            filename: 'test.json',
            columns: ['Navn', 'Karakter', 'Køn'],
            hiddenColumns: [],
            data: [
                { [ROW_ID]: 'r1', Navn: 'Emil Hansen', Karakter: '4', Køn: 'Dreng' },
                { [ROW_ID]: 'r2', Navn: 'Anna Holm', Karakter: '7', Køn: 'Pige' },
                { [ROW_ID]: 'r3', Navn: 'emil  hansen', Karakter: '10', Køn: 'Dreng' },
            ],
        };
    });

    it('kun elever, hvis navn går igen, og i elevlistens kolonnerækkefølge', () => {
        const map = sameNameDetailById.value;
        expect([...map.keys()]).toEqual(['r1', 'r3']);
        expect(map.get('r1')).toBe('4, Dreng');
        expect(map.get('r3')).toBe('10, Dreng');
    });

    it('en skjult kolonne står aldrig i teksten', () => {
        state.currentClass.hiddenColumns = ['Karakter'];
        // Uden karakteren er cellerne ens, så pladsen i elevlisten står.
        expect(sameNameDetailById.value.get('r1')).toBe('nr. 1 i elevlisten');
        expect(sameNameDetailById.value.get('r3')).toBe('nr. 3 i elevlisten');
    });

    // To hold samlet i én klasse: holdet står som femte kolonne, og de tre
    // første celler er ens (607. gennemsyn).
    it('er de første celler ens, står det, der er forskelligt, også længere til højre', () => {
        const cls = state.currentClass;
        cls.columns = ['Navn', 'Køn', 'Niveau', 'Sprog', 'Hold', 'Note'];
        const same = { Køn: 'Dreng', Niveau: 'Mellem', Sprog: 'Tysk' };
        Object.assign(cls.data[0], same, { Hold: '2a', Note: 'En lang note, som ikke skal op på skærmen' });
        Object.assign(cls.data[2], same, { Hold: '2b', Note: 'En anden lang note om en elev' });
        expect(messageName('r1')).toBe('Emil Hansen (2a)');
        expect(messageName('r3')).toBe('emil  hansen (2b)');
        // Skjult: pladsen. Den lange note bruges aldrig.
        cls.hiddenColumns = ['Hold'];
        expect(messageName('r1')).toBe('Emil Hansen (nr. 1 i elevlisten)');
        // Mangler den ene et hold, er det heller ikke nok.
        cls.hiddenColumns = [];
        cls.data[2].Hold = '';
        expect(messageName('r1')).toBe('Emil Hansen (nr. 1 i elevlisten)');
    });

    it('tre med samme navn: to kolonner tilsammen kan skille dem ad', () => {
        const cls = state.currentClass;
        cls.columns = ['Navn', 'A', 'B', 'C', 'Hold', 'Nummer'];
        cls.data[1].Navn = 'Emil Hansen';
        const same = { A: 'x', B: 'y', C: 'z' };
        Object.assign(cls.data[0], same, { Hold: '2a', Nummer: '1' });
        Object.assign(cls.data[1], same, { Hold: '2b', Nummer: '1' });
        Object.assign(cls.data[2], same, { Hold: '2b', Nummer: '2' });
        expect(['r1', 'r2', 'r3'].map(id => sameNameDetailById.value.get(id))).toEqual(['2a, 1', '2b, 1', '2b, 2']);
    });

    it('pladsen tælles, som elevlisten står sorteret', () => {
        state.currentClass.hiddenColumns = ['Karakter'];
        // Sorteret efter Køn står de to drenge øverst: r1, r3, r2. Læreren
        // ser den anden Emil som række 2, ikke 3.
        state.sortState = { col: 'Køn', dir: 'asc' };
        try {
            expect(sameNameDetailById.value.get('r1')).toBe('nr. 1 i elevlisten');
            expect(sameNameDetailById.value.get('r3')).toBe('nr. 2 i elevlisten');
            // Og tallet følger med, når sorteringen vendes: r2, r1, r3.
            state.sortState = { col: 'Køn', dir: 'desc' };
            expect(sameNameDetailById.value.get('r1')).toBe('nr. 2 i elevlisten');
            expect(sameNameDetailById.value.get('r3')).toBe('nr. 3 i elevlisten');
        } finally {
            state.sortState = { col: null, dir: 'asc' };
        }
    });

    it('messageName: detaljen kun ved ens navne', () => {
        expect(messageName('r1')).toBe('Emil Hansen (4, Dreng)');
        expect(messageName({ id: 'r3' })).toBe('emil  hansen (10, Dreng)');
        expect(messageName('r2')).toBe('Anna Holm');
    });

    it('følger med, når en elev omdøbes', () => {
        state.currentClass.data[2].Navn = 'Emil Holm';
        expect(sameNameDetailById.value.size).toBe(0);
    });
});
