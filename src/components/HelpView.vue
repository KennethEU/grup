
<script setup>
import { computed } from 'vue';
import PageLayout from './PageLayout.vue';
import { HelpCircle } from 'lucide-vue-next';
import { NEWS } from '../js/modules/news.js';

// Grupper har ingen versionsnumre. I stedet vises datoen på den nyeste
// nyhed. Den kan ikke blive gammel: hver eneste synlig
// ændring SKAL have en entry (se news.js), så listens top følger altid med
// af sig selv. Kan datoen mod forventning ikke læses, viser vi ingenting
// frem for at gætte.
const lastUpdated = computed(() => {
    const newest = NEWS[0] && NEWS[0].date;
    if (!newest) return '';
    const d = new Date(newest + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('da-DK', {
        day: 'numeric', month: 'long', year: 'numeric'
    });
});
</script>

<template>
  <PageLayout id="view-help" class="content-view">
    <div class="card">
        <h2 class="view-title"><HelpCircle :size="24" class="title-icon" /> Om grup.dk</h2>
        <p class="view-subtitle">
            Intelligent gruppedannelse direkte i din browser. Søsterværktøjerne ligger på <strong>dida.dk</strong>.
        </p>

      <h2 class="section-heading">Hvordan virker det?</h2>
      <p class="content-text">
          grup.dk danner grupperne med en <strong>gruppemotor i JavaScript</strong>, der kører direkte
          i din browser, på flere af computerens kerner ad gangen. Det betyder, at selvom programmet
          bruger avancerede algoritmer, sker al beregning lokalt hos dig.
      </p>
      <p class="content-text content-text--spaced"><strong>Dine data forlader aldrig din computer.</strong></p>

      <div class="credits-box">
          <h2 class="credits-box__title">Credits &amp; Licens</h2>
          <p class="content-text">
              Motoren, der danner grupperne, er grup.dk's egen. Den er skrevet i JavaScript og kører i din browser.
          </p>
          <p class="content-text">
              grup.dk er fri software under
              <a href="https://interoperable-europe.ec.europa.eu/collection/eupl/eupl-text-eupl-12" target="_blank" rel="noopener noreferrer"
                 class="content-link">Den Europæiske Unions Offentlige Licens (EUPL v. 1.2)</a>.
          </p>
          <p class="content-text">
              Tidligere udgaver (indtil november 2026) byggede på open-source projektet <strong>GroupEng</strong> af
              <a href="https://github.com/tdimiduk" target="_blank" rel="noopener noreferrer" class="content-link">Tom Dimiduk</a>, med tak til forfatteren.
          </p>
          <p class="ai-credit">
              Teknisk implementering er udført i samarbejde med AI-assistenten
              <strong>Claude</strong> (Anthropic).
          </p>

          <div class="repo-info">
              <p class="repo-info__line repo-info__line--last"><strong>Det tidligere projekt, GroupEng:</strong> <a
                      href="https://github.com/tdimiduk/groupeng" target="_blank" rel="noopener noreferrer"
                      class="content-link">github.com/tdimiduk/groupeng</a></p>
          </div>
      </div>

      <div v-if="lastUpdated" class="version-footer">
          Sidst opdateret {{ lastUpdated }}
      </div>
    </div>
  </PageLayout>
</template>

<style scoped>
/* Reglerne med #view-help kom fra infosidernes ark (app/screens/info-sider.css,
   væk 6/12 2026). Id'et giver dem (1,2,0), så de vinder over PageLayouts
   :deep-regler (0,2,0) og de scoped regler herunder, som før. */

/* Kortet forsvinder: ingen kasse, ingen skygge */
#view-help .card {
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
    padding: 8px 0 0;
    margin-block-end: 0;
}

/* Sidens titel */
#view-help .view-title {
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
}
#view-help .title-icon { color: var(--ink-3); }
#view-help .view-subtitle {
    font-size: 15px;
    line-height: 1.6;
    color: var(--ink-2);
    margin-block-end: 8px;
}

/* Afsnittenes overskrifter: mono-etiket med en kort blå streg foran, og en
   hårlinje over, så afsnittene skilles uden kasser */
#view-help .section-heading,
#view-help .credits-box__title {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-block: 32px 14px;
    padding-block: 24px 0;
    padding-inline: 0;
    border: 0;
    border-block-start: 1px solid var(--rule);
    font: 500 10.5px var(--mono, 'JetBrains Mono', ui-monospace, Menlo, monospace);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-3);
}
#view-help .section-heading::before,
#view-help .credits-box__title::before {
    content: "";
    flex: none;
    inline-size: 20px;
    block-size: 1px;
    background: var(--primary);
}

/* Brødtekst */
#view-help .content-text { color: var(--ink-2); }
#view-help .content-link { color: var(--primary); }

/* "Credits & Licens" er et afsnit, ikke en kasse med blå kant */
#view-help .credits-box {
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    margin-block-end: 0;
}
#view-help .repo-info {
    background: transparent;
    border: 0;
    border-block-start: 1px solid var(--rule);
    border-radius: 0;
    padding: 14px 0 0;
}
#view-help .version-footer {
    text-align: start;
    font: 500 11px var(--mono, 'JetBrains Mono', ui-monospace, Menlo, monospace);
    letter-spacing: 0.04em;
    color: var(--ink-3);
    border-block-start: 1px solid var(--rule);
}

.content-text--spaced {
    margin-block-end: 30px;
}

.ai-credit {
    margin-block-start: 15px;
    font-style: italic;
    color: var(--text-muted);
    font-size: 0.95em;
}

.repo-info {
    margin-block-start: 20px;
    font-size: 0.9em;
    color: var(--text-main);
}
.repo-info__line { margin: 0 0 5px 0; }
.repo-info__line--last { margin: 0; }

.version-footer {
    margin-block-start: 30px;
    padding-block-start: 20px;
}
</style>
