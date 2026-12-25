<script setup>
// Klassepillen i topbjælken og menuen, den åbner: vælg,
// opret, omdøb og slet en klasse. Komponenten tegner kun. Åben/lukket, klik
// ved siden af, Escape og fokus styres af useClassMenu i AppTopbar.vue, og
// handlingerne sendes op som hændelser.
import { computed } from 'vue';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { ChevronDown, Pencil, X, Plus } from 'lucide-vue-next';

const props = defineProps({
    // Klasserne i den rækkefølge, de er oprettet (useClasses)
    classes: { type: Array, required: true },
    // Er menuen åben (v-model:open)
    open: { type: Boolean, default: false },
});

const emit = defineEmits(['update:open', 'select', 'create', 'rename', 'delete']);

// Én collator, ikke én pr. sammenligning, samme grund som i StudentTable:
// at bygge en frisk Intl.Collator er den dyre del af localeCompare.
// `numeric: true` er ikke pynt: uden den står 10.a før 2.a.
const classCollator = new Intl.Collator('da', { numeric: true });

/**
 * Klasserne, som de skal STÅ i menuen: alfabetisk.
 *
 * `classes` står i den rækkefølge, de blev oprettet i (nye lægges bagest i
 * `grupdk_classes`). Sorteringen er kun visning: det underliggende array
 * røres ikke, så alt, der regner i indeks, regner på den oprindelige liste.
 */
const sortedClasses = computed(() =>
    [...props.classes].sort((a, b) => classCollator.compare(a.name || '', b.name || '')));
</script>

<template>
    <div class="class-context" :class="{active: open}">
        <!-- Klassepillen.
             Selve pillen er en RIGTIG knap, ikke en <div @click>, så
             klasseskiftet (appens allerførste handling) kan nås uden mus. -->
        <button type="button" class="class-trigger"
                aria-haspopup="true"
                :aria-expanded="open ? 'true' : 'false'"
                @click="emit('update:open', !open)">
            <span class="class-label">Klasse</span>
            <span class="class-value">
                <span v-if="state.currentClass" class="class-name">{{ state.currentClass.name }}</span>
                <span v-else class="class-name empty">Vælg...</span>
                <ChevronDown :size="14" class="chevron" />
            </span>
        </button>

        <!-- Klassemenuen -->
        <Transition name="fade-slide-down">
            <div class="glass-dropdown" v-if="open" @click.stop>
                <div class="dropdown-header">
                    <span class="dropdown-title">Klasser</span>
                    <button class="icon-btn add-btn" @click="emit('create')" title="Opret ny klasse"><Plus :size="14" /></button>
                </div>
                <div class="class-list">
                    <div v-if="classes.length === 0" class="empty-hint">Ingen klasser oprettet endnu.</div>
                    <!-- Sorteret visning, men `select` får indekset i den
                         USORTEREDE liste: `saveLastClassIndex()` er fald
                         tilbage, når intet filnavn er gemt, og et indeks fra
                         den sorterede liste ville pege på en anden klasse
                         efter en genindlæsning. -->
                    <div v-for="c in sortedClasses" :key="c.filename"
                         class="class-item"
                         :class="{active: state.currentClass && state.currentClass.filename === c.filename}">
                        <!-- Navnet er selv knappen, så en tastaturbruger kan
                             VÆLGE klassen. aria-current gør den valgte hørbar. -->
                        <button type="button" class="name"
                                :aria-current="state.currentClass && state.currentClass.filename === c.filename ? 'true' : null"
                                @click="emit('select', c.filename, classes.findIndex(x => x.filename === c.filename))">{{ c.name }}</button>
                        <div class="actions">
                            <button class="icon-btn edit-btn" @click.stop="emit('rename', c)" title="Omdøb klasse"><Pencil :size="14" /></button>
                            <button class="icon-btn delete-btn" @click.stop="emit('delete', c)" title="Slet klasse"><X :size="14" /></button>
                        </div>
                    </div>
                </div>
            </div>
        </Transition>
    </div>
</template>

<style scoped>
/* Klassepillen.
   Yderste lag er kun holdepunkt for menuen (position: relative). Al pillens
   udseende ligger på .class-trigger, som er den knap man trykker på. */
.class-context {
    position: relative;
    /* Et langt klassenavn må ikke skubbe resten af topbjælken. Uden loft og
       uden min-inline-size: 0 vokser pillen med navnet og brydes over flere
       linjer, højere end bjælken. Navnet står på én linje med "…", og det
       fulde navn ses i menuen, pillen åbner. */
    min-inline-size: 0;
    max-inline-size: 360px;
}

.class-trigger {
    display: flex;
    max-inline-size: 100%;
    align-items: baseline;
    gap: 12px;
    padding: 8px 16px 8px 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-medium);
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
    -webkit-user-select: none;
    user-select: none;
    font: inherit;
    color: inherit;
}

.class-trigger:hover, .class-context.active .class-trigger {
    background: var(--bg-surface-hover);
    border-color: var(--border-medium);
}

.class-label {
    flex-shrink: 0;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    font-weight: 600;
}

.class-value {
    display: flex;
    align-items: center;
    gap: 8px;
    min-inline-size: 0;
}

.class-name {
    font-size: 14px;
    font-weight: 600;
    color: var(--text-main);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.class-value .chevron {
    flex-shrink: 0;
}

.class-name.empty {
    color: var(--text-muted);
    font-style: italic;
    font-weight: 400;
}

.chevron {
    font-size: 10px;
    color: var(--text-subtle);
}

/* Klassemenuen */
.glass-dropdown {
    position: absolute;
    inset-block-start: calc(100% + 8px);
    inset-inline-start: 50%;
    transform: translateX(-50%);
    inline-size: 280px;
    background: var(--bg-modal);
    border: 1px solid var(--border-medium);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-float);
    padding: 8px;
    z-index: 1000;
}

.dropdown-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 12px;
    border-block-end: 1px solid var(--border-medium);
    margin-block-end: 8px;
}

.dropdown-title {
    font-size: 11px;
    text-transform: uppercase;
    font-weight: 600;
    letter-spacing: 0.05em;
    color: var(--text-muted);
}

.class-list {
    max-block-size: 300px;
    overflow-y: auto;
}

/* Luften i rækken ligger i navneknappen, ikke her. Ellers får hele rækken farve
   under musen, men et klik i kanten gør intet (639. gennemsyn). */
.class-item {
    display: flex;
    justify-content: space-between;
    align-items: stretch;
    border-radius: var(--radius-sm);
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.class-item:hover {
    background: var(--bg-surface-hover);
}

.class-item.active {
    background: var(--primary-light);
    color: var(--text-main);
}

.class-item .name {
    font-size: 13px;
    font-weight: 500;
    /* Navnet brydes over flere linjer i stedet for at få "…". Pillen i
       topbjælken afkorter navnet, så menuen er det eneste sted, hvor et langt
       klassenavn kan læses helt, også når to klasser kun adskiller sig til
       sidst ("… hold A" / "… hold B").
       anywhere: også et navn uden mellemrum brydes i stedet for at løbe ud. */
    overflow-wrap: anywhere;
    /* Knap-nulstilling: navnet skal se ud som almindelig tekst.
       flex: 1 + min-width: 0 lader navnet tage pladsen op til
       Omdøb/Slet-knapperne. */
    flex: 1;
    min-inline-size: 0;
    text-align: start;
    background: none;
    border: none;
    border-radius: inherit;
    padding-block: 10px;
    padding-inline: 12px 0;
    color: inherit;
    font-family: inherit;
    cursor: pointer;
}

/* Knappen går helt ud til listens kant, og listen klipper (overflow-y). Derfor
   tegnes fokusringen inde i knappen. */
.class-item .name:focus-visible {
    outline-offset: -2px;
}

.actions {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-block: 10px;
    padding-inline-end: 12px;
    opacity: 0;
    transition: opacity 0.2s;
}

/* focus-within: uden den er "Omdøb" og "Slet" USYNLIGE, men stadig
   fokuserbare, så Tab lander på en knap, ingen kan se. */
.class-item:hover .actions,
.class-item:focus-within .actions {
    opacity: 1;
}

.icon-btn {
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 4px;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.icon-btn:hover {
    background: var(--bg-surface-hover);
    color: var(--text-main);
}

.delete-btn:hover {
    color: var(--color-error);
}

/* Overgange */
.fade-slide-down-enter-active,
.fade-slide-down-leave-active {
    transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}
.fade-slide-down-enter-from,
.fade-slide-down-leave-to {
    opacity: 0;
    transform: translate(-50%, -10px);
}

/* ── Smalle vinduer ──────────────────────────────────────────────────────────
   Medieblokkene står SIDST med vilje. En regel her har samme vægt som
   grundreglen, så den, der står længst nede, vinder. Læg nye grundregler
   OVEN OVER denne linje (se samme sted i AppTopbar.vue). */
/* Under 1100 px står ordet "Klasse" kun i knappens tilgængelige navn. Se
   resten af forklaringen ved samme grænse i AppTopbar.vue. */
@media (max-width: 1099px) {
    .class-label {
        position: absolute;
        inline-size: 1px;
        block-size: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
    }

    .class-trigger {
        padding-inline-start: 16px;
    }
}

/* Under 900 px er topbjælken to rækker (se AppTopbar.vue). */
@media (max-width: 900px) {
    .class-context {
        order: 1;
        flex: 1;
        max-inline-size: none;
        margin-inline: 10px;
    }
    /* Centreret under pillen ville klassemenuen gå ud over venstre kant */
    .glass-dropdown {
        inset-inline-start: 0;
        transform: none;
        inline-size: min(280px, calc(100vw - 24px));
    }
}

/* Telefon (under 700 px), se AppTopbar.vue. */
@media (max-width: 700px) {
    /* Klassemenuen ligger fast under øverste række i hele skærmens bredde
       (12 px fra kanterne, som bjælken). Under pillen ville den være for bred. */
    .glass-dropdown {
        position: fixed;
        inset-block-start: 56px;
        inset-inline: 12px;
        inline-size: auto;
    }
}
</style>
