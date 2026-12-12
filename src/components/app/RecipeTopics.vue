<script setup>
// Emne-linjen i opskriften: "Grupperne får [Liberalisme, Konservatisme og
// Socialisme] som emner." Ordet åbner en lille menu som opskriftens andre ord,
// hvor emnerne tilføjes og fjernes. Selve ændringerne sker i topicActions.js.
import { computed, ref, watch, nextTick, onUnmounted } from 'vue';
import { X } from 'lucide-vue-next';
import { reactiveState as state } from '../../js/modules/reactiveState.js';
import { namesText } from '../../js/modules/recipe.js';
import { eqTopic, splitTopicList } from '../../js/modules/topics.js';
import { ensureTopicsArray, addClassTopic, removeClassTopic, clearClassTopics } from '../../js/modules/topicActions.js';
import RecipeToken from './RecipeToken.vue';

const topics = computed(() => (Array.isArray(state.currentClass?.topics) ? state.currentClass.topics : []));
watch(() => state.currentClass, ensureTopicsArray, { immediate: true });

// Ordet i sætningen: højst tre emner ved navn, ellers "… og 4 til".
const SHOWN = 3;
const tokenText = computed(() => {
    const list = topics.value;
    if (!list.length) return 'ingen emner';
    if (list.length <= SHOWN) return namesText(list);
    return `${list.slice(0, SHOWN - 1).join(', ')} og ${list.length - SHOWN + 1} til`;
});

const input = ref(null);
const newTopic = ref('');
// Emnet, der allerede står på listen, når læreren prøver at tilføje det igen
// ("eu", når "EU" står der). Det siges, så det ikke ser ud, som om emnet blev
// tilføjet.
const duplicate = ref('');
// Kvitteringen efter en indsat liste ("4 emner tilføjet …").
const pasteNote = ref('');
watch(newTopic, () => { duplicate.value = ''; pasteNote.value = ''; });
// Menuen lukker: feltet forsvinder, og beskederne hører til den gang. Ellers
// står "4 emner tilføjet" der stadig, næste gang menuen åbnes.
watch(input, (el) => { if (!el) { duplicate.value = ''; pasteNote.value = ''; } });
function add() {
    const text = newTopic.value.trim();
    if (!addClassTopic(text)) {
        // Samme sammenligning som addClassTopic (eqTopic: store/små bogstaver og NFC).
        const same = topics.value.find(t => eqTopic(t, text));
        if (same !== undefined) {
            duplicate.value = String(same);
            input.value?.focus();
            return;
        }
    }
    newTopic.value = '';
    input.value?.focus();
}

// En indsat liste med ét emne pr. linje (fra et dokument, Excel eller
// Lectio) bliver til ét emne pr. linje (forslag 306, Kenneths valg 11/12
// 2026). Uden dette blev hele listen ét langt emne, skåret af ved 60 tegn.
// Kun når der er mindst to linjer med tekst; ét emne indsættes som før.
// Opdelingen står i splitTopicList (topics.js): tabulator tæller som
// linjeskift, og Words "•<tab>" og "1.<tab>" foran et punkt fjernes, men
// ikke "2. verdenskrig". Dubletter springes over som ved Tilføj.
const MAX_TOPIC = 60;
function onPaste(e) {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const lines = splitTopicList(text);
    if (lines.length < 2) return;
    e.preventDefault();
    let added = 0;
    let skipped = 0;
    let shortened = 0;
    for (const line of lines) {
        if (line.length > MAX_TOPIC) shortened++;
        if (addClassTopic(line.slice(0, MAX_TOPIC).trim())) added++;
        else skipped++;
    }
    // Feltets egen tekst bliver stående: et halvt skrevet emne er lærerens,
    // og at tømme feltet ville få watcheren ovenfor til at fjerne
    // kvitteringen, lige efter den er sat (345. gennemsyn).
    duplicate.value = '';
    pasteNote.value = `${added} ${added === 1 ? 'emne' : 'emner'} tilføjet`
        + (skipped ? `, ${skipped} stod der allerede.` : '.')
        // Feltet tager højst 60 tegn; et længere emne skæres af og siges.
        + (shortened ? ` ${shortened === 1 ? 'Ét emne er' : `${shortened} emner er`} skåret af ved ${MAX_TOPIC} tegn.` : '');
}

// Krydset forsvinder med emnet, og fokus ville falde ud af menuen. Derfor får
// næste emnes kryds fokus, det forrige, hvis det var det sidste, og feltet,
// når der ikke er flere.
async function remove(i) {
    const pop = input.value?.closest('.rtok__pop');
    removeClassTopic(i);
    await nextTick();
    const xs = pop ? [...pop.querySelectorAll('.recipe-topics__x')] : [];
    (xs[Math.min(i, xs.length - 1)] || input.value)?.focus();
}

// "Fjern alle" kræver to klik: det fjerner også emnerne fra grupperne.
const confirming = ref(false);
let timer = null;
function clearAll() {
    if (!confirming.value) {
        confirming.value = true;
        clearTimeout(timer);
        timer = setTimeout(() => { confirming.value = false; }, 3500);
        return;
    }
    clearTimeout(timer);
    confirming.value = false;
    clearClassTopics();
    // Knappen forsvinder med emnerne; fokus til feltet i stedet for siden
    input.value?.focus();
}
onUnmounted(() => clearTimeout(timer));
</script>

<template>
    Grupperne får
    <RecipeToken :text="tokenText" label="Emner">
        <span class="recipe-pop-kicker">Emner</span>
        <form class="recipe-topics__add" @submit.prevent="add">
            <input ref="input" v-model="newTopic" type="text" class="recipe-topics__input"
                   placeholder="Skriv et emne" aria-label="Nyt emne" maxlength="60"
                   title="Du kan også sætte en liste ind med ét emne pr. linje" @paste="onPaste">
            <button type="submit" class="recipe-topics__addbtn" :disabled="!newTopic.trim()">Tilføj</button>
        </form>
        <span v-if="duplicate" class="recipe-pop-note" role="status">"{{ duplicate }}" står der allerede.</span>
        <span v-else-if="pasteNote" class="recipe-pop-note" role="status">{{ pasteNote }}</span>
        <span v-for="(t, i) in topics" :key="t" class="recipe-topics__row">
            <span class="recipe-topics__name">{{ t }}</span>
            <button type="button" class="recipe-topics__x" :aria-label="`Fjern ${t}`" :title="`Fjern ${t}`" @click="remove(i)"><X :size="14" /></button>
        </span>
        <span v-if="!topics.length" class="recipe-pop-note">Emnerne fordeles på grupperne, når de dannes.</span>
        <button v-else-if="topics.length > 1" type="button" class="recipe-topics__clear" @click="clearAll">
            {{ confirming ? 'Klik igen for at fjerne alle' : 'Fjern alle' }}
        </button>
    </RecipeToken>
    <template v-if="topics.length"> som {{ topics.length === 1 ? 'emne' : 'emner' }}.</template><span v-else class="recipe__punct">.</span>
</template>
