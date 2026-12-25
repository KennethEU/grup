// useTopbarNav.js: fanerne og ikonerne i topbjælken: hvilke faner der står,
// hvilken der er valgt, skift af visning, "Vis guide", og browserens
// Tilbage/Frem. onPopState sættes på i AppTopbar.vue's onMounted.

import { computed, watch } from 'vue';
import { NAV_VIEW_KEY, CLASS_TAB_KEY } from '../js/modules/storageKeys.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { CLASS_TABS, NAV_VIEWS } from '../js/modules/state.js';
import { modalActions } from '../js/modules/modalState.js';
import { commitActiveField } from '../js/modules/classActions.js';
import { storageWrite } from '../js/modules/safeStorage.js';

/**
 * @param {{ closeWindows?: Function }} [options]  luk topbjælkens egne vinduer
 *   (AppTopbar.vue), når Tilbage/Frem skifter visning. closeAll() kender dem ikke.
 */
export function useTopbarNav({ closeWindows } = {}) {
    const navigateTo = (view) => {
        state.navView = view;
        pushNavState();
    };

    // "Vis guide" står samme sted på alle sider. Kun Elevliste og Grupper har en
    // guide; andre steder er knappen usynlig, men fylder stadig, så ikonerne og
    // klassevælgeren ikke hopper, når man skifter fane.
    const guideEvent = computed(() => {
        if (state.navView !== 'class' || !state.currentClass) return '';
        if (state.classViewTab === 'groups') return 'recipe-guide:show';
        // Elevlistens guide skal have elever at pege på
        if (state.classViewTab === 'students' && state.currentClass.data?.length) return 'student-guide:show';
        return '';
    });
    function showGuide() {
        if (guideEvent.value) window.dispatchEvent(new CustomEvent(guideEvent.value));
    }

    const currentTabs = computed(() => {
        // Med en klasse: klassens faner og Import & backup.
        if (state.currentClass) {
            return [
                // count: hele listen, også dem der er væk i dag, så læreren kan
                // tjekke den mod klassens antal. Grupper-fanen viser de mødte
                // ("28 elever · 1 er væk i dag"), og de to tal passer sammen.
                { id: 'students', label: 'Elevliste', view: 'class', count: state.currentClass.data?.length || 0 },
                { id: 'groups', label: 'Grupper', view: 'class' },
                { id: 'history', label: 'Historik', view: 'class' },
                { id: 'import', label: 'Import & backup', view: 'import' }
            ];
        }
        // Ingen klasse valgt: Oversigt.
        return [
            { id: 'dashboard', label: 'Oversigt', view: 'dashboard' },
            { id: 'import', label: 'Import & backup', view: 'import' }
        ];
    });

    const activeTabId = computed(() => {
        if (state.navView === 'class') return state.classViewTab;
        return state.navView; // fx 'import' eller 'dashboard'
    });

    const saveNavState = () => {
        storageWrite('sessionStorage', NAV_VIEW_KEY, state.navView);
        storageWrite('sessionStorage', CLASS_TAB_KEY, state.classViewTab);
    };

    const pushNavState = () => {
        saveNavState();
        history.pushState({ navView: state.navView, classTab: state.classViewTab }, '');
    };

    const switchTab = (tab) => {
        if (tab.view === 'class') {
            state.navView = 'class';
            state.classViewTab = tab.id;
        } else {
            state.navView = tab.view;
        }
        pushNavState();
    };

    const onPopState = (e) => {
        if (e.state && e.state.navView) {
            // Historikken husker visninger, ikke klasser. Er klassen slettet
            // siden, lander Tilbage på Oversigt, som efter selve sletningen,
            // og ikke i en klassevisning uden klasse.
            // En visning, appen ikke kender (et skridt fra en ældre udgave),
            // efterlader læreren, hvor hun står, som en ukendt fane nedenfor.
            const asked = NAV_VIEWS.includes(e.state.navView) ? e.state.navView : state.navView;
            // Omvendt er Oversigt siden uden klasse. Er skridtet lagt, før
            // klassen blev oprettet, vises klassen, som efter F5 (selectClass i
            // useClasses.js). Før stod der "Ingen klasse valgt", mens pillen
            // viste klassen, og ingen fane var markeret (602. gennemsyn).
            const isClassStep = asked === 'class' || asked === 'dashboard';
            const navView = isClassStep ? (state.currentClass ? 'class' : 'dashboard') : asked;
            // Fanen kommer fra browserens historik og kan være skrevet af en
            // ældre udgave af appen. Kender vi den ikke, bliver læreren på
            // den fane, der står (samme liste som genindlæsningen bruger).
            const classTab = CLASS_TABS.includes(e.state.classTab) ? e.state.classTab : state.classViewTab;
            // Skifter Tilbage/Frem visningen, lukkes vinduerne med (se closeAll).
            // Kun ved et rigtigt skifte: "Vis for klassen" fjerner sit eget skridt
            // med history.back(), når det lukkes, og den popstate lander på samme
            // fane. Dér må et vindue, der står åbent, ikke forsvinde.
            if (navView !== state.navView || classTab !== state.classViewTab) {
                // Alt+←, ⌘[ og et swipe tager ikke fokus fra den celle, læreren
                // skriver i. Skriv den ind i klassen, før fanen fjerner den
                // (602. gennemsyn, tabt i Firefox og Safari).
                commitActiveField();
                modalActions.closeAll();
                closeWindows?.();
            }
            state.navView = navView;
            state.classViewTab = classTab;
            // En genindlæsning åbner den fane, der står i sessionStorage
            // (selectClass i useClasses.js). Uden dette landede F5 efter
            // Tilbage på fanen fra FØR Tilbage, fx Grupper i stedet for
            // Elevliste (514. gennemsyn).
            saveNavState();
        }
    };

    // Historikken skal vide, hvilken visning læreren står på, også når den skifter
    // uden et nyt skridt. Efter en genindlæsning huskes visningen først, når
    // klassen er hentet. Uden dette sagde skridtet "dashboard", og Tilbage
    // landede på "Ingen klasse valgt". Kører efter klikket, så et nyt skridt fra
    // switchTab er lagt først, og det forrige skridt beholder sin egen visning.
    //
    // Det samme gælder sessionStorage, som genindlæsningen læser (selectClass
    // i useClasses.js). Flere veje skifter visning uden switchTab: Gendan i
    // Historik og Dan grupper åbner Grupper, genvejene i Oversigt og den tomme
    // elevliste åbner Import & backup, en slettet klasse giver Oversigt. Uden
    // dette åbnede F5 bagefter den visning, læreren stod på før (516.).
    watch(() => [state.navView, state.classViewTab], ([navView, classTab]) => {
        history.replaceState({ ...(history.state || {}), navView, classTab }, '');
        saveNavState();
    });

    return { navigateTo, guideEvent, showGuide, currentTabs, activeTabId, switchTab, onPopState };
}
