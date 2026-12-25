import { namesText } from './nameList.js';
import { plural } from './plural.js';

// Kvitteringens "Bemærk:"-del efter en gendannelse, når en klasse kom ind,
// men noget af dens indhold ikke gjorde (restoreBackup i backup.js → partial[]).
// Tallet nævnes pr. klasse, så læreren kan se, hvor meget der mangler.
// Bruges af backup-gendannelsen (ImportSection.vue).

// Fra så mange klasser samles de manglende sessioner i én sætningsdel, og
// klasserne, der skal slettes, nævnes efter rådet (610. gennemsyn).
export const MANY_CLASSES = 3;

/**
 * Én sætningsdel pr. klasse, fx "for 3.a kom kun 3 af de 12 gemte
 * sessioner med" eller "for 3.a kunne emner ikke gendannes".
 *
 * Tallet efter "af" er det, gendannelsen prøvede at skrive, efter de to
 * lofter (50 sessioner, 90 dage), som kvitteringen nævner for sig. Det
 * manglende kan skyldes fuld lagerplads eller en session, filen ikke selv
 * havde indholdet til. Derfor siger kvitteringen begge dele.
 *
 * Mangler tre eller flere klasser sessioner, står de samlet: "i 3 klasser kom
 * ikke alle gemte sessioner med: 3.a (3 af 12), …". Ti ens sætninger læser ingen.
 *
 * @param {Array<{filename: string, name?: string, parts: string[], sessionsRestored?: number,
 *   sessionsMissing?: number}>} partial
 * @param {(filename: string) => string} nameOf klassens navn til læreren
 * @returns {string[]} sætningsdele uden stort begyndelsesbogstav og punktum
 */
export function describePartialRestore(partial, nameOf = (f) => f) {
    const notes = [];
    const list = Array.isArray(partial) ? partial : [];
    const together = list.filter(p => Number(p.sessionsMissing) > 0).length >= MANY_CLASSES;
    const counts = [];
    list.forEach(p => {
        // Navnet, klassen fik (fx "3.a (gendannet)"), står i p.name. Ellers
        // ville en omdøbt klasse stå med sit filnavn med tidsstempel.
        const name = (typeof p.name === 'string' && p.name) ? p.name : nameOf(p.filename);
        const restored = Number(p.sessionsRestored) || 0;
        const missing = Number(p.sessionsMissing) || 0;
        let parts = Array.isArray(p.parts) ? p.parts : [];

        // Kendes tallene, siger de mere end ordet "historik".
        if (missing > 0) {
            const total = restored + missing;
            if (together) {
                counts.push(`${name} (${restored} af ${total})`);
            } else if (restored > 0) {
                notes.push(`for ${name} kom kun ${restored} af de ${total} gemte sessioner med`);
            } else if (total === 1) {
                notes.push(`for ${name} kom den gemte session ikke med`);
            } else {
                notes.push(`for ${name} kom ingen af de ${total} gemte sessioner med`);
            }
            parts = parts.filter(part => part !== 'historik');
        }
        if (parts.length > 0) {
            // "nogle regler og emner", ikke "nogle regler, emner".
            const what = parts.length > 1
                ? `${parts.slice(0, -1).join(', ')} og ${parts[parts.length - 1]}` : parts[0];
            let note = `for ${name} kunne ${what} ikke gendannes`;
            // "Overskriv mine": klassens egne grupper er ryddet sammen med den
            // gamle udgave, og backuppens kunne ikke bruges i stedet. Det skal
            // læreren ikke selv regne ud.
            if (p.replacedGroups) note += ', og klassens grupper her er fjernet sammen med den gamle udgave';
            notes.push(note);
        }
    });
    if (counts.length > 0) {
        notes.unshift(`i ${counts.length} klasser kom ikke alle gemte sessioner med: ${namesText(counts)}`);
    }
    return notes;
}

/**
 * Rådet, når pladsen slap op undervejs, og en klasse kun kom delvist ind
 * eller slet ikke (585. gennemsyn; så er `partial` måske tom).
 *
 * "Gendan igen med Overskriv mine" er kun rigtigt, når læreren selv valgte
 * det, eller når ingen af filens klasser fandtes i forvejen: så er det den
 * halve udgave, der skrives over. Valgte læreren "Importér som kopi" eller
 * "Spring over" for at beholde sin egen klasse, ville rådet skrive netop den
 * væk, for filen bærer stadig dens filnavn (583. gennemsyn). Det samme med en
 * klasse, der blev til en kopi, fordi en anden fane havde oprettet en med
 * samme filnavn (keptBoth). Så skal der slettes og gendannes igen med det
 * valg, der lader lærerens egen være:
 *  - "Spring over": kun de halve klasser slettes. De hele springes over.
 *  - "Importér som kopi": ALLE klasser fra denne gendannelse slettes. Ellers
 *    blev de hele kopieret én gang til, og pladsen slap op igen.
 *
 * @param {Array<{filename: string, name?: string, storageFull?: boolean}>} partial
 * @param {{ mode: 'overwrite'|'skip'|'rename', keptCopies?: boolean, writtenNames?: string[], asksAgain?: boolean }} choice
 *        `keptCopies`: mindst én klasse blev en kopi, uden at læreren valgte det;
 *        `writtenNames`: alle klasser, gendannelsen skrev, med deres navn i menuen;
 *        `asksAgain`: vinduet med "Overskriv mine" kommer ved næste forsøg. Det gør det
 *        ikke, når intet blev skrevet, og ingen af klasserne fandtes i forvejen
 * @param {(filename: string) => string} nameOf klassens navn til læreren
 * @returns {string} hele sætninger, uden mellemrum foran
 */
export function storageFullAdvice(partial, { mode, keptCopies = false, writtenNames = [], asksAgain = true }, nameOf = (f) => f) {
    if (mode === 'overwrite' && !keptCopies) {
        return 'Browserens lagerplads er fuld. Behold backup-filen, frigør plads (slet en gammel klasse'
            + ` eller gamle sessioner i Historik-fanen), og gendan igen${asksAgain ? ' med Overskriv mine' : ''} for at få resten med.`;
    }
    const half = (Array.isArray(partial) ? partial : []).filter(p => p.storageFull)
        .map(p => p.name || nameOf(p.filename));
    const skipAgain = mode === 'skip' && !keptCopies;
    const again = skipAgain ? 'Spring over' : 'Importér som kopi';
    const onlyHalf = skipAgain || writtenNames.length === 0;
    const remove = (onlyHalf ? half : writtenNames).map(name => `"${name}"`);
    const start = 'Browserens lagerplads er fuld. Behold backup-filen, og frigør plads (slet en gammel klasse'
        + ' eller gamle sessioner i Historik-fanen).';
    // Mange klasser: rådet først og navnene bagefter, så det ikke ender under
    // dem. Alle navne står der, for det er dem, der skal slettes.
    if (remove.length >= MANY_CLASSES) {
        const which = onlyHalf ? 'der kun kom halvt ind' : 'der lige er gendannet';
        return `${start} Slet så de ${remove.length} klasser, ${which}, og gendan filen igen med ${again}`
            + ` for at få resten med. Det er ${namesText(remove)}.`;
    }
    return start
        + (remove.length > 0 ? ` Slet så ${namesText(remove)}, og gendan filen igen` : ' Gendan så filen igen')
        + ` med ${again} for at få resten med.`;
}

/**
 * De klasser i filen, der slet ikke kunne bruges (`invalid` fra
 * inspectBackup), ved navn. Før stod der "1 ugyldige indgange ignoreret" i en
 * grøn kvittering, og læreren kunne ikke se, hvilken klasse der manglede
 * (583. gennemsyn). Den tekniske grund bliver i `reason`; kun et for højt
 * antal elever siges, for det kan læreren selv rette.
 *
 * @param {Array<{filename?: any, name?: any, tooMany?: {rows: number, max: number}}>} invalid
 * @returns {string} en hel sætning, '' når der ingen er
 */
export function rejectedClassesNote(invalid) {
    const list = Array.isArray(invalid) ? invalid : [];
    if (list.length === 0) return '';
    const text = (v) => (typeof v === 'string' ? v.trim() : '');
    const names = list.map(entry => {
        const name = text(entry?.name) || text(entry?.filename).replace(/\.csv$/i, '');
        if (!name) return '';
        return entry.tooMany ? `${name} (${entry.tooMany.rows} elever, højst ${entry.tooMany.max})` : name;
    }).filter(Boolean);
    const unnamed = list.length - names.length;
    // "3.a, 2.b og 1 uden navn", så tallet og listen passer sammen.
    if (names.length > 0 && unnamed > 0) names.push(`${unnamed} uden navn`);
    return `${plural(list.length, 'klasse', 'klasser')} i filen kunne ikke læses og er IKKE gendannet`
        + `${names.length > 0 ? `: ${namesText(names)}` : ''}.`;
}
