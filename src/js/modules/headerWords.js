// headerWords.js: ord, der kun står øverst i en kolonne, aldrig som en elev.
//
// Bruges af importData.js (er første linje kolonnenavne?) og lectio.js (en
// linje med kolonnenavne ved siden af en Lectio-liste er ikke en elev). Ligger
// for sig selv, fordi importData.js importerer lectio.js.

// Kolonner, der er en DEL af elevens navn (Kenneth 13/12: Fornavn og
// Efternavn i hver sin kolonne). Små bogstaver. Ét sted, så Kort navn
// (shortNames.js), Erstat elevlisten (replaceList.js), Vis-kolonnen ved en
// ny klasse (students.js) og noten om ens navne (importData.js) genkender
// de samme ord.
export const FIRST_NAME_HEADERS = new Set(['fornavn', 'fornavne', 'first name', 'firstname', 'given name',
    'elevens fornavn', 'forename']);
export const MIDDLE_NAME_HEADERS = new Set(['mellemnavn', 'mellemnavne', 'middle name']);
export const LAST_NAME_HEADERS = new Set(['efternavn', 'efternavne', 'last name', 'lastname', 'surname', 'family name',
    'elevens efternavn']);

// Ord for en elev, der lige så tit er en værdi ("Kursist" i en Status-kolonne).
// De er kun et kolonnenavn i linjens første celle (hasKnownHeader i listEdges.js).
export const ROLE_WORDS = new Set(['kursist', 'kursister', 'deltager', 'deltagere']);

// Kolonner med elevens HELE navn. Små bogstaver. Ét sted, så Vis-kolonnen ved
// en ny klasse (students.js), Kort navn (shortNames.js) og "Gendan grupper"
// (restoreGroups.js) genkender de samme ord.
export const FULL_NAME_HEADERS = new Set([
    'navn', 'navne', 'fulde navn', 'elevnavn', 'elevens navn', 'elev', 'elever',
    'fuldt navn', 'elevens fulde navn', 'navn på elev', 'navn på eleven',
    'name', 'full name', 'student', 'student name', 'kursistnavn', 'deltagernavn',
    ...ROLE_WORDS,
]);

// Små bogstaver. Danske og de almindelige engelske (testene og nogle
// eksporter bruger "Name").
//
// Navnekolonnernes ord hentes fra listerne ovenfor, så de aldrig kan mangle
// her. Før stod "Elevens navn", "Mellemnavn" og "Firstname" kun dér, og så blev
// linjen med kolonnenavne en elev, der hed "Elevens navn" (627. gennemsyn).
export const HEADER_WORDS = new Set([
    ...FULL_NAME_HEADERS, ...FIRST_NAME_HEADERS, ...MIDDLE_NAME_HEADERS, ...LAST_NAME_HEADERS,
    'navn', 'navne', 'fornavn', 'fornavne', 'efternavn', 'fulde navn', 'elev', 'elever',
    'elevnavn', 'køn', 'klasse', 'hold', 'niveau', 'id', 'nr', 'nr.', 'nummer', 'e-mail',
    'email', 'mail', 'karakter', 'karakterer', 'gruppe', 'emne', 'info', 'bemærkning',
    'bemærkninger', 'studieretning', 'alder', 'fødselsdag', 'type',
    // Engelske kolonnenavne (fx en eksport fra et engelsksproget system).
    'name', 'names', 'first name', 'last name', 'surname', 'full name', 'student',
    'students', 'gender', 'sex', 'class', 'group', 'level', 'grade', 'age',
]);

/**
 * Et kolonnenavn, som det slås op i listerne ovenfor: små bogstaver, uden
 * linjeskift og uden kolon eller stjerne til sidst. "Navn:", "Navn *" og
 * "Elevens\nnavn" (ombrudt i Excel-cellen) er alle kolonnenavne. Før blev en
 * linje med "Navn:  Køn:" en elev (629. gennemsyn). Kun til opslag: kolonnen
 * hedder stadig det, læreren har skrevet.
 */
export function headerKey(text) {
    return String(text ?? '').replace(/\s+/g, ' ').replace(/[\s:*]+$/, '').trim().toLowerCase();
}

/** Er teksten et ord, der kun står øverst i en kolonne? */
export function isHeaderWord(text) {
    return HEADER_WORDS.has(headerKey(text));
}

/**
 * Et navneord med en parentes efter: "Elever (28)", "Fornavn(e)". Kun til
 * listens første celle. Længere henne kan "Elev (ny)" være en bemærkning.
 */
export function isNameHeaderWithNote(text) {
    const bare = headerKey(text).replace(/\s*\([^()]*\)$/, '');
    return [FULL_NAME_HEADERS, FIRST_NAME_HEADERS, LAST_NAME_HEADERS].some(set => set.has(bare));
}

/**
 * Klassens Fornavn-, Mellemnavn- og Efternavn-kolonne, eller null, når der
 * ikke er både et fornavn og et efternavn. `parts` er dem i navnets
 * rækkefølge (fornavn, mellemnavn, efternavn).
 *
 * @param {string[]} columns
 * @returns {{ first: string, middle: string|null, last: string, parts: string[] } | null}
 */
export function nameParts(columns) {
    const cols = Array.isArray(columns) ? columns.filter(c => typeof c === 'string') : [];
    const first = cols.find(c => FIRST_NAME_HEADERS.has(headerKey(c)));
    const last = cols.find(c => LAST_NAME_HEADERS.has(headerKey(c)));
    if (!first || !last) return null;
    const middle = cols.find(c => MIDDLE_NAME_HEADERS.has(headerKey(c))) || null;
    return { first, middle, last, parts: middle ? [first, middle, last] : [first, last] };
}

// Et klassenavn alene: "2a", "2bx", "2.b", "10. c", "Klasse 2a", "2bx SA".
// Med punktum højst ét bogstav, og aldrig mellemrum uden punktum: "1 Bo" og
// "1. Bo" er et nummer og en elev. Fagets forkortelse har store bogstaver.
const CLASS_HEADING = /^(?:(?:klasse|Klasse|KLASSE|hold|Hold|HOLD)\s*:?\s*)?\d{1,2}(?:[a-zæøåA-ZÆØÅ]{1,3}|\.\s?[a-zæøåA-ZÆØÅ])(?:\s[A-ZÆØÅ]{2,3})?:?$/;

/**
 * Er teksten et klassenavn, som en lærer skriver over klassens elever, når
 * flere klasser står under hinanden i samme liste? Ingen elev hedder "2a".
 */
export function isClassHeading(text) {
    return CLASS_HEADING.test(String(text ?? '').replace(/\s+/g, ' ').trim());
}

/** Klassens navn i sådan en linje, uden "Klasse" foran og kolon efter: "Klasse 2a:" er "2a". */
export function classHeadingName(text) {
    return String(text ?? '').replace(/\s+/g, ' ').trim()
        .replace(/^(?:klasse|hold)\s*:?\s*/i, '').replace(/\s*:$/, '');
}
