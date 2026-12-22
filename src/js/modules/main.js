import { createApp } from 'vue';
import App from '../../components/App.vue';
import { undo, redo, state, undoShortcut } from './state.js';
import { autoSave, flushPendingWrites, hasRejectedSave } from './classActions.js';
import { rememberStorageAtHide, checkStorageAfterRestore } from './storage.js';
import { writeNow } from './classLock.js';
import { initGlobalTooltip } from './tooltip.js';
import { isModalOpen } from '../../composables/useModalFocus.js';
import { classStore } from './classStore.js';
import { watchForNewBuild, setUnsavedCheck } from './newBuild.js';
import { preparePage } from './page.js';

initGlobalTooltip();

// En ny udgave lagt op, mens fanen stod åben: se newBuild.js.
watchForNewBuild();
setUnsavedCheck(hasRejectedSave);

// Til fejlfinding i browserens konsol.
window.appDebug = { classStore, state, undo, redo };

// Rolig-temaet og klassen html.grup, som stilarkene hænger på (se page.js).
preparePage();

const app = createApp(App);
app.mount('#app');

// Sidste chance for at gemme, når fanen lukkes eller genindlæses.
//
// Ét sted for alle flader: flere udskyder deres skrivning et øjeblik (celler i
// elevtabellen, regler og indstillinger på Grupper-fanen), og der er ingen
// server med en kopi. Her gælder det uanset hvilken fane læreren står på.
//
// Både `pagehide` og `beforeunload`: Safari springer `beforeunload` over, når
// fanen ryddes væk, men `pagehide` fyrer begge steder. At gemme to gange
// koster ingenting.
// writeNow: gemmet ved lukning kan ikke vente på låseoversigten (deferWrite i
// classLock.js), for siden er væk, før den svarer.
window.addEventListener('pagehide', () => {
    writeNow(flushPendingWrites);
    // Efter gemmet: kommer siden tilbage via Tilbage-knappen, ses der efter,
    // om en anden fane har ændret noget imens. Se storage.js.
    rememberStorageAtHide();
});
window.addEventListener('pageshow', checkStorageAfterRestore);
window.addEventListener('beforeunload', () => writeNow(flushPendingWrites));

// Genvejene til fortryd og gentag.
document.addEventListener('keydown', (e) => {
    const action = undoShortcut(e);
    if (!action) return;

    // Felter med deres EGEN fortryd-historik passer sig selv: et tekstfelt i
    // et vindue, og cellen man står og skriver i (StudentTable har sin egen
    // tastaturhåndtering dér).
    //
    // Et flueben har INGEN egen historik, så det tæller ikke med. Chrome,
    // Edge og Safari giver fluebenet fokus, når man klikker det, og så skal
    // Ctrl+Z stadig virke efter et klik på "fraværende".
    const active = document.activeElement;
    const tag = active?.tagName;
    const isToggle = tag === 'INPUT' && (active.type === 'checkbox' || active.type === 'radio');
    if ((tag === 'INPUT' && !isToggle) || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.target.isContentEditable) return;

    // Herfra er der INGEN redigering i gang, og så skal browserens egen
    // fortryd holdes væk fra elevlisten, uanset om vi selv gør noget.
    //
    // Cellerne i elevlisten er contenteditable, og Chromium fører sin egen
    // fortryd-historik for dem på hele dokumentet. Går tasten videre, ruller
    // browseren den seneste indtastning tilbage i DOM'en, uden at Vue eller
    // `currentClass.data` opdager det, og cellen og klassen kommer fra
    // hinanden.
    e.preventDefault();

    // Ligger der et vindue over elevlisten, må Ctrl+Z ikke fortryde noget i
    // tabellen bagved, som læreren ikke kan se. Vinduerne har deres egen
    // fortryd-vej: knappen "Annuller". `isModalOpen()` frem for et
    // klasse-opslag, fordi ikke alle vinduer hedder `.modal-overlay`.
    if (isModalOpen() || document.querySelector('dialog[open]')) return;

    // Fortryd hører til ELEVLISTEN: stakken gemmer kun elevrækkerne. På
    // andre sider ville Ctrl+Z ændre noget, læreren ikke kan se.
    if (state.navView !== 'class' || state.classViewTab !== 'students') return;

    if (action === 'undo') {
        if (undo()) autoSave();
    } else {
        if (redo()) autoSave();
    }
});
