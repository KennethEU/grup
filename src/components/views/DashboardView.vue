<script setup>
import { ref } from 'vue';
import { Users, Lock, FlaskConical, ClipboardPaste, ArchiveRestore } from 'lucide-vue-next';
import { inspectBackup, restoreBackup } from '../../js/modules/backup.js';
import { reactiveState as state } from '../../js/modules/reactiveState.js';
import ConfirmModal from '../ConfirmModal.vue';

// mode: 'paste' (Indsæt tekst / Excel) eller 'drop' (Upload fil eller gendan backup).
function goToImport(mode = 'paste') {
    // Genvejene skal lande på fanen Importér, også hvis læreren sidst stod
    // på Eksportér.
    state.importViewTab = 'import';
    state.importModeRequest = mode;
    state.navView = 'import';
}

const loading = ref(false);
const askOverwrite = ref(false);

const TEST_DATA = [{
  filename: '2a-testdata.csv',
  name: '2.a (testdata)',
  columns: ['Navn', 'Køn', 'Fagligt niveau', 'Aktivitetsniveau'],
  data: [
    { Navn: 'Emma Hansen', Køn: 'P', 'Fagligt niveau': '8', Aktivitetsniveau: 'Høj' },
    { Navn: 'Oliver Nielsen', Køn: 'D', 'Fagligt niveau': '6', Aktivitetsniveau: 'Middel' },
    { Navn: 'Ida Pedersen', Køn: 'P', 'Fagligt niveau': '9', Aktivitetsniveau: 'Høj' },
    { Navn: 'Noah Andersen', Køn: 'D', 'Fagligt niveau': '4', Aktivitetsniveau: 'Lav' },
    { Navn: 'Freja Jensen', Køn: 'P', 'Fagligt niveau': '7', Aktivitetsniveau: 'Middel' },
    { Navn: 'William Larsen', Køn: 'D', 'Fagligt niveau': '5', Aktivitetsniveau: 'Middel' },
    { Navn: 'Alma Sørensen', Køn: 'P', 'Fagligt niveau': '6', Aktivitetsniveau: 'Høj' },
    { Navn: 'Lucas Rasmussen', Køn: 'D', 'Fagligt niveau': '8', Aktivitetsniveau: 'Middel' },
    { Navn: 'Clara Jørgensen', Køn: 'P', 'Fagligt niveau': '3', Aktivitetsniveau: 'Lav' },
    { Navn: 'Oscar Christensen', Køn: 'D', 'Fagligt niveau': '7', Aktivitetsniveau: 'Høj' },
    { Navn: 'Ella Thomsen', Køn: 'P', 'Fagligt niveau': '5', Aktivitetsniveau: 'Middel' },
    { Navn: 'Victor Madsen', Køn: 'D', 'Fagligt niveau': '9', Aktivitetsniveau: 'Høj' },
    { Navn: 'Nora Møller', Køn: 'P', 'Fagligt niveau': '4', Aktivitetsniveau: 'Lav' },
    { Navn: 'Emil Olsen', Køn: 'D', 'Fagligt niveau': '6', Aktivitetsniveau: 'Middel' },
    { Navn: 'Sofie Kjær', Køn: 'P', 'Fagligt niveau': '8', Aktivitetsniveau: 'Høj' },
    { Navn: 'Magnus Poulsen', Køn: 'D', 'Fagligt niveau': '3', Aktivitetsniveau: 'Lav' },
    { Navn: 'Laura Frederiksen', Køn: 'P', 'Fagligt niveau': '7', Aktivitetsniveau: 'Middel' },
    { Navn: 'Sebastian Holm', Køn: 'D', 'Fagligt niveau': '5', Aktivitetsniveau: 'Lav' },
    { Navn: 'Karla Eriksen', Køn: 'P', 'Fagligt niveau': '6', Aktivitetsniveau: 'Middel' },
    { Navn: 'Mathias Dahl', Køn: 'D', 'Fagligt niveau': '8', Aktivitetsniveau: 'Høj' },
    { Navn: 'Astrid Lund', Køn: 'P', 'Fagligt niveau': '4', Aktivitetsniveau: 'Middel' },
    { Navn: 'Frederik Bak', Køn: 'D', 'Fagligt niveau': '7', Aktivitetsniveau: 'Høj' },
    { Navn: 'Olivia Bruun', Køn: 'P', 'Fagligt niveau': '9', Aktivitetsniveau: 'Høj' },
    { Navn: 'Mikkel Nygaard', Køn: 'D', 'Fagligt niveau': '2', Aktivitetsniveau: 'Lav' },
    { Navn: 'Maja Krogh', Køn: 'P', 'Fagligt niveau': '5', Aktivitetsniveau: 'Lav' },
    { Navn: 'Rasmus Vestergaard', Køn: 'D', 'Fagligt niveau': '6', Aktivitetsniveau: 'Middel' },
    { Navn: 'Josefine Winther', Køn: 'P', 'Fagligt niveau': '7', Aktivitetsniveau: 'Middel' },
    { Navn: 'Tobias Munk', Køn: 'D', 'Fagligt niveau': '4', Aktivitetsniveau: 'Lav' }
  ],
  rules: [
    { type: 'distribute', column: 'Køn', value: '' },
    { type: 'distribute', column: 'Aktivitetsniveau', value: '' }
  ],
  id_column: 'Navn',
  separations: [],
  settings: { groupMode: 'size', groupTarget: 4, groupMod: '+' },
  matrixSettings: {},
  matrixRules: []
}];

// Knappen går gennem den samme gendannelses-vej som en backup, og den vej
// erstatter som udgangspunkt en klasse med samme filnavn. Findes testklassen
// allerede, ryddes dens grupper, emner, historik og gemte sessioner med i
// samme greb. Et andet klik ville altså rulle alt, hvad læreren havde bygget
// i den, tilbage til de 28 rækker herover. Import-vejen spørger i sådan et
// tilfælde, og det skal den her også.
async function loadTestData() {
  const inspected = await inspectBackup(TEST_DATA);
  if (!inspected.error && inspected.collisions?.length > 0) {
    askOverwrite.value = true;
    return;
  }
  writeTestData();
}

async function writeTestData() {
  askOverwrite.value = false;
  loading.value = true;
  try {
    const res = await restoreBackup(TEST_DATA);
    // En klasse, der ikke kunne skrives (fx fuld lagerplads), står i
    // res.failed, ikke i res.error. Så skal der hverken stå "Testklasse
    // oprettet" eller åbnes en klasse uden filnavn.
    const failedWrite = res.failed?.[0]?.error;
    if (res.error || !res.written) {
      window.notifyError?.("Testklassen kunne ikke oprettes: " + (res.error || failedWrite || 'ukendt fejl'));
    } else {
      window.notifySuccess?.(`Testklasse oprettet med ${TEST_DATA[0].data.length} elever!`);
      // Filnavnet med: skrives testklassen oven i en eksisterende, står den
      // ikke sidst i listen, og så ville appen åbne en anden klasse.
      document.dispatchEvent(new CustomEvent('classCreated', {
        detail: { filename: res.writtenFilenames?.at(-1) },
      }));
    }
  } catch (e) {
    window.notifyError?.("Kunne ikke oprette testdata: " + e.message);
  }
  loading.value = false;
}
</script>

<template>
  <div id="view-dashboard" class="content-view empty-state">
    <div class="icon"><Users :size="48" /></div>
    <h2>Velkommen</h2>
    <h3>Ingen klasse valgt</h3>
    <!-- Forsiden ses næsten kun af en lærer uden klasser (har hun klasser,
         åbnes den sidste af sig selv). Derfor kommer "opret" først; før stod
         der "Vælg en klasse i klassemenuen", som så var tom (331. gennemsyn). -->
    <p>
      Start med at oprette en klasse. Har du allerede klasser, finder du dem i klassemenuen øverst til højre.
    </p>
    <button class="import-shortcut-btn" @click="goToImport('paste')">
      <ClipboardPaste :size="15" />
      Indsæt klasseliste fra Excel / Sheets
    </button>
    <p class="import-hint">Kopiér cellerne i Excel eller Google Sheets og indsæt dem direkte. Det er den nemmeste måde at komme i gang.</p>
    <button class="test-data-btn" @click="loadTestData" :disabled="loading">
      <FlaskConical :size="16" />
      {{ loading ? 'Opretter...' : 'Prøv med testdata' }}
    </button>
    <!-- Forsiden er det første, læreren ser i en ny browser eller efter en
         rydning af browserdata. Det er netop dér, backup-filen skal bruges,
         så vejen til den står her og ikke kun under Import & backup. -->
    <button class="restore-link" @click="goToImport('drop')">
      <ArchiveRestore :size="15" />
      Har du en backup-fil? Gendan den her
    </button>
    <span class="privacy-badge"><Lock :size="14" style="margin-inline-end:6px; vertical-align:-2px;" /> Data gemmes kun lokalt i din browser</span>

    <ConfirmModal
      v-if="askOverwrite"
      title="Testklassen findes allerede"
      message="Der ligger allerede en testklasse. Laver du en ny, erstattes den. Det gælder også dens grupper, emner, historik og gemte sessioner."
      confirm-text="Erstat testklassen"
      cancel-text="Behold den"
      variant="danger"
      @confirm="writeTestData"
      @cancel="askOverwrite = false"
    />
  </div>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-block-size: 100%;
  text-align: center;
  color: var(--text-muted);
  padding-block: 40px;
  margin-block-start: -5%;
}

.icon {
  font-size: 4rem;
  margin-block-end: 12px;
  filter: drop-shadow(0 0 20px var(--primary-glow));
}

h2 {
  font-size: 2rem;
  color: var(--text-main);
  margin-block-end: 6px;
}

h3 {
  font-size: 1.5rem;
  color: var(--text-muted);
  font-weight: normal;
  margin-block-start: 0;
}

p {
  max-inline-size: 400px;
  line-height: 1.6;
  margin-block-start: 12px;
}

.import-shortcut-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-block-start: 24px;
  margin-block-end: 6px;
  padding: 10px 20px;
  background: var(--primary);
  color: var(--text-on-primary);
  border: none;
  border-radius: 10px;
  font-size: 0.95rem;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: opacity 0.2s, transform 0.15s;
}

.import-shortcut-btn:hover {
  opacity: 0.9;
  transform: translateY(-1px);
}

.import-hint {
  font-size: 0.82em;
  color: var(--text-muted);
  max-inline-size: 340px;
  margin-block: 0 18px;
  line-height: 1.4;
}

.test-data-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-block-start: 0;
  margin-block-end: 16px;
  padding: 10px 20px;
  background: var(--primary);
  color: var(--text-on-primary);
  border: none;
  border-radius: 10px;
  font-size: 0.95rem;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: opacity 0.2s, transform 0.15s;
}

.test-data-btn:hover {
  opacity: 0.9;
  transform: translateY(-1px);
}

.test-data-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none;
}

.restore-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-block: 0 18px;
  padding-block: 4px;
  padding-inline: 6px;
  background: none;
  border: none;
  color: var(--primary);
  font-size: 0.9rem;
  font-family: inherit;
  cursor: pointer;
}

.restore-link:hover {
  text-decoration: underline;
}

.privacy-badge {
  font-size: 0.9em;
  background: var(--bg-surface);
  border: 1px solid var(--border-medium);
  padding: 6px 12px;
  border-radius: 20px;
  backdrop-filter: blur(8px);
  color: var(--text-muted);
}
</style>
