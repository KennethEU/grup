// useReorderDrag.js: træk-og-slip i en liste, der skubber undervejs.
//
// Giver omarrangeringslisterne (regler, kolonner) samme opførsel som
// gruppekortene: de andre elementer skubbes til side, mens man trækker, så
// læreren ser, hvor elementet lander.
//
// Gruppekortene flytter en elev mellem to lister og har brug for en
// pladsholder (GroupCard.membersWithPreview). Her omarrangeres inden for én
// liste, så elementet flyttes rigtigt med det samme. Med en <TransitionGroup>
// om listen skubber de øvrige sig selv på plads.
//
// Afbrudte træk: udgangspunktet gemmes ved dragstart. Slipper man uden for
// listen, lægges den oprindelige rækkefølge tilbage.
import { nextTick, ref } from 'vue';

/**
 * Muterer listen frem for at erstatte den. RuleBuilder giver en `computed`,
 * der peger direkte på `currentClass.rules` og ikke kan tildeles. Også ved en
 * almindelig `ref` er det arrayets indhold, der skal ændres, ikke referencen.
 * Vue fanger `splice` på begge slags.
 *
 * @param {import('vue').Ref<Array>} list  arbejdslisten der omarrangeres
 * @param {object} [options]
 * @param {() => void} [options.onCommit]  kaldes kun, når trækket faktisk
 *        slippes i listen, ikke ved hvert lille ryk. Det er her, man gemmer.
 * @param {() => boolean} [options.canDrag]  returnér false for at slå trækket
 *        fra (fx en låst liste).
 */
export function useReorderDrag(list, options = {}) {
    const { onCommit, canDrag } = options;

    // Elementets nuværende plads i listen. Den flytter sig, mens man trækker.
    const draggedIndex = ref(-1);

    let originalOrder = null;   // rækkefølgen før trækket begyndte
    let wasDropped = false;

    function onDragStart(index, e) {
        if (canDrag && !canDrag()) return;
        draggedIndex.value = index;
        originalOrder = [...list.value];
        wasDropped = false;
        if (e?.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            // Sat, så alle lister opfører sig ens. Data koster ingenting og gør
            // trækket læsbart uden for appen.
            try { e.dataTransfer.setData('text/plain', String(index)); } catch (_) { /* ligegyldigt */ }
        }
    }

    /**
     * Flyt elementet med det samme, mens markøren er over række `index`.
     *
     * Midtpunkts-testen forhindrer, at to elementer vipper frem og tilbage
     * under musen: det flyttede element lander dér, hvor markøren er, og så
     * peger markøren straks på naboen igen. Derfor skal markøren være forbi
     * midten i den retning, man trækker. Så er der en hel elementhøjde mellem
     * de to skift.
     */
    function onDragOver(index, e) {
        e?.preventDefault();
        if (draggedIndex.value === -1 || draggedIndex.value === index) return;

        const box = e?.currentTarget?.getBoundingClientRect();
        if (box) {
            const aboveMidpoint = e.clientY < box.top + box.height / 2;
            if (draggedIndex.value < index && aboveMidpoint) return;   // på vej ned
            if (draggedIndex.value > index && !aboveMidpoint) return;  // på vej op
        }

        const items = list.value;
        const [moved] = items.splice(draggedIndex.value, 1);
        items.splice(index, 0, moved);
        draggedIndex.value = index;
    }

    function onDrop(e) {
        e?.preventDefault();
        if (draggedIndex.value === -1) return;
        wasDropped = true;
        const changed = originalOrder
            && list.value.some((item, i) => item !== originalOrder[i]);
        reset();
        if (changed && onCommit) onCommit();
    }

    /**
     * Slipper man uden for listen, fyrer kun `dragend`, ikke `drop`. Så skal
     * rækkefølgen tilbage, som den var: læreren har trukket elementet ud af
     * listen for netop ikke at flytte det.
     */
    function onDragEnd() {
        if (!wasDropped && originalOrder) {
            list.value.splice(0, list.value.length, ...originalOrder);
        }
        reset();
    }

    function reset() {
        draggedIndex.value = -1;
        originalOrder = null;
        wasDropped = false;
    }

    return { draggedIndex, onDragStart, onDragOver, onDrop, onDragEnd };
}

/**
 * Flyt med pilene: pil op/ned på trækhåndtaget og knapperne ▲/▼ i hver række.
 *
 * Bruges af "Flyt kolonner" (ColumnLayoutModal) og "Ranger værdier"
 * (ColumnOrderModal). Rækkerne skal
 * have klassen `.order-row`, trækhåndtaget `.drag-handle` og pilene `.step`
 * (i rækkefølgen [op, ned]).
 *
 * @param {import('vue').Ref<Array>} list  arbejdslisten (en almindelig ref,
 *        der erstattes med en ny liste ved hvert flyt)
 * @param {import('vue').Ref<HTMLElement|null>} containerRef  vinduet, rækkerne
 *        står i. Fokus findes igen herinde efter flytningen
 */
export function useReorderKeys(list, containerRef) {
    /**
     * Hvilken knap flyttede rækken: trækhåndtaget eller en af de to pile?
     *
     * Svaret bruges til at give fokus tilbage bagefter. `null` betyder "ingen af
     * dem", fx et museklik i Safari, der ikke flytter fokus til knappen. Så
     * flyttes fokus heller ikke.
     */
    function usedControl(el) {
        if (!el || !el.classList) return null;
        if (el.classList.contains('drag-handle')) return 'handle';
        if (!el.classList.contains('step')) return null;
        // Pilene ligger i rækkefølgen [op, ned] i hver række.
        return el.parentElement?.querySelectorAll('.step')[0] === el ? 'up' : 'down';
    }

    function move(index, direction) {
        const target = index + direction;
        if (target < 0 || target >= list.value.length) return;
        const used = usedControl(document.activeElement);
        const items = [...list.value];
        [items[index], items[target]] = [items[target], items[index]];
        list.value = items;

        // Fokus følger rækken. Rækken flyttes i DOM'en (TransitionGroup sætter
        // <li> ind på ny), og et element, der sættes ind igen, taber fokus.
        // Uden dette kan listen kun betjenes én gang med tastaturet.
        //
        // Derfor noteres, hvilken knap der blev brugt, og fokus gives tilbage
        // til samme knap på rækkens nye plads. Rammer rækken enden, er den pil
        // slået fra, og den modsatte tager over.
        if (!used) return;
        nextTick(() => {
            // :not(.pinned-row): en låst række (VIS-kolonnen øverst i Flyt) er
            // ikke en del af listen, der flyttes i, og ville skubbe tællingen.
            const row = containerRef.value?.querySelectorAll('.order-row:not(.pinned-row)')[target];
            if (!row) return;
            if (used === 'handle') { row.querySelector('.drag-handle')?.focus(); return; }
            const arrows = row.querySelectorAll('.step');
            const wanted = used === 'up' ? arrows[0] : arrows[1];
            const opposite = used === 'up' ? arrows[1] : arrows[0];
            (wanted && !wanted.disabled ? wanted : opposite)?.focus();
        });
    }

    // Pil op/ned på trækhåndtaget. Trækket selv virker ikke med tastaturet.
    function onHandleKey(i, e) {
        if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); }
    }

    return { move, onHandleKey };
}
