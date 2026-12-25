// Excels grænse på 32.767 tegn i en celle (633. gennemsyn).
import { describe, it, expect } from 'vitest';
import * as XLSX from '../../vendor/xlsx.mjs';
import { clipLongCells, EXCEL_MAX_CHARS } from './excelLimit.js';

const write = (ws) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Elever');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
};
const sheet = (rows) => XLSX.utils.aoa_to_sheet(rows);

describe('clipLongCells', () => {
    it('Excel-biblioteket nægter stadig en for lang celle (ellers kan klippet fjernes)', () => {
        expect(() => write(sheet([['Note'], ['a'.repeat(EXCEL_MAX_CHARS + 1)]]))).toThrow();
    });

    it('klipper cellen, nævner kolonnen, og filen kan skrives og læses', () => {
        const ws = sheet([['Navn', 'Note'], ['Anna', 'a'.repeat(EXCEL_MAX_CHARS + 500)], ['Bo', 'kort']]);
        expect(clipLongCells(ws)).toEqual(['Note']);
        const back = XLSX.read(write(ws), { type: 'array' }).Sheets.Elever;
        expect(back.B2.v).toHaveLength(EXCEL_MAX_CHARS);
        expect(back.B3.v).toBe('kort');
    });

    it('rører ikke en celle på præcis grænsen eller tal', () => {
        const ws = sheet([['Note', 'Tal'], ['a'.repeat(EXCEL_MAX_CHARS), 7.5]]);
        expect(clipLongCells(ws)).toEqual([]);
        expect(ws.A2.v).toHaveLength(EXCEL_MAX_CHARS);
        expect(ws.B2.v).toBe(7.5);
    });

    it('klipper ikke en emoji midt over', () => {
        const ws = sheet([['Note'], ['a'.repeat(EXCEL_MAX_CHARS - 1) + '😀b']]);
        clipLongCells(ws);
        expect(ws.A2.v).toBe('a'.repeat(EXCEL_MAX_CHARS - 1));
    });

    it('et meget langt kolonnenavn klippes også og nævnes kort', () => {
        const ws = sheet([['Navn', 'k'.repeat(40000)], ['Anna', '1']]);
        expect(clipLongCells(ws)).toEqual(['k'.repeat(40) + '…']);
        expect(() => write(ws)).not.toThrow();
    });
});
