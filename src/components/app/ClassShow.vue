<script setup>
// "Vis for klassen": grupperne som et rent ark til smartboardet.
//
// Kun det, eleverne skal bruge: gruppens nummer, emnet og navnene, i en
// størrelse, man kan læse bagerst i lokalet. Ingen knapper, ingen tal om køn
// og niveau, for det er lærerens. Fraværende elever står ikke på arket.
// Escape (eller et klik på "Luk") går tilbage.
//
// I matrix står stamgruppen med småt ved et navn, som to elever på arket har
// (forslag 239, Kenneth 8/12 2026): så kan to "Emil Hansen" se, hvilken
// matrixgruppe der er deres. Kun ved de ens navne, for arket skal læses på
// afstand, og mere tekst gør navnene mindre.
import { computed, onMounted, onUnmounted, ref, nextTick, watch } from 'vue';
import { useModalFocus } from '../../composables/useModalFocus.js';
import { reactiveState as state } from '../../js/modules/reactiveState.js';
import { groupDisplayName, groupShortName } from '../../js/modules/groups.js';
import { memberDisplayName, isMemberAbsent, isMemberGone, memberIdStr } from '../../js/modules/students.js';
import { studentById, homeGroupOriginById } from '../../js/modules/lookups.js';
import { sameNameKey } from '../../js/modules/cells.js';
import { groupTopic } from '../../js/modules/groupTopic.js';

const emit = defineEmits(['close']);
const closeBtn = ref(null);
const sheet = ref(null);

const isMatrix = computed(() => state.activeView === 'matrix');
const rows = computed(() => state.currentClass?.data || []);

// Nummeret er det samme som på lærerens kort ("Gruppe 4" er "Gruppe 4").
// Grupper uden et eneste fremmødt navn (fx en tom gruppe lavet med "Tilføj
// gruppe", eller hvor alle er væk) vises ikke: en overskrift over et tomt felt
// får klassen til at lede efter en gruppe, der ikke har nogen.
const groups = computed(() => {
    const list = (isMatrix.value ? state.storedMatrixGroups : state.storedStandardGroups) || [];
    const prefix = isMatrix.value ? 'M_' : 'S_';
    // Udmeldte (forslag W1) står heller ikke på smartboardet.
    const present = (g) => (g.members || []).filter(m => !isMemberAbsent(m, rows.value, studentById.value)
        && !isMemberGone(m, rows.value, studentById.value));
    const nameOf = (m) => memberDisplayName(m, rows.value, state.displayColumn, studentById.value);
    // Navne, som to eller flere elever på arket har (kun i matrix).
    const twice = new Set();
    if (isMatrix.value) {
        const seen = new Set();
        for (const g of list) {
            for (const m of present(g)) {
                const key = sameNameKey(nameOf(m));
                if (!key) continue;
                if (seen.has(key)) twice.add(key); else seen.add(key);
            }
        }
    }
    const origins = twice.size ? homeGroupOriginById.value : null;
    return list.map((g, i) => {
        const topic = groupTopic(g, prefix);
        const label = groupDisplayName(g.name);
        // Nummeret og titlen skal være ÉN sandhed: en låst gruppe beholder sit
        // nummer, og "Tilføj gruppe" giver et nyt, så pladsen i listen kan
        // afvige fra navnet. Nummeret læses derfor af navnet ("Group 7").
        const fromName = String(g.name || '').match(/(\d+)\s*$/);
        return {
            key: g.name || i,
            no: String(fromName ? Number(fromName[1]) : i + 1).padStart(2, '0'),
            // To grupper kan have samme emne. Navnet står altid med, så de
            // kan skilles ad. Et hårdt mellemrum foran prikken: ellers kunne
            // linjen brydes før den, så der stod "Gruppe 2" og "· Migration" på
            // linjen under (lærertur 558. gennemsyn, 120 elever i 1440×900).
            title: topic ? `${label}\u00a0· ${topic}` : label,
            names: present(g).map(m => {
                const text = nameOf(m);
                const origin = twice.has(sameNameKey(text)) ? origins.get(memberIdStr(m)) : null;
                return { text, origin: origin ? groupShortName(origin) : '' };
            }),
        };
    }).filter(g => g.names.length > 0);
});

const className = computed(() => state.currentClass?.name || '');
const perGroup = computed(() => {
    const sizes = groups.value.map(g => g.names.length).filter(Boolean);
    if (!sizes.length) return '';
    const min = Math.min(...sizes), max = Math.max(...sizes);
    // "pr. gruppe" står med, ellers læses "7 grupper · 4 elever" som 4 elever
    // i alt (som opskriftens "4 pr. gruppe").
    return min === max ? `${min} ${min === 1 ? 'elev' : 'elever'} pr. gruppe` : `${min}–${max} elever pr. gruppe`;
});
// Kolonner: bredere ark med færre grupper, så navnene kan blive store.
const columns = computed(() => {
    const n = groups.value.length;
    if (n <= 4) return Math.max(1, n);
    if (n <= 6) return 3;
    if (n <= 8) return 4;
    return 5;
});
// De kolonner, arket står med lige nu. Normalt de samme som ovenfor; kun
// når de ikke kan være på skærmen selv med den mindste skrift, giver
// fitToScreen() flere (se nedenfor). 0 betyder "som ovenfor".
const shownColumns = ref(0);
const gridColumns = computed(() => shownColumns.value || columns.value);

// Arket skal kunne ses i ÉT billede, for på smartboardet ruller ingen.
// Størrelserne er skrevet til en almindelig skærm og ganges med --fit. Er der
// for mange navne til højden (en lav bærbar, en stor klasse), skrues --fit ned
// i små trin, til alt er synligt. Den går ikke under 0,55: hellere rulle end
// navne, der ikke kan læses bagerst i lokalet.
//
// Ruller arket stadig ved 0,55, prøves én kolonne mere ad gangen, så længe
// en kolonne er mindst MIN_COLUMN_WIDTH bred. Med 21 grupper i fem kolonner
// stod den sidste gruppe alene i en sjette række under skærmkanten (84
// elever, 1366×768 og 1920×1080), mens seks kolonner kunne være der. Arket
// får kun flere kolonner, når det ellers ville rulle; ellers er alt som før.
//
// Hver måling (scrollHeight) får browseren til at lægge hele arket ud igen,
// og et træk i vinduet sender mange resize-hændelser. Derfor:
//   - halveres der mellem trinene (højst 4 målinger + den første),
//   - prøves der ikke hvert antal kolonner, når selv det bredeste ark ikke
//     kan spare rækker nok (fx 240 elever): kun det bredeste måles én gang,
//     fordi det ruller mindre end de almindelige kolonner, og
//   - flere hændelser i samme billede samles til én tilpasning.
const FIT_STEPS = [];
for (let f = 100; f >= 55; f -= 5) FIT_STEPS.push(f / 100);   // 1, 0.95 … 0.55
const MIN_COLUMN_WIDTH = 160;

// Få, store grupper (fx en matrix med 3 grupper på 27): navnene stod i én lang
// spalte pr. gruppe, så skriften blev skruet helt ned til 12 px, mens det
// meste af arket stod tomt (598. gennemsyn, 23/12 2026). En gruppe med mindst
// LARGE_GROUP navne må derfor stå i flere spalter under sit gruppenavn. Det
// sker kun, når skriften bliver mindst NAME_COLUMN_GAIN trin større (eller
// arket ellers ville rulle), så små og mellemstore grupper ser ud som før.
// En spalte er mindst MIN_NAME_WIDTH gange skriften bred, så almindelige
// navne kan stå på én linje.
const LARGE_GROUP = 10;
const MAX_NAME_COLUMNS = 4;
const NAME_COLUMN_GAIN = 2;
const MIN_NAME_WIDTH = 10;

function fitToScreen() {
    const el = sheet.value;
    const grid = el?.querySelector('.show__grid');
    if (!el || !grid) return;
    const fits = (fit) => {
        el.style.setProperty('--fit', String(fit));
        return el.scrollHeight <= el.clientHeight + 1 && namesHaveRoom();
    };
    // Navnespalterne inde i de store grupper (se LARGE_GROUP). 1 er som altid.
    const largeList = el.querySelector('.show__names--large');
    let nameColumns = 1;
    const setNameColumns = (k) => {
        nameColumns = k;
        el.style.setProperty('--name-columns', k > 1 ? String(k) : 'auto');
    };
    const namesHaveRoom = () => nameColumns === 1
        || largeList.clientWidth / nameColumns >= MIN_NAME_WIDTH * parseFloat(getComputedStyle(largeList).fontSize);
    setNameColumns(1);
    // Kolonnerne sættes direkte under målingen og gemmes bagefter i
    // shownColumns, så Vue tegner det samme, næste gang arket opdateres.
    const setColumns = (c) => { grid.style.gridTemplateColumns = `repeat(${c}, minmax(0, 1fr))`; };
    // Det største trin, der passer med c kolonner, eller -1, hvis intet passer.
    const bestStep = (c) => {
        setColumns(c);
        if (fits(FIT_STEPS[0])) return 0;
        const last = FIT_STEPS.length - 1;
        if (!fits(FIT_STEPS[last])) return -1;
        // Mindre skrift giver aldrig et højere ark, så det første trin, der
        // passer, kan findes ved halvering. lo passer ikke; hi passer.
        let lo = 0, hi = last;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (fits(FIT_STEPS[mid])) hi = mid; else lo = mid;
        }
        return hi;
    };

    const base = columns.value;
    let cols = base;
    let step = bestStep(base);
    if (step < 0) {
        const n = groups.value.length;
        const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
        const most = Math.min(n, Math.floor((grid.clientWidth + gap) / (MIN_COLUMN_WIDTH + gap)));
        // Passer intet, står arket med det antal kolonner, der ruller mindst
        // (493. gennemsyn, 18/12 2026). Før faldt det tilbage til de
        // almindelige kolonner: 120 elever i 29 grupper ved 1920×1080 rullede
        // 371 px med 5 kolonner, hvor 9 kolonner kun rullede 30 px.
        // bestStep har lige målt højden med den mindste skrift, når den
        // svarer -1, så det koster ingen ekstra måling.
        let lowest = { columns: base, height: el.scrollHeight };
        const remember = (c) => {
            if (el.scrollHeight < lowest.height) lowest = { columns: c, height: el.scrollHeight };
        };
        // Højst så meget lavere kan arket blive: rækkerne med base kolonner
        // mod rækkerne med flest kolonner. Er det ikke nok, ruller det alligevel.
        const hopeless = most <= base
            || el.scrollHeight > el.clientHeight * Math.ceil(n / base) / Math.ceil(n / most);
        if (!hopeless) {
            for (let c = base + 1; c <= most; c++) {
                const s = bestStep(c);
                if (s >= 0) { cols = c; step = s; break; }
                remember(c);
            }
        } else if (most > base) {
            // Ét forsøg med flest kolonner: det ruller stadig, men mindre.
            setColumns(most);
            fits(FIT_STEPS[FIT_STEPS.length - 1]);
            remember(most);
        }
        if (step < 0) {
            cols = lowest.columns;
            setColumns(cols);
        }
    }
    // Store grupper: prøv flere navnespalter med de almindelige kolonner.
    // Det første antal, der giver den største skrift, vinder.
    if (largeList && (step < 0 || step >= NAME_COLUMN_GAIN)) {
        const limit = step < 0 ? FIT_STEPS.length - 1 : step - NAME_COLUMN_GAIN;
        let best = null;
        for (let k = 2; k <= MAX_NAME_COLUMNS; k++) {
            setNameColumns(k);
            const s = bestStep(base);
            if (s >= 0 && s <= limit && (!best || s < best.step)) best = { k, step: s };
            if (s === 0) break;
        }
        setNameColumns(best ? best.k : 1);
        if (best) { cols = base; step = best.step; }
        setColumns(cols);
    }
    el.style.setProperty('--fit', String(FIT_STEPS[step < 0 ? FIT_STEPS.length - 1 : step]));
    shownColumns.value = cols === base ? 0 : cols;
}

// Én tilpasning pr. billede, uanset hvor mange resize-hændelser der kommer.
let fitFrame = 0;
function scheduleFit() {
    if (fitFrame) return;
    fitFrame = requestAnimationFrame(() => {
        fitFrame = 0;
        fitToScreen();
    });
}
// Nye grupper begynder forfra med de almindelige kolonner.
watch(groups, () => { shownColumns.value = 0; fitToScreen(); }, { flush: 'post' });

// Browserens Tilbage-knap lukker arket. Arket ligger OVEN PÅ siden og er
// ikke en ny side, men det ligner en, og læreren trykker Tilbage for at komme
// væk fra det. Vi lægger derfor ét skridt i historikken, når arket åbner: Tilbage fjerner
// netop dét skridt, og så lukker vi. Lukkes arket med "Luk" eller Escape,
// fjerner vi selv skridtet igen, så næste Tilbage gør det, læreren forventer.
// Skridtet bærer appens egen navigation videre (navView/classTab), så
// AppTopbar's onPopState lander samme sted, som læreren stod.
let ownHistoryEntry = false;
function onPopState() {
    if (!ownHistoryEntry) return;
    ownHistoryEntry = false;
    emit('close');
}
// Mens arket vises, skjules appens beskeder (NotificationManager). De er til
// læreren (fx "Fordel på Køn kan ikke gå helt op …") og må ikke stå oven på
// det, klassen ser på smartboardet. Se `html.class-showing` i app.css.
//
// Siden bagved gøres `inert` af useModalFocus, mens arket står, som i alle
// de andre vinduer (se syncInert dér).
onMounted(async () => {
    // Fokus på "Luk" med det samme, med preventScroll, FØR useModalFocus' egen
    // onMounted (den er registreret nedenfor og kører derfor efter denne)
    // flytter fokus ind uden. "Luk" står nederst, og på et lavt vindue ville
    // browseren ellers rulle arket ned til knappen og skære overskriften af.
    closeBtn.value?.focus({ preventScroll: true });
    // Tags slås fra, når arket åbner. Ellers stod karaktererne og gruppernes
    // snit ved hver elev på smartboardet, så snart læreren lukkede arket
    // (kritisk gennemgang 15/12, F5). Læreren slår dem til igen med ét klik.
    state.showGroupTags = false;
    window.addEventListener('resize', scheduleFit);
    history.pushState({ ...(history.state || {}), classShow: true }, '');
    ownHistoryEntry = true;
    window.addEventListener('popstate', onPopState);
    document.documentElement.classList.add('class-showing');
    await nextTick();
    // Skrifterne skal være hentet, før der måles. Ellers måles med reserveskriften
    await document.fonts?.ready;
    fitToScreen();
});
onUnmounted(() => {
    window.removeEventListener('resize', scheduleFit);
    if (fitFrame) cancelAnimationFrame(fitFrame);
    fitFrame = 0;
    window.removeEventListener('popstate', onPopState);
    // Lukket med "Luk" eller Escape: skridtet ligger der stadig, så fjern det
    if (ownHistoryEntry && history.state?.classShow) history.back();
    ownHistoryEntry = false;
    document.documentElement.classList.remove('class-showing');
});

// Arket er et vindue som alle de andre, så det står i deres fælles stak.
// Uden den tror resten af appen, at intet ligger ovenpå: Ctrl+Enter ville
// danne nye grupper BAG arket, og Tab gå videre ned i de skjulte knapper.
// Stakken giver også
// Escape (kun til det øverste vindue), en fokusfælde, en inert side bagved og
// fokus tilbage på "Vis for klassen", når arket lukkes.
useModalFocus(sheet, { onEscape: () => emit('close') });
</script>

<template>
    <Teleport to="body">
        <div ref="sheet" class="show" role="dialog" aria-modal="true" aria-label="Grupperne vist for klassen">
            <!-- div, ikke header/footer: inde i et vindue bliver de til et ekstra
                 "banner"- og "sidefod"-landemærke for skærmlæseren -->
            <div class="show__head">
                <div>
                    <div class="show__kicker">{{ className }}{{ isMatrix ? ' · matrixgrupper' : '' }}</div>
                    <h1 class="show__title">Find din gruppe</h1>
                </div>
                <div class="show__meta">
                    {{ groups.length }} {{ groups.length === 1 ? 'gruppe' : 'grupper' }}<template v-if="perGroup"> · {{ perGroup }}</template>
                </div>
            </div>

            <div class="show__grid" :style="{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }">
                <section v-for="g in groups" :key="g.key" class="show__group">
                    <h2 class="show__group-title">
                        <!-- Titlen siger allerede "Gruppe 1"; skærmlæseren skal
                             ikke læse "nul et" foran -->
                        <span class="show__no" aria-hidden="true">{{ g.no }}</span>
                        <span>{{ g.title }}</span>
                    </h2>
                    <!-- role="list": Safari (VoiceOver) regner en liste med
                         list-style: none for ikke at være en liste (som udskriften) -->
                    <ul class="show__names" :class="{ 'show__names--large': g.names.length >= LARGE_GROUP }" role="list">
                        <!-- Mellemrummet foran mærket er et sted, linjen må brydes. Uden
                             det hang "Hansen" og mærket sammen, så "Emil Hansen" blev til
                             to linjer, og et langt emne løb ind i nabokolonnen (648.). -->
                        <li v-for="(n, i) in g.names" :key="i">{{ n.text }}<template v-if="n.origin">{{ ' ' }}<span class="show__origin">{{ n.origin }}</span></template></li>
                    </ul>
                </section>
            </div>

            <div class="show__foot">
                <span class="show__brand">grup<span>.</span>dk</span>
                <!-- Knappen hedder "Luk" for skærmlæseren; genvejen siges af
                     aria-keyshortcuts i stedet for at blive læst som tekst -->
                <button ref="closeBtn" type="button" class="show__close" aria-keyshortcuts="Escape" @click="emit('close')">Luk<span aria-hidden="true"> · Esc</span></button>
            </div>
        </div>
    </Teleport>
</template>

<style scoped>
.show {
    position: fixed;
    inset: 0;
    z-index: 3000;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    /* Luften følger både bredde og højde, så en lav skærm ikke spilder en hel
       overskrifts højde på luft i toppen. */
    padding-block: clamp(20px, min(3vw, 4vh), 56px) clamp(16px, min(2vw, 3vh), 36px);
    padding-inline: clamp(32px, 5vw, 96px);
    background: var(--paper);
    color: var(--ink);
    overflow-y: auto;
    font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
}
.show__head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
}
.show__kicker {
    display: flex;
    align-items: center;
    gap: 16px;
    font: 500 clamp(12px, 1vw, 16px) var(--mono, ui-monospace, Menlo, monospace);
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--ink-3);
}
.show__kicker::before {
    content: "";
    inline-size: 36px;
    block-size: 2px;
    background: var(--primary);
}
.show__title {
    margin-block: 8px 0;
    margin-inline: 0;
    font-size: calc(clamp(30px, min(3.6vw, 6.5vh), 64px) * var(--fit, 1));
    font-weight: 700;
    letter-spacing: -0.03em;
    line-height: 1;
}
.show__meta {
    font: 400 clamp(13px, 1vw, 18px) var(--mono, ui-monospace, Menlo, monospace);
    color: var(--ink-3);
    text-align: end;
}
.show__grid {
    flex: 1;
    display: grid;
    /* Afstanden mellem kolonnerne følger skriften ned, ligesom afstanden
       mellem rækkerne. Ellers tog den fulde afstand pladsen fra en kolonne
       mere: 108 elever (27 grupper) på 1440×900 kunne være i syv kolonner,
       men med 43 px imellem blev hver kolonne under MIN_COLUMN_WIDTH, og
       arket rullede (399. gennemsyn). */
    column-gap: calc(clamp(24px, 3vw, 56px) * var(--fit, 1));
    row-gap: calc(clamp(18px, min(2.6vw, 4vh), 44px) * var(--fit, 1));
    align-content: start;
    margin-block-start: calc(clamp(16px, min(2.6vw, 4vh), 44px) * var(--fit, 1));
}
.show__group {
    border-block-start: 2px solid var(--ink);
    padding-block-start: clamp(10px, 1vw, 16px);
    min-inline-size: 0;
}
.show__group-title {
    display: flex;
    align-items: baseline;
    gap: 14px;
    margin-block: 0 10px;
    margin-inline: 0;
    font-size: calc(clamp(18px, min(1.9vw, 3.6vh), 34px) * var(--fit, 1));
    font-weight: 700;
    letter-spacing: -0.02em;
}
.show__no {
    font-family: var(--mono, ui-monospace, Menlo, monospace);
    font-weight: 500;
    color: var(--primary);
}
.show__names {
    list-style: none;
    margin: 0;
    padding: 0;
    font-size: calc(clamp(16px, min(1.75vw, 3.3vh), 32px) * var(--fit, 1));
    line-height: 1.45;
}
/* Linje to af et langt navn er rykket ind, så "Anne-Sofie / Østergaard" ikke
   ligner to elever. */
.show__names li { overflow-wrap: anywhere; padding-inline-start: 0.8em; text-indent: -0.8em; }
/* En stor gruppe kan stå i flere spalter; fitToScreen() sætter antallet. */
.show__names--large {
    column-count: var(--name-columns, auto);
    column-gap: 1em;
}
.show__names--large li { break-inside: avoid; }
/* Stamgruppen ved et navn, to elever har (forslag 239): lille og grå, så
   navnet stadig er det, man ser. Er der ikke plads ved siden af navnet, går
   hele mærket ned på næste linje og må selv brydes dér. */
.show__origin {
    display: inline-block;
    text-indent: 0;
    margin-inline-start: 0.2em;
    line-height: 1.3;
    font-size: 0.6em;
    font-weight: 500;
    color: var(--ink-3);
}
.show__foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-block-start: 12px;
    margin-block-start: 16px;
    border-block-start: 1px solid var(--rule);
}
.show__brand { font-weight: 700; font-size: 18px; letter-spacing: -0.02em; }
.show__brand span { color: var(--primary); }
.show__close {
    border: none;
    border-radius: 8px;
    background: var(--paper-3);
    color: var(--ink-2);
    font-family: inherit;
    font-size: 13px;
    font-weight: 500;
    padding: 8px 14px;
    cursor: pointer;
}
.show__close:hover { background: var(--rule); color: var(--ink); }
.show__close:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
</style>
