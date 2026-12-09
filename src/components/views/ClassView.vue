<script setup>
import { computed, defineAsyncComponent, watch } from 'vue';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { syncDisplayColumn } from '../../js/modules/classActions.js';
import StudentsTab from './StudentsTab.vue';
import HistoryTab from './HistoryTab.vue';

// Grupper-fanen: opskriften og gruppekortene. Hentes først, når fanen åbnes.
const GroupsView = defineAsyncComponent(() => import('../app/GroupsTab.vue'));

// Den valgte fane. Fanebladene tegnes af AppTopbar (`currentTabs`), ikke her.
const activeTab = computed({
    get: () => reactiveState.classViewTab,
    set: (v) => { reactiveState.classViewTab = v; }
});

// Vis-kolonnen (hvad der står på gruppekortene) sættes, når klassen skifter.
// Identiteten (_rowId) er ikke lærerens valg og ligger fast i
// reactiveState.idColumn. Denne watch udløses kun, når currentClass-
// *referencen* udskiftes, altså ved en ægte indlæsning eller et skift af
// klasse. Så overskriver den ikke et valg midt i sessionen.
// Selve valget står i `syncDisplayColumn()` (classActions.js), fordi
// indlæsningen også skal sætte det. ClassView findes kun, mens læreren
// står i klassen.
watch(() => reactiveState.currentClass, syncDisplayColumn, { immediate: true });

</script>

<template>
    <!-- content-view--flush: elevlisten går helt ned til vinduets bund
         (style.css). En klasse, ikke `:has()`, som Firefox 115 ikke kender. -->
    <div id="view-class" class="content-view"
         :class="{ 'content-view--flush': reactiveState.currentClass && activeTab === 'students' }">
        <div v-if="reactiveState.currentClass">
            <!-- Fanernes indhold, med overgang -->
            <div class="tab-content-wrapper" style="position: relative;">
                    <!-- id-column er identiteten (_rowId, konstant). display-column
                         er lærerens valg af, hvad der skal vises. -->
                    <StudentsTab
                        v-if="activeTab === 'students'"
                        key="students"
                        :id-column="reactiveState.idColumn"
                    />

                    <component :is="GroupsView"
                        v-else-if="activeTab === 'groups'"
                        key="groups"
                        :id-column="reactiveState.idColumn"
                    />

                    <HistoryTab
                        v-else-if="activeTab === 'history'"
                        key="history"
                    />
            </div>
        </div>
        <div v-else style="padding:60px 20px; text-align:center; color: var(--text-muted);">
            <!-- Bog-ikon i Lucide-stil (inline SVG, ingen emoji) -->
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-block-end:12px;">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
            </svg>
            <p style="font-size:16px; font-weight:600; color: var(--text-heading); margin:0 0 8px;">Ingen klasse valgt</p>
            <p style="font-size:13px; margin:0;">Vælg en klasse i klassemenuen øverst til højre, eller opret en ny med <strong>+</strong> i menuen.</p>
        </div>
    </div>
</template>


