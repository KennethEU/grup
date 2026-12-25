// Fund fra den grundige gennemgang 22/12 2026 (docs/gennemgang-2026-12.md):
// det, der kommer UD af programmet. Hver test var rød før rettelsen, undtagen
// dem, der siger "stadig". Alle navne er opdigtede.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { state } from './state.js';
import { buildGroupTable } from './groupExport.js';
import { buildGroupsClipboardText } from './groupActions.js';
import { parseGroupsText, resolveTextGroups } from './restoreGroups.js';
import { cellForExcel } from './cells.js';
import { openOverview } from './overview.js';
import { isColumnMasked } from './lookups.js';
import { honestAboutSaving, setUnsavedCheck, NEW_BUILD_MESSAGE, EXCEL_UNAVAILABLE_MESSAGE } from './newBuild.js';
import StudentTable from '../../components/views/StudentTable.vue';

function openClass(rows, extra = {}) {
    state.currentClass = { filename: 'k', name: 'k', columns: ['Navn', 'Point'], data: rows, rules: [], topics: [], hiddenColumns: [], ...extra };
    state.displayColumn = 'Navn';
    state.storedMatrixGroups = null;
    state.matrixGroupsStale = false;
}
beforeEach(() => {
    document.body.innerHTML = '';
    for (const k of ['notifyInfo', 'notifyError', 'notifySuccess']) window[k] = vi.fn();
});

describe('Kopiér: et linjeskift i navnet', () => {
    it('eleven står på én linje', () => {
        openClass([{ _rowId: 'r1', Navn: 'Asta\nPrøve' }, { _rowId: 'r2', Navn: 'Birk Prøve' }]);
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1', 'r2'] }];
        expect(buildGroupTable(false)[0].members).toEqual(['Asta Prøve', 'Birk Prøve']);
        // Og Gendan finder begge igen i den kopierede tekst.
        const parsed = parseGroupsText(buildGroupsClipboardText(false, true));
        const resolved = resolveTextGroups(parsed.groups, state.currentClass.data, 'Navn');
        expect((resolved.groups || resolved)[0].items.map(i => i.rowId)).toEqual(['r1', 'r2']);
    });
});

describe('Excel-zip: en celle, der ikke er tekst eller tal', () => {
    it('et celleobjekt fra en fremmed backup bliver til tekst, aldrig til en formel', () => {
        expect(cellForExcel({ t: 'str', v: 'Klik', f: 'HYPERLINK("https://example.invalid/","Klik")' })).toBe('Klik');
        expect(cellForExcel({ a: 1 })).toBe('');
        expect(cellForExcel(['x'])).toBe('');
    });
    it('tekst, tal, tom og ja/nej er stadig som før', () => {
        expect([cellForExcel('7,5'), cellForExcel('02'), cellForExcel(7), cellForExcel(true), cellForExcel(null), cellForExcel(undefined)])
            .toEqual([7.5, '02', 7, true, null, undefined]);
    });
});

describe('udskriften: en elev i to stamgrupper', () => {
    it('matrixens "fra" er den første gruppe, som i Kopiér og Excel', () => {
        openClass([{ _rowId: 'r1', Navn: 'Asta Prøve' }]);
        state.storedStandardGroups = [{ name: 'Group 1', members: ['r1'] }, { name: 'Group 2', members: ['r1'] }];
        state.storedMatrixGroups = [{ name: 'Group 1', members: ['r1'] }];
        let html = '';
        vi.stubGlobal('open', () => ({ document: { write: t => { html = t; }, close() {} } }));
        openOverview();
        const mtx = new DOMParser().parseFromString(html, 'text/html').querySelector('.mtx').textContent;
        vi.unstubAllGlobals();
        expect(buildGroupTable(true, true)[0].members).toEqual(['Asta Prøve (Grp 1)']);
        expect(mtx).toContain('Grp 1');
        expect(mtx).not.toContain('Grp 2');
    });
});

describe('skjulte kolonner', () => {
    it('er masket, til læreren trykker Vis skjult', () => {
        openClass([], { hiddenColumns: ['Point'] });
        state.showHiddenContent = false;
        expect([isColumnMasked('Point'), isColumnMasked('Navn')]).toEqual([true, false]);
        state.showHiddenContent = true;
        expect(isColumnMasked('Point')).toBe(false);
        state.showHiddenContent = false;
    });
});

describe('"Dine klasser er gemt", når de ikke er det', () => {
    it('beskeden siger det, som det er', () => {
        setUnsavedCheck(() => true);
        for (const m of [NEW_BUILD_MESSAGE, EXCEL_UNAVAILABLE_MESSAGE]) {
            expect(honestAboutSaving(m)).not.toContain('Dine klasser er gemt');
            expect(honestAboutSaving(m)).toContain('ikke gemt');
            // En backup læser lageret og mangler netop det ugemte, så den må
            // ikke stå som et alternativ til at gøre plads (585. gennemsyn).
            expect(honestAboutSaving(m)).not.toMatch(/backup, eller/i);
            expect(honestAboutSaving(m)).toContain('En backup har det ikke med');
        }
        setUnsavedCheck(() => false);
        expect(honestAboutSaving(NEW_BUILD_MESSAGE)).toBe(NEW_BUILD_MESSAGE);
    });
});

describe('elevlisten: tallet 0', () => {
    it('vises som 0', async () => {
        openClass([{ _rowId: 'r1', Navn: 'Asta Prøve', Point: 0 }]);
        const host = document.createElement('div');
        document.body.append(host);
        const app = createApp({ render: () => h(StudentTable) });
        app.mount(host);
        await nextTick();
        const cells = [...host.querySelectorAll('tbody td [contenteditable], tbody td[contenteditable]')].map(c => c.textContent.trim());
        app.unmount();
        expect(cells).toContain('0');
    });
});
