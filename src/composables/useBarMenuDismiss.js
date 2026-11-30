// useBarMenuDismiss.js: hvornår en menu over bundbjælken lukker, og hvor
// fokus så skal hen.
//
// Bundbjælken har fire menuer (kørselshistorikken, afspilningen, Del og Gem),
// og de skal lukke efter de samme regler. Derfor bor reglerne kun her, så
// kopier ikke kan drive fra hinanden.
//
// Reglerne:
//  - Escape lukker, medmindre et modalvindue ligger ovenpå. Så ejer det
//    tasten. Ellers ville Escape lukke menuen bag vinduet, mens vinduet blev
//    stående (lytteren sidder i capture-fasen og stopper udbredelsen).
//  - Klik udenfor lukker. Lytter på pointerdown, ikke click, og det er ikke
//    en detalje. Browseren afvikler et microtask-checkpoint mellem to
//    klik-lyttere, så når en knap i menuen har skiftet menuens indhold (fx
//    kørselshistorikkens chip → spørgsmåls-trinnet), har Vue allerede
//    gentegnet og taget knappen ud af DOM'en, inden en click-lytter her ville
//    køre. `contains()` ville så sige nej til et element, der lige havde været
//    inde i menuen, og menuen ville lukke sig selv. pointerdown falder før
//    alt det.
//  - Fokus, der forlader menuen, lukker den. `focusin` på document er den
//    præcise lytter. `onRootFocusOut` (bindes til @focusout på roden) er
//    bagstopperen. <body> tæller ikke som "udenfor": fokus falder dertil et
//    øjeblik, når en knap forsvinder eller slås fra under fingeren.
//  - Knappen, der åbnede menuen, regnes som "inde". Ellers lukker pointerdown
//    menuen, og knappens eget klik åbner den igen med det samme, så et klik
//    på knappen kunne aldrig lukke menuen. Får knappen fokus, kaldes
//    `onOpenerFocus` (hvis menuen har en): kørselshistorikken slipper dér sin
//    forhåndsvisning, selvom menuen bliver stående.
//  - Fokus ind i menuen ved åbning, og tilbage til knappen ved lukning, men
//    kun hvis det ellers ville falde på <body>. Har læreren tabbet videre til
//    noget andet, står markøren dér, hvor hun satte den.

import { onMounted, onUnmounted, nextTick } from 'vue';
import { isModalOpen } from './useModalFocus.js';

/**
 * @param {import('vue').Ref} rootRef  menuens rod-element
 * @param {Object} opts
 * @param {string} opts.anchorClass    klassen på indpakningen om knap + menu
 * @param {Function} opts.onClose      kaldes når menuen skal lukke
 * @param {Function} [opts.onOpenerFocus]  kaldes når knappen, der åbnede
 *                                     menuen, får fokus (menuen bliver stående)
 * @returns {{ onRootFocusOut: Function }}  bindes til @focusout på roden
 */
export function useBarMenuDismiss(rootRef, { anchorClass, onClose, onOpenerFocus }) {
    let previouslyFocused = null;
    let outsideTimer = null;
    let focusOutTimer = null;

    /** Ligger elementet i menuen eller i knappens indpakning? */
    function isInside(el) {
        const root = rootRef.value;
        if (!root || !el) return false;
        const zone = (anchorClass && root.closest(`.${anchorClass}`)) || root;
        return zone.contains(el);
    }

    function onKeydown(e) {
        if (e.key !== 'Escape') return;
        if (isModalOpen()) return;
        e.stopPropagation();
        onClose();
    }

    function onClickOutside(e) {
        if (rootRef.value && !isInside(e.target)) onClose();
    }

    function onFocusOutside(e) {
        const root = rootRef.value;
        if (!root) return;
        if (!isInside(e.target)) onClose();
        else if (onOpenerFocus && !root.contains(e.target)) onOpenerFocus();
    }

    function onRootFocusOut() {
        clearTimeout(focusOutTimer);
        focusOutTimer = setTimeout(() => {
            if (!rootRef.value) return;                         // menuen er væk
            const active = document.activeElement;
            if (!active || active === document.body) return;    // faldt på gulvet
            if (isInside(active)) return;                       // stadig indeni
            onClose();
        }, 0);
    }

    /**
     * Første knap, der kan bruges. Er alle slået fra, tager roden selv imod
     * fokus (den skal have tabindex="-1" og et navn), så menuen ikke åbner
     * sig tavst for en skærmlæser.
     */
    function focusFirstControl() {
        const root = rootRef.value;
        if (!root) return;
        // En menu kan pege på sin vigtigste knap med data-first-focus
        // (afspilleren: Pause, fordi filmklappen starter afspilningen med det
        // samme, og "Start forfra" står først, men er den mindst brugte).
        const control = root.querySelector('[data-first-focus]:not([disabled])')
            || root.querySelector('button:not([disabled]), input:not([disabled])');
        (control || root).focus();
    }

    onMounted(() => {
        previouslyFocused = document.activeElement;
        document.addEventListener('keydown', onKeydown, true);
        // focusin lytter fra første øjeblik. Menuens egen fokusflytning i
        // nextTick lander inde i menuen og lukker den derfor ikke. Lytteren må
        // ikke vente på timeren nedenfor: browseren kan lade en
        // setTimeout(…, 0) vente, mens tastetryk kommer hurtigt, og så kunne
        // et Tab ud af menuen ske, før nogen lyttede.
        document.addEventListener('focusin', onFocusOutside);
        nextTick(focusFirstControl);
        // Klik udenfor venter et lille ophold, så det tryk, der åbnede menuen,
        // ikke selv lukker den. Timeren gemmes: lukker menuen, inden opholdet
        // er ovre, ville lytteren ellers blive tilføjet efter oprydningen og
        // aldrig fjernet igen.
        outsideTimer = setTimeout(() => {
            document.addEventListener('pointerdown', onClickOutside);
        }, 0);
    });

    onUnmounted(() => {
        clearTimeout(outsideTimer);
        clearTimeout(focusOutTimer);
        document.removeEventListener('keydown', onKeydown, true);
        document.removeEventListener('pointerdown', onClickOutside);
        document.removeEventListener('focusin', onFocusOutside);

        const active = document.activeElement;
        if (active && active !== document.body) return;
        // isConnected: knappen kan være væk sammen med bundbjælken, hvis den
        // sidste gruppe blev fjernet, mens menuen stod åben.
        if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus();
    });

    return { onRootFocusOut };
}
