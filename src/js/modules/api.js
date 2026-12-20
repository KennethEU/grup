// api.js: det, appen bruger til at læse og skrive klasserne.
// Backup-filen ud og ind ligger i backup.js.
//
// Klasserne ligger i browserens lager (classStore.js), som kaldes direkte.
// To ting gælder for alle kald:
//  - Skærmen og lageret deler aldrig det samme objekt. Lageret sørger selv
//    for det: getClass() udleverer en kopi, og updateClass() gemmer en kopi
//    (viaJson i classStore.js). Alle andre svar er nye objekter.
//  - En uventet fejl kaster ikke, men svarer { error: 'Intern fejl: …' },
//    som kalderne viser til læreren.

import { classStore, CLASS_GONE } from './classStore.js';
import { isRecord, tidyClassFields } from './classShape.js';
import { hasDeferredWrites, deferredWritesSettled } from './classLock.js';

/**
 * Kør et kald til lageret og svar med dets svar, eller en fejl uden at kaste.
 *
 * `read: true` venter først på de gem, der står i kø efter et hæng
 * (deferWrite i classLock.js). De har svaret "gemt", men står ikke i lageret
 * endnu. Uden ventetiden manglede en backup lige efter et hæng det sidst
 * gemte, og en klasse, der blev åbnet igen, kom op i sin gamle udgave, som
 * næste gem så skrev tilbage (485. gennemsyn). Står intet i kø, læses
 * lageret med det samme, som altid. Ventetiden ender altid: låseoversigten
 * svarer, og en fejl derfra skriver køen (deferWrite).
 */
async function call(work, { read = false } = {}) {
    try {
        if (read && hasDeferredWrites()) await deferredWritesSettled();
        return work();
    } catch (e) {
        console.error('[api] Uventet fejl:', e);
        return { error: 'Intern fejl: ' + (e && e.message) };
    }
}

/**
 * Listen over klasser: kun filnavn, navn og hvornår de sidst er ændret.
 * En post uden filnavn kan hverken åbnes eller slettes og vises ikke.
 * Svaret er en liste eller { error }. Kalderne tjekker med Array.isArray.
 */
export async function fetchClasses() {
    return call(() => classStore.getClasses().filter(c => typeof c.filename === 'string' && c.filename).map(c => ({
        filename: c.filename,
        name: c.name || c.filename,
        last_modified: c.last_modified,
    })), { read: true });
}

/**
 * Hent én klasse. `track: true` kun, når klassen skal på skærmen (valg af
 * klasse i useClasses.js). Backuppen og andre, der bare læser, lader den
 * være. Se getClass() i classStore.js.
 *
 * I lageret ligger indholdet under `content`. Appen vil have det fladt
 * ({ filename, name, data, rules … }).
 */
export async function fetchClass(filename, { track = false } = {}) {
    return call(() => {
        const cls = classStore.getClass(filename, { track });
        if (!cls) return { error: CLASS_GONE };
        // Et `content`, der ikke er et objekt (fx tekst), ville blive spredt
        // ud som nøglerne "0", "1", "2" … og gemt sådan. Så er der intet at
        // læse, og klassen er tom.
        const flat = {
            ...(isRecord(cls.content) ? cls.content : {}),
            filename: cls.filename,
            name: cls.name,
            last_modified: cls.last_modified,
        };
        // Felter med forkert form rettes her, så både åbningen og backuppen
        // får en klasse, de kan bruge (tidyClassFields i classShape.js). Det
        // er en kopi: lageret rettes først ved næste gem.
        const fixed = tidyClassFields(flat);
        if (fixed.length) console.error(`[Klasse] ${filename}: ${fixed.join('; ')}`);
        return flat;
    }, { read: true });
}

/** Svaret er lagerets eget: { success: true } eller { error }. */
export async function deleteClass(filename) {
    return call(() => classStore.deleteClass(filename));
}

export async function renameClass(filename, newName) {
    return call(() => classStore.renameClass(filename, newName));
}

/**
 * `hasHeaders`: 'auto' lader importen afgøre, om første linje er
 * kolonnenavne (looksLikeHeaderRow i importData.js). Ellers er standarden ja.
 */
export async function createClassFromPaste(name, content, hasHeaders) {
    return call(() => classStore.createClass(
        name,
        content,
        hasHeaders === 'auto' ? 'auto' : hasHeaders !== false,
    ));
}

/**
 * Gem en klasse. `content` har klassens egne feltnavne (data, rules,
 * id_column, separations, togetherGroups, preferGroups, settings,
 * matrixSettings, matrixRules, topics, columnOrders, hiddenColumns, scaleNotes,
 * columns),
 * og updateClass() i classStore.js læser netop dem. Et nyt klassefelt skal
 * derfor kun nævnes dér, i autoSave (classActions.js) og i gendannelsen
 * (restoreBackup i backup.js), ikke i en lang række argumenter.
 *
 * `columnOrders` er rangeringen af tekstkolonner ({ "Niveau": ["Lav", …] }).
 * Den ligger som sit eget felt og ikke i `settings`, fordi
 * `runHistory.restoreSession()` erstatter `settings` i sin helhed, når læreren
 * går tilbage til en tidligere kørsel med indstillinger. Rangeringen
 * beskriver kolonnen, ikke kørslen, og skal ikke rulles tilbage.
 *
 * togetherGroups, preferGroups, hiddenColumns (de kolonner, læreren har
 * foldet væk i elevlisten) og scaleNotes (noter om en kolonnes skala, se
 * scaleNotesFor i columnOrders.js) falder tilbage på det gemte, hvis de mangler.
 * `columns` bruges kun, når klassen ingen elever har.
 *
 * `options.allowCreate` er kun til gendannelse fra backup: dér skal en klasse
 * kunne skrives, selvom den ikke findes i forvejen. Alle andre kald er et gem
 * af en klasse, læreren har åben. Findes den ikke længere, er den slettet i
 * en anden fane, og så må gemmet ikke skrive den tilbage. Se updateClass().
 * Flaget er også det, der gør kaldet til en gendannelse (stemplet
 * `restored_at`, og ingen "intet nyt"-genvej), med eller uden navn.
 *
 * `options.name` er også kun til gendannelse. Klassens viste navn ligger uden
 * for `content`, så et almindeligt gem rører det aldrig. En gendannelse
 * opretter klassen forfra, og uden navnet her finder updateClass() på et selv
 * ud fra filnavnet ("3_b_samfundsfag_a"). Se updateClass() i classStore.js.
 *
 * `options.quiet` er også kun til gendannelse: afvises klassen (fuldt lager),
 * kommer den almene røde besked ikke, for kvitteringen siger det selv.
 */
export async function saveClassData(filename, content, options = {}) {
    return call(() => classStore.updateClass(
        filename,
        // updateClass() gemmer en kopi, så lageret ikke holder fast i skærmens objekter.
        content,
        {
            allowCreate: options.allowCreate === true,
            name: typeof options.name === 'string' ? options.name : undefined,
            // Kun gendannelsen: dens kvittering siger selv, at lageret er fuldt.
            quiet: options.quiet === true,
        },
    ));
}
