<script setup>
// Et ord i opskriften, man kan klikke på. Ordet er en rigtig knap (Tab når
// den), og klikket åbner en lille menu lige under ordet. Kun én menu er åben
// ad gangen. Escape og et klik ved siden af lukker den.
//
// Menuen står med `position: fixed` ud fra ordets plads på skærmen. Inde i
// opskriftens vindue ruller kroppen, og en almindelig absolut menu ville blive
// klippet af kanten. Fast placeret er det kun skærmens kant, der tæller: menuen
// åbner nedad, hvis den kan være der, ellers opad, og ellers dér, hvor der er
// mest plads (og ruller selv). Den brede menu med regeltyperne stiller sig dog
// ved siden af ordet, hvis den hverken kan være over eller under (se place()).
// Ruller siden bagved, lukker menuen, så den ikke svæver væk fra ordet.
import { ref, watch, onMounted, onUnmounted, nextTick } from 'vue';

const props = defineProps({
    text: { type: String, required: true },
    /** Ordet er en pladsholder (fx "vælg kolonne"): reglen gør ikke noget endnu. */
    missing: { type: Boolean, default: false },
    /** Hvad ordet ændrer. Læses op sammen med ordet ("Kolonne: Køn"). */
    label: { type: String, default: '' },
    /** En bred menu (fx regeltyperne i to spalter). */
    wide: { type: Boolean, default: false },
    /** En stille forklaring ("Hvorfor?") i stedet for et valg: lille tekst med
     *  et spørgsmålstegn, åbner også, når musen holdes over den. */
    quiet: { type: Boolean, default: false },
});

const open = ref(false);
const root = ref(null);
const btn = ref(null);
const pop = ref(null);
const popStyle = ref({});

const GAP = 8;
const EDGE = 12;

function place() {
    const b = btn.value?.getBoundingClientRect();
    const el = pop.value;
    if (!b || !el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.scrollHeight;
    const below = vh - b.bottom - GAP - EDGE;
    const above = b.top - GAP - EDGE;
    const left = Math.max(EDGE, Math.min(b.left, vw - w - EDGE));
    let style;
    // Regeltyperne fylder ca. 430 px. På en lav bærbar kunne menuen hverken være
    // under eller over ordet, så den blev klippet, og Opdel nederst kunne ikke
    // ses (macOS viser ingen rullebjælke). Ved siden af ordet har den hele
    // skærmens højde. `full` er højden med kanten, så intet skal rulles.
    const full = h + el.offsetHeight - el.clientHeight;
    const beside = b.right + GAP;
    const fitsBeside = beside + w + EDGE <= vw && full + 2 * EDGE <= vh;
    if (props.wide && full > below && full > above && fitsBeside) {
        const top = Math.max(EDGE, Math.min(b.top, vh - full - EDGE));
        popStyle.value = { insetBlockStart: `${top}px`, maxBlockSize: `${full}px`, insetInlineStart: `${beside}px` };
        return;
    }
    if (h <= below || below >= above) {
        style = { insetBlockStart: `${b.bottom + GAP}px`, maxBlockSize: `${Math.max(120, below)}px` };
    } else {
        style = { insetBlockEnd: `${vh - b.top + GAP}px`, maxBlockSize: `${Math.max(120, above)}px` };
    }
    popStyle.value = { ...style, insetInlineStart: `${left}px` };
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled)';

// Fokus ind i menuen, så tastaturet kan gå direkte videre. Det valgte (klassen
// `on`, som opskriftens menuer bruger til det, der står nu) får fokus før det
// første, så pilene starter dér, hvor læreren er. Har menuen intet at vælge
// (fx "Hvorfor?" eller "Vælg først en kolonne."), får menuen selv fokus.
// Ellers blev fokus på ordet, og en skærmlæser læste aldrig teksten op: Tab
// sprang forbi den og lukkede menuen.
function focusFirst() {
    const el = pop.value;
    if (!el) return;
    const target = el.querySelector('.on:not(:disabled)') || el.querySelector(FOCUSABLE) || el;
    target.focus({ preventScroll: true });
    // Det valgte kan stå langt nede i en lang liste (fx den 25. kolonne).
    // Så rulles KUN menuen, til det kan ses. preventScroll ovenfor og ingen
    // scrollIntoView: ruller opskriftens krop bagved, lukker menuen (onScroll).
    if (target === el) return;
    const t = target.getBoundingClientRect();
    const p = el.getBoundingClientRect();
    if (t.bottom > p.bottom) el.scrollTop += t.bottom - p.bottom + GAP;
    else if (t.top < p.top) el.scrollTop -= p.top - t.top + GAP;
}

// `viaHover`: musen åbnede menuen. Så må den ikke tage tastaturfokus fra det,
// man er i gang med at skrive i. Kun et klik eller Enter/Mellemrum flytter
// fokus ind.
async function toggle(viaHover = false) {
    open.value = !open.value;
    if (open.value) {
        document.dispatchEvent(new CustomEvent('recipe:token-open', { detail: root.value }));
        popStyle.value = { visibility: 'hidden' };
        await nextTick();
        place();
        follow();
        // place() fjerner `visibility: hidden`. Menuen er først synlig, når
        // Vue har skrevet stilen ind i DOM'en, og en skjult knap kan ikke få
        // fokus.
        await nextTick();
        if (!viaHover) focusFirst();
    }
}
// Menuen følger ordet, mens den står åben. Ordet kan flytte sig, uden at
// noget ruller: en note eller linje over ordet kommer eller går, mens
// læreren taster i størrelsesfeltet (fx "Adskil på Køn: … kun 2 grupper",
// som tjekket først svarer på lidt efter). Én gang pr. billede ses der efter,
// om ordet står et nyt sted, kun mens en menu er åben.
let followFrame = 0;
let lastAt = '';
function follow() {
    cancelAnimationFrame(followFrame);
    lastAt = '';
    const step = () => {
        if (!open.value) return;
        const b = btn.value?.getBoundingClientRect();
        const at = b ? `${b.left},${b.top},${b.bottom}` : '';
        if (lastAt && at !== lastAt) place();
        lastAt = at;
        followFrame = requestAnimationFrame(step);
    };
    followFrame = requestAnimationFrame(step);
}
// Pil op/ned går mellem valgene i menuen (Home/End til første og sidste).
// Kun på knapper: i et tekstfelt eller en liste har pilene deres egen
// betydning.
function onPopKey(e) {
    if (props.wide && onGridKey(e)) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    if (e.target.tagName !== 'BUTTON') return;
    const items = [...pop.value.querySelectorAll(FOCUSABLE)];
    if (!items.length) return;
    const at = items.indexOf(e.target);
    let next;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    e.preventDefault();
    items[next].focus({ preventScroll: false });
}
// Den brede menu (regeltyperne) står i to spalter, og knapperne fylder dem
// række for række: 1 og 2 står ved siden af hinanden, 3 under 1. Pil ned
// skal gå til den næste i SAMME spalte (ikke til højre), og venstre/højre
// går til naboen i rækken. En grå knap springes over. Pil op og ned går rundt
// i spalten, som de gør i en almindelig menu. Svarer true, når tasten er
// klaret her.
function onGridKey(e) {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return false;
    if (e.target.tagName !== 'BUTTON') return false;
    const all = [...pop.value.children].filter(el => el.tagName === 'BUTTON');
    const at = all.indexOf(e.target);
    if (at < 0) return false;
    // Antal spalter læses fra stilen, så koden følger CSS'en
    const cols = getComputedStyle(pop.value).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const usable = i => i >= 0 && i < all.length && !all[i].disabled;
    let next = -1;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const rowStart = at - (at % cols);
        const step = e.key === 'ArrowRight' ? 1 : -1;
        for (let i = at + step; i >= rowStart && i < rowStart + cols; i += step) {
            if (usable(i)) { next = i; break; }
        }
    } else {
        // Spaltens pladser i rækkefølge, og så rundt fra den, man står på
        const column = [];
        for (let i = at % cols; i < all.length; i += cols) column.push(i);
        const pos = column.indexOf(at);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        for (let k = 1; k < column.length; k++) {
            const i = column[(pos + step * k + column.length * k) % column.length];
            if (usable(i)) { next = i; break; }
        }
    }
    // Tasten er brugt, også når der ikke er nogen at gå til: siden bagved
    // må ikke rulle.
    e.preventDefault();
    if (next >= 0) all[next].focus({ preventScroll: false });
    return true;
}
// Den stille forklaring åbner allerede, når musen holdes over ordet, og
// lukker igen, når musen går væk, men kun hvis det var musen, der åbnede den.
// Et klik (eller Enter) åbner den, så den bliver stående.
let openedByHover = false;
let hoverTimer = null;
function onEnter() {
    if (!props.quiet || open.value) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => { openedByHover = true; toggle(true); }, 250);
}
function onLeave() {
    clearTimeout(hoverTimer);
    if (props.quiet && open.value && openedByHover) close(false);
}
function onClick() {
    clearTimeout(hoverTimer);
    if (openedByHover && open.value) {
        // Musen har allerede åbnet den; klikket gør den stående og flytter
        // fokus ind, som hvis klikket havde åbnet den.
        openedByHover = false;
        focusFirst();
        return;
    }
    openedByHover = false;
    toggle();
}
function close(returnFocus = true) {
    open.value = false;
    if (returnFocus) btn.value?.focus();
}
function onDocClick(e) {
    if (open.value && root.value && !root.value.contains(e.target)) open.value = false;
}
function onOtherOpen(e) {
    if (e.detail !== root.value) open.value = false;
}
// Ruller noget bagved (fx opskriftens krop), lukker menuen, men ikke når det
// er menuen selv, der ruller.
function onScroll(e) {
    if (open.value && !pop.value?.contains(e.target)) open.value = false;
}
// Skifter vinduet størrelse (eller zoomes der), står ordet et andet sted, og
// menuen lukker. Egen funktion og ikke onScroll: ved `resize` er e.target
// selve vinduet, og `contains(window)` kaster en fejl.
function onResize() {
    if (open.value) open.value = false;
}
function onKey(e) {
    if (e.key === 'Escape' && open.value) {
        // preventDefault, ikke kun stopPropagation: browseren lukker selv et
        // åbent <dialog> på Escape (opskriftens vindue), og det stoppes kun af
        // preventDefault. Ellers lukker ét tryk både menuen og vinduet.
        e.preventDefault();
        e.stopPropagation();
        // Fokus tilbage på ordet, men kun hvis fokus var i menuen (eller
        // ingen steder). Står læreren i et andet felt, mens musen har åbnet
        // en forklaring, skal Escape ikke trække hende væk derfra.
        const a = document.activeElement;
        close(!a || a === document.body || !!root.value?.contains(a));
    }
}
// Tab ud af menuen lukker den, så den ikke svæver over den næste linje, mens
// fokus er gået videre. `relatedTarget` er tom, når et klik rammer noget, der
// ikke kan få fokus (fx menuens baggrund, eller Safari, der ikke giver knapper
// fokus ved klik), eller når den fokuserede knap forsvinder. Så bliver menuen
// stående, og klik udenfor (onDocClick) klarer resten. Det samme, når fokus
// går til noget, der OMSLUTTER ordet: Safari giver ved et klik på en knap i
// menuen fokus til opskriftens vindue, og lukkede menuen her, ville valget
// aldrig blive truffet.
function onFocusOut(e) {
    const to = e.relatedTarget;
    if (!open.value || !to || !root.value) return;
    if (root.value.contains(to) || to.contains(root.value)) return;
    open.value = false;
}
// Lukker menuen, mens fokus står i et felt i den (scroll, resize, en anden
// menu åbner), forsvinder feltet med fokus. Chrome sender så blur, men
// Safari og Firefox gør ikke, og blur er dér, panelerne retter et tomt
// størrelsesfelt til 1 (onTargetBlur). Uden den ville feltet stå tomt næste
// gang, mens sætningen siger "1 elev". Watcheren kører FØR
// Vue fjerner menuen, så feltet kan nå at slippe fokus selv. Ved Escape er
// fokus allerede flyttet til ordet, og så sker der intet her.
watch(open, (isOpen) => {
    if (isOpen) return;
    cancelAnimationFrame(followFrame);
    const a = document.activeElement;
    if (a && a !== document.body && pop.value?.contains(a)) a.blur();
});
onMounted(() => {
    document.addEventListener('click', onDocClick);
    document.addEventListener('recipe:token-open', onOtherOpen);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
});
onUnmounted(() => {
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('recipe:token-open', onOtherOpen);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    clearTimeout(hoverTimer);
    cancelAnimationFrame(followFrame);
});
</script>

<template>
    <span class="rtok" ref="root" @mouseenter="onEnter" @mouseleave="onLeave" @focusout="onFocusOut">
        <button ref="btn" type="button" class="rtok__btn"
                :class="{ 'is-missing': missing, 'is-open': open, 'is-quiet': quiet }"
                aria-haspopup="dialog" :aria-expanded="open ? 'true' : 'false'"
                :aria-label="label ? `${label}: ${text}` : undefined"
                @click.stop="onClick"><span v-if="quiet" class="rtok__q" aria-hidden="true">?</span>{{ text }}</button>
        <span v-if="open" ref="pop" class="rtok__pop" :class="{ 'is-wide': wide }" :style="popStyle" role="dialog" :aria-label="label || text" tabindex="-1" @click.stop @keydown="onPopKey">
            <slot :close="close" />
        </span>
    </span>
</template>

<style scoped>
.rtok {
    position: relative;
    display: inline-block;
}
.rtok__btn {
    font: inherit;
    font-weight: 600;
    color: var(--ink);
    background: oklch(var(--primary-lch) / 8%);
    border: none;
    border-block-end: 2px solid var(--primary);
    border-radius: 5px 5px 0 0;
    padding: 0 6px;
    margin: 0 1px;
    cursor: pointer;
    line-height: inherit;
}
.rtok__btn:hover,
.rtok__btn.is-open {
    background: oklch(var(--primary-lch) / 15%);
}
.rtok__btn:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
}
/* Den stille forklaring: tekst i ink-3 med et lille spørgsmålstegn i en ring */
.rtok__btn.is-quiet {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: none;
    border: none;
    border-radius: 6px;
    padding: 0 4px;
    font-weight: 500;
    color: var(--ink-3);
}
.rtok__btn.is-quiet:hover,
.rtok__btn.is-quiet.is-open { color: var(--ink); background: var(--paper-3); }
.rtok__q {
    display: inline-grid;
    place-items: center;
    inline-size: 15px;
    block-size: 15px;
    border: 1px solid currentColor;
    border-radius: 50%;
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
}
/* En pladsholder: reglen mangler noget og gør ingenting endnu */
.rtok__btn.is-missing {
    color: var(--color-warning);
    background: oklch(var(--color-warning-lch) / 9%);
    border-block-end-style: dashed;
    border-block-end-color: var(--color-warning);
    font-weight: 500;
}
.rtok__pop {
    /* Placeringen (inset og højden) sættes af place() */
    position: fixed;
    z-index: 60;
    display: flex;
    flex-direction: column;
    gap: 2px;
    inline-size: max-content;
    min-inline-size: 220px;
    max-inline-size: min(340px, calc(100vw - 24px));
    overflow-y: auto;
    box-sizing: border-box;
    padding: 6px;
    background: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 12px;
    box-shadow: 0 12px 32px oklch(0 0 0 / 12%);
    font-size: 13px;
    font-weight: 400;
    letter-spacing: normal;
    line-height: 1.4;
    color: var(--ink);
    text-align: start;
    white-space: normal;
}
/* Menuen selv har fokus (den har intet at vælge, se focusFirst) */
.rtok__pop:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
}
.rtok__pop.is-wide {
    display: grid;
    grid-template-columns: 1fr 1fr;
    inline-size: min(560px, calc(100vw - 24px));
    max-inline-size: none;
}
</style>
