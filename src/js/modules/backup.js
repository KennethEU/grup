// backup.js: backup-filen ud og ind (Import & backup).
//
// exportClasses() samler de valgte klasser med deres grupper, emner og
// gemte sessioner. inspectBackup() gennemgår en fil uden at skrive noget, og
// restoreBackup() skriver den. Klasserne læses og gemmes gennem api.js
// (fetchClass, saveClassData), ligesom resten af appen gør. Backup-filen er
// lærerens eneste kopi: appen har ingen server.

import { cleanupClassStorage, readClassExtras, writeClassExtras, writeSessions } from './storage.js';
import { classStore, MAX_ROWS_IN_BACKUP } from './classStore.js';
import { keepShaped, isRuleShape, isSeparationShape } from './classShape.js';
import { fetchClass, saveClassData } from './api.js';
import { GROUPS_PREFIX, HISTORY_PREFIX } from './storageKeys.js';
import { claimClassForWrite, hasDeferredWrites, deferredWritesSettled } from './classLock.js';
import { teacherColumns } from './students.js';
import { sameNameKey } from './cells.js';
import { countLostAgreements } from './agreementLoss.js';
import { nameParts } from './headerWords.js';
import { SHORT_NAME_COLUMN, pickShortNameSource } from './shortNames.js';
import { studentRowName } from './replaceList.js';

const OPEN_ELSEWHERE = 'Klassen er åben i en anden fane.';

/**
 * Hent de valgte klasser i den form, backup-filen skal have.
 *
 * En klasse er mere end sit klasse-objekt. Grupperne, emnerne pr. gruppe og
 * de gemte sessioner ligger i deres egne localStorage-nøgler (se
 * readClassExtras i storage.js), og de skal med i backuppen. Appen har ingen
 * server, så filen er lærerens eneste kopi.
 *
 * Felterne lægges ved siden af klassens egne (`groups`, `groupTopics`,
 * `history`, `sessions`). Klassens eget `topics` er noget andet: det er
 * klassens emneliste, mens `groupTopics` er kortet fra gruppe til emne.
 */
export async function exportClasses(filenames) {
    try {
        const classesData = [];
        const warnings = [];
        for (const filename of filenames) {
            // fetchClass giver også filnavnet med, så gendannelsen kender det.
            const cls = await fetchClass(filename);
            // Filnavnet går med i svaret, så siden kan nævne klassen ved navn.
            // Klassen kan være slettet i en anden fane, og så kender lageret
            // ikke navnet længere, men det gør listen på siden.
            if (cls.error) return { error: cls.error, filename };

            const extras = readClassExtras(filename);
            if (extras.failed.length) warnings.push({ filename, parts: extras.failed });
            cls.groups = extras.groups;
            cls.groupTopics = extras.groupTopics;
            cls.history = extras.history;
            cls.sessions = extras.sessions;

            classesData.push(cls);
        }
        return { data: classesData, warnings };
    } catch (e) {
        console.error('[api] Backup-fejl:', e);
        return { error: 'Intern fejl: ' + (e && e.message) };
    }
}

/**
 * Renser et filnavn fra en backup, så en ødelagt eller håndredigeret fil ikke
 * kan snige mærkelige tegn ind, der vælter siden eller rammer vilkårlige
 * nøgler. Svarer til classStore._safeFilename.
 */
function sanitizeBackupFilename(name) {
    const stripped = String(name || '').replace(/[^a-z0-9æøåÆØÅ_.]/gi, '_').toLowerCase();
    const trimmed = stripped.replace(/^_+|_+$/g, '');
    if (!trimmed) return null;
    // Altid .csv, så koden bagefter ikke skal tage højde for andre endelser.
    return trimmed.endsWith('.csv') ? trimmed : trimmed.replace(/\.[a-z0-9]+$/i, '') + '.csv';
}

/**
 * Læser teksten i en backup-fil. Svarer { data } eller { error } med en
 * dansk begrundelse. Browserens egen fejl fra JSON.parse er på engelsk og
 * forskellig fra browser til browser ("Unexpected end of JSON input",
 * "JSON Parse error: Unexpected EOF"), og den siger ikke, at en tom eller
 * afkortet fil typisk er en hentning, der blev afbrudt.
 */
export function parseBackupText(text) {
    const raw = String(text ?? '');
    if (!raw.trim()) {
        return { error: 'filen er tom. Vælg en anden backup-fil.' };
    }
    try {
        return { data: JSON.parse(raw) };
    } catch {
        return { error: 'filen er ikke en hel backup. Den kan være afkortet, fx hvis hentningen blev afbrudt, '
            + 'eller ikke være en backup fra grup.dk. Vælg en anden backup-fil.' };
    }
}

/**
 * Tjekker, at en backup-indgang har den forventede form. Svarer null, hvis
 * alt er i orden, ellers en tekst, der siger, hvad der er galt.
 */
function validateBackupEntry(cls) {
    if (!cls || typeof cls !== 'object') return 'ikke et objekt';
    if (!cls.filename || typeof cls.filename !== 'string') return 'mangler filename';
    if (cls.data !== undefined && cls.data !== null && !Array.isArray(cls.data)) {
        return 'data skal være en liste';
    }
    if (Array.isArray(cls.data)) {
        // Samme to værn som import fra Excel/CSV (se classStore.createClass).
        //
        // En række, der ikke er et objekt, vælter senere: ensureRowIds() kan
        // ikke sætte et _rowId på et tal, og gruppedannelsen dør med en
        // teknisk fejl langt fra filen. Bedre at sige det her, hvor læreren
        // stadig ved, hvilken fil hen valgte.
        if (cls.data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
            return 'elevrækker skal være objekter';
        }
        // Uden en grænse kunne en håndredigeret eller ødelagt backup fylde hele
        // browserens lagerplads op med én klasse.
        if (cls.data.length > MAX_ROWS_IN_BACKUP) {
            return `for mange elever (${cls.data.length}, maks ${MAX_ROWS_IN_BACKUP})`;
        }
    }
    if (cls.rules !== undefined && cls.rules !== null && !Array.isArray(cls.rules)) {
        return 'rules skal være en liste';
    }
    // Kun den yderste form tjekkes her. Er listen der, men en enkelt aftale
    // har forkert form, lades netop den ude ved gendannelsen og nævnes i
    // kvitteringen (keepShaped i restoreBackup), ligesom "Undgå hinanden".
    // Før afviste en enkelt `null` eller et tal-id hele klassen med eleverne.
    if (cls.togetherGroups != null && !Array.isArray(cls.togetherGroups)) {
        return 'Skal sammen-aftaler skal være en liste';
    }
    if (cls.preferGroups != null && !Array.isArray(cls.preferGroups)) {
        return 'Gerne med én af-aftaler skal være en liste';
    }
    if (cls.separations !== undefined && cls.separations !== null && !Array.isArray(cls.separations)) {
        return 'separations skal være en liste';
    }
    if (cls.matrixRules !== undefined && cls.matrixRules !== null && !Array.isArray(cls.matrixRules)) {
        return 'matrixRules skal være en liste';
    }
    if (cls.topics !== undefined && cls.topics !== null && !Array.isArray(cls.topics)) {
        return 'topics skal være en liste';
    }
    // columnOrders er et opslag (kolonne -> rækkefølge), ikke en liste. En
    // håndredigeret fil med en liste her ville give Object.keys() tal-nøgler
    // og en rangering på kolonner, der ikke findes.
    if (cls.columnOrders !== undefined && cls.columnOrders !== null
        && (typeof cls.columnOrders !== 'object' || Array.isArray(cls.columnOrders))) {
        return 'columnOrders skal være et opslag pr. kolonne';
    }
    // scaleNotes er ikke elevdata, kun et forslag og et valg i Ranger. Har
    // feltet forkert form, gendannes klassen uden det (restoreBackup) i
    // stedet for at blive afvist.
    return null;
}

/** Filnavnene på klasserne, der allerede ligger i lageret (tom, hvis de ikke kan læses). */
async function existingFilenames() {
    return new Set(classStore.getClasses().map(c => c.filename));
}

/** Navnet, klassen har i menuen lige nu ('' når den ikke findes). */
function localName(filename) {
    const name = classStore.getClasses().find(c => c.filename === filename)?.name;
    return typeof name === 'string' ? name.trim() : '';
}

/**
 * Klassens liste over gemte sessioner, som den står i lageret nu. Kun
 * listen (id, dato, navn), ikke de tunge sessioner. En liste, der ikke kan
 * læses, giver en tom liste: så er der intet at sammenligne med.
 */
function storedHistory(filename) {
    try {
        const list = JSON.parse(localStorage.getItem(`${HISTORY_PREFIX}${filename}`) || '[]');
        return Array.isArray(list) ? list.filter(e => e && typeof e === 'object') : [];
    } catch {
        return [];
    }
}

/**
 * Hvor mange af klassens gemte sessioner er IKKE i backuppen?
 *
 * "Overskriv mine" rydder klassens Historik og lægger backuppens sessioner
 * ind (cleanupClassStorage, writeClassExtras). En session, læreren har gemt
 * efter backuppen, er derfor væk bagefter (292. gennemsyn).
 *
 * En session tæller som "med", hvis backuppen har samme id ELLER samme
 * tidspunkt (`date`, med millisekunder). Id alene duer ikke: en gendannelse
 * giver sessionerne nye id'er, så en klasse, der selv er gendannet fra samme
 * fil, ville ellers se ud, som om den mistede alt. Navnet bruges ikke, for
 * læreren kan have omdøbt sessionen i Historik; den er stadig den samme.
 */
function sessionsNotInBackup(stored, backupHistory) {
    const list = Array.isArray(backupHistory) ? backupHistory.filter(e => e && typeof e === 'object') : [];
    const ids = new Set(list.map(e => e.id).filter(id => id != null).map(String));
    const dates = new Set(list.map(e => e.date).filter(d => typeof d === 'string' && d));
    return stored.filter(e => !(e.id != null && ids.has(String(e.id)))
        && !(typeof e.date === 'string' && dates.has(e.date))).length;
}

/** Klassens grupper, som de står i lageret nu ({ standard, matrix } eller null). */
function storedGroups(filename) {
    try {
        return JSON.parse(localStorage.getItem(`${GROUPS_PREFIX}${filename}`) || 'null');
    } catch {
        return null;
    }
}

/**
 * Har klassen grupper, som backuppen slet ikke har? (604. gennemsyn.)
 *
 * "Overskriv mine" rydder klassens grupper. Er backuppen taget, før læreren
 * trykkede "Dan grupper", kommer der ingen i stedet. Vinduet sagde det om
 * sessioner og elever, men ikke om grupper, og fremhævede så "Overskriv mine".
 *
 * Har backuppen selv grupper, siges intet: så er det dem, læreren beder om.
 *
 * @returns {null|'all'|'standard'|'matrix'} hvilke grupper klassen ender uden.
 *   'all': begge slags forsvinder, eller klassen har kun stamgrupper.
 */
function groupsNotInBackup(stored, backupGroups) {
    const has = (groups, key) => Array.isArray(groups?.[key]) && groups[key].length > 0;
    const lost = key => has(stored, key) && !has(backupGroups, key);
    if (lost('standard')) return has(stored, 'matrix') && !lost('matrix') ? 'standard' : 'all';
    return lost('matrix') ? 'matrix' : null;
}

/**
 * Hvor mange af klassens elever er IKKE i backuppen? (410. gennemsyn.)
 *
 * "Overskriv mine" lægger backuppens elevliste i stedet for klassens. En
 * elev, læreren har tilføjet efter backuppen, er derfor væk bagefter, med
 * sine celler, grupper og aftaler. Vinduet sagde det om gemte sessioner,
 * men ikke om elever.
 *
 * En elev tæller som "med", hvis backuppen har samme `_rowId` ELLER samme
 * navn (studentNameColumns: Fornavn og Efternavn, ellers Vis-kolonnen eller
 * den første kolonne), og den elev i backuppen ikke allerede dækker en anden.
 * Id alene duer ikke: en klasse, der er oprettet på ny fra samme liste, har
 * nye `_rowId`'er, og så ville alle elever se tabt ud.
 */
function studentsNotInBackup(filename, backupRows) {
    return lostStudentNames(filename, backupRows).length;
}

/**
 * Det samme som studentsNotInBackup, men med elevernes navne (navnekolonnerne
 * samlet, fx "Emil Berg"; '' når de er tomme). Kvitteringen efter "Overskriv mine"
 * nævner dem, så læreren kan tilføje dem igen.
 */
function lostStudentNames(filename, backupRows) {
    return pairWithBackup(filename, backupRows).lost;
}

/**
 * Hvor mange af klassens aftaler er IKKE i backuppen? (606. gennemsyn, se
 * agreementLoss.js.) Læses før skrivningen, ligesom elevernes navne.
 */
function agreementsNotInBackup(filename, cls) {
    const { content, rows, list, pairs } = pairWithBackup(filename, cls.data);
    return countLostAgreements(
        { ...content, rows, idColumn: content.id_column },
        { ...cls, rows: list, idColumn: cls.id_column }, pairs);
}

/**
 * Find hver elev i klassen i backuppens elevliste.
 *
 * @returns {{ content: Object, rows: Object[], list: Object[], pairs: Map<Object, number>, lost: string[] }}
 *   klassens indhold og rækker, backuppens rækker, parrene (elev i klassen →
 *   plads i `list`) og navnene på de elever, der ikke er i backuppen
 */
function pairWithBackup(filename, backupRows) {
    const local = classStore.getClass(filename);
    const content = local && local.content && typeof local.content === 'object' ? local.content : {};
    const rows = Array.isArray(content.data) ? content.data.filter(r => r && typeof r === 'object') : [];
    const list = Array.isArray(backupRows) ? backupRows.filter(r => r && typeof r === 'object') : [];
    const pairs = new Map();
    if (!rows.length) return { content, rows, list, pairs, lost: [] };
    const visible = teacherColumns(Array.isArray(content.columns) && content.columns.length
        ? content.columns : Object.keys(rows[0]));
    const nameColumn = visible.includes(content.id_column) ? content.id_column : visible[0];
    const idOf = r => (r._rowId != null && r._rowId !== '' ? String(r._rowId) : null);
    const keyColumns = studentNameColumns(visible, rows, nameColumn, list);
    // Nøglen er alle navnekolonnerne samlet. Tom, når de alle er tomme.
    const nameOf = r => {
        const parts = keyColumns.map(c => sameNameKey(r[c] ?? ''));
        // Skrevet ind, mens "Vis:" stod på "Kort navn": navnet står kun dér (624.).
        return parts.some(Boolean) ? parts.join('\u0001') : sameNameKey(r[SHORT_NAME_COLUMN] ?? '');
    };
    const shownName = r => studentRowName(r, keyColumns);

    // Hver elev i backuppen kan kun dække ÉN elev i klassen (412. gennemsyn).
    // Før talte navnet som et sæt: havde klassen to "Anna Holm" og backuppen
    // kun den ene, så begge ud til at være med, og advarslen tav.
    // Først parres på _rowId, så på navn blandt de elever i backuppen, som
    // ikke allerede er brugt.
    const unusedById = new Map();
    list.forEach((r, i) => { const id = idOf(r); if (id !== null && !unusedById.has(id)) unusedById.set(id, i); });
    const used = new Set();
    const unmatched = [];
    for (const r of rows) {
        const id = idOf(r);
        if (id !== null && unusedById.has(id)) {
            used.add(unusedById.get(id));
            pairs.set(r, unusedById.get(id));
            unusedById.delete(id);
        } else {
            unmatched.push(r);
        }
    }
    // Pladserne på de elever i backuppen, som ingen id har parret, efter navn.
    const byName = new Map();
    list.forEach((r, i) => {
        const key = used.has(i) ? '' : nameOf(r);
        if (key) byName.set(key, [...(byName.get(key) || []), i]);
    });
    const lost = [];
    for (const r of unmatched) {
        const key = nameOf(r);
        const match = key ? byName.get(key)?.shift() : undefined;
        if (match !== undefined) pairs.set(r, match);
        else lost.push(shownName(r));
    }
    return { content, rows, list, pairs, lost };
}

/**
 * Hvilke kolonner er elevens navn, når klassen og backuppen parres? (464.
 * gennemsyn, samme fejl som 458. i "Erstat elevlisten".)
 *
 *  - Har klassen Fornavn og Efternavn (og evt. Mellemnavn), og har
 *    backuppen dem også, er det dem. Vis står typisk på Fornavn, og før
 *    dækkede backuppens Emil Hansen så klassens Emil Berg.
 *  - Står Vis på "Kort navn", parres der på kolonnen, de korte navne er
 *    lavet ud fra. Et kort navn kan skifte ("Emil" bliver "Emil H", når en
 *    Emil mere kommer til), og to forskellige elever kan have haft det samme.
 *  - Ellers Vis-kolonnen, som før.
 *
 * En kolonne, backuppen slet ikke har (en gammel backup), bruges ikke; så
 * parres der som før.
 */
function studentNameColumns(visible, rows, nameColumn, backupRows) {
    const inBackup = c => backupRows.some(r => Object.prototype.hasOwnProperty.call(r, c));
    const parts = nameParts(visible);
    if (parts && parts.parts.every(inBackup)) return parts.parts;
    if (nameColumn === SHORT_NAME_COLUMN) {
        const source = pickShortNameSource(visible.filter(c => c !== SHORT_NAME_COLUMN), rows);
        if (source && inBackup(source)) return [source];
    }
    return nameColumn ? [nameColumn] : [];
}

/**
 * Gennemgår en backup uden at skrive noget. Svarer { valid, invalid,
 * collisions, sessionsAtRisk }, så siden kan vise en bekræftelse, før
 * restoreBackup() skriver.
 *
 *  - valid:      rensede indgange klar til at blive skrevet
 *  - invalid:    indgange, der springes over, med en begrundelse
 *  - collisions: filnavne, der findes lokalt eller flere gange i backuppen
 *  - sessionsAtRisk: [{ filename, count }] for de klasser i `collisions`,
 *                hvor "Overskriv mine" ville fjerne gemte sessioner, som
 *                backuppen ikke har med (se sessionsNotInBackup)
 *  - studentsAtRisk: [{ filename, count }] på samme måde for elever, der
 *                står i klassen, men ikke i backuppen (studentsNotInBackup)
 *  - groupsAtRisk: [{ filename, which }] for klasser, der har grupper, mens
 *                backuppen ingen har (groupsNotInBackup)
 *  - agreementsAtRisk: [{ filename, count }] for aftaler i klassen, som
 *                backuppen ikke har (agreementsNotInBackup)
 *  - renamedHere: [{ filename, name, backupName }] for de klasser i
 *                `collisions`, der hedder noget andet her end i backuppen
 *                (omdøbt siden). Filnavnet følger ikke med et omdøb, så uden
 *                dette ville vinduet nævne backuppens navn, og en ANDEN klasse
 *                kan hedde det nu (595. gennemsyn)
 */
export async function inspectBackup(data) {
    if (!Array.isArray(data)) {
        return { error: 'Backup-fil skal være en liste af klasser.' };
    }

    const valid = [];
    const invalid = [];
    for (const raw of data) {
        const reason = validateBackupEntry(raw);
        if (reason) {
            // Navnet og antallet af elever med, så kvitteringen kan sige, hvilken
            // klasse der mangler (rejectedClassesNote i restoreReceipt.js).
            const rows = Array.isArray(raw?.data) ? raw.data.length : 0;
            invalid.push({ filename: raw && raw.filename, name: raw && raw.name, reason,
                ...(rows > MAX_ROWS_IN_BACKUP ? { tooMany: { rows, max: MAX_ROWS_IN_BACKUP } } : {}) });
            continue;
        }
        const safeName = sanitizeBackupFilename(raw.filename);
        if (!safeName) {
            invalid.push({ filename: raw.filename, name: raw.name, reason: 'ugyldigt filename' });
            continue;
        }
        valid.push({ ...raw, filename: safeName });
    }

    const existingNames = await existingFilenames();
    // Også to indgange i samme fil kan få samme navn efter normalisering.
    // Læreren skal vælge, før nogen af dem skrives, selv i en tom browser.
    const collisions = new Set();
    const localNames = new Set(existingNames);
    const sessionsAtRisk = [];
    const studentsAtRisk = [];
    const groupsAtRisk = [];
    const agreementsAtRisk = [];
    const renamedHere = [];
    // Kun den første indgang med et filnavn kan overskrive lærerens klasse;
    // de næste gendannes altid som kopi (repeatedInFile i restoreBackup).
    // Derfor tælles tabet kun for den første, også når den intet mister.
    const checked = new Set();
    for (const entry of valid) {
        if (existingNames.has(entry.filename)) collisions.add(entry.filename);
        if (localNames.has(entry.filename) && !checked.has(entry.filename)) {
            checked.add(entry.filename);
            const sessions = sessionsNotInBackup(storedHistory(entry.filename), entry.history);
            if (sessions > 0) sessionsAtRisk.push({ filename: entry.filename, count: sessions });
            const students = studentsNotInBackup(entry.filename, entry.data);
            if (students > 0) studentsAtRisk.push({ filename: entry.filename, count: students });
            const which = groupsNotInBackup(storedGroups(entry.filename), entry.groups);
            if (which) groupsAtRisk.push({ filename: entry.filename, which });
            const agreements = agreementsNotInBackup(entry.filename, entry);
            if (agreements > 0) agreementsAtRisk.push({ filename: entry.filename, count: agreements });
            const name = localName(entry.filename);
            const backupName = typeof entry.name === 'string' ? entry.name.trim() : '';
            if (name && backupName && sameNameKey(name) !== sameNameKey(backupName)) {
                renamedHere.push({ filename: entry.filename, name, backupName });
            }
        }
        existingNames.add(entry.filename);
    }

    return { valid, invalid, collisions: [...collisions], sessionsAtRisk, studentsAtRisk, groupsAtRisk, agreementsAtRisk, renamedHere };
}

/**
 * Skriver et allerede tjekket sæt backup-indgange til lageret.
 *
 * @param {Array} entries  Backup-indgangene, fx inspectBackup().valid. De tjekkes igen her.
 * @param {Object} opts
 * @param {'overwrite'|'skip'|'rename'} opts.collisionMode  Hvad der sker med
 *        indgange, hvis filnavn allerede findes. Standard 'overwrite'.
 * @param {string[]} [opts.shownCollisions]  De filnavne, læreren så i
 *        "Disse klasser findes allerede". Med 'overwrite' og 'skip' gælder
 *        valget kun dem. Et sammenstød, der ikke stod på listen, gendannes som
 *        kopi i stedet. Uden feltet gælder valget alle sammenstød.
 *        Et sammenstød med en klasse, samme gendannelse lige har skrevet
 *        (filnavnet står flere gange i filen), gendannes altid som kopi og
 *        meldes i `repeatedInFile`.
 * @param {(filename: string) => void} [opts.onWritten]  Kaldes, lige når en
 *        klasse er skrevet, før de næste. Siden slipper sin egen gamle udgave
 *        af klassen her (writeBackupEntries i ImportSection.vue).
 */
export async function restoreBackup(entries, opts = {}) {
    // Indgangene tjekkes og renses altid her, også når kalderen allerede har
    // kaldt inspectBackup(). Tjekket giver det samme svar anden gang, og så
    // afhænger lageret ikke af, at kalderen huskede det. Ugyldige indgange
    // lades ude; kalderen har allerede vist dem fra sit eget tjek.
    const inspected = await inspectBackup(entries);
    if (inspected.error) return inspected;
    entries = inspected.valid;

    const collisionMode = opts.collisionMode || 'overwrite';
    // Listen, læreren sagde ja til. Vinduet "Disse klasser findes allerede"
    // står åbent, til læreren vælger, og imens kan en anden fane oprette en
    // klasse med samme filnavn som en anden klasse i backuppen. Lageret læses
    // først her, så "Overskriv mine" og "Spring over" må kun gælde de
    // klasser, læreren faktisk så på listen.
    const shown = Array.isArray(opts.shownCollisions) ? new Set(opts.shownCollisions) : null;
    // Klasser, der blev gendannet som kopi, fordi de ikke stod på listen.
    const keptBoth = [];
    // Klasser, hvis navn en anden klasse allerede havde, og som derfor fik
    // et tal bag: { from, to }. Kvitteringen siger det.
    const renamedTaken = [];
    // Filnavne, denne gendannelse selv har skrevet. Står samme filnavn to
    // gange i backuppen (fx to klasser med samme navn fra før 69c7449, eller
    // "3a" og "3A", der renses til det samme), er det andet sammenstød med
    // backuppens EGEN klasse, ikke med lærerens. "Overskriv mine" og "Spring
    // over" handler om lærerens klasser; ellers ville den anden udgave
    // skrive den første væk, eller blive sprunget over, og kvitteringen sige
    // "2 gendannet". Begge udgaver beholdes derfor, ligesom ved "Importér som kopi".
    const writtenHere = new Set();
    // Klasser, der stod flere gange i filen og derfor er gendannet som kopi.
    const repeatedInFile = [];
    // Gem, der står i kø efter et hæng (deferWrite i classLock.js), skrives
    // først. Gendannelsen skriver med det samme, og bagefter skrev køen
    // skærmens gamle udgave oven i backuppen (487. gennemsyn). Ventetiden
    // ender altid; står intet i kø, går det videre med det samme.
    if (hasDeferredWrites()) await deferredWritesSettled();
    const existingNames = await existingFilenames();

    const reservedNames = new Set([...existingNames, ...entries.map(entry => entry.filename)]);
    const failed = [];
    // Klassen kom ind, men en del af den (grupper/emner/historik) kunne ikke
    // skrives, typisk på grund af fyldt lagerplads. Det er ikke en fejlet
    // gendannelse, men læreren skal vide det.
    const partial = [];
    // Filnavnene, klasserne faktisk blev skrevet under, efter en eventuel
    // omdøbning. Kalderen skal kunne åbne netop dén klasse bagefter: en
    // klasse, der skrives oven i en eksisterende, beholder sin plads i
    // listen, så "den sidste i listen" er ikke nødvendigvis den gendannede.
    const writtenFilenames = [];
    // De samme klasser med det navn, de fik i menuen (fx "3.a (gendannet)").
    const writtenNames = [];
    let written = 0;
    let skipped = 0;
    let prunedSessions = 0;
    // Klasser, hvor en backup uden grupper og sessioner er skrevet oven i en
    // klasse, der havde nogle. Se `emptied` nedenfor.
    const emptied = [];
    // Klasser, hvor "Overskriv" fjernede gemte sessioner, som backuppen ikke
    // havde med (typisk gemt efter backuppen). Se sessionsNotInBackup.
    const lostSessions = [];
    // Klasser, hvor "Overskriv" fjernede grupper, og backuppen ingen havde
    // (typisk taget før "Dan grupper"). Se groupsNotInBackup.
    const lostGroups = [];
    // Klasser, hvor "Overskriv" fjernede aftaler, som backuppen ikke havde med.
    // Se agreementsNotInBackup.
    const lostAgreements = [];
    // Klasser, hvor "Overskriv" fjernede elever, som backuppen ikke havde med
    // (typisk tilføjet efter backuppen). Vinduet sagde tallet før klikket
    // (studentsAtRisk); kvitteringen siger, hvem det var.
    const lostStudents = [];
    // Klasserne, der er skrevet, og hvis gemte sessioner mangler endnu. Alle
    // klasser og grupper skrives først, og sessionerne bagefter. Ellers fyldte
    // de første klassers gamle sessioner et næsten fuldt lager, og de sidste
    // klasser kom slet ikke ind (målt i 605., rettet i 606. gennemsyn).
    const waiting = [];
    // Låsene til de klasser, der skrives oven i. De holdes, til sessionerne
    // også er skrevet, så en anden fane ikke åbner en halv klasse.
    const releases = [];

    try {
        for (const cls of entries) {
            let target = cls.filename;
            let overwriting = false;
            let keptCopy = false;
            let repeatedCopy = false;
            let takenName = null;
            // Navnet i menuen. Backuppen bærer det med, og uden det her ville
            // klassen komme tilbage under sit filnavn. Se saveClassData().
            let displayName = typeof cls.name === 'string' && cls.name.trim()
                ? cls.name.trim() : null;
            if (existingNames.has(target)) {
                // Et sammenstød, læreren ikke har set, hverken overskrives
                // eller springes over: begge udgaver beholdes, ligesom ved
                // "Importér som kopi".
                const repeated = writtenHere.has(target);
                const unseen = !repeated && collisionMode !== 'rename' && shown && !shown.has(target);
                if (unseen) keptCopy = true;
                if (collisionMode === 'skip' && !unseen && !repeated) {
                    skipped++;
                    continue;
                }
                if (collisionMode === 'rename' || unseen || repeated) {
                    repeatedCopy = repeated && collisionMode !== 'rename';
                    const base = target.replace(/\.csv$/, '');
                    const restoredBase = `${base}_restored_${Date.now()}`;
                    target = `${restoredBase}.csv`;
                    // Et tidsstempel er ikke et unikt navn: flere indgange
                    // kan blive skrevet i samme millisekund. Reservér også
                    // originalnavnene længere fremme i samme backup.
                    for (let suffix = 2; reservedNames.has(target); suffix++) {
                        target = `${restoredBase}_${suffix}.csv`;
                    }
                    // "Behold begge" giver to klasser med hvert sit filnavn.
                    // Med samme navn i menuen kan læreren ikke se, hvilken der
                    // er den gendannede.
                    if (displayName) displayName = `${displayName} (gendannet)`;
                } else {
                    overwriting = true;
                }
            }

            // Et navn, en ANDEN klasse har, får et tal bag, som ved import
            // (_freeClassName). Ellers stod der to ens "3.a" i klassemenuen:
            // en backup fra en anden computer, hvor "3.a" har et andet
            // filnavn, eller samme backup gendannet to gange med "Behold
            // begge" (to "3.a (gendannet)"). Klassen, der skrives oven i,
            // tæller ikke (571. gennemsyn).
            if (displayName) {
                const others = classStore.getClasses().filter(c => c.filename !== target);
                const free = classStore._freeClassName(displayName, others);
                if (free !== displayName) {
                    takenName = { from: displayName, to: free };
                    displayName = free;
                }
            }

            // Skrives der oven i en klasse, en anden fane har åben og retter
            // i, afvises gendannelsen af netop den klasse. Ellers skrev den
            // anden fane bagefter sin gamle udgave oven i backuppen, så snart
            // læreren rettede noget dér (fanelåsen, fund 2.1; set i gennemsyn
            // 369, 12/12 2026). Låsen holdes, mens klassen skrives.
            if (overwriting) {
                // Også en kø, der er begyndt undervejs (fanen har hængt igen).
                if (hasDeferredWrites()) await deferredWritesSettled();
                const release = await claimClassForWrite(target);
                if (!release) {
                    // Klassen er urørt, så den nævnes ved det navn, den har her
                    // og i den anden fane, ikke ved backuppens (595. gennemsyn).
                    const knownName = localName(target) || displayName || cls.filename;
                    failed.push({ filename: target, name: knownName, error: OPEN_ELSEWHERE, openElsewhere: true });
                    continue;
                }
                releases.push(release);
            }
            // Hvem i klassen er ikke i backuppen? Læses før skrivningen,
            // mens klassens egen elevliste stadig står i lageret. Lægges
            // først i kvitteringen, når klassen faktisk er skrevet.
            // Det samme for aftalerne: de ligger i klassen, som skrives over.
            let lostNames = [];
            let agreementCount = 0;
            if (overwriting) {
                try { lostNames = lostStudentNames(target, cls.data); } catch (e) { console.error(e); }
                try { agreementCount = agreementsNotInBackup(target, cls); } catch (e) { console.error(e); }
            }

            // Regler og aftaler uden den form, appen kan regne på (fx `null` i
            // listen), lades ude. Ellers virker "Dan grupper" eller Aftaler-
            // fanen ikke (classShape.js). De tre slags aftaler har samme form,
            // { ids: [...] }. At noget manglede, kommer med i kvitteringen.
            const rules = keepShaped(cls.rules, isRuleShape);
            const matrixRules = keepShaped(cls.matrixRules, isRuleShape);
            const separations = keepShaped(cls.separations, isSeparationShape);
            const together = keepShaped(cls.togetherGroups, isSeparationShape);
            const prefer = keepShaped(cls.preferGroups, isSeparationShape);
            const droppedParts = [];
            if (rules.dropped + matrixRules.dropped > 0) droppedParts.push('nogle regler');
            if (separations.dropped > 0) droppedParts.push('nogle "Undgå hinanden"-aftaler');
            if (together.dropped > 0) droppedParts.push('nogle "Skal sammen"-aftaler');
            if (prefer.dropped > 0) droppedParts.push('nogle "Gerne med én af"-aftaler');

            const res = await saveClassData(
                target,
                {
                    data: cls.data || [],
                    rules: rules.kept,
                    id_column: cls.id_column || null,
                    separations: separations.kept,
                    settings: (cls.settings && typeof cls.settings === 'object') ? cls.settings : {},
                    matrixSettings: (cls.matrixSettings && typeof cls.matrixSettings === 'object') ? cls.matrixSettings : {},
                    matrixRules: matrixRules.kept,
                    topics: Array.isArray(cls.topics) ? cls.topics : [],
                    columnOrders: (cls.columnOrders && typeof cls.columnOrders === 'object'
                        && !Array.isArray(cls.columnOrders)) ? cls.columnOrders : {},
                    togetherGroups: together.kept,
                    preferGroups: prefer.kept,
                    // Backuppen bærer også de skjulte kolonner, så klassen ikke
                    // står med alle Lectio-kolonnerne foldet ud igen.
                    hiddenColumns: Array.isArray(cls.hiddenColumns) ? cls.hiddenColumns : [],
                    // Noter om skalaen (værdier uden for skalaen, Kategorisér-
                    // reglernes rækkefølge). Et opslag; alt andet bliver tomt.
                    scaleNotes: (cls.scaleNotes && typeof cls.scaleNotes === 'object'
                        && !Array.isArray(cls.scaleNotes)) ? cls.scaleNotes : {},
                    // En klasse uden elever har kun denne liste til at bære
                    // sine kolonner. Se updateClass() i classStore.js.
                    columns: Array.isArray(cls.columns) ? cls.columns : undefined,
                },
                // Gendannelsen er den ene vej, hvor en klasse, der ikke findes,
                // skal oprettes: backuppen er lærerens sidste udvej, og den
                // gendannes typisk i en browser, hvor klassen er væk.
                // quiet: kvitteringen nævner en afvist klasse og siger, at der
                // skal frigøres plads. Den almene besked ved siden af var den
                // samme besked to gange (238).
                { allowCreate: true, name: displayName || undefined, quiet: true },
            );
            if (res && res.error) {
                // En fejlet skrivning må ikke tælles som gendannet. Så får
                // læreren en grøn kvittering på data, der ikke er tilbage.
                // name: klassens navn, som læreren kender det (den blev ikke
                // skrevet, så heller ikke omdøbt), og ikke filnavnet. Skulle
                // den skrives oven i lærerens egen, er det navnet her (595.).
                const knownName = (overwriting && localName(target)) || (typeof cls.name === 'string' && cls.name.trim() ? cls.name.trim() : cls.filename);
                failed.push({ filename: target, name: knownName, error: res.error, ...(res.readOnly ? { openElsewhere: true } : {}) });
                continue;
            }
            // Med det samme, og ikke først efter den sidste klasse: imens kan en
            // anden fane bede om klassen ("Arbejd her i stedet"), og så gemmer
            // denne fane det, den har i hukommelsen (632. gennemsyn).
            opts.onWritten?.(target);
            if (lostNames.length > 0) lostStudents.push({ filename: target, names: lostNames });
            if (agreementCount > 0) lostAgreements.push({ filename: target, count: agreementCount });
            // Klassen er skrevet. Først nu ryddes de gamle grupper, historik og
            // emner, der stod under samme filnavn. De peger på den forrige
            // klasses elever, som har andre _rowId'er, så uden oprydningen
            // ville gruppekortene vise forkerte navne.
            // Havde klassen, der skrives oven i, selv grupper? Læses én gang,
            // før oprydningen, og bruges af begge beskeder herunder (`emptied`
            // og `replacedGroups`), så kvitteringen aldrig siger "dine grupper
            // er fjernet" om en klasse, der ingen havde.
            let hadGroups = false;
            if (overwriting) {
                // En gammel backup uden grupper og sessioner har slet ikke
                // felterne. Så fjerner oprydningen klassens grupper og gemte
                // sessioner uden at sætte noget i stedet. Det er "Overskriv",
                // men kvitteringen skal sige det.
                const oldFormat = cls.groups === undefined && cls.history === undefined
                    && cls.sessions === undefined;
                try {
                    const before = readClassExtras(target);
                    hadGroups = !!before.groups && ['standard', 'matrix']
                        .some(key => Array.isArray(before.groups[key]) && before.groups[key].length > 0);
                    const hadSessions = before.history.length > 0;
                    if (oldFormat && (hadGroups || hadSessions)) emptied.push({ filename: target, hadGroups, hadSessions });
                    // En backup i nyt format siges af `emptied` ovenfor kun,
                    // når felterne mangler helt. Her tælles de sessioner, der
                    // går tabt, også når backuppen har nogle med.
                    if (!oldFormat) {
                        const count = sessionsNotInBackup(storedHistory(target), cls.history);
                        if (count > 0) lostSessions.push({ filename: target, count });
                        const which = groupsNotInBackup(before.groups, cls.groups);
                        if (which) lostGroups.push({ filename: target, which });
                    }
                } catch (e) { console.error(e); }
                try { cleanupClassStorage(target); } catch (e) { console.error(e); }
            }

            // …og så lægges backuppens egne grupper og emner ind. Sessionerne
            // venter, til alle klasser er skrevet (se `waiting`).
            const result = { filename: target, displayName, cls, hadGroups, parts: droppedParts, storageFull: false };
            writeExtras(result, { groups: cls.groups, groupTopics: cls.groupTopics }, 'grupper eller emner');
            waiting.push(result);

            existingNames.add(target);
            reservedNames.add(target);
            writtenHere.add(target);
            writtenFilenames.push(target);
            writtenNames.push(displayName || target);
            // Først nu, da klassen er skrevet: kvitteringen må ikke sige
            // "den gendannede hedder …" om en klasse, der ikke kom ind.
            if (keptCopy) keptBoth.push(cls.filename);
            if (repeatedCopy) repeatedInFile.push(cls.filename);
            if (takenName) renamedTaken.push(takenName);
            written++;
        }
        // Alle klassers sessioner i ét kald, så de deler pladsen (608.).
        writeAllSessions(waiting);
        for (const result of waiting) {
            // De to lofter (50 sessioner, 90 dage) kan have luget i det,
            // filen indeholdt. Det skal med i kvitteringen, så læreren
            // ikke tror, alt kom med.
            prunedSessions += result.prunedSessions || 0;
            const note = partialNote(result);
            if (note) partial.push(note);
        }
        return { success: failed.length === 0, written, writtenFilenames, writtenNames, skipped, failed, partial, prunedSessions, emptied, lostSessions, lostGroups, lostAgreements, lostStudents, keptBoth, repeatedInFile, renamedTaken };
    } catch (e) {
        return { error: e.message };
    } finally {
        // Vent, til låsene er sluppet: klassen åbnes måske lige om lidt.
        await Promise.all(releases.map(release => release()));
    }
}

/**
 * Skriv en gendannet klasses grupper og emner, og læg svaret i `result`.
 * Sessionerne kommer senere (writeAllSessions).
 */
function writeExtras(result, extras, label) {
    try {
        const res = writeClassExtras(result.filename, extras);
        result.parts.push(...res.failed);
        result.storageFull ||= res.storageFull;
    } catch (e) {
        console.error(e);
        result.parts.push(label);
    }
}

/** Skriv de gemte sessioner for alle klasserne, og læg hver klasses svar i dens `result`. */
function writeAllSessions(results) {
    try {
        const answers = writeSessions(results.map(({ filename, cls }) =>
            ({ filename, history: cls.history, sessions: cls.sessions })));
        results.forEach((result, i) => {
            const { failed, storageFull, prunedSessions, sessionsRestored, sessionsMissing } = answers[i];
            result.parts.push(...new Set(failed));
            result.storageFull ||= storageFull;
            Object.assign(result, { prunedSessions, sessionsRestored, sessionsMissing });
        });
    } catch (e) {
        console.error(e);
        results.forEach(result => result.parts.push('historik'));
    }
}

/** Klassens linje i kvitteringens "Bemærk" (restoreReceipt.js), eller null, når alt kom med. */
function partialNote({ filename, displayName, parts, hadGroups, storageFull, sessionsRestored, sessionsMissing }) {
    if (parts.length === 0) return null;
    return {
        filename,
        // Navnet, klassen fik her (fx "3.a (gendannet)").
        ...(displayName ? { name: displayName } : {}),
        parts,
        // Tallene pr. klasse, så kvitteringen kan sige "3 af 12 gemte sessioner".
        sessionsRestored: sessionsRestored || 0,
        sessionsMissing: sessionsMissing || 0,
        // Pladsen slap op undervejs (ikke bare indhold, filen manglede).
        // Kvitteringen siger så, hvad læreren kan gøre.
        ...(storageFull ? { storageFull: true } : {}),
        // Skrevet oven i en klasse, der havde grupper. De er nu ryddet, og
        // backuppens kunne ikke bruges i stedet.
        ...(hadGroups && parts.includes('grupper') ? { replacedGroups: true } : {}),
    };
}
