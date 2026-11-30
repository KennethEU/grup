// useBarPopover.js: placerer en popup over en knap i bundbjælken.
//
// Kørselshistorikken og afspilningen af en kørsel deler regnestykket, så de
// står ens i forhold til hver sin knap.
//
// Menuen er `position: absolute` i et anker, der kun er ikonknappens 34 px
// bredt. Et absolut placeret element krymper til sin containing block, så en
// automatisk bredde giver ét ord pr. linje. Derfor får menuen en fast bredde,
// og den vandrette placering måles i JS med bjælken (offsetParent) som
// holdepunkt.

import { ref, onMounted, onUnmounted, nextTick } from 'vue';

/**
 * @param {import('vue').Ref} rootRef  menuens rod-element
 * @param {string} anchorClass         klassen på knappens indpakning
 * @param {number} preferredWidth      ønsket bredde i px (skrumper på smal skærm)
 */
export function useBarPopover(rootRef, anchorClass, preferredWidth = 296) {
    const menuStyle = ref({});
    const arrowStyle = ref({});

    function position() {
        const menu = rootRef.value;
        const anchor = menu?.closest(`.${anchorClass}`);
        const bar = menu?.offsetParent;
        if (!menu || !anchor || !bar) return;

        const gap = 8;
        // Svarer browseren 0 eller noget meningsløst, bruges den ønskede
        // bredde. Det er bedre end en menu på nul pixels.
        const screenWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        const width = screenWidth > 120
            ? Math.min(preferredWidth, screenWidth - 2 * gap)
            : preferredWidth;
        menu.style.inlineSize = `${width}px`;

        const bRect = bar.getBoundingClientRect();
        const aRect = anchor.getBoundingClientRect();

        const buttonCenter = aRect.left + aRect.width / 2;
        let left = buttonCenter - width / 2;

        // Hold menuen inden for skærmen, men kun når der er en skærm at måle
        // imod. Ellers skubber klemningen den et vilkårligt sted hen.
        if (screenWidth > 0) {
            left = Math.max(gap, Math.min(left, screenWidth - width - gap));
        }

        menuStyle.value = { insetInlineStart: `${left - bRect.left}px` };
        // Pilen bliver ved knappen, også når menuen er skubbet ind fra kanten.
        arrowStyle.value = { insetInlineStart: `${buttonCenter - left - 6}px` };
    }

    onMounted(() => {
        nextTick(position);
        window.addEventListener('resize', position);
    });

    onUnmounted(() => {
        window.removeEventListener('resize', position);
    });

    return { menuStyle, arrowStyle, position };
}
