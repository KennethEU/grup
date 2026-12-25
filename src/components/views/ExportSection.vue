<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import * as api from '../../js/modules/api.js';
import { exportClasses } from '../../js/modules/backup.js';
import { CLASS_GONE } from '../../js/modules/classStore.js';
import { CLASSES_KEY } from '../../js/modules/storageKeys.js';
import { isInternalField, migrateRefsToRowIds, columnsOfRows } from '../../js/modules/students.js';
import { cellForExcel } from '../../js/modules/cells.js';
import { groupDisplayName } from '../../js/modules/groups.js';
import { isTopicPlaceholder } from '../../js/modules/groupTopic.js';
import { clipLongCells, CLIPPED_REASON } from '../../js/modules/excelLimit.js';
import { todayStamp, safeFileName } from '../../js/modules/utils.js';
import { isChunkLoadError, reportPartUnavailable, EXCEL_UNAVAILABLE_MESSAGE } from '../../js/modules/newBuild.js';
import { retryFailedSave } from '../../js/modules/classActions.js';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { Package, FileSpreadsheet } from 'lucide-vue-next';

// --- Tilstand ---
const classes = ref([]);

// Samme sortering som klassemenuen i topbaren, så 2.b står samme sted i
// begge lister.
const classCollator = new Intl.Collator('da', { numeric: true });
const sortedClasses = computed(() =>
    [...classes.value].sort((a, b) => classCollator.compare(a.name || '', b.name || '')));
// Alle klasser er valgt fra start, så en backup af det hele er ét klik
// (Kenneths ja til (249), 6/12 2026). Backuppen er den eneste kopi, så "alt"
// er det sikre valg. Læreren fjerner selv flueben for at undlade en klasse.
const selectedFilenames = ref(new Set());
// Klasser, listen har vist før. En klasse, der kommer til senere (oprettet i
// en anden fane), er også valgt. En klasse, læreren har fravalgt, bliver ved
// med at være fravalgt, når listen hentes igen.
let seenFilenames = new Set();
const isLoading = ref(false);

// Har læreren appen åben i en anden fane og sletter eller opretter en klasse
// dér, følger listen her med. Før stod en slettet klasse tilbage med sit
// flueben, og "Vælg alle" valgte den igen, så hver backup fejlede, til
// læreren forlod siden. classStore's egen lytter har allerede ryddet sin
// cache (den blev sat på først), så listen, der hentes her, er den friske.
function onForeignClassesChange(e) {
    // e.key er null, når den anden fane har kaldt localStorage.clear().
    if (e.key && e.key !== CLASSES_KEY) return;
    loadClassList();
}

onMounted(() => {
    loadClassList();
    window.addEventListener('storage', onForeignClassesChange);
    // Slettet eller omdøbt i klassemenuen i denne fane: browseren sender kun
    // `storage` til de ANDRE faner. Uden dette stod en slettet klasse tilbage
    // med sit flueben, og næste backup fejlede (631. gennemsyn).
    document.addEventListener('classListChanged', loadClassList);
});

// Sektionen tages af og på ved hvert skift mellem Importér og Eksportér
// (v-if), så lytteren skal af igen.
onUnmounted(() => {
    window.removeEventListener('storage', onForeignClassesChange);
    document.removeEventListener('classListChanged', loadClassList);
});

async function loadClassList() {
    try {
        const result = await api.fetchClasses();
        // { error } må ikke blive "listen": sortedClasses kan ikke sprede et objekt.
        if (!Array.isArray(result)) {
            window.notifyError?.('Klasserne kunne ikke læses. Prøv at genindlæse siden. ' + (result?.error || ''));
            return false;
        }
        classes.value = result;
        // En valgt klasse, der ikke findes længere, må ikke blive stående i
        // valget. Ellers tæller "Vælg klasser (N)" forkert, og den næste
        // backup fejler på den igen.
        const present = new Set(result.map(c => c.filename));
        const kept = [...selectedFilenames.value].filter(f => present.has(f));
        const added = result.map(c => c.filename).filter(f => !seenFilenames.has(f));
        seenFilenames = present;
        if (kept.length !== selectedFilenames.value.size || added.length) selectedFilenames.value = new Set([...kept, ...added]);
        return true;
    } catch (e) {
        console.error('Failed to load class list', e);
        return false;
    }
}

// --- Valg af klasser ---

function toggleSelection(filename) {
    if (selectedFilenames.value.has(filename)) {
        selectedFilenames.value.delete(filename);
    } else {
        selectedFilenames.value.add(filename);
    }
    // Giv Vue et nyt sæt, så afkrydsningerne opdateres.
    selectedFilenames.value = new Set(selectedFilenames.value);
}

function toggleAll() {
    if (selectedFilenames.value.size === classes.value.length) {
        selectedFilenames.value = new Set();
    } else {
        selectedFilenames.value = new Set(classes.value.map(c => c.filename));
    }
}

const allSelected = () => classes.value.length > 0 && selectedFilenames.value.size === classes.value.length;

// --- Eksport ---

// todayStamp() og safeFileName() bor i utils.js, fordi Del-menuens Excel-filer
// skal have samme dato-stempel og samme filnavne-regel.

/**
 * Gør klassenavnet til et lovligt filnavn, og hold det unikt inden for zip'en.
 *
 * To klasser, der kun adskiller sig ved et tegn, der bliver renset væk ("3/a"
 * og "3:a" bliver begge til "3_a"), ville ellers få samme navn i zip'en, og
 * den ene klasse ville lydløst mangle i backuppen.
 */
function uniqueZipName(rawName, taken) {
    const base = safeFileName(rawName);
    let name = base;
    let n = 2;
    while (taken.has(name.toLowerCase())) name = `${base} (${n++})`;
    taken.add(name.toLowerCase());
    return name;
}

/**
 * Et kolonnenavn, der ikke findes i arket i forvejen.
 *
 * Har klassen sin egen kolonne, der hedder det samme, ville vi ellers
 * overskrive lærerens data med vores egen. Navnet reserveres i `taken`, så to
 * tilføjede kolonner heller ikke kan kollidere med hinanden.
 */
function uniqueColName(base, taken) {
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
    taken.add(name);
    return name;
}

/**
 * Byg opslaget "elev-id → gruppenavn (emne)" for ét gruppesæt.
 *
 * @returns {Map<string,string>|null} null hvis klassen ingen grupper har.
 *   Så udelades kolonnen helt i stedet for at stå tom på hver eneste række.
 */
function groupLookup(groups, groupTopics, prefix) {
    if (!Array.isArray(groups) || groups.length === 0) return null;
    const map = new Map();
    groups.forEach(g => {
        if (!g || !g.name) return;
        const displayName = groupDisplayName(g.name);
        // Emnekortet er autoritativt, også når et emne er slettet. Gruppekopien
        // kan være ældre, hvis emnet blev gemt, men gemmet af grupperne fejlede.
        const storedTopic = groupTopics?.[`${prefix}${g.name}`];
        // 'MATRIX' og 'M_' er pladsholdere fra ældre udgaver, ikke emner.
        // Samme regel som groupTopic(), som resten af appen læser emnet med.
        const trimmed = typeof storedTopic === 'string' ? storedTopic.trim() : '';
        const groupTopic = isTopicPlaceholder(trimmed) ? '' : trimmed;
        const label = groupTopic ? `${displayName} (${groupTopic})` : displayName;
        (g.members || []).forEach(m => {
            // Et medlem er enten et rent id ("r7") eller {id, name} fra en
            // gemt session. Begge former findes i lageret.
            const id = (m && typeof m === 'object') ? m.id : m;
            // Første fund vinder, som oprindelses-mærket i Del-menuens
            // Excel (buildGroupTable i groupExport.js). Står en elev i to
            // grupper, siger de to udgange det samme (401. gennemsyn).
            if (id != null && !map.has(String(id))) map.set(String(id), label);
        });
    });
    return map.size > 0 ? map : null;
}

async function exportSelected(format = 'json') {
    const filenames = Array.from(selectedFilenames.value);
    if (filenames.length === 0) {
        if (window.notifyInfo) window.notifyInfo('Vælg mindst én klasse.');
        return;
    }

    isLoading.value = true;

    // Filen bygges af det, der står i lageret. Kunne den åbne klasse ikke
    // gemmes (fuldt lager), står de seneste ændringer kun i hukommelsen og
    // kommer ikke med. Den røde besked om lageret beder netop læreren tage
    // en backup først, og så sagde kvitteringen "Backup downloadet!" om en
    // fil uden dem (433. gennemsyn). Derfor prøves gemmet igen først: er der
    // plads nu, er filen hel. Ellers siger kvitteringen, hvad der mangler.
    // I en skrivebeskyttet fane (classLock.js) skriver gemmet intet og
    // svarer, at intet venter: dér er det lageret, der er nyest.
    const openFilename = reactiveState.currentClass?.filename;
    // Navnet læses før ventetiden: skifter læreren klasse imens, skal beskeden
    // stadig nævne den klasse, der ikke kunne gemmes.
    const openName = reactiveState.currentClass?.name || openFilename;
    const unsavedName = openFilename && filenames.includes(openFilename)
        && (await retryFailedSave())?.pending
        ? openName
        : '';

    // Hent de valgte klassers gemte data, også dem der ikke er åbne.
    const res = await exportClasses(filenames);
    // Beskederne nævner klassen ved navn, ikke ved den interne filnøgle.
    const nameOf = (filename) =>
        classes.value.find(c => c.filename === filename)?.name || filename;
    if (res.error) {
        const which = res.filename ? ` Klassen "${nameOf(res.filename)}" kunne ikke læses.` : '';
        // Excel-filerne er ikke en backup (de kan ikke gendannes), så
        // beskeden siger, hvad der ikke blev lavet.
        const what = format === 'zip' ? 'Excel-filerne blev ikke lavet.' : 'Backuppen blev ikke lavet.';
        let msg = `${what}${which} ${res.error}`;
        // Klassen er slettet, fx fra klassemenuen eller i en anden fane. Så
        // hentes listen igen, og klassen forsvinder fra valget. Ellers gav hvert
        // nyt forsøg samme fejl, også efter "Vælg alle". Samme vej for Excel.
        if (res.error === CLASS_GONE && res.filename && await loadClassList()
            && !classes.value.some(c => c.filename === res.filename)) {
            msg += ' Den er taget ud af listen. Prøv igen for at få resten med.';
        }
        if (window.notifyError) window.notifyError(msg);
        isLoading.value = false;
        return;
    }

    // Bevar de læsbare data, men kald aldrig en ufuldstændig kopi komplet.
    const warningText = (res.warnings || []).map(warning =>
        `"${nameOf(warning.filename)}": ${warning.parts.join(', ')}`).join('; ');
    const reportExport = (message) => {
        const lacks = [];
        if (warningText) lacks.push(`Filen er ufuldstændig: ${warningText} kunne ikke læses.`);
        if (unsavedName) lacks.push(
            `Filen har ikke de seneste ændringer i "${unsavedName}", fordi de ikke kunne gemmes: `
            + 'browserens lagerplads er fuld. '
            + (filenames.length > 1 ? 'De andre klasser er med. ' : '')
            + 'Gør plads, fx ved at slette '
            + 'gamle sessioner i Historik, og tag så filen igen.'
            // Backuppen har sessionerne med, så de kan slettes bagefter. Excel-
            // filerne har dem ikke (585. gennemsyn).
            + (format === 'zip' ? ' Excel-filerne har ikke sessionerne med, så tag en backup først, hvis du vil beholde dem.' : ''));
        if (lacks.length) {
            if (window.notifyError) window.notifyError(
                `${message} ${lacks.join(' ')} `
                + 'Behold en eventuel tidligere backup, og behold dataene i browseren.');
        } else if (window.notifySuccess) window.notifySuccess(message);
    };

    try {
        if (format === 'zip') {
            // Hent først Excel-bibliotekerne, når læreren vælger Excel.
            const JSZip = (await import('jszip')).default;
            const { saveAs } = await import('file-saver');
            // Se src/vendor/README.md for hvorfor biblioteket ligger i repo'et.
            const XLSX = await import('../../vendor/xlsx.mjs');
            
            const zip = new JSZip();
            const takenNames = new Set();
            const skipped = [];
            const staleMatrices = [];
            const clipped = [];

            // Én Excel-fil pr. klasse.
            for (const cls of res.data) {
                // Ældre eksportdata kan stadig have rækkerne under content.
                let sheetData = [];
                if (cls.data && Array.isArray(cls.data) && cls.data.length > 0) {
                   sheetData = cls.data; 
                } else if (cls.content && cls.content.data) {
                    sheetData = cls.content.data;
                }
                
                if (sheetData.length === 0) {
                    // Tom klasse: der er ingen ark at skrive. Husk den, så vi
                    // kan sige det højt i stedet for at aflevere en zip, hvor
                    // klassen bare ikke er der.
                    skipped.push(cls.name || cls.filename);
                    continue;
                }

                // En klasse behøver ikke have været åbnet før en samlet eksport.
                // Oversæt derfor ældre navne-referencer med samme puljer som ved
                // klasseåbning, så to elever med samme navn får hver sin plads.
                // Kun eksportkopien ændres; JSON-backup og browserlager bevares.
                sheetData = sheetData.map(row => ({ ...row }));
                const groups = cls.groups ? structuredClone(cls.groups) : null;
                migrateRefsToRowIds({ data: sheetData, columns: cls.columns }, cls.id_column, {
                    groupSets: [groups?.standard, groups?.matrix],
                });

                // Interne felter (_excluded, _rowId, ...) skal ikke med ud i
                // lærerens Excel-fil som rå true/false-kolonner. Fraværet vises
                // i stedet som en læsbar "Til stede"-kolonne.
                //
                // Har klassen allerede sin egen kolonne med det navn, ville vi
                // overskrive lærerens data. Vi scanner alle rækker, ikke kun den
                // første, for en kolonne kan være tilføjet efter import og
                // mangler derfor på de tidligste rækker.
                const existingCols = new Set(columnsOfRows(sheetData));
                const attendanceCol = uniqueColName('Til stede', existingCols);

                // Findes der grupper for klassen, kommer de med som to
                // kolonner, så Excel-filen viser, hvem der endte hvor. Emnet
                // står i parentes, når gruppen har et ("Gruppe 2 (Liberalisme)").
                const standardById = groupLookup(groups?.standard, cls.groupTopics, 'S_');
                // En gammel matrix hører ikke til de nye stamgrupper. Bevar den
                // i JSON-backup med sit flag, men giv den ingen Excel-kolonne.
                const matrixStale = groups?.matrixStale && groups.matrix?.length > 0;
                if (matrixStale) staleMatrices.push(cls.name || cls.filename);
                const matrixById = matrixStale ? null : groupLookup(groups?.matrix, cls.groupTopics, 'M_');
                const standardCol = standardById ? uniqueColName('Stamgruppe', existingCols) : null;
                const matrixCol = matrixById ? uniqueColName('Matrixgruppe', existingCols) : null;

                const cleanData = sheetData.map(row => {
                    const o = {};
                    for (const k of Object.keys(row)) {
                        if (isInternalField(k)) continue;
                        // Tal som rigtige tal, så Excel kan sortere og lægge
                        // sammen. "02" og "7,50" bliver tekst (se cellForExcel).
                        o[k] = cellForExcel(row[k]);
                    }
                    o[attendanceCol] = row._excluded ? 'Nej' : 'Ja';
                    // Opslaget sker på _rowId, elevens identitet. To elever
                    // må gerne hedde det samme.
                    const rowId = row._rowId != null ? String(row._rowId) : null;
                    if (standardById) o[standardCol] = (rowId && standardById.get(rowId)) || '';
                    if (matrixById) o[matrixCol] = (rowId && matrixById.get(rowId)) || '';
                    return o;
                });

                // Kolonnerne i den rækkefølge, læreren ser dem (klassens
                // kolonneliste). Uden `header` tager SheetJS rækkernes nøgler,
                // og JavaScript lægger en nøgle, der er et heltal ("2025"),
                // forrest i et objekt, uanset hvor læreren har flyttet den
                // (kritisk gennemgang 2.10). Kolonner, kun rækkerne kender, og
                // de tre tilføjede kolonner kommer bagefter af sig selv.
                const ordered = (Array.isArray(cls.columns) ? cls.columns : [])
                    .filter(c => typeof c === 'string' && !isInternalField(c) && existingCols.has(c));
                const header = [...new Set(ordered)];
                const ws = XLSX.utils.json_to_sheet(cleanData, { header });
                // Én for lang celle må ikke koste læreren hele zip-filen.
                const clippedColumns = clipLongCells(ws);
                if (clippedColumns.length > 0) clipped.push(`"${cls.name || cls.filename}" (${clippedColumns.join(', ')})`);
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, ws, "Elever");
                
                // Skriv arket som bytes til zip-filen.
                const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
                const validName = uniqueZipName(cls.name || cls.filename, takenNames);
                zip.file(`${validName}.xlsx`, excelBuffer);
            }

            // Ingen ark = ingen brugbar zip. En tom fil med et "Eksporteret!"
            // ovenpå ser ud, som om det lykkedes, og læreren opdager først, at
            // filen er tom, den dag den skal bruges.
            if (takenNames.size === 0) {
                if (window.notifyError) window.notifyError(
                    'Ingen af de valgte klasser har elever, så der er ikke noget at eksportere.'
                );
                return;
            }

            const content = await zip.generateAsync({type:"blob"});
            // "Excel", ikke "Backup": zip'en kan ikke lægges ind igen (importen
            // afviser den, og regler, aftaler, emner og Historik er ikke med).
            // Kritisk gennemgang 2.14.
            saveAs(content, `Klasser_Excel_${todayStamp()}.zip`);
            const notices = [];
            if (skipped.length > 0) notices.push(
                `Filen indeholder ikke ${skipped.join(', ')}, som ikke har nogen elever.`);
            if (staleMatrices.length > 0) notices.push(
                `Matrixgrupperne for ${staleMatrices.join(', ')} er udeladt, fordi stamgrupperne er ændret. `
                + 'Dan matrixgrupperne igen, hvis de skal med.');
            if (clipped.length > 0) notices.push(`En meget lang tekst er klippet af i ${clipped.join(', ')}. ${CLIPPED_REASON}`);
            if (notices.length && window.notifyInfo) window.notifyInfo(`Excel-filer eksporteret. ${notices.join(' ')}`);
            if (notices.length === 0 || warningText || unsavedName) reportExport('Excel-filer eksporteret!');

        } else {
            // JSON-backup bevarer klassens data, grupper og historik som gemt.
            const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `grupdk_backup_${todayStamp()}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            // Adressen slippes først om lidt: kaldt lige efter klikket kan
            // nogle browsere nå at miste filen, før hentningen er begyndt, og
            // backuppen er lærerens eneste kopi. (file-saver venter også.)
            setTimeout(() => URL.revokeObjectURL(url), 40000);
            reportExport("Backup downloadet!");
        }
    } catch (e) {
        console.error(e);
        // Excel- eller zip-delen kunne ikke hentes: browserens engelske tekst
        // ("Failed to fetch dynamically imported module …") siger læreren intet.
        if (isChunkLoadError(e)) await reportPartUnavailable(e, EXCEL_UNAVAILABLE_MESSAGE);
        else if (window.notifyError) window.notifyError("Eksport fejl: " + e.message);
    } finally {
        isLoading.value = false;
    }
}
</script>

<template>
    <div class="export-container">
        
        <div class="header-section">
            <p class="description">
                Alle klasser er valgt. Fjern fluebenet ved dem, du ikke vil have med.
                <br>Du kan enten downloade en samlet backup-fil (til gendannelse her) eller eksportere dem som separate Excel-filer til videre bearbejdning.
                <br>Alt ligger kun i din browser, intet på en server. Backup-filen er din eneste kopi uden for browseren.
            </p>
        </div>

        <div class="list-container">
            <div class="list-header">
                <h3>Vælg klasser ({{ selectedFilenames.size }})</h3>
                <button class="toggle-link" @click="toggleAll">
                    {{ allSelected() ? 'Fravælg alle' : 'Vælg alle' }}
                </button>
            </div>
            
            <div class="class-list">
                <!-- <label> om det hele: så bærer afkrydsningen klassens navn,
                     og hele rækken er et klikmål. -->
                <label v-for="c in sortedClasses" :key="c.filename" class="class-item">
                    <input type="checkbox" :checked="selectedFilenames.has(c.filename)" @change="toggleSelection(c.filename)">
                    <span class="class-name">{{ c.name }}</span>
                </label>
                <div v-if="classes.length === 0" class="empty-list">Ingen klasser fundet.</div>
            </div>
        </div>

        <div class="actions-footer">
            <div class="action-group">
                <h4>System-backup</h4>
                <p>Elever, regler, grupper, emner og gemte sessioner i én fil.</p>
                <!-- Backuppen er den blå hovedknap: den er den eneste kopi af
                     klasserne og den, læreren skal tage jævnligt (forslag 291). -->
                <button class="btn primary full-width" @click="exportSelected('json')" :disabled="isLoading">
                    <Package :size="16" class="btn-icon-lead" /> Download backup (.json)
                </button>
            </div>

            <div class="action-separator"></div>

            <div class="action-group">
                <h4>Dataeksport</h4>
                <p>Hver klasse som sin egen Excel-fil, med gruppe­kolonner, hvis du har dannet grupper. Til at læse og regne videre i, ikke til at gendanne fra.</p>
                <button class="btn secondary full-width" @click="exportSelected('zip')" :disabled="isLoading">
                    <FileSpreadsheet :size="16" class="btn-icon-lead" /> Download Excel-filer (.zip)
                </button>
            </div>
        </div>

    </div>
</template>

<style scoped>
/* Opbygningen først. Farver, kanter og flader står nederst i denne stil
   (Rolig). */

/* Ikonet foran knapteksten */
.btn-icon-lead { vertical-align: -3px; }

.export-container {
    margin: 0 auto;
}

/* ── Hovedet ── */
.header-section { margin-block-end: 20px; }

/* ── Klasselisten ── */
.list-container {
    margin-block-end: 20px;
}

.list-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-block: 10px;
}

.list-header h3 {
    margin: 0;
    text-transform: uppercase;
}

.toggle-link {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 11px;
}
.toggle-link:hover { text-decoration: underline; }

.class-list {
    max-block-size: 260px;
    overflow-y: auto;
}

.class-item {
    display: flex;
    align-items: center;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.class-item input {
    margin-inline-end: 10px;
    inline-size: 15px;
    block-size: 15px;
}

.class-name {
    flex: 1;
    font-size: 13px;
}

.empty-list {
    padding: 20px;
    text-align: center;
    font-size: 12px;
}

/* ── Knapperne nederst ── */
.actions-footer {
    display: flex;
    align-items: stretch;
}

.action-group {
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.action-group h4 { font-weight: 700; }
.action-group p { line-height: 1.4; }

.action-separator { display: none; }

/* ── Knapper ── */
.btn {
    padding: 0 18px;
    font-weight: 600;
    cursor: pointer;
    font-size: 12px;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.btn.primary:disabled { opacity: 0.4; cursor: not-allowed; }

/* ───────────── Farver, streger og skrift (Rolig) ─────────────
   Stod til 6/12 2026 under html.grup i app/screens/historik-filer.css og er
   flyttet hertil uændret. Reglerne begynder med .export-container og har derfor en
   klasse mere end opbygningen ovenfor, så de vinder over den, ligesom før.
   De skal stå sidst, så de også vinder, hvor der er lige mange klasser. */

/* Én læsebredde (960 px, midtstillet) for Historik, Import & backup og
   infosiderne */
.export-container { max-inline-size: 960px; }

.export-container .description { color: var(--ink-3); font-size: 13px; line-height: 1.6; }

/* Knapperne: hovedhandlingen fyldt blå, den anden en blød grå flade */
.export-container .btn.primary {
    background: var(--primary);
    color: var(--paper);
    border: 0;
    box-shadow: none;
    border-radius: var(--radius-md);
}
/* Kantfarven: rolig-tema.css sætter den ved hover med en stærkere selektor.
   Kanten er 0 her, så det ses ikke, men farven holdes som før flytningen */
.export-container .btn.primary:hover:not(:disabled) { background: var(--primary-hover); border-color: currentColor; }
.export-container .btn.secondary {
    background: var(--paper-3);
    border: 0;
    color: var(--ink-2);
    box-shadow: none;
    border-radius: var(--radius-md);
}
.export-container .btn.secondary:hover { background: var(--rule); color: var(--ink); }

/* Klasselisten: etiket + hårlinjer, ingen ramme */
.export-container .list-container {
    background: transparent;
    border: 0;
    border-radius: 0;
    overflow: visible;
}
.export-container .list-header {
    padding-inline: 0;
    border-block-end: 1px solid var(--rule-2);
}
.export-container .list-header h3 {
    font: 500 10px var(--mono);
    letter-spacing: 0.14em;
    color: var(--ink-3);
}
.export-container .toggle-link { color: var(--primary); font-weight: 500; }
.export-container .class-list { padding: 0; }
.export-container .class-item {
    padding: 12px 4px;
    border-radius: 0;
    border-block-end: 1px solid var(--rule);
    box-shadow: none;
}
.export-container .class-item:hover { background: var(--paper-2); box-shadow: none; }
.export-container .class-item input { accent-color: var(--ink-2); }
.export-container .class-name { color: var(--ink); font-weight: 500; }
.export-container .empty-list { color: var(--ink-3); }

/* De to handlinger: to rækker adskilt af hårlinjer i stedet for to kort.
   Teksten til venstre, knappen til højre. Markup'en er h4 → p → knap, så et
   grid lader knappen spænde over begge tekstlinjer. */
.export-container .actions-footer {
    flex-direction: column;
    gap: 0;
    margin-block-start: 32px;
    border-block-start: 1px solid var(--rule-2);
}
.export-container .action-group {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto auto;
    column-gap: 32px;
    align-items: center;
    flex: none;
    background: transparent;
    border: 0;
    border-block-end: 1px solid var(--rule);
    border-radius: 0;
    padding: 20px 4px;
    text-align: start;
}
.export-container .action-group:hover { background: transparent; border-color: var(--rule); }
.export-container .action-group h4 { grid-column: 1; grid-row: 1; margin: 0 0 2px; color: var(--ink); font-size: 14px; }
.export-container .action-group p { grid-column: 1; grid-row: 2; margin: 0; min-block-size: 0; color: var(--ink-3); font-size: 12px; }
.export-container .action-group .btn {
    grid-column: 2;
    grid-row: 1 / span 2;
    inline-size: 260px;
    block-size: 36px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
}
.export-container .action-group .btn svg { margin: 0; /* knappen bruger gap */ }

/* Knapperne i Import & backup: 36 px / radius 8 som resten af appen */
.export-container .btn {
    min-block-size: 36px;
    border-radius: 8px;
}
</style>
