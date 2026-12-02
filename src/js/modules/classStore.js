// classStore.js: klasserne i localStorage. Oprette, læse, gemme, omdøbe,
// slette, og importen af en elevliste.

import { readClassText } from './importData.js';
import { ensureRowIds, isInternalField, columnsOfRows } from './students.js';
import { CLASSES_KEY, UNREADABLE_CLASSES_KEY } from './storageKeys.js';

/** Er fejlen "lageret er fuldt"? Navnet og koden er forskellige fra browser til browser. */
function isQuotaError(e) {
    if (!e) return false;
    return e.name === 'QuotaExceededError'
        || e.name === 'NS_ERROR_DOM_QUOTA_REACHED'
        || e.code === 22 || e.code === 1014;
}

/** Så mange rækker tages højst med fra én import. Et helt årgangshold er
 *  sjældent over 300; motoren får 30 sekunder over 100 elever
 *  (engineRun.appBudget), og 500 holder kørslen inden for det. */
export const MAX_ROWS_PER_CLASS = 500;

/** Svaret, når en klasse ikke (længere) findes. Læreren kan se det. */
export const CLASS_GONE = 'Klassen findes ikke længere. Den er måske slettet i en anden fane.';

/**
 * localStorage.setItem, der tåler fuld lagerplads.
 * Viser læreren en besked, når lageret er fuldt.
 * @param {string} key - nøglen
 * @param {string} value - værdien
 * @returns {boolean} true, hvis det blev gemt
 */
function safeStorageSet(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (e) {
        if (isQuotaError(e)) {
            console.error('[Storage] Quota exceeded for key:', key);
            const msg = 'Browserens lagerplads er fuld!\n\n' +
                'Forslag:\n' +
                '- Slet gamle klasser eller sessioner\n' +
                '- Eksportér en backup og ryd data\n' +
                '- Ryd historik i Historik-fanen';
            if (window.notifyError) window.notifyError(msg); else console.error(msg);
            return false;
        }
        console.error('[Storage] Error setting item:', e);
        return false;
    }
}

/**
 * Hvor meget af browserens lagerplads er brugt.
 *
 * Tælles med `length` + `key(i)` frem for `for…in`: Storage-objektet lover
 * kun den indekserede adgang, og både nøglen og værdien fylder. Tallet er
 * et estimat, fordi browserne ikke måler helt ens, men det er præcist nok
 * til at advare i tide.
 *
 * Tallet dækker alt, grup.dk har i browserens lager, ikke kun klasserne.
 * Det er også det rigtige at måle på: det er den grænse, en skrivning
 * støder ind i.
 */
function getStorageUsage() {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key === null) continue;
        const value = localStorage.getItem(key) || '';
        total += (key.length + value.length) * 2; // UTF-16
    }
    return { usedBytes: total, usedMB: (total / (1024 * 1024)).toFixed(2) };
}

/**
 * Browserens localStorage er i praksis 5 MB pr. domæne. Advarslen skal
 * komme, mens der stadig er plads til at gøre noget ved det. Er kvoten
 * først fuld, er den skrivning, der opdagede det, allerede tabt.
 */
const STORAGE_LIMIT_BYTES = 5 * 1024 * 1024;
const STORAGE_WARN_RATIO = 0.8;

/**
 * Kig efter fyldt lagerplads. Returnerer en lærervendt besked, når der er
 * mindre end 20 % tilbage, ellers `null`.
 */
function getStoragePressureWarning() {
    const { usedBytes, usedMB } = getStorageUsage();
    if (usedBytes < STORAGE_LIMIT_BYTES * STORAGE_WARN_RATIO) return null;
    const pct = Math.min(99, Math.round((usedBytes / STORAGE_LIMIT_BYTES) * 100));
    return `Browserens lagerplads er ${pct} % fuld (${usedMB} MB). ` +
        'Alt om dine klasser ligger i browseren — der er ingen kopi andre steder. ' +
        'Gem en backup under Import & backup, og slet så en gammel klasse eller ' +
        'ryd historikken, mens der stadig er plads.';
}

/** Klasserne i localStorage (singletonen `classStore` nederst). */
class ClassStore {
    constructor() {
        // Den parsede `grupdk_classes` gemmes og smides væk ved hver
        // skrivning. Gør mest gavn, når flere læsninger kommer lige efter
        // hinanden (fx listen på skærmen + getClass + autoSaves fletning).
        // Cachen er kun til læsning. Alt, der skriver, skal gå gennem
        // `_readClassesForWrite()`. Se forklaringen dér.
        this._classesCache = null;
        // Den rå tekst, hvis klasselisten ikke kunne læses (ellers null).
        this._unreadableRaw = null;

        // filename -> det `last_modified`, denne fane sidst så eller skrev.
        // Bruges til at opdage, at en anden fane har ændret samme klasse.
        // Se _checkForeignEdit().
        this._seenModified = new Map();
        this._foreignEditWarned = new Set();

        // filename -> klassens indhold (som JSON-tekst), sådan som denne fane
        // sidst læste eller skrev det. Bruges til at se, om fanen overhovedet
        // har noget nyt at gemme. Se _hasOwnChange().
        this._seenContent = new Map();

        // Klasser, denne fane allerede har sagt fra om, fordi de var slettet
        // et andet sted. Én besked pr. klasse. Se warnClassDeletedElsewhere().
        this._deletedElsewhereWarned = new Set();

        // Har læreren appen åben i to faner, skriver de i det samme
        // localStorage. Uden denne lytter ville fane A's cache aldrig opdage,
        // at fane B har oprettet en klasse.
        if (typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('storage', (e) => {
                if (!e.key || e.key === CLASSES_KEY) this._invalidateClassesCache();
            });
        }

    }

    /** Smid den gemte klasseliste væk. Kaldes efter hver skrivning. */
    _invalidateClassesCache() {
        this._classesCache = null;
    }

    getClasses() {
        if (this._classesCache !== null) return this._classesCache;
        return this._readClassesForWrite();
    }

    /**
     * Læs klasselisten uden om cachen. Skal bruges af alt, der ændrer og
     * gemmer listen igen.
     *
     * Hver skrivning gemmer hele `grupdk_classes` på én gang. Læses
     * udgangspunktet fra en forældet cache, bliver alt, andre har skrevet i
     * mellemtiden, skrevet væk, typisk når læreren har appen åben i to faner,
     * men også efter en fejlet skrivning. En frisk læsning koster ét
     * JSON.parse pr. gem.
     */
    _readClassesForWrite() {
        let data = null;
        try {
            data = localStorage.getItem(CLASSES_KEY);
            const parsed = data ? JSON.parse(data) : [];
            // En læsbar, men forkert form (fx et objekt) må ikke ende som
            // klasselisten. `.findIndex` ville kaste midt i et gem.
            this._classesCache = Array.isArray(parsed) ? parsed : [];
            this._unreadableRaw = Array.isArray(parsed) ? null : data;
            if (!Array.isArray(parsed)) this._warnClassesUnreadable();
            return this._classesCache;
        } catch (e) {
            console.error('[ClassStore] Error reading classes:', e);
            // Klasselisten kunne ikke læses. Koden fortsætter med en tom liste,
            // ellers kan appen slet ikke bruges. Næste gem skriver en ny liste
            // ovenpå, men først lægges de gamle bytes til side (se
            // _keepUnreadableCopy). Læreren skal stadig vide det.
            this._unreadableRaw = typeof data === 'string' ? data : null;
            this._warnClassesUnreadable();
            this._classesCache = [];
            return this._classesCache;
        }
    }

    /**
     * Læg en ulæselig klasseliste til side, før en ny skrives ovenpå.
     *
     * Uden det her ville alt være væk efter første gem: en ny klasse eller en
     * gendannet backup ville skrive en liste med kun den ene klasse oven i de
     * gamle bytes. Ved næste opstart ville oprydningen
     * (cleanupOrphanedClassData) så slette grupper, emner, historik og
     * sessioner for alle de klasser, der kun stod i den gamle.
     *
     * Kopien skrives kun, hvis der ikke allerede ligger en: den første er
     * den oprindelige, og en anden fane må ikke erstatte den med noget nyere.
     * Mens kopien findes, rydder oprydningen ved opstart ikke op (storage.js).
     * Kan kopien ikke skrives (fuldt lager), skrives klasselisten heller
     * ikke. Så står de gamle bytes, hvor de stod.
     *
     * @returns {boolean} true, hvis klasselisten må skrives
     */
    _keepUnreadableCopy() {
        if (this._unreadableRaw == null) return true;
        try {
            if (localStorage.getItem(UNREADABLE_CLASSES_KEY) !== null) return true;
        } catch (e) {
            return false;
        }
        return safeStorageSet(UNREADABLE_CLASSES_KEY, this._unreadableRaw);
    }

    /** Skriv hele klasselisten, efter at en ulæselig udgave er lagt til side. */
    _saveClasses(classes) {
        if (!this._keepUnreadableCopy()) return false;
        return safeStorageSet(CLASSES_KEY, JSON.stringify(classes));
    }

    /** Kun én gang pr. fane. Beskeden gentaget ved hvert gem er ubrugelig. */
    _warnClassesUnreadable() {
        if (this._classesWarned) return;
        this._classesWarned = true;
        // Listen lægges til side før første gem (_keepUnreadableCopy), så
        // læreren må gerne gendanne en backup.
        const msg = 'Klasselisten i browseren kunne ikke læses, og dine klasser '
            + 'vises derfor ikke.\n\nPrøv først at genindlæse siden. Hjælper det '
            + 'ikke, kan du gendanne dine klasser fra en backup under "Import & backup". '
            + 'Den ulæselige liste bliver lagt til side i browseren, før noget nyt gemmes.';
        if (typeof window !== 'undefined' && window.notifyError) window.notifyError(msg);
        else console.error(msg);
    }

    /**
     * Find én klasse i lageret.
     *
     * `track: true` betyder "den her udgave kommer nu på skærmen": fanen
     * husker den som den udgave, den kender (se _hasOwnChange og
     * _checkForeignEdit). Kun indlæsningen af klassen må sætte det. En
     * backup eller en sammenligning, der bare læser, må ikke: så tror fanen,
     * at den kender lagerets nye udgave, mens skærmen stadig viser den
     * gamle, og næste gem (fx når fanen lukkes) skriver den gamle over den
     * nye uden advarsel.
     *
     * Derfor er standarden ikke at huske noget. Glemmer en ny indlæsning
     * flaget, får fanen i værste fald en advarsel for meget eller skriver
     * en rigtig ændring, aldrig en stille overskrivning.
     */
    getClass(filename, { track = false } = {}) {
        const classes = this.getClasses();
        const cls = classes.find(c => c.filename === filename);
        // Hold styr på, hvilken udgave af klassen fanen kender. Se _checkForeignEdit().
        if (cls && track) {
            this._seenModified.set(filename, cls.last_modified || null);
            this._seenContent.set(filename, JSON.stringify(cls.content ?? null));
        }
        return cls;
    }

    /**
     * Har denne fane noget at gemme, som den ikke allerede har læst eller skrevet?
     *
     * Et gem skriver hele klassen, også når fanen lukkes (flushPendingWrites()
     * gemmer en sidste gang). Med samme klasse åben i to faner ville en urørt
     * fane så skrive sin gamle udgave over alt, læreren har lavet i den anden.
     *
     * Her lægges det, der skal gemmes, oven på den udgave fanen kender. Står
     * der det samme bagefter, har fanen intet nyt, og intet skrives. Har
     * begge faner rettet, gælder det gamle: sidste gem vinder, og
     * _checkForeignEdit() siger det.
     */
    _hasOwnChange(filename, newContent) {
        const seen = this._seenContent.get(filename);
        if (seen === undefined) return true;
        try {
            const known = JSON.parse(seen);
            if (!known || typeof known !== 'object') return true;
            // En klasse kan mangle nogle felter (fx columnOrders). Dem skriver
            // første gem. Det er en ændring, og bagefter kender fanen den
            // fulde udgave.
            return JSON.stringify({ ...known, ...newContent }) !== seen;
        } catch {
            return true;
        }
    }

    /**
     * Har en anden fane ændret klassen, siden denne fane sidst så den?
     *
     * Har læreren Grupper åben i to faner med samme klasse, ligger klassen i
     * hukommelsen begge steder. Retter hun en celle i fane A og bagefter et
     * emne i fane B, skriver B hele sin egen, forældede udgave tilbage, og
     * A's rettelse er væk. `_readClassesForWrite()` beskytter listen mod at
     * miste andre klasser, men kan ikke se, at netop denne klasse er ændret.
     *
     * `last_modified` sættes ved hver skrivning, så et andet tidsstempel end
     * det, fanen selv sidst så eller skrev, kan kun komme fra en anden fane.
     *
     * Gemmet afvises ikke: det, læreren har på skærmen, er det, hun er i gang
     * med. Men hun skal vide, at den anden fane nu er forældet. Ellers
     * fortsætter hun dér og overskriver det her i næste omgang.
     */
    _checkForeignEdit(filename, existing) {
        if (!existing) return;
        const seen = this._seenModified.get(filename);
        // Første gang klassen røres i denne fane: intet at sammenligne med.
        if (seen === undefined) return;
        if ((existing.last_modified || null) === seen) return;

        // Kun én gang pr. klasse. Advarslen gentaget ved hvert eneste
        // tastetryk ville dække skærmen, og beskeden er den samme.
        if (this._foreignEditWarned.has(filename)) return;
        this._foreignEditWarned.add(filename);

        const name = existing.name || filename;
        const msg = `"${name}" er også åben i en anden fane, og den blev ændret dér.\n\n`
            + 'Det du har på skærmen her, bliver gemt nu — men den anden fane '
            + 'viser en gammel udgave. Genindlæs den, før du retter mere dér, '
            + 'ellers skriver den det her væk igen.';
        if (typeof window !== 'undefined' && window.notifyError) window.notifyError(msg);
        else console.warn(msg);
    }

    /**
     * Sig én gang, at klassen er slettet et andet sted.
     *
     * Kaldes to steder, og derfor ligger tælleren her og ikke i kaldstedet:
     * fra `updateClass()`, når et gem opdager, at klassen er væk, og fra
     * storage-lytteren i useClasses.js, når den anden fanes sletning lander,
     * mens læreren sidder med klassen åben. Uden det fælles sæt ville de to veje
     * sige det samme to gange om den samme klasse.
     */
    warnClassDeletedElsewhere(filename, name) {
        if (this._deletedElsewhereWarned.has(filename)) return;
        this._deletedElsewhereWarned.add(filename);
        const displayName = name || filename;
        const msg = `"${displayName}" er slettet i en anden fane, og findes ikke længere.\n\n`
            + 'Det du havde på skærmen her, kan ikke gemmes — klassen blev slettet, '
            + 'mens den lå åben. Er sletningen en fejl, kan klassen hentes tilbage '
            + 'fra en backup under "Import & backup".';
        if (typeof window !== 'undefined' && window.notifyError) window.notifyError(msg);
        else console.warn(msg);
    }

    /**
     * Gem en klasse, der allerede findes.
     *
     * `options.allowCreate` er kun til gendannelse fra backup. Alle andre
     * veje ind hertil er et gem af en klasse, der allerede står i listen,
     * og findes den ikke, er den slettet et andet sted, ikke ny. Se
     * forklaringen ved `idx === -1` nedenfor.
     *
     * `options.name` sendes kun med af den samme gendannelse. Navnet i menuen
     * ligger uden for `content`, så et almindeligt gem skal lade det stå, men
     * en gendannelse bærer lærerens eget navn med i backup-filen, og det skal
     * følge med tilbage.
     */
    updateClass(filename, data, rules, idColumn, separations, settings, matrixSettings, matrixRules, topics, columnOrders, options = {}) {
        let classes = this._readClassesForWrite();
        let idx = classes.findIndex(c => c.filename === filename);

        const newContent = {
            data: data,
            rules: rules,
            id_column: idColumn,
            separations: separations,
            togetherGroups: Array.isArray(options.togetherGroups) ? options.togetherGroups
                : (classes[idx]?.content?.togetherGroups || []),
            // Gerne med én af: { ids: [hovedperson, makker, makker …] }. Falder
            // tilbage på det gemte som togetherGroups.
            preferGroups: Array.isArray(options.preferGroups) ? options.preferGroups
                : (classes[idx]?.content?.preferGroups || []),
            settings: settings || {},
            matrixSettings: matrixSettings || {},
            matrixRules: matrixRules || [],
            topics: Array.isArray(topics) ? topics : [],
            // Rangering af tekstkolonner. Eget felt. Se saveClassData i api.js
            // for, hvorfor den ikke ligger i `settings`.
            columnOrders: (columnOrders && typeof columnOrders === 'object'
                && !Array.isArray(columnOrders)) ? columnOrders : {},
            // Kolonner, læreren har foldet væk med et højreklik på overskriften.
            // Ligesom togetherGroups falder feltet tilbage på det gemte, når
            // kalderen ikke sender det med. Ellers ville et gem fra en vej,
            // der ikke kender feltet, tørre lærerens valg af.
            hiddenColumns: Array.isArray(options.hiddenColumns)
                ? options.hiddenColumns.filter(c => typeof c === 'string')
                : (classes[idx]?.content?.hiddenColumns || [])
        };

        if (data && data.length > 0) {
            // Interne felter (_rowId, _excluded) er ikke kolonner, læreren har
            // lavet, og må ikke ende i kolonnelisten. De ville dukke op i
            // "Vis:"-menuen og i elevtabellen.
            // __MatrixSource__ (dobbelt underscore) er et ægte input og bliver.
            newContent.columns = columnsOfRows(data).filter(h => !isInternalField(h));
        } else if (Array.isArray(options.columns)) {
            // Ingen elever = ingen nøgler at udlede kolonnerne af. Så er den
            // liste, fanen har i hukommelsen, den eneste kilde. Uden den bliver
            // "+ Kolonne", et omdøb og en sletning i en klasse uden elever
            // aldrig gemt, og en backup af en tom klasse kommer tilbage uden
            // kolonner.
            const seen = new Set();
            newContent.columns = options.columns.filter(c => {
                if (typeof c !== 'string' || !c || isInternalField(c) || seen.has(c)) return false;
                seen.add(c);
                return true;
            });
        }

        const stamp = new Date().toISOString();

        if (idx === -1 && !options.allowCreate) {
            // Klassen står ikke i listen. Den eneste vej hertil, hvor det
            // betyder "ny klasse", er en gendannelse fra backup. Al import
            // går gennem createClass(), som skriver klassen selv. Her betyder
            // det derfor: klassen er slettet, mens den lå åben, fx i en anden
            // fane.
            //
            // Et gem må ikke skrive klassen tilbage: den ville komme igen uden
            // sine grupper, historik og emner (cleanupClassStorage har slettet
            // dem), og elevernes navne ville være tilbage i browseren, efter at
            // læreren har slettet dem. Det lover GDPR-siden, ikke sker.
            this.warnClassDeletedElsewhere(filename, null);
            return { error: 'Klassen er slettet et andet sted og kan ikke gemmes.' };
        }

        if (idx === -1) {
            // Ny klasse (gendannelse fra backup, se options.allowCreate).
            // Klassen findes igen, så en tidligere advarsel om, at den var
            // slettet, skal ikke tie en fremtidig sletning ihjel.
            this._deletedElsewhereWarned.delete(filename);
            const restoredName = typeof options.name === 'string' && options.name.trim()
                ? options.name.trim() : null;
            classes.push({
                filename: filename,
                // Filnavnet er en slug ("3_b_samfundsfag_a"). Det duer som
                // nødnavn, men aldrig når backuppen har lærerens eget med.
                name: restoredName || filename.replace(/\.(json|csv)$/i, ''),
                last_modified: stamp,
                content: newContent
            });
        } else {
            // Intet nyt fra denne fane: lad lageret stå, som det står, også
            // hvis en anden fane har skrevet i det (se _hasOwnChange). Ikke
            // ved en gendannelse (den bærer et navn).
            if (typeof options.name !== 'string' && !this._hasOwnChange(filename, newContent)) {
                return { success: true, unchanged: true };
            }
            // Har en anden fane ændret klassen, siden denne fane sidst så den?
            // Så skal læreren høre det: gemmet skriver den andens rettelse væk.
            this._checkForeignEdit(filename, classes[idx]);
            // Opdatér den eksisterende.
            classes[idx].content = {
                ...classes[idx].content,
                ...newContent
            };
            // Kun gendannelsen sender et navn med. "Erstat" betyder, at
            // backuppens udgave af klassen træder i stedet for den her,
            // også dens navn. Et almindeligt gem har ingen `name` og lader
            // derfor omdøbninger stå.
            if (typeof options.name === 'string' && options.name.trim()) {
                classes[idx].name = options.name.trim();
            }
            classes[idx].last_modified = stamp;
        }

        if (!this._saveClasses(classes)) {
            // Skrivningen fejlede. Smid den ændrede liste væk igen, så
            // cachen ikke viser ændringen, som om den var gemt.
            this._invalidateClassesCache();
            return { error: 'Lagerplads fuld! Slet nogle klasser.' };
        }
        // Nu er det her den udgave, denne fane kender.
        this._seenModified.set(filename, stamp);
        const written = classes.find(c => c.filename === filename);
        if (written) this._seenContent.set(filename, JSON.stringify(written.content ?? null));
        this._invalidateClassesCache();
        return { success: true };
    }

    deleteClass(filename) {
        let classes = this._readClassesForWrite();
        classes = classes.filter(c => c.filename !== filename);
        // Sletningen skal rapportere, om den lykkedes: den kaldende kode rydder
        // klassens grupper, historik og emner bagefter, og de kan ikke hentes
        // tilbage. Lykkes skrivningen ikke (Safari i privat browsing afviser
        // alle skrivninger), skal oprydningen ikke køre.
        if (!this._saveClasses(classes)) {
            this._invalidateClassesCache();
            return { error: 'Klassen kunne ikke slettes — browseren afviste at gemme ændringen.' };
        }
        // Klassen findes ikke længere. Bær ikke dens tidsstempel med rundt.
        this._seenModified.delete(filename);
        this._seenContent.delete(filename);
        this._foreignEditWarned.delete(filename);
        // …og glem, at der er advaret om den. Kommer den tilbage fra en backup
        // og bliver slettet igen, skal beskeden kunne komme igen.
        this._deletedElsewhereWarned.delete(filename);
        this._invalidateClassesCache();
        return { success: true };
    }

    renameClass(filename, newName) {
        let classes = this._readClassesForWrite();
        let idx = classes.findIndex(c => c.filename === filename);
        // Teksten ses af læreren ("Fejl ved omdøbning: …"), fx når klassen er
        // slettet i en anden fane. Derfor dansk.
        if (idx === -1) return { error: CLASS_GONE };

        this._checkForeignEdit(filename, classes[idx]);
        const stamp = new Date().toISOString();
        classes[idx].name = newName;
        classes[idx].last_modified = stamp;

        if (!this._saveClasses(classes)) {
            // Skrivningen fejlede. Smid den ændrede liste væk igen, så
            // cachen ikke viser ændringen, som om den var gemt.
            this._invalidateClassesCache();
            return { error: 'Lagerplads fuld!' };
        }
        // Fanens egen skrivning må ikke ligne en fremmed fanes, ellers ville
        // et omdøb udløse advarslen ved næste gem. Står efter skrivningen,
        // ligesom i updateClass(): afviste browseren omdøbet, står det gamle
        // stempel stadig i lageret.
        this._seenModified.set(filename, stamp);
        this._invalidateClassesCache();
        return { success: true, name: newName };
    }

    /**
     * Et fast filnavn til lageret ud fra klassens navn, som læreren skrev det.
     * Bliver der intet brugbart tilbage, når tegnene er renset, hedder den "klasse".
     */
    _safeFilename(name) {
        const stripped = String(name || '').replace(/[^a-z0-9æøåÆØÅ]/gi, '_').toLowerCase();
        const trimmed = stripped.replace(/^_+|_+$/g, '');
        const base = trimmed.length > 0 ? trimmed : 'klasse';
        return base + '.csv';
    }

    createClass(name, csvContent, hasHeaders = true) {
        try {
            // Læsningen af teksten (CSV, overskrifter, advarsler) bor i
            // readClassText() i importData.js, så importens udsnit ("Sådan
            // bliver klassen") viser præcis det, der bliver oprettet.
            const read = readClassText(csvContent, hasHeaders, MAX_ROWS_PER_CLASS);
            if (read.error) return { error: read.error };
            const { headers, data, warnings } = read;

            // Hver elev får sin egen interne identitet med det samme. Derfor er
            // hverken et tomt eller et gentaget navn et problem: to elever,
            // der begge hedder "Anna Hansen", er to forskellige rækker.
            ensureRowIds(data);

            const safeName = this._safeFilename(name);
            let classes = this._readClassesForWrite();
            let finalName = safeName;
            if (classes.find(c => c.filename === finalName)) {
                finalName = safeName.replace(/\.csv$/, '') + '_' + Date.now() + '.csv';
            }

            const createStamp = new Date().toISOString();
            const newClass = {
                filename: finalName,
                name: name,
                last_modified: createStamp,
                content: {
                    columns: headers,
                    data: data,
                    rules: [],
                    id_column: headers[0]
                }
            };

            classes.push(newClass);
            if (!this._saveClasses(classes)) {
                // Se updateClass(): cachen må ikke beholde den ugemte klasse.
                this._invalidateClassesCache();
                return { error: 'Lagerplads fuld! Slet nogle klasser.' };
            }
            this._seenModified.set(finalName, createStamp);
            this._invalidateClassesCache();

            const result = { success: true, filename: newClass.filename, rowCount: data.length };
            if (warnings.length) result.warning = warnings.join('\n\n');
            return result;

        } catch (e) {
            return { error: e.message };
        }
    }

}


export const classStore = new ClassStore();

export { safeStorageSet, getStorageUsage, getStoragePressureWarning };

