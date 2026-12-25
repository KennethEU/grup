// listEdges.js: det, der står rundt om eleverne i en liste, men ikke er elever.
//
// Bruges af readClassText (importData.js). Et ark, som en lærer har liggende,
// har tit linjer over kolonnenavnene ("Klasse  2b"), kolonnenavne på to linjer
// (Karakterer over Skr. og Mdt.), tomme pladser under eleverne (Nr 25 til 35
// uden navn) og en note nederst. Før blev de til elever (650. gennemsyn).
//
// Reglen er den samme overalt: hellere en elev for meget end en for lidt, og
// alt, der springes over, siges i en besked.
import { cellNumber } from './cells.js';
import {
    HEADER_WORDS, FULL_NAME_HEADERS, FIRST_NAME_HEADERS, ROLE_WORDS,
    headerKey, isHeaderWord, isNameHeaderWithNote, nameParts,
} from './headerWords.js';

const text = (c) => String(c ?? '').trim();
const filled = (row) => (row || []).map(text).filter(Boolean);

// Cellerne som én nøgle, uden tomme celler til sidst.
function rowKey(row) {
    const cells = (row || []).map(c => text(c).toLowerCase());
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    return cells.join('\u0000');
}

/**
 * Har rækken et kendt kolonnenavn (HEADER_WORDS), som ikke er en af
 * kolonnens egne værdier?
 *
 * "Anna Holm  Student" over Kursist/Student/Kursist … er en elev: "Student"
 * står igen i kolonnen nedenunder, så det er en værdi, ikke kolonnens navn.
 *
 * En nøjagtig kopi af rækken længere nede tæller IKKE som modbevis: to
 * lister sat efter hinanden, eller en liste kopieret fra flere sider, har
 * kolonnenavnene igen midt i, og den skal beholde sine kolonnenavne. Udvejen
 * "Navn" øverst rammes ikke: "Navn" står ikke blandt navnene.
 *
 * "Kursist" og "Deltager" (ROLE_WORDS) er lige så tit en værdi, så de tæller
 * kun i rækkens første celle.
 *
 * @param {string[]} row   rækken, der måske er kolonnenavne
 * @param {string[][]} below rækkerne under den
 */
export function hasKnownHeader(row, below) {
    const key = rowKey(row);
    const others = below.filter(r => rowKey(r) !== key);
    const first = row.findIndex(c => text(c) !== '');
    return row.some((cell, col) => {
        const word = headerKey(cell);
        const known = (HEADER_WORDS.has(word) && (col === first || !ROLE_WORDS.has(word)))
            || (col === first && isNameHeaderWithNote(cell));
        return known && !others.some(r => headerKey(r[col]) === word);
    });
}

// Kolonnenavne, der også kan stå ud for en elev ("Student" i Status).
const VALUE_LIKE = new Set(['elev', 'elever', 'student', 'students', ...ROLE_WORDS]);

const isNameHeader = (cell) => FULL_NAME_HEADERS.has(headerKey(cell)) || FIRST_NAME_HEADERS.has(headerKey(cell));

/**
 * Er rækken helt sikkert kolonnenavne? Den har en navnekolonne og enten et ord
 * med "navn" i forrest eller et andet kendt kolonnenavn ("Nr  Elev"), som ikke
 * også kan være en værdi (VALUE_LIKE). Så
 * rammes "Bo Lund  Student" ikke, og heller ikke "Elev" alene midt i en liste:
 * linjerne over den springes over, så her skal der ingen tvivl være. I en liste
 * med flere kolonner skal mindst to celler være udfyldt.
 */
function isNameHeaderRow(rows, index, width) {
    const row = rows[index];
    const cells = filled(row);
    if (!cells.some(isNameHeader) || cells.length < Math.min(2, width)) return false;
    const sure = isNameHeader(cells[0]) && /navn|name/.test(headerKey(cells[0]));
    if (!sure && !cells.some(c => isHeaderWord(c) && !VALUE_LIKE.has(headerKey(c)))) return false;
    return hasKnownHeader(row, rows.slice(index + 1));
}

/** Går en af rækkens celler igen i samme kolonne nedenunder? Så er den en elev. */
function repeatsBelow(row, below) {
    return row.some((c, col) => text(c) !== ''
        && below.some(r => text(r[col]).toLowerCase() === text(c).toLowerCase()));
}

const MAX_INTRO_LINES = 5;

/**
 * Hvor mange linjer står der over kolonnenavnene ("Klasse  2b", "2b Samf
 * 25-12-2026")? 0, når kolonnenavnene står øverst, eller der er tvivl: en af
 * linjerne har en værdi, der går igen i kolonnen nedenunder, uden at have et
 * helt navn i navnekolonnen.
 */
export function introLineCount(rows) {
    const width = Math.max(0, ...rows.slice(0, 50).map(r => filled(r).length));
    for (let i = 0; i <= MAX_INTRO_LINES && i < rows.length - 1; i++) {
        if (!isNameHeaderRow(rows, i, width)) continue;
        const intro = rows.slice(0, i);
        // "Kim Dahl  Pige" er en elev, der kommer med (studentsAboveHeader), så
        // "Pige" længere nede giver ingen tvivl om, hvor kolonnenavnene står.
        const people = studentsAboveHeader(intro, rows[i]);
        return intro.some(r => !people.includes(r) && repeatsBelow(r, rows.slice(i + 1))) ? 0 : i;
    }
    return 0;
}

// Mindst to ord med stort forbogstav og ingen tal: "Kim Dahl", "Åse de Wit".
const WHOLE_NAME = /^\p{Lu}[\p{L}'.-]*(?:\s+\p{L}[\p{L}'.-]*){0,4}\s+\p{Lu}[\p{L}'.-]*$/u;
// Ord, der står i en titel og ikke i et navn: "Prøveby Gymnasium", "Dansk A".
const TITLE_WORD = /(?:^|\s)(?:gymnasium|gym|skole|hold|klasse|liste|\p{L}+(?:liste|skole|gymnasium)|[ABC])(?:$|\s)/u;

/** Ligner teksten en elevs hele navn ("Kim Dahl") og ikke en titel ("Samfundsfag A")? */
export function looksLikeWholeName(value) {
    const name = text(value);
    return WHOLE_NAME.test(name) && !TITLE_WORD.test(name.replace(/\p{Lu}(?=\p{L})/gu, c => c.toLowerCase()));
}

// "Skole  Prøvegym" over Fornavn og Efternavn er ikke en elev.
const INTRO_LABELS = new Set(['skole', 'lærer', 'fag', 'dato', 'periode', 'niveau', 'årgang']);

/**
 * Hvilke linjer over kolonnenavnene er nok elever (651. gennemsyn)? Læreren har
 * fx skrevet to nye elever øverst i feltet, over den liste hun satte ind.
 * Linjen har et helt navn dér, hvor kolonnenavnene siger, at navnet står. Det
 * er kun et gæt ("Dansk Litteratur" ligner også et navn), så læreren får en
 * advarsel. Hellere en elev for meget end en for lidt.
 *
 * @param {string[][]} intro   linjerne over kolonnenavnene
 * @param {string[]} headers   kolonnenavnene
 * @returns {string[][]}
 */
export function studentsAboveHeader(intro, headers) {
    const nameCols = nameColumnsOf(headers);
    if (!nameCols.length) return [];
    return intro.filter(row => {
        const first = headerKey(filled(row)[0]);
        if (HEADER_WORDS.has(first) || INTRO_LABELS.has(first)) return false;
        return looksLikeWholeName(nameCols.map(col => text(row[col])).filter(Boolean).join(' '));
    });
}

// "2b samfundsfag", "1.g Dansk", "3x Samf A": et klassenavn og et fag.
const CLASS_AND_SUBJECT = /^(?:klasse\s+|hold\s+)?\d{1,2}(?:[a-zæøå]{1,3}|\.\s?[a-zæøå])\s+\p{L}/iu;
const LIST_TITLE = /^(?:klasse|elev|navne|hold|deltager|kursist)liste(?:$|[\s:,-])/i;

/**
 * Er første linje en titel over en liste med bare navne ("Klasseliste",
 * "2b samfundsfag")? Kun med mindst tre linjer under, og kun når ingen af dem
 * begynder med et tal: "1.Bo Friis" over "2.Mads Ærø" er en nummereret liste.
 */
export function isTitleOverNames(rows) {
    if (rows.length < 4 || rows.some(r => filled(r).length > 1)) return false;
    const title = filled(rows[0])[0] ?? '';
    if (!LIST_TITLE.test(title) && !CLASS_AND_SUBJECT.test(title)) return false;
    return !rows.slice(1).some(r => /^\d/.test(filled(r)[0] ?? ''));
}

/**
 * Kolonnenavne på to linjer. Svaret er de samlede kolonnenavne, eller null.
 *
 *   Navn   Karakterer            Elev                 Karakterer
 *          Skr.        Mdt.      Fornavn  Efternavn   Skr.        Mdt.
 *
 * Linje to er kolonnenavne, når den enten har Fornavn og Efternavn, eller når
 * den er tom under navnet og kun udfyldt under en overskrift, der dækker flere
 * kolonner. Ingen af dens celler må være et tal eller gå igen nedenunder: så
 * er den en elev uden navn.
 */
export function joinTwoHeaderRows(rows) {
    if (rows.length < 3) return null;
    const [top, sub] = rows;
    const below = rows.slice(2);
    if (rowKey(top) === rowKey(sub) || !top.some(isNameHeader) || !hasKnownHeader(top, below)) return null;
    const width = Math.max(top.length, sub.length);
    const nameCol = top.findIndex(isNameHeader);
    const subCells = filled(sub);
    if (!subCells.length || subCells.some(c => cellNumber(c) !== null) || repeatsBelow(sub, below)) return null;
    if (!nameParts(sub.map(text))) {
        if (text(sub[nameCol]) !== '') return null;
        // Under en overskrift, der dækker flere kolonner: dens egen celle, og
        // de tomme celler til højre for den.
        let underGroup = false;
        for (let col = 0; col < width; col++) {
            if (!text(sub[col]) || text(sub[col]) === text(top[col])) continue;
            if (!text(top[col])) { underGroup = true; continue; }
            if (text(top[col + 1]) || !text(sub[col + 1])) return null;
        }
        if (!underGroup) return null;
    }
    // Hedder to underkolonner det samme (Skr. under både dansk og engelsk),
    // får de overskriften med: "Dansk Skr." og "Engelsk Skr.".
    const same = (name) => subCells.filter(c => headerKey(c) === headerKey(name)).length > 1;
    let group = '';
    return Array.from({ length: width }, (_, col) => {
        if (text(top[col])) group = text(top[col]);
        const name = text(sub[col]);
        if (!name) return text(top[col]);
        return same(name) && group ? `${group} ${name}` : name;
    });
}

// Værdier, en formel eller et afkrydsningsfelt giver på en tom plads.
const SAYS_NOTHING = /^(?:0(?:[.,]0+)?\s*%?|falsk|false)$/i;

/**
 * Tomme pladser i et skema: Nr står på forhånd fra 1 til 35, men klassen har
 * 24 elever. Eller en formel, der giver 0 ud for en tom plads. Linjen har
 * intet navn og intet andet end nummeret, 0 eller FALSK.
 *
 * @param {string[][]} dataRows   rækkerne under kolonnenavnene
 * @param {number[]} nameCols     navnekolonnernes pladser
 * @param {(cells: string[]) => boolean} isNumbering  tæller cellerne op?
 * @returns {string[][]} rækkerne med en elev i (samme liste, når intet springes over)
 */
export function withoutEmptyPlaces(dataRows, nameCols, isNumbering) {
    if (!nameCols.length) return dataRows;
    const nameless = (r) => nameCols.every(c => text(r[c]) === '');
    if (!dataRows.some(nameless)) return dataRows;
    let width = 0;
    for (const r of dataRows) if (r.length > width) width = r.length;
    const numberCols = new Set();
    for (let col = 0; col < width; col++) {
        if (!nameCols.includes(col) && isNumbering(dataRows.map(r => r[col]))) numberCols.add(col);
    }
    const kept = dataRows.filter(r => !nameless(r)
        || r.some((c, col) => text(c) !== '' && !numberCols.has(col) && !SAYS_NOTHING.test(text(c))));
    return kept.length === dataRows.length ? dataRows : kept;
}

/** Navnekolonnernes pladser: Navn, ellers Fornavn og Efternavn, ellers ingen. */
export function nameColumnsOf(headers) {
    const whole = headers.findIndex(h => FULL_NAME_HEADERS.has(headerKey(h)));
    if (whole !== -1) return [whole];
    const parts = nameParts(headers);
    return parts ? parts.parts.map(p => headers.indexOf(p)) : [];
}

/**
 * Står det samme navneord to gange i kolonnenavnene ("Navn Køn Navn Køn")?
 * Så står to klasser nok ved siden af hinanden. Svaret er ordet, eller null.
 */
export function repeatedNameHeader(headers) {
    const seen = new Set();
    for (const h of headers) {
        if (!isNameHeader(h)) continue;
        if (seen.has(headerKey(h))) return text(h);
        seen.add(headerKey(h));
    }
    return null;
}

// "Lærer: KM", "* = ny elev", "Udskrevet 25-12-2026". Intet navn har et kolon,
// et lighedstegn eller en dato i sig.
const NOT_A_NAME = /[:=]|\d{1,2}[-./]\d{1,2}[-./]\d{2,4}/;

/**
 * De nederste linjer, der ligner en note og ikke en elev: én udfyldt celle med
 * kolon, lighedstegn eller en dato. De bliver stående som elever, for det er
 * kun et gæt, men læreren får det at vide.
 */
export function noteLinesBelow(dataRows) {
    const found = [];
    for (let i = dataRows.length - 1; i > 0 && found.length < 3; i--) {
        const cells = filled(dataRows[i]);
        if (cells.length !== 1 || !NOT_A_NAME.test(cells[0])) break;
        found.unshift(cells[0]);
    }
    return found;
}
