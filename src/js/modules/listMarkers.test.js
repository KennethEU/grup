// Listetegn fra Word i en klasseliste (2.4 i den kritiske gennemgang 12/12 2026).
import { describe, it, expect } from 'vitest';
import { stripListMarkers, parseCSV } from './csv.js';
import { readClassText } from './importData.js';

const read = (text) => readClassText(text, 'auto', 40);
const names = (r) => r.data.map(d => d[r.headers[0]]);

describe('stripListMarkers og readClassText: listetegn fra Word', () => {
    it('en nummereret liste: "1.\\tAne Bo" bliver eleven Ane Bo, og det siges', () => {
        const r = read('1.\tAne Bo\n2.\tBo Dahl\n3.\tCarl Holm\n');
        expect(r.headers).toEqual(['Navn']);
        expect(names(r)).toEqual(['Ane Bo', 'Bo Dahl', 'Carl Holm']);
        expect(r.warnings.join(' ')).toMatch(/Listetegnet \("1\."\) foran 3 linjer er fjernet/);
    });

    it('en punktliste med tabulator og med mellemrum', () => {
        expect(names(read('•\tAne Bo\n•\tBo Dahl\n'))).toEqual(['Ane Bo', 'Bo Dahl']);
        expect(names(read('\tAne Bo\n\tBo Dahl\n'))).toEqual(['Ane Bo', 'Bo Dahl']);
        const space = read('• Ane Bo\n• Bo Dahl\n• Carl Holm');
        expect(names(space)).toEqual(['Ane Bo', 'Bo Dahl', 'Carl Holm']);
        expect(space.warnings.join(' ')).toMatch(/Listetegnet \("•"\)/);
    });

    it('kolonnenavne over listen: tegnet fjernes, de andre kolonner bliver', () => {
        const r = read('Navn\tKøn\n1.\tAne Bo\tPige\n2.\tBo Dahl\tDreng\n3.\tCarl Holm\tDreng');
        expect(r.headers).toEqual(['Navn', 'Køn']);
        expect(r.data[0]).toEqual({ Navn: 'Ane Bo', Køn: 'Pige' });
    });

    it('en rigtig Nr-kolonne med kolonnenavn overlever', () => {
        const r = read('Nr.\tNavn\n1.\tAne Bo\n2.\tBo Dahl\n3.\tCarl Holm');
        expect(r.headers).toEqual(['Nr.', 'Navn']);
        expect(r.data[0]).toEqual({ 'Nr.': '1.', Navn: 'Ane Bo' });
        expect(r.warnings.join(' ')).not.toMatch(/Listetegnet/);
        // Også når kolonnenavnet over numrene er et andet ord: linjen øverst
        // har lige så mange celler som listen.
        const other = read('Plads\tNavn\n1.\tAne Bo\n2.\tBo Dahl');
        expect(other.headers).toEqual(['Plads', 'Navn']);
    });

    it('tegnet skal stå på næsten alle linjer', () => {
        // Kun to af fem linjer: ingenting fjernes.
        const rows = parseCSV('1.\tAne Bo\nBo Dahl\tx\nCarl Holm\tx\n2.\tDina Krog\nEmil Berg\tx');
        expect(stripListMarkers(rows).stripped).toBe(0);
        // Én linje alene er ikke en liste.
        expect(stripListMarkers(parseCSV('o\tAne Bo')).stripped).toBe(0);
        // Linjer uden tegn midt i listen: ingenting fjernes.
        expect(stripListMarkers(parseCSV('1.\tAne\nBo\tx\n2.\tCarl\n3.\tDina')).stripped).toBe(0);
    });

    it('"2. Ane" med mellemrum er ikke et listetegn', () => {
        const rows = parseCSV('1. Ane Bo\n2. Bo Dahl');
        expect(stripListMarkers(rows).stripped).toBe(0);
    });
});
