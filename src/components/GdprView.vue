
<script setup>
import PageLayout from './PageLayout.vue';
import { ShieldCheck, CheckCircle, CloudOff, FolderOpen, Globe, FileText } from 'lucide-vue-next';
import { UI_NAMES } from '../js/modules/page.js';
</script>

<template>
  <PageLayout id="view-gdpr" class="content-view">
    <div class="card">
        <h2 class="view-title"><ShieldCheck :size="22" class="title-icon" />GDPR &amp; datasikkerhed</h2>
        <p class="view-subtitle">
            Det korte svar: <strong>Elevernes oplysninger forlader aldrig din computer.</strong>
        </p>
        <!-- Privatlivspolitikken står øverst her, bag skjoldet "Privatliv & GDPR"
             i topbjælken. Relativ, så den peger på grup.dk/privatliv.html. -->
        <p class="content-text">
            <!-- Afstanden står i stilen: Vue fjerner mellemrummet mellem ikonet og
                 linket, når de står på hver sin linje -->
            <FileText :size="15" style="vertical-align:-2px; margin-inline-end:4px;" />
            <a href="privatliv.html" target="_blank" rel="noopener noreferrer"
                class="content-link">Læs privatlivspolitikken for grup.dk</a>
            (åbner i en ny fane).
        </p>

        <div class="feature-grid">
            <div class="feature-box feature-box--green">
                <h3 class="feature-box__title feature-box__title--green">
                    <CheckCircle :size="18" class="feature-icon" />Lokalt lager
                </h3>
                <p class="feature-box__text">Alle elever, klasser og indstillinger gemmes i din browsers <strong>"Local
                        Storage"</strong>. Det er en hukommelse, der kun findes i din browser på denne enhed.
                    Pladsen er omkring 5 MB.</p>
            </div>
            <div class="feature-box feature-box--blue">
                <h3 class="feature-box__title feature-box__title--blue">
                    <CloudOff :size="18" class="feature-icon" />Ingen cloud
                </h3>
                <p class="feature-box__text">Der er ingen server, database eller "sky", der modtager dine data. Selv når du trykker
                    "{{ UI_NAMES.generate }}", sker hele beregningen på din egen processor.</p>
            </div>
        </div>

        <h3 class="section-heading">Intet hentes udefra</h3>
        <p class="content-text">
            <Globe :size="15" style="vertical-align:-2px;" /> Din browser kontakter <strong>ingen andre end
            grup.dk</strong>, når du bruger programmet. Skrifttyper, kode, ikoner og selve gruppemotoren ligger
            her. Motoren er skrevet i JavaScript og kører i din browser. Det betyder også, at værktøjet virker på
            en skole, der blokerer eksterne CDN'er. Det står også i
            <!-- Relativ, så den peger på grup.dk/privatliv.html. -->
            <a href="privatliv.html" target="_blank" rel="noopener noreferrer"
                class="content-link">privatlivspolitikken</a>.
        </p>

        <h3 class="section-heading">Hvornår slettes data?</h3>
        <ul class="content-list">
            <li><strong>Af sig selv:</strong> Gemte sessioner i Historik ryddes automatisk. Der beholdes højst
                50 pr. klasse, og ingen ældre end 90 dage. Selve klasserne og eleverne slettes <em>aldrig</em>
                automatisk.</li>
            <li><strong>Hvis du sletter browser-data:</strong> Rydder du historik/cache (webstedsdata) for grup.dk,
                forsvinder dataene.</li>
            <li><strong>Hvis du bruger "Privat/Inkognito":</strong> Dataene slettes, så snart du lukker
                vinduet. Nogle browsere afviser endda at gemme overhovedet i et privat vindue, og så er arbejdet
                væk allerede ved næste genindlæsning. Brug ikke et privat vindue til noget, du vil beholde.</li>
            <li><strong>Manuelt:</strong> Du kan slette klasser enkeltvis i klassevælgeren øverst.</li>
        </ul>

        <h3 class="section-heading">Backup &amp; sikkerhed</h3>
        <p class="content-text">Da data kun ligger her, har vi ingen kopi, hvis din computer går i stykker.
            Brug knappen <strong>"<FolderOpen :size="14" style="vertical-align:-2px;" /> Import &amp; backup"</strong> i topmenuen og vælg "Eksportér" for at downloade en
            backup-fil til din computer, som du kan gemme sikkert (fx på skolens drev).</p>
        <p class="content-text">Backup-filen er <strong>almindelig, ulåst tekst</strong> og indeholder elevernes
            navne og alle de kolonner, du har importeret. Den skal behandles som en klasseliste i et Excel-ark:
            gem den på skolens drev, ikke på en fælles usb-nøgle eller i en tilfældig delt mappe.</p>

        <p class="legal-note">
            Juridisk note: Da data opbevares lokalt på dit udstyr, fungerer dette værktøj ligesom et
            Excel-ark eller Word-dokument. Du er selv dataansvarlig for de oplysninger, du indtaster.
        </p>
    </div>
  </PageLayout>
</template>

<style scoped>
/* Reglerne med #view-gdpr kom fra infosidernes ark (app/screens/info-sider.css,
   væk 6/12 2026). Id'et giver dem (1,2,0), så de vinder over PageLayouts
   :deep-regler (0,2,0), temaets .feature-box--green (0,2,1) og de scoped
   regler herunder, som før. */

/* Kortet forsvinder: ingen kasse, ingen skygge */
#view-gdpr .card {
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
    padding: 8px 0 0;
    margin-block-end: 0;
}

/* Sidens titel */
#view-gdpr .view-title {
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
}
#view-gdpr .title-icon { color: var(--ink-3); }
#view-gdpr .view-subtitle {
    font-size: 15px;
    line-height: 1.6;
    color: var(--ink-2);
    margin-block-end: 8px;
}

/* Afsnittenes overskrifter: mono-etiket med en kort blå streg foran, og en
   hårlinje over, så afsnittene skilles uden kasser */
#view-gdpr .section-heading {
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
#view-gdpr .section-heading::before {
    content: "";
    flex: none;
    inline-size: 20px;
    block-size: 1px;
    background: var(--primary);
}

/* Brødtekst */
#view-gdpr .content-text,
#view-gdpr .content-list { color: var(--ink-2); }
#view-gdpr .content-link { color: var(--primary); }

/* De to bokse ("Lokalt lager", "Ingen cloud") er to afsnit side om side */
#view-gdpr .feature-box {
    background: transparent;
    border: 0;
    border-block-start: 1px solid var(--rule);
    border-radius: 0;
    padding: 16px 0 0;
}
#view-gdpr .feature-box__title { color: var(--ink); }
#view-gdpr .feature-icon { color: var(--ink-3); }
#view-gdpr .feature-box__text { color: var(--ink-2); }
#view-gdpr .legal-note { border-block-start: 1px solid var(--rule); }
#view-gdpr .feature-grid { margin-block: 24px 8px; gap: 32px; }

.feature-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
}
@media (max-width: 600px) {
    .feature-grid { grid-template-columns: 1fr; }
}

.feature-box__title {
    margin-block-start: 0;
    display: flex;
    align-items: center;
    gap: 6px;
}
.feature-icon { flex-shrink: 0; }

.feature-box__text {
    margin: 0;
    font-size: 0.95em;
}

.content-list {
    margin-block-end: 20px;
    padding-inline-start: 20px;
}
.content-list li { margin-block-end: 6px; }

.legal-note {
    margin-block-start: 30px;
    padding-block-start: 20px;
    font-style: italic;
    color: var(--text-muted);
    font-size: 0.9em;
}
</style>
