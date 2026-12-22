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
    async function add(id) {
        const app = createApp(LatecomerModal, { onClose: () => {} });
        const host = document.createElement('div');
        document.body.append(host);
        app.mount(host);
        await nextTick();
        const box = [...document.querySelectorAll('.student-list input[type=checkbox]')].find(b => b.value === id);
        if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('change')); await nextTick(); }
        document.querySelector('.btn-confirm').click();
        await nextTick();
        app.unmount();
        return ['notifyInfo', 'notifyWarning', 'notifyError', 'notifySuccess'].flatMap(k => window[k].mock.calls.map(c => String(c[0]))).join('\n');
    }
    it('emnerne afgjorde det: så står det der', async () => {
        openClass([4, 5, 5], ['Klima', 'EU', 'Medier'], { separations: [{ ids: ['ny1', 'r1'] }] });
        newStudent('ny1');
        const text = await add('ny1');
        expect(text).toContain('selvom de helst skal undgå hinanden');
        expect(text).toContain('emnerne vejer tungere');
        expect(text).not.toContain('Der var ingen bedre plads');
    });
    it('alle grupper har en, eleven skal undgå: "ingen bedre plads" passer', async () => {
        openClass([4, 5, 5], ['Klima', 'EU', 'Medier'], { separations: [{ ids: ['ny1', 'r1'] }, { ids: ['ny1', 'r5'] }, { ids: ['ny1', 'r10'] }] });
        newStudent('ny1');
        expect(await add('ny1')).toContain('Der var ingen bedre plads');
    });
});
