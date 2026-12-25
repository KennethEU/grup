// classStore.js: klasserne i localStorage. Oprette, læse, gemme, omdøbe,
// slette, og importen af en elevliste.

import { readClassText, sameNameNote } from './importData.js';
import { ensureRowIds, isInternalField, columnsOfRows, pickDisplayColumn } from './students.js';
import { CLASSES_KEY, UNREADABLE_CLASSES_KEY, RECENT_DELETES_KEY, STORAGE_WARNED_KEY, GROUPS_PREFIX, TOPICS_PREFIX, HISTORY_PREFIX } from './storageKeys.js';
import { storageRead, storageWrite, storageRemove } from './safeStorage.js';
import { isRecord } from './classShape.js';
import { writeBlocked, deferWrite } from './classLock.js';
import { sameNameKey, sameNameShown } from './cells.js';

/**
 * En kopi gennem JSON: ingen delte objekter, intet `undefined` eller NaN.
 * Lageret udleverer og modtager kun kopier (getClass og updateClass), så
 * skærmen og lageret aldrig deler et objekt. En ændring på skærmen kan ikke
 * snige sig ind i lageret uden et gem, og omvendt.
 */
function viaJson(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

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

/**
 * Så mange elever må en klasse i en backup højst have. Grænsen er kun et værn
 * mod en ødelagt fil og er højere end importens: med "+ Elev" kan en klasse
 * komme over 500, og dens egen backup blev så afvist ved gendannelsen
 * (595. gennemsyn). Backuppen er lærerens eneste kopi.
 */
export const MAX_ROWS_IN_BACKUP = 2000;

/**
 * Så længe husker en fane sine egne skrivninger, så den kan skrive dem ind
 * igen, hvis en anden fane skriver dem væk (se _repairLostWrites). Et sådant
 * sammenstød sker inden for få millisekunder; 30 sekunder er god margen.
 */
export const OWN_WRITE_MS = 30000;

/** Svaret, når en klasse ikke (længere) findes. Læreren kan se det. */
export const CLASS_GONE = 'Klassen findes ikke længere. Den er måske slettet i en anden fane.';

/** Fejltekster ved fuldt lager. De står alene (den almene besked kommer
 *  ikke med) og vises bag fx "Fejl: " eller "fil.xlsx: ", så kun én sætning
 *  om hvad, og én om hvad læreren kan gøre. */
const FREE_SPACE_HINT = 'Slet gamle sessioner i Historik-fanen eller klasser, du ikke bruger længere '
    + '(gem en backup først), og prøv igen.';
export const STORAGE_FULL_CREATE = 'Browserens lagerplads er fuld, så klassen kunne ikke oprettes. ' + FREE_SPACE_HINT;
/** Svaret fra updateClass. Ses af læreren, når gendannelsen er tavs, fx
 *  "Testklassen kunne ikke oprettes: …" på forsiden (585. gennemsyn). */
export const STORAGE_FULL_SAVE = 'Browserens lagerplads er fuld. ' + FREE_SPACE_HINT;
/** Den almene besked, når et gem af klassen afvises (fx autoSave). Den
 *  fjernes igen af retryFailedSave() i classActions.js, når læreren har gjort
 *  plads, og gemmet så går igennem. */
export const STORAGE_FULL_GENERAL = 'Browserens lagerplads er fuld, så det seneste kunne ikke gemmes.\n\n'
    + 'Forslag:\n'
    + '- Slet gamle sessioner i Historik-fanen\n'
    + '- Slet klasser, du ikke bruger længere\n'
    + '- Eksportér en backup først, hvis du vil beholde dem';
/** Svaret, når en anden klasse allerede hedder det nye navn (renameClass). */
export function nameTakenMessage(name) {
    return `En anden klasse hedder allerede "${name}". Vælg et andet navn.`;
}
export const STORAGE_FULL_RENAME = 'Browserens lagerplads er fuld, så det nye navn kunne ikke gemmes. ' + FREE_SPACE_HINT;

/** Beskeden, når noget forsøger at skrive en klasse, en anden fane har. */
export const READ_ONLY_MESSAGE = 'Klassen er åben i en anden fane. Tryk "Arbejd her i stedet", eller luk den anden fane, og prøv igen.';

/** Klassen, en nøgle til grupper, emner eller historik hører til (ellers null). */
function classOfKey(key) {
    for (const prefix of [GROUPS_PREFIX, TOPICS_PREFIX, HISTORY_PREFIX]) {
        if (key.startsWith(prefix)) return key.slice(prefix.length);
    }
    return null;
}

/** Hører nøglen til en klasse, der kun kan ses i denne fane? */
function readOnlyKey(key) {
    const filename = classOfKey(key);
    return filename !== null && writeBlocked(filename);
}

/**
 * localStorage.setItem, der tåler fuld lagerplads.
 * Viser læreren en besked, når lageret er fuldt.
 *
 * `quiet: true` er for de kaldere, der selv siger, hvad der er tabt (fx Dan
 * grupper: "De nye grupper står på skærmen, men kunne ikke gemmes …"). Uden
 * den fik læreren to røde beskeder om det samme, fordi teksterne er
 * forskellige og derfor ikke slås sammen (238). Fejlen skrives stadig i
 * konsollen.
 *
 * @param {string} key - nøglen
 * @param {string} value - værdien
 * @param {{ quiet?: boolean }} [options]
 * @returns {boolean} true, hvis det blev gemt
 */
function safeStorageSet(key, value, { quiet = false } = {}) {
    // En klasse, en anden fane har låsen til, skrives ikke her: dens grupper,
    // emner og historik ejes af den anden fane (classLock.js, fund 2.1).
    // Svaret er "gemt", så der ikke kommer fejlbeskeder; der er intet at gemme.
    if (readOnlyKey(key)) return true;
    // Har fanen lige hængt, venter skrivningen på låseoversigten (classLock.js,
    // deferWrite). Svaret er "gemt": den kommer få ms senere.
    if (deferWrite(classOfKey(key), () => safeStorageSet(key, value, { quiet }), { key, value })) return true;
    try {
        localStorage.setItem(key, value);
        // Lageret kan være vokset over 80 %, mens fanen har stået åben.
        scheduleStoragePressureCheck();
        return true;
    } catch (e) {
        if (isQuotaError(e)) {
            console.error('[Storage] Quota exceeded for key:', key);
            // Læreren får nu en rød besked om fuldt lager (her eller fra
            // kalderen). Advarslen om "næsten fuldt" må ikke komme bagefter
            // som besked nummer to (238), så den tæller som givet.
            cancelStoragePressureCheck();
            storageWrite('sessionStorage', STORAGE_WARNED_KEY, '1');
            if (quiet) return false;
            // "Det seneste" og ikke "din seneste ændring": opstartens
            // oprydning og åbningen af en klasse skriver også herigennem,
            // uden at læreren har ændret noget.
            const msg = STORAGE_FULL_GENERAL;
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
 * kun den indekserede adgang, og både nøglen og værdien fylder.
 *
 * Tallet er TEGN (UTF-16-enheder), ikke bytes. Det er sådan, browserne selv
 * tæller grænsen: målt 5/12 2026 i Playwrights Chromium, Firefox og WebKit
 * tog én værdi højst ca. 5.242.000 tegn, og lige mange med "a" og "æ". Før
 * gangede appen med 2 (bytes i UTF-16) og sammenlignede med 5 MB, så
 * advarslen kom ved 40 % af den reelle plads og viste det dobbelte tal.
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
        total += key.length + value.length;
    }
    return { usedChars: total, usedMB: (total / (1024 * 1024)).toFixed(1) };
}

/**
 * Browserens localStorage rummer 5 Mi tegn (kaldt "5 MB") pr. domæne.
 * Advarslen skal komme, mens der stadig er plads til at gøre noget ved det.
 * Er kvoten først fuld, er den skrivning, der opdagede det, allerede tabt.
 */
const STORAGE_LIMIT_CHARS = 5 * 1024 * 1024;
const STORAGE_WARN_RATIO = 0.8;

/**
 * Kig efter fyldt lagerplads. Returnerer en lærervendt besked, når der er
 * mindre end 20 % tilbage, ellers `null`.
 */
function getStoragePressureWarning() {
    const { usedChars, usedMB } = getStorageUsage();
    if (usedChars < STORAGE_LIMIT_CHARS * STORAGE_WARN_RATIO) return null;
    const pct = Math.min(99, Math.round((usedChars / STORAGE_LIMIT_CHARS) * 100));
    // Decimalkomma, som læreren skriver det (4,3 af 5 MB).
    const mb = String(usedMB).replace('.', ',');
    return `Browserens lagerplads er ${pct} % fuld (${mb} af 5 MB). ` +
        'Alt om dine klasser ligger i browseren. Der er ingen kopi andre steder. ' +
        'Gem en backup under Import & backup, og slet så en gammel klasse eller ' +
        'gamle sessioner i Historik-fanen, mens der stadig er plads.';
}

/**
 * Under denne andel må fanen advare igen. Lavere end 80 %, så en lærer, der
 * ligger og vipper omkring grænsen, ikke får advarslen ved hvert gem.
 */
const STORAGE_REWARN_RATIO = 0.7;

/**
 * Vis advarslen om næsten fuld lagerplads, hvis fanen ikke allerede har vist
 * den. Kaldes, når siden åbner (AppTopbar), og et par sekunder efter hvert
 * gem (se scheduleStoragePressureCheck).
 *
 * Flaget i sessionStorage gør, at det er én advarsel pr. fane. Er der ryddet
 * op, så lageret er under 70 %, fjernes flaget, så fanen kan advare igen,
 * hvis lageret fyldes op på ny. En fane står tit åben i dagevis.
 *
 * @returns {boolean} true, hvis advarslen blev vist nu
 */
function warnStoragePressureOnce() {
    try {
        const warned = storageRead('sessionStorage', STORAGE_WARNED_KEY);
        const warning = getStoragePressureWarning();
        if (!warning) {
            if (warned && getStorageUsage().usedChars < STORAGE_LIMIT_CHARS * STORAGE_REWARN_RATIO) {
                storageRemove('sessionStorage', STORAGE_WARNED_KEY);
            }
            return false;
        }
        if (warned) return false;
        storageWrite('sessionStorage', STORAGE_WARNED_KEY, '1');
        // notifyError bliver stående til den klikkes væk (de andre typer
        // forsvinder selv). Beskeden kræver en handling, ikke bare et blik.
        if (window.notifyError) window.notifyError(warning);
        return true;
    } catch (e) {
        // Et lager uden length/key (låst browser) må aldrig vælte et gem.
        console.error(e);
        return false;
    }
}

/**
 * Før tjekkede appen kun lagerpladsen, når siden åbnede. En fane, der står
 * åben i dagevis, kunne fyldes op med sessioner uden et ord, til et gem
 * fejlede. Nu tjekkes der også, når der er gemt.
 *
 * Tjekket venter 2 sekunder efter det sidste gem: optællingen læser hele
 * lageret, og et gem kommer tit i byger (Dan grupper skriver flere nøgler).
 */
const PRESSURE_CHECK_DELAY_MS = 2000;
let pressureTimer = null;
// > 0, mens en gendannelse kører. Den siger selv, at lageret er næsten
// fuldt, i sin kvittering (ImportSection). Ellers kunne læreren få to røde
// beskeder om det samme.
let pressurePauses = 0;

function scheduleStoragePressureCheck() {
    if (pressureTimer !== null) clearTimeout(pressureTimer);
    pressureTimer = setTimeout(() => {
        pressureTimer = null;
        if (pressurePauses > 0) return;
        warnStoragePressureOnce();
    }, PRESSURE_CHECK_DELAY_MS);
}

/**
 * Kør `work` (fx en gendannelse) uden det udskudte tjek. Kalderen siger selv,
 * hvis lageret er næsten fuldt bagefter.
 * @template T
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
async function withoutPressureCheck(work) {
    pressurePauses++;
    try {
        return await work();
    } finally {
        pressurePauses--;
    }
}

/** Til tests: drop et ventende tjek, så det ikke rammer den næste test. */
function cancelStoragePressureCheck() {
    if (pressureTimer !== null) clearTimeout(pressureTimer);
    pressureTimer = null;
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
        this._foreignEditWarned = new Map();   // filnavn → tidsstemplet, der er advaret om

        // filename -> klassens indhold (som JSON-tekst), sådan som denne fane
        // sidst læste eller skrev det. Bruges til at se, om fanen overhovedet
        // har noget nyt at gemme. Se _hasOwnChange().
        this._seenContent = new Map();

        // filename -> klassens `restored_at` (sidste gendannelse fra backup),
        // sådan som denne fane så det, da klassen blev indlæst. Se
        // restoredElsewhere().
        this._seenRestored = new Map();

        // Klasser, denne fane allerede har sagt fra om, fordi de var slettet
        // et andet sted. Én besked pr. klasse. Se warnClassDeletedElsewhere().
        this._deletedElsewhereWarned = new Set();

        // Fanens egne skrivninger og sletninger de sidste OWN_WRITE_MS
        // (filnavn → { at, entry } og filnavn → { at, stamp }). Se
        // _repairLostWrites().
        this._ownWrites = new Map();
        this._ownDeletes = new Map();

        // Har læreren appen åben i to faner, skriver de i det samme
        // localStorage. Uden denne lytter ville fane A's cache aldrig opdage,
        // at fane B har oprettet en klasse.
        if (typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('storage', (e) => {
                if (!e.key || e.key === CLASSES_KEY) this._invalidateClassesCache();
                if (e.key === CLASSES_KEY) this._repairLostWrites();
            });
        }

    }

    /** Husk, hvad fanen selv har skrevet om klassen (se _repairLostWrites). */
    _rememberOwnWrite(classes, filename) {
        const entry = classes.find(c => c.filename === filename);
        if (!entry) return;
        this._ownDeletes.delete(filename);
        this._ownWrites.set(filename, { at: Date.now(), entry: JSON.stringify(entry) });
    }

    /** Husk, at fanen selv har slettet klassen (se _repairLostWrites). */
    _rememberOwnDelete(filename) {
        this._ownWrites.delete(filename);
        this._ownDeletes.set(filename, { at: Date.now(), stamp: new Date().toISOString() });
    }

    /** Sletninger det sidste minut, som alle faner kan se (filnavn → ISO-tid). */
    _recentDeletes() {
        try {
            const parsed = JSON.parse(localStorage.getItem(RECENT_DELETES_KEY) || '{}');
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch {
            return {};
        }
    }

    /**
     * Skriv sletningen, så en anden fane kan se, at klassen er slettet med
     * vilje og ikke bare mangler i en forsinket liste. Skrives FØR listen:
     * browseren sender en fanes skrivninger videre i rækkefølge, så den anden
     * fane kender sletningen, når den hører om den nye liste.
     */
    _markDeleted(filename, stamp = new Date().toISOString()) {
        const keep = Date.now() - 2 * OWN_WRITE_MS;
        const marks = Object.fromEntries(Object.entries(this._recentDeletes())
            .filter(([, at]) => typeof at === 'string' && Date.parse(at) >= keep));
        marks[filename] = stamp;
        try { localStorage.setItem(RECENT_DELETES_KEY, JSON.stringify(marks)); } catch { /* fuldt lager: så kan sletningen i værste fald komme tilbage */ }
    }

    /**
     * En anden fane har lige skrevet klasselisten. Står en af denne fanes
     * egne, nye skrivninger ikke i den, skrives den ind igen.
     *
     * Hver skrivning gemmer HELE `grupdk_classes`. Retter fane A klassen 2.a
     * og fane B klassen 3.b på samme tid, kan B nå at læse listen, før A's
     * skrivning er nået frem til B (browseren sender den videre mellem
     * fanerne lidt efter). B skriver så sin udgave af hele listen, og A's
     * rettelse af 2.a er væk, uden at nogen siger det (kritisk gennemgang
     * 15/12, F18). En lås hjælper ikke, for B kan stadig læse en forsinket
     * udgave.
     *
     * Derfor ser fanen efter, når den hører om en anden fanes skrivning:
     *   - en klasse, fanen selv har skrevet, står med et ældre tidsstempel
     *     eller mangler helt → fanens udgave skrives ind igen
     *   - en klasse, fanen selv har slettet, står der igen med et tidsstempel
     *     fra før sletningen → den fjernes igen
     * En anden fanes nyere udgave af samme klasse (nyere `last_modified`)
     * røres ikke. Kun skrivninger fra de sidste OWN_WRITE_MS tæller, så en
     * gammel skrivning aldrig vækker en klasse, der er slettet med vilje.
     * Skriver fanen ingenting, skriver den heller ikke igen, så to faner kan
     * ikke skubbe listen frem og tilbage.
     */
    _repairLostWrites() {
        const now = Date.now();
        for (const [name, w] of this._ownWrites) if (now - w.at > OWN_WRITE_MS) this._ownWrites.delete(name);
        for (const [name, d] of this._ownDeletes) if (now - d.at > OWN_WRITE_MS) this._ownDeletes.delete(name);
        if (!this._ownWrites.size && !this._ownDeletes.size) return;

        const classes = this._readClassesForWrite();
        if (this._unreadableRaw !== null) return;
        const deletedElsewhere = this._recentDeletes();
        let changed = false;
        for (const [name, w] of [...this._ownWrites]) {
            let mine;
            try { mine = JSON.parse(w.entry); } catch { continue; }
            const at = classes.findIndex(c => c.filename === name);
            if (at === -1) {
                // Slettet med vilje i en anden fane efter fanens skrivning:
                // så skal den blive væk.
                const deletedAt = deletedElsewhere[name];
                if (deletedAt && (!mine.last_modified || String(deletedAt) >= String(mine.last_modified))) {
                    this._ownWrites.delete(name);
                    continue;
                }
                classes.push(mine);
                changed = true;
            } else if (String(classes[at].last_modified || '') < String(mine.last_modified || '')) {
                classes[at] = mine;
                changed = true;
            }
        }
        for (const [name, d] of this._ownDeletes) {
            const at = classes.findIndex(c => c.filename === name);
            if (at !== -1 && String(classes[at].last_modified || '') <= d.stamp) {
                classes.splice(at, 1);
                changed = true;
                // Slettede den anden fane en klasse i samme øjeblik, skrev den
                // mærket om denne sletning væk. Uden det skrev den klassen ind
                // igen hver gang, den blev fjernet (632. gennemsyn).
                this._markDeleted(name, d.stamp);
            }
        }
        if (!changed) return;
        if (!this._saveClasses(classes, { quiet: true })) console.error('[ClassStore] En rettelse, en anden fane skrev væk, kunne ikke gemmes igen');
        this._invalidateClassesCache();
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
            // En post, der ikke er et objekt (fx `null` i listen), bærer ingen
            // klasse og tages ud. Ellers kastede hvert `c.filename` nedenfor:
            // ALLE klasser forsvandt af menuen, og hverken gem, backup eller
            // gendannelse virkede, uden en besked (183. gennemsyn, (224)).
            // Næste gem skriver listen uden posten; de rigtige klasser står.
            const entries = Array.isArray(parsed)
                ? parsed.filter(c => c !== null && typeof c === 'object' && !Array.isArray(c)) : [];
            if (Array.isArray(parsed) && entries.length < parsed.length) {
                console.error(`[ClassStore] ${parsed.length - entries.length} post(er) i klasselisten var ikke en klasse og er sprunget over`);
            }
            this._classesCache = entries;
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
     * `quiet`: se _saveClasses().
     *
     * @returns {boolean} true, hvis klasselisten må skrives
     */
    _keepUnreadableCopy({ quiet = false } = {}) {
        if (this._unreadableRaw == null) return true;
        try {
            if (localStorage.getItem(UNREADABLE_CLASSES_KEY) !== null) return true;
        } catch (e) {
            return false;
        }
        return safeStorageSet(UNREADABLE_CLASSES_KEY, this._unreadableRaw, { quiet });
    }

    /**
     * Skriv hele klasselisten, efter at en ulæselig udgave er lagt til side.
     *
     * `quiet: true` er for de kaldere, hvis fejltekst selv siger, at lageret
     * er fuldt (oprettelse, omdøb og gendannelse). Ellers fik læreren den
     * almene røde besked ved siden af kalderens egen om det samme (238).
     * Det almindelige gem af en klasse (autoSave) siger intet selv og
     * beholder derfor den almene besked.
     */
    _saveClasses(classes, { quiet = false } = {}) {
        if (!this._keepUnreadableCopy({ quiet })) return false;
        return safeStorageSet(CLASSES_KEY, JSON.stringify(classes), { quiet });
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
     *
     * Svaret er en kopi (viaJson). Klassen i listen er cachens eget objekt,
     * og en kalder, der retter i den, ville ellers rette i cachen uden at gemme.
     */
    getClass(filename, { track = false } = {}) {
        const classes = this.getClasses();
        const cls = classes.find(c => c.filename === filename);
        if (!cls) return undefined;
        // Hold styr på, hvilken udgave af klassen fanen kender. Se _checkForeignEdit().
        if (track) {
            this._seenModified.set(filename, cls.last_modified || null);
            this._seenContent.set(filename, JSON.stringify(cls.content ?? null));
            this._seenRestored.set(filename, cls.restored_at || null);
            // Klassen findes og åbnes nu. Er den før slettet i en anden fane
            // og siden oprettet igen dér med samme filnavn (filnavnet kommer
            // af navnet), skal en ny sletning give beskeden igen. Ellers
            // lukkede fanen klassen uden et ord (534. gennemsyn).
            this._deletedElsewhereWarned.delete(filename);
        }
        return viaJson(cls);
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
        const stamp = existing.last_modified || null;
        if (stamp === seen) return;

        // Er indholdet det samme, som fanen kender, er klassen kun omdøbt (et
        // omdøb sætter også et nyt tidsstempel). Det er ingen konflikt, og
        // en advarsel her brugte før den eneste advarsel op (fund 2.2).
        if (JSON.stringify(existing.content ?? null) === this._seenContent.get(filename)) {
            this._seenModified.set(filename, stamp);
            return;
        }

        // Én gang pr. ændring i den anden fane, ikke én gang i fanens levetid:
        // før tav en senere, ægte konflikt, når den første advarsel var givet
        // (fund 2.2). Samme ændring giver ikke advarslen to gange.
        if (this._foreignEditWarned.get(filename) === stamp) return;
        this._foreignEditWarned.set(filename, stamp);

        const name = existing.name || filename;
        const msg = `"${name}" er også åben i en anden fane, og den blev ændret dér.\n\n`
            + 'Det du har på skærmen her, bliver gemt nu, men den anden fane '
            + 'viser en gammel udgave. Genindlæs den, før du retter mere dér, '
            + 'ellers skriver den det her væk igen.';
        if (typeof window !== 'undefined' && window.notifyError) window.notifyError(msg);
        else console.warn(msg);
    }

    /**
     * Er klassen gendannet fra en backup i en anden fane, siden denne fane
     * indlæste den? Svarer gendannelsens tidsstempel, ellers null.
     *
     * En backup af samme klasse har de samme elever (samme _rowId), så
     * elevsættet kan ikke se den (noticeForeignRoster i storage.js). Uden
     * dette sagde fanen intet, og første rettede celle skrev den gamle udgave
     * tilbage over gendannelsen (267. gennemsyn).
     */
    restoredElsewhere(filename) {
        if (!this._seenRestored.has(filename)) return null;
        const cls = this.getClasses().find(c => c.filename === filename);
        const stamp = (cls && cls.restored_at) || null;
        return stamp && stamp !== this._seenRestored.get(filename) ? stamp : null;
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
            + 'Det du havde på skærmen her, kan ikke gemmes. Klassen blev slettet, '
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
     *
     * `options.quiet` sendes også kun af gendannelsen (se _saveClasses).
     *
     * `content` har de samme feltnavne, som klassen har i lageret: data, rules,
     * id_column, separations, togetherGroups, preferGroups, settings,
     * matrixSettings, matrixRules, topics, columnOrders, hiddenColumns,
     * scaleNotes og columns. Kun de felter læses (listen i `newContent` herunder). Alt
     * andet i objektet ses der bort fra, så fx en backups `groups` eller
     * `filename` aldrig havner inde i klassens indhold.
     *
     * Et felt, der mangler i `content`, giver for togetherGroups,
     * preferGroups, hiddenColumns og scaleNotes det gemte (en vej, der ikke kender
     * feltet, må ikke tørre lærerens valg af). De øvrige felter skrives,
     * som de er sendt, så de skal altid med.
     */
    updateClass(filename, content = {}, options = {}) {
        // Skrivebeskyttet i denne fane: den anden fane har låsen og ejer
        // klassen (classLock.js, fund 2.1). Intet skrives, og der er ingen fejl.
        // En gendannelse (allowCreate) får en fejl: den ville ellers tælle
        // klassen som gendannet og bagefter rydde dens grupper i lageret.
        if (writeBlocked(filename)) {
            if (options.allowCreate) return { error: READ_ONLY_MESSAGE, readOnly: true };
            return { success: true, unchanged: true, readOnly: true };
        }
        // Har fanen lige hængt, venter gemmet på låseoversigten (classLock.js,
        // deferWrite) og køres igen med de samme argumenter. En gendannelse
        // venter ikke: den har sin egen lås (claimClassForWrite).
        if (!options.allowCreate && deferWrite(filename, () => this.updateClass(filename, content, options))) {
            return { success: true, deferred: true };
        }
        // En kopi af det, der gemmes (viaJson), så lageret ikke holder fast i
        // skærmens objekter.
        const {
            data, rules, id_column: idColumn, separations, settings, matrixSettings,
            matrixRules, topics, columnOrders, togetherGroups, preferGroups, hiddenColumns, scaleNotes, columns,
        } = isRecord(content) ? viaJson(content) : {};
        let classes = this._readClassesForWrite();
        let idx = classes.findIndex(c => c.filename === filename);
        // Det gemte indhold, men kun hvis det er et objekt. Et `content` som
        // tekst ville blive spredt ud som nøglerne "0", "1" … (184. gennemsyn).
        const stored = isRecord(classes[idx]?.content) ? classes[idx].content : {};
        // Et felt, kalderen ikke sender, falder tilbage på det gemte, men kun
        // hvis det gemte er en liste. Ellers bliver fx `togetherGroups: "x"`
        // stående i lageret for altid.
        const storedList = (key) => (Array.isArray(stored[key]) ? stored[key] : []);

        const newContent = {
            data: data,
            rules: rules,
            id_column: idColumn,
            separations: separations,
            togetherGroups: Array.isArray(togetherGroups) ? togetherGroups
                : storedList('togetherGroups'),
            // Gerne med én af: { ids: [hovedperson, makker, makker …] }. Falder
            // tilbage på det gemte som togetherGroups.
            preferGroups: Array.isArray(preferGroups) ? preferGroups
                : storedList('preferGroups'),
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
            hiddenColumns: Array.isArray(hiddenColumns)
                ? hiddenColumns.filter(c => typeof c === 'string')
                : storedList('hiddenColumns'),
            // Noter om skalaen pr. kolonne: værdier uden for skalaen og
            // Kategorisér-reglernes rækkefølge (scaleNotesFor i
            // columnOrders.js). Et opslag som columnOrders, og som
            // hiddenColumns falder det tilbage på det gemte, når kalderen ikke
            // sender det. Sidst, så nøglerækkefølgen for de andre felter er
            // som før (_hasOwnChange sammenligner JSON-tekst).
            scaleNotes: isRecord(scaleNotes) ? scaleNotes
                : (isRecord(stored.scaleNotes) ? stored.scaleNotes : {})
        };

        if (data && data.length > 0) {
            // Interne felter (_rowId, _excluded) er ikke kolonner, læreren har
            // lavet, og må ikke ende i kolonnelisten. De ville dukke op i
            // "Vis:"-menuen og i elevtabellen.
            // __MatrixSource__ (dobbelt underscore) er et ægte input og bliver.
            const fromRows = columnsOfRows(data).filter(h => !isInternalField(h));
            // Rækkefølgen kommer fra fanens kolonneliste, når den sendes med.
            // Nøglerne kan ikke bære den: JavaScript lægger altid en nøgle,
            // der er et heltal ("2025"), forrest i et objekt, så en flyttet
            // kolonne med et tal som navn hoppede forrest igen ved næste gem
            // (kritisk gennemgang 2.10). Kolonner, kun rækkerne kender,
            // lægges bagest i nøglernes orden.
            const present = new Set(fromRows);
            const ordered = [];
            for (const c of (Array.isArray(columns) ? columns : [])) {
                if (typeof c === 'string' && present.has(c) && !ordered.includes(c)) ordered.push(c);
            }
            newContent.columns = [...ordered, ...fromRows.filter(c => !ordered.includes(c))];
        } else if (Array.isArray(columns)) {
            // Ingen elever = ingen nøgler at udlede kolonnerne af. Så er den
            // liste, fanen har i hukommelsen, den eneste kilde. Uden den bliver
            // "+ Kolonne", et omdøb og en sletning i en klasse uden elever
            // aldrig gemt, og en backup af en tom klasse kommer tilbage uden
            // kolonner.
            const seen = new Set();
            newContent.columns = columns.filter(c => {
                if (typeof c !== 'string' || !c || isInternalField(c) || seen.has(c)) return false;
                seen.add(c);
                return true;
            });
        }

        const stamp = new Date().toISOString();
        // `allowCreate` sendes kun af gendannelsen fra backup (restoreBackup).
        // Det er den, der afgør, at kaldet er en gendannelse, ikke `name`:
        // en gammel eller håndrettet backup kan mangle navnet. Før blev en
        // sådan gendannelse regnet for et almindeligt gem. Så fik den anden
        // fane ingen besked, og kendte fanen her backuppens indhold, blev
        // intet skrevet (351. gennemsyn).
        const restoring = options.allowCreate === true;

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
            // ved en gendannelse: den skal skrive backuppen, også når fanen
            // her kender netop det indhold.
            if (!restoring && !this._hasOwnChange(filename, newContent)) {
                return { success: true, unchanged: true };
            }
            // Har en anden fane ændret klassen, siden denne fane sidst så den?
            // Så skal læreren høre det: gemmet skriver den andens rettelse væk.
            this._checkForeignEdit(filename, classes[idx]);
            // Opdatér den eksisterende.
            classes[idx].content = {
                ...stored,
                ...newContent
            };
            // Kun gendannelsen sender et navn med. "Erstat" betyder, at
            // backuppens udgave af klassen træder i stedet for den her,
            // også dens navn. Et almindeligt gem har ingen `name` og lader
            // derfor omdøbninger stå. En backup uden navn lader også navnet stå.
            if (restoring && typeof options.name === 'string' && options.name.trim()) {
                classes[idx].name = options.name.trim();
            }
            // Et spor af gendannelsen, som en anden fane med klassen åben
            // kan se (restoredElsewhere). Står ved siden af last_modified,
            // ikke i content, så det ikke kommer med i en backup. Også når
            // backuppen ikke har et navn (351. gennemsyn).
            if (restoring) classes[idx].restored_at = stamp;
            classes[idx].last_modified = stamp;
        }

        // Kun gendannelsen sender `quiet`: dens kvittering nævner klassen og
        // siger, at der skal frigøres plads (ImportSection.vue).
        if (!this._saveClasses(classes, { quiet: options.quiet === true })) {
            // Skrivningen fejlede. Smid den ændrede liste væk igen, så
            // cachen ikke viser ændringen, som om den var gemt.
            this._invalidateClassesCache();
            // `storageFull`: den almene røde besked er allerede vist (med
            // mindre `quiet`), så en kalder, der selv viser `error`, kan lade
            // være (Erstat elevlisten, 518. gennemsyn).
            return { error: STORAGE_FULL_SAVE, storageFull: true };
        }
        // Nu er det her den udgave, denne fane kender.
        this._rememberOwnWrite(classes, filename);
        this._seenModified.set(filename, stamp);
        const written = classes.find(c => c.filename === filename);
        if (written) this._seenContent.set(filename, JSON.stringify(written.content ?? null));
        this._invalidateClassesCache();
        return { success: true };
    }

    deleteClass(filename) {
        let classes = this._readClassesForWrite();
        classes = classes.filter(c => c.filename !== filename);
        this._markDeleted(filename);
        // Sletningen skal rapportere, om den lykkedes: den kaldende kode rydder
        // klassens grupper, historik og emner bagefter, og de kan ikke hentes
        // tilbage. Lykkes skrivningen ikke (Safari i privat browsing afviser
        // alle skrivninger), skal oprydningen ikke køre.
        if (!this._saveClasses(classes)) {
            this._invalidateClassesCache();
            return { error: 'Klassen kunne ikke slettes. Browseren afviste at gemme ændringen.' };
        }
        this._rememberOwnDelete(filename);
        // Klassen findes ikke længere. Bær ikke dens tidsstempel med rundt.
        this._seenModified.delete(filename);
        this._seenContent.delete(filename);
        this._seenRestored.delete(filename);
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

        // Et navn, en ANDEN klasse har (sameNameKey: store og små bogstaver og
        // mellemrum tæller ikke), afvises. Ellers står der to ens "3.a" i
        // klassemenuen, Eksportér og Historik, og læreren kan slette den
        // forkerte. Ny klasse og import giver selv et tal bag (_freeClassName),
        // men her har læreren skrevet navnet med vilje, så det skal ikke ændres
        // i stilhed (571. gennemsyn). Klassen selv tæller ikke: "3a" må gerne
        // blive til "3A".
        const key = sameNameKey(newName);
        const other = classes.find(c => c.filename !== filename && sameNameKey(c?.name ?? '') === key);
        if (other) return { error: nameTakenMessage(other.name) };

        // Omdøbet skriver kun navnet, ikke indholdet. Det skriver altså ikke
        // en anden fanes rettelse væk, og der er intet at advare om her. Men
        // kendte fanen ikke den nyeste udgave, må den heller ikke lade som om
        // bagefter (se nedenfor), ellers tier advarslen ved næste gem.
        const prevModified = classes[idx].last_modified || null;
        const seen = this._seenModified.get(filename);
        const stamp = new Date().toISOString();
        classes[idx].name = newName;
        classes[idx].last_modified = stamp;

        // Tavst: kalderen viser fejlteksten ("Fejl ved omdøbning: …"), og
        // den siger selv, at lageret er fuldt.
        if (!this._saveClasses(classes, { quiet: true })) {
            // Skrivningen fejlede. Smid den ændrede liste væk igen, så
            // cachen ikke viser ændringen, som om den var gemt.
            this._invalidateClassesCache();
            return { error: STORAGE_FULL_RENAME };
        }
        this._rememberOwnWrite(classes, filename);
        // Fanens egen skrivning må ikke ligne en fremmed fanes, ellers ville
        // et omdøb udløse advarslen ved næste gem. Står efter skrivningen,
        // ligesom i updateClass(): afviste browseren omdøbet, står det gamle
        // stempel stadig i lageret.
        //
        // Men kun hvis fanen kendte udgaven før omdøbet. Har en anden fane
        // rettet klassen imellem, viser fanen her stadig den gamle udgave.
        // Rykkede stemplet frem, ville næste gem her skrive den anden fanes
        // rettelse væk uden advarsel (315. gennemsyn). Så bliver det gamle
        // stempel stående, og gemmet advarer som altid.
        if (seen === undefined || seen === prevModified) {
            this._seenModified.set(filename, stamp);
        }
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

    /**
     * Et navn, ingen anden klasse har. Findes navnet allerede (samme navn
     * uanset store og små bogstaver og ekstra mellemrum, sameNameKey), får
     * den nye klasse "(2)", "(3)" … bag navnet. Ellers står navnet, som
     * læreren skrev det.
     */
    _freeClassName(name, classes) {
        const taken = new Set(classes.map(c => sameNameKey(c?.name ?? '')));
        if (!taken.has(sameNameKey(name))) return name;
        const base = sameNameShown(name);
        let n = 2;
        while (taken.has(sameNameKey(`${base} (${n})`))) n++;
        return `${base} (${n})`;
    }

    createClass(name, csvContent, hasHeaders = true) {
        try {
            // Læsningen af teksten (CSV, overskrifter, advarsler) bor i
            // readClassText() i importData.js, så importens udsnit ("Sådan
            // bliver klassen") viser præcis det, der bliver oprettet.
            const read = readClassText(csvContent, hasHeaders, MAX_ROWS_PER_CLASS);
            if (read.error) return { error: read.error };
            const { headers, data, warnings, infoWarnings } = read;

            // Hver elev får sin egen interne identitet med det samme. Derfor er
            // hverken et tomt eller et gentaget navn et problem: to elever,
            // der begge hedder "Anna Hansen", er to forskellige rækker.
            ensureRowIds(data);

            const safeName = this._safeFilename(name);
            let classes = this._readClassesForWrite();
            let finalName = safeName;
            const taken = new Set(classes.map(c => c.filename));
            if (taken.has(finalName)) {
                // Et tidsstempel er ikke et unikt navn: trækker læreren flere
                // små filer med samme navn ind, kan de blive oprettet i samme
                // millisekund. Så tælles der op, ligesom i restoreBackup().
                const stampedBase = safeName.replace(/\.csv$/, '') + '_' + Date.now();
                finalName = stampedBase + '.csv';
                for (let suffix = 2; taken.has(finalName); suffix++) {
                    finalName = `${stampedBase}_${suffix}.csv`;
                }
            }

            // To klasser med samme navn kan ikke kendes fra hinanden i
            // klassemenuen, i Eksportér eller i Historik. Indsætter læreren
            // en ny liste til "3.a" ved siden af den gamle (med regler og
            // rangering), er det let at slette eller eksportere den forkerte.
            // Den nye får derfor et tal bag navnet, ligesom "(gendannet)" ved
            // en backup (341. gennemsyn).
            const shownName = this._freeClassName(name, classes);

            const createStamp = new Date().toISOString();
            const newClass = {
                filename: finalName,
                name: shownName,
                last_modified: createStamp,
                content: {
                    columns: headers,
                    data: data,
                    rules: [],
                    // Navn-kolonnen, ikke bare den første (fund 2.20).
                    id_column: pickDisplayColumn(headers, data) ?? headers[0]
                }
            };

            classes.push(newClass);
            // Tavst: alle kaldere viser fejlteksten (importen, Ny klasse),
            // og den siger selv, at lageret er fuldt.
            if (!this._saveClasses(classes, { quiet: true })) {
                // Se updateClass(): cachen må ikke beholde den ugemte klasse.
                this._invalidateClassesCache();
                return { error: STORAGE_FULL_CREATE };
            }
            this._rememberOwnWrite(classes, finalName);
            this._seenModified.set(finalName, createStamp);
            this._invalidateClassesCache();

            const result = { success: true, filename: newClass.filename, rowCount: data.length, name: shownName };
            if (shownName !== name) {
                const nameNote = `Der findes allerede en klasse, der hedder "${sameNameShown(name)}". `
                    + `Den nye hedder "${shownName}", så du kan kende dem fra hinanden.`;
                warnings.unshift(nameNote);
                infoWarnings.unshift(nameNote);
            }
            if (warnings.length) result.warning = warnings.join('\n\n');
            // De samme advarsler, delt i to: noget, læreren skal se efter, og
            // noget, importen selv har ordnet. Fil-importen sætter det første
            // øverst (importReceipt.js, 612. gennemsyn).
            result.notes = { important: warnings.filter(w => !infoWarnings.includes(w)), info: infoWarnings };
            // Noten om ens navne (sameNameNote) står i udsnittet, når læreren
            // indsætter tekst. En fil (Excel, CSV) har intet udsnit, så
            // importen af filer skal have den med i sin besked. Den ligger for
            // sig selv og ikke i `warning`, så indsæt-vejen ikke siger den
            // to gange (456. gennemsyn).
            const sameNames = sameNameNote(data, newClass.content.id_column, headers);
            if (sameNames) result.sameNames = sameNames;
            return result;

        } catch (e) {
            return { error: e.message };
        }
    }

}


export const classStore = new ClassStore();

export {
    safeStorageSet, getStorageUsage, getStoragePressureWarning,
    warnStoragePressureOnce, withoutPressureCheck, cancelStoragePressureCheck,
};

