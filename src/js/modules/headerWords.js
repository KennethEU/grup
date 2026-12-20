// headerWords.js: ord, der kun står øverst i en kolonne, aldrig som en elev.
//
// Bruges af importData.js (er første linje kolonnenavne?) og lectio.js (en
// linje med kolonnenavne ved siden af en Lectio-liste er ikke en elev). Ligger
// for sig selv, fordi importData.js importerer lectio.js.

// Små bogstaver. Danske og de almindelige engelske (testene og nogle
// eksporter bruger "Name").
export const HEADER_WORDS = new Set([
    'navn', 'navne', 'fornavn', 'fornavne', 'efternavn', 'fulde navn', 'elev', 'elever',
    'elevnavn', 'køn', 'klasse', 'hold', 'niveau', 'id', 'nr', 'nr.', 'nummer', 'e-mail',
    'email', 'mail', 'karakter', 'karakterer', 'gruppe', 'emne', 'info', 'bemærkning',
    'bemærkninger', 'studieretning', 'alder', 'fødselsdag', 'type',
    // Engelske kolonnenavne (fx en eksport fra et engelsksproget system).
    'name', 'names', 'first name', 'last name', 'surname', 'full name', 'student',
    'students', 'gender', 'sex', 'class', 'group', 'level', 'grade', 'age',
]);

// Kolonner, der er en DEL af elevens navn (Kenneth 13/12: Fornavn og
// Efternavn i hver sin kolonne). Små bogstaver. Ét sted, så Kort navn
// (shortNames.js), Erstat elevlisten (replaceList.js), Vis-kolonnen ved en
// ny klasse (students.js) og noten om ens navne (importData.js) genkender
// de samme ord.
export const FIRST_NAME_HEADERS = new Set(['fornavn', 'fornavne', 'first name', 'firstname', 'given name']);
export const MIDDLE_NAME_HEADERS = new Set(['mellemnavn', 'mellemnavne', 'middle name']);
export const LAST_NAME_HEADERS = new Set(['efternavn', 'efternavne', 'last name', 'lastname', 'surname', 'family name']);

// Kolonner med elevens HELE navn. Små bogstaver. Ét sted, så Vis-kolonnen ved
// en ny klasse (students.js), Kort navn (shortNames.js) og "Gendan grupper"
// (restoreGroups.js) genkender de samme ord.
export const FULL_NAME_HEADERS = new Set([
    'navn', 'navne', 'fulde navn', 'elevnavn', 'elevens navn', 'elev', 'elever',
    'name', 'full name', 'student', 'student name',
]);

/**
 * Klassens Fornavn-, Mellemnavn- og Efternavn-kolonne, eller null, når der
 * ikke er både et fornavn og et efternavn. `parts` er dem i navnets
 * rækkefølge (fornavn, mellemnavn, efternavn).
 *
 * @param {string[]} columns
 * @returns {{ first: string, middle: string|null, last: string, parts: string[] } | null}
 */
export function nameParts(columns) {
    const key = (c) => String(c ?? '').trim().toLowerCase();
    const cols = Array.isArray(columns) ? columns.filter(c => typeof c === 'string') : [];
    const first = cols.find(c => FIRST_NAME_HEADERS.has(key(c)));
    const last = cols.find(c => LAST_NAME_HEADERS.has(key(c)));
    if (!first || !last) return null;
    const middle = cols.find(c => MIDDLE_NAME_HEADERS.has(key(c))) || null;
    return { first, middle, last, parts: middle ? [first, middle, last] : [first, last] };
}
