/**
 * Gendan grupper fra indsat tekst eller fra en gemt kolonne.
 *
 * To indgange, ét mellemled, én skrivevej. Læreren limer enten en tidligere
 * kopieret gruppeliste ind (appens eget format fra `buildGroupsClipboardText`)
 * eller peger på en kolonne i elevlisten, som "Gem som kolonne" har skrevet.
 * Begge veje ender i den samme plan, og planen anvendes ét sted, så der kun
 * er ét sted, der kan tage fejl.
 *
 * Alt indtil `applyPlan()` er rene funktioner uden `state`, så de kan
 * afprøves direkte i unit-tests. Se restoreGroups.test.js.
 */

import { state, pushUndo, discardLastUndo } from './state.js';
import * as storage from './storage.js';
import { saveTopicsOrSettle } from './topicSettle.js';
import { autoSave } from './classActions.js';
import { pushRun, markClean } from './runHistory.js';
import { forgetRunResults } from './setupNotices.js';
import { ROW_ID, ensureRowIds, isInternalField, memberDisplayName, buildStudentIndex } from './students.js';
import { nfc, sameNameDetailTexts } from './cells.js';
import { groupDisplayName } from './groups.js';
import { unlockMatrixGroups, unlockedMatrixText } from './matrix.js';
import { mergeClassTopics, classTopicSpelling, topicKey } from './topics.js';
import { MAX_ROWS_PER_CLASS } from './classStore.js';
import { headerKey, nameParts, FULL_NAME_HEADERS } from './headerWords.js';
import { SHORT_NAME_COLUMN, pickShortNameInput, shortNames, namesForShort, splitIntoParts } from './shortNames.js';
import { stripMarkBeforeTab, stripBulletSpace, stripListNumber, numbersAreMarks, isEmptyListItem } from './csv.js';

// ────────────────────────────────────────────────────────────────────────
// Navne-normalisering
// ────────────────────────────────────────────────────────────────────────

/**
 * Den form to navne sammenlignes i.
 *
 * nfc() først: å kan komme både som ét tegn og som a+kombinerende tegn, alt
 * efter hvor teksten har været forbi, og usynlige tegn følger med fra
 * websider. Indre mellemrum foldes, så "Anna  Quist" og "Anna Quist" er samme
 * person.
 *
 * Accenter foldes ikke væk. Rørstrøm og Rorstrom er ikke det samme navn, og
 * en fold ville gøre to forskellige elever til én uden at spørge.
 */
export function normalizeName(raw) {
    return nfc(raw)
        .replace(/\s+/g, ' ')
        .trim()
        .toLocaleLowerCase('da-DK');
}

// ────────────────────────────────────────────────────────────────────────
// Værdi-formaterne
// ────────────────────────────────────────────────────────────────────────

/** "Gruppe 6" / "6" → 6. Alt andet → null. */
function groupNumberOf(raw) {
    const m = String(raw ?? '').trim().match(/^(?:gruppe|group)\s*(\d+)$|^(\d+)$/i);
    if (!m) return null;
    const n = parseInt(m[1] ?? m[2], 10);
    return Number.isFinite(n) ? n : null;
}

/**
 * Læs én celle-værdi eller én overskrift.
 *
 * De fire formater er præcis dem "Gem som kolonne" kan skrive, plus rene tal
 * fra et regneark:
 *
 *   "Gruppe 6"          → { number: 6, topic: null }
 *   "6"                 → { number: 6, topic: null }
 *   "Gruppe 1 - Klima"  → { number: 1, topic: "Klima" }
 *   "Gruppe 1 (Klima)"  → { number: 1, topic: "Klima" }   (Del-menuens Excel)
 *   "Klima"             → { number: null, topic: "Klima" }
 *
 * Bindestregen deler kun, når det, der står før den, er et gruppenavn. Ellers
 * ville et emne som "EU - og Danmark" blive skåret midt over.
 */
export function parseGroupValue(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return { number: null, topic: null };

    const dash = s.match(/^(.*?)\s+[-–—]\s+(.+)$/);
    if (dash) {
        const n = groupNumberOf(dash[1]);
        if (n !== null) return { number: n, topic: dash[2].trim() || null };
    }

    // "Gruppe 1 (Klima)": Del-menuens Excel-fil skriver stamgruppen sådan i
    // kolonnen "Stamgruppe" (groupLookup i ExportSection.vue). Så beholder
    // gruppen sit nummer, når filen lægges ind igen og gendannes fra
    // kolonnen. Kun når det, der står før parentesen, er et gruppenavn:
    // "Klima (2. del)" er stadig et emne.
    const paren = s.match(/^(.*?)\s*\((.+)\)$/);
    if (paren) {
        const n = groupNumberOf(paren[1]);
        if (n !== null) return { number: n, topic: paren[2].trim() || null };
    }

    const n = groupNumberOf(s);
    if (n !== null) return { number: n, topic: null };

    return { number: null, topic: s };
}

// ────────────────────────────────────────────────────────────────────────
// Fane 1: indsat tekst
// ────────────────────────────────────────────────────────────────────────

// "Gruppe 3", "Group 3", "Gruppe 3:", "Gruppe 1 - Klima" (kopiens form), og
// de former, en lærer selv skriver: "Gruppe 1: Klima" og "Gruppe 1 (Klima)"
// (også Del-menuens Excel, se parseGroupValue). Før gav en liste med
// "Gruppe 1: Klima" fejlen "Kunne ikke finde nogen gruppeoverskrifter".
// Emnet står i gruppe 2 (efter kolon eller bindestreg) eller 3 (parentes).
const HEADER_RE = /^(?:gruppe|group)\s*(\d+)\s*(?:[:\-–—]\s*(?:[-–—]\s*)?(.*)|\((.+)\))?$/i;

// "Gruppe 2 Klima", "Gruppe 2. Klima" og "Gruppe 2 4 elever": intet tegn foran
// emnet. Før blev overskriften til en ny elev, og navnene under den kom i
// gruppen før (647. gennemsyn). Emnet skal begynde med stort, så en linje som
// "Gruppe 1 og 2 mødes" ikke er en overskrift. Uden i-flaget: med det passer
// \p{Lu} også på små bogstaver.
const BARE_HEADER_RE = /^(?:[Gg]ruppe|GRUPPE|[Gg]roup|GROUP) *(\d+)(?:\.? +(?=\p{Lu}|\d+ *(?:elev|elever|personer|medlemmer)$)(.+)|\.)$/u;

// Overskriften i en linje, også med et listetegn foran ("• Gruppe 1",
// "1.\tGruppe 1", "1. Gruppe 1"), eller null.
function matchHeading(line) {
    for (const t of [line, stripListNumber(stripBulletSpace(stripMarkBeforeTab(line))).trim()]) {
        const match = t.match(HEADER_RE) || t.match(BARE_HEADER_RE);
        if (match) return match;
    }
    return null;
}

// Et antal bag gruppens navn er ikke et emne: "Gruppe 1 (4 elever)",
// "Gruppe 1: 4 elever", "Gruppe 1 (4)" og "Gruppe 1 - Klima (4 elever)". Før
// kom "4 elever" på klassens emneliste, og emnerne runder antallet af grupper
// (591. gennemsyn). Et tal uden et ord er kun et antal i parentes og med højst
// to cifre: "Gruppe 1 - 1984" er et emne.
const COUNT_RE = /(?:^|\s+)\(?\d+\s*(?:elev|elever|personer|medlemmer)\)?$/i;
const PAREN_COUNT_RE = /^\d{1,2}$/;

function headingTopicOf(match) {
    const raw = (match[2] || match[3] || '').trim();
    if (!match[2] && PAREN_COUNT_RE.test(raw)) return null;
    // Bag et emne kun i parentes: "Klasser med 30 elever" kan være et emne.
    const count = raw.match(COUNT_RE);
    if (!count || (count.index > 0 && !raw.endsWith(')'))) return raw || null;
    return raw.slice(0, count.index).trim() || null;
}

// Bagerst på en linje: " (fraværende)", appens egen markering.
const ABSENT_RE = /\s*\((?:fraværende|fravaerende|absent)\)\s*$/i;

// Bagerst på en linje: " (Grp 3 - Klima)", matrix-kopiens kilde-parentes.
const SOURCE_RE = /\s*\((?:grp|gruppe|group)\s*\d+[^)]*\)\s*$/i;

// ── Teksten fra udskriften ("Del" → "Udskriv") ──
// Kan "Kopiér" ikke nå udklipsholderen, beder appen læreren om at kopiere
// fra udskriften i stedet (writeGroupsToClipboard). Den tekst ser anderledes
// ud end kopien:
//
//   GRUPPEOVERSIGT · klassen · datoen · "12 elever · 3 stamgrupper" · STAMGRUPPER
//   Gruppe 1
//   Klima                  ← emnet på sin egen linje
//   Clara fraværende       ← fravær uden parentes
//   …
//   RUNDE 2 · MATRIXGRUPPER   ← matrixen nedenunder, med de SAMME gruppenumre
//   Gruppe 2
//   Ingen elever           ← et tomt kort
//   Udskriv                ← knappen nederst på siden
//
// Reglerne her sørger for, at emnet, "Ingen elever" og "Udskriv" ikke bliver
// til nye elever, at Clara bliver fraværende, og at matrixens "Gruppe 1" ikke
// lægges sammen med stamgruppen. De er smalle med vilje og kender kun
// udskriftens egne ord.

// "Clara fraværende": udskriftens markering (absent-note i overview.js).
const PRINT_ABSENT_RE = /\s+(?:fraværende|fravaerende)\s*$/i;

// En udmeldt elev (forslag W1): "(ikke i klassen)" fra Kopiér og Excel,
// "ikke i klassen" fra udskriften. Mærket fjernes, så navnet kan slås op, og
// linjen husker det (`gone`): findes eleven ikke i klassen, springes navnet
// over i stedet for at blive en ny elev (se resolveTextGroups).
const GONE_RE = /\s*\(?ikke i klassen\)?\s*$/i;

// Udskriftens egne linjer, der aldrig er en elev.
const PRINT_NOISE = new Set(['ingen elever', 'udskriv']);

// Overskriften over matrixen. Herfra er resten matrixgrupper, som Gendan
// ikke henter (kun stamgrupperne skiftes ud).
const MATRIX_SECTION_RE = /^(?:runde\s*\d+\s*·\s*)?matrixgrupper$/i;

/**
 * Skræl appens egne haler af en navnelinje.
 *
 * Rækkefølgen er ikke ligegyldig: `buildGroupsClipboardText` skriver først
 * kilde-parentesen og derefter "(fraværende)", så den sidste skal af først.
 * En parentes midt i navnet røres ikke, kun den der står yderst til højre.
 */
function cleanMemberLine(line) {
    let s = String(line).trim();
    let absent = false;

    const gone = GONE_RE.test(s);
    s = s.replace(GONE_RE, '');
    while (ABSENT_RE.test(s) || PRINT_ABSENT_RE.test(s)) {
        absent = true;
        s = s.replace(ABSENT_RE, '').replace(PRINT_ABSENT_RE, '');
    }
    s = s.replace(SOURCE_RE, '').trim();

    // Listetegn fra Word, Docs og mails ("1.\tAnna", "• Anna", "- Anna",
    // "1. Anna", "1.Anna", "1 Anna", "(1) Anna"). De samme tegn som klasselisten
    // og emnelisten (csv.js), så de tre veje ikke driver fra hinanden.
    //
    // `spellings` er linjen, som den står, uden punkttegn og uden nummer.
    // chooseSpelling vælger den, klassen kender: hedder eleverne "1. elev",
    // eller er emnet "2. verdenskrig", er tallet en del af navnet. Før blev
    // det altid fjernet, og appens egen kopi af den klasse kunne ikke gendannes
    // (647. gennemsyn).
    const unbulleted = stripBulletSpace(stripMarkBeforeTab(s)).trim();
    const raw = stripListNumber(unbulleted).trim();

    return { raw, absent, gone, ...(raw !== s && { spellings: [s, unbulleted, raw] }) };
}

/** Alle måder, linjen kan læses på: som den står først, uden listetegn til sidst. */
const spellingsOf = (item) => item.spellings || [item.raw];

/** Linjen uden punkttegn, men med nummeret. */
const withNumber = (item) => item.spellings?.[1] ?? item.raw;

/**
 * Vælg den læsning af linjen, klassen kender. Kender den ingen af dem, er
 * nummeret kun et listenummer, når det er det i hele listen (`numbered`):
 * "4. elev" beholder sit nummer, "4.Per Nyberg" gør ikke.
 */
function chooseSpelling(item, index, numbered) {
    const known = spellingsOf(item).find(s => lookupName(index, s).length > 0);
    // Et komma sidst på linjen er ikke en del af en ny elevs navn (649.).
    return known ?? (numbered ? item.raw : withNumber(item)).replace(/\s*[,;]+$/, '');
}

// ────────────────────────────────────────────────────────────────────────
// Lofterne over den indsatte tekst
// ────────────────────────────────────────────────────────────────────────
//
// Uden lofter ville en tekst, der ikke er en gruppeliste (et helt dokument,
// et regneark i fuld længde), få hvert afsnit slået op mod hver elev med
// Levenshtein-afstand på skærmens egen tråd. 50.000 linjer mod en klasse på
// 300 fryser fanen i over et halvt minut. Import og backup-gendannelse har
// samme slags værn (MAX_ROWS_PER_CLASS).
//
// Tallene er sat efter, hvad en ægte liste kan fylde: en klasse er højst
// MAX_ROWS_PER_CLASS elever, og hver gruppe lægger en overskrift oveni.
// 2.000 linjer er rundhåndet og samtidig langt fra et helt dokument.

/** Højst så mange linjer med indhold i én indsat liste. */
export const MAX_PASTE_LINES = 2000;

/** Højst så mange tegn på én linje. Et elevnavn er aldrig længere. */
export const MAX_PASTE_LINE_CHARS = 200;

// "Gruppe 1<tab>Gruppe 2" (grupper side om side) eller "Gruppe 1<tab>Anna<tab>Bo"
// (én gruppe pr. række). "Gruppe 1:<tab>Klima" er en almindelig overskrift.
function isSheetHeading(line) {
    const cells = line.split('\t').map(c => c.trim()).filter(Boolean);
    const isGroup = (c) => /^(?:gruppe|group)\s*\d+(?!\d)/i.test(c);
    return cells.length > 1 && isGroup(cells[0]) && (cells.length > 2 || isGroup(cells[1]));
}

/**
 * Læs en indsat gruppeliste.
 *
 * @returns {{ groups: Array, orphans: string[], skippedMatrix: boolean, error: string|null }}
 *   groups: [{ number, topic, names: [{ raw, absent }] }]
 *   orphans: navnelinjer før den første overskrift (de hører ingen steder)
 *   skippedMatrix: teksten fortsatte med udskriftens matrixgrupper, som ikke er læst
 */
export function parseGroupsText(text) {
    // nfc(): et usynligt tegn foran "Gruppe 1" skjulte ellers overskriften.
    const lines = nfc(text).split(/\r?\n/);
    const groups = [];
    const orphans = [];
    let current = null;
    let skippedMatrix = false;

    // Lofterne tjekkes før opslaget, ikke undervejs: det er selve
    // navneopslaget, der er dyrt, og en afvisning skal komme med det samme.
    const nonEmptyLines = lines.filter(l => l.trim());
    if (nonEmptyLines.length > MAX_PASTE_LINES) {
        return {
            groups: [], orphans: [],
            error: `Teksten er for lang (${nonEmptyLines.length} linjer, maks ${MAX_PASTE_LINES}). `
                 + 'Det ligner ikke en gruppeliste. Indsæt kun selve listen, '
                 + 'ikke hele dokumentet.'
        };
    }
    // Celler fra et regneark eller en tabel. Uden stoppet blev "Klima<tab>Gruppe
    // 2 - EU" til et emne, og "Hvem er hvem?" spurgte om "Anna Holm<tab>Ida Li"
    // (591. gennemsyn). At læse dem er forslag 472. Før loftet
    // over tegnene: en række med mange grupper er tit en lang linje.
    if (lines.some(isSheetHeading)) {
        return {
            groups: [], orphans: [],
            error: 'Grupperne står i kolonner eller rækker, som i et regneark, og det kan '
                 + 'Gendan ikke læse. Sæt dem under hinanden med ét navn på hver '
                 + 'linje:\n\nGruppe 1\nEmma Hansen\nOliver Nielsen\n\n'
                 + 'Gruppe 2\nIda Pedersen'
        };
    }
    const tooLong = nonEmptyLines.find(l => l.trim().length > MAX_PASTE_LINE_CHARS);
    if (tooLong) {
        return {
            groups: [], orphans: [],
            error: `En linje er på ${tooLong.trim().length} tegn (maks ${MAX_PASTE_LINE_CHARS}) `
                 + 'og kan ikke være et elevnavn. Står hele listen på én linje, '
                 + 'skal hvert navn have sin egen.'
        };
    }

    for (const line of lines) {
        const t = line.trim();
        if (!t) continue;

        // Matrixen under stamgrupperne i udskriften. Først efter mindst én
        // stamgruppe: står overskriften øverst, er der intet at stoppe før.
        if (groups.length > 0 && MATRIX_SECTION_RE.test(t)) {
            skippedMatrix = true;
            break;
        }
        if (PRINT_NOISE.has(normalizeName(t))) continue;

        const h = matchHeading(t);
        if (h) {
            const headingTopic = headingTopicOf(h);
            // Udskriften deler en gruppe på over 96 elever i stykker, og
            // stykket efter det første hedder "Gruppe 3 (fortsat)" (se
            // groupBlock i overview.js). Det er samme gruppe, ikke en ny med
            // emnet "fortsat": navnene lægges til den gruppe, der allerede er.
            if (headingTopic && headingTopic.toLowerCase() === 'fortsat') {
                const same = groups.find(g => g.number === parseInt(h[1], 10));
                if (same) { current = same; continue; }
            }
            current = {
                number: parseInt(h[1], 10),
                topic: headingTopic,
                // Stod emnet efter et gruppenavn ("Gruppe 1 - Klima"), er det
                // et emne læreren selv har skrevet. Se `explicitTopic` i
                // parseGroupsColumn for hvorfor den skelnen betyder noget.
                explicitTopic: !!headingTopic,
                names: []
            };
            // Teksten, før et antal blev skåret af. Er den et af klassens
            // emner, gælder den (resolveTextGroups).
            const written = (h[2] || h[3] || '').trim();
            if (written && written !== headingTopic) current.writtenTopic = written;
            groups.push(current);
            continue;
        }

        const m = cleanMemberLine(t);
        if (!m.raw) continue;
        if (!current) { orphans.push(m.raw); continue; }
        current.names.push(m);
    }

    if (groups.length === 0) {
        return {
            groups: [],
            orphans,
            // Samme tre navne som pladsholderen i feltet (RestoreGroupsModal)
            // og som de tre første elever i TEST_DATA (DashboardView.vue).
            // Har læreren "Prøv med testdata" åben, virker eksemplet, hvis hun
            // indsætter det råt.
            error: 'Kunne ikke finde nogen gruppeoverskrifter. Teksten skal se '
                 + 'sådan ud:\n\nGruppe 1\nEmma Hansen\nOliver Nielsen\n\n'
                 + 'Gruppe 2\nIda Pedersen'
        };
    }

    return { groups, orphans, skippedMatrix, error: null };
}

// ────────────────────────────────────────────────────────────────────────
// Navne-opslag
// ────────────────────────────────────────────────────────────────────────

/** Levenshtein-afstand, to rækker ad gangen. Ingen ny afhængighed. */
function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;

    let prev = new Array(b.length + 1);
    for (let j = 0; j <= b.length; j++) prev[j] = j;

    for (let i = 1; i <= a.length; i++) {
        const cur = new Array(b.length + 1);
        cur[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
        }
        prev = cur;
    }
    return prev[b.length];
}

/**
 * Er forskellen ord for ord lille nok til at være en stavefejl?
 *
 * Grænsen for hele navnet (15 %, mindst 2) er for løs i korte efternavne:
 * "Jensen" og "Hansen" er kun 2 fra hinanden, og så blev en ny elev "Emil
 * Jensen" bundet til "Emil Hansen" (469. gennemsyn). Nu må hvert ord højst
 * have én rettelse pr. fire bogstaver, og mindst én. To bogstaver, der har
 * byttet plads ("Hnasen"), tæller som én rettelse. "Pedersen/Petersen",
 * "Kristensen/Christensen" og "Mohammed/Muhammad" er stadig stavemåder.
 * Har navnene ikke lige mange ord, gælder kun grænsen for hele navnet.
 */
function wordsAreTypos(tokens, other) {
    if (tokens.length !== other.length) return true;
    return tokens.every((w, i) => {
        const len = Math.max(w.length, other[i].length);
        return editDistanceWithSwaps(w, other[i]) <= Math.max(1, Math.floor(len / 4));
    });
}

/** Som levenshtein, men to naboer, der har byttet plads, koster 1. */
function editDistanceWithSwaps(a, b) {
    if (a === b) return 0;
    const d = [];
    for (let i = 0; i <= a.length; i++) {
        d.push([i]);
        for (let j = 1; j <= b.length; j++) {
            if (i === 0) { d[0][j] = j; continue; }
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            d[i][j] = Math.min(d[i][j - 1] + 1, d[i - 1][j] + 1, d[i - 1][j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
            }
        }
    }
    return d[a.length][b.length];
}

/** Er alle ord i `short` med i `long`, i samme rækkefølge? */
function tokensAreSubsequence(shortTokens, longTokens) {
    let i = 0;
    for (const t of longTokens) {
        if (i < shortTokens.length && shortTokens[i] === t) i++;
    }
    return i === shortTokens.length;
}

/**
 * Byg opslagstabellen over klassens elever, som den ser ud i lærerens
 * visningskolonne.
 *
 * Hver elev kendes også på sit fulde navn, når Vis-kolonnen kun er en del af
 * det (467. gennemsyn). En klasse med Fornavn og Efternavn får Fornavn under
 * "Vis:" (pickDisplayColumn), og "Kort navn" er heller ikke hele navnet. Før
 * blev en indsat liste med fulde navne ("Emil Hansen", "Emil Berg") ikke
 * genkendt: begge Emil'er stod som "Tilføj som ny elev", og Gendan lavede to
 * nye elever med hele navnet i Fornavn. Nu slås navnet også op på:
 *  - Fornavn (Mellemnavn) Efternavn samlet (nameParts);
 *  - en kolonne med hele navnet (Navn, Elev …), når Vis står på en anden.
 * Vis-navnet vinder altid (lookupName): appens egen kopi bruger det.
 *
 * @param {string[]} [columns]  klassens kolonner. Uden dem læses de af rækkerne.
 */
export function buildNameIndex(data, displayColumn, columns) {
    const rows = Array.isArray(data) ? data : [];
    const entries = [];
    const byName = new Map();
    const byAlias = new Map();
    // Opslagskortet bygges én gang: uden det gennemløb hvert navneopslag hele
    // klassen (300 elever: ~3 ms pr. "Læs"). Samme svar: første række pr. id.
    const byId = buildStudentIndex(rows);
    const aliasOf = fullNameReaders(columns, rows, displayColumn);

    for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const rowId = String(r[ROW_ID] ?? '').trim();
        if (!rowId) continue;
        const label = memberDisplayName(rowId, rows, displayColumn, byId);
        const norm = normalizeName(label);
        const aliases = [];
        for (const read of aliasOf) {
            const a = normalizeName(read(r));
            if (a && a !== norm && !aliases.includes(a)) aliases.push(a);
        }
        const entry = { rowId, label, norm, tokens: norm ? norm.split(' ') : [],
            aliasTokens: aliases.map(a => a.split(' ')) };
        entries.push(entry);
        for (const a of aliases) {
            if (!byAlias.has(a)) byAlias.set(a, []);
            byAlias.get(a).push(entry);
        }
        if (!norm) continue;
        if (!byName.has(norm)) byName.set(norm, []);
        byName.get(norm).push(entry);
    }

    return { entries, byName, byAlias };
}

// Hvordan elevens fulde navn læses, når Vis-kolonnen ikke er det: én
// funktion pr. kilde (se buildNameIndex). Tom, når Vis allerede er hele navnet.
function fullNameReaders(columns, rows, displayColumn) {
    let cols = Array.isArray(columns) ? columns.filter(c => typeof c === 'string' && c) : [];
    if (!cols.length) {
        const seen = new Set();
        for (const r of rows) {
            if (r && typeof r === 'object') Object.keys(r).forEach(k => seen.add(k));
        }
        cols = [...seen];
    }
    cols = cols.filter(c => !isInternalField(c));
    const readers = [];
    const parts = nameParts(cols);
    if (parts) readers.push(r => parts.parts.map(c => String(r?.[c] ?? '').trim()).filter(Boolean).join(' '));
    for (const c of cols) {
        if (c === displayColumn || !FULL_NAME_HEADERS.has(headerKey(c))) continue;
        readers.push(r => r?.[c]);
    }
    return readers;
}

/**
 * Eleverne med præcis det navn: først på Vis-navnet, ellers på det fulde
 * navn (buildNameIndex).
 */
export function lookupName(index, rawName) {
    const norm = normalizeName(rawName);
    if (!norm) return [];
    const shown = index.byName.get(norm);
    if (shown && shown.length) return shown;
    // Hver elev står højst én gang under et navn (aliases i buildNameIndex).
    return index.byAlias?.get(norm) || [];
}

/**
 * Find den elev, et navn nok er, eller ingen.
 *
 * To veje ind, og begge skal være tydelige, for et forkert forslag er værre
 * end intet forslag:
 *
 *  1. **Manglende mellemnavn.** Står alle ordene i det korte navn i det lange
 *     i samme rækkefølge ("Sadaq Hagi-Ali" i "Sadaq Liban Abdi Hagi-Ali"), er
 *     det med stor sandsynlighed samme person. Er der to sådanne elever,
 *     foreslås ingen af dem.
 *  2. **Stavefejl.** Levenshtein, men kun når afstanden er lille i forhold til
 *     navnets længde OG næstbedste kandidat er mindst 2 dårligere. To søskende
 *     med samme efternavn ligger tæt på hinanden, og der skal programmet tie.
 */
export function nearestStudent(rawName, index, takenIds = new Set()) {
    const norm = normalizeName(rawName);
    if (!norm) return null;

    const pool = index.entries.filter(e => e.norm && !takenIds.has(e.rowId));
    if (pool.length === 0) return null;

    const tokens = norm.split(' ');

    // 1. Ord-delmængde
    const subs = partialNameHits(tokens, pool);
    if (subs.length === 1) return { rowId: subs[0].rowId, label: subs[0].label, reason: 'navnedele' };
    if (subs.length > 1) return null;

    // 2. Stavefejl
    // Kun mod Vis-navnet. Mod det fulde navn ville "Emil Jensen" (en ny
    // elev) være en "stavefejl" for "Emil Hansen" (afstand 2), og den nye
    // elev blev bundet til den gamle (467. gennemsyn).
    const scored = pool
        .map(e => ({ e, d: levenshtein(norm, e.norm) }))
        .sort((a, b) => a.d - b.d);

    const best = scored[0];
    const runnerUp = scored[1];
    const limit = Math.max(2, Math.floor(norm.length * 0.15));

    if (best.d > limit) return null;
    if (runnerUp && runnerUp.d - best.d < 2) return null;
    if (!wordsAreTypos(tokens, best.e.norm.split(' '))) return null;

    return { rowId: best.e.rowId, label: best.e.label, reason: 'stavemåde' };
}

/**
 * Eleverne, hvis navn er de indsatte ord med flere eller færre ord imellem
 * ("Emil" i "Emil Hansen", "Sadaq Hagi-Ali" i "Sadaq Liban Abdi Hagi-Ali").
 * Har eleven et fulde navn (buildNameIndex), måles der KUN på det: ved vi,
 * at eleven hedder Emil Hansen, siger Vis-navnet "Emil" intet om "Emil
 * Jensen", der er en ny elev. Og "Emil Bo Hansen" passer kun på den ene af
 * to Emil'er.
 */
export function partialNameHits(tokens, pool) {
    const fits = (own) => {
        if (!own.length || own.length === tokens.length) return false;
        return own.length > tokens.length
            ? tokensAreSubsequence(tokens, own)
            : tokensAreSubsequence(own, tokens);
    };
    return pool.filter(e => (e.aliasTokens?.length ? e.aliasTokens.some(fits) : fits(e.tokens)));
}

/**
 * Det, der skiller elever med samme navn ad i "Hvem er hvem?".
 *
 * Før stod elevens interne id i parentes ("Emil Hansen (r-745df85b…)"), og
 * det kan læreren ikke bruge til noget. Nu står elevens andre celler, som
 * læreren kender fra elevlisten: "Emil Hansen (Dreng, 4, Lav)". Er cellerne
 * ens (eller tomme), står elevens plads i elevlisten i stedet: "nr. 3 i
 * elevlisten". Selve teksten laves i cells.js (sameNameDetailTexts), så
 * Gendan, aftalerne og efternølerne siger det samme.
 *
 * @param {Array<{rowId: string, label: string}>} hits  eleverne med navnet
 * @param {object} [opts]  `columns` og `hiddenColumns` fra klassen
 * @returns {Array<{rowId: string, label: string, detail: string}>}
 */
export function candidateDetails(hits, data, displayColumn, opts = {}) {
    const texts = sameNameDetailTexts(hits.map(h => h.rowId), data, displayColumn, opts);
    return hits.map((h, i) => ({ rowId: h.rowId, label: h.label, detail: texts[i] }));
}

/**
 * Slå de indsatte navne op i klassen.
 *
 * Gætter aldrig ved to elever med samme navn. Det er hele grunden til, at
 * medlemmer bæres som `_rowId` og ikke som navne. De havner i stedet som
 * `ambiguous`, og læreren vælger.
 *
 * @param {string[]} [classTopics]  klassens emner, se emnelinjen herunder
 * @param {object}   [opts]  `columns` og `hiddenColumns`, så ens navne skilles
 *   ad med de kolonner, læreren ser (candidateDetails)
 * @returns {{ groups: Array }} hver gruppe med `items`, som brugerfladen
 *   redigerer direkte (`rowId` og `action`).
 */
export function resolveTextGroups(parsed, data, displayColumn, classTopics = [], opts = {}) {
    const index = buildNameIndex(data, displayColumn, opts.columns);
    const knownTopics = new Set(
        (Array.isArray(classTopics) ? classTopics : []).map(t => topicKey(t)).filter(Boolean));

    // Et navn der allerede er brugt entydigt, kan ikke være forslaget til et
    // andet. Ellers peger to linjer på den samme elev.
    const taken = new Set();
    const groups = parsed.map(g => ({
        number: g.number,
        topic: g.topic,
        explicitTopic: !!g.explicitTopic,
        items: g.names.map(n => ({ ...n, gone: !!n.gone }))
    }));
    // Har klassen selv emnet "Klasser (30 elever)", er tallet en del af emnet
    // og ikke et antal. Før kom appens egen kopi tilbage med et nyt emne,
    // "Klasser" (653. gennemsyn).
    parsed.forEach((g, i) => {
        if (!g.writtenTopic || !knownTopics.has(topicKey(g.writtenTopic))) return;
        groups[i].topic = g.writtenTopic;
        groups[i].explicitTopic = true;
    });

    // Navnene på én linje med komma: "Gruppe 1: Anna Holm, Bo Berg" og
    // "Anna Holm, Bo Berg" under overskriften. Før blev det første til
    // gruppens emne og gruppen tom, og det andet til én ny elev med et langt
    // navn (472. gennemsyn). Delt bliver der kun, når det ligner en navneliste
    // i DENNE klasse (splitNameList), så "Klima, energi og miljø" stadig er et
    // emne, og "Hansen, Bo" stadig er én elev.
    for (const g of groups) {
        g.items = g.items.flatMap(it => {
            const parts = splitNameList(withNumber(it), index);
            // Ét navn: linjen selv, med alle sine læsninger (spellings). Er et
            // komma sidst på linjen skåret af ("Anna Holm,"), læses resten.
            if (!parts || (parts.length === 1 && parts[0] === withNumber(it))) return [it];
            // Mærket bag linjen ("(fraværende)", "(ikke i klassen)") hører til
            // det sidste navn, ikke til dem alle.
            const last = parts.length - 1;
            return parts.map((p, i) => {
                const m = cleanMemberLine(p);
                return { ...m, absent: m.absent || (i === last && it.absent),
                    gone: m.gone || (i === last && it.gone) };
            }).filter(m => m.raw);
        });
    }
    // Navnene bag overskriften. Står resten af gruppen nedenunder ("Gruppe 1:
    // Anna Holm" og så "Bo Berg"), blev Anna før til emnet og faldt ud af
    // gruppen (649. gennemsyn). Dér skal alle stykker være elever, der ikke
    // står andre steder i listen (headingNames).
    const placedIds = new Set(groups.flatMap(g => g.items
        .flatMap(it => spellingsOf(it).flatMap(s => studentHits(index, s)))).map(e => e.rowId));
    for (const g of groups) {
        // Klassens eget emne er et emne, også når en elev hedder det samme.
        if (!g.topic || knownTopics.has(topicKey(g.topic))) continue;
        const colon = g.topic.indexOf(':');
        const head = colon > 0 ? g.topic.slice(0, colon).trim() : '';
        const list = colon > 0 ? g.topic.slice(colon + 1) : g.topic;
        const parts = g.items.length === 0 ? splitNameList(list, index)
            : headingNames(list, index, placedIds);
        if (!parts) continue;
        g.topic = head || null;
        g.explicitTopic = !!head;
        g.items.unshift(...parts.map(cleanMemberLine).filter(m => m.raw));
    }

    // Emnet på sin egen linje lige under overskriften (udskriften). Kun når
    // overskriften ingen emne havde, linjen ikke er en elev i klassen, og den
    // er et af klassens emner. Et ukendt ord gættes ikke om til et emne, for
    // så ville en rigtig elev forsvinde uden et spor. Det står i stedet i "Se efter her".
    for (const g of groups) {
        if (g.topic || g.items.length === 0) continue;
        const first = g.items[0];
        if (first.absent) continue;
        const spellings = spellingsOf(first);
        if (spellings.some(s => lookupName(index, s).length)) continue;
        const topic = spellings.find(s => knownTopics.has(topicKey(s)));
        if (!topic) continue;
        g.topic = topic;
        g.explicitTopic = true;
        g.items.shift();
    }

    // Fra nu af er `raw` det navn, der gælder (chooseSpelling). Et listepunkt
    // uden navn ("4." nederst i en liste fra Word) er ikke en elev, med mindre
    // en elev i klassen hedder det.
    const numbered = numbersAreMarks(groups.flatMap(g => g.items.map(withNumber)));
    for (const g of groups) {
        g.items = g.items
            .map(({ spellings, ...it }) => ({ ...it, raw: chooseSpelling({ raw: it.raw, spellings }, index, numbered) }))
            .filter(it => !isEmptyListItem(it.raw) || lookupName(index, it.raw).length > 0);
    }

    // Runde 1: entydige og tvetydige match
    for (const g of groups) {
        for (const it of g.items) {
            const hits = lookupName(index, it.raw);
            if (hits.length === 1) {
                it.status = 'bound';
                it.rowId = hits[0].rowId;
                it.label = hits[0].label;
                taken.add(it.rowId);
            } else if (hits.length > 1) {
                it.status = 'ambiguous';
                it.rowId = null;
                it.candidates = candidateDetails(hits, data, displayColumn, opts);
            } else {
                it.status = 'unmatched';
                it.rowId = null;
            }
        }
    }

    // Runde 2: forslag til de ufundne, først nu, hvor vi ved, hvem der er brugt
    for (const g of groups) {
        for (const it of g.items) {
            if (it.status !== 'unmatched') continue;
            // Stod eleven som "ikke i klassen" på listen, og er der ingen
            // elev med navnet nu, er eleven slettet. Så springes navnet over:
            // "Tilføj som ny elev" ville hente den slettede elev tilbage i
            // elevlisten, og et forslag ville pege på en ANDEN elev, der
            // staves næsten ens. Læreren kan stadig vælge "Tilføj som ny elev".
            if (it.gone) {
                it.suggestion = null;
                it.action = 'skip';
                continue;
            }
            // Passer navnet på flere elever med flere eller færre ord ("Emil"
            // mod "Emil Hansen" og "Emil Berg"), vælger læreren, som ved ens
            // navne. Før blev det "Tilføj som ny elev", og Gendan lavede en
            // ekstra Emil, mens de rigtige mistede deres gruppe (467. gennemsyn).
            const pool = index.entries.filter(e => !taken.has(e.rowId));
            const several = partialNameHits(normalizeName(it.raw).split(' '), pool);
            if (several.length > 1) {
                it.status = 'ambiguous';
                it.rowId = null;
                it.candidates = candidateDetails(several, data, displayColumn, opts);
                continue;
            }
            const s = nearestStudent(it.raw, index, taken);
            it.suggestion = s;
            // Er der et forslag, står det som det valgte, men det er synligt
            // på skærmen, og læreren kan skifte til "tilføj" eller "spring over".
            it.action = s ? 'bind' : 'add';
            if (s) it.rowId = s.rowId;
        }
    }

    return { groups };
}

/** Eleverne, et navn passer på: helt, ellers med flere eller færre ord. */
function studentHits(index, name) {
    const exact = lookupName(index, name);
    return exact.length ? exact : partialNameHits(normalizeName(name).split(' '), index.entries);
}

/**
 * Navnene bag en overskrift, der også har navne under sig, eller null, når det
 * er et emne. Strengere end splitNameList, for her er et emne det almindelige:
 * alle stykker skal være elever, et enkelt navn skal passe helt ("Berg" er et
 * emne, også når Bo Berg går i klassen), og ingen af dem må stå på en linje i
 * listen. Så er "Gruppe 1 - Anna Holm" med Anna under sig gruppens navn.
 */
function headingNames(text, index, placedIds) {
    const parts = splitNameList(text, index);
    if (!parts) return null;
    const isNew = (part) => {
        const names = spellingsOf(cleanMemberLine(part));
        const hits = names.flatMap(s => (parts.length === 1 ? lookupName(index, s) : studentHits(index, s)));
        return hits.length > 0 && !hits.some(e => placedIds.has(e.rowId));
    };
    return parts.every(isNew) ? parts : null;
}

/**
 * Del en linje med flere navne ("Anna Holm, Bo Berg og Ida Bjerre") i navne,
 * eller svar null, når linjen ikke er en navneliste.
 *
 * Er hele linjen en elev ("Hansen, Bo"), er den ét navn. Ellers deles
 * på komma, semikolon og " og "/" & ", og to stykker, der sammen er en elev
 * ("Hansen" + "Bo"), sættes sammen igen. Mindst halvdelen af stykkerne skal
 * være elever i klassen (helt navn eller en del af et), og et emne som
 * "Klima, energi og miljø" deles derfor ikke. Står der kun ét navn
 * ("Gruppe 3: Anna Holm"), skal det være en elev.
 *
 * @returns {string[]|null}
 */
export function splitNameList(text, index) {
    const s = String(text ?? '').trim();
    if (!s) return null;
    // Med og uden listenummer: "1. Hansen, Bo" er også én elev (647. gennemsyn).
    const isExact = (part) => spellingsOf(cleanMemberLine(part)).some(p => lookupName(index, p).length > 0);
    if (isExact(s)) return [s];
    const isStudent = (part) => isExact(part) || spellingsOf(cleanMemberLine(part))
        .some(p => partialNameHits(normalizeName(p).split(' '), index.entries).length > 0);

    const pieces = s.split(/\s*[,;]\s*|\s+(?:og|&)\s+/i).map(p => p.trim()).filter(Boolean);
    const parts = [];
    for (let i = 0; i < pieces.length; i++) {
        const joined = i + 1 < pieces.length ? `${pieces[i]}, ${pieces[i + 1]}` : null;
        if (joined && isExact(joined)) { parts.push(joined); i++; continue; }
        parts.push(pieces[i]);
    }
    if (parts.length === 1) return isStudent(parts[0]) ? parts : null;
    const hits = parts.filter(isStudent).length;
    return hits * 2 >= parts.length ? parts : null;
}

// ────────────────────────────────────────────────────────────────────────
// Fane 2: gemt kolonne
// ────────────────────────────────────────────────────────────────────────

/**
 * Hvilke kolonner ligner en gruppekolonne?
 *
 * Vi kan ikke vide det, men vi kan udelukke det håbløse: visningskolonnen,
 * programmets egne felter og kolonner med for få eller for mange forskellige
 * værdier.
 */
export function candidateColumns(data, columns, displayColumn) {
    const rows = Array.isArray(data) ? data : [];
    const out = [];

    for (const col of (Array.isArray(columns) ? columns : [])) {
        if (!col || isInternalField(col) || col === displayColumn) continue;

        const counts = new Map();
        const values = new Map();
        let filled = 0;
        for (const r of rows) {
            const v = String(r?.[col] ?? '').trim();
            if (!v) continue;
            filled++;
            const k = normalizeName(v);
            counts.set(k, (counts.get(k) || 0) + 1);
            if (!values.has(k)) values.set(k, v);
        }

        const distinct = counts.size;
        if (distinct < 2) continue;                      // én værdi er ikke grupper
        if (distinct > Math.max(2, rows.length - 1)) continue;  // én værdi pr. elev

        const distinctValues = [...values.values()];
        out.push({
            column: col,
            groups: distinct,
            students: filled,
            blank: rows.length - filled,
            singletons: [...counts.values()].filter(n => n === 1).length,
            // Bærer hver værdi et gruppetal ("Gruppe 3", "6")? Det er det
            // stærkeste tegn på, at kolonnen faktisk er en gruppeopdeling.
            numbered: distinctValues.every(v => parseGroupValue(v).number !== null),
            sample: distinctValues.slice(0, 2)
        });
    }

    return out;
}

/**
 * Hvilken kandidat skal stå forvalgt?
 *
 * Ikke den med flest elever pr. gruppe, for så vinder "Køn" (to værdier, 28
 * elever) over en rigtig gruppekolonne. En gruppe har få medlemmer.
 * Rækkefølgen er derfor: værdier, der bærer et gruppetal, først, så en
 * troværdig gruppestørrelse, så færrest enere.
 */
export function bestCandidateColumn(candidates) {
    if (!candidates || candidates.length === 0) return '';
    const score = (c) => {
        let s = c.numbered ? 0 : 100;
        const size = c.students / c.groups;
        if (size < 2 || size > 8) s += 20;
        s += Math.abs(size - 4);
        s += c.singletons;
        return s;
    };
    return [...candidates].sort((a, b) => score(a) - score(b))[0].column;
}

/**
 * Læs grupperne ud af en kolonne.
 *
 * Her er der ingen navne at slå op: kolonnen står på elevrækken, så `_rowId`
 * er kendt med det samme. Kolonne-fanen kan derfor aldrig få en tvetydig
 * eller en ufunden elev.
 *
 * Tallet i værdien bevares, huller og det hele. Din "Gruppe 6" bliver ved med
 * at hedde Gruppe 6, også når 4 og 5 ikke findes.
 */
export function parseGroupsColumn(column, data) {
    const rows = Array.isArray(data) ? data : [];
    const buckets = new Map();

    for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const raw = String(r[column] ?? '').trim();
        if (!raw) continue;
        const rowId = String(r[ROW_ID] ?? '').trim();
        if (!rowId) continue;

        const key = normalizeName(raw);
        if (!buckets.has(key)) buckets.set(key, { value: raw, rowIds: [] });
        buckets.get(key).rowIds.push(rowId);
    }

    const parsed = [...buckets.values()].map(b => {
        const p = parseGroupValue(b.value);
        // Et emne tæller kun som et emne, hvis værdien også bar et gruppetal
        // ("Gruppe 1 - Klima", formatet "Gem som kolonne" skriver). En ren
        // tekstværdi ("Høj") er bare kolonnens kategori. Den må gerne stå som
        // mærkat på kortet, men den må ikke blive til et af klassens emner.
        // Se `explicitTopic` i applyPlan.
        return {
            number: p.number,
            topic: p.topic,
            explicitTopic: p.number !== null && !!p.topic,
            rowIds: b.rowIds
        };
    });

    if (parsed.some(p => p.number !== null)) {
        // Mindst én værdi bærer et tal → tallene gælder, og de, der mangler et,
        // får de næste ledige numre efter det højeste.
        let next = parsed.reduce((m, p) => Math.max(m, p.number ?? 0), 0) + 1;
        parsed.forEach(p => { if (p.number === null) p.number = next++; });
        parsed.sort((a, b) => a.number - b.number);
    } else {
        // Rene emne-værdier: nummerér efter første forekomst i elevlisten.
        parsed.forEach((p, i) => { p.number = i + 1; });
    }

    const groups = parsed.map(p => ({
        number: p.number,
        topic: p.topic,
        explicitTopic: p.explicitTopic,
        items: p.rowIds.map(id => ({ status: 'bound', rowId: id, raw: null }))
    }));

    return { groups };
}

// ────────────────────────────────────────────────────────────────────────
// Planen: ét mellemled, begge faner ender i
// ────────────────────────────────────────────────────────────────────────

/**
 * Læg de opløste grupper sammen til det, der faktisk vil ske.
 *
 * Planen er ren data. Brugerfladen tegner den, og `applyPlan()` udfører den.
 * Så kommer det, der står på skærmen, og det, der sker, fra samme kilde.
 */
export function buildPlan({ groups, data, displayColumn, markAbsent = true,
                            existingGroups = [], classTopics = [] }) {
    const rows = Array.isArray(data) ? data : [];
    const byId = buildStudentIndex(rows);   // kun til "findes id'et i klassen?"

    const planGroups = [];
    const byNumber = new Map();    // gruppenummer → posten i planGroups
    const mergedNumbers = [];      // numre der stod mere end ét sted
    const usedIds = new Map();     // rowId → [gruppenumre]
    const newNameGroups = new Map(); // normaliseret navn → [gruppenumre]
    const newStudents = [];
    let unresolved = 0;

    for (const g of (groups || [])) {
        const members = [];
        for (const it of (g.items || [])) {
            // Et tvetydigt navn kan også springes over eller tilføjes som ny
            // elev. Passer navnet på to elever, og er ingen af dem den rigtige,
            // er der ellers ingen vej ud uden at rette i teksten. "Emil" alene
            // kan være en ny Emil, når klassen har Emil Hansen og Emil Berg
            // (470. gennemsyn).
            if (it.status === 'ambiguous' || it.status === 'unmatched') {
                if (it.action === 'skip') continue;
                if (it.action === 'add') {
                    members.push(it.absent ? { addName: it.raw, absent: true } : { addName: it.raw });
                    newStudents.push({ name: it.raw, group: g.number });
                    const normalized = normalizeName(it.raw);
                    if (!newNameGroups.has(normalized)) newNameGroups.set(normalized, []);
                    newNameGroups.get(normalized).push(g.number);
                    continue;
                }
                if (!it.rowId) { unresolved++; continue; }
            }
            const id = String(it.rowId ?? '').trim();
            // En elev, der er slettet fra klassen, siden listen blev lavet, har
            // ingen række at pege på. Eleven falder ud frem for at lægge et
            // spøgelse i gruppen.
            if (!id || !byId.has(id)) continue;
            // "(fraværende)" bag navnet er appens egen markering: den kopierede
            // liste skriver den ved en elev, der står i gruppen, men ikke er i
            // lokalet. Den bæres med, så vejen tilbage ikke melder eleven til stede.
            members.push(it.absent ? { rowId: id, absent: true } : { rowId: id });
            if (!usedIds.has(id)) usedIds.set(id, []);
            usedIds.get(id).push(g.number);
        }
        // Samme nummer to steder er samme gruppe: nummeret er gruppens
        // identitet i resten af programmet (`name` bliver "Group N", og
        // emnekort, sletning og Vue-nøgler slår alle op på netop det navn).
        // To poster med samme navn ville give to kort med samme nøgle. Sker
        // fx når to lister limes ind efter hinanden, eller når en kolonne har
        // både "Gruppe 1" og "1".
        const alreadyThere = byNumber.get(g.number);
        if (alreadyThere) {
            alreadyThere.members.push(...members);
            if (!alreadyThere.topic && g.topic) {
                alreadyThere.topic = g.topic;
                alreadyThere.explicitTopic = !!g.explicitTopic;
            }
            if (!mergedNumbers.includes(g.number)) mergedNumbers.push(g.number);
            continue;
        }

        const post = {
            number: g.number,
            name: `Group ${g.number}`,
            topic: g.topic || null,
            explicitTopic: !!g.explicitTopic,
            members
        };
        planGroups.push(post);
        byNumber.set(g.number, post);
    }

    // En overskrift uden navne under sig bliver et tomt kort. Det er tro mod
    // listen, men det er også, hvad en afklippet indsætning ser ud som. Så
    // det skal siges, ikke bare ske.
    const emptyGroups = planGroups.filter(g => g.members.length === 0).map(g => g.number);

    // Samme elev i to grupper: ellers ville den sidste bare vinde.
    const duplicates = [];
    usedIds.forEach((groupNumbers, id) => {
        if (groupNumbers.length < 2) return;
        duplicates.push({
            rowId: id,
            label: memberDisplayName(id, rows, displayColumn),
            groups: groupNumbers
        });
    });

    const placed = new Set([...usedIds.keys()]);
    // Elever, der står på listen med "(fraværende)". De placeres i gruppen
    // som alle andre (fraværende elever bliver i deres gruppe i resten af
    // appen også), men de sættes ikke til stede.
    const listedAbsent = new Set();
    planGroups.forEach(g => g.members.forEach(m => {
        if (m.absent && m.rowId) listedAbsent.add(m.rowId);
    }));
    const willBeAbsent = [];
    const willBePresent = [];
    const willStayAbsent = [];   // på listen med "(fraværende)"
    rows.forEach(r => {
        const id = String(r?.[ROW_ID] ?? '').trim();
        if (!id) return;
        if (listedAbsent.has(id)) {
            willStayAbsent.push(id);
        } else if (placed.has(id)) {
            if (r._excluded) willBePresent.push(id);
        } else if (!r._excluded) {
            willBeAbsent.push(id);
        }
    });

    const memberCount = planGroups.reduce((n, g) => n + g.members.length, 0);

    // Emner, der vil blive tilføjet til klassens emneliste. Kun de eksplicitte,
    // se `explicitTopic`. Det er en indstilling, der ændrer noget bagefter
    // (gruppeantallet rundes til et multiplum af antal emner), så det skal
    // stå på skærmen og ikke ske i stilhed.
    // topicKey, som mergeClassTopics, der lægger dem til bagefter. Ellers
    // ville skærmen love et "nyt" emne, som klassen allerede har med å som
    // a + ring.
    const known = new Set(
        (Array.isArray(classTopics) ? classTopics : [])
            .map(t => topicKey(t))
    );
    const newTopics = [];
    planGroups.forEach(g => {
        if (!g.explicitTopic || !g.topic) return;
        const k = topicKey(g.topic);
        if (known.has(k)) return;
        known.add(k);
        newTopics.push(g.topic.trim());
    });

    // Er næsten ingen af navnene i klassen, er den mest sandsynlige forklaring
    // ikke tyve stavefejl, men den forkerte klasse eller en tekst, der slet
    // ikke er en gruppeliste (fx to kolonner limet ind fra Excel). Trykker man
    // videre, oprettes hele listen som nye elever, og den rigtige klasse
    // markeres fraværende. Hver enkelt står i "Se efter her", men tyve rækker
    // er noget, man scroller forbi.
    const mostlyUnknown = newStudents.length >= 3
        && memberCount > 0
        && newStudents.length >= memberCount / 2;

    const blocking = [];
    if (memberCount === 0) {
        blocking.push('Der er ingen elever at placere.');
    }
    // Nye navne lægges til elevlisten. Samme loft på klassens størrelse som
    // import og backup-gendannelse, så en liste, hvor navnene ikke passer,
    // ikke kan skrive hundredvis af nye elever ind i én handling.
    const afterAdding = rows.length + newStudents.length;
    if (afterAdding > MAX_ROWS_PER_CLASS) {
        blocking.push(
            `Klassen ville få ${afterAdding} elever (maks ${MAX_ROWS_PER_CLASS}). `
            + `${newStudents.length} navne står til at blive tilføjet. Sæt dem til `
            + '"spring over", eller ret navnene så de passer med klassen.'
        );
    }
    if (unresolved > 0) {
        blocking.push(unresolved === 1
            ? 'Ét navn passer på flere elever. Vælg, hvem det er.'
            : `${unresolved} navne passer på flere elever. Vælg, hvem de er.`);
    }
    // To gange i samme gruppe (typisk: listen er limet ind to gange) er en
    // anden sætning end to forskellige grupper, så der ikke står "Anna står i
    // både Gruppe 1 og Gruppe 1".
    const inGroupsText = (name, numbers) => {
        const unique = [...new Set(numbers)];
        if (unique.length === 1) return `${name} står ${numbers.length} gange i Gruppe ${unique[0]}.`;
        return `${name} står i både Gruppe ${unique.slice(0, -1).join(', Gruppe ')}`
            + ` og Gruppe ${unique[unique.length - 1]}.`;
    };
    duplicates.forEach(d => blocking.push(inGroupsText(d.label, d.groups)));
    newNameGroups.forEach((groupNumbers, normalized) => {
        if (groupNumbers.length < 2) return;
        const displayName = newStudents.find(s => normalizeName(s.name) === normalized)?.name || normalized;
        blocking.push(inGroupsText(displayName, groupNumbers));
    });

    const lockedNames = (existingGroups || [])
        .filter(g => g && g.locked)
        .map(g => groupDisplayName(g.name));

    return {
        groups: planGroups,
        memberCount,
        newStudents,
        duplicates,
        willBeAbsent,
        willBePresent,
        willStayAbsent,
        markAbsent: !!markAbsent,
        newTopics,
        mergedNumbers,
        emptyGroups,
        mostlyUnknown,
        replaces: { count: (existingGroups || []).length, lockedNames },
        blocking
    };
}

// ────────────────────────────────────────────────────────────────────────
// Skrivevejen
// ────────────────────────────────────────────────────────────────────────

/**
 * Hvor en ny elevs fulde navn skal stå (468. gennemsyn). Før kom hele navnet
 * altid i Vis-kolonnen: med Fornavn og Efternavn stod "Emil Jensen" i Fornavn
 * med en tom Efternavn, og med Vis = "Kort navn" stod det fulde navn som det
 * korte, og Navn var tom. Nu som i Erstat elevlisten (459. og 460.):
 *  - Vis er Fornavn, Mellemnavn eller Efternavn: navnet deles på delene;
 *  - Vis er "Kort navn": navnet skrives i den kolonne, de korte navne er
 *    lavet af (eller deles på Fornavn og Efternavn), og det korte navn regnes
 *    ud for hele klassen, så en ny Emil får et bogstav fra efternavnet.
 *
 * @returns {{split: object|null, column: string|null, shortTarget: string|null, shortSource: string|function|null}}
 */
export function newStudentNaming(columns, rows, displayColumn) {
    const cols = (Array.isArray(columns) ? columns : []).filter(c => typeof c === 'string' && !isInternalField(c));
    const parts = nameParts(cols);
    if (parts && parts.parts.includes(displayColumn)) {
        return { split: parts, column: null, shortTarget: null, shortSource: null };
    }
    if (displayColumn === SHORT_NAME_COLUMN) {
        const others = cols.filter(c => c !== SHORT_NAME_COLUMN);
        const input = pickShortNameInput(others, rows, undefined);
        if (input) {
            const split = input.last
                ? (parts && parts.first === input.first && parts.last === input.last
                    ? parts : { first: input.first, middle: null, last: input.last })
                : null;
            return { split, column: split ? null : input.source, shortTarget: SHORT_NAME_COLUMN, shortSource: input.source };
        }
    }
    return { split: null, column: displayColumn || null, shortTarget: null, shortSource: null };
}

// Cellerne med navnet for én ny elev (se newStudentNaming).
function newStudentCells(name, naming, displayColumn) {
    if (naming.split) {
        const parts = splitIntoParts(name, naming.split);
        // Står Vis på Efternavn, og navnet er ét ord ("Hansen", som appens
        // egen kopi skriver det), ville delingen lægge det i Fornavn, og
        // kortet stod uden navn. Så står hele navnet i Vis-kolonnen som før.
        const shown = naming.split.parts?.includes(displayColumn) ? displayColumn : null;
        if (shown && !String(parts[shown] ?? '').trim()) return { [shown]: name };
        return parts;
    }
    const col = naming.column || displayColumn;
    return col ? { [col]: name } : {};
}

// Det korte navn til de nye elever, regnet for hele klassen. Kun de nye (de
// første `newCount` rækker efter unshift; data er reaktiv, så rækkerne er
// ikke de samme objekter som dem, der blev lagt ind), og kun en tom celle.
function fillNewShortNames(naming, data, newCount) {
    const target = naming.shortTarget;
    const source = naming.shortSource;
    if (!target || !source) return;
    const fullName = typeof source === 'function' ? source : (r => r?.[source]);
    const shorts = shortNames(namesForShort(data, fullName, target));
    data.forEach((r, i) => {
        if (i >= newCount || String(r[target] ?? '').trim()) return;
        r[target] = shorts[i];
    });
}

/**
 * Udfør planen.
 *
 * Rækkefølgen er den samme som `history.restoreSession()` bruger, og den er
 * ikke tilfældig:
 *
 *   1. `pushUndo()` før elevlisten røres. Fravær og nye elever skal kunne
 *      tages tilbage med Ctrl+Z i ét greb. Rører planen ikke elevlisten,
 *      smides billedet væk igen (`dataChanged`).
 *   2. `pushRun()` før den første overskrivning. Ellers er dagens fordeling
 *      væk uden en vej tilbage, og det er netop den, man fortryder.
 *
 * @returns {boolean} true hvis planen blev udført
 */
export function applyPlan(plan) {
    if (!plan || !state.currentClass || !Array.isArray(state.currentClass.data)) return false;
    if (plan.blocking && plan.blocking.length > 0) return false;

    pushUndo();
    pushRun();
    // Noterne om sidste kørsels resultat handler ikke om grupperne herefter. Kun
    // stamgrupperne skiftes ud; matrixen står, og dens noter passer stadig
    // (forgetRunResults i setupNotices.js).
    forgetRunResults(['standard']);

    const data = state.currentClass.data;
    const displayColumn = state.displayColumn
        || (state.currentClass.columns && state.currentClass.columns[0])
        || '';

    const naming = newStudentNaming(state.currentClass.columns, data, displayColumn);

    // 1. Nye elever. Samlet unshift, så de står i lærerens rækkefølge øverst
    // og ikke bagvendt, som ét unshift pr. elev ville give.
    const created = new Map();   // navn → række
    const newRows = [];
    plan.groups.forEach(g => {
        g.members.forEach(m => {
            if (!m.addName || created.has(m.addName)) return;
            const row = {};
            (state.currentClass.columns || []).forEach(c => { row[c] = ''; });
            Object.assign(row, newStudentCells(m.addName, naming, displayColumn));
            created.set(m.addName, row);
            newRows.push(row);
        });
    });
    if (newRows.length > 0) {
        data.unshift(...newRows);
        ensureRowIds(data);
        fillNewShortNames(naming, data, newRows.length);
    }

    // 2. Grupperne
    const groups = plan.groups.map(g => ({
        name: g.name,
        members: g.members
            .map(m => m.rowId || String(created.get(m.addName)?.[ROW_ID] ?? ''))
            .filter(Boolean),
        locked: false,
        topic: g.topic || null
    }));

    state.storedStandardGroups = groups;

    // 3. Emnerne. Kun de emner, læreren selv har skrevet som emner ("Gruppe 1 - Klima").
    // En kolonne med rene kategorier ("Høj"/"Middel"/"Lav") giver gruppen sin
    // mærkat på kortet, men må ikke blive til klassens emner: emnelisten
    // runder gruppeantallet til et multiplum af antal emner ved hver senere
    // generering, og det ville overraske efter en gendannelse, der kun
    // flyttede elever.
    const restoredTopics = [...new Set(
        plan.groups
            .filter(g => g.explicitTopic)
            .map(g => g.topic && String(g.topic).trim())
            .filter(Boolean)
    )];
    if (restoredTopics.length > 0) {
        // Uden hensyn til store/små bogstaver (topicKey). Ellers bliver
        // "Klima" og "klima" to emner, og gruppeantallet rundes til et
        // multiplum af et kunstigt højt emneantal. Fletningen husker også de
        // emner, den lige har lagt til: "Gruppe 1 - Klima" og "Gruppe 2 -
        // klima" er ét emne, som forhåndsvisningen (newTopics i buildPlan)
        // også siger.
        state.currentClass.topics = mergeClassTopics(state.currentClass.topics, restoredTopics);
    }

    // Gruppens emne får klassens stavemåde. Emnevælgeren på kortet er en
    // <select> med klassens emner som valgmuligheder, og den matcher præcist:
    // står der "klima" på gruppen og "Klima" i emnelisten, er mærkatet tomt.
    // Det sker, når klassen i forvejen har emnet med en anden skrivemåde, og
    // når to grupper på listen staver det forskelligt (fletningen ovenfor
    // beholder kun den første).
    const classTopics = Array.isArray(state.currentClass.topics) ? state.currentClass.topics : [];
    groups.forEach(g => {
        if (g.topic) g.topic = classTopicSpelling(classTopics, g.topic);
    });

    // Emnekortet i lageret skal stemme med gruppeobjekterne og med
    // emnelisten ovenfor (uden den rydder næste generering emnekortet, fordi
    // klassen ingen emner har). Én skrivning: kortet er én nøgle, og en
    // halvskreven gendannelse er værre end en, der ikke skete.
    // Kan kortet ikke skrives, står det forrige kort tilbage med de samme
    // gruppenavne. Så får grupperne det, der står i lageret, ellers ville
    // skærmen vise ét emne og matrix-runden, eksporten og en senere gemt
    // session et andet (topicSettle.js).
    const topicResult = saveTopicsOrSettle('S_', groups);

    // 4. Fraværet. Ét felt, to indgange. Her sættes begge veje på én gang,
    // og det er derfor forhåndsvisningen nævner eleverne ved navn først.
    let absentCount = 0;
    // Ændrede planen noget i elevlisten (nye elever eller fravær)? Fortryd
    // (Ctrl+Z) tager kun elevlisten tilbage, ikke grupperne; dem tager
    // kørselsmenuen (pushRun ovenfor). Står elevlisten uændret, smides
    // billedet fra pushUndo væk nedenfor. Ellers fortrød næste Ctrl+Z
    // ingenting, og Gentag var tømt (559. gennemsyn, som 557.).
    let dataChanged = newRows.length > 0;
    if (plan.markAbsent) {
        const placed = new Set();
        groups.forEach(g => g.members.forEach(id => placed.add(id)));
        // Placeret, men med "(fraværende)" på listen. Se willStayAbsent.
        // Nye elever står der ikke (de havde intet id, da planen blev lagt),
        // så deres markering hentes fra planens medlemmer.
        const listedAbsent = new Set(plan.willStayAbsent || []);
        plan.groups.forEach(g => g.members.forEach(m => {
            if (m.absent && m.addName) {
                const id = String(created.get(m.addName)?.[ROW_ID] ?? '');
                if (id) listedAbsent.add(id);
            }
        }));
        data.forEach(r => {
            const id = String(r?.[ROW_ID] ?? '').trim();
            if (!id) return;
            const shouldBeAbsent = !placed.has(id) || listedAbsent.has(id);
            if (shouldBeAbsent && !r._excluded) absentCount++;
            if (!!r._excluded !== shouldBeAbsent) dataChanged = true;
            r._excluded = shouldBeAbsent;
        });
    }
    if (!dataChanged) discardLastUndo();

    // 5. Matrixen er dannet ud fra andre stamgrupper og må ikke blive stående
    // og lyve. Stale-flaget holder den ude af udskrift, Excel og "Vis for
    // klassen", og matrix-runden siger, at den skal dannes igen (matrixStaleHint).
    state.matrixGroupsStale = true;
    state.matrixSourceFingerprint = null;
    // Og en låst matrixgruppe passer ikke til de gendannede stamgrupper
    // (Kenneth 7/12 2026, se unlockMatrixGroups i matrix.js).
    const unlockedNote = unlockedMatrixText(unlockMatrixGroups(state.storedMatrixGroups), { later: true });

    const saved = storage.saveGroupsToStorage({ quiet: true });
    const classSaved = autoSave();
    markClean();

    state.activeView = 'standard';
    state.classViewTab = 'groups';

    if (saved === false) {
        storage.notifyGroupsNotSaved(
            'Grupperne står på skærmen, men lagerpladsen er fuld, så de er ikke gemt. '
            + 'Slet en gammel session for at frigøre plads.'
        );
    } else if (topicResult === 'stale') {
        window.notifyError?.(
            'Grupperne er gendannet, men deres emner kunne ikke gemmes, for lagerpladsen '
            + 'er fuld. Grupperne står med emnerne fra før. Slet en gammel session '
            + 'for at frigøre plads, og gendan grupperne igen.'
        );
    } else if (topicResult === 'cleared' && plan.groups.some(g => g.topic)) {
        window.notifyError?.(
            'Grupperne er gendannet, men deres emner kunne ikke gemmes. Lagerpladsen '
            + 'er fuld, så grupperne står uden emne. Slet en gammel session for at '
            + 'frigøre plads, og gendan grupperne igen.'
        );
    } else {
        const parts = [`${groups.length} ${groups.length === 1 ? 'gruppe' : 'grupper'} gendannet`];
        if (newRows.length > 0) {
            parts.push(`${newRows.length} ${newRows.length === 1 ? 'ny elev' : 'nye elever'} tilføjet`);
        }
        if (absentCount > 0) {
            parts.push(`${absentCount} markeret fraværende`);
        }
        // Den grønne kvittering venter på klassens gem. Nye elever, fravær og
        // emnelisten står i klassen, og den er den største nøgle: grupperne
        // kunne gemmes, mens klassen blev afvist. Så stod den grønne
        // kvittering under den røde besked om fuldt lager (som Erstat
        // elevlisten før 518. gennemsyn), og efter en genindlæsning manglede
        // de nye elever og fraværet (520. gennemsyn). Den røde besked er
        // allerede vist af gemmet, og retryFailedSave gemmer klassen, når
        // læreren gør plads. En anden fejl (fx klassen er slettet i en anden
        // fane) har sin egen besked fra gemmet.
        Promise.resolve(classSaved).then(res => {
            if (res && res.error) return;
            window.notifySuccess?.(parts.join(', ') + '.');
        });
    }
    if (unlockedNote) window.notifyInfo?.(unlockedNote);

    return true;
}
