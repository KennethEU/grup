import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick } from 'vue';
import JSZip from 'jszip';
import * as XLSX from '../../vendor/xlsx.mjs';
import ExportSection from '../../components/views/ExportSection.vue';
import * as api from './api.js';
import { exportClasses } from './backup.js';
import { saveAs } from 'file-saver';
import { cellText, XLSX_READ_OPTIONS } from './importData.js';
import { cellForExcel } from './cells.js';

vi.mock('./api.js', () => ({ fetchClasses: vi.fn() }));
vi.mock('./backup.js', () => ({ exportClasses: vi.fn() }));
vi.mock('file-saver', () => ({ saveAs: vi.fn() }));

let app;
let host;

function makeClass() {
    return {
        filename: 'export-review.csv',
        name: 'Eksportreview',
        data: [
            { Name: 'Anna', _rowId: 'r1', _excluded: false, _importIndex: 0 },
            { Name: 'Anna', _rowId: 'r2', _excluded: true, _importIndex: 1 },
        ],
        groups: {
            standard: [
                { name: 'Group 1', members: ['r1'], topic: 'Gammelt stamemne' },
                { name: 'Group 2', members: [{ id: 'r2', name: 'Anna' }] },
            ],
            matrix: [
                { name: 'Group 1', members: [{ id: 'r2', name: 'Anna' }], topic: 'Gammelt matrixemne' },
                { name: 'Group 2', members: ['r1'] },
            ],
            matrixStale: false,
        },
        groupTopics: { 'S_Group 1': 'Klima', 'M_Group 1': 'Energi' },
    };
}

async function mountSelectedClass(cls) {
    api.fetchClasses.mockResolvedValue([{ filename: cls.filename, name: cls.name }]);
    exportClasses.mockResolvedValue({ data: [cls] });
    host = document.createElement('div');
    document.body.append(host);
    app = createApp(ExportSection);
    app.mount(host);
    // Alle klasser er valgt fra start (249): klassen er allerede valgt.
    await vi.waitFor(() => expect(host.querySelector('input[type="checkbox"]')?.checked).toBe(true));
    await nextTick();
}

// Knapperne findes på teksten, ikke på farven: backuppen og Excel byttede
// farve 9/12 2026 (forslag 291).
function buttonWithText(text) {
    return [...host.querySelectorAll('button')].find(b => b.textContent.includes(text));
}

async function downloadWorkbook() {
    buttonWithText('Download Excel-filer').click();
    await vi.waitFor(() => expect(saveAs).toHaveBeenCalledOnce());
    await nextTick();
    expect(window.notifyError).not.toHaveBeenCalled();
    const [blob, filename] = saveAs.mock.calls[0];
    // Kritisk gennemgang 2.14: zip'en kan ikke gendannes, så den hedder ikke backup.
    expect(filename).toMatch(/^Klasser_Excel_\d{4}-\d{2}-\d{2}\.zip$/);
    // Læs den faktiske download: en korrekt mellemrepræsentation er ikke nok.
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const entries = Object.values(zip.files).filter(entry => !entry.dir);
    expect(entries.map(entry => entry.name)).toEqual(['Eksportreview.xlsx']);
    const bytes = await entries[0].async('uint8array');
    const workbook = XLSX.read(bytes, { type: 'array' });
    expect(workbook.SheetNames).toEqual(['Elever']);
    return XLSX.utils.sheet_to_json(workbook.Sheets.Elever, { defval: '' });
}

beforeEach(() => {
    vi.clearAllMocks();
    window.notifyError = vi.fn();
    window.notifySuccess = vi.fn();
    window.notifyInfo = vi.fn();
});

afterEach(() => {
    app?.unmount();
    host?.remove();
    app = null;
    host = null;
    vi.restoreAllMocks();
});

describe('Excel-eksporten følger gruppernes aktuelle tilstand', () => {
    it('udelader en forældet beregnet matrix og beholder stamgrupperne', async () => {
        const cls = makeClass();
        cls.groups.matrixStale = true;
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows.map(row => row.Stamgruppe)).toEqual(['Gruppe 1 (Klima)', 'Gruppe 2']);
        expect(rows.every(row => !Object.hasOwn(row, 'Matrixgruppe'))).toBe(true);
        expect(exportClasses).toHaveBeenCalledWith([cls.filename]);
    });

    it('bevarer lærerens egen matrix-kolonne, når den beregnede matrix er forældet', async () => {
        const cls = makeClass();
        cls.groups.matrixStale = true;
        cls.data[0].Matrixgruppe = 'Lærerens A';
        cls.data[1].Matrixgruppe = 'Lærerens B';
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows.map(row => row.Matrixgruppe)).toEqual(['Lærerens A', 'Lærerens B']);
        expect(rows.every(row => !Object.hasOwn(row, 'Matrixgruppe (2)'))).toBe(true);
        expect(rows.map(row => row.Stamgruppe)).toEqual(['Gruppe 1 (Klima)', 'Gruppe 2']);
    });

    it.each([false, undefined])('eksporterer en gyldig matrix med matrixStale=%s', async matrixStale => {
        const cls = makeClass();
        if (matrixStale === undefined) delete cls.groups.matrixStale;
        else cls.groups.matrixStale = matrixStale;
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        // Samme navn må ikke få de to forskellige elev-id'er slået sammen.
        expect(rows.map(row => row.Stamgruppe)).toEqual(['Gruppe 1 (Klima)', 'Gruppe 2']);
        expect(rows.map(row => row.Matrixgruppe)).toEqual(['Gruppe 2', 'Gruppe 1 (Energi)']);
    });

    it.each(['Name', undefined])('eksporterer uåbnede gamle klasser med id_column=%s uden at ændre backup-data', async idColumn => {
        const cls = makeClass();
        cls.data = [{ Name: 'Anna' }, { Name: 'Anna' }, { Name: 'Bo' }];
        if (idColumn !== undefined) cls.id_column = idColumn;
        cls.groups = {
            standard: [
                { name: 'Group 1', members: ['Anna', 'Bo'] },
                { name: 'Group 2', members: [{ id: 'Anna', name: 'Anna' }] },
            ],
            matrix: [
                { name: 'Group 1', members: ['Anna'] },
                { name: 'Group 2', members: ['Anna', 'Bo'] },
            ],
        };
        cls.groupTopics = {};
        const original = JSON.stringify(cls);
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows.map(row => row.Stamgruppe)).toEqual(['Gruppe 1', 'Gruppe 2', 'Gruppe 1']);
        expect(rows.map(row => row.Matrixgruppe)).toEqual(['Gruppe 1', 'Gruppe 2', 'Gruppe 2']);
        expect(JSON.stringify(cls)).toBe(original);
        expect(rows.every(row => !Object.hasOwn(row, '_rowId'))).toBe(true);
    });

    it.each([
        ['missing keys', {}],
        ['null values', { 'S_Group 1': null, 'M_Group 1': null }],
        ['empty text', { 'S_Group 1': '', 'M_Group 1': '' }],
        ['whitespace only', { 'S_Group 1': ' \t ', 'M_Group 1': '\n ' }],
    ])('does not resurrect old group topics when the topic map has %s', async (_name, groupTopics) => {
        const cls = makeClass();
        cls.groupTopics = groupTopics;
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows.map(row => row.Stamgruppe)).toEqual(['Gruppe 1', 'Gruppe 2']);
        expect(rows.map(row => row.Matrixgruppe)).toEqual(['Gruppe 2', 'Gruppe 1']);
    });

    // 401. gennemsyn: står en elev i to grupper, vinder den første, som i
    // Del-menuens Excel (sourceById i groupExport.js).
    it('tager den første gruppe, når en elev står i to', async () => {
        const cls = makeClass();
        cls.groups.standard[1].members.push('r1');
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows.map(row => row.Stamgruppe)).toEqual(['Gruppe 1 (Klima)', 'Gruppe 2']);
    });

    // 401. gennemsyn: resten af appen (groupTopic) viser ikke pladsholderen.
    it.each(['MATRIX', ' M_ '])('skriver ikke pladsholderen %s som emne', async placeholder => {
        const cls = makeClass();
        cls.groupTopics = { 'S_Group 1': 'Klima', 'M_Group 1': placeholder };
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows.map(row => row.Matrixgruppe)).toEqual(['Gruppe 2', 'Gruppe 1']);
    });

    it('fjerner mellemrum omkring de aktuelle emner i begge gruppesæt', async () => {
        const cls = makeClass();
        cls.groupTopics = { 'S_Group 1': '  Nyt stamemne\n', 'M_Group 1': '\tNyt matrixemne  ' };
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows.map(row => row.Stamgruppe)).toEqual(['Gruppe 1 (Nyt stamemne)', 'Gruppe 2']);
        expect(rows.map(row => row.Matrixgruppe)).toEqual(['Gruppe 2', 'Gruppe 1 (Nyt matrixemne)']);
    });

    it('bevarer lærerens kolonner ved navnesammenfald, viser fravær og fjerner interne felter', async () => {
        const cls = makeClass();
        // Kolonnen findes først på anden række; også den skal reserveres.
        Object.assign(cls.data[1], { 'Til stede': 'Egen status', Stamgruppe: 'Egen stamgruppe', Matrixgruppe: 'Egen matrixgruppe' });
        await mountSelectedClass(cls);
        const rows = await downloadWorkbook();
        expect(rows).toEqual([
            {
                Name: 'Anna', 'Til stede': '', Stamgruppe: '', Matrixgruppe: '',
                'Til stede (2)': 'Ja', 'Stamgruppe (2)': 'Gruppe 1 (Klima)', 'Matrixgruppe (2)': 'Gruppe 2',
            },
            {
                Name: 'Anna', 'Til stede': 'Egen status', Stamgruppe: 'Egen stamgruppe', Matrixgruppe: 'Egen matrixgruppe',
                'Til stede (2)': 'Nej', 'Stamgruppe (2)': 'Gruppe 2', 'Matrixgruppe (2)': 'Gruppe 1 (Energi)',
            },
        ]);
    });

    it('lader forældede grupper og de oprindelige emner være til den efterfølgende JSON-backup', async () => {
        const cls = makeClass();
        cls.groups.matrixStale = true;
        cls.groupTopics = {};
        const original = JSON.stringify(cls);
        await mountSelectedClass(cls);
        await downloadWorkbook();
        expect(JSON.stringify(cls)).toBe(original);

        const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export-review');
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        vi.spyOn(globalThis.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        buttonWithText('Download backup').click();
        await vi.waitFor(() => expect(createUrl).toHaveBeenCalledOnce());
        const backup = JSON.parse(await createUrl.mock.calls[0][0].text());
        expect(backup).toEqual([JSON.parse(original)]);
        expect(backup[0].groups.matrixStale).toBe(true);
        expect(backup[0].groups.matrix).toEqual(cls.groups.matrix);
        expect(JSON.stringify(cls)).toBe(original);
    });
});

// Kritisk gennemgang 2.14: Excel-zip'en kan ikke lægges ind igen. Den må
// hverken hedde eller beskrives som en backup.
describe('Excel-filerne kaldes ikke en backup', () => {
    it('teksten ved Excel-knappen nævner ikke backup og siger, at filerne ikke kan gendannes', async () => {
        await mountSelectedClass(makeClass());
        const group = buttonWithText('Download Excel-filer').closest('.action-group');
        expect(group.textContent).not.toMatch(/backup/i);
        expect(group.textContent).toMatch(/ikke til at gendanne/);
    });

    it('en fejl ved Excel-eksporten taler om Excel-filerne, ikke backuppen', async () => {
        await mountSelectedClass(makeClass());
        exportClasses.mockResolvedValue({ error: 'Klassen findes ikke længere.', filename: 'export-review.csv' });
        buttonWithText('Download Excel-filer').click();
        await vi.waitFor(() => expect(window.notifyError).toHaveBeenCalledOnce());
        expect(window.notifyError.mock.calls[0][0]).toMatch(/^Excel-filerne blev ikke lavet\./);
        expect(window.notifyError.mock.calls[0][0]).not.toMatch(/ackup/);
    });
});

// Kritisk gennemgang 2.22 (13/12 2026): tal skal være tal i Excel, så
// sortering og SUM virker, men "02" og "7,50" skal se ud som før.
describe('Excel-eksporten skriver tal som tal', () => {
    it.each([
        ['12', 12], ['-3', -3], ['0', 0], ['7,5', 7.5], ['7.5', 7.5], [' 4 ', 4],
        ['02', '02'], ['007', '007'], ['7,50', '7,50'], ['+3', '+3'], ['-0', '-0'],
        [',5', ',5'], ['1 000', '1 000'], ['12345678901', 12345678901], ['123456789012', '123456789012'], ['-1234567,89', -1234567.89], ['-123456789,5', '-123456789,5'],
        ['4b', '4b'], ['', ''], ['Anna', 'Anna'],
    ])('cellForExcel(%j) er %j', (raw, expected) => {
        expect(cellForExcel(raw)).toBe(expected);
    });

    it('rører ikke værdier, der ikke er tekst', () => {
        expect(cellForExcel(5)).toBe(5);
        expect(cellForExcel(null)).toBe(null);
        expect(cellForExcel(undefined)).toBe(undefined);
    });

    it('skriver talceller som tal, og filen giver de samme celler ved ny import', async () => {
        const cls = makeClass();
        const marks = ['12', '02', '7,5', '-3', '7,50', '10'];
        cls.data = marks.map((m, i) => ({ Name: `Elev ${i}`, Karakter: m, Nr: i === 0 ? '007' : String(i), _rowId: `r${i}` }));
        cls.groups = null;
        await mountSelectedClass(cls);
        buttonWithText('Download Excel-filer').click();
        await vi.waitFor(() => expect(saveAs).toHaveBeenCalledOnce());
        const zip = await JSZip.loadAsync(await saveAs.mock.calls[0][0].arrayBuffer());
        const entry = Object.values(zip.files).find(e => !e.dir);
        const sheet = XLSX.read(await entry.async('uint8array'), { ...XLSX_READ_OPTIONS, type: 'array' }).Sheets.Elever;
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        const header = rows[0];
        const col = header.indexOf('Karakter');
        // Rigtige tal i filen, så Excel sorterer 2, 7, 10, 12 og ikke 10, 12, 2, 7.
        expect(rows.slice(1).map(r => r[col])).toEqual([12, '02', 7.5, -3, '7,50', 10]);
        // Importen læser en talcelle med cellText: præcis lærerens tekst igen.
        const letter = XLSX.utils.encode_col(col);
        const again = marks.map((_, i) => {
            const cell = sheet[`${letter}${i + 2}`];
            return cell.t === 'n' ? cellText(cell) : cell.v;
        });
        expect(again).toEqual(marks);
        const nr = XLSX.utils.encode_col(header.indexOf('Nr'));
        expect(sheet[`${nr}2`]).toMatchObject({ t: 's', v: '007' });
    });
});
