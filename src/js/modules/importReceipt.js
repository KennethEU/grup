import { IMPORT_FILE } from './importData.js';
import { namesText } from './nameList.js';

// Beskederne efter en import af filer (importExcelOrCsv i ImportSection.vue).
//
// En besked viser cirka seks linjer, før den ruller, og på en Mac ses
// rullebjælken ikke. Kom årgangens fire filer ind på én gang, stod fil 1 og
// 2's titellinjer øverst, og "3 rækker var skjult og kom alligevel med" i
// fil 3 kunne ikke ses (612. gennemsyn). Derfor står det, læreren skal se
// efter, altid før det, importen selv har ordnet, på tværs af alle filerne.

/**
 * @param {Array<{ file: string, className: string, important: string[], info: string[] }>} classes
 *        én pr. oprettet klasse, også dem uden noter. `important`: noget,
 *        læreren skal tjekke eller rette. `info`: noget, importen selv ordnede
 * @param {Array<{ file: string, note: string }>} files  det, der gælder hele
 *        filen: hvilke ark der blev til klasser (sheetsNote). Står sidst
 * @returns {string} beskeden, '' når der intet er at sige
 */
export function importNotesText(classes, files = []) {
    const block = (name, notes) => (notes.length ? [`${name}: ${notes.join('\n\n')}`] : []);
    if (classes.length === 1) {
        const [{ file, important, info }] = classes;
        return block(file, [...important, ...info, ...files.map(f => f.note)]).join('');
    }
    const check = classes.filter(c => c.important.length > 0);
    // Hedder klassen ikke det samme som filen (navn efter arket, eller "2a (2)"),
    // står begge navne der. Ellers kan læreren ikke se, hvilken note der hører
    // til hvilken klasse i den første linje (613. gennemsyn).
    const label = c => (c.file.replace(IMPORT_FILE, '') === c.className ? c.file : `${c.className} (fra ${c.file})`);
    const parts = [];
    if (check.length > 0) {
        // Klassens navn i menuen, ikke filens: dér skal læreren hen.
        const which = check.length < classes.length ? `${check.length} af de ${classes.length}`
            : classes.length === 2 ? 'begge' : `alle ${classes.length}`;
        parts.push(`Se efter i ${which} klasser: ${namesText(check.map(c => c.className))}.`);
    }
    parts.push(...classes.flatMap(c => block(label(c), c.important)));
    parts.push(...classes.flatMap(c => block(label(c), c.info)));
    parts.push(...files.flatMap(f => block(f.file, [f.note])));
    return parts.join('\n\n');
}

/**
 * Hvilke ark blev til klasser, når læreren valgte flere i samme fil (603.)?
 *
 * @param {string[]} classNames  klasserne, der blev oprettet fra filen
 * @param {number} untouched     antal ark med data, læreren ikke valgte
 * @returns {string}
 */
export function sheetsNote(classNames, untouched) {
    const made = classNames.length === 1 ? `1 ark blev til klassen ${classNames[0]}.`
        : `${classNames.length} ark blev til hver sin klasse: ${namesText(classNames)}.`;
    if (untouched < 1) return made;
    return `${made} ${untouched === 1 ? 'Det sidste ark i filen blev ikke rørt.' : `De ${untouched} andre ark i filen blev ikke rørt.`}`;
}

/**
 * Filerne, der ikke blev til en klasse, én linje pr. grund. Er lageret fuldt,
 * er grunden den samme for alle filerne, og så siges den kun én gang.
 *
 * @param {Array<{ file: string, reason: string }>} failures
 * @returns {string}
 */
export function importFailuresText(failures) {
    const filesByReason = new Map();
    for (const { file, reason } of failures) {
        filesByReason.set(reason, [...(filesByReason.get(reason) || []), file]);
    }
    return [...filesByReason].map(([reason, files]) => `${namesText(files)}: ${reason}`).join('\n');
}
