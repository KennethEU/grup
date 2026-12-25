// engineInput.js: det, der sendes til gruppemotoren, og tråden det sendes til.
// klassen, reglerne og indstillingerne bygget om til kontraktens format
// (docs/grupper-js-motor-kontrakt.md).

import { state } from './state.js';
import * as storage from './storage.js';
import { togetherComponents } from './together.js';
import { ruleDisplayOrder } from './recipe.js';
import { ROW_ID, memberIdStr } from './students.js';
import { RULE_TYPES } from './ruleTypes.js';
import { nfc, ownCell, valueKey } from './cells.js';
import { groupDisplayName } from './groups.js';
import { homeGroupAbsentCounts } from './matrix.js';
import { topicKey, findTopicIndex } from './topics.js';
import { rankingAffectsColumn, rankSteps, scaleNotesFor, outsideScaleOf } from './columnOrders.js';

export const CONTRACT_VERSION = 3;

/**
 * Budgettet: 10 sekunder til og med 100 elever, 30 over (kontrakten). Uden
 * frø er `maxAttempts` et mindste antal forsøg (kontraktens afsnit 9.2).
 * Motoren fortsætter, til den ikke bliver bedre, eller tiden er gået. Læreren
 * kan se fremgangen og stoppe, når hun er tilfreds.
 */
export function appBudget(studentCount) {
    return {
        maxSeconds: studentCount > 100 ? 30 : 10,
        maxAttempts: 20,
        minAttempts: studentCount <= 60 ? 3 : 2,
    };
}

/** Gruppenummeret i et internt navn ("Group 3" → 3), eller null. */
const GROUP_NUMBER = /(?:Group|Gruppe)\s+(\d+)/i;

export function groupNumberOf(name) {
    const m = String(name ?? '').match(GROUP_NUMBER);
    return m ? parseInt(m[1], 10) : null;
}

/** Reglerne, der har valgte værdier (kun de to Adskil). */
const VALUE_RULES = [RULE_TYPES.SEPARATE, RULE_TYPES.STRICT_SEPARATE];

/** Reglerne, en tekstkolonnes rækkefølge (columnOrders) gælder for. */
const ORDERED_RULES = [RULE_TYPES.BALANCE, RULE_TYPES.MINIMIZEDIFF, RULE_TYPES.GROUP_SORT];

const asText = (v) => (v === undefined || v === null) ? '' : nfc(String(v));

/**
 * Hvilke elever motoren får som "frie" (dem, den skal placere): hverken
 * fraværende eller låst fast i en gruppe i visningen. Kontrakten: de
 * fraværende findes ingen steder i input, og af de låste sendes kun de
 * forskellige værdier i talreglernes kolonner (lockedCells).
 *
 * Eksporteret, så opskriftens advarsel om en tal-regel på tekst
 * (numericRuleOnTextHint i hints.js) ser på præcis de elever, motoren ser.
 * Ellers kunne de to være uenige om, hvorvidt kolonnen har tal.
 */
export function engineRowSplit(rows, viewGroups) {
    const idOf = (row) => String(row[ROW_ID] ?? '').trim();
    const present = (rows || []).filter(r => !r._excluded);
    const locked = (viewGroups || []).filter(g => g && g.locked);
    const lockedIds = new Set();
    locked.forEach(g => (g.members || []).forEach(m => { const id = memberIdStr(m); if (id) lockedIds.add(id); }));
    const free = present.filter(r => !lockedIds.has(idOf(r)));
    return { present, locked, lockedIds, free };
}

/**
 * Byg kontraktens input (afsnit 2) ud fra lærerens klasse.
 *
 * Ren funktion: alt kommer ind som argumenter, så den kan testes uden
 * browser. Svarer `null`, når appen slet ikke skal kalde motoren (ingen
 * elever, alle låst, antal grupper ≤ låste, matrix uden stamgrupper). Så
 * siger tryEngine selv hvorfor (nothingToSendText).
 *
 * @param {object} o
 * @param {object} o.cls             klassen (data, rules, matrixRules, settings, …)
 * @param {boolean} o.isMatrix
 * @param {string} o.groupMode       'size' | 'number' (stamvisningens valg)
 * @param {object|null} o.overrideSettings  { mode, target, mod, matrixStrategy, matrixRepresentationType }
 * @param {string[]} o.skipTogether  "Dan uden aftalen": elever i aftaler, der springes over
 * @param {Array} o.viewGroups       grupperne i visningen nu (de låste læses herfra)
 * @param {Array} o.homeGroups       stamgrupperne (kilden til matrix)
 * @param {Function} o.topicFor      opslag af en stamgruppes gemte emne på navn
 */
export function buildEngineInput({ cls, isMatrix, groupMode, overrideSettings = null, skipTogether = [], viewGroups = [], homeGroups = [], topicFor = () => null }) {
    if (!cls || !Array.isArray(cls.data)) return null;
    const idOf = (row) => String(row[ROW_ID] ?? '').trim();

    const { present, locked, lockedIds, free } = engineRowSplit(cls.data, viewGroups);
    const presentIds = new Set(present.map(idOf));
    const presentMembers = (members) => (members || []).map(memberIdStr).filter(id => id && presentIds.has(id));
    if (free.length === 0) return null;

    // Reglerne i den rækkefølge, opskriften viser dem: i
    // trin efter type (Adskil altid, Vejer tungt, Mål, Saml), og inden for
    // et trin som i listen (ruleDisplayOrder i recipe.js). Så får motoren
    // præcis det, læreren ser. Kun regler med en kolonne.
    const shownRules = ruleDisplayOrder((isMatrix ? cls.matrixRules : cls.rules) || []);
    const rules = [];
    const sources = [];   // for hver regel i input: dens plads i klassens liste
    for (const { rule: r, index: sourceIndex } of shownRules) {
        const column = r && (r.column || r.attribute);
        if (!column) continue;
        const type = r.type || r.name;
        // Opdel i matrix: opskriften tilbyder den ikke (MATRIX_EXCLUDED_RULES),
        // men en ældre gemt matrixregel kan stadig have den. Kontrakten
        // (afsnit 9.1) lover, at appen aldrig sender den.
        if (isMatrix && type === RULE_TYPES.AGGREGATE) continue;
        const rule = { type, column };
        if (VALUE_RULES.includes(type)) {
            const raw = Array.isArray(r.values) ? r.values : (r.value ? [r.value] : []);
            let values = raw.map(v => asText(v).trim()).filter(Boolean);
            // En værdi, som kun låste elever har, gør ingenting. Den fjernes
            // her, og står ingen tilbage, sendes reglen ikke.
            //
            // Sammenlignes på valueKey, som motoren selv gør (normalizeText),
            // så "Dreng" hos en låst elev og "dreng" hos de frie er samme værdi.
            const inFree = new Set(free.map(s => valueKey(ownCell(s, column))));
            const inLocked = new Set(present.filter(s => lockedIds.has(idOf(s))).map(s => valueKey(ownCell(s, column))));
            values = values.filter(v => inFree.has(valueKey(v)) || !inLocked.has(valueKey(v)));
            if (!values.length) continue;
            rule.values = values;
        }
        rules.push(rule);
        sources.push(sourceIndex);
    }

    // Kun de kolonner, en regel bruger. Ingen navne, intet andet.
    const columns = [...new Set(rules.map(r => r.column))];
    const students = free.map(row => {
        const out = { [ROW_ID]: idOf(row) };
        // ownCell, ikke row[c]: en manglende celle i en kolonne kaldt
        // "constructor" ville ellers sende teksten på en indbygget funktion
        // som elevens værdi (se ownCell i cells.js). Det her er den eneste
        // vej ind i motoren, så værnet står her, selv om klassen fyldes ud,
        // når den åbnes (fillMissingCells).
        for (const c of columns) out[c] = asText(ownCell(row, c));
        return out;
    });

    // De låste elevers forskellige celler i talreglernes kolonner (586.,
    // Kenneths ja 22/12 2026). Motoren regner spændet (laveste til højeste) af
    // dem og de frie, så en låst gruppe ikke gør Ensartede og Balancér
    // strengere. Kun værdierne, ikke hvem der har dem. Uden låste elever og
    // talregler sendes feltet ikke, så input og aftryk er som før.
    const lockedCells = {};
    const lockedRows = present.filter(row => lockedIds.has(idOf(row)));
    for (const r of rules) {
        if (!lockedRows.length || !ORDERED_RULES.includes(r.type)) continue;
        lockedCells[r.column] = [...new Set(lockedRows.map(row => asText(ownCell(row, r.column))))];
    }

    const columnOrders = {};
    for (const r of rules) {
        if (!ORDERED_RULES.includes(r.type)) continue;
        const order = cls.columnOrders && cls.columnOrders[r.column];
        // Kun en rækkefølge, der rammer noget (mindst to trin, og mindst én
        // elev med en værdi fra den). Er klasselisten skiftet ud med en, der
        // bruger andre ord, eller er kolonnen nu tal, står den gamle
        // rækkefølge der stadig. Sendt alligevel ville motoren regne hver elev
        // for "uden for rækkefølgen", og en Balancér på en talkolonne ville
        // ikke gøre noget. Samme prøve som advarslen i hints.js og kolonnevalget i
        // recipe.js (columnFitness), så de tre altid er enige.
        // Trinene, ikke listen som den står: motoren giver rangen efter pladsen,
        // så en dublet ville give et hul i skalaen (rankSteps i columnOrders.js).
        if (rankingAffectsColumn(cls.data, r.column, order)) columnOrders[r.column] = rankSteps(order).map(asText);
    }
    // Værdier, læreren har sat uden for skalaen (Ranger, 430. gennemsyn). De
    // står ikke i rækkefølgen, så motoren regner dem som en tom celle og
    // siger det i en note (unranked-values). Den note er et valg, ikke en
    // fejl, og vises ikke (coveredByRecipeHint i engineAnswer.js).
    const outside = Object.create(null);
    for (const col of Object.keys(columnOrders)) {
        const keys = new Set(scaleNotesFor(cls, col).outside.map(valueKey));
        if (keys.size) outside[col] = keys;
    }

    // Aftalerne. Skal sammen sendes som samlede blokke; en blok, der kun har
    // låste elever, er allerede opfyldt og sendes ikke. Låste elever i en
    // blok bliver stående, så motoren kan sige "på tværs af en låst gruppe".
    const skip = new Set((skipTogether || []).map(id => String(id).trim()));
    const together = isMatrix ? [] : togetherComponents(cls.togetherGroups || [], present)
        .filter(ids => !ids.some(id => skip.has(id)))
        .filter(ids => ids.some(id => !lockedIds.has(id)));
    const freeIds = new Set(students.map(s => s[ROW_ID]));
    // Hver elev én gang, som i `judged` nedenfor. Står samme elev to gange i
    // en undgåelse (fx fra en håndrettet backup), er det ikke to elever.
    const avoid = (cls.separations || [])
        .map(sep => [...new Set((sep.ids || []).map(id => String(id).trim()).filter(id => freeIds.has(id)))])
        .filter(ids => ids.length >= 2);
    // Gerne med én af: ids[0] er hovedpersonen, resten er makkerne. Kun elever,
    // der er til stede og ikke låst fast. Er hovedpersonen væk, eller er der
    // ingen makker tilbage, sendes aftalen ikke. Gælder også i matrix, hvor
    // motoren lægger den under blandingen af stamgrupperne (2/12 2026).
    const prefer = (cls.preferGroups || [])
        .map(agreement => (agreement?.ids || []).map(id => String(id).trim()))
        .filter(ids => freeIds.has(ids[0]))
        .map(([main, ...partners]) => [main, ...new Set(partners.filter(id => id !== main && freeIds.has(id)))])
        .filter(ids => ids.length >= 2);

    // Alle aftaler, som opskriftens mærke skal måle på de færdige grupper
    // (ruleMarks.js), også dem, motoren ikke fik, fordi eleverne står i en
    // låst gruppe. Ellers sagde opskriften "alle holdt", mens kortet viste en
    // brudt undgåelse i den låste gruppe (kritisk gennemgang 15/12, F13).
    // Samme regler for fravær som ovenfor: en aftale uden nogen at bedømme
    // (hovedpersonen væk, ingen makker til stede) tælles ikke.
    const judged = {
        avoid: (cls.separations || [])
            .map(sep => [...new Set((sep.ids || []).map(id => String(id).trim()).filter(id => presentIds.has(id)))])
            .filter(ids => ids.length >= 2),
        prefer: (cls.preferGroups || [])
            .map(agreement => (agreement?.ids || []).map(id => String(id).trim()))
            .filter(ids => presentIds.has(ids[0]))
            .map(([main, ...partners]) => [main, ...new Set(partners.filter(id => id !== main && presentIds.has(id)))])
            .filter(ids => ids.length >= 2),
        // Også en Skal sammen, læreren har tilsidesat med "Dan grupper uden
        // aftalen": den gælder stadig, og står eleverne i hver sin gruppe, er
        // den brudt. Før sagde opskriften "alle holdt" ved siden af den røde
        // "Skal sammen er brudt" (491. gennemsyn, 18/12 2026).
        together: isMatrix ? [] : togetherComponents(cls.togetherGroups || [], present),
    };

    // Nummeret, læreren ser. En låst gruppe uden nummer i navnet (bør ikke
    // ske) får et højt, ledigt nummer, så den ikke tager et af de nye.
    //
    // Emnet på en låst gruppe sendes, som det står på klassens liste. Motoren
    // sammenligner tegn for tegn, så en låst gruppe med "eu", når listen siger
    // "EU", ellers regnes for at stå uden gyldigt emne og får et nyt. I resten
    // af appen er de to det samme emne (findTopicIndex).
    const classTopics = isMatrix ? [] : (cls.topics || []).map(t => asText(t).trim()).filter(Boolean);
    const listedTopic = (topic) => {
        const at = findTopicIndex(classTopics, topic);
        return at === -1 ? topic : classTopics[at];
    };
    let spare = 1000;
    // En låst gruppe uden et emne fra listen får emnet fra Opdel, som de nye
    // grupper (592., Kenneths ja 25/12 2026). Motoren kender ikke de låstes
    // celler, så den får gruppens fælles værdi pr. Opdel-regel: null, når de
    // tilstedeværende ikke er ens. Uden Opdel eller emner sendes feltet ikke.
    const splitColumns = rules.filter(r => r.type === RULE_TYPES.AGGREGATE).map(r => r.column);
    const rowById = new Map(present.map(row => [idOf(row), row]));
    const commonValue = (ids, column) => {
        const cells = ids.map(id => asText(ownCell(rowById.get(id), column)));
        const same = cells.length > 0 && cells.every(c => valueKey(c) === valueKey(cells[0]));
        return same && valueKey(cells[0]) ? cells[0] : null;
    };
    const lockedGroups = locked.map(g => {
        const number = groupNumberOf(g.name) ?? spare++;
        const members = presentMembers(g.members);
        const group = {
            id: String(g.name),
            number,
            name: groupDisplayName(g.name),
            members,
            topic: (!isMatrix && g.topic && String(g.topic).trim()) ? listedTopic(String(g.topic).trim()) : null,
        };
        if (classTopics.length && splitColumns.length && !classTopics.includes(group.topic)) {
            group.splitValues = splitColumns.map(column => commonValue(members, column));
        }
        return group;
    });

    // Størrelsen, som læreren har sat den.
    const settings = (isMatrix ? cls.matrixSettings : cls.settings) || {};
    const target = overrideSettings ? overrideSettings.target : settings.groupTarget;
    const mod = overrideSettings ? overrideSettings.mod : settings.groupMod;
    const mode = overrideSettings?.mode || groupMode;
    let strategy = isMatrix ? (overrideSettings?.matrixStrategy || settings.matrixStrategy || 'full_strict') : null;
    if (strategy === 'full' || strategy === 'full_flex') strategy = 'full_strict';

    let size;
    if (isMatrix && strategy === 'full_strict') {
        size = { mode: 'full' };
    } else if ((!isMatrix && mode === 'number') || (isMatrix && strategy === 'count')) {
        const count = parseInt(target || 0, 10);
        if (!(count > locked.length)) return null;   // appen siger selv fra
        size = { mode: 'count', count };
    } else {
        // Et mål under 1 (kun muligt fra en gammel eller importeret
        // indstilling, opskriften tillader det ikke) sendes, som det er.
        // Motoren svarer "invalid-input", og læreren får dens besked om, hvad
        // der skal rettes. Kun et tomt eller ulæseligt felt bliver til 3.
        const perGroup = parseInt(target, 10);
        size = { mode: 'perGroup', target: Number.isNaN(perGroup) ? 3 : perGroup, adjust: mod === '-' ? 'minus' : 'plus' };
    }

    let matrix = null;
    if (isMatrix) {
        if (!homeGroups || homeGroups.length === 0) return null;
        const repType = overrideSettings?.matrixRepresentationType || settings.matrixRepresentationType || 'topic';
        // Stamgruppens id er det navn, læreren ser ("Gruppe 2"), ikke det
        // interne ("Group 2"): motoren skriver id'et i sine beskeder ("Kilderne
        // "Gruppe 2", "Gruppe 3" … har kun 5 elever"), og appen læser det aldrig
        // tilbage. Giver to grupper samme visningsnavn, bruges de interne.
        const shown = homeGroups.map(g => groupDisplayName(g.name));
        const unique = new Set(shown).size === shown.length;
        // Samme emne med forskellig stavemåde ("EU" på ét kort, "eu" på et
        // andet) er ét emne i hele appen (eqTopic, matrixSourceById), men
        // motoren sammenligner tegn for tegn og ville se to kilder. Så gav
        // "Én fra hvert emne" halvt så mange matrixgrupper, som opskriften
        // lovede. Derfor sendes den første stavemåde for dem alle.
        const spelling = new Map();
        const oneSpelling = (topic) => {
            const key = topicKey(topic);
            if (!spelling.has(key)) spelling.set(key, topic);
            return spelling.get(key);
        };
        // Dagens fraværende pr. stamgruppe (forslag 255): de tæller med i
        // stamgruppens fulde størrelse, så én fraværende ikke giver en
        // matrixgruppe mindre. `absent` sendes kun, når den er over 0, så
        // inputtet (og dets aftryk) uden fravær er præcis som før.
        const excludedIds = new Set(cls.data.filter(r => r._excluded).map(idOf).filter(Boolean));
        const absent = homeGroupAbsentCounts(homeGroups, excludedIds);
        matrix = {
            source: repType === 'group' ? 'homeGroup' : 'topic',
            homeGroups: homeGroups.map((g, i) => {
                const stored = topicFor(g.name);
                const topic = (stored && stored.trim()) ? stored.trim()
                    : (g.topic && String(g.topic).trim()) ? String(g.topic).trim() : null;
                const home = { id: unique ? shown[i] : String(g.name), members: presentMembers(g.members), topic: topic === null ? null : oneSpelling(topic) };
                if (absent[i] > 0) home.absent = absent[i];
                return home;
            }),
        };
    }

    const input = {
        contractVersion: CONTRACT_VERSION,
        view: isMatrix ? 'matrix' : 'home',
        students,
        rules,
        columnOrders,
        // prefer kun, når der er en aftale: så er inputtet (og dets aftryk)
        // for en klasse uden aftalen præcis som før.
        agreements: prefer.length ? { together, avoid, prefer } : { together, avoid },
        lockedGroups,
        ...(Object.keys(lockedCells).length ? { lockedCells } : {}),
        size,
        topics: classTopics,
        matrix,
        budget: appBudget(students.length),
        seed: null,
    };
    ruleSources.set(input, sources);
    judgedAgreements.set(input, judged);
    outsideScaleOf.set(input, outside);
    return input;
}

/**
 * Klassens aftaler, som opskriftens mærke måler på de færdige grupper
 * (input → { avoid, prefer, together }, se ruleMarks.js). Holdes uden for
 * input som ruleSources, så motoren kun får kontraktens felter.
 */
export const judgedAgreements = new WeakMap();

/**
 * Hvilken af klassens regler hver regel i input kom fra (input → liste af
 * pladser i `rules`/`matrixRules`). Input sendes sorteret efter trin og uden
 * regler, der ikke gør noget, så motorens regelnummer er ikke klassens.
 * Holdes uden for input, så motoren kun får kontraktens felter.
 */
export const ruleSources = new WeakMap();

// ─── check(): beskederne før kørslen ────────────────────────────────────────

/**
 * Motorens input bygget af det, der står i appen lige nu. Ét sted, så check(),
 * mærkerne (runStatusFor) og selve kørslen altid bygger det ens.
 */
export function engineInputNow(isMatrix, { overrideSettings = null, skipTogether = [] } = {}) {
    return buildEngineInput({
        cls: state.currentClass,
        isMatrix,
        groupMode: state.groupMode,
        overrideSettings,
        skipTogether,
        viewGroups: (isMatrix ? state.storedMatrixGroups : state.storedStandardGroups) || [],
        homeGroups: state.storedStandardGroups || [],
        topicFor: (name) => storage.getTopic(name, 'S_'),
    });
}

/** Det input, appen ville sende lige nu (eller null). */
export function currentEngineInput(isMatrix, skipTogether = []) {
    if (!state.currentClass) return null;
    try {
        return engineInputNow(isMatrix, { skipTogether });
    } catch (e) {
        return null;
    }
}

export function defaultWorker() {
    return new Worker(new URL('./engine-worker.js', import.meta.url), { type: 'module' });
}

/** En ny tråd med motoren, til prøvekørslen (trialRun.js), som har sin egen. */
export const makeEngineWorker = defaultWorker;
