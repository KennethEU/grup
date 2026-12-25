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
import { headerKey, FIRST_NAME_HEADERS, LAST_NAME_HEADERS, FULL_NAME_HEADERS } from './headerWords.js';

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

// "Hansen, Emil Bo" som "Emil Bo Hansen". Et navn uden komma er uændret.
export function givenFirst(value) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    const comma = text.indexOf(',');
    if (comma <= 0) return text;
    const surname = text.slice(0, comma).trim();
    const given = text.slice(comma + 1).trim();
    return given ? `${given} ${surname}` : surname;
}

// Et fuldt navn delt i klassens kolonner: det sidste ord er efternavnet.
// Har klassen en Mellemnavn-kolonne, er det første ord fornavnet og resten
// mellemnavne; ellers står alt før efternavnet i Fornavn ("Anna Marie").
// Bruges af Erstat elevlisten (replaceList.js) og Gendan grupper
// (restoreGroups.js), når en ny elev kun har sit fulde navn.
export function splitIntoParts(full, split) {
    const words = givenFirst(full).split(' ').filter(Boolean);
    const out = { [split.first]: '', [split.last]: '' };
    if (split.middle) out[split.middle] = '';
    if (words.length === 0) return out;
    if (words.length === 1) { out[split.first] = words[0]; return out; }
    out[split.last] = words[words.length - 1];
    const given = words.slice(0, -1);
    if (split.middle) {
        out[split.first] = given[0];
        out[split.middle] = given.slice(1).join(' ');
    } else out[split.first] = given.join(' ');
    return out;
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
 * De fulde navne, en klasses korte navne regnes ud fra. En elev, der er
 * skrevet ind, mens "Vis:" stod på "Kort navn", har kun sit navn dér, og det
 * tæller med. Ellers fik en "Emil Hansen" også "Emil", når der i forvejen stod
 * en "Emil" uden andet navn (625. gennemsyn).
 */
export function namesForShort(rows, fullName, target) {
    return rows.map(r => String(fullName(r) ?? '').trim() || String(r[target] ?? '').trim());
}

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
export function fillShortNames(rows, source, target, { overwrite = false } = {}) {
    const list = Array.isArray(rows) ? rows.filter(r => r && typeof r === 'object') : [];
    const fullName = typeof source === 'function' ? source : (r => r[source]);
    const shorts = shortNames(namesForShort(list, fullName, target));
    let filled = 0;
    list.forEach((r, i) => {
        const now = String(r[target] ?? '').trim();
        if (now && !overwrite) return;
        // Intet navn at lave det ud fra: en elev, der er skrevet ind, mens
        // "Vis:" stod på "Kort navn", har kun sit navn her. Rør det aldrig (624.).
        // Heller ikke, når navnet kun er usynlige tegn: så er der intet kort navn (626.).
        if (now === shorts[i] || !shorts[i] || !String(fullName(r) ?? '').trim()) return;
        r[target] = shorts[i];
        filled++;
    });
    return filled;
}

/**
 * Et helt navn, læreren har skrevet i "Kort navn" på en elev uden navn (624.,
 * Kenneths ja 25/12 2026). "+ Elev" sætter markøren i Kort navn, når "Vis:" står
 * dér, og så stod "Theo Sen" mellem de andres fornavne, og Navn var tom.
 *
 * Kun når klassen har en kolonne, der hedder Navn eller lignende, den er tom for
 * eleven, og der er skrevet mindst to ord: "Theo" kan være et rigtigt kort navn.
 * Er navnet delt i Fornavn og Efternavn, røres intet. Det korte navn regnes for
 * hele klassen ("Theo S." ved siden af en anden Theo), men de andres celler
 * bliver, som de er.
 *
 * @returns {{ column: string, full: string, short: string }|null}
 */
export function nameTypedAsShort(row, text, rows, columns) {
    const full = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (full.split(' ').filter(w => /\p{L}/u.test(w)).length < 2) return null;
    const others = (Array.isArray(columns) ? columns : []).filter(c => c !== SHORT_NAME_COLUMN);
    const input = pickShortNameInput(others, rows, '');
    if (!input || input.last || !FULL_NAME_HEADERS.has(headerKey(input.first))) return null;
    if (String(row?.[input.first] ?? '').trim()) return null;
    const list = rows.filter(r => r && typeof r === 'object');
    const names = namesForShort(list, r => (r === row ? full : r[input.first]), SHORT_NAME_COLUMN);
    const short = shortNames(names)[list.indexOf(row)];
    return short ? { column: input.first, full, short } : null;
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
const NAME_HEADERS = FULL_NAME_HEADERS;
export function pickShortNameSource(columns, rows, shown) {
    const cols = Array.isArray(columns) ? columns : [];
    if (shown && cols.includes(shown) && looksLikeNames(rows, shown)) return shown;
    const named = cols.find(c => NAME_HEADERS.has(headerKey(c)) && looksLikeNames(rows, c));
    if (named) return named;
    return cols.find(c => looksLikeNames(rows, c));
}

// Fornavn og efternavn i hver sin kolonne (Kenneth 13/12: "ja, lav det").
// Ordlisterne står i headerWords.js (FIRST_NAME_HEADERS, LAST_NAME_HEADERS).
const headerIn = (set, c) => set.has(headerKey(c));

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
    const firstCol = cols.find(c => headerIn(FIRST_NAME_HEADERS, c));
    const lastCol = cols.find(c => headerIn(LAST_NAME_HEADERS, c));
    const single = pickShortNameSource(cols, rows, shown);
    if (firstCol && lastCol && (!single || single === firstCol || single === lastCol)) {
        return shortNameInputFrom(cols, firstCol, lastCol);
    }
    return single ? shortNameInputFrom(cols, single, '') : null;
}

/**
 * Det samme ud fra lærerens eget valg i vinduet (ShortNameModal): fornavnet
 * (eller hele navnet) fra `firstCol`, efternavnet fra `lastCol`. Tom
 * `lastCol` (eller den samme kolonne) betyder: hele navnet står i `firstCol`.
 */
export function shortNameInputFrom(columns, firstCol, lastCol) {
    const cols = Array.isArray(columns) ? columns : [];
    if (!firstCol || !cols.includes(firstCol)) return null;
    const last = lastCol && lastCol !== firstCol && cols.includes(lastCol) ? lastCol : '';
    if (!last) return { first: firstCol, last: '', label: firstCol, after: firstCol, source: firstCol };
    return {
        first: firstCol,
        last,
        label: `${firstCol}" og "${last}`,
        after: cols.indexOf(firstCol) > cols.indexOf(last) ? firstCol : last,
        // Som "Efternavn, Fornavn", så splitName tager første ord af
        // fornavnet og sidste ord af efternavnet.
        source: r => {
            const f = String(r?.[firstCol] ?? '').trim();
            const l = String(r?.[last] ?? '').trim();
            if (!f) return l;
            return l ? `${l.replace(/,/g, ' ')}, ${f}` : f;
        },
    };
}

/**
 * Forhåndsvisning til vinduet: de første `n` elever med et navn, og det
 * korte navn, de får. Regnet for hele klassen, så to Emil'er ses rigtigt.
 * Har en elev allerede et kort navn, vises det (et nyt valg fylder kun tomme
 * celler), og `kept` er sand, når det er anderledes end programmets bud:
 * læreren har rettet det, eller det er lavet ud fra en anden kolonne.
 */
export function previewShortNames(rows, input, target, n = 6, { overwrite = false } = {}) {
    const list = Array.isArray(rows) ? rows.filter(r => r && typeof r === 'object') : [];
    if (!input) return [];
    const fullName = typeof input.source === 'function' ? input.source : (r => r[input.source]);
    const fulls = list.map(r => String(fullName(r) ?? '').trim());
    const shorts = shortNames(namesForShort(list, fullName, target));
    const out = [];
    list.forEach((r, i) => {
        if (out.length >= n || !fulls[i]) return;
        const now = overwrite ? '' : String(r[target] ?? '').trim();
        const shown = input.last
            ? `${String(r[input.first] ?? '').trim()} ${String(r[input.last] ?? '').trim()}`.trim()
            : fulls[i];
        // "beholdes" kun, hvor cellen er anderledes end programmets bud (lærerens
        // rettelse, eller et bud ud fra en anden kolonne end den valgte).
        out.push({ full: shown, short: now || shorts[i], kept: Boolean(now) && now !== shorts[i] });
    });
    return out;
}
