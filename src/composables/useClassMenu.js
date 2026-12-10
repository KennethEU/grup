// useClassMenu.js: klassemenuen i topbjælken: åben eller lukket, klik ved
// siden af, Escape og fokus tilbage på klassepillen, når menuen lukker.
// Lytterne sættes på i AppTopbar.vue's onMounted, sammen med de andre.

import { ref, watch } from 'vue';
import { isModalOpen } from './useModalFocus.js';

export function useClassMenu() {
    const isClassMenuOpen = ref(false);
    const classSelectorRef = ref(null);

    // Et klik ved siden af menuen lukker den. Men ikke et klik i et vindue,
    // menuen selv har åbnet (Slet klasse, Omdøb, Ny klasse): så kan læreren
    // slette flere klasser i træk uden at åbne menuen igen (Kenneth 10/12
    // 2026). Vinduet er stadig åbent, når klikket når document (Vue fjerner
    // det først ved næste tegning), og knappen kan være fjernet allerede;
    // derfor tjekkes alle tre ting.
    const closeMenu = (e) => {
        const root = classSelectorRef.value;
        if (!root || root.contains(e.target)) return;
        const t = e.target;
        if (isModalOpen() || !t?.isConnected || t.closest?.('[role="dialog"], .modal-overlay')) return;
        isClassMenuOpen.value = false;
    };

    /**
     * Escape lukker klassemenuen og lægger fokus tilbage på pillen.
     *
     * Ligger der et modalvindue ovenpå, gælder Escape vinduet. Alle
     * Escape-lytterne deler document, så den nederste skal selv holde sig væk.
     * Brug `isModalOpen()`: ikke alle vinduer har klassen `.modal-overlay`.
     */
    const onEscapeClassMenu = (e) => {
        if (e.key !== 'Escape' || !isClassMenuOpen.value) return;
        if (isModalOpen()) return;
        isClassMenuOpen.value = false;
        classSelectorRef.value?.querySelector('.class-trigger')?.focus();
    };

    /**
     * Lukker menuen, mens fokus står i den (eller i et vindue, menuen åbnede),
     * flyttes fokus til klassepillen.
     *
     * Knapperne i menuen forsvinder med menuen. Uden dette ender fokus på
     * <body>, og med tastatur eller skærmlæser starter læreren forfra øverst
     * på siden. Det sker fx, når Ny klasse vælger den nye klasse. (Et klik i
     * et vindue fra menuen lukker den ikke længere, se closeMenu.)
     *
     * To trin. Ved lukningen (flush 'sync') noteres, om fokus var i menuen eller
     * i et åbent vindue. Selve rettelsen venter til næste opgave (setTimeout):
     * Chromium fjerner vinduet før closeMenu, Firefox og Safari først bagefter,
     * og vinduets onUnmounted (der giver fokus tilbage) kører efter alle Vues
     * vagter. Et klik et andet sted på siden, mens fokus ikke er i menuen,
     * røres ikke.
     */
    watch(isClassMenuOpen, (open) => {
        if (open) return;
        const root = classSelectorRef.value;
        const active = document.activeElement;
        if (!root || !((active && root.contains(active)) || isModalOpen())) return;
        setTimeout(() => focusTriggerIfLost(), 0);
    }, { flush: 'sync' });

    /**
     * Giv klassepillen fokus, hvis fokus er tabt: på <body>, på en knap, der ikke
     * findes mere, eller inde i en lukket menu. Står fokus et rigtigt sted (fx en
     * celle, læreren har klikket i), røres det ikke.
     *
     * `evenIfOpen`: efter Slet klasse. Safari lukker ikke menuen ved klikket i
     * vinduet, men først når klassen er væk (og den slettede klasses knap med
     * den). Så står fokus på <body>, før menuen lukker.
     */
    function focusTriggerIfLost({ evenIfOpen = false } = {}) {
        const root = classSelectorRef.value;
        const trigger = root?.querySelector('.class-trigger');
        const now = document.activeElement;
        if (!trigger || now === trigger) return;
        if (isClassMenuOpen.value && !evenIfOpen) return;
        const lost = !now || now === document.body || !now.isConnected
            || (!isClassMenuOpen.value && root.contains(now));
        if (lost) trigger.focus();
    }

    return { isClassMenuOpen, classSelectorRef, closeMenu, onEscapeClassMenu, focusTriggerIfLost };
}
