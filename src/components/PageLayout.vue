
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

/* Sidens titel, undertitel, links og kort: ens på Hjælp, guiden og GDPR.
   Til 7/12 2026 stod værdierne her og en gang til i hver af de tre sider som
   #view-…-regler, der skrev dem over. Nu står de kun her (248. gennemsyn). */
:deep(.view-title) {
    margin-block-start: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
}
:deep(.title-icon) {
    vertical-align: -4px;
    color: var(--ink-3);
}

:deep(.view-subtitle) {
    font-size: 15px;
    line-height: 1.6;
    color: var(--ink-2);
    margin-block-end: 8px;
}

:deep(.content-link) {
    color: var(--primary);
    text-decoration: none;
    font-weight: 500;
}
:deep(.content-link:hover) { text-decoration: underline; }

/* Kortet forsvinder: ingen kasse, ingen skygge. Reglen skal stå her, fordi
   style.css giver .card en kasse med kant og skygge. */
:deep(.card) {
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
    padding: 8px 0 0;
    margin-block-end: 0;
}
</style>
