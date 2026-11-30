// matrix.js — matrixgrupperne: hvor de kommer fra, og om de stadig passer.
// (Delt ud af utils.js 30/11 2026. Al kode er flyttet uændret.)
import { memberIdStr } from './students.js';
import { topicKey } from './topics.js';

/**
 * Hvilken stamgruppe kom hver elev i matrixen fra? — det, matrixen er dannet
 * ud fra, gemt som tekst (JSON af [id, oprindelse]-par, sorteret).
 *
 * Oprindelsen er stamgruppens navn OG emne: med strategien "Emner" er emnet
 * kilden, med "Grupper" navnet. Kun elever, der står i en MATRIXgruppe, er
 * med — det er dem, matrixen kan passe eller ikke passe til.
 *
 * HVORFOR IKKE HELE STAMGRUPPERNE (som før 129. gennemsyn): aftrykket var alle
 * stamgruppernes medlemslister i rækkefølge, så tre ting, der ikke gør
 * matrixen skæv, gav den røde advarsel "Stamgrupperne er ændret" og en knap,
 * der danner matrixen forfra (og kaster lærerens rettelser i den væk):
 *   - en elev meldt fraværende med papirkurven (excludeMember tager eleven ud
 *     af BÅDE stamgruppen og matrixgruppen — matrixen passer stadig)
 *   - en elev trukket op eller ned i sit eget stamkort
 *   - en tilbagevendende elev sat tilbage i sin egen stamgruppe
 *
 * @returns {string} aldrig tom ('[]' uden elever), så `null` stadig kan
 *                   betyde "ved ikke, hvor matrixen kom fra"
 */
export function matrixOrigins(standardGroups, matrixGroups) {
    const origin = new Map();
    for (const g of standardGroups || []) {
        if (!g) continue;
        const where = `${g.name}:${g.topic || ''}`;
        for (const m of g.members || []) {
            const id = memberIdStr(m);
            // Første stamgruppe vinder — samme som homeGroupOriginById.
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
    return JSON.stringify([...ids].sort().map(id => [id, origin.get(id) ?? '']));
}

/**
 * Er matrixen skæv i forhold til stamgrupperne nu?
 *
 * Kun elever, der står i matrixen NU og stod der, da den blev dannet, tæller:
 * har én af dem en anden stamgruppe (eller stamgruppen et andet emne), er
 * matrixen skæv. En elev, der er taget ud af matrixen (fraværende), som er
 * kommet ind bagefter (efternøler i matrix-visningen, som placement.js
 * allerede holder fra sin stamgruppes kilde), eller som ikke står i nogen
 * stamgruppe nu (meldt væk med papirkurven og sat tilbage i matrixen), tæller
 * ikke.
 *
 * @param {string|null} snapshot  matrixOrigins() fra dengang matrixen blev dannet
 * @returns {string|null} en nøgle for den skævhed, der er nu (ny skævhed →
 *                        ny nøgle, så et lukket hint kan komme igen), eller
 *                        null når matrixen passer — eller vi ikke ved det
 */
export function matrixOriginDrift(snapshot, standardGroups, matrixGroups) {
    if (!snapshot) return null;
    let then;
    try {
        then = new Map(JSON.parse(snapshot));
    } catch {
        // Et aftryk, vi ikke kan læse, ved vi intet om — så tier vi.
        return null;
    }
    const now = JSON.parse(matrixOrigins(standardGroups, matrixGroups));
    // `where === ''`: eleven står ikke i nogen stamgruppe nu — typisk meldt
    // væk med papirkurven (ude af begge sæt) og sat tilbage som efternøler i
    // matrix-visningen. Så har eleven ingen stamgruppe at være skæv i forhold
    // til; samme tanke som "en fraværende tæller ikke".
    const drifted = now.filter(([id, where]) => where !== '' && then.has(id) && then.get(id) !== where);
    return drifted.length ? drifted.map(([id, where]) => `${id}=${where}`).join('|') : null;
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
 * @param sourceGroups  stamgrupperne — kilden er ALTID stamgrupperne
 * @param repType       'group' (navnet) eller 'topic' (emnet, med navnet som
 *                      reserve)
 * @param topicFor      opslag af et gemt emne på gruppenavn; må mangle
 * @returns Map fra elev-id (trimmet streng) til kilde-mærke (småt)
 */
export function matrixSourceById(sourceGroups, repType = 'topic', topicFor = null) {
    const out = new Map();
    for (const g of (sourceGroups || [])) {
        if (!g || !Array.isArray(g.members)) continue;
        let source;
        // topicKey (NFC, trimmet, små bogstaver): samme nøgle som motoren
        // bruger, når den sammenligner emner. Før blev der kun gjort småt, så
        // "Økonomi" med ø som o + streg og med ø som ét tegn var to kilder her.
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
    }
    return out;
}

/**
 * Hvilke LÅSTE matrixgrupper har to eller flere elever fra samme kilde?
 *
 * Motoren rører ikke en låst gruppe: den placerer kun de frie elever, og "én
 * fra hver" gælder kun dem. En låst matrixgruppe, der blev låst FØR
 * stamgrupperne blev dannet om, kan derfor stå med to elever fra samme NYE
 * stamgruppe efter "Dan matrixen igen" — og bagefter sagde intet det,
 * for matrixens aftryk (matrixOrigins) regnes ud fra resultatet, som det
 * står (135. gennemsyn). Den bruges af landAnswer i engineRun.js til en note
 * under "Sidste dannelse".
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
