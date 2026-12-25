// Fund fra den grundige gennemgang 22/12 2026 (docs/gennemgang-2026-12.md):
// ændringer i timen, efter at grupperne er dannet. Alle navne er opdigtede.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createApp, nextTick } from 'vue';
import { state } from './state.js';
import { findBestGroup } from './placement.js';
import { saveCurrentSession, restoreSession } from './history.js';
import LatecomerModal from '../../components/LatecomerModal.vue';

const ids = (from, n) => Array.from({ length: n }, (_, i) => `r${from + i}`);
function openClass(sizes, topics, extra = {}) {
    let next = 1;
    const groups = sizes.map((n, i) => { const members = ids(next, n); next += n; return { name: `Group ${i + 1}`, topic: topics[i] || '', members, locked: false }; });
    const data = ids(1, next - 1).map((id, i) => ({ _rowId: id, Navn: `Elev ${i + 1}` }));
    state.currentClass = { filename: 'timen.csv', name: 'Timen', columns: ['Navn'], id_column: 'Navn', data, rules: [], matrixRules: [],
        topics: [...new Set(topics.filter(Boolean))], separations: [], togetherGroups: [], preferGroups: [], hiddenColumns: [], settings: { groupTarget: 5 }, ...extra };
    state.displayColumn = 'Navn';
    state.activeView = 'standard';
    state.storedStandardGroups = groups;
    state.storedMatrixGroups = null;
    state.matrixGroupsStale = false;
    return groups;
}
const newStudent = (id) => { const row = { _rowId: id, Navn: `Ny ${id}`, _excluded: true }; state.currentClass.data.push(row); return row; };
const ctx = (extra = {}) => ({ idCol: '_rowId', rules: [], classTopics: state.currentClass.topics, allStudents: state.currentClass.data, maxGroupSize: 6, ...extra });

beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    for (const k of ['notifyInfo', 'notifyError', 'notifySuccess', 'notifyWarning']) window[k] = vi.fn();
});

describe('en ny, tom gruppe uden emne i en klasse med emner', () => {
    it('får efternøleren', () => {
        openClass([6, 5, 5, 5, 5, 0], ['Klima', 'EU', 'Medier', 'Velfærd', 'Kultur']);
        expect(findBestGroup(newStudent('ny1'), state.storedStandardGroups, ctx()).name).toBe('Group 6');
    });
    it('men en fuld gruppe uden emne går ikke forud for et emne med færre', () => {
        openClass([6, 4, 6], ['Klima', 'EU', '']);
        expect(findBestGroup(newStudent('ny1'), state.storedStandardGroups, ctx()).name).toBe('Group 2');
    });
    it('har ingen gruppe et emne, vejer en undgåelse stadig tungere end størrelsen', () => {
        openClass([4, 5, 5], ['', '', ''], { topics: ['Klima', 'EU'] });
        const at = findBestGroup(newStudent('ny1'), state.storedStandardGroups, ctx({ separations: [{ ids: ['ny1', 'r1'] }] }));
        expect(at.name).not.toBe('Group 1');
    });
});

describe('en gemt session husker, hvem papirkurven tog ud', () => {
    it('absentIds følger med ud og ind igen', () => {
        const groups = openClass([5, 4], ['', '']);
        newStudent('r10');
        groups[1].absentIds = ['r10'];
        const saved = saveCurrentSession('Uge 1', false);
        state.storedStandardGroups = [];
        restoreSession(saved.id);
        expect(state.storedStandardGroups[1].absentIds).toEqual(['r10']);
        expect(state.storedStandardGroups[0].absentIds).toBeUndefined();
        expect(state.storedStandardGroups.map(g => g.members.length)).toEqual([5, 4]);
    });
    it('en fraværende, der er slettet siden, huskes ikke', () => {
        const groups = openClass([5, 4], ['', '']);
        groups[1].absentIds = ['findes-ikke'];
        const saved = saveCurrentSession('Uge 1', false);
        restoreSession(saved.id);
        expect(state.storedStandardGroups[1].absentIds).toBeUndefined();
    });
});

describe('efternøleren sættes hos en, eleven skal undgå', () => {
    async function add(...wanted) {
        const app = createApp(LatecomerModal, { onClose: () => {} });
        const host = document.createElement('div');
        document.body.append(host);
        app.mount(host);
        await nextTick();
        for (const id of wanted) {
            const box = [...document.querySelectorAll('.student-list input[type=checkbox]')].find(b => b.value === id);
            if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('change')); await nextTick(); }
        }
        document.querySelector('.btn-confirm').click();
        await nextTick();
        app.unmount();
        return ['notifyInfo', 'notifyWarning', 'notifyError', 'notifySuccess'].flatMap(k => window[k].mock.calls.map(c => String(c[0]))).join('\n');
    }
    // 576. (Kenneths ja 22/12): undgåelsen og Adskil vejer tungere end emnet.
    it('emnerne kan ikke længere sætte eleven hos en, eleven skal undgå', async () => {
        openClass([4, 5, 5], ['Klima', 'EU', 'Medier'], { separations: [{ ids: ['ny1', 'r1'] }] });
        newStudent('ny1');
        const text = await add('ny1');
        expect(text).not.toContain('selvom de helst skal undgå hinanden');
        expect(state.storedStandardGroups[0].members).not.toContain('ny1');
    });
    it('alle grupper har en, eleven skal undgå: "ingen bedre plads" passer', async () => {
        openClass([4, 5, 5], ['Klima', 'EU', 'Medier'], { separations: [{ ids: ['ny1', 'r1'] }, { ids: ['ny1', 'r5'] }, { ids: ['ny1', 'r10'] }] });
        newStudent('ny1');
        expect(await add('ny1')).toContain('Der var ingen bedre plads');
    });
    // 578.: aftalen afgjorde det, ikke pladsen.
    it('en Skal sammen-aftale afgjorde det: så står det der, også ved Adskil', async () => {
        openClass([4, 4], ['', ''], { separations: [{ ids: ['ny1', 'r1'] }], togetherGroups: [{ ids: ['ny1', 'r2'] }],
            rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }] });
        newStudent('ny1').Rolle = 'Leder';
        state.currentClass.data[2].Rolle = 'Leder';
        const text = await add('ny1');
        expect(text.split('"Skal sammen"-aftale vejer tungere').length - 1).toBe(2);
        expect(text).not.toContain('Der var ingen bedre plads');
    });
    it('emnerne kan ikke længere bryde Adskil', async () => {
        openClass([4, 5], ['Klima', 'EU'], { rules: [{ type: 'separate', column: 'Rolle', values: ['Leder'] }] });
        newStudent('ny1').Rolle = 'Leder';
        state.currentClass.data[0].Rolle = 'Leder';
        expect(await add('ny1')).not.toContain('skal holde dem fra hinanden');
        expect(state.storedStandardGroups[1].members).toContain('ny1');
    });
    // 579.: gruppen var blandet i forvejen (læreren har flyttet en elev), og
    // den er mindst. "Der var ingen bedre plads" passer ikke: Group 2 er ren.
    it('Opdel i en gruppe, der allerede var blandet: så står det der', async () => {
        openClass([3, 5], ['', ''], { rules: [{ type: 'aggregate', column: 'Køn' }] });
        state.currentClass.data.forEach((r, i) => { r.Køn = i === 0 ? 'Pige' : 'Dreng'; });
        newStudent('ny1').Køn = 'Dreng';
        const text = await add('ny1');
        expect(text).toContain('Gruppen var blandet i forvejen');
        expect(text).not.toContain('Der var ingen bedre plads');
    });
    // 578.: et nyt par. Ny 1 valgte den mindste gruppe, og Ny 3 blev trukket
    // hen til en, Ny 3 skal undgå. Ny 2 (fri) kom imellem dem.
    for (const view of ['standard', 'matrix']) it(`et nyt par går uden om en, den ene skal undgå (${view})`, async () => {
        openClass([4, 5, 5], ['', '', ''], { separations: [{ ids: ['ny3', 'r1'] }, { ids: ['ny3', 'r5'] }], togetherGroups: [{ ids: ['ny1', 'ny3'] }] });
        ['ny1', 'ny2', 'ny3'].forEach(newStudent);
        if (view === 'matrix') {
            state.storedMatrixGroups = [{ name: 'Matrix 1', topic: '', members: [1, 5, 2, 6, 10, 11, 12].map(n => `r${n}`), locked: false }, { name: 'Matrix 2', topic: '', members: [3, 4, 7, 8, 9, 13, 14].map(n => `r${n}`), locked: false }];
            state.activeView = 'matrix';
        }
        const text = await add('ny1', 'ny2', 'ny3');
        const homes = state.storedStandardGroups.map(g => g.members.map(String));
        expect(homes[2]).toEqual(expect.arrayContaining(['ny1', 'ny3']));
        expect(homes[0]).toContain('ny2');
        expect(text).not.toContain('undgå hinanden');
    });
});
