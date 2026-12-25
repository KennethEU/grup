// useModalFocus.js: fokus- og Escape-håndtering for modalvinduer.
//
// Vinduerne er almindelige .modal-overlay-divs, ikke native <dialog>, så
// composable'en sørger selv for:
//
//   1. fokus flytter ind i vinduet, når det åbner
//   2. Tab bliver inde i vinduet (fokusfælde)
//   3. fokus vender tilbage til knappen, når vinduet lukkes
//   4. Escape lukker vinduet
//   5. siden bagved er `inert`. Fokusfælden holder kun Tab inde, og en
//      skærmlæsers læsemarkør (VoiceOver VO+pil, et swipe på en iPad) går
//      uden om Tab. aria-modal følges ikke ens af browserne (se syncInert).
//
// Den kaldes fra det enkelte vindue med en ref til overlay-elementet og den
// funktion, der lukker vinduet.
//
// Escape bor her og ikke i hvert vindue: hvert vindue lukker sig selv, og
// stakken nedenfor afgør, hvem der ejer tasten: det sidst åbnede vindue.
// Samme stak svarer på `isModalOpen()`, som klassemenuen, de to skuffer og
// elevmarkeringen spørger om, før de selv reagerer på Escape. De lytter alle
// på document, og uden spørgsmålet ville ét tryk lukke to ting på én gang.
import { onBeforeMount, onMounted, onUnmounted, nextTick } from 'vue';

// Alt, der kan få fokus. :not([disabled]) og tabindex="-1" filtreres fra, så
// Tab-rækkefølgen bliver den samme som browserens egen.
const FOCUSABLE = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])'
].join(',');

// Åbne modalvinduer i den rækkefølge, de blev åbnet. Sidste element er det
// øverste, både visuelt (alle overlays har samme z-index, så det sidst
// tegnede ligger øverst) og for tastaturet.
const openModals = [];

// Beskederne øverst på skærmen må ikke dække vinduets titel, faner og
// luk-knap, så de skal ligge et andet sted, mens der er et vindue. Klassen
// `has-modal` er stakkens eneste udadvendte spor. NotificationManager flytter
// selv beskederne ud fra den.
function syncModalBodyClass() {
    document.body.classList.toggle('has-modal', openModals.length > 0);
}

/**
 * Er der et modalvindue åbent lige nu?
 *
 * Spørges af alt det, der også lytter på Escape uden at være modalt:
 * klassemenuen, Regler- og Emner-skufferne og elevmarkeringen. De skal holde
 * sig væk, mens et vindue ligger ovenpå. Brug den frem for
 * `document.querySelector('.modal-overlay')`: ikke alle vinduer har den klasse.
 */
export function isModalOpen() {
    return openModals.length > 0;
}

/**
 * Det øverste vindues panel (den hvide kasse), eller null uden vindue.
 *
 * Alle vinduerne er bygget ens: en baggrund over hele skærmen (det element,
 * stakken kender) med panelet som første barn: `.modal-content` i de fleste,
 * `.avoid-modal` i Aftaler. Beskedstakken (NotificationManager) spørger, så
 * den kan stille sig ved siden af panelet i stedet for oven på dets knapper.
 */
export function topModalPanel() {
    const top = openModals[openModals.length - 1]?.value;
    if (!top || !top.isConnected) return null;
    return top.firstElementChild || top;
}

// ---- Fokusring kun til tastaturet ------------------------------------
// Et tekstfelt får altid :focus-visible, også når fokus sættes af kode. Når
// læreren åbner et vindue med musen, og fokus flyttes ind i feltet, ville
// feltet stå med en blå ring, som om hun havde klikket i det. Derfor huskes,
// om sidste handling var mus eller tastatur, og ringen dæmpes (klassen
// .open-focus-quiet, stylet i style.css) indtil første tastetryk.
let lastInputWasKeyboard = false;
if (typeof document !== 'undefined') {
    document.addEventListener('keydown', () => { lastInputWasKeyboard = true; }, true);
    document.addEventListener('pointerdown', () => { lastInputWasKeyboard = false; }, true);
}

/** Sæt fokus i et felt ved åbning. Ringen vises kun, hvis tastaturet åbnede vinduet. */
export function focusOnOpen(el) {
    if (!el) return;
    el.focus();
    const isText = el.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea');
    if (!isText || lastInputWasKeyboard) return;
    el.classList.add('open-focus-quiet');
    const loud = () => {
        el.classList.remove('open-focus-quiet');
        el.removeEventListener('keydown', loud);
        el.removeEventListener('blur', loud);
    };
    el.addEventListener('keydown', loud);
    el.addEventListener('blur', loud);
}

// ---- Siden bagved er inert --------------------------------------------
// Vinduerne bor to forskellige steder: de fleste i ModalsRoot inde i #app,
// men bekræft-, navngiv- og Vis for klassen-vinduerne er teleporteret til
// <body>. Så `inert` på #app duer ikke for alle. I stedet går koden fra det
// øverste vindue op til <body> og gør hvert trins søskende inerte. Vinduet
// selv og dets forfædre står tilbage. Alt andet er låst.
//
// Undtagelser (`data-modal-keep`): beskederne øverst (de ligger ved siden af
// vinduerne i ModalsRoot, skal kunne klikkes væk og læses op) og det fælles
// værktøjstip (det viser tips til knapperne i vinduet). Usynlige elementer
// som <script> og emneforslagenes <datalist> røres ikke.
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'LINK', 'META', 'DATALIST']);

// De elementer, koden selv har gjort inerte. Kun dem tages det af igen. Et
// element, der allerede var inert (fx gitteret under en afspilning, som Vue
// styrer), røres ikke.
let madeInert = [];

// Laget "Danner grupper …" (App.vue) er også modalt, men det er ikke et
// vindue i stakken. Kom det med dér, ville isModalOpen() svare ja under hver
// dannelse og ændre Escape for menuerne. Det melder sig i stedet her og
// tæller kun, når intet vindue står øverst. Samme regnestykke, ét sæt inert.
let blockingOverlay = null;

/** Gør siden uden for `el` inert (null: slip igen). Til lag uden for vindues-stakken. */
export function setBlockingOverlay(el) {
    blockingOverlay = el || null;
    syncInert();
}

// Regner det hele om fra bunden: tag alt vores af, og læg det på igen ud
// fra det vindue, der står øverst nu. Kaldes ved hver åbning og lukning, så
// et vindue, der lukker oven på et andet, giver plads til det nederste, og
// det sidste, der lukker, efterlader en side helt uden inert.
function syncInert() {
    for (const el of madeInert) el.removeAttribute('inert');
    madeInert = [];
    const top = openModals[openModals.length - 1]?.value || blockingOverlay;
    if (!top || !top.isConnected) return;
    for (let node = top; node.parentElement && node !== document.body; node = node.parentElement) {
        for (const sibling of node.parentElement.children) {
            if (sibling === node || SKIP_TAGS.has(sibling.tagName)) continue;
            if (sibling.hasAttribute('inert') || sibling.hasAttribute('data-modal-keep')) continue;
            sibling.setAttribute('inert', '');
            madeInert.push(sibling);
        }
    }
}

// ---- Reserve, når knappen er væk -------------------------------------
// Vinduet giver fokus tilbage til knappen, der åbnede det. Men knappen kan
// forsvinde, mens vinduet står: en advarsel over grupperne ("Tilføj
// efternøler", "Vis aftalen") åbner et vindue, læreren løser sagen dér, og
// advarslen med knappen er væk, når vinduet lukker. Uden en reserve ender
// fokus på <body>, og læreren starter forfra øverst på siden.
//
// Den, der ved, hvor fokus bør gå hen (HintsStack), melder en reserve lige
// før handlingen. Det næste vindue, der åbner (eller laget "Danner grupper
// …" i App.vue), tager den med sig og bruger den kun, hvis knappen er væk.
// Åbner intet (knappen gjorde noget andet), glemmes reserven i næste
// omgang af løkken (setTimeout), så et senere vindue ikke arver den.
let pendingFallback = null;

/** Meld en reserve (en funktion, der sætter fokus) til det næste vindue eller lag. */
export function setFocusFallback(fn) {
    pendingFallback = typeof fn === 'function' ? fn : null;
    const mine = pendingFallback;
    setTimeout(() => { if (pendingFallback === mine) pendingFallback = null; });
}

/** Tag den meldte reserve (kun én tager den). */
export function takeFocusFallback() {
    const fn = pendingFallback;
    pendingFallback = null;
    return fn;
}

function focusableIn(root) {
    if (!root) return [];
    return [...root.querySelectorAll(FOCUSABLE)]
        // offsetParent er null for skjulte elementer (display:none og
        // forældre-skjulte). Uden filteret kan Tab lande i et element,
        // læreren ikke kan se.
        .filter(el => el.offsetParent !== null || el === document.activeElement);
}

/**
 * @param {import('vue').Ref<HTMLElement|null>} containerRef  ref til overlay-elementet
 * @param {{ onEscape?: () => void }} [options]  onEscape kaldes, når Escape
 *        trykkes, og dette vindue er det øverste. Udelades den, gør Escape
 *        ingenting for vinduet (men det tæller stadig med i `isModalOpen()`).
 */
export function useModalFocus(containerRef, options = {}) {
    const { onEscape } = options;
    let previouslyFocused = null;
    let focusFallback = null;

    // Klik på det slørede overlay lukker vinduet. Men et klik, der starter i et
    // felt og slippes uden for vinduet (man trækker for at markere tekst og
    // overskyder), rammer også overlayet: browseren sender klikket til
    // nærmeste fælles forælder. Derfor huskes, hvor knappen blev trykket ned.
    // Kun et tryk, der både startede og sluttede på overlayet, tæller som
    // "klik udenfor". Den anden vej gælder også: man trykker lidt uden for
    // vinduet og trækker ind over feltet for at markere (637. gennemsyn).
    let pressedOnBackdrop = false;
    const onMousedown = (e) => {
        pressedOnBackdrop = e.target === containerRef.value;
    };
    const onMouseup = (e) => {
        if (e.target !== containerRef.value) pressedOnBackdrop = false;
    };
    function onBackdropClick(e) {
        if (e.target !== e.currentTarget || !pressedOnBackdrop) return;
        onEscape?.();
    }

    // Kun det øverste vindue reagerer. Alle vinduer lytter på document, så
    // uden tjekket ville et vindue nedenunder lukke sig selv samtidig.
    const isTopmost = () => openModals[openModals.length - 1] === containerRef;

    function onKeydown(e) {
        if (e.key === 'Escape') {
            if (!onEscape || !isTopmost()) return;
            onEscape();
            return;
        }
        if (e.key !== 'Tab' || !isTopmost()) return;
        const items = focusableIn(containerRef.value);
        if (items.length === 0) return;

        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;

        // Er fokus røget helt uden for vinduet (fx efter en re-render),
        // hentes det ind igen frem for at lade det løbe videre i baggrunden.
        if (!containerRef.value?.contains(active)) {
            e.preventDefault();
            first.focus();
            return;
        }
        if (e.shiftKey && active === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
        }
    }

    // Knappen, der åbnede vinduet, huskes i onBeforeMount, ikke i onMounted.
    // Et vindue må gerne selv sætte fokus i sin egen onMounted (PromptModal
    // gør, så teksten i feltet er markeret), og den krog kører før denne. I
    // onMounted ville "det, der havde fokus før" være feltet i vinduet selv.
    // onBeforeMount kører før alle komponentens onMounted-kroge.
    onBeforeMount(() => {
        previouslyFocused = document.activeElement;
        focusFallback = takeFocusFallback();
    });

    onMounted(async () => {
        openModals.push(containerRef);
        syncModalBodyClass();
        document.addEventListener('keydown', onKeydown);
        containerRef.value?.addEventListener('mousedown', onMousedown);
        containerRef.value?.addEventListener('mouseup', onMouseup);
        // nextTick: indholdet er først i DOM'en efter den første render.
        await nextTick();
        // Er vinduet lukket igen i mellemtiden (to hurtige Escape), har
        // onUnmounted allerede ryddet op. Så skal intet låses.
        if (!openModals.includes(containerRef)) return;
        // Har vinduet selv sat fokus (fx PromptModal, der også markerer
        // teksten i feltet), flyttes det ikke igen. Så ville markeringen
        // forsvinde.
        if (!containerRef.value?.contains(document.activeElement)) {
            const items = focusableIn(containerRef.value);
            // Et felt med autofocus vinder. Ellers det første fokuserbare element.
            const preferred = containerRef.value?.querySelector('[autofocus]');
            focusOnOpen(preferred || items[0]);
        }
        // Først når fokus er inde i vinduet: knappen, der åbnede det, ligger
        // bagved, og et inert element kan ikke have fokus.
        syncInert();
    });

    onUnmounted(() => {
        document.removeEventListener('keydown', onKeydown);
        containerRef.value?.removeEventListener('mousedown', onMousedown);
        containerRef.value?.removeEventListener('mouseup', onMouseup);
        const i = openModals.lastIndexOf(containerRef);
        if (i > -1) openModals.splice(i, 1);
        syncModalBodyClass();
        // Før fokus gives tilbage: knappen ligger i den side, der var inert,
        // og fokus på et inert element ender på <body>.
        syncInert();
        // Fokus tilbage til knappen, der åbnede vinduet. isConnected: knappen
        // kan være forsvundet med det, den lukkede (fx en slettet klasse).
        if (previouslyFocused && previouslyFocused.isConnected) {
            previouslyFocused.focus();
        } else if (focusFallback && openModals.length === 0) {
            // Kun når intet andet vindue står. Ellers hører fokus til dét.
            focusFallback();
        }
    });

    return { onBackdropClick };
}
