<script setup>
// Banneret i en fane, hvor klassen er åben i en anden fane, som har låsen
// (classLock.js, fund 2.1). Her kan klassen kun ses. "Arbejd her i stedet"
// beder den anden fane om at gemme og give slip og henter så klassen igen.
import { ref } from 'vue';
import { Lock } from 'lucide-vue-next';
import { reactiveState as state } from '../../js/modules/reactiveState.js';
import { workHere } from '../../js/modules/classLock.js';
import { notifyForeign } from '../../js/modules/storage.js';

const busy = ref(false);

async function onWorkHere() {
    if (busy.value) return;
    busy.value = true;
    try {
        // Den anden fane beholder klassen, når den har noget, der ikke kunne
        // gemmes. Tog denne fane klassen, var det tabt. Beskeden fjernes, når
        // klassen er hentet hertil (forgetForeignNotices).
        const cls = state.currentClass;
        if (await workHere() === 'unsaved') {
            notifyForeign(cls.filename, `Den anden fane har ændringer i "${cls.name}", der ikke kunne gemmes, fordi browserens lagerplads er fuld. `
                + 'De går tabt, hvis du arbejder videre her. '
                + 'Gå til den anden fane, og slet gamle sessioner i Historik-fanen eller klasser, du ikke bruger længere. '
                + 'Har du ikke brug for ændringerne, så luk den anden fane.');
        }
    } finally {
        busy.value = false;
    }
}
</script>

<template>
    <div class="readonly-banner" role="status">
        <Lock :size="16" aria-hidden="true" />
        <span class="readonly-banner__text">
            {{ state.currentClass?.name || 'Klassen' }} er åben i en anden fane. Her kan du kun se den, så intet bliver skrevet over.
        </span>
        <button type="button" class="readonly-banner__btn" :disabled="busy" @click="onWorkHere">
            {{ busy ? 'Henter klassen …' : 'Arbejd her i stedet' }}
        </button>
    </div>
</template>

<style>
.readonly-banner {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-block: 8px;
    padding-inline: 16px;
    background: var(--primary-bg-light);
    border-block-end: 1px solid var(--primary-border);
    color: var(--ink);
    font-size: 14px;
}
.readonly-banner__text { flex: 1; }
.readonly-banner__btn {
    padding-block: 6px;
    padding-inline: 12px;
    border: 1px solid var(--primary-border);
    border-radius: 6px;
    background: var(--primary);
    color: oklch(1 0 0);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
}
.readonly-banner__btn:disabled { opacity: 0.6; cursor: default; }
/* Siden bagved kan ses og rulles, men ikke rettes: App.vue stopper klik,
   taster og træk i indholdet (blockEvent). */
.main-content.is-readonly { cursor: default; }
.main-content.is-readonly :is(input, textarea, select, button, [contenteditable="true"], [draggable="true"]) {
    cursor: default;
}
</style>
