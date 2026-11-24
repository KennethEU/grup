<script setup>
import { computed, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { notificationState, notificationActions } from '../js/modules/notificationState.js';
import { CheckCircle, XCircle, Info, X } from 'lucide-vue-next';
import { reactiveState as appState } from '../js/modules/reactiveState.js';
import { topModalPanel } from '../composables/useModalFocus.js';

const notifications = computed(() => notificationState.notifications);

// ─── Under båndet, ikke oven på det ─────────────────────────────────────────
// Stakken lå lige under topbaren — og i klassevisningen ligger båndet netop
// dér: Emner, Regler og Generér i Grupper-fanen, Elev/Kolonne/Flyt/Slet i
// elevlisten. En besked efter en gruppedannelse ("Fordel på 'Køn' kan ikke gå
// helt op …") lagde sig altså hen over Generér, og læreren kunne ikke danne
// grupper igen, før den var væk. Målt 23/9 på 1280×720: toasten dækkede både
// Generér og Regler. Fundet med den realistiske testklasse, fordi den — i
// modsætning til de pæne testklasser — altid giver en besked efter en kørsel.
//
// Båndets hoved er sticky, men det er der ikke altid, og dets højde er ikke
// fast: det brydes over på flere linjer på en smal skærm. En måling i det
// øjeblik beskeden kommer, er ikke nok — "Klasse oprettet!" kommer, MENS appen
// skifter til klassevisningen, før båndet findes, og båndet dukkede så op lige
// under beskeden (målt: toast på y=76, båndet til y=110, Generér dækket i 5,6
// sek.). Derfor måles bunden løbende, så længe der ER beskeder på skærmen —
// ét opslag tre gange i sekundet, og slet intet, når stakken er tom. Uden bånd
// (forsiden, importen) står stakken, hvor den altid har stået.
const RIBBON = '.groups-header-sticky, .students-header-sticky';
const containerTop = ref(null);
const containerEl = ref(null);
function measureRibbon() {
    // Uden bånd måles topbaren selv: står der noget over den (den gamle
    // udgaves bjælke "forsvinder 2. november"), passer den faste højde ikke.
    const band = document.querySelector(RIBBON) || document.querySelector('.topbar');
    const bottom = band ? band.getBoundingClientRect().bottom : 0;
    const next = bottom > 0 ? `${Math.round(bottom) + 2}px` : null;
    if (next !== containerTop.value) {
        containerTop.value = next;
        // Sættes også direkte på elementet, FØR Vue tegner igen. Ellers tager
        // transition-group sit "før"-billede af beskedernes plads med den gamle
        // top og regner containerens flytning for en bevægelse: toasten gled
        // hen over båndet i 0,28 sek. (opstod med Vue 3.5.44).
        const el = containerEl.value;
        if (el) {
            if (next) el.style.setProperty('--toast-top', next);
            else el.style.removeProperty('--toast-top');
        }
    }
}
// ─── Inde i et åbent <dialog> ───────────────────────────────────────────────
// Opskriftens vindue (og Nyheder, telefonbeskeden og importens to spørgsmål)
// er et rigtigt <dialog> åbnet med showModal(). Det står i browserens øverste
// lag — over ALT, også en z-index på 10000 — og alt uden for det er inert.
// En besked givet, mens vinduet stod åbent (fx "Browserens lagerplads er
// fuld!", når en regelændring ikke kunne gemmes), lå derfor dæmpet bag
// vinduets mørke baggrund, delvist dækket af vinduet, og kunne hverken
// lukkes eller læses op af en skærmlæser (set på skærmbillede og målt
// 10/11 2026 ved 1280×600 og 800×480). Samme løsning som guiden
// (RecipeGuide.vue): stakken flytter ind i selve vinduet, mens det står
// åbent, og tilbage til <body>, når det lukker.
//
// Kun <dialog>-elementer: Vue-vinduerne (.modal-overlay) er almindelige lag
// under stakken og har deres egen regel (body.has-modal nedenfor).
const host = ref(null);   // det åbne <dialog>, eller null = <body>
function openDialog() {
    // Alle <dialog> i appen åbnes med showModal(). Står flere åbne, er det
    // sidst åbnede som regel også det sidste i siden.
    const open = document.querySelectorAll('dialog[open]');
    return open[open.length - 1] || null;
}
function updateHost() {
    const next = openDialog();
    // isConnected: et vindue kan forsvinde helt (fanen skiftes), mens det
    // står åbent. Så findes der ingen 'open'-ændring at lytte efter, og
    // beskederne ville blive i et element, der ikke er på siden længere.
    if (next !== host.value) host.value = next && next.isConnected ? next : null;
}

// ─── Kassen tager kun musen, når den kan rulle ──────────────────────────────
// Kassen om beskederne har luft hele vejen rundt (til skyggen) og mellem
// beskederne. Tog den altid imod musen, ramte et klik i den luft kassen i
// stedet for det, der stod bagved — fx elevlistens slet-kryds, mens "Klasse
// oprettet!" stod nederst til højre (målt 10/11 2026). Beskederne tager selv
// imod klik; kassen skal kun, når den har noget at rulle, for så skal hjulet
// og rullebjælken virke (se `pointer-events` i stilen nedenfor).
const canScroll = ref(false);
function measureScroll() {
    const el = containerEl.value;
    canScroll.value = !!el && el.scrollHeight > el.clientHeight;
}

// ─── Ved siden af et Vue-vindue, ikke oven på dets knapper ──────────────────
// Mens et af de almindelige vinduer står åbent (body.has-modal), står stakken
// nederst til højre. Målt 10/11 2026 med fem blivende fejlbeskeder: i Aftaler
// lå stakken over "Fjern aftale"-krydsene ved 1280×600, 1024×700, 800×480 og
// 375×700, i "Gem session" over selve Gem-knappen ved 1024×700 og 800×480 (og
// over feltet og Annuller på en telefon), og i "Gem som kolonne" over feltet
// og knappen ved 800×480. Fejlbeskeder bliver stående, til de klikkes væk —
// læreren måtte lukke dem alle, før vinduet kunne bruges.
//
// Derfor måles panelet, og stakken flytter, hvis der er plads:
//   1. til HØJRE for panelet, hvis beskederne dér kan være mindst 240 px
//      brede (smallere er svære at læse) — så får de hele højden;
//   2. ellers UNDER panelet, hvis den højeste besked kan stå hel dér;
//   3. ellers som før, oven på panelet. Ved 800×480 er der hverken plads ved
//      siden af eller under Aftaler og "Gem session" — så er det bedre, at
//      beskederne kan ses og lukkes, end at de klemmes ned i en stribe, der
//      kun viser en halv besked.
// Valget skrives som `data-modal-room` og to mål direkte på elementet (ikke
// gennem Vue), af samme grund som `--toast-top` ovenfor: Vue må ikke tegne
// imellem, ellers glider beskederne hen over vinduet.
const MIN_BESIDE = 240;   // mindste bredde på en besked ved siden af panelet
const GAP = 8;            // luft mellem panelet og stakken

// ─── Vælg kun igen, når noget har ændret sig ────────────────────────────────
// Valget kræver, at stakken et øjeblik står på sin almindelige plads (se
// chooseModalRoom), og det tvinger browseren til at regne layoutet ud to gange
// og tegne de fem beskeders slørede baggrund igen — hvert 300. ms, så længe et
// vindue og beskederne stod åbne. Målt 10/11 2026 i Chromium med fem fejl og
// "Gem session" åben: 6,8 layout-beregninger i sekundet og ca. 6 ms CPU i
// sekundet ved 4× neddrosling (uden beskeder: 0 og 0,4 ms). Intet var flyttet.
// Derfor huskes, hvad valget blev truffet ud fra: hvilken slags vindue,
// panelets kanter, vinduets størrelse og beskedernes højder. Er alt det
// det samme, står valget ved magt, og intet røres. Ændrer noget sig (vinduet
// vokser, skærmen drejes, en besked kommer eller går), vælges der igen.
let lastRoomKey = null;
function currentPanel() {
    if (host.value) return { mode: 'dialog', panel: host.value };
    if (document.body.classList.contains('has-modal')) return { mode: 'modal', panel: topModalPanel() };
    return { mode: 'none', panel: null };
}
function roomKey(el) {
    const { mode, panel } = currentPanel();
    if (!panel) return mode;
    const p = panel.getBoundingClientRect();
    const heights = [...el.querySelectorAll('.toast')].map(t => t.offsetHeight).join(',');
    return [mode, p.left, p.top, p.right, p.bottom, window.innerWidth, window.innerHeight, heights].join('|');
}
function measureModalRoom() {
    const el = containerEl.value;
    if (!el) return;
    if (roomKey(el) === lastRoomKey) return;
    // Målingen sætter kassen tilbage til sin almindelige størrelse et
    // øjeblik, og browseren klipper så rulningen til den. Uden at huske den
    // sprang stakken til toppen hvert 300. ms — en lærer, der havde rullet ned
    // til den nederste besked for at lukke den, nåede det ikke (målt 10/11
    // 2026). Den skrives tilbage, når valget er truffet; intet tegnes imellem.
    const scrolled = el.scrollTop;
    try {
        chooseModalRoom(el);
    } finally {
        el.scrollTop = scrolled;
    }
    // Nøglen læses EFTER valget, i den tilstand stakken nu står i — det er
    // den, næste måling sammenligner med (ved siden af er beskederne smallere
    // og dermed højere end på den almindelige plads).
    lastRoomKey = roomKey(el);
}
function chooseModalRoom(el) {
    // Står stakken inde i et <dialog>, er det selve vinduet, der skal holdes
    // fri: opskriftens "Dan grupper" og importens to spørgsmål havde ellers
    // fem blivende fejl hen over deres knapper ved 800×480 og 375×700 (målt
    // 10/11 2026). Dialogen er sit eget panel — opskriftens er gennemsigtig
    // med panelet i fuld størrelse indeni. Stakken er `position: fixed` uden
    // en transform imellem, så målene er de samme som skærmens.
    const { panel } = currentPanel();
    // Først stakkens almindelige plads: valget regnes altid ud fra den, så
    // det ikke afhænger af, hvad der blev valgt sidst.
    delete el.dataset.modalRoom;
    if (!panel) return;
    const p = panel.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const overlaps = box.left < p.right + GAP && box.right > p.left
        && box.top < p.bottom + GAP && box.bottom > p.top;
    if (!overlaps) return;
    // Kassens kanter: 10 px fra skærmens kant og 10 px luft indeni hver side
    // (se `padding` i stilen) — beskederne selv står 20 px inde.
    const beside = window.innerWidth - p.right - GAP - 10 - 20;
    if (beside >= MIN_BESIDE) {
        el.style.setProperty('--toast-modal-inline', `${Math.floor(beside)}px`);
        el.dataset.modalRoom = 'beside';
        return;
    }
    const under = window.innerHeight - p.bottom - GAP - 10 - 20;
    const tallest = Math.max(0, ...[...el.querySelectorAll('.toast')].map(t => t.offsetHeight));
    if (tallest > 0 && under >= tallest) {
        el.style.setProperty('--toast-modal-block', `${Math.floor(under)}px`);
        el.dataset.modalRoom = 'under';
    }
}

// ─── En lang besked: kan læses til ende ─────────────────────────────────────
// En besked ruller efter ca. seks linjer (`.toast-message` i BetaStyles.vue).
// Målt 15/11 2026 ved 1280×720 og 1440×900 (157. gennemsyn): importens fulde
// besked er 9 linjer (3 under kanten), og motorens stop-fejl med tre problemer
// er 8 (det tredje problem stod helt under kanten). Rullebjælken ses ikke på
// macOS, og i Safari kan tastaturet ikke rulle et felt, der ikke kan få fokus.
// Derfor måles, hvilke beskeder der ruller: de får tabindex (tastaturet kan
// rulle dem), og stilen giver dem en skygge nederst, så længe der er mere.
const overflowing = ref(new Set());
function measureMessages() {
    const el = containerEl.value;
    if (!el) return;
    const next = new Set();
    el.querySelectorAll('.toast[data-note-id]').forEach(t => {
        const msg = t.querySelector('.toast-message');
        if (msg && msg.scrollHeight > msg.clientHeight + 1) next.add(Number(t.dataset.noteId));
    });
    // Kun en ny Set, når noget har ændret sig — ellers tegnede Vue beskederne
    // om tre gange i sekundet.
    const same = next.size === overflowing.value.size && [...next].every(id => overflowing.value.has(id));
    if (!same) overflowing.value = next;
}

let followTimer = null;
function follow() {
    updateHost();
    measureRibbon();
    measureModalRoom();
    measureScroll();
    measureMessages();
}
function stopFollowing() {
    clearInterval(followTimer);
    followTimer = null;
    // Tom stak: næste besked vælger plads forfra.
    lastRoomKey = null;
}
watch(() => notifications.value.length, (n, old) => {
    // Straks ved hver NY besked — så den aldrig vises ét interval det forkerte
    // sted — og derefter løbende, indtil stakken er tom.
    if (n > (old || 0)) follow();
    // Den nye besked står først i siden efter Vues næste tegning; mål
    // rulningen dér, ikke først ved næste interval.
    if (n !== old) nextTick(() => { measureScroll(); measureMessages(); });
    if (n > 0 && !followTimer) followTimer = setInterval(follow, 300);
    else if (n === 0) {
        stopFollowing();
        // Tom stak: intet at rulle. Målingen nedenfor ser stadig beskeder,
        // der glider ud, og intervallet er stoppet — uden denne linje kunne
        // `can-scroll` blive hængende på den tomme kasse (20×20 px luft).
        canScroll.value = false;
        return;
    }
}, { flush: 'sync' });

// Åbner eller lukker et vindue, flytter stakken med det samme — ikke først
// ved næste måling. Lytter kun på 'open'-attributten; det koster intet.
let dialogObserver = null;
function onDialogOpen() {
    updateHost();
    // Stakken flytter ind i (eller ud af) vinduet med det samme, men dens
    // plads ved siden af/under vinduet måles først, når vinduet har sin
    // størrelse — ellers stod den ét interval (op til 300 ms) med valget fra
    // det sted, den kom fra.
    if (notifications.value.length) requestAnimationFrame(follow);
}
// Det samme for de almindelige vinduer: de sætter `has-modal` på <body>.
// Kun <body>s egen class-attribut (ikke hele siden), og kun når der står
// beskeder — uden beskeder er der intet at flytte. requestAnimationFrame:
// vinduet er sat ind i siden, men dets panel har først sin plads, når
// browseren har regnet layoutet.
let modalObserver = null;
function onBodyClass() {
    if (notifications.value.length) requestAnimationFrame(follow);
}
onMounted(() => {
    window.addEventListener('resize', follow, { passive: true });
    dialogObserver = new MutationObserver(onDialogOpen);
    dialogObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    modalObserver = new MutationObserver(onBodyClass);
    modalObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    updateHost();
});
onBeforeUnmount(() => {
    window.removeEventListener('resize', follow);
    dialogObserver?.disconnect();
    modalObserver?.disconnect();
    stopFollowing();
});

// En besked hører til det sted, den blev givet. En gammel hint-besked
// fulgte læreren med til de andre faner og lå hen over vinduer og gruppekort.
// Skifter fanen, ryddes alt undtagen fejl (de bliver, til de klikkes væk).
// `flush: 'sync'`, så kun de beskeder, der ALLEREDE står, ryddes — en besked,
// der gives i samme øjeblik som fanen skifter, overlever.
//
// Kun et skifte MELLEM klassens faner rydder. En import åbner den nye klasse
// på Elevliste: navView går fra 'import' til 'class', og classViewTab sættes
// i samme åndedrag. Stod læreren på Grupper eller Historik, før hun gik til
// Import & backup, var det et fanskifte — og importens beskeder ("1 klasse
// oprettet!", at en skjult kolonne som CPR kom med, at skjulte rækker kom
// med, at flettede celler blev fyldt ud) forsvandt i samme øjeblik, de kom.
// De blev givet FØR skiftet: loadClasses() venter på klasselisten, før den
// åbner klassen. Ved en fil er beskeden det eneste, læreren får at vide
// (målt 15/11 2026, 156. gennemsyn). Beskederne hører til importen, og
// importen ender i den nye klasse.
//
// Derfor afgøres det først, når alt i samme øjeblik er sat (queueMicrotask):
// er navView den samme som før, var det et fanskifte i klassen. Det gør ikke
// noget, i hvilken rækkefølge navView og classViewTab sættes (selectClass,
// switchTab og tilbage-knappen gør det forskelligt). Hvilke beskeder der
// ryddes, låses ved det FØRSTE skifte.
let pendingTabChange = null;
watch(() => [appState.navView, appState.classViewTab], (_, [oldNav, oldTab]) => {
    if (pendingTabChange) return;   // samme øjeblik — allerede noteret
    pendingTabChange = {
        nav: oldNav,
        tab: oldTab,
        ids: notificationState.notifications.filter(n => n.type !== 'error').map(n => n.id),
    };
    queueMicrotask(() => {
        const before = pendingTabChange;
        pendingTabChange = null;
        if (before.nav !== appState.navView) return;      // en anden visning, fx importen → klassen
        if (before.tab === appState.classViewTab) return; // fanen er den samme
        before.ids.forEach(id => notificationActions.remove(id));
    });
}, { flush: 'sync' });

// ─── Fokus efter luk (169. gennemsyn, tematik (198)) ───────────────────────
// Krydset og beskedens egen knap forsvinder med beskeden. Havde de fokus
// (tastatur eller skærmlæser), stod fokus bagefter på <body>, og læreren
// begyndte forfra øverst på siden. Nu går fokus til krydset på den besked,
// der rykker op (eller den ovenover, hvis den nederste lukkes), og når den
// sidste er lukket, tilbage dertil, hvor læreren kom fra.
//
// Fokus flyttes i klikket, FØR beskeden fjernes. Ikke på blur/focusout:
// Chromium sender blur, når et element med fokus fjernes, Safari og Firefox
// gør ikke. Naboen findes i listen, ikke i DOM'en: transition-group lader en
// lukket besked stå i siden, mens den glider ud.
let cameFrom = null;   // det element, fokus kom fra, da det trådte ind i stakken
function onStackFocusin(event) {
    const from = event.relatedTarget;
    if (from && !containerEl.value?.contains(from)) cameFrom = from;
}
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function focusTargetAfter(id) {
    const ids = notifications.value.map(n => n.id);
    const i = ids.indexOf(id);
    const neighbour = i === -1 ? undefined : (ids[i + 1] ?? ids[i - 1]);
    if (neighbour !== undefined) {
        const btn = containerEl.value?.querySelector(`.toast[data-note-id="${neighbour}"] .toast-close`);
        if (btn) return btn;
    }
    // Er der åbnet et vindue, siden læreren gik ind i beskederne (stakken er
    // data-modal-keep og kan nås, mens siden bagved er inert), duer det gamle
    // sted ikke: fokus på et inert element ender på <body>.
    if (cameFrom?.isConnected && !cameFrom.closest('[inert]')) return cameFrom;
    // Står et vindue åbent, bliver fokus i det. Ellers intet: kom fokus fra
    // <body> (fx et klik med musen), er der intet sted at vende tilbage til,
    // og et tilfældigt felt på siden ville få en fokusring, læreren ikke
    // bad om (målt: elevlistens Vis-vælger i Chromium).
    const root = topModalPanel() || host.value;
    return root?.querySelector(FOCUSABLE) || null;
}
function keepFocus(id) {
    // Kun når fokus faktisk er i stakken. Et klik med musen giver ikke altid
    // knappen fokus (Safari), og så skal intet flyttes.
    if (!containerEl.value?.contains(document.activeElement)) return;
    focusTargetAfter(id)?.focus();
}

const removeNotification = (id) => {
    keepFocus(id);
    notificationActions.remove(id);
};

// ─── Læreren læser: beskeden bliver stående ─────────────────────────────────
// Mens musen bevæges eller hjulet drejes i en besked, eller den har fokus,
// står dens ur stille (notificationState.js → hold/release). Først når både
// musen og fokus er ude af den, går uret igen.
//
// Ikke på pointerenter: en besked, der dukker op under en mus, der bare
// ligger stille (nederst til højre, hvor beskederne står), skal stadig gå
// væk af sig selv. Først en bevægelse i den viser, at læreren er der.
const pointerIn = new Set();   // beskeder, musen er bevæget i og ikke har forladt
function holdByPointer(note) {
    pointerIn.add(note.id);
    notificationActions.hold(note.id);
}
function holdByFocus(note) {
    notificationActions.hold(note.id);
}
function releaseByPointer(note, event) {
    pointerIn.delete(note.id);
    // Fokus stadig inde (fx på krydset eller den rullende tekst): bliv holdt.
    if (event.currentTarget.contains(document.activeElement)) return;
    notificationActions.release(note.id);
}
function releaseByFocus(note, event) {
    // Fokus flytter rundt inde i beskeden, eller musen er der stadig.
    if (event.currentTarget.contains(event.relatedTarget) || pointerIn.has(note.id)) return;
    notificationActions.release(note.id);
}
// En besked, der lukkes eller ryddes, mens musen er i den, får aldrig sin
// pointerleave — glem den, når den forsvinder.
watch(() => notifications.value.map(n => n.id), ids => {
    const alive = new Set(ids);
    [...pointerIn].forEach(id => { if (!alive.has(id)) pointerIn.delete(id); });
});

// Beskedens egen knap: kør handlingen, og luk beskeden — den er besvaret.
// Fokus flyttes FØR handlingen: åbner den et vindue, husker vinduet den knap,
// der havde fokus, og giver fokus tilbage dertil, når det lukker. Var det
// beskedens knap, var den væk, og fokus endte på <body> ét skridt senere.
function runAction(note) {
    keepFocus(note.id);
    notificationActions.remove(note.id);
    note.action.run();
}
</script>

<template>
    <!-- Ingen aria-live på beholderen: hver besked har sin egen live-rolle,
         så fejl læses højt med det samme (role=alert) og succes/info
         høfligt (role=status) uden at blive læst op to gange.
         Teleporteret til <body> og data-modal-keep: når et vindue gør siden
         bagved inert (useModalFocus), skal beskederne stadig kunne læses op
         og klikkes væk. Inde i #app blev de inerte sammen med resten, så snart
         et bekræft- eller navngiv-vindue (som ligger i <body>) var åbent. -->
    <Teleport :to="host || 'body'">
    <div ref="containerEl" class="notification-container" :class="{ 'in-dialog': host, 'can-scroll': canScroll }" data-modal-keep :style="containerTop ? { '--toast-top': containerTop } : null" @focusin="onStackFocusin">
        <transition-group name="toast">
            <div
                v-for="note in notifications"
                :key="note.id"
                :class="['toast', note.type]"
                :role="note.type === 'error' ? 'alert' : 'status'"
                :data-note-id="note.id"
                @pointermove="holdByPointer(note)"
                @wheel.passive="holdByPointer(note)"
                @focusin="holdByFocus(note)"
                @pointerleave="releaseByPointer(note, $event)"
                @focusout="releaseByFocus(note, $event)"
            >
                <div class="toast-icon">
                    <CheckCircle v-if="note.type === 'success'" :size="16" />
                    <XCircle v-else-if="note.type === 'error'" :size="16" />
                    <Info v-else :size="16" />
                </div>
                <div class="toast-body">
                    <!-- tabindex kun, når beskeden ruller (measureMessages): så kan
                         tastaturet rulle den, også i Safari. -->
                    <span class="toast-message" :tabindex="overflowing.has(note.id) ? 0 : undefined">{{ note.message }}</span>
                    <button v-if="note.action" type="button" class="toast-action" @click="runAction(note)">
                        {{ note.action.label }}
                    </button>
                </div>
                <button class="toast-close" @click="removeNotification(note.id)" aria-label="Luk">
                    <X :size="13" />
                </button>
            </div>
        </transition-group>
    </div>
    </Teleport>
</template>

<style scoped>
.notification-container {
    position: fixed;
    /* Under topbaren, ikke oven på den. Toasts'ene ligger i højre side —
       præcis hvor topbarens ikoner sidder — og en fejlbesked bliver stående
       til den klikkes væk. Den dækkede altså Nyheder, guide, GDPR, hjælp og
       tema-knappen, indtil man fandt det lille kryds. `--header-height` er
       topbarens egen højde, så de følges ad hvis den nogensinde ændres. */
    inset-block-start: var(--toast-top, calc(var(--header-height, 64px) + 2px));
    z-index: 10000;
    display: flex;
    flex-direction: column;
    gap: 8px;

    /* Stakken må ikke løbe ud over skærmkanten. Målt på 1280×720 med fem
       beskeder fra en generering med flere advarsler: 782 px høj — 62 px
       under kanten. Den nederste var en fejl, og fejl forsvinder først, når
       man klikker på krydset. Krydset lå uden for skærmen, og beskeden kunne
       altså aldrig komme væk igen. Derfor et loft på pladsen under topbaren,
       og en rulning når det ikke passer.

       Kassen tager kun imod musen (`pointer-events: auto`), mens den KAN
       rulle (klassen `can-scroll`, målt i measureScroll): så skal hjulet og
       rullebjælken virke, også i luften mellem beskederne. Ellers går et
       klik i rammen og mellemrummene igennem til det, der står bagved —
       beskederne selv tager stadig imod klik (`.toast` har sit eget `auto`).
       Før tog rammen altid klik: "Klasse oprettet!" dækkede de første
       sekunder elevlistens slet-kryds med sin 10 px luft (målt 10/11 2026).

       LUFTEN INDENI er ikke pynt: `overflow-y` gør også den vandrette akse til
       en rullecontainer, og uden luft blev beskedernes bløde skygge skåret af
       langs siderne — i ALLE tilfælde, ikke kun når der rulles.

       De 10 px er trukket fra afstanden til kanterne (20 − 10 og 12 − 10), så
       beskederne står nøjagtig, hvor de altid har stået — målt på 1280×720 og
       på 375×812: venstre kant, bredde og topkant er de samme tal som før.

       Prøv ikke at give skyggen mere luft. `max-inline-size` er content-box og
       måler beskeden selv, så luften lægges OVEN I de 92vw. Med 16 px hver
       side sprængte kassen en 375 px-skærm: beskeden blev 6 px smallere, og
       dens venstre kant rykkede 6 px ind (målt — 345 → 339 px). Med 10 px går
       regnestykket lige op fra 375 px og op (92vw + 30 ≤ 100vw), og på
       smallere skærme skrumper beskeden ganske lidt, som den også gjorde før. */
    inset-inline-end: 10px;
    padding: 10px;
    max-inline-size: min(92vw, 480px);
    max-block-size: calc(100dvh - var(--toast-top, calc(var(--header-height, 64px) + 2px)) - 32px);
    overflow-y: auto;
    overscroll-behavior: contain;
    pointer-events: none;
}
.notification-container.can-scroll {
    pointer-events: auto;
}

/* Er der et vindue åbent, flytter stakken ned. Ellers ligger den præcis hen
   over vinduets titel, faner og luk-knap — på en telefon dækkede to beskeder
   hele hovedet i de fire sekunder, de lever, og en fejlbesked bliver stående,
   til den klikkes væk. Klassen sættes ét sted: useModalFocus' stak. */
body.has-modal .notification-container {
    inset-block-start: auto;
    inset-block-end: 10px;
    max-block-size: min(50dvh, calc(100dvh - var(--header-height, 64px) - 34px));
}

/* Ved siden af eller under vinduets panel, når der er plads (målt i
   measureModalRoom; `data-modal-room` og de to mål sættes derfra). Uden
   plads gælder reglen ovenfor uændret. Attribut-vælgeren gør reglen tungere
   end bredden i BetaStyles.vue (html.beta). */
body.has-modal .notification-container[data-modal-room="beside"] {
    max-inline-size: var(--toast-modal-inline, min(92vw, 400px));
}
body.has-modal .notification-container[data-modal-room="under"] {
    max-block-size: var(--toast-modal-block, 50dvh);
}

/* En åben menu ligger OVER beskederne, mens den står åben. Stakken står
   nederst til højre og vokser opad — præcis dér, hvor Gem-menuen åbner over
   bundlinjen, og hvor "Lav aftale"-menuen falder ned i elevlisten. Målt 10/11
   2026 med fem blivende fejlbeskeder: begge punkter i Gem-menuen var dækket
   ved 1280×720, 1280×600 og 800×480, og "Undgå hinanden" ved 800×480 — et
   klik på dem ramte beskeden. Menuerne sidder inde i bjælkernes egne lag
   (bundlinjen 1000, elevlistens værktøjslinje 100), så de kan kun komme
   øverst, hvis stakken går UNDER bjælkerne, så længe menuen står åben. 99
   er stadig over alt andet på siden. Beskederne bliver stående og kan læses
   ved siden af menuen; når den lukker, er de øverst igen.
   Menuerne bærer selv mærket `data-popup-menu` (Gem, Del, kørselshistorik,
   afspilning og "Lav aftale"). Et åbent vindue går forud: dér skal stakken
   stå over vinduet. */
body:not(.has-modal):has([data-popup-menu]) .notification-container {
    z-index: 99;
}

/* Inde i et åbent <dialog> (se updateHost): nederst til højre som ved de
   andre vinduer. z-index 1, ikke 10000: inde i vinduet er det vinduets egne
   lag, stakken skal under — opskriftens ordvælger (60) og guiden — mens den
   stadig står over vinduets almindelige indhold. `dialog[open] >` gør reglen
   tungere end body.has-modal og beta-reglen i BetaStyles.vue. */
dialog[open] > .notification-container.in-dialog {
    z-index: 1;
    inset-block-start: auto;
    inset-block-end: 10px;
    max-block-size: min(50dvh, calc(100dvh - var(--header-height, 64px) - 34px));
}
/* Ved siden af eller under vinduet, når der er plads — samme måling og samme
   valg som ved Vue-vinduerne ovenfor (measureModalRoom). Attributten gør
   reglerne tungere end den foregående. */
dialog[open] > .notification-container.in-dialog[data-modal-room="beside"] {
    max-inline-size: var(--toast-modal-inline, min(92vw, 400px));
}
dialog[open] > .notification-container.in-dialog[data-modal-room="under"] {
    max-block-size: var(--toast-modal-block, 50dvh);
}

.toast {
    pointer-events: auto;
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 10px;
    align-items: start;
    padding: 14px 12px 14px 16px;
    border-radius: 10px;
    border: 1px solid var(--border-medium);
    border-inline-start-width: 4px;
    background: var(--bg-modal);
    backdrop-filter: blur(16px);
    box-shadow: 0 4px 24px oklch(0 0 0 / 15%);
    font-size: 13px;
    line-height: 1.55;
    color: var(--text-main);
}

.toast.success { border-inline-start-color: var(--color-success); }
.toast.error   { border-inline-start-color: var(--color-error); }
.toast.info    { border-inline-start-color: oklch(0.55 0.18 250); }

.toast-icon {
    flex-shrink: 0;
    margin-block-start: 1px;
    color: var(--text-subtle);
}
.toast.success .toast-icon { color: var(--color-success); }
.toast.error   .toast-icon { color: var(--color-error); }
.toast.info    .toast-icon { color: oklch(0.55 0.18 250); }

.toast-message {
    white-space: pre-wrap;
    word-break: break-word;
    min-inline-size: 0;
}

.toast-body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    min-inline-size: 0;
}

.toast-action {
    padding-block: 6px;
    padding-inline: 12px;
    border: 1px solid var(--border-medium);
    border-radius: 6px;
    background: var(--bg-surface);
    color: var(--text-main);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
}
.toast-action:hover {
    background: var(--bg-surface-hover);
}

.toast-close {
    flex-shrink: 0;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--text-subtle);
    padding: 1px;
    margin-block-start: 1px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    opacity: 0.5;
    transition: opacity 0.15s, background 0.15s;
}
.toast-close:hover {
    opacity: 1;
    background: oklch(0 0 0 / 8%);
}

/* Overgange */
.toast-enter-active,
.toast-leave-active {
    transition: all 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.toast-enter-from,
.toast-leave-to {
    opacity: 0;
    transform: translateX(30px) scale(0.95);
}
.toast-move {
    transition: transform 0.28s ease;
}
</style>
