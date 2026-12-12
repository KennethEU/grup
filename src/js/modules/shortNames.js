// shortNames.js: korte navne til gruppekortene ("Kort navn", Kenneths ønske
// 13/12 2026).
//
// Fornavnet er første ord: "Mads Peter Lund" bliver "Mads". Står navnet
// som "Lund, Mads Peter" (Efternavn, Fornavn), er fornavnet første ord
// efter kommaet. En bindestreg holder sammen: "Anne-Marie Hansen" bliver
// "Anne-Marie".
//
// Har to elever samme fornavn, får de bogstaver fra efternavnet (sidste ord)
// med, til de kan skilles ad: "Emil H." og "Emil J.", eller "Emil Ha." og
// "Emil Ho.". Er hele efternavnet med, står der ingen punktum: "Emil Holm".
//
// Et dobbelt fornavn uden bindestreg ("Anne Marie Hansen") kan ikke kendes
// fra et mellemnavn. Læreren retter cellen selv; knappen skriver aldrig over
// en udfyldt celle (fillShortNames).

import { nfc, sameNameKey } from './cells.js';

// Efternavnet er det sidste ord, der begynder med et bogstav. Så tæller en
// tilføjelse som "(fraværende)" eller "-" sidst i cellen ikke som efternavn
// (gennemsyn 12/12: "Emil Hansen (fraværende)" blev til "Emil (.").
function lastNameWord(words) {
    for (let i = words.length - 1; i >= 0; i--) {
        if (/^\p{L}/u.test(words[i])) return words[i];
    }
    return '';
}

/** Fornavn og efternavn ud af et fuldt navn. */
export function splitName(full) {
    const text = nfc(full).replace(/\s+/g, ' ').trim();
    if (!text) return { first: '', last: '' };
    const comma = text.indexOf(',');
    if (comma > 0) {
        const surname = text.slice(0, comma).trim();
        const given = text.slice(comma + 1).trim();
        if (given) {
            return { first: given.split(' ')[0], last: lastNameWord(surname.split(' ')) };
        }
        return { first: surname.split(' ')[0], last: '' };
    }
    const words = text.split(' ');
    return { first: words[0], last: lastNameWord(words.slice(1)) };
}

/**
 * Korte navne for en hel klasse, i samme rækkefølge som navnene.
 *
 * @param {string[]} names  de fulde navne
 * @returns {string[]}
 */
export function shortNames(names) {
    const parts = (Array.isArray(names) ? names : []).map(splitName);
    const groups = new Map();
    parts.forEach((p, i) => {
        if (!p.first) return;
        const key = sameNameKey(p.first);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
    });
    const out = parts.map(p => p.first);
    for (const idx of groups.values()) {
        if (idx.length < 2) continue;
        // Så få bogstaver som muligt, men lige mange for alle med fornavnet,
        // så "Emil Ha." og "Emil Ho." står ens på kortene.
        const lasts = idx.map(i => parts[i].last);
        const distinct = [...new Set(lasts.filter(Boolean).map(l => sameNameKey(l)))];
        const longest = Math.max(0, ...lasts.map(l => l.length));
        let k = 1;
        while (k < longest) {
            const seen = new Set(distinct.map(l => l.slice(0, k)));
            if (seen.size === distinct.length) break;
            k++;
        }
        for (const i of idx) {
            const { first, last } = parts[i];
            if (!last) continue;
            // Ender bogstaverne på en bindestreg, tages ét tegn mere med:
            // "Emil Holm-H." frem for "Emil Holm-." (Holm-Hansen og Holm).
            const n = last[k - 1] === '-' ? k + 1 : k;
            out[i] = n >= last.length ? `${first} ${last}` : `${first} ${last.slice(0, n)}.`;
        }
    }
    return out;
}

/** Kolonnen, knappen "Kort navn" laver og fylder. */
export const SHORT_NAME_COLUMN = 'Kort navn';

/**
 * Fyld de tomme celler i `target` med korte navne fra `source`: et
 * kolonnenavn, eller en funktion, der giver rækkens fulde navn (Fornavn og
 * Efternavn i hver sin kolonne, se pickShortNameInput).
 *
 * Kun tomme celler: en celle, læreren har rettet (fx "Anne Marie"), bliver
 * stående, også når knappen trykkes igen for nye elever. De korte navne
 * regnes ud for hele klassen, så en ny Emil kan ses i forhold til de andre.
 *
 * @returns {number} hvor mange celler der blev fyldt
 */
export function fillShortNames(rows, source, target) {
    const list = Array.isArray(rows) ? rows.filter(r => r && typeof r === 'object') : [];
    const fullName = typeof source === 'function' ? source : (r => r[source]);
    const shorts = shortNames(list.map(r => String(fullName(r) ?? '')));
    let filled = 0;
    list.forEach((r, i) => {
        const now = String(r[target] ?? '').trim();
        if (now) return;
        r[target] = shorts[i];
        if (shorts[i]) filled++;
    });
    return filled;
}

// Ligner kolonnen navne? Mindst halvdelen af de udfyldte celler har et
// bogstav, og næsten alle er forskellige (fire ud af fem). Så falder et
// ID-felt ("17"), Køn ("d", "p") og Niveau ("Høj", "Lav") fra, mens en
// navneliste går igennem, uanset hvad kolonnen hedder.
export function looksLikeNames(rows, col) {
    const filled = (Array.isArray(rows) ? rows : [])
        .map(r => String(r?.[col] ?? '').trim()).filter(Boolean);
    if (!filled.length) return false;
    const withLetter = filled.filter(v => /\p{L}/u.test(v)).length;
    const distinct = new Set(filled.map(v => sameNameKey(v))).size;
    return withLetter * 2 >= filled.length && distinct * 5 >= filled.length * 4;
}

// Hvilken kolonne laves de korte navne ud fra? (Kenneth 13/12: "hvad hvis
// man står på fx ID-feltet under Vis:?")
//  1. kolonnen under "Vis:", hvis den ligner navne;
//  2. ellers en kolonne, der hedder Navn, Elev eller lignende og ligner navne;
//  3. ellers den første kolonne, der ligner navne;
//  4. ellers ingen (læreren får besked om at vælge navnene under "Vis:").
const NAME_HEADERS = new Set([
    'navn', 'navne', 'fulde navn', 'elevnavn', 'elevens navn', 'elev', 'elever',
    'name', 'full name', 'student', 'student name',
]);
export function pickShortNameSource(columns, rows, shown) {
    const cols = Array.isArray(columns) ? columns : [];
    if (shown && cols.includes(shown) && looksLikeNames(rows, shown)) return shown;
    const named = cols.find(c => NAME_HEADERS.has(String(c).trim().toLowerCase()) && looksLikeNames(rows, c));
    if (named) return named;
    return cols.find(c => looksLikeNames(rows, c));
}

// Fornavn og efternavn i hver sin kolonne (Kenneth 13/12: "ja, lav det").
const FIRST_HEADERS = new Set(['fornavn', 'fornavne', 'first name', 'firstname', 'given name']);
const LAST_HEADERS = new Set(['efternavn', 'efternavne', 'last name', 'lastname', 'surname', 'family name']);
const headerIn = (set, c) => set.has(String(c).trim().toLowerCase());

/**
 * Hvad laves de korte navne ud fra, og hvor står den nye kolonne?
 *
 * Har klassen både en Fornavn- og en Efternavn-kolonne, bruges de sammen,
 * når "Vis:" står på en af dem, eller når ingen anden kolonne ligner fulde
 * navne. Så kan to Emil'er skilles ad på efternavnet. Står "Vis:" på en
 * kolonne med fulde navne, bruges den (pickShortNameSource).
 *
 * @returns {{label: string, after: string, source: string|function}|null}
 */
export function pickShortNameInput(columns, rows, shown) {
    const cols = Array.isArray(columns) ? columns : [];
    const firstCol = cols.find(c => headerIn(FIRST_HEADERS, c));
    const lastCol = cols.find(c => headerIn(LAST_HEADERS, c));
    const single = pickShortNameSource(cols, rows, shown);
    if (firstCol && lastCol && (!single || single === firstCol || single === lastCol)) {
        const after = cols.indexOf(firstCol) > cols.indexOf(lastCol) ? firstCol : lastCol;
        return {
            label: `${firstCol}" og "${lastCol}`,
            after,
            // Som "Efternavn, Fornavn", så splitName tager første ord af
            // fornavnet og sidste ord af efternavnet.
            source: r => {
                const first = String(r?.[firstCol] ?? '').trim();
                const last = String(r?.[lastCol] ?? '').trim();
                if (!first) return last;
                return last ? `${last.replace(/,/g, ' ')}, ${first}` : first;
            },
        };
    }
    return single ? { label: single, after: single, source: single } : null;
}
