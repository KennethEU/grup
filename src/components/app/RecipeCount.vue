<script setup>
// "25 elever · 3 er væk i dag" i opskriftens bjælke, over både stamgrupperne
// og matrixgrupperne. Tallet over de fraværende er vejen til elevlisten.
import { computed } from 'vue';
import { reactiveState as state } from '../../js/modules/reactiveState.js';

const rows = computed(() => state.currentClass?.data || []);
const presentCount = computed(() => rows.value.filter(r => !r._excluded).length);
const absentCount = computed(() => rows.value.length - presentCount.value);

function goToStudents() { state.classViewTab = 'students'; }
</script>

<template>
    <span class="recipe__count">
        {{ presentCount }} {{ presentCount === 1 ? 'elev' : 'elever' }}<template v-if="absentCount"> ·
            <button type="button" class="recipe__textbtn recipe__textbtn--inline" @click="goToStudents">{{ absentCount }} er væk i dag</button>
        </template>
    </span>
</template>
