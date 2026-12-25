import { describe, it, expect } from 'vitest';
import { utils, read as readWorkbook, write as writeWorkbook } from '../../vendor/xlsx.mjs';
import { compactImportSheet, normalizeImportHeaders, sheetDataCells, readClassText, sameNameNote, looksLikeHeaderRow, planPaste, sheetToImportCsv, XLSX_READ_OPTIONS, hiddenSheetParts, hiddenSheetNote, sheetsToOffer, fillMergedCells, mergedCellsNote, sheetToImport, errorCellsNote } from './importData.js';
import { pickDisplayColumn } from './students.js';
import klasse from '../../../testdata/realistisk_klasse.json';

describe('grænserne for indlæsning af regneark', () => {
    it('ignorerer et fuldt Excel-område med kun tre udfyldte celler', () => {
        const sheet = utils.aoa_to_sheet([['Name'], ['Anna'], ['Bo']]);
        sheet['!ref'] = 'A1:XFD1048576';
        const result = compactImportSheet(sheet, utils, 501);
        expect(result['!ref']).toBe('A1:A3');
        expect(utils.sheet_to_csv(result)).toBe('Name\nAnna\nBo');
        expect(sheet['!ref']).toBe('A1:XFD1048576');
    });

    it('bevarer elever efter tomme rækker og kolonner samt talformat, nul og false', () => {
        const sheet = {
            B600: { t: 's', v: 'Name' }, Z600: { t: 's', v: 'Score' },
            B900: { t: 's', v: 'Anna' }, Z900: { t: 'n', v: 0, w: '0,0' },
            B1200: { t: 's', v: 'Bo' }, Z1200: { t: 'b', v: false },
            A1048576: { t: 'z' }, '!ref': 'A1:Z1048576',
        };
        const result = compactImportSheet(sheet, utils, 501);
        expect(result['!ref']).toBe('A1:B3');
        expect(utils.sheet_to_csv(result)).toBe('Name,Score\nAnna,"0,0"\nBo,FALSE');
    });

    it('tom formatering og tomme tekstceller tæller ikke som data', () => {
        expect(sheetDataCells({ A1: { t: 'z' }, B1: { t: 's', v: '  ' }, '!ref': 'A1:B1' })).toEqual([]);
        expect(() => compactImportSheet({}, utils, 501)).toThrow('ingen data');
    });

    it('grænsen tæller faktiske rækker, inklusive en eventuel overskrift', () => {
        const sheet = utils.aoa_to_sheet(Array.from({ length: 502 }, (_, i) => [`Row ${i}`]));
        expect(() => compactImportSheet(sheet, utils, 501)).toThrow('502');
        delete sheet.A502;
        expect(compactImportSheet(sheet, utils, 501)['!ref']).toBe('A1:A501');
        expect(() => compactImportSheet(sheet, utils, 500)).toThrow('501');
    });

    it('bevarer formlers gemte resultat og kolonner med kun en overskrift', () => {
        const sheet = { A1: { t: 's', v: 'Score' }, C1: { t: 's', v: 'Note' },
            A2: { t: 'n', f: '1+1', v: 2 }, '!ref': 'A1:C2' };
        expect(utils.sheet_to_csv(compactImportSheet(sheet, utils, 501))).toBe('Score,Note\n2,');
    });

    it('navne forbliver unikke også når omdøbninger selv kolliderer', () => {
        const input = ['A', 'A', 'A_2', 'A_3', '_rowId', 'Kolonne _rowId', '', 'Uden navn', '__proto__', 'constructor'];
        const output = normalizeImportHeaders(input);
        expect(new Set(output).size).toBe(input.length);
        expect(output).not.toContain('_rowId');
        expect(output).not.toContain('__proto__');
        expect(output).toContain('constructor');
        expect(output[2]).toBe('A_2');
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Importen afgør selv, om første linje er kolonnenavne (Kenneth 15/11 2026:
// et flueben, programmet selv kan regne ud, kan kun ødelægge noget).
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
describe('looksLikeHeaderRow og readClassText med "auto"', () => {
    const auto = (text) => readClassText(text, 'auto', 500);

    it('en liste med bare navne: første linje er en elev', () => {
        const r = auto('Anna Holm\nBo Lund\nCarla Dam');
        expect(r.usedHeaders).toBe(false);
        expect(r.headers).toEqual(['Navn']);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna Holm', 'Bo Lund', 'Carla Dam']);
    });

    it('"Navn" øverst er kolonnenavne — også alene i én kolonne', () => {
        expect(auto('Navn\nAnna\nBo').headers).toEqual(['Navn']);
        expect(auto('Navn\nAnna\nBo').data).toHaveLength(2);
        expect(auto('Elevnavn\tKøn\nAnna\tPige\nBo\tDreng').usedHeaders).toBe(true);
    });

    it('engelske kolonnenavne genkendes også ("Name" over én elev)', () => {
        const r = auto('Name\nCSV Student');
        expect(r.usedHeaders).toBe(true);
        expect(r.data.map(d => d.Name)).toEqual(['CSV Student']);
    });

    it('tekst over tal er kolonnenavne', () => {
        const r = auto('Deltager\tPoint\nAnna\t7\nBo\t10\nCarla\t4');
        expect(r.usedHeaders).toBe(true);
        expect(r.headers).toEqual(['Deltager', 'Point']);
    });

    it('et ord over værdier, der går igen, er kolonnenavne', () => {
        const r = auto('Deltager\tSpor\nAnna\tA\nBo\tB\nCarla\tA\nDan\tB\nEva\tA\nFie\tB');
        expect(r.usedHeaders).toBe(true);
        expect(r.data).toHaveLength(6);
    });

    it('uden kolonnenavne: "Anna  Pige" øverst er en elev, fordi "Pige" går igen nedenunder', () => {
        const r = auto('Anna\tPige\nBo\tDreng\nCarla\tPige\nDan\tDreng');
        expect(r.usedHeaders).toBe(false);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Carla', 'Dan']);
    });

    it('og et tal øverst i en tal-kolonne er en elev', () => {
        expect(auto('Anna\t7\nBo\t10\nCarla\t4').usedHeaders).toBe(false);
    });

    // En linje, der kun er kolonnenavne ("Navn"), giver siden 309. gennemsyn
    // en fejl i readClassText (se "kun kolonnenavne og ingen elever").
    it('én linje alene er en elev', () => {
        expect(auto('Anna Holm').usedHeaders).toBe(false);
        expect(looksLikeHeaderRow([['Navn']])).toBe(false);
    });

    // En titel over listen fra Excel: før kom den med som kolonnenavn, og
    // fordi skilletegnet blev gættet ud fra den, endte hver række i én celle.
    it('en titel over listen springes over, og kolonnerne læses rigtigt', () => {
        const r = auto('Klasse 2bx elevliste\nNavn\tKøn\tNiveau\nAnna Holm\tPige\tHøj\nBo Lund\tDreng\tLav');
        expect(r.headers).toEqual(['Navn', 'Køn', 'Niveau']);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna Holm', 'Bo Lund']);
        expect(r.warnings.join(' ')).toContain('"Klasse 2bx elevliste") er sprunget over');
    });

    it('en elev øverst over rækker uden kolonnenavne springes IKKE over', () => {
        const r = auto('Anna Holm\nBo Lund\tDreng\nCarla Dam\tPige');
        expect(r.data.map(d => d.Navn)).toContain('Anna Holm');
    });

    // 152. gennemsyn: én kolonne, der viser, at første linje er en elev,
    // vinder over et gæt i en anden. Før blev Anna til kolonnenavnene.
    it('uden kolonnenavne: en elev med en værdi, ingen andre har, er stadig en elev', () => {
        const r = auto('Anna Holm\tPige\tSpansk\nBo Ek\tDreng\tTysk\nCe Lund\tPige\tFransk\n'
            + 'Dan Bo\tDreng\tTysk\nEva Ny\tPige\tFransk\nFie Ma\tPige\tTysk\nGo Ra\tDreng\tFransk');
        expect(r.usedHeaders).toBe(false);
        expect(r.data.map(d => d.Navn)).toContain('Anna Holm');
        expect(r.data).toHaveLength(7);
    });

    it('og et tal øverst i en tal-kolonne vinder over et ord, der går igen, i en anden', () => {
        const r = auto('Anna\t7\tSyg\nBo\t10\tA\nCe\t4\tA\nDan\t12\tB\nEva\t2\tB\nFie\t7\tA');
        expect(r.usedHeaders).toBe(false);
        expect(r.data).toHaveLength(6);
    });

    it('den realistiske klasse: med kolonnenavne er de kolonnenavne, uden er første linje en elev', () => {
        // Bemærkning har en celle med linjeskift: den skal i anførselstegn.
        const cell = (v) => /[\t\n"]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');
        const toText = (rows) => rows.map(row => klasse.columns.map(c => cell(row[c] ?? '')).join('\t')).join('\n');
        const header = klasse.columns.join('\t');
        const withHeaders = auto(header + '\n' + toText(klasse.rows));
        expect(withHeaders.usedHeaders).toBe(true);
        expect(withHeaders.data).toHaveLength(klasse.rows.length);
        const without = auto(toText(klasse.rows));
        expect(without.usedHeaders).toBe(false);
        expect(without.data).toHaveLength(klasse.rows.length);
    });

    // Kan intet modbevise gættet ("Fritaget" over karakterer), bliver linjen
    // kolonnenavne — men så siges det, også ved en fil, som intet udsnit har.
    it('et gæt uden kendt kolonnenavn giver en advarsel med udvejen', () => {
        const r = auto('Anna Holm\tFritaget\nBo Ek\t7\nCe Lund\t10\nDan Bo\t4');
        expect(r.usedHeaders).toBe(true);
        expect(r.warnings.join(' ')).toContain('Første linje ("Anna Holm", "Fritaget") er læst som kolonnenavne');
        // Et kendt kolonnenavn er ikke et gæt: ingen advarsel.
        expect(auto('Navn\tKarakter\nBo Ek\t7\nCe Lund\t10\nDan Bo\t4').warnings.join(' ')).not.toContain('læst som kolonnenavne');
    });

    it('udvejen virker: "Navn" alene øverst gør Anna til en elev, uden en advarsel om at slette linjen', () => {
        const r = auto('Navn\nAnna Holm\tFritaget\nBo Ek\t7\nCe Lund\t10\nDan Bo\t4');
        expect(r.usedHeaders).toBe(true);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna Holm', 'Bo Ek', 'Ce Lund', 'Dan Bo']);
        expect(r.data[0]['Info 1']).toBe('Fritaget');
        expect(r.warnings.join(' ')).not.toContain('Slet linjen');
        expect(r.warnings.join(' ')).not.toContain('læst som kolonnenavne');
        expect(r.warnings.join(' ')).not.toContain('flere kolonner end overskrifterne');
        // En rigtig titel (ikke et kolonnenavn) giver stadig advarslen.
        expect(readClassText('Klasse 1a\nAnna\tPige\nBo\tDreng\nCe\tPige', true, 500).warnings.join(' ')).toContain('Slet linjen');
    });

    // (173): et kendt kolonnenavn, der også er en af kolonnens egne værdier,
    // er en elevs værdi. Før blev Anna til kolonnenavnene uden en advarsel.
    it('"Student" som værdi: første linje er en elev, når ordet går igen i kolonnen', () => {
        const r = auto('Anna Holm\tStudent\nBo Ek\tKursist\nCe Lund\tStudent\nDan Bo\tKursist\nEva Ny\tKursist');
        expect(r.usedHeaders).toBe(false);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna Holm', 'Bo Ek', 'Ce Lund', 'Dan Bo', 'Eva Ny']);
        // Samme ord i en anden kolonne end sin egen tæller stadig.
        expect(auto('Navn\tStatus\nAnna\tNavn\nBo\tKursist\nCe\tKursist').usedHeaders).toBe(true);
        // Et rigtigt kolonnenavn over værdier, det ikke selv er, er uændret.
        expect(auto('Status\tNavn\nStudent\tAnna\nKursist\tBo\nKursist\tCe').usedHeaders).toBe(true);
    });

    // Rådgiverens fund i 153.: en kopi af kolonnenavnene længere nede (to
    // lister efter hinanden) må ikke tælle som "ordet går igen i kolonnen".
    it('kolonnenavnene gentaget midt i listen er stadig kolonnenavne', () => {
        const r = auto('Navn\tKøn\nAnna\tPige\nBo\tDreng\nCe\tPige\nNavn\tKøn\nDan\tDreng\nEva\tPige');
        expect(r.headers).toEqual(['Navn', 'Køn']);
        expect(r.data[0]).toEqual({ Navn: 'Anna', 'Køn': 'Pige' });
        // Også "Navn" alene øverst og igen længere nede.
        expect(auto('Navn\nAnna Holm\tFritaget\nBo\t7\nNavn\nCe\t10\nDan\t4').data[0].Navn).toBe('Anna Holm');
    });

    // (176), 158. gennemsyn: kopien midt i listen blev før en elev, der hed
    // "Navn" med køn "Køn", uden en advarsel.
    it('en kopi af kolonnenavnene midt i listen bliver ikke en elev, og det siges', () => {
        const r = auto('Navn\tKøn\nAnna\tPige\nBo\tDreng\nCe\tPige\nnavn \tKØN\nDan\tDreng\nEva\tPige');
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan', 'Eva']);
        expect(r.warnings.join(' ')).toContain('1 linje længere nede var en kopi af kolonnenavnene');
        // "Navn" alene øverst og igen længere nede.
        const lone = auto('Navn\nAnna Holm\tFritaget\nBo\t7\nNavn\nCe\t10\nDan\t4');
        expect(lone.data.map(d => d.Navn)).toEqual(['Anna Holm', 'Bo', 'Ce', 'Dan']);
    });

    it('en titel gentaget over kolonnenavnene springes også over', () => {
        const r = auto('2bx elevliste\nNavn\tKøn\nAnna\tPige\nBo\tDreng\nCe\tPige\n2bx elevliste\nNavn\tKøn\nDan\tDreng\nEva\tPige');
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan', 'Eva']);
        expect(r.warnings.join(' ')).toContain('2 linjer længere nede var kopier af kolonnenavnene eller titlen');
    });

    it('kun nøjagtige kopier af RIGTIGE kolonnenavne springes over', () => {
        // En elev, der ligner kolonnenavnene i én celle, er en elev.
        expect(auto('Navn\tKøn\nAnna\tPige\nNavn\tDreng\nCe\tPige').data).toHaveLength(3);
        // Et ord, der står alene midt i listen uden kolonnenavne under sig, er en elev.
        const t = auto('2bx elevliste\nNavn\tKøn\nAnna\tPige\nBo\tDreng\nCe\tPige\n2bx elevliste\nDan\tDreng');
        expect(t.data.map(d => d.Navn)).toContain('2bx elevliste');
        // Gættede kolonnenavne (ingen kendte ord): en ens elev længere nede bliver.
        const g = readClassText('Anna\tFritaget\nBo\t7\nCe\t10\nAnna\tFritaget\nDan\t4', true, 500);
        expect(g.data).toHaveLength(4);
    });

    // (182), 159. gennemsyn: en ny titel på hver side ("side 2") blev en elev.
    it('en titel med et andet sidetal over kolonnenavnene springes over', () => {
        const r = auto('2bx side 1 af 2\nNavn\tKøn\nAnna\tPige\nBo\tDreng\nCe\tPige\n2bx side 2 af 2\nNavn\tKøn\nDan\tDreng\nEva\tPige');
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan', 'Eva']);
        expect(r.warnings.join(' ')).toContain('2 linjer længere nede var kopier af kolonnenavnene eller titlen');
    });

    it('en elev alene med sit navn lige over kopien af kolonnenavnene forsvinder ikke', () => {
        // Med en titel øverst: Ce ligner ikke titlen (bortset fra tal).
        const t = auto('2bx side 1\nNavn\tKøn\nAnna\tPige\nBo\tDreng\nCe\nNavn\tKøn\nDan\tDreng');
        expect(t.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan']);
        // Uden en titel øverst springes intet over ud over kopien.
        const n = auto('Navn\tKøn\nAnna\tPige\nBo\tDreng\nCe\nNavn\tKøn\nDan\tDreng');
        expect(n.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan']);
        // En linje, der ligner titlen, men har en værdi mere, er en elev.
        const v = auto('2bx side 1\nNavn\tKøn\nAnna\tPige\nBo\tDreng\n2bx side 2\tPige\nNavn\tKøn\nDan\tDreng');
        expect(v.data.map(d => d.Navn)).toContain('2bx side 2');
    });

    // (175): en elev med kun et navn øverst er ikke en titel, når linjen
    // under hende er en elev med "Student" som værdi.
    it('en elev øverst over en elev med "Student" springes ikke over som titel', () => {
        const r = auto('Anna\nBo\tStudent\nCe\tKursist\nDan\tStudent\nEva\tKursist');
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan', 'Eva']);
        expect(r.warnings.join(' ')).not.toContain('sprunget over');
        // En rigtig titel over rigtige kolonnenavne springes stadig over.
        expect(auto('Hold 2x\nNavn\tStatus\nBo\tStudent\nCe\tKursist\nDan\tStudent').headers).toEqual(['Navn', 'Status']);
    });

    it('true og false virker som før (bruges af createClass og testene)', () => {
        expect(readClassText('Anna\nBo', true, 500).headers).toEqual(['Anna']);
        expect(readClassText('Navn\nBo', false, 500).data).toHaveLength(2);
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Excel-vejen (153. gennemsyn, (172)): en rigtig .xlsx skrives og læses igen
// med importens egne indstillinger, så talformater, datoer og flettede celler
// er, som SheetJS giver dem fra en fil — ikke som aoa_to_sheet lader dem.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
describe('en Excel-fil hele vejen ind i readClassText', () => {
    const viaXlsx = (aoa, tweak) => {
        const sheet = utils.aoa_to_sheet(aoa);
        if (tweak) tweak(sheet);
        const book = utils.book_new();
        utils.book_append_sheet(book, sheet, 'Ark1');
        const back = readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'xlsx' }), XLSX_READ_OPTIONS);
        return readClassText(sheetToImportCsv(back.Sheets.Ark1, utils, 500), 'auto', 500);
    };

    it('en titel i en flettet celle springes over', () => {
        const r = viaXlsx([['Klasse 2bx elevliste'], ['Navn', 'Køn', 'Karakter'], ['Anna', 'Pige', 7], ['Bo', 'Dreng', 10], ['Ce', 'Pige', 4]],
            s => { s['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }]; });
        expect(r.headers).toEqual(['Navn', 'Køn', 'Karakter']);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce']);
    });

    it('en tom række 1 og kolonnenavnene i række 2', () => {
        const r = viaXlsx([[], ['Navn', 'Køn'], ['Anna', 'Pige'], ['Bo', 'Dreng'], ['Ce', 'Pige'], ['Dan', 'Dreng']]);
        expect(r.headers).toEqual(['Navn', 'Køn']);
        expect(r.data).toHaveLength(4);
    });

    it('uden kolonnenavne: tal med talformat "00" og decimaltal holder første elev', () => {
        const r = viaXlsx([['Anna', 7, 7.5], ['Bo', 10, 10.25], ['Ce', 4, 4], ['Dan', 12, 12]],
            s => { for (const k of ['B1', 'B2', 'B3', 'B4']) s[k].z = '00'; });
        expect(r.usedHeaders).toBe(false);
        // Decimaltal skrives med dansk komma ud fra værdien (2.5 i den kritiske gennemgang).
        expect(r.data[0]).toEqual({ Navn: 'Anna', 'Info 1': '07', 'Info 2': '7,5' });
    });

    it('datoer i Excels indbyggede format bliver danske', () => {
        const r = viaXlsx([['Navn', 'Fødselsdag'], ['Anna', new Date(2008, 0, 15)], ['Bo', new Date(2008, 4, 2)], ['Ce', new Date(2007, 11, 1)]]);
        expect(r.data.map(d => d['Fødselsdag'])).toEqual(['15-01-2008', '02-05-2008', '01-12-2007']);
    });

    it('"Student" som værdi i en fil (intet udsnit): ingen elev forsvinder', () => {
        const r = viaXlsx([['Anna Holm', 'Student'], ['Bo', 'Kursist'], ['Ce', 'Student'], ['Dan', 'Kursist'], ['Eva', 'Kursist']]);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna Holm', 'Bo', 'Ce', 'Dan', 'Eva']);
    });

    it('udvejen "Navn" alene øverst virker også i en fil', () => {
        const r = viaXlsx([['Navn'], ['Anna Holm', 'Fritaget'], ['Bo', 7], ['Ce', 10], ['Dan', 4]]);
        expect(r.usedHeaders).toBe(true);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna Holm', 'Bo', 'Ce', 'Dan']);
    });

    // (182), 159. gennemsyn: en fil, hvor hver side har sin titel, sine
    // kolonnenavne og en tom række imellem — ingen udsnit, så en titel, der
    // blev en elev, så læreren først på gruppekortene.
    it('hver side med sin egen titel, kolonnenavne og en tom række imellem', () => {
        const r = viaXlsx([['2bx side 1'], ['Navn', 'Køn'], ['Anna', 'Pige'], ['Bo', 'Dreng'], ['Ce', 'Pige'], [],
            ['2bx side 2'], ['Navn', 'Køn'], ['Dan', 'Dreng'], ['Eva', 'Pige']]);
        expect(r.headers).toEqual(['Navn', 'Køn']);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan', 'Eva']);
    });

    it('titel, kolonnenavne og 500 elever kan importeres; 501 elever kan ikke', () => {
        const sheetOf = n => [['Hold 1x'], ['Navn', 'Køn'], ...Array.from({ length: n }, (_, i) => [`Elev ${i}`, i % 2 ? 'Pige' : 'Dreng'])];
        expect(viaXlsx(sheetOf(500)).data).toHaveLength(500);
        expect(() => viaXlsx(sheetOf(501))).toThrow('503 rækker');
    });
});

describe('planPaste — Lectio uden kolonnenavne, alt andet "auto"', () => {
    it('Lectio: kun navnene og ingen kolonnenavne', () => {
        const plan = planPaste('Anna Holm, 2a 04 (2a)\nBo Lund, 2a 05 (2a)');
        expect(plan.lectio).not.toBeNull();
        expect(plan.content).toBe('Anna Holm\nBo Lund');
        expect(plan.hasHeaders).toBe(false);
    });

    it('alt andet: teksten som den er, og importen afgør kolonnenavnene', () => {
        const plan = planPaste('Navn\tKøn\nAnna\tPige');
        expect(plan.lectio).toBeNull();
        expect(plan.hasHeaders).toBe('auto');
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Skjulte rækker, kolonner og ark (154. gennemsyn, (174)): et ark med hele
// årgangen filtreret til én klasse ser kort ud i Excel, men alle rækker kom
// med uden et ord. Skrives som en rigtig .xlsx og læses med importens egne
// indstillinger — uden cellStyles ser SheetJS slet ikke, hvad der er skjult.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
describe('skjulte rækker, kolonner og ark i en Excel-fil', () => {
    const roundTrip = (book) => readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'xlsx' }), XLSX_READ_OPTIONS);
    const sheetVia = (aoa, tweak) => {
        const sheet = utils.aoa_to_sheet(aoa);
        tweak(sheet);
        const book = utils.book_new();
        utils.book_append_sheet(book, sheet, 'Ark1');
        return roundTrip(book).Sheets.Ark1;
    };
    // Hele årgangen; 2b og 2c er filtreret fra (rækkerne er skjult), og
    // kolonne B (CPR) er skjult.
    const year = [['Navn', 'CPR', 'Klasse'], ['Anna', '010101-0000', '2a'], ['Bo', '020202-0000', '2b'],
        ['Ce', '030303-0000', '2a'], ['Dan', '040404-0000', '2c'], ['Eva', '050505-0000', '2a']];
    const filtered = s => {
        s['!rows'] = []; s['!rows'][2] = { hidden: true }; s['!rows'][4] = { hidden: true };
        // En skjult række og kolonne med kun mellemrum tæller ikke (tom celle).
        s.A10 = { t: 's', v: '  ' }; s['!rows'][9] = { hidden: true };
        s.D2 = { t: 's', v: ' ' }; s['!cols'] = [{}, { hidden: true }, {}, { hidden: true }];
        s['!ref'] = 'A1:D10';
    };

    it('tæller skjulte rækker og kolonner med indhold', () => {
        const sheet = sheetVia(year, filtered);
        expect(hiddenSheetParts(sheet, utils)).toEqual({ rows: 2, columns: ['B'] });
        const note = hiddenSheetNote(sheet, utils);
        expect(note).toContain('2 rækker var skjult eller filtreret fra i Excel');
        expect(note).toContain('Kolonne B var skjult i Excel');
        expect(note).toContain('slet eleverne i elevlisten');
    });

    it('én skjult række: ental hele vejen ("slet eleven", ikke "eleverne")', () => {
        const note = hiddenSheetNote(sheetVia(year, s => { s['!rows'] = []; s['!rows'][2] = { hidden: true }; }), utils);
        expect(note).toBe('1 række var skjult eller filtreret fra i Excel og kom alligevel med i klassen. ' +
            'Skulle den ikke med, så slet den i Excel og importér filen igen, eller slet eleven i elevlisten.');
    });

    it('importen tager dem stadig med (intet forsvinder i stilhed)', () => {
        const sheet = sheetVia(year, filtered);
        const r = readClassText(sheetToImportCsv(sheet, utils, 500), 'auto', 500);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan', 'Eva']);
        expect(r.headers).toEqual(['Navn', 'CPR', 'Klasse']);
    });

    it('intet skjult giver ingen besked, og flere kolonner nævnes alle', () => {
        expect(hiddenSheetNote(sheetVia(year, () => {}), utils)).toBeNull();
        const note = hiddenSheetNote(sheetVia(year, s => { s['!cols'] = [{}, { hidden: true }, { hidden: true }]; }), utils);
        expect(note).toBe('Kolonnerne B og C var skjult i Excel og kom alligevel med. Skulle de ikke med, så slet dem ' +
            'i elevlisten (eller skjul indholdet med højreklik på kolonnenavnet).');
    });

    it('tæller rækkerne efter Excels rækkenumre, ikke efter tomme rækker er pakket væk', () => {
        // Tom række 2 og 3: Bo står i Excels række 5 (indeks 4), men efter
        // pakningen ville han stå i række 3 (indeks 2).
        const sheet = sheetVia([['Navn'], [], [], ['Anna'], ['Bo']], s => { s['!rows'] = []; s['!rows'][4] = { hidden: true }; });
        expect(hiddenSheetParts(sheet, utils).rows).toBe(1);
    });

    it('for mange rækker: beskeden siger, hvor mange der er skjult', () => {
        const aoa = [['Navn', 'Klasse']];
        for (let i = 0; i < 600; i++) aoa.push([`Elev ${i}`, i < 28 ? '2a' : '2b']);
        const sheet = sheetVia(aoa, s => { s['!rows'] = []; for (let r = 29; r <= 600; r++) s['!rows'][r] = { hidden: true }; });
        expect(() => sheetToImportCsv(sheet, utils, 500)).toThrow('601 rækker med indhold (heraf 572 skjult eller filtreret fra i Excel');
        // Uden skjulte rækker er beskeden som før.
        expect(() => sheetToImportCsv(sheetVia(aoa, () => {}), utils, 500)).toThrow(/601 rækker med indhold\. Det er flere/);
    });

    it('et skjult ark tilbydes ikke, medmindre kun skjulte ark har data', () => {
        const book = utils.book_new();
        utils.book_append_sheet(book, utils.aoa_to_sheet([['Navn'], ['Anna']]), 'Elever');
        utils.book_append_sheet(book, utils.aoa_to_sheet([['Opslag'], ['x']]), 'Lister');
        utils.book_append_sheet(book, utils.aoa_to_sheet([[]]), 'Tom');
        book.Workbook = { Sheets: [{}, { Hidden: 1 }, {}] };
        expect(sheetsToOffer(roundTrip(book))).toEqual(['Elever']);

        const onlyHidden = utils.book_new();
        utils.book_append_sheet(onlyHidden, utils.aoa_to_sheet([[]]), 'Tom');
        utils.book_append_sheet(onlyHidden, utils.aoa_to_sheet([['Navn'], ['Anna']]), 'Skjult');
        onlyHidden.Workbook = { Sheets: [{}, { Hidden: 1 }] };
        expect(sheetsToOffer(roundTrip(onlyHidden))).toEqual(['Skjult']);
    });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Flettede celler (155. gennemsyn, (177)): "2a" flettet ned over flere elever
// står kun i den øverste celle i filen. Før fik de andre en tom celle uden et
// ord. Cellerne under fletningen bygges som MANGLENDE (null), sådan som Excel
// gemmer dem — ikke som tomme tekstceller.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
describe('flettede celler i en Excel-fil', () => {
    const roundTrip = (book) => readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'xlsx' }), XLSX_READ_OPTIONS);
    const sheetVia = (aoa, merges) => {
        const sheet = utils.aoa_to_sheet(aoa);
        sheet['!merges'] = merges.map(range => utils.decode_range(range));
        const book = utils.book_new();
        utils.book_append_sheet(book, sheet, 'Ark1');
        return roundTrip(book).Sheets.Ark1;
    };
    const importOf = (sheet) => readClassText(sheetToImportCsv(sheet, utils, 500), 'auto', 500);
    const cols = ['Navn', 'Klasse', 'Køn'];

    it('værdien skrives ned i hver elev, fletningen dækker', () => {
        const sheet = sheetVia([cols, ['Anna', '2a', 'Pige'], ['Bo', null, 'Dreng'], ['Ce', null, 'Pige'],
            ['Dan', '2b', 'Dreng'], ['Eva', null, 'Pige']], ['B2:B4', 'B5:B6']);
        expect(sheet.B3).toBeUndefined(); // sådan gemmer filen det
        const r = importOf(sheet);
        expect(r.data.map(d => d.Klasse)).toEqual(['2a', '2a', '2a', '2b', '2b']);
        expect(sheetToImport(sheet, utils, 500).mergedFilled).toBe(3);
        // Arket selv er urørt (hiddenSheetParts tæller på det).
        expect(sheet.B3).toBeUndefined();
    });

    it('en dato beholder sit format, når den skrives ned', () => {
        const sheet = sheetVia([['Navn', 'Født'], ['Anna', new Date(Date.UTC(2008, 0, 15))], ['Bo', null], ['Ce', '01-02-2008']], ['B2:B3']);
        const r = importOf(sheet);
        expect(r.data.map(d => d.Født)).toEqual(['15-01-2008', '15-01-2008', '01-02-2008']);
    });

    it('en titel flettet hen over arket forbliver én titel', () => {
        const sheet = sheetVia([['Elevliste 2a', null, null], cols, ['Anna', '2a', 'Pige'], ['Bo', '2a', 'Dreng']], ['A1:C1']);
        const r = importOf(sheet);
        expect(r.headers).toEqual(cols);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo']);
        expect(fillMergedCells(sheet, utils).filled).toBe(0);
    });

    it('kun nedad i første kolonne: en fletning over to kolonner fylder ikke den anden', () => {
        const sheet = sheetVia([cols, ['Anna', '2a', null], ['Bo', null, null], ['Ce', '2b', 'Pige']], ['B2:C3']);
        const r = importOf(sheet);
        expect(r.data.map(d => [d.Klasse, d.Køn])).toEqual([['2a', ''], ['2a', ''], ['2b', 'Pige']]);
    });

    it('en tom skillelinje inde i fletningen bliver ikke en elev uden navn', () => {
        const sheet = sheetVia([cols, ['Anna', '2a', 'Pige'], [null, null, null], ['Bo', null, 'Dreng']], ['B2:B4']);
        const r = importOf(sheet);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo']);
        expect(r.data.map(d => d.Klasse)).toEqual(['2a', '2a']);
        expect(r.warnings.join(' ')).not.toContain('uden navn');
    });

    it('en celle med indhold under fletningen overskrives aldrig', () => {
        const sheet = sheetVia([cols, ['Anna', '2a', 'Pige'], ['Bo', '2x', 'Dreng'], ['Ce', null, 'Pige']], ['B2:B4']);
        expect(importOf(sheet).data.map(d => d.Klasse)).toEqual(['2a', '2x', '2a']);
    });

    it('en tom øverste celle fylder intet', () => {
        const sheet = sheetVia([cols, ['Anna', null, 'Pige'], ['Bo', null, 'Dreng'], ['Ce', '2b', 'Pige']], ['B2:B3']);
        expect(fillMergedCells(sheet, utils).filled).toBe(0);
        // Kun mellemrum øverst er også tomt (samme regel som sheetDataCells).
        const spaces = sheetVia([cols, ['Anna', '  ', 'Pige'], ['Bo', null, 'Dreng'], ['Ce', '2b', 'Pige']], ['B2:B3']);
        expect(fillMergedCells(spaces, utils).filled).toBe(0);
    });

    it('en formel skrives ned som sit resultat, ikke som formlen', () => {
        const sheet = utils.aoa_to_sheet([cols, ['Anna', 3, 'Pige'], ['Bo', null, 'Dreng']]);
        sheet.B2.f = '1+2';
        sheet['!merges'] = [utils.decode_range('B2:B3')];
        const filled = fillMergedCells(sheet, utils).sheet;
        expect(filled.B3.v).toBe(3);
        expect(filled.B3.f).toBeUndefined();
    });

    it('kolonnenavne over to linjer: "Navn" flettet ned bliver ikke en elev, der hedder "Navn"', () => {
        const aoa = [['Navn', 'Karakter', null], [null, 'Mundtlig', 'Skriftlig'], ['Anna', '7', '10'], ['Bo', '4', '7'], ['Ce', '12', '10']];
        const sheet = sheetVia(aoa, ['A1:A2', 'B1:C1']);
        expect(fillMergedCells(sheet, utils).filled).toBe(0);
        const r = importOf(sheet);
        // Samme resultat som uden fletninger: linje to er (som før) en
        // række uden navn, og det siges.
        const plain = importOf(sheetVia(aoa, []));
        expect(r).toEqual(plain);
        expect(r.data.map(d => d.Navn)).not.toContain('Navn');
        // Også et kolonnenavn, Grupper ikke kender, i arkets øverste linje.
        const own = sheetVia([['Deltager', 'Karakter', null], [null, 'Mundtlig', 'Skriftlig'], ['Anna', '7', '10'], ['Bo', '4', '7']], ['A1:A2', 'B1:C1']);
        expect(fillMergedCells(own, utils).filled).toBe(0);
    });

    it('kolonnenavne over to linjer under en titel: "Navn" skrives heller ikke ned dér', () => {
        const aoa = [['Elevliste 2a', null, null], ['Navn', 'Karakter', null], [null, 'Mundtlig', 'Skriftlig'],
            ['Anna', '7', '10'], ['Bo', '4', '7'], ['Ce', '12', '10']];
        const sheet = sheetVia(aoa, ['A1:C1', 'A2:A3', 'B2:C2']);
        expect(fillMergedCells(sheet, utils).filled).toBe(0);
        const r = importOf(sheet);
        expect(r).toEqual(importOf(sheetVia(aoa, [])));
        expect(r.data.map(d => d.Navn)).not.toContain('Navn');
    });

    it('formaterede tomme celler under fletningen (sådan gemmer Excel en fletning med kant) udfyldes også', () => {
        const sheet = sheetVia([cols, ['Anna', '2a', 'Pige'], ['Bo', null, 'Dreng'], ['Ce', null, 'Pige']], ['B2:B4']);
        sheet.B3 = { t: 'z' };
        sheet.B4 = { t: 'z' };
        expect(importOf(sheet).data.map(d => d.Klasse)).toEqual(['2a', '2a', '2a']);
    });

    it('beskeden', () => {
        expect(mergedCellsNote(0)).toBeNull();
        expect(mergedCellsNote(1)).toContain('1 celle var flettet');
        expect(mergedCellsNote(9)).toBe('9 celler var flettet sammen med cellen ovenover i Excel. ' +
            'Værdien fra den flettede celle er sat ind hos hver elev, den dækker, sådan som det ser ud i Excel.');
    });

    it('.xls læses på samme måde', () => {
        const sheet = utils.aoa_to_sheet([cols, ['Anna', '2a', 'Pige'], ['Bo', null, 'Dreng'], ['Ce', null, 'Pige']]);
        sheet['!merges'] = [utils.decode_range('B2:B4')];
        const book = utils.book_new();
        utils.book_append_sheet(book, sheet, 'Ark1');
        const back = readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'biff8' }), XLSX_READ_OPTIONS).Sheets.Ark1;
        expect(importOf(back).data.map(d => d.Klasse)).toEqual(['2a', '2a', '2a']);
    });
});

// (248) Kenneth 6/12 2026: to elever med samme navn kan ikke skelnes bagefter.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Fejlceller fra Excel (#I/T, #DIVISION/0!) bliver tomme (530. gennemsyn).
// SheetJS giver den engelske kode, som en dansk lærer ikke kender, og som
// tekst ville Klyng samle alle "#N/A" som én værdi.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
describe('fejlceller i en Excel-fil', () => {
    const bookWith = (sheet) => {
        const book = utils.book_new();
        utils.book_append_sheet(book, sheet, 'Ark1');
        return book;
    };
    const roundTrip = (sheet, bookType) =>
        readWorkbook(writeWorkbook(bookWith(sheet), { type: 'array', bookType }), XLSX_READ_OPTIONS).Sheets.Ark1;
    const withErrors = () => {
        const sheet = utils.aoa_to_sheet([['Navn', 'Snit', 'Hold'], ['Anna', null, 'A'], ['Bo', 7, null], ['Ce', 4, 'B']]);
        sheet.B2 = { t: 'e', v: 0x07, w: '#DIV/0!', f: 'AVERAGE(D2:E2)' };
        sheet.C3 = { t: 'e', v: 0x2A, w: '#N/A', f: 'VLOOKUP(A3,Hold!A:B,2,0)' };
        return sheet;
    };

    for (const bookType of ['xlsx', 'biff8']) {
        it(`bliver tomme celler, og antallet tælles (${bookType})`, () => {
            const sheet = roundTrip(withErrors(), bookType);
            expect(sheet.B2.t).toBe('e'); // sådan læser SheetJS filen
            const imported = sheetToImport(sheet, utils, 40);
            expect(imported.errorCells).toBe(2);
            const r = readClassText(imported.csv, 'auto', 40);
            expect(r.data.map(d => d.Snit)).toEqual(['', '7', '4']);
            expect(r.data.map(d => d.Hold)).toEqual(['A', '', 'B']);
            expect(imported.csv).not.toContain('#');
        });
    }

    it('en fejl i en flettet celle tælles for hver elev, den dækker', () => {
        const sheet = utils.aoa_to_sheet([['Navn', 'Hold'], ['Anna', null], ['Bo', null], ['Ce', 'B']]);
        sheet.B2 = { t: 'e', v: 0x2A, w: '#N/A' };
        sheet['!merges'] = [utils.decode_range('B2:B3')];
        const imported = sheetToImport(roundTrip(sheet, 'xlsx'), utils, 40);
        expect(imported.mergedFilled).toBe(1);
        expect(imported.errorCells).toBe(2);
        expect(readClassText(imported.csv, 'auto', 40).data.map(d => d.Hold)).toEqual(['', '', 'B']);
    });

    it('ingen fejlceller giver 0 og ingen besked', () => {
        const sheet = roundTrip(utils.aoa_to_sheet([['Navn', 'Snit'], ['Anna', 7], ['Bo', 4]]), 'xlsx');
        expect(sheetToImport(sheet, utils, 40).errorCells).toBe(0);
        expect(errorCellsNote(0)).toBeNull();
    });

    it('beskeden', () => {
        expect(errorCellsNote(1)).toBe('1 celle viste en fejl i Excel (fx #I/T eller #DIVISION/0!, ' +
            'fra en formel, der ikke kunne regnes ud) og er sat ind som tom. ' +
            'Skal værdierne med, så ret formlerne i Excel og importér filen igen.');
        expect(errorCellsNote(3)).toContain('3 celler viste en fejl');
        expect(errorCellsNote(3)).toContain('sat ind som tomme');
    });

    it('indsat tekst røres ikke: dér ser læreren værdien i udsnittet', () => {
        const r = readClassText('Navn;Snit\nAnna;#I/T\nBo;7\nCe;4', 'auto', 40);
        expect(r.data.map(d => d.Snit)).toEqual(['#I/T', '7', '4']);
    });
});

describe('readClassText: en kolonne med "Efternavn, Fornavn" (266. gennemsyn)', () => {
    it('bliver én navnekolonne, også under "Navn"', () => {
        const text = 'Hansen, Anne\nJensen, Bo\nBerg, Carl\nDahl, Dea\nHolm, Emil\nKrag, Frida\nLund, Gry';
        const r = readClassText(text, 'auto', 500);
        expect(r.headers).toEqual(['Navn']);
        expect(r.data.map(d => d.Navn)).toEqual(['Hansen, Anne', 'Jensen, Bo', 'Berg, Carl', 'Dahl, Dea', 'Holm, Emil', 'Krag, Frida', 'Lund, Gry']);
        const h = readClassText('Navn\n' + text, 'auto', 500);
        expect(h.headers).toEqual(['Navn']);
        expect(h.data).toHaveLength(7);
    });

    it('"Efternavn, Fornavn" øverst giver to kolonner', () => {
        const r = readClassText('Efternavn, Fornavn\nHansen, Anne\nJensen, Bo\nBerg, Carl\nDahl, Dea\nHolm, Emil\nKrag, Frida', 'auto', 500);
        expect(r.headers).toEqual(['Efternavn', 'Fornavn']);
        expect(r.data[0]).toEqual({ Efternavn: 'Hansen', Fornavn: 'Anne' });
    });
});

describe('sameNameNote: en stille note, når to elever har samme navn', () => {
    it('intet, når alle navne er forskellige, og tomme navne tæller ikke', () => {
        expect(sameNameNote([{ Navn: 'Anna Berg' }, { Navn: 'Bo Dahl' }, { Navn: '' }, { Navn: ' ' }], 'Navn')).toBe('');
        expect(sameNameNote([], 'Navn')).toBe('');
    });
    it('ét navn to gange: nævner navnet og antallet', () => {
        expect(sameNameNote([{ Navn: 'Emil Hansen' }, { Navn: 'Bo Dahl' }, { Navn: 'emil  hansen ' }], 'Navn'))
            .toBe('2 elever hedder Emil Hansen. Skriv fx et mellemnavn eller et forbogstav, så du kan kende dem fra hinanden.');
    });
    it('samme tegnform: å som ét tegn og som a + ring er samme navn', () => {
        expect(sameNameNote([{ Navn: 'Åse Lund' }, { Navn: 'Åse Lund' }], 'Navn')).toMatch(/^2 elever hedder Åse Lund\./);
    });
    it('flere navne: højst tre, resten tælles', () => {
        const rows = ['A', 'A', 'B', 'B', 'B', 'C', 'C', 'D', 'D', 'E', 'E', 'F'].map(n => ({ Navn: n }));
        expect(sameNameNote(rows, 'Navn')).toBe('Nogle elever har samme navn: A (2), B (3), C (2) og 2 navne mere. Skriv fx et mellemnavn eller et forbogstav, så du kan kende dem fra hinanden.');
        expect(sameNameNote(['A', 'A', 'B', 'B'].map(n => ({ Navn: n })), 'Navn')).toMatch(/^Nogle elever har samme navn: A \(2\) og B \(2\)\./);
    });
    it('kun navnekolonnen: ens værdier i andre kolonner tæller ikke', () => {
        expect(sameNameNote([{ Navn: 'Anna', Køn: 'K' }, { Navn: 'Bo', Køn: 'K' }], 'Navn')).toBe('');
    });
});

describe('readClassText: Excels "sep="-linje (307. gennemsyn)', () => {
    it('bliver hverken en elev eller en titel-advarsel', () => {
        const noHeaders = readClassText('sep=;\nAnna;Pige;7,5\nBo;Dreng;10\nCarl;Dreng;4\n', 'auto', 500);
        expect(noHeaders.data.map(r => r.Navn)).toEqual(['Anna', 'Bo', 'Carl']);
        expect(noHeaders.warnings).toEqual([]);

        const withHeaders = readClassText('sep=;\nNavn;Køn;Karakter\nAnna;Pige;7,5\nBo;Dreng;10\n', 'auto', 500);
        expect(withHeaders.headers).toEqual(['Navn', 'Køn', 'Karakter']);
        expect(withHeaders.data.map(r => r.Karakter)).toEqual(['7,5', '10']);
        expect(withHeaders.warnings).toEqual([]);

        const onlyNames = readClassText('sep=;\nAnna\nBo\nCarl\n', 'auto', 500);
        expect(onlyNames.data.map(r => r.Navn)).toEqual(['Anna', 'Bo', 'Carl']);
        expect(onlyNames.warnings).toEqual([]);
    });
});

describe('readClassText: kun kolonnenavne og ingen elever (309. gennemsyn)', () => {
    // Før blev "Navn" en elev, der hed "Navn", i stilhed, og med en titel
    // over blev det to falske elever. En fil har intet udsnit.
    it('afviser en liste med kun kolonnenavne', () => {
        const read = readClassText('Navn;Køn;Karakter\n', 'auto', 40);
        expect(read.error).toMatch(/kun kolonnenavne \(Navn, Køn, Karakter\) og ingen elever/);
    });

    it('afviser en titel over kolonnenavnene uden elever', () => {
        expect(readClassText('Klasse 2bx\nNavn;Køn\n', 'auto', 40).error).toMatch(/ingen elever/);
    });

    it('afviser kolonnenavne over tomme rækker (en tom skabelon fra Excel)', () => {
        expect(readClassText('Nr;Navn;Køn\n;;\n;;\n', 'auto', 40).error).toMatch(/\(Nr, Navn, Køn\)/);
    });

    it('rammer ikke en klasse med én elev, heller ikke med et kolonneord som værdi', () => {
        const one = readClassText('Anna Holm;Student\n', 'auto', 40);
        expect(one.error).toBeUndefined();
        expect(one.data.map(r => r.Navn)).toEqual(['Anna Holm']);
        const two = readClassText('Anna Holm\nBo Berg\n', 'auto', 40);
        expect(two.data.map(r => r.Navn)).toEqual(['Anna Holm', 'Bo Berg']);
    });

    it('rammer ikke kolonnenavne med én elev under', () => {
        const read = readClassText('Navn;Køn\nAnna Holm;Pige\n', 'auto', 40);
        expect(read.data).toEqual([{ Navn: 'Anna Holm', Køn: 'Pige' }]);
    });

    it('gælder kun "auto": Lectio-navnene (hasHeaders false) læses som før', () => {
        expect(readClassText('Navn\n', false, 40).data).toEqual([{ Navn: 'Navn' }]);
    });
});

// Lærerturen 11/12 kl. 19 (342. gennemsyn): et Excel-ark har tit en
// sumlinje under listen ("Gennemsnit" under karaktererne). Før blev den en
// elev, og udsnittet viste den ikke ("… og 1 elev mere").
describe('readClassText: en sumlinje nederst (342. gennemsyn)', () => {
    const list = 'Navn\tKøn\tKarakter\nAnna\tK\t10\nBo\tM\t7\nCe\tK\t12\nDan\tM\t4\n';

    it('springer "Gennemsnit" med et decimaltal over og siger det', () => {
        const r = readClassText(list + '\t\t\nGennemsnit\t\t8,25\n', 'auto', 40);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan']);
        expect(r.warnings.join(' ')).toContain('Sidste linje ("Gennemsnit") er sprunget over');
    });

    it('springer to sumlinjer over, også med kolon og store bogstaver', () => {
        const r = readClassText(list + 'I ALT:\t\t33\nSnit\t\t8.25\n', 'auto', 40);
        expect(r.data).toHaveLength(4);
        expect(r.warnings.join(' ')).toContain('De sidste 2 linjer ("I ALT:" og "Snit")');
    });

    it('en elev, der hedder "Total", med et køn er stadig en elev', () => {
        const r = readClassText(list + 'Total\tM\t7\n', 'auto', 40);
        expect(r.data.map(d => d.Navn)).toContain('Total');
        expect(r.warnings.join(' ')).not.toContain('sumlinje');
    });

    it('et sum-ord alene uden tal er en elev, og et sum-ord midt i listen rører ingen', () => {
        expect(readClassText('Anna\nBo\nSum\n', 'auto', 40).data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Sum']);
        const middle = readClassText('Navn\tKarakter\nAnna\t7\nSnit\t4\nBo\t10\n', 'auto', 40);
        expect(middle.data.map(d => d.Navn)).toEqual(['Anna', 'Snit', 'Bo']);
    });

    it('tallet i samme celle som ordet er også en sumlinje (602.)', () => {
        const names = 'Anna Holm\nBo Juul\nClara Krag\n';
        for (const label of ['I alt: 3', 'I alt 3 elever', 'Antal elever: 3', 'Total (3)']) {
            for (const text of [names + label, label + '\n' + names, 'Navn\n' + names + label]) {
                const r = readClassText(text, 'auto', 40);
                expect(r.data.map(d => d.Navn), text).toEqual(['Anna Holm', 'Bo Juul', 'Clara Krag']);
                expect(r.warnings.join(' '), text).toContain(`"${label}"`);
            }
        }
        for (const label of ['Sum Jensen', 'Total', 'Elev 3', 'Snit-Hansen']) {
            expect(readClassText(names + label, 'auto', 40).data.map(d => d.Navn), label).toContain(label);
        }
    });

    it('"Antal elever" nederst og "Gennemsnit" over den springes begge over (564.)', () => {
        const r = readClassText(list + 'Gennemsnit\t\t8,25\nAntal elever\t4\t\n', 'auto', 40);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan']);
        expect(r.warnings.join(' ')).toContain('"Gennemsnit" og "Antal elever"');
    });

    it('små ord, et tal eller en parentes efter sum-ordet tæller; et navn gør ikke (564.)', () => {
        for (const label of ['Gennemsnit for klassen', 'I alt (4 elever)', 'Gns. karakter:', 'Sum 2.x']) {
            expect(readClassText(list + label + '\t\t33\n', 'auto', 40).data, label).toHaveLength(4);
        }
        for (const name of ['Sum Jensen', 'Antal Holm', 'Snit-Hansen', 'Totalt Ny']) {
            expect(readClassText(list + name + '\t\t7\n', 'auto', 40).data.map(d => d.Navn), name).toContain(name);
        }
    });

    it('et hårdt mellemrum og et kolon efter sum-ordet tæller også (565.)', () => {
        const r = readClassText(list + 'Gennemsnit\t\t8,25\nAntal\u00a0elever\t4\t\n', 'auto', 40);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan']);
        for (const label of ['Gennemsnit: 2.x', 'Gennemsnit\u00a0for klassen', 'I\u00a0alt: (4)']) {
            expect(readClassText(list + label + '\t\t33\n', 'auto', 40).data, label).toHaveLength(4);
        }
        expect(readClassText(list + 'Sum: Jensen\t\t7\n', 'auto', 40).data.map(d => d.Navn)).toContain('Sum: Jensen');
    });

    it('"Antal Elever" med stort E er også en sumlinje; et navn er stadig en elev (567.)', () => {
        const r = readClassText(list + 'Gennemsnit\t\t8,25\nAntal Elever\t4\t\n', 'auto', 40);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce', 'Dan']);
        expect(r.warnings.join(' ')).toContain('"Gennemsnit" og "Antal Elever"');
        for (const label of ['Gennemsnit Klassen', 'Total Point:', 'Gns. Karakter (4)']) {
            expect(readClassText(list + label + '\t\t33\n', 'auto', 40).data, label).toHaveLength(4);
        }
        for (const name of ['Antal Eleonora', 'Sum Elevsen']) {
            expect(readClassText(list + name + '\t\t7\n', 'auto', 40).data.map(d => d.Navn), name).toContain(name);
        }
    });

    it('en sumlinje ØVERST, over eller under kolonnenavnene, bliver ikke en elev (568.)', () => {
        const body = 'Anna\tK\t10\nBo\tM\t7\nCe\tK\t12\nDan\tM\t4\n';
        for (const text of [
            'Gennemsnit\t\t8,25\nNavn\tKøn\tKarakter\n' + body,
            'Navn\tKøn\tKarakter\nGennemsnit\t\t8,25\n' + body,
            'Gennemsnit\t\t8,25\n' + body,
        ]) {
            const r = readClassText(text, 'auto', 40);
            expect(r.data.map(d => d.Navn), text).toEqual(['Anna', 'Bo', 'Ce', 'Dan']);
            expect(r.warnings.join(' '), text).toContain('Linjen "Gennemsnit" øverst er sprunget over');
        }
        const both = readClassText('I alt:\t\t33\nNavn\tKøn\tKarakter\nAntal elever\t4\t\n' + body + 'Snit\t\t8,25\n', 'auto', 40);
        expect(both.headers).toEqual(['Navn', 'Køn', 'Karakter']);
        expect(both.data).toHaveLength(4);
        expect(both.warnings.join(' ')).toContain('Linjerne "I alt:" og "Antal elever" øverst');
        // Et navn øverst med kun tal ved siden af er stadig en elev.
        expect(readClassText('Navn\tKøn\tKarakter\nSum Jensen\t\t7\n' + body, 'auto', 40).data.map(d => d.Navn)).toContain('Sum Jensen');
        // Uden kolonnenavne gælder det samme, men mindst én elev bliver.
        expect(readClassText('Total\t7\nBo\t4\n', 'auto', 40).data.map(d => d.Navn)).toEqual(['Bo']);
        expect(readClassText('Total\t7\n', 'auto', 40).data.map(d => d.Navn)).toEqual(['Total']);
    });

    it('en titel over en sumlinje over kolonnenavnene springes over (569.)', () => {
        const body = 'Anna\tK\t10\nBo\tM\t7\nCe\tK\t12\n';
        const r = readClassText('2x Samfundsfag\nGennemsnit\t\t9,67\nNavn\tKøn\tKarakter\n' + body, 'auto', 40);
        expect(r.headers).toEqual(['Navn', 'Køn', 'Karakter']);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce']);
        expect(r.warnings.join(' ')).toContain('Første linje ("2x Samfundsfag") er sprunget over');
        expect(r.warnings.join(' ')).toContain('Linjen "Gennemsnit" øverst er sprunget over');
        // To sumlinjer mellem titlen og kolonnenavnene.
        const two = readClassText('2x\nI alt\t\t29\nAntal elever\t3\t\nNavn\tKøn\tKarakter\n' + body, 'auto', 40);
        expect(two.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce']);
        // To sumlinjer over kolonnenavnene uden titel.
        expect(readClassText('I alt\t\t29\nAntal elever\t3\t\nNavn\tKøn\tKarakter\n' + body, 'auto', 40).data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce']);
        // Uden et rigtigt kolonnenavn under sumlinjen er første linje ingen titel.
        const noHeader = readClassText('Dorte\nGennemsnit\t9\nAnna\t10\nBo\t7\n', 'auto', 40);
        expect(noHeader.data.map(d => d.Navn)).toContain('Dorte');
    });

    it('lader altid mindst én elev blive', () => {
        const r = readClassText('Navn\tKarakter\nSum\t7\n', 'auto', 40);
        expect(r.data.map(d => d.Navn)).toEqual(['Sum']);
    });

    it('også i en .xlsx med en formel og en tom række over sumlinjen', () => {
        const sheet = utils.aoa_to_sheet([['Navn', 'Karakter'], ['Anna', 7], ['Bo', 10], ['Ce', 4], [], ['Gennemsnit', null]]);
        sheet.B6 = { t: 'n', f: 'AVERAGE(B2:B4)', v: 7 };
        const book = utils.book_new();
        utils.book_append_sheet(book, sheet, 'Ark1');
        const back = readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'xlsx' }), XLSX_READ_OPTIONS);
        const r = readClassText(sheetToImportCsv(back.Sheets.Ark1, utils, 500), 'auto', 500);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna', 'Bo', 'Ce']);
        expect(r.warnings.join(' ')).toContain('"Gennemsnit"');
    });
});

describe('Fornavn og Efternavn i hver sin kolonne (462. gennemsyn)', () => {
    const read = (text) => readClassText(planPaste(text).content, 'auto', 500);

    it('to med samme fornavn, men forskellige efternavne, peger på Kort navn', () => {
        const r = read('Fornavn\tEfternavn\tKøn\nEmil\tHansen\tM\nEmil\tBerg\tM\nIda\tHolm\tK\n');
        expect(pickDisplayColumn(r.headers, r.data)).toBe('Fornavn');
        expect(sameNameNote(r.data, 'Fornavn', r.headers)).toBe('2 elever hedder Emil i "Fornavn". De står ens på gruppekortene. '
            + 'Vælg "+ Lav kort navn (fornavn)" under "Vis:" i elevlisten, så får de et bogstav fra efternavnet med.');
    });

    it('to med samme fulde navn beder stadig om et mellemnavn og nævner hele navnet', () => {
        const r = read('Fornavn\tEfternavn\nEmil\tHansen\nemil\thansen\nEmil\tBerg\n');
        expect(sameNameNote(r.data, 'Fornavn', r.headers)).toBe('2 elever hedder Emil Hansen. '
            + 'Skriv fx et mellemnavn eller et forbogstav, så du kan kende dem fra hinanden.');
    });

    it('et mellemnavn skiller to ens fornavne og efternavne ad', () => {
        const r = read('Fornavn\tMellemnavn\tEfternavn\nEmil\tBo\tHansen\nEmil\t\tHansen\n');
        expect(sameNameNote(r.data, 'Fornavn', r.headers)).toMatch(/^2 elever hedder Emil i "Fornavn"\./);
    });

    it('flere ens fornavne står i én note', () => {
        const r = read('Fornavn\tEfternavn\nEmil\tHansen\nEmil\tBerg\nIda\tHolm\nIda\tDahl\n');
        expect(sameNameNote(r.data, 'Fornavn', r.headers)).toMatch(/^Nogle elever har samme fornavn: Emil \(2\) og Ida \(2\)\. De står ens/);
    });

    it('Efternavn først: gruppekortene viser fornavnet', () => {
        const r = read('Efternavn\tFornavn\nHansen\tEmil\nBerg\tIda\n');
        expect(pickDisplayColumn(r.headers, r.data)).toBe('Fornavn');
    });

    it('en Navn-kolonne går stadig forud, og uden kolonnerne er noten som før', () => {
        expect(pickDisplayColumn(['Fornavn', 'Efternavn', 'Navn'], [])).toBe('Navn');
        expect(sameNameNote([{ Fornavn: 'Emil', Efternavn: 'A' }, { Fornavn: 'Emil', Efternavn: 'B' }], 'Fornavn'))
            .toMatch(/^2 elever hedder Emil\. Skriv/);
    });
});

// 542. gennemsyn: SheetJS skriver arket med komma og citerer ikke et ";" eller
// en tabulator i en celle. Gættet på skilletegnet lod dem vinde, og arket blev
// delt i flere kolonner. Fil-vejen siger nu selv "sep=,".
describe('Excel-ark med semikolon eller tabulator i cellerne', () => {
    const viaFile = (aoa) => {
        const book = utils.book_new();
        utils.book_append_sheet(book, utils.aoa_to_sheet(aoa), 'A');
        const wb = readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'xlsx' }), XLSX_READ_OPTIONS);
        return readClassText(sheetToImport(wb.Sheets.A, utils, 40).csv, 'auto', 40);
    };

    it('én kolonne med semikolon bliver én kolonne', () => {
        const r = viaFile([['Navn'], ['Anna; 1g'], ['Bo; 1g'], ['Ce; 2g']]);
        expect(r.headers).toEqual(['Navn']);
        expect(r.data.map(d => d.Navn)).toEqual(['Anna; 1g', 'Bo; 1g', 'Ce; 2g']);
    });

    it('én kolonne uden kolonnenavn med semikolon bliver én kolonne', () => {
        const r = viaFile([['Holm; Anna'], ['Bo; Ane'], ['Cy; Lis']]);
        expect(r.headers).toEqual(['Navn']);
        expect(r.data.map(d => d.Navn)).toEqual(['Holm; Anna', 'Bo; Ane', 'Cy; Lis']);
    });

    it('én kolonne med tabulator bliver én kolonne', () => {
        const r = viaFile([['Navn'], ['Anna\tA'], ['Bo\tB'], ['Ce\tC']]);
        expect(r.headers).toEqual(['Navn']);
        expect(r.data[0].Navn).toBe('Anna\tA');
    });

    it('to kolonner med semikolon på hver linje, også kolonnenavnene', () => {
        const r = viaFile([['Navn; fornavn', 'Hold'], ['Anna; A', '1g'], ['Bo; B', '1g'], ['Ce; C', '2g']]);
        expect(r.headers).toEqual(['Navn; fornavn', 'Hold']);
        expect(r.data.map(d => d.Hold)).toEqual(['1g', '1g', '2g']);
    });
});

describe('readClassText: hele listen på én linje (544. gennemsyn)', () => {
    const oneLine = (r) => r.warnings.filter(w => w.startsWith('Listen er læst som 1 elev'));

    it('navne med komma imellem på én linje giver en advarsel', () => {
        const r = readClassText('Anna Holm, Bo Jensen, Carl Berg, Dea Lund', 'auto', 500);
        expect(r.data).toHaveLength(1);
        expect(oneLine(r)).toEqual(['Listen er læst som 1 elev med 4 kolonner, for hver linje er en elev. ' +
            'Står eleverne på én linje med komma imellem, så sæt hver elev på sin egen linje.']);
    });

    it('en række kopieret vandret fra Excel (tabulator) giver også advarslen', () => {
        expect(oneLine(readClassText('Anna Holm\tBo Jensen\tCarl Berg', 'auto', 500))).toHaveLength(1);
    });

    it('tomme celler tæller ikke: to navne og tomme celler giver ingen advarsel', () => {
        expect(oneLine(readClassText('Anna Holm\t\t\tBo Jensen', 'auto', 500))).toEqual([]);
    });

    it('"Hansen, Anne" alene giver ingen advarsel', () => {
        expect(oneLine(readClassText('Hansen, Anne', 'auto', 500))).toEqual([]);
    });

    it('to linjer giver ingen advarsel (en CSV uden kolonnenavne)', () => {
        expect(oneLine(readClassText('Anna Holm, Pige, A\nBo Jensen, Dreng, B', 'auto', 500))).toEqual([]);
    });

    it('kolonnenavne og én elev giver ingen advarsel', () => {
        const r = readClassText('Navn, Køn, Niveau\nAnna Holm, Pige, A', 'auto', 500);
        expect(r.usedHeaders).toBe(true);
        expect(oneLine(r)).toEqual([]);
    });
});
