<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { STORAGE_WARNED_KEY } from '../js/modules/storageKeys.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import * as storage from '../js/modules/storage.js';
import { getStoragePressureWarning } from '../js/modules/classStore.js';
import { storageRead, storageWrite } from '../js/modules/safeStorage.js';
import { useClassMenu } from '../composables/useClassMenu.js';
import { useClasses } from '../composables/useClasses.js';
import { useTopbarNav } from '../composables/useTopbarNav.js';
import { BookOpen, ShieldCheck, HelpCircle, Sparkles, Lightbulb } from 'lucide-vue-next';
import ConfirmModal from './ConfirmModal.vue';
import PromptModal from './PromptModal.vue';
import NewsDialog from './NewsDialog.vue';
import ClassMenu from './ClassMenu.vue';

// Topbjælken: logo, faner, "Vis guide", klassevælgeren og ikonerne til højre.
// Klassepillen og menuen tegnes af ClassMenu.vue. Logikken ligger i tre
// composables: klassemenuen (useClassMenu), klasserne (useClasses) og
// fanerne (useTopbarNav). Lytterne sættes på samlet her i onMounted, i en
// fast rækkefølge.

const showNewsDialog = ref(false);

// Temaet (Rolig) sættes af preparePage() i page.js, før topbaren tegnes.

const { isClassMenuOpen, classSelectorRef, closeMenu, onEscapeClassMenu, focusTriggerIfLost } = useClassMenu();

// useClassMenu måler klik og fokus mod klassemenuens yderste element
// (.class-context), som ligger i ClassMenu.vue.
const setClassMenu = (menu) => { classSelectorRef.value = menu ? menu.$el : null; };

const {
    classes,
    showDeleteConfirm, deleteTarget, showRenamePrompt, renameTarget, showNewClassPrompt,
    loadClasses, onClassCreated, onForeignClassesChange, selectClass,
    deleteClass, confirmDeleteClass, promptRename, confirmRename, createEmptyClass, confirmNewClass,
} = useClasses({ isClassMenuOpen, focusTriggerIfLost });

const { navigateTo, guideEvent, showGuide, currentTabs, activeTabId, switchTab, onPopState } = useTopbarNav();

onMounted(() => {
    // Rækkefølgen: klasserne først. Den rydder hele nøglesættet for en
    // slettet klasse (inkl. dens sessioner), så payload-oprydningen bagefter
    // kun har de ægte forældreløse tilbage at se på.
    try { storage.cleanupOrphanedClassData(); } catch (e) {}
    // Sessioner over 90 dage (eller ud over de 50 nyeste), også i klasser,
    // læreren ikke har gemt i længe. Løftet på GDPR-siden gælder alle klasser.
    try { storage.pruneStaleHistories(); } catch (e) {}
    try { storage.cleanupOrphanedPayloads(); } catch (e) {}
    // Advar MENS der stadig er plads at rydde op på. Rækkefølgen betyder
    // noget: oprydningen ovenfor frigør plads, så vi ikke advarer om noget,
    // der lige er blevet løst. Kun én gang pr. fane, ellers bliver advarslen
    // til støj, man klikker væk.
    try {
        if (!storageRead('sessionStorage', STORAGE_WARNED_KEY)) {
            const warning = getStoragePressureWarning();
            if (warning) {
                storageWrite('sessionStorage', STORAGE_WARNED_KEY, '1');
                // notifyError bliver stående til den klikkes væk (de andre
                // typer forsvinder selv). Beskeden kræver en handling, ikke
                // bare et blik.
                if (window.notifyError) window.notifyError(warning);
            }
        }
    } catch (e) { console.error(e); }
    loadClasses();
    document.addEventListener('classCreated', onClassCreated);
    document.addEventListener('click', closeMenu);
    document.addEventListener('keydown', onEscapeClassMenu);
    window.addEventListener('popstate', onPopState);
    window.addEventListener('storage', onForeignClassesChange);
    // Sæt initial history-state så første back ikke forlader appen
    history.replaceState({ navView: state.navView, classTab: state.classViewTab }, '');
});

onUnmounted(() => {
    document.removeEventListener('classCreated', onClassCreated);
    document.removeEventListener('click', closeMenu);
    document.removeEventListener('keydown', onEscapeClassMenu);
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('storage', onForeignClassesChange);
});
</script>

<template>
  <header class="topbar">
    <div class="brand">
        <a href="/" class="brand-link" title="grup.dk">
            <svg class="brand-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="3" width="8" height="8" rx="2.5" fill="currentColor" fill-opacity="0.22"/>
                <rect x="13" y="3" width="8" height="8" rx="2.5" fill="currentColor"/>
                <rect x="3" y="13" width="8" height="8" rx="2.5" fill="currentColor"/>
                <rect x="13" y="13" width="8" height="8" rx="2.5" fill="currentColor" fill-opacity="0.22"/>
            </svg>
            <span class="brand-text">grup<span class="grup-dot">.</span>dk</span>
        </a>
    </div>

    <span class="brand-sep"></span>

    <div class="nav-center">
        <!-- Fanerne -->
        <!-- aria-current="page" gør den markerede fane hørbar for en
             skærmlæser. Klassen `active` er kun maling. Fanerne skifter hele
             hovedvisningen, så det er navigation, ikke en kontakt: derfor
             aria-current og ikke aria-pressed. -->
        <div class="main-nav">
            <button v-for="tab in currentTabs"
                    :key="tab.id"
                    class="nav-tab"
                    :class="{ active: activeTabId === tab.id }"
                    :aria-current="activeTabId === tab.id ? 'page' : null"
                    @click="switchTab(tab)">
                {{ tab.label }}
                <!-- Antallet står på fanen og ikke i elevlistens overskrift:
                     dér gør tekst Vis-kolonnen for bred, og her koster det
                     ingen ekstra linje. " elever" er kun til
                     skærmlæseren, så den siger "Elevliste 29 elever". Mellemrummet
                     står inde i {{ }}: Vue fjerner et mellemrum først i et element. -->
                <span v-if="tab.count != null" class="nav-tab__count">{{ tab.count }}<span class="nav-tab__sr">{{ tab.count === 1 ? ' elev' : ' elever' }}</span></span>
            </button>
        </div>

        <div style="flex: 1"></div>

        <button id="topbar-guide-btn" type="button" class="topbar-guide" title="Vis guide"
                :class="{ 'is-unused': !guideEvent }" :disabled="!guideEvent" @click="showGuide">
            <Lightbulb :size="15" />
            <span>Vis guide</span>
        </button>

        <ClassMenu :ref="setClassMenu"
                   v-model:open="isClassMenuOpen"
                   :classes="classes"
                   @select="selectClass"
                   @create="createEmptyClass"
                   @rename="promptRename"
                   @delete="deleteClass" />
    </div>

    <!-- Ikonerne til højre -->
    <div class="nav-right">
        <!-- Ikon-knapperne har et aria-label fra start: tooltip.js sætter først navnet
             ved hover/fokus, og en skærmlæser kunne nå at møde dem navnløse. -->
        <button class="topbar-icon news-btn" @click="showNewsDialog = true" title="Nyheder & opdateringer" aria-label="Nyheder &amp; opdateringer"><Sparkles :size="18" /></button>
        <!-- Samme som fanerne: de tre ikoner åbner hver sin side.
             aria-current gør den, man står på, hørbar. -->
        <button class="topbar-icon" :class="{active: state.navView === 'edu'}" :aria-current="state.navView === 'edu' ? 'page' : null" @click="navigateTo('edu')" title="Pædagogisk guide" aria-label="Pædagogisk guide"><BookOpen :size="18" /></button>
        <button class="topbar-icon" :class="{active: state.navView === 'gdpr'}" :aria-current="state.navView === 'gdpr' ? 'page' : null" @click="navigateTo('gdpr')" title="Privatliv & GDPR" aria-label="Privatliv &amp; GDPR"><ShieldCheck :size="18" /></button>
        <button class="topbar-icon" :class="{active: state.navView === 'help'}" :aria-current="state.navView === 'help' ? 'page' : null" @click="navigateTo('help')" title="Om programmet" aria-label="Om programmet"><HelpCircle :size="18" /></button>
    </div>
  </header>

  <!-- Vinduer -->
  <ConfirmModal
    v-if="showDeleteConfirm"
    title="Slet klasse"
    :message="`Er du sikker på, at du vil slette '${deleteTarget?.name}'? Dette kan ikke fortrydes.`"
    confirm-text="Slet"
    variant="danger"
    @confirm="confirmDeleteClass"
    @cancel="showDeleteConfirm = false"
  />

  <PromptModal
    v-if="showRenamePrompt"
    title="Omdøb klasse"
    placeholder="Nyt navn"
    :initial-value="renameTarget?.name || ''"
    confirm-text="Omdøb"
    @confirm="confirmRename"
    @cancel="showRenamePrompt = false"
  />

  <PromptModal
    v-if="showNewClassPrompt"
    title="Ny klasse"
    placeholder="Navn på klasse"
    initial-value="Ny klasse"
    confirm-text="Opret"
    @confirm="confirmNewClass"
    @cancel="showNewClassPrompt = false"
  />

  <NewsDialog :open="showNewsDialog" @close="showNewsDialog = false" />
</template>

<style scoped>
.topbar {
    /* Samme token som toasts'ene måler sig efter (NotificationManager.vue),
       så de to ikke kan drive fra hinanden og lægge sig oven i hinanden. */
    block-size: var(--header-height);
    display: flex;
    align-items: center;
    justify-content: space-between;
    /* 32 px til venstre: logoet flugter med fanernes indhold (elevlisten,
       Grupper og Import starter alle 32 px inde). 24 px til højre: ikon-
       knapperne har 9 px luft om ikonet, så selve ikonet slutter 32 px inde. */
    padding-block: 0;
    padding-inline: 32px 24px;
    background: var(--bg-topbar);
    border-block-end: 1px solid var(--surface-tint); /* En streg, der lige kan ses */
    position: sticky;
    inset-block-start: 0;
    z-index: 1000;
}

.brand {
    display: flex;
    align-items: center;
    gap: 4px;
}

.brand-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    text-decoration: none;
    color: inherit;
}

.brand-icon {
    inline-size: 20px;
    block-size: 20px;
    flex-shrink: 0;
    color: oklch(0.50 0.19 264);  /* firkanterne bruger currentColor */
}

.brand-text {
    font-size: 16px;
    font-weight: 800;
    color: var(--text-main);
    letter-spacing: -0.04em;
}

/* grup.dk's blå (samme som --primary i Rolig-temaet og i favicon.svg).
   Logoet og prikken har altid denne farve. */
.grup-dot {
    color: oklch(0.50 0.19 264);
}

.brand-sep {
    inline-size: 1px;
    block-size: 24px;
    background: var(--border-medium);
    margin-inline-start: 20px;
}

.nav-center {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1;
    /* Lader klassepillen skrumpe (se .class-context), i stedet for at et
       langt klassenavn skubber ikonerne til højre ud over skærmkanten. */
    min-inline-size: 0;
    padding-inline-start: 10px;
}

.main-nav {
    display: flex;
    align-items: center;
    gap: 0;
    block-size: 64px;
    /* Fanerne skrumper ikke, klassepillen gør (den har "…"). Ellers brydes
       "Import & backup" over tre linjer med et langt klassenavn. */
    flex-shrink: 0;
}

.nav-tab {
    background: transparent;
    border: none;
    block-size: 100%;
    padding: 0 16px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-muted);
    cursor: pointer;
    position: relative;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
    display: flex;
    align-items: center;
    white-space: nowrap;
}

/* Antallet på Elevliste-fanen: samme farve som fanen (så kontrasten er
   den samme), men tyndere og i tal med fast bredde, så det ses som et tal
   og ikke som en del af navnet. */
.nav-tab__count {
    margin-inline-start: 6px;
    font-size: 12px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
}

/* Læses op, ses ikke (ikke display:none, så ville skærmlæseren tie). */
.nav-tab__sr {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}

.nav-tab:hover {
    color: var(--text-main);
    background: var(--bg-surface-hover);
}

.nav-tab.active,
.nav-tab.active:hover {
    /* Linkfarven (--text-link) til teksten. Stregen under har --primary. */
    color: var(--text-link);
    background: transparent;
}

.nav-tab.active::after {
    content: '';
    position: absolute;
    inset-block-end: 0px;
    inset-inline-start: 0;
    inset-inline-end: 0;
    block-size: 2px;
    background: var(--primary);
    box-shadow: 0 -2px 10px var(--primary-light);
}

/* Ikonerne til højre */
.nav-right {
    display: flex;
    gap: 8px;
}

.topbar-guide {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    padding: 8px 14px 8px 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-medium);
    border-radius: 30px;
    color: var(--primary);
    font-family: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
}
.topbar-guide:hover { background: var(--primary-light); }
.topbar-guide:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.topbar-guide.is-unused { visibility: hidden; }

.topbar-icon {
    inline-size: 36px;
    block-size: 36px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
    font-size: 16px;
}

.topbar-icon:hover {
    background: var(--bg-surface-hover);
    color: var(--text-main);
}

.topbar-icon.active {
    background: var(--primary-light);
    color: var(--text-main);
    border-color: var(--primary);
}

/* ── Smalle vinduer ──────────────────────────────────────────────────────────
   Medieblokkene står SIDST med vilje. En regel her har samme vægt som
   grundreglen, så den, der står længst nede, vinder. Læg nye grundregler
   OVEN OVER denne linje. */
/* Smal skærm og browser-zoom: en bærbar på 1366×768 med 150 % zoom er 911
   CSS-pixel bred. Klassenavnet skal stadig kunne ses. Under 1100 px står
   ordet "Klasse" derfor kun i knappens tilgængelige navn (skærmlæseren siger
   stadig "Klasse 2.a …"), og fanerne rykker tættere. Klassepillens del står
   i ClassMenu.vue. */
@media (max-width: 1099px) {
    /* 8 px, ikke 10: de fire faners 2 × 2 px giver klassenavnet den plads
       tilbage, som antallet på Elevliste-fanen tager. */
    .nav-tab {
        padding-inline: 8px;
    }

    /* "Vis guide" som pære alene, så klassenavnet har plads, når fanerne ikke
       skrumper. Ordet står stadig i knappens navn (skærmlæser) og som tip
       (title). */
    .topbar-guide {
        padding-inline: 10px;
    }
    .topbar-guide span {
        position: absolute;
        inline-size: 1px;
        block-size: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
    }
}

/* Smalle vinduer (under 900 px), fx et vindue på halvdelen af en bærbar: på
   én række ville fanerne løbe ind i ikonerne, og klassevælgeren forsvinde.
   Bjælken er derfor to rækker: logo, klasse og ikoner øverst, fanerne nederst.
   Fanerne ruller sidelæns, hvis de ikke kan være der. Højden
   (--header-height: 112px) sættes i style.css med SAMME grænse, så alt, der
   måler sig efter bjælken, følger med. Klassepillens og menuens del står
   i ClassMenu.vue. */
@media (max-width: 900px) {
    .topbar {
        flex-wrap: wrap;
    }
    .brand { block-size: 56px; }
    .brand-sep { display: none; }
    .nav-right { gap: 2px; }
    /* Fanerne får hele nederste række; klassevælgeren rykker op mellem
       logoet og ikonerne. `display: contents` lader de to stå hver for sig
       i bjælken, selv om de ligger i samme boks i markup. */
    .nav-center { display: contents; }
    /* Guidens pære står lige efter logoet, uden streg imellem */
    .topbar-guide { margin-inline-start: 12px; }
    .nav-center > div[style] { display: none; }
    .nav-right { order: 2; }
    .main-nav {
        order: 3;
        flex-basis: 100%;
        block-size: 55px;
        min-inline-size: 0;
        overflow-x: auto;
        scrollbar-width: none;
        border-block-start: 1px solid var(--surface-tint);
    }
    .nav-tab {
        white-space: nowrap;
        padding-inline: 10px;
    }
    .nav-tab:first-child { padding-inline-start: 0; }
    /* Fanerækken ruller sidelæns og klipper derfor alt uden for sig selv.
       Fokusringen står derfor indenfor, så den kan ses hele vejen rundt. */
    .nav-tab:focus-visible { outline-offset: -2px; }
}

/* Telefon (under 700 px): Grupper er lavet til computer, men skal kunne
   bruges i en nødsituation. Ordet "grup.dk" må vige for klassen. Logoets
   ikon, guidens pære og ikonerne bliver (guiden på telefon:
   e2e/guide_smal_skaerm.spec.ts). */
@media (max-width: 700px) {
    .topbar { padding-inline: 12px; }
    .brand-text { display: none; }
    /* Kun ikonet står foran pæren; klassenavnet skal have pladsen */
    .topbar-guide { margin-inline-start: 6px; }
}
</style>
