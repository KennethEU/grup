<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { reactiveState as state } from '../../js/modules/reactiveState.js';
import * as api from '../../js/modules/api.js';
import { inspectBackup, parseBackupText, restoreBackup } from '../../js/modules/backup.js';
import { decodeTextFile } from '../../js/modules/csv.js';
import { draftText, draftClassName, draftReplaceFile } from '../../js/modules/pasteDraft.js';
import { IMPORT_FILE, SHEET_EXTENSIONS, planPaste, readClassText, sameNameNote, sheetToImport, sheetsToOffer, hiddenSheetNote, mergedCellsNote, errorCellsNote, readSheetFile, usesDate1904, odsContentXml, odsHiddenParts, markOdsHidden, classNamesForSheets } from '../../js/modules/importData.js';
import { plural } from '../../js/modules/plural.js';
import { namesText, joinNames, endSentence } from '../../js/modules/nameList.js';
import { MANY_CLASSES, describePartialRestore, rejectedClassesNote, storageFullAdvice } from '../../js/modules/restoreReceipt.js';
import { importFailuresText, importNotesText, sheetsNote } from '../../js/modules/importReceipt.js';
import { MAX_ROWS_PER_CLASS, getStoragePressureWarning, withoutPressureCheck, READ_ONLY_MESSAGE } from '../../js/modules/classStore.js';
import { isClassReadOnly } from '../../js/modules/classLock.js';
import { STORAGE_WARNED_KEY } from '../../js/modules/storageKeys.js';
import { storageWrite } from '../../js/modules/safeStorage.js';
import { EXCEL_UNAVAILABLE_MESSAGE, NEW_BUILD_MESSAGE, honestAboutSaving, reportPartUnavailable } from '../../js/modules/newBuild.js';
import { FolderUp, ClipboardPaste, FileText, FileUp } from 'lucide-vue-next';
import { bestReplacePlan, applyReplacePlan, byHoldNote, replaceCellsNote, wholeLinesCsv, rowName, studentRowName } from '../../js/modules/replaceList.js';
import { ensureRowIds, pickDisplayColumn } from '../../js/modules/students.js';
import { pushUndo, discardLastUndoIfUnchanged, pruneSelection } from '../../js/modules/state.js';
import { autoSave, flushPendingEdits, ghostRemovedStudents } from '../../js/modules/classActions.js';

// Når en klasse er skrevet, sendes `classCreated` på document med den
// klasses filnavn i `detail`. AppTopbar åbner så netop den klasse.
// `stay`: læreren har forladt importen, så kun menuen skal følge med
// (onClassCreated i useClasses.js).
function announceClassCreated(filename, stay = false) {
    document.dispatchEvent(new CustomEvent('classCreated', { detail: { filename, stay } }));
}

// Grænsen for antal elever (MAX_ROWS_PER_CLASS) hentes fra classStore, den
// samme konstant som importen selv tjekker mod, så de to tal ikke kan drifte
// fra hinanden.
const MAX_FILE_MB = 10;
// En backup må fylde mere. Med fuld Historik giver lageret (ca. 5 mio. tegn) en
// fil på 10 til 12 MB, og så afviste importen appens egen backup, netop når
// lageret var fuldt (618. gennemsyn).
const MAX_BACKUP_MB = 50;
const maxMegabytes = (file) => (/\.json$/i.test(file.name) ? MAX_BACKUP_MB : MAX_FILE_MB);

// Formularens tilstand
// Indsat tekst eller filvalg. Indsæt kommer først og er valgt fra start: de
// fleste lærere kopierer klasselisten fra Lectio eller Excel. Beder en genvej
// om en bestemt form, står ønsket i state.importModeRequest. Det bruges her
// én gang og nulstilles.
const activeImportMode = ref(state.importModeRequest === 'drop' ? 'drop' : 'paste');
state.importModeRequest = null;
// Navnet og den indsatte tekst bor i pasteDraft.js, så de stadig står her, når
// læreren har været en tur på Eksportér eller Elevliste.
const uploadClassName = draftClassName;
const uploadFiles = ref([]);
const errorMessage = ref('');
const isLoading = ref(false);
const createFileInput = ref(null);
// Mangler klassens navn eller selve listen, står beskeden ved feltet, og feltet
// ruller frem med fokus. Før stod den nederst under udsnittet: siden sprang op
// til navnet, og læreren kunne ikke se hvorfor (645. gennemsyn).
const pasteNameInput = ref(null);
const pasteDataInput = ref(null);
const fieldError = ref({ field: '', text: '' });
function clearFieldError() {
    fieldError.value = { field: '', text: '' };
}
function showFieldError(field, text) {
    errorMessage.value = '';   // kun én besked ad gangen
    fieldError.value = { field, text };
    const input = field === 'name' ? pasteNameInput.value : pasteDataInput.value;
    // Havde feltet allerede fokus, ruller focus() ikke; det gør scrollIntoView.
    input?.focus();
    input?.scrollIntoView({ block: 'center' });
}
// Alle andre fejl står nederst ved knappen. På en lav skærm er det lige under
// kanten, så beskeden rulles frem.
const errorEl = ref(null);
async function revealError() {
    if (!errorMessage.value) return;
    await nextTick();
    errorEl.value?.scrollIntoView({ block: 'nearest' });
}
const rawData = draftText;
// Om første linje er overskrifter, afgør importen selv (looksLikeHeaderRow i
// importData.js), og udsnittet under feltet viser, hvad den har valgt. Et
// flueben, programmet selv kan regne ud, kan kun ødelægge noget.
const isDragging = ref(false);
let disposed = false;
// Lukning må ikke efterlade en ventende dialog eller starte næste fil i baggrunden.
onBeforeUnmount(() => {
    disposed = true;
    // Filvalget følger ikke med ud, så navnet fra en fil må heller ikke.
    if (!rawData.value.trim() || uploadClassName.value === autoClassName) uploadClassName.value = '';
    draftReplaceFile.value = pasteTarget.value === 'replace' ? openClass.value?.filename ?? null : null;
    resolveSheets(null);
    resolveCollision('cancel');
});

// Dialog ved sammenstød med en eksisterende klasse
const collisionDialog = ref({
    open: false,
    valid: [],
    invalid: [],
    collisions: [],
    sessionsAtRisk: [],
    studentsAtRisk: [],
    groupsAtRisk: [],
    agreementsAtRisk: [],
    renamedHere: [],
});
const collisionDialogEl = ref(null);

// Et <dialog> følger sit `open`-flag: showModal() når det tændes, close() når
// det slukkes. Bruges af kollisions- og ark-vinduet.
function syncDialog(isOpen, dialogEl) {
    watch(isOpen, async (open) => {
        await nextTick();
        const dlg = dialogEl.value;
        if (!dlg) return;
        if (open && !dlg.open) dlg.showModal();
        else if (!open && dlg.open) dlg.close();
    });
}
syncDialog(() => collisionDialog.value.open, collisionDialogEl);

// Ark-valg: et regneark med flere ark kan ikke gættes rigtigt.
// Et forsideark har også indhold, så "det første ark med data" rammer stadig
// forsiden, og "det største ark" ville gætte på lærerens vegne. Så vi spørger.
// Læreren kan vælge flere: hvert ark bliver sin egen klasse (603., Kenneths ja
// 25/12 2026).
const sheetDialog = ref({ open: false, filename: '', sheets: [], selected: [], resolve: null });
const sheetDialogEl = ref(null);
syncDialog(() => sheetDialog.value.open, sheetDialogEl);

/** @returns {Promise<string[]|null>} de valgte ark, eller null hvis filen springes over */
function askForSheets(filename, sheets) {
    return new Promise((resolve) => {
        // Intet forvalgt ark. Ellers ville et hurtigt klik på den blå knap
        // tage det første ark med, og det er netop det, forsiden plejer at ligge
        // på. Dialogen dukker kun op, når valget faktisk skal træffes.
        sheetDialog.value = { open: true, filename, sheets, selected: [], resolve };
    });
}

function resolveSheets(names) {
    const { resolve: done, sheets } = sheetDialog.value;
    sheetDialog.value = { open: false, filename: '', sheets: [], selected: [], resolve: null };
    // I filens rækkefølge, ikke i den, fluebenene blev sat.
    if (done) done(names && sheets.filter(s => names.includes(s)));
}

// ── Filvalg og træk fra computeren ──

const triggerFileSelect = () => {
    if (createFileInput.value) createFileInput.value.click();
};

const onFileSelected = (event) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    addFiles(Array.from(files));
    // Nulstil feltet. Ellers sender browseren ingen "change", hvis læreren
    // vælger den samme fil igen (efter "Skift filer" eller til en ny import
    // som kopi), og der sker ingenting (437. gennemsyn).
    event.target.value = '';
};

// Det navn, filvalget selv har skrevet i navnefeltet (filnavnet uden
// endelse). Står det stadig uændret, skiftes det med, når læreren vælger en
// anden fil. Et navn, læreren selv har skrevet, bliver stående.
let autoClassName = '';

// De filtyper, importen tager imod: IMPORT_FILE og SHEET_EXTENSIONS i importData.js.
function addFiles(files) {
    // Filtypen tjekkes også ved træk fra computeren.
    if (isLoading.value) return;
    const allowed = files.filter(f => IMPORT_FILE.test(f.name));
    if (allowed.length === 0) {
        errorMessage.value = 'Filtypen understøttes ikke. Brug .xlsx, .ods, .csv, .tsv, .txt eller .json.';
        revealError();
        return;
    }

    // Frasorterede filer skal nævnes. Trækker læreren fire filer ind, og den
    // ene er en .pdf, må kvitteringen ikke sige "3 klasser oprettet!", som om
    // det var alle fire.
    const ignored = files.filter(f => !allowed.includes(f));
    if (ignored.length > 0 && window.notifyInfo) {
        window.notifyInfo(`${plural(ignored.length, 'fil blev', 'filer blev')} sprunget over (understøttes ikke): ` +
            ignored.map(f => f.name).join(', '));
    }

    // Store filer afvises før læsning.
    const oversized = allowed.filter(f => f.size > maxMegabytes(f) * 1024 * 1024);
    if (oversized.length > 0) {
        errorMessage.value = `Fil for stor: ${oversized.map(f => `${f.name} (højst ${maxMegabytes(f)} MB)`).join(', ')}`;
        revealError();
        return;
    }

    errorMessage.value = '';
    uploadFiles.value = allowed;

    // "Skift filer" fra a.xlsx til b.xlsx: før blev "a" stående i feltet, og
    // klassen fik den forkerte fils navn (437. gennemsyn).
    const typedByTeacher = uploadClassName.value.trim() !== '' && uploadClassName.value !== autoClassName;
    // En backup (.json) bærer selv klassernes navne, og feltet er skjult for
    // den. Før skrev den alligevel sit filnavn i feltet, og feltet deles med
    // "Indsæt tekst": dér stod så "grupper-backup-…" som navnet på den næste
    // klasse (441. gennemsyn).
    const isBackup = uploadFiles.value.length === 1 && /\.json$/i.test(uploadFiles.value[0].name);
    if (isBackup) {
        if (!typedByTeacher) {
            uploadClassName.value = '';
            autoClassName = '';
        }
    } else if (uploadFiles.value.length === 1) {
        if (!typedByTeacher) {
            autoClassName = uploadFiles.value[0].name.replace(IMPORT_FILE, '');
            uploadClassName.value = autoClassName;
        }
    } else {
        uploadClassName.value = '';
        autoClassName = '';
    }
}

// Både klik og træk understøttes i filfeltet.
function onDragOver(e) {
    e.preventDefault();
    isDragging.value = true;
}
function onDragLeave(e) {
    e.preventDefault();
    isDragging.value = false;
}
function onDrop(e) {
    e.preventDefault();
    isDragging.value = false;
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length > 0) {
        addFiles(Array.from(files));
    }
}

async function handleImport() {
    if (isLoading.value || uploadFiles.value.length === 0) return;
    isLoading.value = true;
    errorMessage.value = '';
    // Et fast snapshot: skift i formularen under fil-læsning må ikke ændre importen.
    const files = [...uploadFiles.value];
    const options = {
        hasHeaders: 'auto',
        className: files.length === 1 ? uploadClassName.value.trim() : '',
        // Feltet er udfyldt med filnavnet på forhånd (addFiles). Kun et navn,
        // læreren selv har skrevet, går forud for arkets navn.
        typedName: files.length === 1 && uploadClassName.value.trim() !== ''
            && uploadClassName.value !== autoClassName,
    };
    // Filnavnene på de klasser, der faktisk blev skrevet, i den rækkefølge.
    const writtenFiles = [];
    try {
        const jsonFiles = files.filter(file => /\.json$/i.test(file.name));
        const excelFiles = files.filter(file => !/\.json$/i.test(file.name));
        for (const file of jsonFiles) {
            if (disposed) break;
            writtenFiles.push(...await processBackupFile(file));
        }
        if (!disposed && excelFiles.length) writtenFiles.push(...await importExcelOrCsv(excelFiles, options));
    } catch (err) {
        errorMessage.value = `Importen blev afbrudt: ${err.message || err}`;
        window.notifyError?.(errorMessage.value);
    } finally {
        isLoading.value = false;
        revealError();
        if (disposed && writtenFiles.length > 0) {
            // Forladt midt i importen, men nogle filer nåede ind. Før stod de
            // først i menuen efter en genindlæsning (609. gennemsyn).
            announceClassCreated(writtenFiles.at(-1), true);
        } else if (writtenFiles.length > 0) {
            uploadFiles.value = [];
            uploadClassName.value = '';
            autoClassName = '';
            // Signalet kan lukke/afmontere importen. Send det først, når alle
            // valgte filer er færdige, også efter et backup-sammenstød. Den
            // sidst skrevne klasse åbnes, også når den blev skrevet oven i en
            // eksisterende og derfor ikke står sidst i listen.
            announceClassCreated(writtenFiles.at(-1));
        }
    }
}

/** @returns {Promise<string[]>} filnavnene på de klasser, der blev skrevet */
async function processBackupFile(file) {
    let text;
    try {
        text = await file.text();
    } catch (err) {
        console.error(err);
        if (window.notifyError) window.notifyError(`Ugyldig backup-fil "${file.name}": filen kunne ikke læses.`);
        return [];
    }
    // Tom eller afkortet fil: en dansk begrundelse, ikke browserens egen.
    const parsed = parseBackupText(text);
    if (parsed.error) {
        if (window.notifyError) window.notifyError(`Ugyldig backup-fil "${file.name}": ${parsed.error}`);
        return [];
    }
    const data = parsed.data;

    if (disposed) return [];
    const inspected = await inspectBackup(data);
    if (disposed) return [];
    if (inspected.error) {
        if (window.notifyError) window.notifyError(`Backup "${file.name}": ${inspected.error}`);
        return [];
    }

    if (inspected.valid.length === 0) {
        if (window.notifyError) {
            window.notifyError(`Backup "${file.name}" indeholder intet at gendanne. `
                + (rejectedClassesNote(inspected.invalid) || 'Der er ingen klasser i filen.'));
        }
        return [];
    }

    let mode = 'overwrite';
    if (inspected.collisions.length > 0) {
        mode = await new Promise(resolve => {
            collisionDialog.value = { open: true, ...inspected, resolve };
        });
    }
    if (disposed || mode === 'cancel') return [];
    // Valget gælder kun de klasser, læreren så på listen. En klasse med samme
    // filnavn, som en anden fane har oprettet, mens vinduet stod åbent,
    // gendannes som kopi i stedet (se shownCollisions i restoreBackup).
    return await writeBackupEntries(inspected.valid, mode, file.name, inspected.invalid,
        inspected.collisions);
}

/** @returns {Promise<string[]>} filnavnene på de klasser, der blev skrevet */
async function writeBackupEntries(entries, collisionMode, sourceName, invalid = [], shownCollisions = []) {
    // Beskeder nævner klassen ved navn, ikke ved den interne filnøgle.
    // Er klassen skrevet, er det navnet, den fik (writtenNames): backuppens navn
    // kan en anden klasse have nu, og så hedder den gendannede noget andet.
    let res = null;
    const nameInFile = (filename) => entries.find(e => e.filename === filename)?.name || filename;
    const nameOf = (filename) => {
        const at = (res?.writtenFilenames || []).indexOf(filename);
        return (at !== -1 && res.writtenNames?.[at]) || nameInFile(filename);
    };
    // Har backuppen skrevet oven i den klasse, der er åben, er det, fanen har
    // i hukommelsen, den gamle udgave, og lageret kalder nu den gendannede
    // for fanens egen (classStore._seenContent). Et gem herfra, fx når fanen
    // lukkes, mens næste fils "Disse klasser findes allerede" står åben, ville
    // skrive den gamle udgave oven i den gendannede uden en lyd. Så slip den
    // gamle. Klassen hentes frisk, når importen er færdig. Det sker, lige når
    // klassen er skrevet: trykkede læreren "Arbejd her i stedet" i en anden
    // fane, mens de næste klasser blev skrevet, gemte denne fane den gamle
    // udgave oven i backuppen, og kvitteringen sagde "gendannet" (632. gennemsyn).
    let letGo = null;
    const onWritten = (filename) => {
        if (state.currentClass?.filename !== filename) return;
        state.currentClass = null;
        letGo = filename;
    };
    // Uden det udskudte lagertjek: kvitteringen nedenfor siger selv, hvis
    // lageret er næsten fuldt, så læreren ikke får to røde beskeder.
    res = await withoutPressureCheck(() => restoreBackup(entries, { collisionMode, shownCollisions, onWritten }));
    if (res.error) {
        if (window.notifyError) window.notifyError(`Backup-fejl: ${res.error}`);
        // Er den åbne klasse skrevet og sluppet, hentes den igen.
        return letGo ? [letGo] : [];
    }
    let msg = `${plural(res.written, 'klasse', 'klasser')} gendannet.`;
    if (res.skipped > 0) msg += ` ${res.skipped} sprunget over.`;
    // Det, læreren skal gøre noget ved, står i `msg` og kommer først.
    // Forklaringerne samles i `details` og sættes på til sidst: en lang besked
    // ruller efter cirka seks linjer, og med ti klasser stod rådet om fuld
    // lagerplads gemt under dem (610. gennemsyn).
    let details = '';
    // Klasser, der fandtes, men ikke stod på listen, da læreren valgte
    // (oprettet i en anden fane imens): de er gendannet ved siden af.
    const keptBoth = Array.isArray(res.keptBoth) ? res.keptBoth : [];
    if (keptBoth.length > 0) {
        details += ` ${keptBoth.map(nameOf).join(', ')} fandtes allerede uden at stå på listen`
            + ` (oprettet i en anden fane imens) og er gendannet som kopi. Din egen er urørt.`;
    }
    // Samme klasse stod flere gange i filen. Den første er gendannet som
    // valgt, de næste ved siden af, så ingen af dem skriver en anden væk.
    const repeated = Array.isArray(res.repeatedInFile) ? [...new Set(res.repeatedInFile)] : [];
    if (repeated.length > 0) {
        details += ` ${repeated.map(nameInFile).join(', ')} stod flere gange i backup-filen.`
            + ' Hver udgave er gendannet for sig, de næste med "(gendannet)" bag navnet.';
    }
    // En anden klasse havde allerede navnet, så den gendannede fik et tal
    // bag (571. gennemsyn). Ellers ser læreren to ens navne i menuen.
    const renamedTaken = Array.isArray(res.renamedTaken) ? res.renamedTaken : [];
    for (const r of renamedTaken) {
        details += ` Der findes allerede en klasse, der hedder "${r.from}", så den gendannede hedder "${r.to}".`;
    }
    // Backuppen kan indeholde flere gemte sessioner, end appen selv beholder
    // (højst 50, og ingen ældre end 90 dage). De luges væk ved gendannelsen,
    // og det siges her. En tavs udrensning ligner et tab af data, når
    // læreren tæller sessionerne efter.
    if (res.prunedSessions > 0) {
        details += ` ${plural(res.prunedSessions, 'gammel session', 'gamle sessioner')} fra filen blev ikke `
            + 'gendannet (over 90 dage eller ud over de 50 nyeste).';
    }

    // Klassen kom ind, men grupper/emner/historik gjorde det ikke helt.
    // Nævnes eksplicit, ellers står læreren med en klasse, der ser rigtig ud,
    // men hvor de gemte sessioner mangler uden varsel.
    const partial = Array.isArray(res.partial) ? res.partial : [];
    // Slap pladsen op, er beskeden rød: noget mangler, lageret er fuldt, og
    // backup-filen er den eneste kopi af resten (samme farve som `failed`).
    const storageFull = partial.some(p => p.storageFull);
    // Pr. klasse, med tal når de kendes: "for 3.a kom kun 3 af de 12 gemte
    // sessioner med" (se restoreReceipt.js).
    if (partial.length > 0) {
        details += ` Bemærk: ${describePartialRestore(partial, nameOf).join('; ')}.`;
        // Slap pladsen op, siges det her og kun her: skrivningerne i
        // gendannelsen er stille, så den almene "lagerplads er fuld"-besked
        // ikke står ved siden af om det samme. Der er kun ét råd (nedenfor),
        // også når andre klasser slet ikke kom ind (585.).
        if (!storageFull) details += ' Behold backup-filen; der kan mangle indhold i filen eller plads i browseren.';
    }

    // En backup uden grupper og gemte sessioner er skrevet oven i en klasse,
    // der havde nogle: de er væk nu (se `emptied` i restoreBackup).
    const emptied = Array.isArray(res.emptied) ? res.emptied : [];
    for (const e of emptied) {
        const what = e.hadGroups && e.hadSessions ? 'grupper og gemte sessioner'
            : (e.hadGroups ? 'grupper' : 'gemte sessioner');
        details += ` Backuppen af ${nameOf(e.filename)} er fra en ældre udgave af grup.dk og havde ingen ${what} med,`
            + ` så klassens ${what} her er fjernet sammen med den gamle udgave af klassen.`;
    }

    // "Overskriv mine" har fjernet gemte sessioner, som backuppen ikke havde
    // med, typisk gemt efter backuppen (se `lostSessions` i restoreBackup).
    const lostSessions = Array.isArray(res.lostSessions) ? res.lostSessions : [];
    for (const l of lostSessions) {
        details += ` ${plural(l.count, 'gemt session', 'gemte sessioner')} i ${nameOf(l.filename)} var ikke i backup-filen`
            + ' og er fjernet fra Historik sammen med den gamle udgave af klassen.';
    }

    // Det samme for grupperne: backuppen var taget, før de blev dannet
    // (`lostGroups` i restoreBackup, 604. gennemsyn).
    const lostGroups = Array.isArray(res.lostGroups) ? res.lostGroups : [];
    for (const l of lostGroups) {
        details += ` ${GROUPS_LOST_LABEL[l.which]} i ${nameOf(l.filename)} var ikke i backup-filen`
            + ' og er fjernet sammen med den gamle udgave af klassen.';
    }

    // Og for aftalerne (`lostAgreements` i restoreBackup, 606. gennemsyn).
    const lostAgreements = Array.isArray(res.lostAgreements) ? res.lostAgreements : [];
    for (const l of lostAgreements) {
        details += ` ${plural(l.count, 'aftale', 'aftaler')} i ${nameOf(l.filename)} var ikke i backup-filen`
            + ' og er fjernet sammen med den gamle udgave af klassen.';
    }

    // "Overskriv mine" har fjernet elever, som backuppen ikke havde med,
    // typisk tilføjet efter backuppen (se `lostStudents` i restoreBackup).
    // Vinduet sagde tallet før klikket; her står også, hvem det var, så
    // læreren kan tilføje dem igen. Højst fem navne, så beskeden kan læses.
    const lostStudents = Array.isArray(res.lostStudents) ? res.lostStudents : [];
    for (const l of lostStudents) {
        const names = (Array.isArray(l.names) ? l.names : []).filter(Boolean);
        const count = Array.isArray(l.names) ? l.names.length : 0;
        if (count === 0) continue;
        // Navnene kun, når alle har et. Ellers ville "2 elever …: Anna"
        // se ud, som om tallet og listen var uenige.
        let who = '';
        if (names.length === count && count <= 5) who = `: ${namesText(names)}`;
        else if (names.length === count) who = `: ${joinNames(names.slice(0, 5))} og ${count - 5} mere`;
        details += ` ${plural(count, 'elev', 'elever')} i ${nameOf(l.filename)} var ikke i backup-filen`
            + endSentence(` og er fjernet sammen med den gamle udgave af klassen${who}`);
    }

    // Nogle klasser kunne ikke skrives (typisk fyldt lagerplads). Det må ikke
    // kvitteres som en succes, for læreren gendanner netop en backup, fordi
    // hen ikke har dataene andre steder.
    const failed = Array.isArray(res.failed) ? res.failed : [];

    if (failed.length > 0) {
        // To grunde, to råd: en klasse, der er åben i en anden fane
        // (fanelåsen, classLock.js), og en skrivning, browseren afviste
        // (typisk fyldt lagerplads). "Frigør plads" må kun stå ved den sidste
        // (storageFullAdvice nedenfor).
        const listNames = list => list.map(f => f.name || nameOf(f.filename)).join(', ');
        const openElsewhere = failed.filter(f => f.openElsewhere);
        const otherFailed = failed.filter(f => !f.openElsewhere);
        if (openElsewhere.length > 0) {
            msg += ` ${plural(openElsewhere.length, 'klasse', 'klasser')} kunne IKKE gendannes, fordi`
                + ` ${openElsewhere.length === 1 ? 'den' : 'de'} er åben i en anden fane: ${listNames(openElsewhere)}.`
                + ' Luk klassen i den anden fane (eller skift klasse dér), og prøv igen.';
        }
        if (otherFailed.length > 0) {
            // Fra tre klasser står navnene først i forklaringerne, så de ikke
            // skubber rådet om pladsen ud af det, man kan se (610.).
            const many = otherFailed.length >= MANY_CLASSES;
            msg += ` ${plural(otherFailed.length, 'klasse', 'klasser')} kunne IKKE gendannes${many ? '' : `: ${listNames(otherFailed)}`}.`;
            if (many) details = ` Ikke gendannet: ${listNames(otherFailed)}.${details}`;
        }
    }
    // Klasser i filen, der slet ikke kunne bruges. De mangler helt, så
    // kvitteringen er rød som ved `failed`, ikke grøn.
    if (invalid.length > 0) msg += ` ${rejectedClassesNote(invalid)} Behold backup-filen.`;
    if (storageFull) msg += ' Ikke alt kom med.';
    // Ét råd om pladsen, uanset om en klasse kom halvt ind eller slet ikke.
    // Før stod der kun "prøv igen", når en klasse slet ikke kom ind, og med
    // "Importér som kopi" kom de andre klasser så ind to gange (585. gennemsyn).
    if (storageFull || failed.some(f => !f.openElsewhere)) {
        msg += ` ${storageFullAdvice(partial, { mode: collisionMode,
            keptCopies: keptBoth.length > 0 || repeated.length > 0,
            writtenNames: res.writtenNames,
            asksAgain: shownCollisions.length > 0 || res.written > 0 }, nameOf)}`;
    }

    // Gik alt ind, men er lageret næsten fuldt bagefter, siges det nu og
    // ikke først ved næste genindlæsning (AppTopbar tjekker kun, når siden
    // åbner). Ellers kunne næste gem fejle uden varsel: en backup fylder
    // typisk meget, og gendannelsen var stille om det. Er pladsen sluppet
    // op (failed eller storageFull), siger beskeden det allerede.
    let pressure = null;
    if (failed.length === 0 && !storageFull) {
        pressure = getStoragePressureWarning();
        if (pressure) {
            msg += ` ${pressure}`;
            // Samme nøgle som AppTopbar: én advarsel pr. fane.
            storageWrite('sessionStorage', STORAGE_WARNED_KEY, '1');
        }
    }

    // Efter et råd begynder forklaringerne på en ny linje.
    const urgent = failed.length > 0 || storageFull || pressure || invalid.length > 0;
    // Dér står også filnavnet: "grupdk_backup_2026-12-23.json" fylder næsten en
    // linje og kunne skubbe det sidste af rådet ud af syne (610.).
    msg = urgent ? `Backup: ${msg}\n\n${`${details} Filen hedder "${sourceName}".`.trim()}`
        : `Backup "${sourceName}": ${msg}${details}`;

    if (failed.length > 0) {
        if (window.notifyError) window.notifyError(msg);
    } else if (urgent) {
        // Også ved næsten fuldt lager: notifyError bliver stående, til den
        // klikkes væk, som advarslen ved opstart. Den kræver en handling.
        if (window.notifyError) window.notifyError(msg);
    } else if (partial.length > 0 || res.prunedSessions > 0 || emptied.length > 0 || keptBoth.length > 0
        || repeated.length > 0 || renamedTaken.length > 0 || lostSessions.length > 0 || lostGroups.length > 0
        || lostAgreements.length > 0 || lostStudents.length > 0) {
        // Grøn kvittering ville skjule, at noget mangler, også når det
        // manglende er de sessioner, lofterne lugede væk. notifyInfo bliver
        // stående længe nok til at blive læst.
        if (window.notifyInfo) window.notifyInfo(msg);
    } else if (window.notifySuccess) {
        window.notifySuccess(msg);
    }
    return Array.isArray(res.writtenFilenames) ? res.writtenFilenames : [];
}

// Hvilke grupper "Overskriv mine" fjerner (groupsNotInBackup i backup.js).
const GROUPS_LOST_LABEL = { all: 'Grupperne', standard: 'Stamgrupperne', matrix: 'Matrixgrupperne' };

// Sammenstødene vises med klassens navn. Filnøglen ("2_c_samfundsfag.csv")
// er intern og siger læreren ingenting.
// `lost`: så mange af klassens gemte sessioner er ikke i backup-filen og
// forsvinder ved "Overskriv mine" (sessionsAtRisk i inspectBackup).
// `lostStudents`: det samme for elever i klassen, som backuppen ikke har
// (studentsAtRisk, 410. gennemsyn).
// `lostGroups`: teksten for de grupper, klassen har og backuppen ikke har
// (groupsAtRisk, 604. gennemsyn).
// `lostAgreements`: så mange aftaler har klassen, som backuppen ikke har
// (agreementsAtRisk, 606. gennemsyn).
// Er klassen omdøbt siden backuppen, står den med det navn, læreren ser i
// menuen, og `backupName` siger, hvad den hedder i filen (renamedHere, 595.).
const collisionNames = computed(() => (collisionDialog.value.collisions || []).map(filename => ({
    filename,
    name: renamedHere(filename)?.name
        || (collisionDialog.value.valid || []).find(e => e.filename === filename)?.name || filename,
    backupName: renamedHere(filename)?.backupName || '',
    lost: (collisionDialog.value.sessionsAtRisk || []).find(r => r.filename === filename)?.count || 0,
    lostStudents: (collisionDialog.value.studentsAtRisk || []).find(r => r.filename === filename)?.count || 0,
    lostGroups: GROUPS_LOST_LABEL[(collisionDialog.value.groupsAtRisk || []).find(r => r.filename === filename)?.which] || '',
    lostAgreements: (collisionDialog.value.agreementsAtRisk || []).find(r => r.filename === filename)?.count || 0,
})));

function renamedHere(filename) {
    return (collisionDialog.value.renamedHere || []).find(r => r.filename === filename);
}

// Fjerner "Overskriv mine" noget, backuppen ikke har (elever, grupper,
// aftaler eller gemte sessioner), er det "Importér som kopi", der er fremhævet som hovedknap.
// Så peger den blå knap på det sikre valg, når vinduet selv advarer om et tab
// (418. gennemsyn). Uden risiko er "Overskriv mine" fremhævet som før.
const overwriteLoses = computed(() =>
    collisionNames.value.some(c => c.lost > 0 || c.lostStudents > 0 || c.lostGroups || c.lostAgreements > 0));

function resolveCollision(mode) {
    const done = collisionDialog.value.resolve;
    collisionDialog.value = { open: false, valid: [], invalid: [], collisions: [], sessionsAtRisk: [], studentsAtRisk: [], groupsAtRisk: [], agreementsAtRisk: [], renamedHere: [] };
    if (done) done(mode);
}

/**
 * Læs en tekstfil med det tegnsæt, den faktisk er gemt i. `file.text()`
 * afkoder altid som UTF-8; selve valget af tegnsæt står i `decodeTextFile`
 * (csv.js), så det kan testes med rigtige bytes.
 *
 * @returns {Promise<{ text: string, note: string|null }>}
 */
async function readTextFile(file) {
    return decodeTextFile(await file.arrayBuffer());
}


/** @returns {Promise<string[]>} filnavnene på de klasser, der blev oprettet */
async function importExcelOrCsv(excelFiles, options) {
    const created = [];
    // Én pr. fil, der ikke blev til en klasse, og én pr. klasse, der blev
    // oprettet. Teksterne laves af importReceipt.js.
    const failures = [];
    const imported = [];

    // Excel-biblioteket ligger i src/vendor/ og ikke i package.json, fordi
    // npm's nyeste udgave (0.18.5) har to kendte huller i netop fil-parsningen.
    // Se src/vendor/README.md.
    let XLSX;
    try {
        XLSX = await import('../../vendor/xlsx.mjs');
    } catch (e) {
        errorMessage.value = (await reportPartUnavailable(e, EXCEL_UNAVAILABLE_MESSAGE)) || honestAboutSaving(NEW_BUILD_MESSAGE);
        return created;
    }

    // Det, der gælder hele filen: hvilke ark der blev til klasser (603.).
    const fileNotes = [];

    // Opret én klasse ud fra en fil eller et ark. `label` er det, en fejl får
    // foran sig: filnavnet, og arket, når læreren valgte flere.
    async function createFrom(file, label, name, content, important, info) {
        const res = await api.createClassFromPaste(name, content, options.hasHeaders);
        if (res.error) {
            console.error(`Fejl ved ${label}:`, res.error);
            failures.push({ file: label, reason: res.error });
            return;
        }
        if (res.filename) created.push(res.filename);
        // En fil har intet udsnit: noten om ens navne skal med her
        // (createClass, 456. gennemsyn).
        imported.push({
            file: file.name,
            className: res.name,
            important: [...important, ...res.notes.important, ...(res.sameNames ? [res.sameNames] : [])],
            info: [...res.notes.info, ...info],
        });
    }

    for (const file of excelFiles) {
        if (disposed) break;
        try {
            const ext = file.name.split('.').pop().toLowerCase();
            // Regneark går ad SheetJS-vejen. .csv, .tsv og .txt (Excels
            // "Unicode-tekst") er tekst og går ad tekstvejen.
            const isExcel = SHEET_EXTENSIONS.includes(ext);
            const baseName = options.className || file.name.replace(IMPORT_FILE, '');

            // Beskeder om, hvordan filen blev læst. De skal frem, uanset om
            // createClass() selv har noget at sige om indholdet.
            //
            // `important` er det, læreren skal se efter (skjulte rækker og
            // kolonner, gættede kolonnenavne, ens navne). Det står øverst i
            // beskeden, før det, importen selv har ordnet (`info`): en sprunget
            // titellinje, de flettede celler, og til sidst hvilket ark der blev
            // importeret, som hun selv har valgt sekunder før. En lang besked
            // ruller, og uden en synlig rullebjælke (macOS) ses det nederste
            // ikke. Rækkefølgen på tværs af filer: importReceipt.js.

            // En .xls kan være ren tekst (readSheetFile). Så går den ad
            // tekstvejen som en .csv, og der er ingen arbejdsbog (`wb`).
            let read;
            let buffer = null;
            if (isExcel) {
                buffer = await file.arrayBuffer();
                if (disposed) break;
                read = readSheetFile(buffer, XLSX);
            } else read = await readTextFile(file);
            if (!read.wb) {
                if (disposed) break;
                await createFrom(file, file.name, baseName, read.text, read.note ? [read.note] : [], []);
                continue;
            }

            const wb = read.wb;
            // SheetJS ser ikke, hvad der er skjult i en .ods. Det læses
            // her og skrives ind, som var det en .xlsx (odsHiddenParts).
            if (ext === 'ods') {
                const xml = odsContentXml(buffer, XLSX.CFB);
                if (xml) markOdsHidden(wb, odsHiddenParts(xml), XLSX.utils);
            }
            // Kun ark med data, og ikke skjulte ark (sheetsToOffer i importData.js).
            const names = sheetsToOffer(wb);
            if (names.length === 0) {
                failures.push({ file: file.name, reason: 'regnearket indeholder ingen data.' });
                continue;
            }
            // Ét ark med data er normaltilfældet og spørges der ikke om. Ved
            // flere vælger læreren, og hvert valgt ark bliver sin egen klasse.
            const asked = names.length > 1;
            const chosen = asked ? await askForSheets(file.name, names) : names;
            // Læreren annullerede. Filen springes over uden at tælle som en
            // fejl, for det var et bevidst valg.
            if (!chosen?.length) continue;
            const others = names.length - chosen.length;
            const several = chosen.length > 1;
            const classNames = asked ? classNamesForSheets(chosen, baseName, options.typedName) : [baseName];
            const before = imported.length;

            for (const [i, sheetName] of chosen.entries()) {
                if (disposed) break;
                const label = several ? `${file.name}, arket "${sheetName}"` : file.name;
                // Et ark, der ikke kan læses, må ikke tage de andre valgte med sig.
                try {
                    const sheet = wb.Sheets[sheetName];
                    // Tæl rækker med indhold, ikke højeste rækkenummer. CSV'en må
                    // kun gennemløbe faktiske rækker/kolonner, aldrig arkets !ref.
                    // sheetToImport giver plads til en titel og kolonnenavne
                    // over eleverne (importData.js).
                    // Flettede celler udfyldes nedad (fillMergedCells i importData.js).
                    const { csv, errorCells, mergedFilled } = sheetToImport(sheet, XLSX.utils, MAX_ROWS_PER_CLASS, usesDate1904(wb));
                    // Skjulte eller filtrerede rækker og skjulte kolonner kommer
                    // med. En fil har intet udsnit, så det skal siges her.
                    // Fejlceller (#I/T, #DIVISION/0!) er sat ind som tomme.
                    const important = [hiddenSheetNote(sheet, XLSX.utils), errorCellsNote(errorCells)].filter(Boolean);
                    const info = [mergedCellsNote(mergedFilled)].filter(Boolean);
                    if (asked && !several) {
                        info.push(`Arket "${sheetName}" blev importeret${classNames[i] === baseName ? '' : ', og klassen har navn efter arket'}. ` + (others === 1
                            ? 'Det andet ark i filen blev ikke rørt.'
                            : `De ${others} andre ark i filen blev ikke rørt.`));
                    }
                    await createFrom(file, label, classNames[i], csv, important, info);
                } catch (err) {
                    console.error(`Fejl ved ${label}:`, err);
                    failures.push({ file: label, reason: String(err.message || err) });
                }
            }
            const made = imported.slice(before).map(c => c.className);
            if (several && made.length > 0) fileNotes.push({ file: file.name, note: sheetsNote(made, others) });
        } catch (err) {
            console.error(`Fejl ved fil ${file.name}:`, err);
            failures.push({ file: file.name, reason: String(err.message || err) });
        }
    }

    const notes = importNotesText(imported, fileNotes);
    if (notes) window.notifyInfo?.(notes);

    if (failures.length > 0) {
        errorMessage.value = `${imported.length} oprettet, men ${failures.length} fejlede:\n${importFailuresText(failures)}`;
        // Beskeden skal overleve, at en delvis succes åbner den nye klasse.
        window.notifyError?.(errorMessage.value);
    } else if (imported.length > 0) {
        window.notifySuccess?.(`${plural(imported.length, 'klasse', 'klasser')} oprettet!`);
    }
    return created;
}

// ── Genkend elevlister fra Lectio ──
// Klassekoden efter navnet fjernes automatisk: "Navn Efternavn, 3se3 01 (3se3)".
// Fra lektionens side og fra "Lærere og elever" springes sidens øvrige tekst
// og læreren over. Selve genkendelsen bor i lectio.js, hvor den er testet.

// Hvad bliver der gjort med det indsatte? planPaste() (importData.js) afgør,
// om det er Lectio, og "Opret klasse" spørger det samme sted.
const pastePlan = computed(() =>
    activeImportMode.value === 'paste' && rawData.value.trim()
        ? planPaste(rawData.value)
        : null
);
const lectioRead = computed(() => pastePlan.value?.lectio || null);

// Mærket under feltet: hvor mange elever, før læreren trykker "Opret klasse".
const lectioBadgeText = computed(() => {
    const read = lectioRead.value;
    if (!read) return '';
    const n = read.names.length;
    let text = `Lectio-liste genkendt: ${n} ${n === 1 ? 'elev' : 'elever'}. Kun navnene kommer med`;
    if (read.skipped > 0) {
        text += `; ${read.skipped} ${read.skipped === 1 ? 'linje' : 'linjer'} fra Lectios side`
            + ' (fx overskrifter, lærere og optællingen) springes over';
    }
    // Lærerens egen liste i samme felt (fx Navn + Køn fra Excel): kun navnet
    // kommer med, og det skal læreren vide.
    if (read.trimmed > 0) {
        text += `; ${read.trimmed} ${read.trimmed === 1 ? 'linje havde' : 'linjer havde'} flere kolonner,`
            + ' og kun den første (navnet) kommer med';
    }
    // Samme elev (navn og nummer) på to kopierede sider: kun med én gang
    // (readLectio, 454. gennemsyn).
    if (read.repeated > 0) {
        text += `; ${read.repeated} ${read.repeated === 1 ? 'elev stod' : 'elever stod'} to gange`
            + ' med samme navn og nummer og kommer kun med én gang';
    }
    return text + '.';
});

// ── Udsnittet: "Sådan bliver klassen" ──
// Klassen står, som den bliver, under feltet, mens man indsætter og retter:
// kolonnenavnene, de første elever og de samme advarsler, som ellers først
// kommer bagefter. Udsnittet siger også, om første linje er brugt som
// kolonnenavne, og hvordan man ændrer det. Det laves af readClassText(), den
// samme funktion, som opretter klassen (classStore.createClass), så det kan
// ikke vise noget andet end det, der bliver oprettet.
const PREVIEW_ROWS = 6;
const PREVIEW_COLS = 6;
const preview = computed(() => {
    const plan = pastePlan.value;
    if (!plan) return null;
    const read = readClassText(plan.content, plan.hasHeaders, MAX_ROWS_PER_CLASS);
    if (read.error) return { error: read.error };
    const columns = read.headers.slice(0, PREVIEW_COLS);
    // De første elever og den SIDSTE. Rod nederst i en liste (en sumlinje,
    // "Antal elever: 29", en note) ville ellers gemme sig i "… og 1 elev
    // mere" og blive oprettet som en elev (342. gennemsyn).
    const shownRows = read.data.length > PREVIEW_ROWS
        ? [...read.data.slice(0, PREVIEW_ROWS - 1), read.data[read.data.length - 1]]
        : read.data;
    return {
        count: read.data.length,
        usedHeaders: read.usedHeaders,
        allColumns: read.headers,
        columns,
        hiddenColumns: read.headers.length - columns.length,
        rows: shownRows.map(row => columns.map(c => String(row[c] ?? ''))),
        // Elever, der ikke vises: de står mellem de første og den sidste.
        moreRows: read.data.length - shownRows.length,
        warnings: read.warnings,
        // Den kolonne, der står på gruppekortene: samme valg som ved
        // oprettelsen (createClass), ikke bare den første. Før kiggede
        // navnenoten på første kolonne, fx "Nr." eller "Køn" (kritisk
        // gennemgang 15/12, F1).
        nameColumn: pickDisplayColumn(read.headers, read.data) ?? read.headers[0],
        // To elever med samme navn kan ikke skelnes bagefter ((248)).
        sameNames: sameNameNote(read.data, pickDisplayColumn(read.headers, read.data) ?? read.headers[0], read.headers),
    };
});

// "Opret klasse" står fast nederst på skærmen, når der ikke er noget at se
// efter i udsnittet (645., Kenneths ja 25/12 2026). Udsnittet er højt, og på en
// bærbar lå knappen under kanten. Er der en advarsel, en note om ens navne
// eller en fejl, står knappen under udsnittet som før, så den ikke kan trykkes,
// uden at teksten har været på skærmen.
const createButtonStuck = computed(() => pasteTarget.value === 'new' && !!preview.value
    && !preview.value.error && preview.value.warnings.length === 0 && !preview.value.sameNames);

// ── Erstat elevlisten (forslag 341) ──
// Den indsatte liste kan også erstatte elevlisten i den klasse, der er åben,
// i stedet for at blive en ny klasse. Eleverne parres på navnet
// (replaceList.js): de, der bliver, beholder deres række og dermed celler,
// grupper og aftaler; nye kommer til; udmeldte forsvinder. Kun den åbne
// klasse, så alt går gennem klassens eget gem (autoSave) og fortryd-stakken.
const openClass = computed(() => (state.currentClass?.filename ? state.currentClass : null));
// Har en anden fane klassen (classLock.js), kan elevlisten ikke erstattes
// her: intet ville blive gemt.
const openClassReadOnly = computed(() => !!openClass.value && state.classReadOnly
    && isClassReadOnly(openClass.value.filename));
// 'new' | 'replace'. Kommer læreren tilbage til en liste, der skulle erstatte
// elevlisten i NETOP den åbne klasse, står valget der stadig.
const pasteTarget = ref(rawData.value.trim() && openClass.value && !openClassReadOnly.value
    && draftReplaceFile.value === openClass.value.filename ? 'replace' : 'new');
watch(openClass, (cls) => { if (!cls) pasteTarget.value = 'new'; });
watch(openClassReadOnly, (ro) => { if (ro) pasteTarget.value = 'new'; });

const replacePlan = computed(() => {
    if (pasteTarget.value !== 'replace' || !openClass.value) return null;
    const plan = pastePlan.value;
    if (!plan) return null;
    const read = readClassText(plan.content, plan.hasHeaders, MAX_ROWS_PER_CLASS);
    if (read.error) return { error: read.error };
    const cls = openClass.value;
    const replace = bestReplacePlan(cls.data || [], cls.columns || [], read, state.displayColumn);
    // "Hansen, Bo" i én kolonne: læst med kommaet som skilletegn bliver navnet
    // delt, og eleven står både som ny og som udmeldt. Læst linje for linje
    // er det ét navn. Den udgave, hvor flest elever genkendes, bruges.
    const whole = wholeLinesCsv(plan.content);
    if (!replace.error && whole !== null) {
        const read2 = readClassText(whole, plan.hasHeaders, MAX_ROWS_PER_CLASS);
        const alt = read2.error ? null : bestReplacePlan(cls.data || [], cls.columns || [], read2, state.displayColumn);
        if (alt && !alt.error && alt.kept.length > replace.kept.length) {
            return { ...alt, warnings: read2.warnings || [], listHasHeaders: read2.usedHeaders };
        }
    }
    // Læsningens advarsler (en titel eller en sumlinje sprunget over, første
    // linje læst som kolonnenavne …) skal også ses her. Ellers står en elev,
    // der er blevet til kolonnenavne, bare under "Forsvinder" uden forklaring.
    return replace.error ? replace : { ...replace, warnings: read.warnings || [], listHasHeaders: read.usedHeaders };
});

// Hvilke kolonner parres? (2.9 i den kritiske gennemgang.) Listens kolonne
// vælges af listNameColumn i replaceList.js. Har listen ingen kolonnenavne,
// siger teksten, hvilken kolonne i rækken det er.
// Er navnet delt i flere kolonner (Fornavn og Efternavn), nævnes de alle.
function replaceMatchText(plan) {
    const quote = (cols) => {
        const q = cols.map(c => `"${c}"`);
        return q.length <= 1 ? q[0] : `${q.slice(0, -1).join(', ')} og ${q[q.length - 1]}`;
    };
    const listKeys = plan.listKeys?.length ? plan.listKeys : [plan.listName];
    const classKeys = plan.classKeys?.length ? plan.classKeys : [plan.nameColumn];
    const word = (keys) => (keys.length > 1 ? 'kolonner' : 'kolonne');
    const listSide = !plan.listHasHeaders ? (plan.listColumnNumber > 1 ? `listens kolonne nr. ${plan.listColumnNumber}` : 'listens første kolonne')
        : `listens ${word(listKeys)} ${quote(listKeys)}`;
    return `Eleverne kendes på navnet: ${listSide} mod klassens ${word(classKeys)} ${quote(classKeys)}.`;
}
// Elever med samme navn, der blev kendt på Hold eller Klasse (607.).
const replaceByHold = computed(() => byHoldNote(replacePlan.value));
// Navnet ud fra alle kolonnerne, der parres på (fx Fornavn og Efternavn).
const replaceNames = (rows, cols) => rows.map(r => rowName(r, cols) || '(uden navn)');

async function handleReplace() {
    const plan = replacePlan.value;
    const cls = openClass.value;
    if (isLoading.value || !plan || plan.error || plan.ambiguous.length || !cls) return;
    if (isClassReadOnly(cls.filename)) {
        errorMessage.value = READ_ONLY_MESSAGE;
        revealError();
        return;
    }
    if (plan.order.length === 0) {
        errorMessage.value = 'Listen har ingen elever.';
        revealError();
        return;
    }
    errorMessage.value = '';
    // Knappen er spærret, mens der gemmes, som ved "Opret klasse". Et ekstra
    // klik undervejs ville ellers lægge endnu et trin på fortryd-stakken.
    isLoading.value = true;
    let saved = true;
    let nothingChanged = false;
    try {
        // En celle, læreren er ved at rette i elevlisten, gemmes først, så den
        // ikke skrives oven i den nye liste bagefter.
        flushPendingEdits();
        pushUndo();
        const data = applyReplacePlan(plan, cls.columns || []);
        ensureRowIds(data);
        cls.data = data;
        // Var listen den samme som klassens (samme elever, celler og
        // rækkefølge), er intet ændret, og billedet smides væk igen (557.).
        nothingChanged = discardLastUndoIfUnchanged();
        pruneSelection();
        // De udmeldte står videre i grupperne med navn og spøgelses-mærke,
        // ikke som "(uden navn)" (forslag W1).
        ghostRemovedStudents(plan.removed);
        const res = await autoSave();
        // Lageret var fuldt (518. gennemsyn). Den nye liste står på skærmen,
        // som enhver anden ændring i elevlisten, og den røde besked om fuldt
        // lager er allerede vist (safeStorageSet). Gemmet prøves igen, når
        // læreren gør plads (retryFailedSave). Før stod klassens korte tekst
        // "Lagerplads fuld! Slet nogle klasser." også ved knappen, altså to
        // røde beskeder, og udsnittet sagde bagefter "0 nye", fordi listen
        // allerede var skiftet på skærmen. Nu ingen grøn kvittering, og
        // visningen går til elevlisten, hvor listen står og kan fortrydes.
        // Andre fejl (fx klassen er slettet i en anden fane) har ingen anden
        // besked og står stadig ved knappen.
        saved = !(res && res.error);
        if (res && res.error && !res.storageFull) {
            errorMessage.value = res.error;
            return;
        }
    } finally {
        isLoading.value = false;
        revealError();
    }
    const name = cls.name || 'klassen';
    if (saved) {
        window.notifySuccess?.(`Elevlisten i ${name} er erstattet: ${plural(plan.kept.length, 'elev bliver', 'elever bliver')}, `
            + `${plan.added.length} ${plan.added.length === 1 ? 'ny' : 'nye'} og ${plan.removed.length} fjernet. `
            + (nothingChanged ? 'Listen var den samme, så intet er ændret.' : 'Fortryd med Ctrl+Z i elevlisten.'));
    }
    rawData.value = '';
    pasteTarget.value = 'new';
    state.navView = 'class';
    state.classViewTab = 'students';
}

// ── Indsat tekst ──

const handlePasteSubmit = async () => {
    if (isLoading.value) return;
    if (!uploadClassName.value.trim()) return showFieldError('name', 'Skriv et navn til klassen.');
    if (!rawData.value.trim()) return showFieldError('data', 'Indsæt eller skriv klasselisten her.');
    clearFieldError();

    isLoading.value = true;
    errorMessage.value = '';

    try {
        // Samme plan som udsnittet: ved Lectio kun navnene, uden overskrifter.
        const plan = planPaste(rawData.value);
        const res = await api.createClassFromPaste(uploadClassName.value, plan.content, plan.hasHeaders);
        if (res.error) {
            errorMessage.value = res.error;
        } else {
            announceClassCreated(res.filename);
            if (window.notifySuccess) window.notifySuccess('Klasse oprettet!');
            if (res.warning && window.notifyInfo) window.notifyInfo(res.warning);
            rawData.value = '';
            uploadClassName.value = '';
        }
    } catch (err) {
        errorMessage.value = 'Fejl ved oprettelse: ' + err.message;
    } finally {
        isLoading.value = false;
        revealError();
    }
};

// ── Hent skabelon ──

async function downloadTemplate() {
    // Se src/vendor/README.md for, hvorfor biblioteket ligger i repo'et.
    // Kan delen ikke hentes (ingen forbindelse, eller en gammel fane efter en
    // ny udgave), skal læreren have en besked, ikke en fejl i konsollen.
    let XLSX;
    try {
        XLSX = await import('../../vendor/xlsx.mjs');
    } catch (e) {
        console.error(e);
        await reportPartUnavailable(e, EXCEL_UNAVAILABLE_MESSAGE);
        return;
    }
    const wb = XLSX.utils.book_new();

    const templateData = [
        // Tredje kolonne er et eksempel på en almindelig datakolonne, som
        // regler kan bruge. Den hedder ikke "Emne", for det ord bruger Grupper
        // om gruppernes emner.
        ['Navn', 'Køn', 'Fag'],
        ['Anna Jensen', 'K', 'Biologi'],
        ['Mikkel Hansen', 'M', 'Fysik'],
        ['Sofie Nielsen', 'K', 'Biologi'],
        ['Oliver Pedersen', 'M', 'Kemi'],
        ['Ida Larsen', 'K', 'Fysik'],
    ];

    const ws = XLSX.utils.aoa_to_sheet(templateData);
    ws['!cols'] = [{ wch: 20 }, { wch: 6 }, { wch: 12 }];

    XLSX.utils.book_append_sheet(wb, ws, 'Elever');
    XLSX.writeFile(wb, 'Grupper_skabelon.xlsx');
}

</script>

<template>
<div class="import-container">

    <div class="actions-header">
        <p class="description">
            Vælg hvordan du vil importere data. Du kan altid tilføje/rette data senere.
        </p>
        <!-- aria-pressed: de to knapper skifter hele importformen, og en
             skærmlæser skal kunne høre, hvilken der er valgt. -->
        <div class="toggle-mode" role="group" aria-label="Sådan importeres data">
            <button :class="{ active: activeImportMode === 'paste' }" :aria-pressed="activeImportMode === 'paste'" :disabled="isLoading" @click="activeImportMode = 'paste'">
                 <ClipboardPaste :size="16" style="margin-inline-end:6px; vertical-align:-3px;" /> Indsæt tekst / Excel
            </button>
            <button :class="{ active: activeImportMode === 'drop' }" :aria-pressed="activeImportMode === 'drop'" :disabled="isLoading" @click="activeImportMode = 'drop'">
                <FileUp :size="16" style="margin-inline-end:6px; vertical-align:-3px;" /> Upload fil eller gendan backup
            </button>
        </div>
    </div>

    <!-- 1. Slip filer -->
    <div v-if="activeImportMode === 'drop'" class="import-body">
         <input type="file" ref="createFileInput" accept=".json, .csv, .tsv, .txt, .xlsx, .xls, .ods" multiple style="display:none" @change="onFileSelected">

         <!-- Ingen filer endnu -->
         <div v-if="uploadFiles.length === 0"
              class="drop-zone"
              :class="{ 'drag-over': isDragging }"
              @click="triggerFileSelect"
              @dragover="onDragOver"
              @dragenter="onDragOver"
              @dragleave="onDragLeave"
              @drop="onDrop">
            <div class="drop-icon"><FolderUp :size="48" style="opacity:0.8;" /></div>
            <h3>Klik eller træk filer her</h3>
            <p class="drop-hint">Understøtter: Excel (.xlsx), LibreOffice (.ods), CSV, tekst (.txt, .tsv) eller Backup (.json). Højst {{ MAX_FILE_MB }} MB, en backup højst {{ MAX_BACKUP_MB }} MB</p>
            <button class="btn secondary">Vælg filer fra computer</button>
         </div>

         <!-- Valgte filer -->
         <div v-else class="file-list">
            <div class="file-header">
                <strong>{{ plural(uploadFiles.length, 'fil', 'filer') }} valgt</strong>
                <button class="text-btn" :disabled="isLoading" @click="uploadFiles = []; triggerFileSelect()">Skift filer</button>
            </div>

            <div class="files-preview">
                <div v-for="f in uploadFiles" :key="f.name" class="file-item">
                    <FileText :size="14" style="margin-inline-end:6px; vertical-align:-2px;" /> {{ f.name }}
                </div>
            </div>

            <!-- Backup (.json) bærer selv klassens navn. Feltet gælder kun Excel/CSV -->
            <div class="form-group" v-if="uploadFiles.length === 1 && !/\.json$/i.test(uploadFiles[0].name)">
               <label for="import-class-name-file">Klassens navn (valgfrit, ellers bruges filnavnet eller arkets navn)</label>
               <input id="import-class-name-file" v-model="uploadClassName" :disabled="isLoading" type="text" class="input-full" placeholder="F.eks. 1.g Dansk">
            </div>

         </div>

         <div class="bottom-actions">
            <div class="template-section">
                <span>Mangler du en skabelon?</span>
                <a href="#" @click.prevent="downloadTemplate">Download Excel-skabelon</a>
            </div>
             <button class="btn primary large" @click="handleImport" :disabled="isLoading || uploadFiles.length === 0">
                {{ isLoading ? 'Behandler...' : 'Importér filer' }}
            </button>
         </div>
    </div>

    <!-- Vinduet, når en backup rammer en klasse, der findes -->
    <dialog ref="collisionDialogEl" class="collision-dialog" @cancel.prevent="resolveCollision('cancel')" @keydown.esc.stop @keydown.tab.stop>
        <div v-if="collisionDialog.open" class="collision-content">
            <h3>Disse klasser findes allerede</h3>
            <p>
                Klasserne findes allerede i browseren, eller de står flere gange i backup-filen:
            </p>
            <ul class="collision-list">
                <li v-for="c in collisionNames" :key="c.filename">
                    {{ c.name }}
                    <span v-if="c.backupName" class="collision-renamed">
                        Omdøbt siden backuppen, hvor den hedder "{{ c.backupName }}".
                    </span>
                    <span v-if="c.lostStudents > 0" class="collision-risk collision-risk--students">
                        {{ plural(c.lostStudents, 'elev', 'elever') }} i klassen er ikke i backup-filen
                        og forsvinder ved Overskriv mine.
                    </span>
                    <span v-if="c.lostGroups" class="collision-risk collision-risk--groups">
                        {{ c.lostGroups }} i klassen er ikke i backup-filen og forsvinder ved Overskriv mine.
                    </span>
                    <span v-if="c.lostAgreements > 0" class="collision-risk collision-risk--agreements">
                        {{ plural(c.lostAgreements, 'aftale', 'aftaler') }} i klassen er ikke i backup-filen
                        og forsvinder ved Overskriv mine.
                    </span>
                    <span v-if="c.lost > 0" class="collision-risk">
                        {{ plural(c.lost, 'gemt session', 'gemte sessioner') }} i Historik er ikke i backup-filen
                        og forsvinder ved Overskriv mine.
                    </span>
                </li>
            </ul>
            <p>Hvad skal der ske med dem?</p>
            <div class="collision-actions">
                <button class="btn secondary" @click="resolveCollision('skip')">Spring over (behold mine)</button>
                <button class="btn" :class="overwriteLoses ? 'primary' : 'secondary'" @click="resolveCollision('rename')">Importér som kopi</button>
                <button class="btn" :class="overwriteLoses ? 'secondary' : 'primary'" @click="resolveCollision('overwrite')">Overskriv mine</button>
                <button class="btn ghost" @click="resolveCollision('cancel')">Annuller</button>
            </div>
        </div>
    </dialog>

    <!-- Ark-vælger: kun når regnearket har mere end ét ark med indhold -->
    <dialog ref="sheetDialogEl" class="collision-dialog" @cancel.prevent="resolveSheets(null)" @keydown.esc.stop @keydown.tab.stop>
        <div v-if="sheetDialog.open" class="collision-content">
            <h3>Hvilket ark indeholder klassen?</h3>
            <p>
                "{{ sheetDialog.filename }}" indeholder {{ sheetDialog.sheets.length }} ark med data.
                Sæt flueben ved det ark, eleverne står på. Vælger du flere, bliver hvert ark til sin egen klasse.
                De øvrige rører vi ikke.
            </p>
            <ul class="collision-list sheet-choices">
                <li v-for="name in sheetDialog.sheets" :key="name">
                    <label>
                        <input type="checkbox" :value="name" v-model="sheetDialog.selected">
                        <span>{{ name }}</span>
                    </label>
                </li>
            </ul>
            <div class="collision-actions">
                <button class="btn primary" :disabled="!sheetDialog.selected.length" @click="resolveSheets(sheetDialog.selected)">
                    {{ sheetDialog.selected.length > 1 ? `Importér ${sheetDialog.selected.length} ark` : 'Importér dette ark' }}
                </button>
                <button class="btn ghost" @click="resolveSheets(null)">Spring filen over</button>
            </div>
        </div>
    </dialog>

    <!-- 2. Indsæt tekst -->
    <div v-if="activeImportMode === 'paste'" class="import-body">
          <!-- Ny klasse eller ny elevliste i den åbne klasse (forslag 341). -->
          <div v-if="openClass" class="form-group paste-target" role="radiogroup" aria-label="Hvad skal listen bruges til">
            <label class="paste-target__option">
              <input v-model="pasteTarget" type="radio" value="new" :disabled="isLoading"> Opret en ny klasse
            </label>
            <label class="paste-target__option">
              <input v-model="pasteTarget" type="radio" value="replace" :disabled="isLoading || openClassReadOnly"> Erstat elevlisten i {{ openClass.name }}
            </label>
            <p v-if="openClassReadOnly" class="paste-target__note">{{ openClass.name }} er åben i en anden fane, så elevlisten kan kun erstattes dér.</p>
          </div>

          <div v-if="pasteTarget === 'new'" class="form-group">
            <label for="import-class-name-paste">Klassens navn</label>
            <input id="import-class-name-paste" ref="pasteNameInput" v-model="uploadClassName" :disabled="isLoading" type="text" placeholder="F.eks. 1.g Dansk" autofocus class="input-full" @input="clearFieldError">
            <div v-if="fieldError.field === 'name'" class="error-msg error-msg--field">{{ fieldError.text }}</div>
          </div>

          <div class="form-group">
            <label for="import-raw-data">Data (Indsæt celler fra Excel/Sheets eller Lectio)</label>
            <p class="data-hint">
                Format: Hver linje er en elev. Kolonner adskilles med tabulator (fra Excel/Sheets), komma eller semikolon.
                <br>Eksempel: <code>Navn [TAB] Køn [TAB] Info</code> eller <code>Navn, Køn, Info</code>
                <br>Fra Lectio: kopiér elevlisten fra en lektion eller fra siden "Lærere og elever", og indsæt den her. Kun navnene kommer med.
            </p>
            <textarea id="import-raw-data" ref="pasteDataInput" v-model="rawData" @input="clearFieldError" placeholder="Navn	Køn	Info
Elev 1	M	...
Elev 2	K	..." class="input-full textarea-data"></textarea>
            <div v-if="fieldError.field === 'data'" class="error-msg error-msg--field">{{ fieldError.text }}</div>
            <div v-if="lectioRead" class="lectio-badge" role="status">
                <svg class="hi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="inline-size:13px;block-size:13px;flex-shrink:0;vertical-align:-2px;"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                {{ lectioBadgeText }}
            </div>
          </div>

          <!-- Udsnittet: klassen, som den bliver (readClassText, samme læsning
               som "Opret klasse"). Opdateres, mens læreren retter i feltet. -->
          <!-- Hvad sker der med den åbne klasse? Vises, før læreren trykker. -->
          <section v-if="replacePlan" class="paste-preview replace-preview" aria-labelledby="replace-preview-title" aria-live="polite">
            <h4 id="replace-preview-title" class="paste-preview__title">Sådan ændres {{ openClass.name }}</h4>
            <p v-if="replacePlan.error" class="paste-preview__error">{{ replacePlan.error }}</p>
            <template v-else>
              <p class="paste-preview__summary">
                {{ plural(replacePlan.kept.length, 'elev bliver', 'elever bliver') }} ·
                {{ replacePlan.sureAdded.length }} {{ replacePlan.sureAdded.length === 1 ? 'ny' : 'nye' }} ·
                {{ replacePlan.sureRemoved.length }} forsvinder<template v-if="replacePlan.ambiguous.length"> ·
                {{ replacePlan.ambiguous.length }} {{ replacePlan.ambiguous.length === 1 ? 'navn' : 'navne' }} i tvivl</template>
              </p>
              <!-- Intet navn passer: typisk den forkerte klasse, eller navnene
                   står ikke i listens første kolonne (fx et løbenummer). -->
              <p v-if="!replacePlan.kept.length && !replacePlan.ambiguous.length && replacePlan.sureRemoved.length" class="paste-preview__error replace-preview__no-match">
                Ingen af navnene i listen passer med eleverne i {{ openClass.name }}. Er det den rigtige klasse, og står navnene i listens første kolonne?
              </p>
              <p v-if="replacePlan.ambiguous.length" class="paste-preview__error replace-preview__ambiguous">
                {{ replacePlan.ambiguous.length === 1 ? 'Dette navn' : 'Disse navne' }} står mere end én gang i klassen eller i listen:
                {{ endSentence(replacePlan.ambiguous.join(', ')) }} grup.dk kan ikke vide, hvem der er hvem.
                Skriv et mellemnavn eller et forbogstav i elevlisten og i teksten, og prøv igen.
                Eller giv både klassen og listen en kolonne, der hedder Klasse eller Hold, og som skiller dem ad.
              </p>
              <p v-if="replaceByHold" class="replace-preview__list replace-preview__by-hold">
                <strong>{{ replaceByHold.label }}</strong> {{ replaceByHold.names }}. {{ replaceByHold.note }}
              </p>
              <p v-if="replacePlan.sureAdded.length" class="replace-preview__list">
                <strong>Nye:</strong> {{ replaceNames(replacePlan.sureAdded, replacePlan.listKeys).join(', ') }}
              </p>
              <p v-if="replacePlan.sureRemoved.length" class="replace-preview__list">
                <strong>Forsvinder:</strong> {{ replacePlan.sureRemoved.map(r => studentRowName(r, replacePlan.classKeys) || '(uden navn)').join(', ') }}
              </p>
              <ul v-if="replacePlan.warnings.length" class="paste-preview__warnings">
                <li v-for="(w, i) in replacePlan.warnings" :key="i">{{ w }}</li>
              </ul>
              <p v-if="replacePlan.blank" class="paste-preview__more">
                {{ replacePlan.blank }} {{ replacePlan.blank === 1 ? 'linje uden navn springes' : 'linjer uden navn springes' }} over.
              </p>
              <p class="paste-preview__hint">
                <span class="replace-preview__match">{{ replaceMatchText(replacePlan) }}</span>
                {{ replaceCellsNote(replacePlan).join(' ') }}
                <template v-if="replacePlan.sureRemoved.length">De, der forsvinder, mister deres celler, og deres aftaler gælder ikke længere.</template>
                Er et navn stavet anderledes i listen, står eleven både under Nye og Forsvinder; ret så stavemåden først.
                Opskriften, emnerne og Historik bliver, som de er. Du kan fortryde med Ctrl+Z i elevlisten.
              </p>
            </template>
          </section>

          <section v-if="preview && pasteTarget === 'new'" class="paste-preview" aria-labelledby="paste-preview-title" aria-live="polite">
            <h4 id="paste-preview-title" class="paste-preview__title">Sådan bliver klassen</h4>
            <p v-if="preview.error" class="paste-preview__error">{{ preview.error }}</p>
            <template v-else>
              <p class="paste-preview__summary">
                {{ preview.count }} {{ preview.count === 1 ? 'elev' : 'elever' }} ·
                {{ preview.allColumns.length === 1 ? 'kolonnen' : 'kolonnerne' }}
                {{ preview.allColumns.join(', ') }}
              </p>
              <p v-if="!lectioRead" class="paste-preview__headers">
                {{ preview.usedHeaders
                    ? 'Kolonnenavnene er taget fra teksten.'
                    : 'Der er ingen kolonnenavne i teksten. Første linje er en elev.' }}
                <template v-if="preview.usedHeaders && preview.allColumns.length > 1"> På gruppekortene står {{ preview.nameColumn }}.</template>
              </p>
              <div class="paste-preview__scroll">
                <table class="paste-preview__table">
                  <thead>
                    <tr><th v-for="(c, i) in preview.columns" :key="i" scope="col">{{ c }}</th></tr>
                  </thead>
                  <tbody>
                    <template v-for="(row, r) in preview.rows" :key="r">
                      <!-- Før den sidste elev: hvor mange der står imellem -->
                      <tr v-if="preview.moreRows && r === preview.rows.length - 1" class="paste-preview__gap">
                        <td :colspan="preview.columns.length">… {{ preview.moreRows }} {{ preview.moreRows === 1 ? 'elev' : 'elever' }} mere …</td>
                      </tr>
                      <tr>
                        <td v-for="(cell, i) in row" :key="i">{{ cell }}</td>
                      </tr>
                    </template>
                  </tbody>
                </table>
              </div>
              <p v-if="preview.hiddenColumns" class="paste-preview__more">
                {{ preview.hiddenColumns }} {{ preview.hiddenColumns === 1 ? 'kolonne' : 'kolonner' }} mere
              </p>
              <p v-if="preview.sameNames" class="paste-preview__headers paste-preview__same-names">{{ preview.sameNames }}</p>
              <ul v-if="preview.warnings.length" class="paste-preview__warnings">
                <li v-for="(w, i) in preview.warnings" :key="i">{{ w }}</li>
              </ul>
              <p class="paste-preview__hint">
                Ser det forkert ud? Ret teksten i feltet ovenfor, så ændres udsnittet med det samme. Slet fx en linje, der ikke er en elev<template v-if="!lectioRead && !preview.usedHeaders">. Er første linje kolonnenavne, så skriv "Navn" øverst i første kolonne; er den en elev, så skriv en ny første linje med "Navn"</template><template v-else-if="!lectioRead">. Står navnene i en anden kolonne, kan du vælge den under Vis i elevlisten bagefter</template>. Navnene kan også rettes i elevlisten bagefter.
              </p>
            </template>
          </section>

          <div class="bottom-actions" :class="{ 'bottom-actions--stuck': createButtonStuck }">
            <button v-if="pasteTarget === 'replace'" class="btn primary large" @click="handleReplace"
                    :disabled="isLoading || !replacePlan || !!replacePlan.error || replacePlan.ambiguous.length > 0">
              Erstat elevlisten
            </button>
            <button v-else class="btn primary large" @click="handlePasteSubmit" :disabled="isLoading">
              {{ isLoading ? 'Opretter...' : 'Opret klasse' }}
            </button>
          </div>
    </div>

    <div v-if="errorMessage" ref="errorEl" class="error-msg">{{ errorMessage }}</div>

</div>
</template>

<style scoped>
/* Valget mellem en ny klasse og en ny elevliste (forslag 341). */
.paste-target {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 18px;
}
.import-container .paste-target__note {
    flex-basis: 100%;
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ink-2);
}
.import-container .form-group .paste-target__option {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    /* Ikke formularens små mono-etiketter: det er et valg, ikke en overskrift. */
    font-family: inherit;
    font-size: 14px;
    font-weight: 500;
    letter-spacing: normal;
    text-transform: none;
    color: var(--ink);
    cursor: pointer;
}
.replace-preview__list {
    margin: 0 0 6px;
    font-size: 13px;
    color: var(--ink-2);
    overflow-wrap: anywhere;
}
.replace-preview__ambiguous { margin-block-end: 8px; }
/* Udsnittet "Sådan bliver klassen": en stille ramme med en tabel i mono-
   etiketter som resten af importen. Rammen ruller vandret, hvis klassen har
   mange kolonner. Siden selv gør ikke. */
.paste-preview {
    margin-block: 4px 18px;
    padding: 12px 14px;
    border: 1px solid var(--rule);
    border-radius: 8px;
    background: var(--paper-2);
}
.paste-preview__title {
    margin: 0 0 4px;
    font: 500 11px var(--mono);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-3);
}
.paste-preview__summary {
    margin: 0 0 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
    overflow-wrap: anywhere;
}
.paste-preview__headers {
    margin: -4px 0 8px;
    font-size: 12px;
    color: var(--ink-2);
}
/* Noten om ens navne står under tabellen, ikke lige under oversigten. */
.paste-preview__same-names {
    margin-block: 8px;
}
.paste-preview__scroll {
    overflow-x: auto;
}
.paste-preview__table {
    border-collapse: collapse;
    font-size: 12px;
    /* Kun så bred som indholdet. En generel tabelregel ville gøre den fuld
       bredde, så kolonnerne stod langt fra hinanden. */
    inline-size: auto;
}
.paste-preview__table th,
.paste-preview__table td {
    padding: 4px 12px 4px 0;
    text-align: start;
    white-space: nowrap;
    max-inline-size: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    border-block-end: 1px solid var(--rule);
}
.paste-preview__table th {
    font: 500 10px var(--mono);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-3);
}
.paste-preview__table td { color: var(--ink-2); }
/* Rækken mellem de første elever og den sidste: antallet imellem */
.paste-preview__table .paste-preview__gap td {
    color: var(--ink-3);
    font-style: italic;
}
.paste-preview__more {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--ink-3);
}
.paste-preview__warnings {
    margin: 10px 0 0;
    padding-inline-start: 10px;
    border-inline-start: 2px solid var(--color-warning);
    list-style: none;
    font-size: 12px;
    line-height: 1.45;
    color: var(--ink-2);
}
.paste-preview__warnings li + li { margin-block-start: 6px; }
.paste-preview__error {
    margin: 0;
    font-size: 13px;
    color: var(--color-error, var(--ink));
}
.paste-preview__hint {
    margin: 10px 0 0;
    font-size: 12px;
    color: var(--ink-3);
    text-wrap: pretty;
}

/* Formularens opbygning. Farver, kanter og flader står nederst i denne
   stil (Rolig). Vinduerne (sammenstød, ark-valg) styles helt herfra. */
.import-container {
    margin: 0 auto;
}

/* ── Hovedet ── */
.description { margin-block-end: 16px; }

.toggle-mode {
    border-radius: 10px;
}

.toggle-mode button {
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

/* ── Slip-feltet ── */
.drop-zone {
    padding-inline: 40px;
    text-align: center;
    cursor: pointer;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.drop-zone h3 { font-size: 14px; margin: 0 0 6px 0; }

.drop-icon { margin-block-end: 10px; }

.drop-hint { margin-block-end: 16px; font-size: 12px; }

/* ── Fillisten ── */
.file-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-block-end: 10px;
    font-size: 13px;
    font-weight: 600;
}

.text-btn {
    background: none;
    border: none;
    color: var(--primary);
    cursor: pointer;
    font-weight: 600;
    font-size: 12px;
}

.files-preview {
    display: flex;
    flex-direction: column;
    margin-block-end: 14px;
}

.file-item {
    font-size: 12px;
}

/* ── Felterne ── */
.form-group { margin-block-end: 16px; }
.form-group label {
    display: block;
    margin-block-end: 5px;
    text-transform: uppercase;
}

.input-full {
    inline-size: 100%;
    block-size: 34px;
    padding: 0 12px;
    border-radius: 8px;
    font-size: 13px;
    box-sizing: border-box;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}
.input-full:focus { outline: none; }

.textarea-data {
    block-size: 180px;
    padding: 10px 12px;
    font-family: 'SF Mono', monospace;
    font-size: 12px;
    resize: vertical;
}

.data-hint {
    font-size: 11px;
    margin-block-end: 6px;
    border-radius: 8px;
    line-height: 1.5;
}

code {
    background: var(--border-subtle);
    padding: 1px 4px;
    border-radius: 4px;
    font-family: 'SF Mono', monospace;
    font-size: 10px;
}

/* ── Knapperne nederst ── */
.bottom-actions {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-block-start: 20px;
    padding-block-start: 16px;
    gap: 16px;
}

/* Fast nederst (createButtonStuck). Ugennemsigtig, for udsnittet ruller bagved. */
.bottom-actions--stuck {
    position: sticky;
    inset-block-end: 0;
    z-index: 2;
    margin-block-start: 0;
    padding-block: 12px;
    background: var(--paper-2);
}

.template-section { font-size: 12px; }

.template-section a {
    font-weight: 600;
    text-decoration: none;
    margin-inline-start: 4px;
}
.template-section a:hover { text-decoration: underline; }

/* ── Knapper ── */
.btn {
    block-size: 36px;
    padding: 0 20px;
    font-weight: 600;
    cursor: pointer;
    font-size: 12px;
    transition-property: var(--ctl-transition);
    transition-duration: 0.2s;
}

.btn.primary:disabled { cursor: not-allowed; }

.btn.large { block-size: 38px; padding: 0 28px; font-size: 13px; inline-size: auto; flex-shrink: 0; }

.error-msg {
    margin-block-start: 16px;
    padding: 10px 14px;
    font-size: 12px;
    font-weight: 600;
}
/* Ved navnet eller tekstfeltet: tæt på det felt, den handler om */
.error-msg--field { margin-block-start: 6px; padding-block: 4px; }

/* ── Vinduet, når en backup rammer en klasse, der findes ── */
.collision-dialog {
    inline-size: min(480px, 92vw);
    max-block-size: 80dvh;
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 0;
    background: var(--bg-surface);
    box-shadow: 0 16px 48px oklch(0 0 0 / 18%);
}
.collision-dialog::backdrop {
    background: oklch(0.208 0.04 265.75 / 55%);
    backdrop-filter: blur(2px);
}
.collision-content {
    padding: 20px;
}
.collision-content h3 {
    margin: 0 0 8px 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--text-heading);
}
.collision-content p {
    margin: 6px 0;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.5;
}
.collision-list {
    margin: 8px 0 12px 0;
    padding: 8px 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    list-style: none;
    max-block-size: 140px;
    overflow-y: auto;
    font-size: 12px;
    /* Klassenavne og arknavne er almindelig tekst, ikke filnavne */
    font-family: inherit;
    color: var(--text-main);
}
.collision-list li {
    padding: 2px 0;
}
/* Elever og sessioner, der går tabt ved "Overskriv mine" (inspectBackup → studentsAtRisk, sessionsAtRisk). */
.collision-risk,
.collision-renamed {
    display: block;
    font-size: 0.85em;
    color: var(--text-muted);
}
.collision-actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-block-start: 14px;
}
.collision-actions .btn {
    inline-size: 100%;
    block-size: 38px;
    text-align: center;
}
.collision-actions .btn.ghost {
    background: transparent;
    color: var(--text-muted);
    border: none;
    margin-block-start: 4px;
}
.collision-actions .btn.ghost:hover {
    color: var(--text-main);
    text-decoration: underline;
}

.sheet-choices li {
    padding: 4px 0;
}
.sheet-choices label {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    /* Touch-mål: hele linjen skal kunne rammes, ikke kun feltet */
    min-block-size: 28px;
}

.lectio-badge {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-block-start: 6px;
    padding-block: 6px;
    font-size: 11px;
    line-height: 1.4;
}

/* ───────────── Farver, streger og skrift (Rolig) ─────────────
   Stod til 6/12 2026 under html.grup i app/screens/historik-filer.css og er
   flyttet hertil uændret. Reglerne begynder med .import-container og har derfor en
   klasse mere end opbygningen ovenfor, så de vinder over den, ligesom før.
   De skal stå sidst, så de også vinder, hvor der er lige mange klasser. */

/* Én læsebredde (960 px, midtstillet) for Historik, Import & backup og
   infosiderne */
.import-container { max-inline-size: 960px; }

.import-container .description { color: var(--ink-3); font-size: 13px; line-height: 1.6; }

/* "Upload fil" / "Indsæt tekst": tredje niveau, så endnu stillere end
   Importer/Eksporter: ingen hårlinje under rækken, kun en ink-streg under
   den valgte, og ikonerne i ink-3 */
.import-container .toggle-mode {
    background: transparent;
    padding: 0;
    gap: 20px;
    border-block-end: 0;
    display: flex;
}
.import-container .toggle-mode button {
    padding: 8px 2px 8px;
    border-radius: 0;
    border-block-end: 2px solid transparent;
    color: var(--ink-3);
    font-size: 13px;
    font-weight: 500;
    box-shadow: none;
    background: transparent;
    display: inline-flex;
    align-items: center;
    gap: 6px;
}
.import-container .toggle-mode button svg { color: var(--ink-3); }
.import-container .toggle-mode button:hover:not(:disabled) { color: var(--ink); }
.import-container .toggle-mode button.active {
    background: transparent;
    box-shadow: none;
    color: var(--ink);
    font-weight: 600;
    border-block-end-color: var(--ink);
}
.import-container .actions-header { margin-block-end: 28px; }

/* Upload-feltet: tynd stiplet hårlinje, ingen flade */
.import-container .drop-zone {
    background: transparent;
    border: 1px dashed var(--rule-2);
    border-radius: 10px;
    padding-block: 48px;
}
.import-container .drop-zone:hover,
.import-container .drop-zone.drag-over {
    background: oklch(var(--primary-lch) / 4%);
    border-color: var(--primary);
}
.import-container .drop-zone.drag-over { border-style: solid; }
.import-container .drop-zone h3 { color: var(--ink); font-weight: 600; }
.import-container .drop-icon { color: var(--ink-4); }
.import-container .drop-icon svg { opacity: 1 !important; /* inline opacity i ImportSection-markup */ stroke-width: 1.5; }
.import-container .drop-hint { color: var(--ink-3); }

/* Valgte filer: en liste med hårlinjer i stedet for kort i et kort */
.import-container .file-list {
    background: transparent;
    border: 0;
    border-radius: 0;
    padding: 0;
}
.import-container .file-header { color: var(--ink); }
.import-container .files-preview { gap: 0; border-block-start: 1px solid var(--rule); }
.import-container .file-item {
    background: transparent;
    border: 0;
    border-block-end: 1px solid var(--rule);
    border-radius: 0;
    padding: 12px 4px;
    color: var(--ink-2);
    font-weight: 500;
}

/* Formularfelter: bløde flader uden kasse-look; fokus er den blå ring */
.import-container .form-group label {
    font: 500 10px var(--mono);
    letter-spacing: 0.14em;
    color: var(--ink-3);
}
.import-container .input-full {
    background: var(--paper-2);
    border: 1px solid var(--rule);
    color: var(--ink);
    font-weight: 500;
}
.import-container .input-full:hover { background: var(--paper-2); border-color: var(--rule-2); }
.import-container .input-full:focus {
    background: var(--paper);
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-light);
}
.import-container .data-hint { background: transparent; padding: 0; color: var(--ink-3); }
.import-container .lectio-badge {
    background: transparent;
    border: 0;
    border-inline-start: 2px solid var(--primary);
    border-radius: 0;
    color: var(--ink-2);
    padding-inline: 10px;
    font-weight: 500;
}
.import-container .error-msg {
    background: transparent;
    border-inline-start: 2px solid var(--color-error, oklch(0.55 0.2 27));
    border-radius: 0;
    text-align: start;
    color: var(--ink-2);
}

/* Bunden: hårlinje over, skabelon som stille tekst til venstre, hovedhandlingen
   fyldt blå til højre. Når den ikke kan bruges, er den en blød grå flade, ikke
   en gennemsigtig blå, der ligner en tilstand halvvejs. */
.import-container .bottom-actions { border-block-start: 1px solid var(--rule); }
.import-container .template-section { color: var(--ink-3); }
.import-container .template-section a { color: var(--primary); }
.import-container .btn.primary {
    background: var(--primary);
    color: var(--paper);
    border: 0;
    box-shadow: none;
    border-radius: var(--radius-md);
}
/* Kantfarven: rolig-tema.css sætter den ved hover med en stærkere selektor.
   Kanten er 0 her, så det ses ikke, men farven holdes som før flytningen */
.import-container .btn.primary:hover:not(:disabled) { background: var(--primary-hover); border-color: currentColor; }
.import-container .btn.primary:disabled {
    background: var(--paper-3);
    color: var(--ink-4);
    opacity: 1;
}
.import-container .btn.secondary {
    background: var(--paper-3);
    border: 0;
    color: var(--ink-2);
    box-shadow: none;
    border-radius: var(--radius-md);
}
.import-container .btn.secondary:hover { background: var(--rule); color: var(--ink); }

/* Knapperne i Import & backup: 36 px / radius 8 som resten af appen */
.import-container .btn {
    min-block-size: 36px;
    border-radius: 8px;
}
</style>
