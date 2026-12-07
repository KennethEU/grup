<script setup>
// Nyheder: de nye funktioner i grup.dk, skrevet til læreren.
// Vises i en native <dialog>, der åbnes med Sparkles-knappen i AppTopbar.
//
// Kun nye funktioner står her (Kenneth 7/12 2026); rettelser får ingen
// entry. Skriv pædagogisk, uden tekniske udtryk ("modal", "view",
// "regenerering", komponentnavne).
//
// SELVE LISTEN bor i js/modules/news.js, ikke her. "Om Grupper" læser den
// samme liste for at vise, hvornår programmet sidst blev opdateret.
//
// Se fulde retningslinjer i docs/grupper.md → "Nyheder-dialog", inkl.
// forbudte ord, tilladte alternativer, og hvornår der IKKE skal laves entry
// (refactors, build-fixes, tests).

import { ref, watch, onMounted, onUnmounted } from 'vue';
import { X, Sparkles } from 'lucide-vue-next';
import { NEWS } from '../js/modules/news.js';
import { OLD_NEWS_FILTER_KEY } from '../js/modules/storageKeys.js';

const props = defineProps({
    open: { type: Boolean, default: false }
});
const emit = defineEmits(['close']);

const dialogRef = ref(null);

// Teksten delt i ændringer: én pr. linje, uden tomme linjer og uden en
// tankestreg foran (nogle nyheder skriver den selv).
function bodyLines(entry) {
    return String(entry.body || '').split('\n')
        .map(line => line.replace(/^\s*[–-]\s+/, '').trim())
        .filter(Boolean);
}

function close() {
    emit('close');
}

watch(() => props.open, (val) => {
    if (!dialogRef.value) return;
    if (val && !dialogRef.value.open) {
        dialogRef.value.showModal();
    } else if (!val && dialogRef.value.open) {
        dialogRef.value.close();
    }
});

function onDialogClose() {
    if (props.open) emit('close');
}

// Et tryk, der starter inde i teksten (man markerer en nyhed) og slippes uden for
// vinduet, rammer også <dialog>-elementet som "klik". Derfor huskes, hvor
// knappen blev trykket NED. Kun tryk, der både startede og sluttede på
// baggrunden lukker (samme regel som i useModalFocus).
let pressedOnBackdrop = false;
function onBackdropMousedown(e) {
    pressedOnBackdrop = e.target === dialogRef.value;
}
function onBackdropClick(e) {
    if (e.target === dialogRef.value && pressedOnBackdrop) close();
}

const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni',
                'juli', 'august', 'september', 'oktober', 'november', 'december'];
function formatDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return `${d}. ${MONTHS[m - 1]} ${y}`;
}

function onKeydown(e) {
    if (e.key === 'Escape' && props.open) close();
}

onMounted(() => {
    document.addEventListener('keydown', onKeydown);
    // Filteret "Alt / Kun nye funktioner" er væk (7/12 2026). Slet det gamle
    // valg, så der ikke ligger noget i lageret, som privatlivssiden ikke nævner.
    try { localStorage.removeItem(OLD_NEWS_FILTER_KEY); } catch { /* lageret er slået fra */ }
});
onUnmounted(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
    <dialog ref="dialogRef" class="news-dialog" aria-labelledby="dlg-news" @close="onDialogClose"
            @mousedown="onBackdropMousedown" @click="onBackdropClick">
        <div class="news-content" @click.stop>
            <header class="news-header">
                <h2 id="dlg-news"><Sparkles :size="20" class="title-icon" /> Nyheder</h2>
                <button class="close-btn" @click="close" aria-label="Luk"><X :size="18" /></button>
            </header>
            <p class="news-intro">
                Her kan du se, hvad du kan i grup.dk, som du ikke kunne før.
                Nyeste øverst.
            </p>
            <ol class="news-list">
                <li v-for="entry in NEWS" :key="entry.date + entry.title" class="news-entry">
                    <div class="news-meta">
                        <span class="news-date">{{ formatDate(entry.date) }}</span>
                    </div>
                    <h3>{{ entry.title }}</h3>
                    <!-- En nyhed med flere afsnit (\n i teksten) vises som punkter
                         med luft imellem. -->
                    <ul v-if="bodyLines(entry).length > 1" class="news-items">
                        <li v-for="(line, i) in bodyLines(entry)" :key="i">{{ line }}</li>
                    </ul>
                    <p v-else>{{ entry.body }}</p>
                </li>
            </ol>
        </div>
    </dialog>
</template>

<style scoped>
/* Farver, skrift, luft og knappernes udseende står i app.css og
   vinduernes ark (app/screens/vinduer.css), som vinder over de scoped regler.
   Her står kun opbygningen. */
.news-dialog {
    border: none;
    background: transparent;
    padding: 0;
    max-inline-size: min(640px, 92vw);
    max-block-size: 85vh;
    margin: auto;
}

.news-content {
    display: flex;
    flex-direction: column;
    max-block-size: 85vh;
    overflow: hidden;
}

.news-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
}
.news-header h2 {
    margin: 0;
    display: inline-flex;
    align-items: center;
}
.title-icon {
    color: var(--primary);
}

.news-intro {
    margin: 0;
}

.news-list {
    list-style: none;
    margin: 0;
    overflow-y: auto;
}

.news-entry {
    padding: 14px 0;
}

.news-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-block-end: 6px;
}
.news-entry h3 {
    margin: 0 0 4px;
}
.news-entry p {
    margin: 0;
    line-height: 1.55;
}
/* En nyhed med flere afsnit: ét afsnit pr. punkt (bodyLines). */
.news-items {
    margin: 0;
    padding-inline-start: 18px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    line-height: 1.55;
}
.news-items li { padding-inline-start: 2px; }
</style>
