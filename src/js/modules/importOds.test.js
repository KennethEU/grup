// @vitest-environment node
// Det skjulte i en .ods (390. gennemsyn). SheetJS læser ikke, hvad der er
// skjult i en .ods fra LibreOffice: et skjult ark blev tilbudt i
// arkvælgeren, og en årgang filtreret til én klasse kom med uden et ord.
// odsHiddenParts læser content.xml og markOdsHidden skriver det ind, som
// var filen en .xlsx. Testfilen er gemt af LibreOffice selv (testdata/README.md).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { utils, CFB, read as readWorkbook, write as writeWorkbook } from '../../vendor/xlsx.mjs';
import {
    XLSX_READ_OPTIONS, sheetsToOffer, hiddenSheetParts, hiddenSheetNote, sheetToImport,
    odsHiddenParts, markOdsHidden, odsContentXml,
} from './importData.js';

const fileBuffer = () => {
    const bytes = readFileSync(new URL('../../../testdata/libreoffice_skjult.ods', import.meta.url));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

// Samme vej som ImportSection.vue: læs, find content.xml, markér.
function readOds(buffer) {
    const wb = readWorkbook(buffer, XLSX_READ_OPTIONS);
    const xml = odsContentXml(buffer, CFB);
    if (xml) markOdsHidden(wb, odsHiddenParts(xml), utils);
    return wb;
}

// Den samme bog som .xlsx: dér læser SheetJS selv det skjulte.
function sameAsXlsx() {
    const sheet = utils.aoa_to_sheet([['Navn', 'Klasse', 'Køn'], ['Anna', '2a', 'Pige'], ['Bo', null, 'Dreng'],
        ['Ce', null, 'Pige'], ['Dan', '2b', 'Dreng'], ['Eva', '2b', 'Pige']]);
    sheet['!merges'] = [utils.decode_range('B2:B4')];
    sheet['!rows'] = []; sheet['!rows'][5] = { hidden: true };
    sheet['!cols'] = [{}, {}, { hidden: true }];
    const book = utils.book_new();
    utils.book_append_sheet(book, sheet, 'Elever');
    utils.book_append_sheet(book, utils.aoa_to_sheet([['Opslag'], ['x']]), 'Lister');
    book.Workbook = { Sheets: [{}, { Hidden: 1 }] };
    return readWorkbook(writeWorkbook(book, { type: 'array', bookType: 'xlsx' }), XLSX_READ_OPTIONS);
}

describe('det skjulte i en .ods fra LibreOffice', () => {
    it('uden markeringen ser SheetJS intet skjult (derfor findes den)', () => {
        const wb = readWorkbook(fileBuffer(), XLSX_READ_OPTIONS);
        expect(sheetsToOffer(wb)).toEqual(['Elever', 'Lister']);
        expect(hiddenSheetParts(wb.Sheets.Elever, utils)).toEqual({ rows: 0, columns: [] });
    });

    it('siger det samme som den samme fil gemt som .xlsx', () => {
        const ods = readOds(fileBuffer());
        const xlsx = sameAsXlsx();
        expect(sheetsToOffer(ods)).toEqual(['Elever']);
        expect(sheetsToOffer(ods)).toEqual(sheetsToOffer(xlsx));
        expect(hiddenSheetParts(ods.Sheets.Elever, utils)).toEqual({ rows: 1, columns: ['C'] });
        expect(hiddenSheetNote(ods.Sheets.Elever, utils)).toBe(hiddenSheetNote(xlsx.Sheets.Elever, utils));
        const imported = sheetToImport(ods.Sheets.Elever, utils, 40);
        expect(imported).toEqual(sheetToImport(xlsx.Sheets.Elever, utils, 40));
        expect(imported.mergedFilled).toBe(2);
    });

    it('en fil, der ikke er en zip, giver ingen content.xml og ingen fejl', () => {
        expect(odsContentXml(new TextEncoder().encode('Navn\nAnna').buffer, CFB)).toBeNull();
    });
});

describe('odsHiddenParts: tællingen af rækker og kolonner', () => {
    const doc = (styles, tables) => `<office:document-content><office:automatic-styles>${styles}</office:automatic-styles>` +
        `<office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`;
    const row = (attrs = '') => `<table:table-row${attrs}><table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row>`;

    it('gentagne rækker tælles med, og både "collapse" og "filter" er skjult', () => {
        const xml = doc('', '<table:table table:name="A">' +
            '<table:table-header-rows>' + row() + '</table:table-header-rows>' +
            row(' table:number-rows-repeated="3"') +
            row(' table:visibility="filter" table:number-rows-repeated="2"') +
            '<table:table-row-group>' + row(' table:visibility="collapse"') + '</table:table-row-group>' +
            row() + '</table:table>');
        // Række 0 er kolonnenavne, 1–3 gentaget, 4–5 filtreret, 6 sammenklappet.
        expect(odsHiddenParts(xml)).toEqual([{ hidden: false, rows: [[4, 6], [6, 7]], columns: [] }]);
    });

    it('kolonner tælles med number-columns-repeated, også i en kolonnegruppe', () => {
        const xml = doc('', '<table:table table:name="A">' +
            '<table:table-column table:number-columns-repeated="2"/>' +
            '<table:table-column-group><table:table-column table:visibility="collapse"/></table:table-column-group>' +
            '<table:table-column table:visibility="collapse" table:number-columns-repeated="16381"/>' +
            row() + '</table:table>');
        expect(odsHiddenParts(xml)[0].columns).toEqual([[2, 3], [3, 16384]]);
    });

    it('et ark er skjult, når dets tabel-stil har table:display="false"', () => {
        const styles = '<style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style>' +
            '<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>' +
            // Samme navn på en anden slags stil tæller ikke.
            '<style:style style:name="ta3" style:family="table-row"><style:table-properties table:display="false"/></style:style>';
        const xml = doc(styles, '<table:table table:name="Elever &amp; co" table:style-name="ta1">' + row() + '</table:table>' +
            '<table:table table:name="B" table:style-name="ta2">' + row() + '</table:table>' +
            '<table:table table:name="C" table:style-name="ta3">' + row() + '</table:table>');
        expect(odsHiddenParts(xml).map(s => s.hidden)).toEqual([false, true, false]);
    });

    it('en selvlukkende stil foran sluger ikke arkets skjulte tabel-stil', () => {
        const styles = '<style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Default"/>' +
            '<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>';
        const xml = doc(styles, '<table:table table:name="A" table:style-name="ta2">' + row() + '</table:table>');
        expect(odsHiddenParts(xml).map(s => s.hidden)).toEqual([true]);
    });

    it('et tomt ark skrevet som <table:table/> er ikke et ark (heller ikke for SheetJS)', () => {
        const xml = doc('', '<table:table table:name="Tom"/><table:table table:name="A">' + row(' table:visibility="collapse"') + '</table:table>');
        expect(odsHiddenParts(xml)).toEqual([{ hidden: false, rows: [[0, 1]], columns: [] }]);
    });

    it('celler og kommentarer forveksles ikke med rækker og ark', () => {
        const xml = doc('', '<table:table table:name="A"><!-- <table:table-row table:visibility="collapse"> -->' +
            row() + '<table:table-row><table:table-cell table:visibility="collapse"/></table:table-row>' +
            row(' table:visibility="collapse"') + '</table:table>');
        expect(odsHiddenParts(xml)).toEqual([{ hidden: false, rows: [[2, 3]], columns: [] }]);
    });
});

describe('markOdsHidden', () => {
    const book = () => {
        const wb = utils.book_new();
        utils.book_append_sheet(wb, utils.aoa_to_sheet([['Navn'], ['Anna'], ['Bo']]), 'A');
        utils.book_append_sheet(wb, utils.aoa_to_sheet([['x']]), 'B');
        return wb;
    };

    it('markerer kun rækker og kolonner med indhold, også i en gentaget million', () => {
        const wb = book();
        markOdsHidden(wb, [{ hidden: false, rows: [[2, 1048576]], columns: [[0, 1], [5, 16384]] }, { hidden: true, rows: [], columns: [] }], utils);
        expect(wb.Sheets.A['!rows'].length).toBe(3);
        expect(hiddenSheetParts(wb.Sheets.A, utils)).toEqual({ rows: 1, columns: ['A'] });
        expect(sheetsToOffer(wb)).toEqual(['A']);
    });

    it('rører intet, når antallet af ark ikke passer', () => {
        const wb = book();
        markOdsHidden(wb, [{ hidden: true, rows: [[0, 9]], columns: [] }], utils);
        expect(wb.Sheets.A['!rows']).toBeUndefined();
        expect(sheetsToOffer(wb)).toEqual(['A', 'B']);
    });
});
