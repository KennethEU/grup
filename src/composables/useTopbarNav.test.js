// Tilbage/Frem med et skridt, som en ældre udgave af appen har lagt i
// browserens historik (230. kandidat, 186. gennemsyn).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { CLASS_TABS, NAV_VIEWS } from '../js/modules/state.js';
import { useTopbarNav } from './useTopbarNav.js';

describe('onPopState: fanen fra browserens historik', () => {
    let onPopState;
    beforeEach(() => {
        state.currentClass = { filename: 'test.json', data: [] };
        state.navView = 'class';
        state.classViewTab = 'groups';
        ({ onPopState } = useTopbarNav());
    });

    it('en fane, appen ikke kender, efterlader læreren på den fane, der står', () => {
        onPopState({ state: { navView: 'class', classTab: 'roster' } });
        expect(state.navView).toBe('class');
        expect(state.classViewTab).toBe('groups');
    });

    it('en fane, der ikke er tekst, gør det samme', () => {
        onPopState({ state: { navView: 'class', classTab: 5 } });
        expect(state.classViewTab).toBe('groups');
    });

    it('en kendt fane skifter som før', () => {
        for (const tab of CLASS_TABS) {
            onPopState({ state: { navView: 'class', classTab: tab } });
            expect(state.classViewTab).toBe(tab);
        }
    });

    it('et skridt uden fane beholder fanen', () => {
        onPopState({ state: { navView: 'class' } });
        expect(state.classViewTab).toBe('groups');
    });
});

// 514. gennemsyn: F5 efter Tilbage åbnede fanen fra før Tilbage.
describe('onPopState: genindlæsningen husker fanen', () => {
    beforeEach(() => {
        state.currentClass = { filename: 'test.json', data: [] };
        state.navView = 'class';
        state.classViewTab = 'groups';
        sessionStorage.setItem('grupdk_nav_view', 'class');
        sessionStorage.setItem('grupdk_class_tab', 'groups');
    });

    it('Tilbage til Elevliste skriver Elevliste i sessionStorage', () => {
        const { onPopState } = useTopbarNav();
        onPopState({ state: { navView: 'class', classTab: 'students' } });
        expect(sessionStorage.getItem('grupdk_class_tab')).toBe('students');
        expect(sessionStorage.getItem('grupdk_nav_view')).toBe('class');
    });

    it('Tilbage til Import & backup skriver visningen', () => {
        const { onPopState } = useTopbarNav();
        onPopState({ state: { navView: 'import', classTab: 'groups' } });
        expect(sessionStorage.getItem('grupdk_nav_view')).toBe('import');
    });
});

describe('onPopState: visningen fra browserens historik (232)', () => {
    let onPopState;
    beforeEach(() => {
        state.currentClass = { filename: 'test.json', data: [] };
        state.navView = 'class';
        state.classViewTab = 'groups';
        ({ onPopState } = useTopbarNav());
    });

    it('en visning, appen ikke kender, efterlader læreren på klassen', () => {
        onPopState({ state: { navView: 'backup', classTab: 'history' } });
        expect(state.navView).toBe('class');
        // Fanen i skridtet er kendt og bruges stadig.
        expect(state.classViewTab).toBe('history');
    });

    it('uden klasse lander en ukendt visning ikke i klassevisningen', () => {
        state.currentClass = null;
        state.navView = 'import';
        onPopState({ state: { navView: 'backup' } });
        expect(state.navView).toBe('import');
    });

    it('en kendt visning skifter som før', () => {
        for (const view of NAV_VIEWS.filter(v => v !== 'dashboard')) {
            onPopState({ state: { navView: view } });
            expect(state.navView).toBe(view);
        }
    });

    // 602. gennemsyn: siden sagde "Ingen klasse valgt" med en klasse åben.
    it('Oversigt er siden uden klasse: med en klasse åben vises klassen', () => {
        state.navView = 'import';
        onPopState({ state: { navView: 'dashboard', classTab: 'students' } });
        expect([state.navView, state.classViewTab]).toEqual(['class', 'students']);
        state.currentClass = null;
        onPopState({ state: { navView: 'dashboard', classTab: 'students' } });
        expect(state.navView).toBe('dashboard');
    });
});

// 609. gennemsyn: Slet klasse, Omdøb, Ny klasse og Nyheder blev stående.
describe('onPopState: topbjælkens egne vinduer', () => {
    it('lukkes, når visningen skifter, men ikke ved et skridt til samme fane', () => {
        state.currentClass = { filename: 'test.json', data: [] };
        state.navView = 'class';
        state.classViewTab = 'groups';
        const closeWindows = vi.fn();
        const { onPopState } = useTopbarNav({ closeWindows });
        // "Vis for klassen" fjerner sit eget skridt og lander på samme fane.
        onPopState({ state: { navView: 'class', classTab: 'groups' } });
        expect(closeWindows).not.toHaveBeenCalled();
        onPopState({ state: { navView: 'class', classTab: 'students' } });
        expect(closeWindows).toHaveBeenCalledTimes(1);
    });
});

// Listerne skal følge appen: en ny visning eller fane, der ikke står på
// listen, ville blive afvist efter en genindlæsning og ved Tilbage/Frem.
describe('CLASS_TABS og NAV_VIEWS følger appen', () => {
    it('CLASS_TABS er præcis klassens faner i topbjælken', () => {
        state.currentClass = { filename: 'test.json', data: [] };
        const { currentTabs } = useTopbarNav();
        const tabs = currentTabs.value.filter(t => t.view === 'class').map(t => t.id);
        expect([...tabs].sort()).toEqual([...CLASS_TABS].sort());
    });

    it('NAV_VIEWS er præcis de visninger, App.vue kan vise', () => {
        const src = readFileSync(`${process.cwd()}/src/components/App.vue`, 'utf8');
        const block = src.slice(src.indexOf('currentViewComponent'));
        const cases = [...block.slice(0, block.indexOf('default:')).matchAll(/case '([a-z]+)'/g)].map(m => m[1]);
        // `default` viser Oversigt.
        expect([...cases, 'dashboard'].sort()).toEqual([...NAV_VIEWS].sort());
    });
});
