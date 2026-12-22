// matrix.js: matrixgrupperne, hvor de kommer fra, og om de stadig passer.
import { memberIdStr } from './students.js';
import { topicKey } from './topics.js';
import { groupDisplayName } from './groups.js';

/**
 * Hvilken stamgruppe kom hver elev i matrixen fra? Det er det, matrixen er
 * dannet ud fra, gemt som tekst (JSON af [id, oprindelse]-par, sorteret).
 *
 * Oprindelsen er stamgruppens navn OG emne: med "Én fra hvert emne" er emnet
 * kilden, med "Én fra hver gruppe" kun navnet. Valget (`repType`) gemmes med,
 * for læreren kan ændre det i opskriften bagefter. Kun elever, der står i en
 * MATRIXgruppe, er med. Det er dem, matrixen kan passe eller ikke passe til.
 *
 * Ikke hele stamgruppernes medlemslister: så ville tre ting, der ikke gør
 * matrixen skæv, give advarslen "Stamgrupperne er ændret" og en knap, der
 * danner matrixen forfra (og kaster lærerens rettelser væk):
 *   - en elev meldt fraværende med papirkurven (excludeMember tager eleven ud
 *     af BÅDE stamgruppen og matrixgruppen, så matrixen passer stadig)
 *   - en elev trukket op eller ned i sit eget stamkort
 *   - en tilbagevendende elev sat tilbage i sin egen stamgruppe
 *
 * @param {string} [repType] 'group' eller 'topic' (matrixRepresentationType)
 * @returns {string} aldrig tom, så `null` stadig kan betyde "ved ikke, hvor
 *                   matrixen kom fra"
 */
export function matrixOrigins(standardGroups, matrixGroups, repType = 'topic') {
    const origin = new Map();
    for (const g of standardGroups || []) {
        if (!g) continue;
        // topicKey: "eu" rettet til "EU" er samme emne, også for motoren.
        const where = originText(g.name, repType === 'group' ? '' : topicKey(g.topic || ''));
        for (const m of g.members || []) {
            const id = memberIdStr(m);
            // Første stamgruppe vinder, som i homeGroupOriginById.
            if (id && !origin.has(id)) origin.set(id, where);
        }
    }
    const ids = new Set();
    for (const g of matrixGroups || []) {
        for (const m of (g && g.members) || []) {
            const id = memberIdStr(m);
            if (id) ids.add(id);
        }
    }
    return JSON.stringify({ rep: repType, from: [...ids].sort().map(id => [id, origin.get(id) ?? '']) });
}

// Stamgruppen og emnet i én tekst, og tilbage igen.
const originText = (name, topic) => JSON.stringify([String(name ?? ''), topic]);
const originParts = (where) => (where ? JSON.parse(where) : ['', '']);

/** Læs et aftryk. null, hvis det ikke kan læses. */
function readOrigins(snapshot) {
    try {
        const { rep, from } = JSON.parse(snapshot);
        return { rep, from: new Map(from) };
    } catch {
        return null;
    }
}

/** Kilde (emnet, eller stamgruppens navn uden emne) → de stamgrupper, der har den. */
function sourceOwners(from) {
    const owners = new Map();
    for (const where of from.values()) {
        if (!where) continue;
        const [name, topic] = originParts(where);
        const source = topic || topicKey(name);
        if (!owners.has(source)) owners.set(source, new Set());
        owners.get(source).add(name);
    }
    return owners;
}

/**
 * Er matrixen skæv i forhold til stamgrupperne nu?
 *
 * Kun elever, der står i matrixen NU og stod der, da den blev dannet, tæller:
 * har én af dem en anden stamgruppe, er matrixen skæv. Et nyt emne på en
 * stamgruppe gør den kun skæv, når det flytter en kilde: to grupper får samme
 * emne, bytter emne, eller to med samme emne får hver sit. Får en stamgruppe
 * et emne, ingen andre har, er der stadig én fra hver. Før kom advarslen med
 * knappen "Dan matrixen igen", så snart læreren skrev et emne på et stamkort,
 * og knappen kastede rettelserne væk (gennemgang 22/12 2026). En elev, der er taget ud af matrixen (fraværende), som er
 * kommet ind bagefter (efternøler i matrix-visningen, som placement.js
 * allerede holder fra sin stamgruppes kilde), eller som ikke står i nogen
 * stamgruppe nu (meldt væk med papirkurven og sat tilbage i matrixen), tæller
 * ikke.
 *
 * @param {string|null} snapshot  matrixOrigins() fra dengang matrixen blev dannet
 * @returns {string|null} en nøgle for den skævhed, der er nu (ny skævhed →
 *                        ny nøgle, så et lukket hint kan komme igen), eller
 *                        null når matrixen passer, eller vi ikke ved det
 */
export function matrixOriginDrift(snapshot, standardGroups, matrixGroups) {
    if (!snapshot) return null;
    const saved = readOrigins(snapshot);
    // Et aftryk, vi ikke kan læse, ved vi intet om, så vi tier.
    if (!saved) return null;
    const then = saved.from;
    const current = readOrigins(matrixOrigins(standardGroups, matrixGroups, saved.rep)).from;
    const now = [...current];
    const ownersThen = sourceOwners(then);
    const ownersNow = sourceOwners(current);
    // Samme stamgruppe med et nyt emne: har kun den kilden, både før og nu?
    const onlyRenamed = (before, after) => {
        const [nameBefore, topicBefore] = originParts(before);
        const [name, topic] = originParts(after);
        if (name !== nameBefore) return false;
        const source = topic || topicKey(name);
        const others = [...(ownersThen.get(source) || [])].filter(n => n !== name);
        return ownersNow.get(source).size === 1 && !others.length
            && ownersThen.get(topicBefore || topicKey(name)).size === 1;
    };
    // `where === ''`: eleven står ikke i nogen stamgruppe nu, typisk meldt
    // væk med papirkurven (ude af begge sæt) og sat tilbage som efternøler i
    // matrix-visningen. Så har eleven ingen stamgruppe at være skæv i forhold
    // til; samme tanke som "en fraværende tæller ikke".
    const drifted = now.filter(([id, where]) => where !== '' && then.has(id) && then.get(id) !== where
        && !(then.get(id) !== '' && onlyRenamed(then.get(id), where)));
    return drifted.length ? drifted.map(([id, where]) => `${id}=${originParts(where).join(':')}`).join('|') : null;
}

/**
 * Hvor kommer hver elev FRA, når matrixgrupperne dannes?
 *
 * Matrixens hele pointe er én elev fra hver kilde i hver nye gruppe. Kilden er
 * enten stamgruppens navn ("Grp") eller dens emne ("Emner"), og motoren får
 * mærket ned som en skjult kolonne `__MatrixSource__` med en hård Fordel-regel.
 *
 * Funktionen bor HER og ikke i generation.js, fordi to steder skal bruge
 * præcis det samme svar: gruppedannelsen, og placeringen af en efternøler
 * (placement.js). Regnede de to hver sit mærke ud, ville en efternøler blive
 * spredt efter en kilde-inddeling, der ikke var den, grupperne blev dannet på.
 *
 * @param sourceGroups  stamgrupperne (kilden er ALTID stamgrupperne)
 * @param repType       'group' (navnet) eller 'topic' (emnet, med navnet som
 *                      reserve)
 * @param topicFor      opslag af et gemt emne på gruppenavn; må mangle
 * @returns Map fra elev-id (trimmet streng) til kilde-mærke (småt)
 */
export function matrixSourceById(sourceGroups, repType = 'topic', topicFor = null) {
    const out = new Map();
    // Elever meldt fraværende med papirkurven står ikke i stamgruppen, men
    // gruppen husker dem (absentIds, forslag 255). Kommer en af dem senere,
    // skal efternøleren placeres efter sin egen stamgruppe. Står eleven i en
    // stamgruppe nu, vinder den.
    const remembered = [];
    for (const g of (sourceGroups || [])) {
        if (!g || !Array.isArray(g.members)) continue;
        let source;
        // topicKey (NFC, trimmet, små bogstaver): samme nøgle som motoren
        // bruger, når den sammenligner emner. Så er "Økonomi" med ø skrevet på
        // to måder samme kilde.
        if (repType === 'group') {
            source = topicKey(g.name);
        } else {
            const stored = topicFor ? topicFor(g.name) : null;
            const topic = (stored && stored.trim()) ? stored.trim()
                : (g.topic && String(g.topic).trim()) ? String(g.topic).trim()
                : String(g.name ?? '');
            source = topicKey(topic);
        }
        for (const m of g.members) {
            const id = memberIdStr(m);
            if (id) out.set(id, source);
        }
        if (Array.isArray(g.absentIds)) remembered.push([g.absentIds, source]);
    }
    for (const [ids, source] of remembered) {
        for (const raw of ids) {
            const id = memberIdStr(raw);
            if (id && !out.has(id)) out.set(id, source);
        }
    }
    return out;
}

/**
 * Hvilke LÅSTE matrixgrupper har to eller flere elever fra samme kilde?
 *
 * Motoren rører ikke en låst gruppe: den placerer kun de frie elever, og "én
 * fra hver" gælder kun dem. En låst matrixgruppe, der blev låst FØR
 * stamgrupperne blev dannet om, kan derfor stå med to elever fra samme NYE
 * stamgruppe efter "Dan matrixen igen". Matrixens aftryk (matrixOrigins)
 * regnes ud fra resultatet, som det står, så det opdager det ikke. Bruges af
 * landAnswer i engineRun.js til en note under "Sidste dannelse".
 *
 * @param lockedGroups  de låste matrixgrupper ({ name, members })
 * @param sourceById    elev-id → kilde (matrixSourceById)
 * @returns navnene (de interne, "Group 2") i den rækkefølge, de kom ind
 */
export function lockedMatrixDuplicates(lockedGroups, sourceById) {
    const out = [];
    for (const g of lockedGroups || []) {
        if (!g || !Array.isArray(g.members)) continue;
        const seen = new Set();
        let twice = false;
        for (const m of g.members) {
            const source = sourceById.get(memberIdStr(m));
            // En elev uden stamgruppe (fx sat ind i klasselisten senere) har
            // ingen kilde og kan ikke give en dublet.
            if (source === undefined) continue;
            if (seen.has(source)) { twice = true; break; }
            seen.add(source);
        }
        if (twice) out.push(g.name);
    }
    return out;
}

/**
 * Ophæv låsen på matrixgrupperne, fordi stamgrupperne er blevet nye.
 *
 * Kenneth 7/12 2026 (afløser hans "nej" fra 14/11): en matrixgruppe er sat
 * sammen ud fra de stamgrupper, der var, da den blev dannet. Er stamgrupperne
 * dannet om (eller gendannet), passer den låste matrixgruppe ikke længere, og
 * matrixen skal alligevel dannes forfra. Før blev den låste gruppe stående og
 * fik eleverne fra de GAMLE stamgrupper med over i den nye matrix.
 *
 * Kaldes ved de store ændringer (en ny stamrunde i engineRun.js og "Gendan
 * grupper" i restoreGroups.js) og, som værn, når en forældet matrix dannes
 * igen (generation.js: en matrix gemt før 7/12 eller hentet fra "Tidligere
 * kørsler" kan stadig være låst). Aldrig når grupperne hentes fra lageret:
 * så ville låsen forsvinde uden et ord. Små ændringer (en flytning, en
 * efternøler, fravær) rører ikke matrixen.
 *
 * Vejen tilbage er "Tidligere kørsler": kørslen fra før de nye stamgrupper
 * har den gamle matrix med låsen.
 *
 * @returns {string[]} navnene på de grupper, der var låst (tom: ingen)
 */
export function unlockMatrixGroups(matrixGroups) {
    const names = [];
    for (const g of matrixGroups || []) {
        if (g && g.locked) {
            g.locked = false;
            names.push(groupDisplayName(g.name));
        }
    }
    return names;
}

/**
 * Beskeden om de ophævede låse, eller null uden navne.
 * `later`: stamgrupperne er lige blevet nye, og matrixen dannes først, når
 * læreren går til Matrix-runde. Ellers dannes den nu.
 */
export function unlockedMatrixText(names, { later = false } = {}) {
    if (!names || !names.length) return null;
    const list = names.length === 1 ? names[0]
        : names.slice(0, -1).join(', ') + ' og ' + names[names.length - 1];
    return `Låsen på ${names.length === 1 ? 'matrixgruppen' : 'matrixgrupperne'} ${list} er ophævet, `
        + 'fordi stamgrupperne er nye. '
        + (later ? 'Matrixgrupperne dannes på ny, når du går til Matrix-runde. ' : '')
        + 'Vil du have de gamle matrixgrupper tilbage, ligger de under "Tidligere kørsler".';
}

/**
 * Aftrykket (matrixOrigins) udvidet med nogle få elever, der netop er sat i
 * matrixen (en efternøler, Kenneth 7/12 2026).
 *
 * Ikke et nyt aftryk af det hele: var matrixen allerede skæv i forhold til
 * stamgrupperne, ville et nyt aftryk skjule det, og beskeden "Stamgrupperne
 * er ændret" ville forsvinde. Her tilføjes kun de nye elevers oprindelse, og
 * resten står, som da matrixen blev dannet. Et aftryk, vi ikke har (null) eller
 * ikke kan læse, bliver, som det er.
 *
 * `onlyWithoutHome` (515.): kun elever, der stod i matrixen UDEN en
 * stamgruppe, da den blev dannet, og som nu har fået en (en ny elev, der
 * kom med i matrixen og bagefter fik sin stamgruppe). En elev, der havde en
 * stamgruppe og nu har en anden, er en ægte ændring og bliver stående.
 */
export function extendMatrixOrigins(snapshot, standardGroups, matrixGroups, ids, { onlyWithoutHome = false } = {}) {
    if (!snapshot || !ids || !ids.length) return snapshot;
    const saved = readOrigins(snapshot);
    if (!saved) return snapshot;
    const then = saved.from;
    const now = readOrigins(matrixOrigins(standardGroups, matrixGroups, saved.rep)).from;
    for (const raw of ids) {
        const id = String(raw ?? '').trim();
        if (!id || !now.has(id)) continue;
        if (onlyWithoutHome && then.get(id) !== '') continue;
        then.set(id, now.get(id));
    }
    return JSON.stringify({ rep: saved.rep, from: [...then.keys()].sort().map(id => [id, then.get(id)]) });
}

/**
 * Hvor mange af dagens fraværende hører til hver stamgruppe?
 *
 * Forslag 255 (Kenneth 8/12 2026): "Én fra hver" danner så mange
 * matrixgrupper, som den mindste stamgruppe har elever. Talte kun de
 * tilstedeværende, gav én fraværende en matrixgruppe mindre (28 elever i 7
 * stamgrupper på 4: 3 grupper på 9 i stedet for 4 på 7). Nu tæller de
 * fraværende med i stamgruppens fulde størrelse, og motoren får tallet som
 * `absent` på stamgruppen.
 *
 * To veje til fravær, og begge tælles:
 *   - fluebenet i elevlisten: eleven står stadig i stamgruppen
 *   - papirkurven: eleven tages ud af stamgruppen, men stamgruppen husker
 *     eleven i `absentIds` (excludeMember i useDragDrop.js)
 * En elev i `absentIds` tæller kun, mens eleven stadig er fraværende og ikke
 * står i nogen stamgruppe. Kommer eleven igen, holder tællingen af sig selv
 * op, uden at listen skal ryddes.
 *
 * @param homeGroups   stamgrupperne
 * @param excludedIds  Set med id'erne på dagens fraværende
 * @returns {number[]} ét tal pr. stamgruppe, i samme rækkefølge
 */
export function homeGroupAbsentCounts(homeGroups, excludedIds) {
    const groups = homeGroups || [];
    const inHome = new Set();
    for (const g of groups) for (const m of (g && g.members) || []) { const id = memberIdStr(m); if (id) inHome.add(id); }
    const counted = new Set();
    return groups.map(g => {
        if (!g) return 0;
        let n = 0;
        for (const m of g.members || []) {
            const id = memberIdStr(m);
            if (id && excludedIds.has(id) && !counted.has(id)) { counted.add(id); n++; }
        }
        for (const raw of Array.isArray(g.absentIds) ? g.absentIds : []) {
            const id = memberIdStr(raw);
            if (id && excludedIds.has(id) && !inHome.has(id) && !counted.has(id)) { counted.add(id); n++; }
        }
        return n;
    });
}
