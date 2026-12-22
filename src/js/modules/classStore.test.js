// Import-stien: hvad en lærers Excel-fil rent faktisk bliver til, når
// sheet_to_csv har skrevet hele arkets "brugte område" ud.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { classStore } from './classStore.js';
import { NEW_BUILD_MESSAGE } from './newBuild.js';

describe('createClass — import af Excel-agtige CSV-data', () => {
    beforeEach(() => localStorage.clear());

    function cols(filename) {
        const cls = classStore.getClasses().find(c => c.filename === filename);
        return cls.content.columns;
    }

    it('CASE 1: oppustet Excel-område giver ingen "Uden navn"-kolonner', () => {
        const csv = 'Navn,Køn,Emne,,,,,,,,,\nAnna,K,Biologi,,,,,,,,,\nMikkel,M,Fysik,,,,,,,,,\n';
        const res = classStore.createClass('3a', csv, true);
        expect(res.error).toBeUndefined();
        expect(cols(res.filename)).toEqual(['Navn', 'Køn', 'Emne']);
        expect(res.warning).toContain('tomme kolonner blev sprunget over');
    });

    it('ens navne: createClass giver noten i sameNames, ikke i warning (456.)', () => {
        // En fil har intet udsnit, så importen af filer viser sameNames.
        const csv = 'Nr.,Navn\n1,Emil Hansen\n2,Bo Dahl\n3,emil hansen\n';
        const res = classStore.createClass('3s', csv, true);
        expect(res.sameNames).toMatch(/^2 elever hedder Emil Hansen\./);
        expect(res.warning ?? '').not.toContain('hedder Emil Hansen');
        // Navnekolonnen er Navn, ikke Nr. (pickDisplayColumn).
        const unique = classStore.createClass('3v', 'Nr.,Navn\n1,Anna\n1,Bo\n', true);
        expect(unique.sameNames).toBeUndefined();
    });

    it('CASE 2: tom kolonne foran → ID-kolonnen bliver den rigtige', () => {
        const csv = ',Navn,Køn\n,Anna,K\n,Mikkel,M\n';
        const res = classStore.createClass('3b', csv, true);
        const cls = classStore.getClasses().find(c => c.filename === res.filename);
        expect(cls.content.id_column).toBe('Navn');
        expect(res.warning).not.toContain('mangler en værdi i kolonnen');
    });

    it('CASE 3: tom celle i visningskolonnen nævnes — men blokerer ikke', () => {
        const csv = 'Navn,Køn\nAnna,K\n,M\n';
        const res = classStore.createClass('3c', csv, true);
        expect(res.error).toBeUndefined();
        expect(res.warning).toContain('1 række har ingen værdi i "Navn"');
        expect(res.warning).not.toContain('kan du ikke danne grupper');
    });

    it('titel-linje øverst i arket giver en advarsel om forskudte kolonner', () => {
        // Mønstret fra et Excel-ark med en overskrift i A1: én udfyldt celle
        // øverst, flere kolonner nedenunder.
        const csv = 'Klasse 1a — elevliste\nNavn,Køn,Emne\nAnna,K,Biologi\nMikkel,M,Fysik\n';
        const res = classStore.createClass('3t', csv, true);
        expect(res.error).toBeUndefined();
        expect(res.warning).toContain('Klasse 1a — elevliste');
        expect(res.warning).toContain('kolonnerne læst forkert');
    });

    it('en klasseliste med KUN én kolonne udløser ikke titel-advarslen', () => {
        const csv = 'Navn\nAnna\nMikkel\nClara\n';
        const res = classStore.createClass('3u', csv, true);
        expect(res.error).toBeUndefined();
        expect(res.warning || '').not.toContain('kolonnerne læst forkert');
    });

    it('kun ÉN navngiven kolonne, men data i flere → advarsel, ingen automatisk rettelse', () => {
        // Her ER "Navn" en rigtig overskrift, og kolonne 2 mangler bare sin.
        // Advarslen kommer (den kan ikke skelne), men rækkerne skal være i behold:
        // alle tre elever er der stadig, ingen er blevet spist som overskrift.
        const csv = 'Navn\nAnna,K\nMikkel,M\nClara,K\n';
        const res = classStore.createClass('3v', csv, true);
        expect(res.error).toBeUndefined();
        expect(res.rowCount).toBe(3);
    });

    it('hver elev får sit eget _rowId ved import', () => {
        const csv = 'Navn,Køn\nAnna,K\nBob,M\nClara,K\n';
        const res = classStore.createClass('3h', csv, true);
        const cls = classStore.getClasses().find(c => c.filename === res.filename);
        const ids = cls.content.data.map(r => r._rowId);
        expect(ids).toHaveLength(3);
        expect(new Set(ids).size).toBe(3);          // unikke
        expect(cls.content.columns).not.toContain('_rowId'); // usynligt for læreren
    });

    it('to elever med samme navn er to forskellige elever — ingen advarsel', () => {
        const csv = 'Navn,Køn\nAnna Hansen,K\nAnna Hansen,K\n';
        const res = classStore.createClass('3i', csv, true);
        const cls = classStore.getClasses().find(c => c.filename === res.filename);
        const ids = cls.content.data.map(r => r._rowId);
        expect(new Set(ids).size).toBe(2);
        expect(res.warning).toBeUndefined();
    });

    it('REGRESSION: komma-decimal-advarslen fyrer stadig', () => {
        // "Anna,7,5" har 3 celler mod 2 overskrifter
        const csv = 'Navn,Karakter\nAnna,7,5\nMikkel,10\n';
        const res = classStore.createClass('3d', csv, true);
        expect(res.warning).toContain('flere kolonner end overskrifterne');
    });


    it('kolonne med overskrift men uden data bevares', () => {
        const csv = 'Navn,Køn,Noter\nAnna,K,\nMikkel,M,\n';
        const res = classStore.createClass('3f', csv, true);
        expect(cols(res.filename)).toEqual(['Navn', 'Køn', 'Noter']);
        expect(res.warning).toBeUndefined();
    });

    it('uden overskrifter: tomme kolonner fjernes, Navn/Info bevares', () => {
        const csv = 'Anna,K,,,\nMikkel,M,,,\n';
        const res = classStore.createClass('3g', csv, false);
        expect(cols(res.filename)).toEqual(['Navn', 'Info 1']);
    });

    // Overskrifterne kommer fra lærerens fil og bruges som nøgler i et
    // opslagsobjekt. Var det et almindeligt {}, ville en kolonne der hedder
    // det samme som en indbygget egenskab ramme det arvede felt i stedet for
    // et tomt opslag — og blive omdøbt til "constructor_NaN".
    it('en kolonne der hedder som en indbygget egenskab beholder sit navn', () => {
        const csv = 'constructor,toString,valueOf\nAnna,K,10\n';
        const res = classStore.createClass('3h', csv, true);
        expect(cols(res.filename)).toEqual(['constructor', 'toString', 'valueOf']);
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Worker-livscyklus: en init() der bliver afløst
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Genstart efter en deploy
//
// Fanen har stået åben, mens en ny udgave blev lagt op. En genstart efter
// "Stop" må hverken hente den gamle motor-tråd (væk fra serveren) eller
// blande gammel JavaScript med nye Python-filer. Se newBuild.js.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// To faner, samme klasse
//
// Klassen ligger i hukommelsen i BEGGE faner. Retter man i den ene og
// bagefter i den anden, skriver den anden hele sin egen — nu forældede —
// udgave tilbage, og den førstes rettelse er væk uden en lyd. Der findes
// ingen server med en kopi. `last_modified` er det eneste spor, der er
// tilbage af den fremmede skrivning.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe('en anden fane har ændret klassen under os', () => {
    let errors;

    beforeEach(() => {
        localStorage.clear();
        classStore._seenModified.clear();
        classStore._seenContent.clear();
        classStore._foreignEditWarned.clear();
        classStore._invalidateClassesCache();
        errors = [];
        window.notifyError = (msg) => errors.push(msg);
    });

    afterEach(() => { delete window.notifyError; });

    /** Skriv direkte i lageret — sådan ser den ANDEN fanes gem ud herfra. */
    function editFromOtherTab(filename, newName) {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes'));
        const cls = classes.find(c => c.filename === filename);
        cls.content.data[0].Navn = newName;
        cls.last_modified = new Date(Date.now() + 60000).toISOString();
        localStorage.setItem('grupdk_classes', JSON.stringify(classes));
        classStore._invalidateClassesCache();
    }

    it('siger til, når vi er ved at skrive den anden fanes rettelse væk', () => {
        const res = classStore.createClass('2fane', 'Navn,Køn\nAnna,K\nBo,M\n', true);
        const cls = classStore.getClass(res.filename, { track: true });
        const data = JSON.parse(JSON.stringify(cls.content.data));

        editFromOtherTab(res.filename, 'ANNA FRA FANE A');

        // Denne fane har sin EGEN rettelse. Uden den skrives intet: et gem
        // af det, fanen allerede kender, lader den anden fanes stå
        // (_hasOwnChange, se persistence.test.js).
        data[1].Navn = 'Bodil';
        classStore.updateClass(res.filename, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(errors.length).toBe(1);
        expect(errors[0]).toContain('også åben i en anden fane');
        // Gemmet sker ALLIGEVEL — det læreren har på skærmen, er det hun
        // arbejder i, og at afvise det ville koste hende arbejde uden en
        // vej ud. Beskeden fortæller, at den ANDEN fane nu er forældet.
        expect(classStore.getClass(res.filename).content.data[0].Navn).toBe('Anna');
    });

    it('advarer kun én gang pr. klasse — ikke ved hvert tastetryk', () => {
        const res = classStore.createClass('2fane_b', 'Navn\nAnna\n', true);
        const data = [{ Navn: 'Anna' }];
        classStore.getClass(res.filename, { track: true });
        editFromOtherTab(res.filename, 'X');

        classStore.updateClass(res.filename, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        classStore.updateClass(res.filename, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        classStore.updateClass(res.filename, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(errors.length).toBe(1);
    });

    it('en ny ændring i den anden fane giver en ny advarsel (fund 2.2)', () => {
        const res = classStore.createClass('2fane_ny', 'Navn,Køn\nAnna,K\nBo,M\n', true);
        const save = (data) => classStore.updateClass(res.filename, { data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        const data = JSON.parse(JSON.stringify(classStore.getClass(res.filename, { track: true }).content.data));
        editFromOtherTab(res.filename, 'Første');
        data[1].Navn = 'B1';
        save(data);
        expect(errors.length).toBe(1);
        // Senere: den anden fane retter igen. Før tav fanen nu.
        const later = Date.now() + 120000;
        const classes = JSON.parse(localStorage.getItem('grupdk_classes'));
        const cls = classes.find(c => c.filename === res.filename);
        cls.content.data[0].Navn = 'Anden';
        cls.last_modified = new Date(later).toISOString();
        localStorage.setItem('grupdk_classes', JSON.stringify(classes));
        classStore._invalidateClassesCache();
        data[1].Navn = 'B2';
        save(data);
        expect(errors.length).toBe(2);
    });

    it('et omdøb i den anden fane er ingen konflikt (fund 2.2)', () => {
        const res = classStore.createClass('2fane_omdoeb', 'Navn\nAnna\nBo\n', true);
        const data = JSON.parse(JSON.stringify(classStore.getClass(res.filename, { track: true }).content.data));
        const classes = JSON.parse(localStorage.getItem('grupdk_classes'));
        const cls = classes.find(c => c.filename === res.filename);
        cls.name = 'Nyt navn';
        cls.last_modified = new Date(Date.now() + 60000).toISOString();
        localStorage.setItem('grupdk_classes', JSON.stringify(classes));
        classStore._invalidateClassesCache();
        data[1].Navn = 'Bodil';
        classStore.updateClass(res.filename, { data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        expect(errors).toEqual([]);
    });

    it('vores EGNE gem udløser ingen advarsel', () => {
        const res = classStore.createClass('2fane_c', 'Navn\nAnna\n', true);
        const data = [{ Navn: 'Anna' }];

        // Gem, omdøb, gem igen — alle tre bumper last_modified selv.
        classStore.updateClass(res.filename, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });
        classStore.renameClass(res.filename, 'Nyt navn');
        classStore.updateClass(res.filename, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(errors).toEqual([]);
    });

    it('et omdøb, browseren afviste, giver ingen falsk alarm ved næste gem', () => {
        // Omdøbet huskede sit nye tidsstempel FØR det vidste, om skrivningen
        // lykkedes. Afviste browseren den (lageret fuldt), stod lageret med
        // det gamle stempel, og næste gem kaldte det "ændret i en anden fane".
        const res = classStore.createClass('2fane_e', 'Navn\nAnna\n', true);
        const data = [{ Navn: 'Anna' }];
        classStore.getClass(res.filename, { track: true });

        const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
            const e = new Error('fuld');
            e.name = 'QuotaExceededError';
            throw e;
        });
        const renamed = classStore.renameClass(res.filename, 'Et meget længere navn');
        spy.mockRestore();
        expect(renamed.error).toBeTruthy();

        errors.length = 0;   // beskeden om fuldt lager hører til omdøbet
        classStore.updateClass(res.filename, { data: data, rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(errors).toEqual([]);
    });

    it('en klasse vi aldrig har set før, giver ingen falsk alarm', () => {
        // Fane B er lige startet: klassen findes i lageret, men denne fane
        // har aldrig hentet den. Så er der ikke noget at sammenligne med.
        const res = classStore.createClass('2fane_d', 'Navn\nAnna\n', true);
        classStore._seenModified.clear();

        classStore.updateClass(res.filename, { data: [{ Navn: 'Anna' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} });

        expect(errors).toEqual([]);
    });
});

// Kolonnenavnet er en lagernøgle: alle importerede celler skal overleve,
// og en almindelig tekstkolonne må aldrig styre elevens fravær eller id.
describe('overskrifter ved import bevarer de enkelte celler', () => {
    beforeEach(() => localStorage.clear());

    it('bevarer både gentagne overskrifter og allerede nummererede navne', () => {
        const result = classStore.createClass('Header collision', 'Name,Score,Score,Score_2\nAnna,1,2,3');
        const { columns, data } = classStore.getClass(result.filename).content;
        expect(new Set(columns).size).toBe(4);
        expect(columns.map(column => data[0][column])).toEqual(['Anna', '1', '2', '3']);
        expect(columns[3]).toBe('Score_2');
    });

    it('interne feltnavne fra en fil bliver synlige datakolonner', () => {
        const result = classStore.createClass('Reserved headers', 'Name,_excluded,_rowId,__proto__\nAnna,false,external,note');
        const { columns, data } = classStore.getClass(result.filename).content;
        expect(columns.every(column => !column.startsWith('_'))).toBe(true);
        expect(columns.map(column => data[0][column])).toEqual(['Anna', 'false', 'external', 'note']);
        expect(data[0]._excluded).toBeUndefined();
        expect(data[0]._rowId).not.toBe('external');
        expect(result.warning).toContain('omdøbt');
    });
});

// "å" som a + ring (typisk kopieret ud af en PDF) og som ét tegn er to
// forskellige tekster for motoren. Før blev "Århus" og "Århus" to værdier,
// og en Adskil-regel på "Århus" ramte kun halvdelen af eleverne.
describe('tegnform (NFC) — importen og motorens input', () => {
    const NFC = 'Århus';
    const NFD = 'Århus';

    beforeEach(() => localStorage.clear());

    it('createClass gemmer celler og overskrifter som ét tegn', () => {
        const res = classStore.createClass('nfc', `Navn,A\u030Argang,By\nAnna,1g,${NFD}\nBo,2g,${NFC}\n`, true);
        const cls = classStore.getClasses().find(c => c.filename === res.filename);
        expect(cls.content.columns).toEqual(['Navn', '\u00C5rgang', 'By']);
        expect(cls.content.data.map(r => r.By)).toEqual([NFC, NFC]);
    });

});

describe('createClass — samme navn flere gange i samme millisekund', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => vi.restoreAllMocks());

    it('hver klasse får sit eget filnavn, også når uret står stille', () => {
        // Træk tre små filer med samme navn ind ("3a.csv", "3a.xlsx" …), og de
        // kan blive oprettet i samme millisekund. Før fik nr. 2 og nr. 3 begge
        // filnavnet "3a_<tid>.csv", og så lå to klasser under samme nøgle.
        vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
        const names = [];
        for (const elev of ['Anna', 'Bo', 'Clara']) {
            const res = classStore.createClass('3a', `Navn\n${elev}\n`, true);
            expect(res.error).toBeUndefined();
            names.push(res.filename);
        }
        expect(new Set(names).size).toBe(3);
        const stored = classStore.getClasses().map(c => c.filename);
        expect(new Set(stored).size).toBe(stored.length);
        // Hver klasse har sin egen elev.
        const firstNames = names.map(f => classStore.getClasses().find(c => c.filename === f).content.data[0].Navn);
        expect(firstNames).toEqual(['Anna', 'Bo', 'Clara']);
    });
});

describe('getClass udleverer en kopi', () => {
    it('at rette i den udleverede klasse retter ikke i cachen', () => {
        const res = classStore.createClass('kopi', 'Navn\nAnna\n', true);
        const cls = classStore.getClass(res.filename);
        cls.content.data[0].Navn = 'Ændret';
        cls.name = 'Andet navn';
        // Både næste getClass og listen fra cachen har det gemte.
        expect(classStore.getClass(res.filename).content.data[0].Navn).toBe('Anna');
        const cached = classStore.getClasses().find(c => c.filename === res.filename);
        expect(cached.content.data[0].Navn).toBe('Anna');
        expect(cached.name).toBe('kopi');
    });

    it('en klasse, der ikke findes, giver undefined', () => {
        expect(classStore.getClass('findes-ikke.csv')).toBeUndefined();
    });
});

// 267. gennemsyn: en gendannelse oven i klassen i en anden fane skal kunne
// ses, også når backuppen har de samme elever.
describe('restoredElsewhere: gendannet i en anden fane', () => {
    beforeEach(() => {
        localStorage.clear();
        classStore._seenModified.clear();
        classStore._seenContent.clear();
        classStore._seenRestored.clear();
        classStore._invalidateClassesCache();
        window.notifyError = () => {};
    });
    afterEach(() => { delete window.notifyError; });

    const content = { data: [{ Navn: 'Anna', _rowId: 'r_a' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} };

    it('null, til en gendannelse skriver klassen; så stemplet, til fanen indlæser igen', () => {
        const res = classStore.createClass('3gendan', 'Navn\nAnna\n', true);
        classStore.getClass(res.filename, { track: true });
        expect(classStore.restoredElsewhere(res.filename)).toBeNull();

        // Et almindeligt gem (uden navn) er ikke en gendannelse.
        classStore.updateClass(res.filename, { ...content, data: [{ Navn: 'Anna B', _rowId: 'r_a' }] });
        expect(classStore.restoredElsewhere(res.filename)).toBeNull();

        // Gendannelsen sender et navn med (restoreBackup → saveClassData).
        classStore.updateClass(res.filename, content, { allowCreate: true, name: '3gendan' });
        const stamp = classStore.getClasses().find(c => c.filename === res.filename).restored_at;
        expect(typeof stamp).toBe('string');
        expect(classStore.restoredElsewhere(res.filename)).toBe(stamp);

        // Et omdøb bevarer stemplet, og indholdet bærer det ikke (backuppen).
        classStore.renameClass(res.filename, 'Nyt navn');
        const entry = classStore.getClasses().find(c => c.filename === res.filename);
        expect(entry.restored_at).toBe(stamp);
        expect(entry.content.restored_at).toBeUndefined();

        // Indlæser fanen klassen igen (genindlæsning), kender den gendannelsen.
        classStore.getClass(res.filename, { track: true });
        expect(classStore.restoredElsewhere(res.filename)).toBeNull();
    });

    // 351. gennemsyn: en backup-indgang uden brugbart navn (en gammel eller
    // håndrettet fil, et navn af mellemrum) er stadig en gendannelse. Før
    // regnede updateClass() kun et kald med `name` for en gendannelse.
    it('en gendannelse uden navn sætter også stemplet', () => {
        const res = classStore.createClass('3utennavn', 'Navn\nAnna\n', true);
        classStore.getClass(res.filename, { track: true });
        classStore.updateClass(res.filename, content, { allowCreate: true });
        const entry = classStore.getClasses().find(c => c.filename === res.filename);
        expect(typeof entry.restored_at).toBe('string');
        expect(entry.name).toBe('3utennavn');
        expect(classStore.restoredElsewhere(res.filename)).toBe(entry.restored_at);
    });

    it('en gendannelse uden navn skriver backuppen, også når fanen kender netop det indhold', () => {
        const res = classStore.createClass('3kendt', 'Navn\nAnna\n', true);
        // Fanen her har set backuppens udgave (content)…
        classStore.updateClass(res.filename, content);
        classStore.getClass(res.filename, { track: true });
        // …og en anden fane har skrevet noget nyt bagefter.
        const classes = JSON.parse(localStorage.getItem('grupdk_classes'));
        const other = classes.find(c => c.filename === res.filename);
        other.content.data = [{ Navn: 'Anden fane', _rowId: 'r_a' }];
        other.last_modified = '2026-12-12T00:00:00.000Z';
        localStorage.setItem('grupdk_classes', JSON.stringify(classes));
        classStore._invalidateClassesCache();

        const out = classStore.updateClass(res.filename, content, { allowCreate: true });
        expect(out.unchanged).toBeUndefined();
        const stored = classStore.getClasses().find(c => c.filename === res.filename);
        expect(stored.content.data).toEqual(content.data);
    });

    it('null for en klasse, fanen ikke har indlæst', () => {
        const res = classStore.createClass('3uset', 'Navn\nAnna\n', true);
        classStore.updateClass(res.filename, content, { allowCreate: true, name: '3uset' });
        expect(classStore.restoredElsewhere(res.filename)).toBeNull();
    });
});

// 322. gennemsyn: ved fuldt lager gav oprettelse, omdøb og gendannelse to
// røde beskeder (den almene og kalderens egen). Nu er de tavse, og deres
// fejltekst siger det selv. Det almindelige gem (autoSave) siger intet
// selv og skal derfor stadig give den almene besked.
describe('fuldt lager: én besked pr. handling', () => {
    let errors;
    let spy;
    beforeEach(() => {
        localStorage.clear();
        errors = [];
        window.notifyError = (msg) => errors.push(msg);
    });
    afterEach(() => {
        spy?.mockRestore();
        spy = null;
        delete window.notifyError;
    });

    function fillUp() {
        spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
            throw Object.assign(new Error('fuld'), { name: 'QuotaExceededError' });
        });
    }
    const content = { data: [{ Navn: 'Anna' }], rules: [], id_column: 'Navn', separations: [], settings: {}, matrixSettings: {}, matrixRules: [], topics: [], columnOrders: {} };

    it('createClass er tavs, og fejlteksten siger, at lageret er fuldt', () => {
        fillUp();
        const res = classStore.createClass('fuld_a', 'Navn\nAnna\n', true);
        expect(res.error).toContain('lagerplads er fuld');
        expect(errors).toEqual([]);
    });

    it('renameClass er tavs, og fejlteksten siger, at lageret er fuldt', () => {
        const res = classStore.createClass('fuld_b', 'Navn\nAnna\n', true);
        fillUp();
        const renamed = classStore.renameClass(res.filename, 'Nyt navn');
        expect(renamed.error).toContain('lagerplads er fuld');
        expect(errors).toEqual([]);
    });

    it('updateClass med quiet (gendannelsen) er tavs', () => {
        fillUp();
        const res = classStore.updateClass('fuld_c.csv', content, { allowCreate: true, quiet: true });
        expect(res.error).toBeTruthy();
        expect(errors).toEqual([]);
    });

    it('det almindelige gem giver stadig den almene besked', () => {
        const res = classStore.createClass('fuld_d', 'Navn\nAnna\n', true);
        fillUp();
        const saved = classStore.updateClass(res.filename, content);
        expect(saved.error).toBeTruthy();
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('det seneste kunne ikke gemmes');
    });

    it('en ulæselig klasseliste: oprettelsen er også tavs, når kopien afvises', () => {
        localStorage.setItem('grupdk_classes', '{ikke json');
        classStore._invalidateClassesCache();
        fillUp();
        const res = classStore.createClass('fuld_e', 'Navn\nAnna\n', true);
        expect(res.error).toContain('lagerplads er fuld');
        // Kun beskeden om den ulæselige liste (højst én gang pr. fane), ikke den almene.
        expect(errors.filter(m => m.includes('det seneste kunne ikke gemmes'))).toEqual([]);
        spy.mockRestore();
        spy = null;
        localStorage.clear();
        classStore._invalidateClassesCache();
    });
});

describe('createClass: et navn, der findes, får et tal bag (341. gennemsyn)', () => {
    // To klasser med samme navn kan ikke kendes fra hinanden i klassemenuen.
    // Læreren indsætter en ny liste til "3.a" ved siden af den gamle med
    // regler og rangering og sletter bagefter den forkerte.
    beforeEach(() => localStorage.clear());
    const nameOf = (filename) => classStore.getClasses().find(c => c.filename === filename).name;

    it('den anden "3.a" hedder "3.a (2)" og siger det', () => {
        const first = classStore.createClass('3.a', 'Navn\nAnna\n', true);
        expect(first.warning).toBeUndefined();
        const second = classStore.createClass('3.a', 'Navn\nOle\n', true);
        expect(nameOf(first.filename)).toBe('3.a');
        expect(nameOf(second.filename)).toBe('3.a (2)');
        expect(second.name).toBe('3.a (2)');
        expect(second.warning).toContain('Der findes allerede en klasse, der hedder "3.a"');
        expect(second.warning).toContain('"3.a (2)"');
    });

    it('store og små bogstaver og ekstra mellemrum tæller som samme navn, og der tælles videre', () => {
        classStore.createClass('3.a', 'Navn\nAnna\n', true);
        classStore.createClass('3.a (2)', 'Navn\nBo\n', true);
        const res = classStore.createClass(' 3.A ', 'Navn\nOle\n', true);
        expect(nameOf(res.filename)).toBe('3.A (3)');
    });

    it('et nyt navn står, som læreren skrev det, og advarslerne om indholdet kommer stadig', () => {
        classStore.createClass('3.a', 'Navn\nAnna\n', true);
        const res = classStore.createClass('3.b', 'Navn,,,\nOle,,,\n', true);
        expect(nameOf(res.filename)).toBe('3.b');
        expect(res.warning).not.toContain('findes allerede');
        const again = classStore.createClass('3.b', 'Navn,,,\nPia,,,\n', true);
        expect(again.warning).toContain('findes allerede');
        expect(again.warning).toContain('tomme kolonner blev sprunget over');
    });
});

describe('renameClass: et navn, en anden klasse har, afvises (571. gennemsyn)', () => {
    // Omdøb gav to ens "3.a" i klassemenuen, som createClass undgik i 341.
    beforeEach(() => localStorage.clear());
    const names = () => classStore.getClasses().map(c => c.name);

    it('"3.b" kan ikke omdøbes til "3.a" eller " 3.A ", og intet ændres', () => {
        classStore.createClass('3.a', 'Navn\nAnna\n', true);
        const b = classStore.createClass('3.b', 'Navn\nOle\n', true);
        const res = classStore.renameClass(b.filename, ' 3.A ');
        expect(res.error).toBe('En anden klasse hedder allerede "3.a". Vælg et andet navn.');
        expect(names()).toEqual(['3.a', '3.b']);
    });

    it('klassen selv tæller ikke: "3a" kan blive til "3A"', () => {
        const a = classStore.createClass('3a', 'Navn\nAnna\n', true);
        classStore.createClass('3b', 'Navn\nOle\n', true);
        expect(classStore.renameClass(a.filename, '3A')).toEqual({ success: true, name: '3A' });
        expect(names()).toEqual(['3A', '3b']);
    });
});
