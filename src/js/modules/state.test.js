import { describe, it, expect, beforeEach } from 'vitest';
import { computed } from 'vue';
import { state, pushUndo, undo, redo, discardLastUndo, discardLastUndoIfUnchanged, clearUndoHistory, canUndo, canRedo, pruneSelection, undoShortcut, undoAddColumn, undoRenameColumn, undoDropColumn } from './state.js';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Undo / Redo State Management
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('Fortryd/Gentag', () => {
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = {
            data: [
                { Navn: 'Anna', Køn: 'K' },
                { Navn: 'Bob', Køn: 'M' },
            ],
            columns: ['Navn', 'Køn'],
        };
    });

    it('canUndo er false fra start', () => {
        expect(canUndo()).toBe(false);
    });

    it('canRedo er false fra start', () => {
        expect(canRedo()).toBe(false);
    });

    it('pushUndo gør canUndo true', () => {
        pushUndo();
        expect(canUndo()).toBe(true);
    });

    it('undo henter de forrige data tilbage', () => {
        pushUndo();
        // Mutate data
        state.currentClass.data[0].Navn = 'Changed';

        const result = undo();
        expect(result).toBe(true);
        expect(state.currentClass.data[0].Navn).toBe('Anna');
    });

    it('undo svarer false, når der intet er at fortryde', () => {
        expect(undo()).toBe(false);
    });

    it('redo gentager efter undo', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Changed';

        undo(); // back to Anna
        expect(state.currentClass.data[0].Navn).toBe('Anna');

        redo(); // forward to Changed
        expect(state.currentClass.data[0].Navn).toBe('Changed');
    });

    it('redo svarer false, når der intet er at gentage', () => {
        expect(redo()).toBe(false);
    });

    it('pushUndo tømmer gentag-stakken', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Changed';
        undo();
        expect(canRedo()).toBe(true);

        // New action clears redo
        pushUndo();
        expect(canRedo()).toBe(false);
    });

    it('flere fortryd-trin i træk virker', () => {
        // State 1: Anna, Bob
        pushUndo();
        state.currentClass.data[0].Navn = 'Step2';

        pushUndo();
        state.currentClass.data[0].Navn = 'Step3';

        undo(); // back to Step2
        expect(state.currentClass.data[0].Navn).toBe('Step2');

        undo(); // back to Anna
        expect(state.currentClass.data[0].Navn).toBe('Anna');
    });

    it('fortryd-stakken holdes på højst 50 trin', () => {
        for (let i = 0; i < 60; i++) {
            pushUndo();
            state.currentClass.data[0].Navn = `Step${i}`;
        }
        // Stack should be capped at 50
        expect(state._undoStack.length).toBe(50);
    });

    it('laver dybe kopier (ændringer rører ikke de gemte trin)', () => {
        pushUndo();
        state.currentClass.data.push({ Navn: 'Charlie', Køn: 'M' });

        undo();
        expect(state.currentClass.data.length).toBe(2); // original 2
    });

    it('clearUndoHistory tømmer begge stakke', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'X';
        undo();

        clearUndoHistory();
        expect(canUndo()).toBe(false);
        expect(canRedo()).toBe(false);
    });

    it('pushUndo gør intet uden currentClass', () => {
        state.currentClass = null;
        pushUndo();
        expect(canUndo()).toBe(false);
    });

    it('undo gør intet uden currentClass', () => {
        state.currentClass = null;
        expect(undo()).toBe(false);
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// State Defaults
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// Knapperne Fortryd/Gentag i elevlisten læser canUndo()/canRedo() i en
// computed(). Stakkene er markRaw, så uden undoVersion ville knappen aldrig
// opdage, at der er kommet noget at fortryde.
describe('Fortryd-knappen følger stakken', () => {
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = { data: [{ Navn: 'Anna' }], columns: ['Navn'] };
    });

    it('computed(canUndo/canRedo) regnes om ved push, fortryd, gentag og tømning', () => {
        const u = computed(() => canUndo());
        const r = computed(() => canRedo());
        expect([u.value, r.value]).toEqual([false, false]);
        pushUndo();
        expect([u.value, r.value]).toEqual([true, false]);
        undo();
        expect([u.value, r.value]).toEqual([false, true]);
        redo();
        expect([u.value, r.value]).toEqual([true, false]);
        clearUndoHistory();
        expect([u.value, r.value]).toEqual([false, false]);
    });
});

describe('Tilstandens standardværdier', () => {
    it('har de forventede standardværdier', () => {
        expect(state.groupMode).toBe('size');
        expect(state.activeView).toBe('standard');
        expect(state.classViewTab).toBe('students');
        expect(state.isGenerating).toBe(false);
        expect(state.matrixGroupsStale).toBe(false);
    });

    it('sortState har standardværdier', () => {
        expect(state.sortState).toEqual({ col: null, dir: 'asc' });
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Fortryd af en kolonneflytning.
//
// Fortryd bytter hele `data` ud. Rækkefølgen i `columns` huskes sammen med
// billedet (rememberColumns), så en flytning kan rulles tilbage og frem.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('Fortryd holder columns i sync med rækkerne', () => {
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = {
            columns: ['Navn', 'Køn', 'Niveau'],
            data: [
                { Navn: 'Anna', Køn: 'P', Niveau: 'Høj', _rowId: 'r1' },
                { Navn: 'Bo', Køn: 'D', Niveau: 'Lav', _rowId: 'r2' },
            ],
        };
    });

    it('sætter columns tilbage i den gamle rækkefølge', () => {
        pushUndo();
        // Som reorderColumns ville have gjort det.
        state.currentClass.columns = ['Niveau', 'Navn', 'Køn'];
        state.currentClass.data = state.currentClass.data.map(r =>
            ({ Niveau: r.Niveau, Navn: r.Navn, Køn: r.Køn, _rowId: r._rowId }));

        expect(undo()).toBe(true);
        expect(state.currentClass.columns).toEqual(['Navn', 'Køn', 'Niveau']);
    });

    it('og annullerer fortrydelsen igen ved redo', () => {
        pushUndo();
        state.currentClass.columns = ['Niveau', 'Navn', 'Køn'];
        state.currentClass.data = state.currentClass.data.map(r =>
            ({ Niveau: r.Niveau, Navn: r.Navn, Køn: r.Køn, _rowId: r._rowId }));

        undo();
        expect(redo()).toBe(true);
        expect(state.currentClass.columns).toEqual(['Niveau', 'Navn', 'Køn']);
    });

    it('fjerner ikke en kolonne der mangler i række 0', () => {
        // Huller i regnearket: kolonnen findes på række 2, men ikke på række 1.
        state.currentClass.data[0] = { Navn: 'Anna', Køn: 'P', _rowId: 'r1' };
        pushUndo();
        state.currentClass.data = [{ Køn: 'P', Navn: 'Anna', _rowId: 'r1' }];

        undo();
        expect(state.currentClass.columns).toContain('Niveau');
        expect(state.currentClass.columns).toHaveLength(3);
    });

    it('rører ikke columns, når fortryd ikke har flyttet noget', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Anna Marie';
        undo();
        expect(state.currentClass.columns).toEqual(['Navn', 'Køn', 'Niveau']);
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// pruneSelection — markeringen må ikke overleve eleven
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('pruneSelection', () => {
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = {
            data: [
                { Navn: 'Anna', _rowId: 'r-a' },
                { Navn: 'Bob', _rowId: 'r-b' },
                { Navn: 'Clara', _rowId: 'r-c' },
            ],
            columns: ['Navn'],
        };
        state.selectedForAction = new Set(['r-a', 'r-b', 'r-c']);
    });

    it('fjerner markeringen af en elev der ikke er i klassen længere', () => {
        state.currentClass.data.splice(1, 1);   // Bob slettes
        pruneSelection();
        expect([...state.selectedForAction]).toEqual(['r-a', 'r-c']);
    });

    it('rører ikke markeringen når alle elever stadig står i klassen', () => {
        pruneSelection();
        expect(state.selectedForAction.size).toBe(3);
    });

    it('tåler en klasse uden elevrækker', () => {
        state.currentClass.data = null;
        pruneSelection();
        expect(state.selectedForAction.size).toBe(0);
    });

    it('fortryd rydder markeringen af de elever, fortrydelsen tager væk', () => {
        // Fortryd her går TILBAGE til en liste uden Clara: hun blev tilføjet
        // efter snapshottet, og et fortryd fjerner hende igen.
        state.currentClass.data = [
            { Navn: 'Anna', _rowId: 'r-a' },
            { Navn: 'Bob', _rowId: 'r-b' },
        ];
        pushUndo();
        state.currentClass.data = [
            { Navn: 'Anna', _rowId: 'r-a' },
            { Navn: 'Bob', _rowId: 'r-b' },
            { Navn: 'Clara', _rowId: 'r-c' },
        ];
        undo();
        expect([...state.selectedForAction]).toEqual(['r-a', 'r-b']);
    });

    it('gentag rydder markeringen på samme måde', () => {
        pushUndo();
        state.currentClass.data = [{ Navn: 'Anna', _rowId: 'r-a' }];
        undo();                 // tilbage til alle tre
        expect(state.selectedForAction.size).toBe(3);
        redo();                 // frem til kun Anna
        expect([...state.selectedForAction]).toEqual(['r-a']);
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// undoShortcut — genvejen læses ens, uanset stort eller lille bogstav
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('undoShortcut', () => {
    // Testmiljøet er ikke en Mac, så genvejstasten er Ctrl.
    const key = (k, extra = {}) => ({ key: k, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, ...extra });

    it('Ctrl+Z er fortryd, Ctrl+Y er gentag', () => {
        expect(undoShortcut(key('z'))).toBe('undo');
        expect(undoShortcut(key('y'))).toBe('redo');
    });

    it('Ctrl+Shift+Z er gentag — tasten kommer som stort "Z"', () => {
        expect(undoShortcut(key('Z', { shiftKey: true }))).toBe('redo');
    });

    it('Ctrl+Z med Caps Lock ("Z" uden Shift) er stadig fortryd', () => {
        expect(undoShortcut(key('Z'))).toBe('undo');
    });

    it('ignorerer bogstavet uden Ctrl og kombinationer med AltGr', () => {
        expect(undoShortcut(key('z', { ctrlKey: false }))).toBe(null);
        expect(undoShortcut(key('z', { altKey: true }))).toBe(null);
        expect(undoShortcut(key('a'))).toBe(null);
    });
});

describe('discardLastUndo giver gentag-stakken tilbage (339. gennemsyn)', () => {
    // En celle tager et billede ved første tastetryk (pushUndo), og det tømmer
    // Gentag. Ender rettelsen uændret, smides billedet væk igen. Så var der
    // ingen ny handling, og det, læreren kunne gentage, skal stadig kunne det.
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = { data: [{ Navn: 'Anna' }], columns: ['Navn'] };
    });

    it('en rettelse, der ender uændret, tømmer ikke Gentag', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Rettet';
        undo();
        expect(canRedo()).toBe(true);

        pushUndo();          // første tastetryk i en celle
        expect(canRedo()).toBe(false);
        discardLastUndo();   // rettelsen endte med det, der stod
        expect(canRedo()).toBe(true);
        expect(canUndo()).toBe(false);

        redo();
        expect(state.currentClass.data[0].Navn).toBe('Rettet');
    });

    it('en rigtig ny handling tømmer stadig Gentag', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Rettet';
        undo();
        pushUndo();
        state.currentClass.data[0].Navn = 'Andet';
        expect(canRedo()).toBe(false);
    });

    it('smides et andet billede væk end det seneste, kommer intet tilbage', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Rettet';
        undo();
        pushUndo();          // tømmer Gentag
        pushUndo();          // en ny handling oveni (Gentag var allerede tom)
        discardLastUndo();
        expect(canRedo()).toBe(false);
    });

    it('efter undo eller clearUndoHistory husker den intet', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Rettet';
        undo();
        pushUndo();
        clearUndoHistory();
        pushUndo();
        discardLastUndo();
        expect(canRedo()).toBe(false);
    });
});

describe('discardLastUndoIfUnchanged: intet tomt trin (557. gennemsyn)', () => {
    // Kort navn, Gem som kolonne og Kategorisér tager billedet, før de ved,
    // om noget ændres. Endte handlingen uden ændring, smides billedet væk.
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = { data: [{ Navn: 'Anna', Kort: 'Anna' }], columns: ['Navn', 'Kort'] };
    });

    it('en overskrivning med det samme lægger intet trin og bevarer Gentag', () => {
        pushUndo();
        state.currentClass.data[0].Kort = 'A';
        undo();
        expect(canRedo()).toBe(true);
        pushUndo();
        state.currentClass.data[0].Kort = 'Anna';   // samme værdi
        expect(discardLastUndoIfUnchanged()).toBe(true);
        expect(canUndo()).toBe(false);
        expect(canRedo()).toBe(true);
    });

    it('en celle, der bliver tom, er en ændring', () => {
        pushUndo();
        state.currentClass.data[0].Kort = '';
        expect(discardLastUndoIfUnchanged()).toBe(false);
        expect(canUndo()).toBe(true);
        undo();
        expect(state.currentClass.data[0].Kort).toBe('Anna');
    });

    it('kolonnernes rækkefølge er en ændring', () => {
        pushUndo();
        state.currentClass.data = [{ Kort: 'Anna', Navn: 'Anna' }];
        expect(discardLastUndoIfUnchanged()).toBe(false);
        expect(canUndo()).toBe(true);
    });

    it('rører ikke et ældre billede', () => {
        pushUndo();
        state.currentClass.data[0].Kort = 'A';
        undo();               // _lastPush er glemt
        pushUndo();
        state.currentClass.data[0].Kort = 'B';
        state.currentClass.data[0].Kort = 'Anna';
        undo();
        expect(discardLastUndoIfUnchanged()).toBe(false);
    });
});

describe('kolonneændringer tømmer ikke fortryd (fund 2.11)', () => {
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = {
            columns: ['Navn', 'Køn'],
            data: [{ _rowId: 'r1', Navn: 'Anna', Køn: 'K' }, { _rowId: 'r2', Navn: 'Bo', Køn: 'M' }],
        };
    });

    it('en slettet elev kan hentes tilbage efter en ny kolonne, og kolonnen beholder sine værdier', () => {
        pushUndo();
        state.currentClass.data.splice(1, 1);
        state.currentClass.columns.push('Hold');
        state.currentClass.data[0].Hold = 'A';
        undoAddColumn('Hold', state.currentClass.data);
        expect(undo()).toBe(true);
        expect(state.currentClass.data.map(r => [r.Navn, r.Hold])).toEqual([['Anna', 'A'], ['Bo', '']]);
    });

    it('et omdøb flytter cellerne i billederne til det nye navn', () => {
        pushUndo();
        state.currentClass.data[0].Køn = 'X';
        for (const r of state.currentClass.data) { r.Elevkøn = r.Køn; delete r.Køn; }
        state.currentClass.columns = ['Navn', 'Elevkøn'];
        undoRenameColumn('Køn', 'Elevkøn');
        expect(undo()).toBe(true);
        expect(state.currentClass.data[0]).toEqual({ _rowId: 'r1', Navn: 'Anna', Elevkøn: 'K' });
        expect(Object.keys(state.currentClass.data[0])).toEqual(['_rowId', 'Navn', 'Elevkøn']);
    });

    it('en slettet kolonne forsvinder også fra billederne og fra Gentag', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Ane';
        undo();
        expect(canRedo()).toBe(true);
        for (const r of state.currentClass.data) delete r.Køn;
        undoDropColumn('Køn');
        redo();
        expect(state.currentClass.data[0]).toEqual({ _rowId: 'r1', Navn: 'Ane' });
        undo();
        expect(state.currentClass.data[1]).toEqual({ _rowId: 'r2', Navn: 'Bo' });
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Kolonnernes plads huskes sammen med billedet (623. gennemsyn)
//
// "Kort navn" sættes ind lige efter navnet i `columns`, men nøglen står bagest
// på rækkerne. Fortryd sorterede kolonnerne efter nøglerne, så ét Ctrl+Z på
// hvad som helst flyttede "Kort navn" bagest, og det blev gemt.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
describe('fortryd flytter kun kolonner, handlingen selv har flyttet (623.)', () => {
    const row = (id, navn) => ({ _rowId: id, Navn: navn, Køn: 'K', Niveau: 'Høj' });
    beforeEach(() => {
        clearUndoHistory();
        state.currentClass = { columns: ['Navn', 'Køn', 'Niveau'], data: [row('r1', 'Anna'), row('r2', 'Bo')] };
    });
    // Som confirmShortNames i StudentToolbar.vue.
    const addShortName = () => {
        const cls = state.currentClass;
        cls.columns.splice(1, 0, 'Kort navn');
        cls.data.forEach(r => { r['Kort navn'] = r.Navn; });
        undoAddColumn('Kort navn', cls.data);
    };
    const WITH_SHORT = ['Navn', 'Kort navn', 'Køn', 'Niveau'];

    it('en rettet celle efter Kort navn: fortryd og gentag lader kolonnerne stå', () => {
        addShortName();
        pushUndo();
        state.currentClass.data[0].Køn = 'M';
        undo();
        expect(state.currentClass.columns).toEqual(WITH_SHORT);
        redo();
        expect(state.currentClass.columns).toEqual(WITH_SHORT);
    });

    it('en rettelse fra før Kort navn: kolonnen bliver efter navnet', () => {
        pushUndo();
        state.currentClass.data[0].Køn = 'M';
        addShortName();
        undo();
        expect(state.currentClass.columns).toEqual(WITH_SHORT);
        redo();
        expect(state.currentClass.columns).toEqual(WITH_SHORT);
    });

    it('en flytning kan fortrydes, også når en kolonne er kommet til eller omdøbt siden', () => {
        pushUndo();
        state.currentClass.columns = ['Niveau', 'Navn', 'Køn'];
        state.currentClass.columns.push('Hold');
        state.currentClass.data.forEach(r => { r.Hold = 'A'; });
        undoAddColumn('Hold', state.currentClass.data);
        state.currentClass.columns[0] = 'Trin';
        state.currentClass.data.forEach(r => { r.Trin = r.Niveau; delete r.Niveau; });
        undoRenameColumn('Niveau', 'Trin');
        undo();
        expect(state.currentClass.columns).toEqual(['Navn', 'Køn', 'Trin', 'Hold']);
        redo();
        expect(state.currentClass.columns).toEqual(['Trin', 'Navn', 'Køn', 'Hold']);
    });

    it('en slettet kolonne kommer ikke tilbage i listen', () => {
        pushUndo();
        state.currentClass.data[0].Navn = 'Ane';
        state.currentClass.columns = ['Navn', 'Niveau'];
        state.currentClass.data.forEach(r => { delete r.Køn; });
        undoDropColumn('Køn');
        undo();
        expect(state.currentClass.columns).toEqual(['Navn', 'Niveau']);
    });

    it('en kolonne med et tal som navn kan også flyttes tilbage', () => {
        state.currentClass = { columns: ['Navn', 'Køn', '2025'], data: [{ _rowId: 'r1', Navn: 'Anna', Køn: 'K', 2025: '4' }] };
        pushUndo();
        state.currentClass.columns = ['2025', 'Navn', 'Køn'];
        undo();
        expect(state.currentClass.columns).toEqual(['Navn', 'Køn', '2025']);
    });
});
