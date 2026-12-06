
<template>
  <div class="page-container">
    <slot></slot>
  </div>
</template>

<style scoped>
.page-container {
  padding: 24px;
  /* Samme bredde på alle infosider, og den samme 960 px som Historik og
     Import & backup. Polstringen ligger uden for (content-box), så det er
     selve tekstbredden. */
  max-inline-size: 960px;
  margin-inline: auto;
  line-height: 1.6;
}

/* Fælles stil for infosiderne, så de ligner hinanden */
:deep(h1) {
  text-align: center;
  margin-block-end: 30px;
  color: var(--text-main);
}

:deep(h2) {
  color: var(--text-main);
  margin-block-start: 0;
}

:deep(p) {
  color: var(--text-muted);
}

/* Sidens titel, undertitel og links: ens på Hjælp, guiden og GDPR. */
:deep(.view-title) {
    margin-block-start: 0;
    color: var(--text-heading);
    display: flex;
    align-items: center;
    gap: 8px;
}
:deep(.title-icon) { vertical-align: -4px; }

:deep(.view-subtitle) {
    font-size: 1.1em;
    color: var(--text-muted);
    margin-block-end: 30px;
}

:deep(.content-link) {
    color: var(--text-link);
    text-decoration: none;
    font-weight: 500;
}
:deep(.content-link:hover) { text-decoration: underline; }

:deep(.card) {
  background: var(--bg-surface);
  border: 1px solid var(--border-medium);
  border-radius: 8px;
  padding: 30px;
  margin-block-end: 30px;
  /* Skyggen SKAL komme fra tokenet, ikke fra en fast værdi, så kortene her
     har samme skygge som alle andre kort. */
  box-shadow: var(--shadow-card);
}
</style>
