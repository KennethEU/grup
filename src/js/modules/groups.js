// groups.js: grupperne. Navne, antal, låste grupper og aftaler, der er brudt.

// Motorens rene regneregel for antal grupper (ingen tråd, ingen søgning).
// Se plannedNewGroups længere nede.
import { planGroupCounts, splitEven } from '../../../motor/engine/sizes.js';
import { ownCell, valueKey } from './cells.js';
import { RULE_TYPES } from './ruleTypes.js';
import { ROW_ID, memberIdStr } from './students.js';

/**
 * "1 gruppe" / "3 grupper": dansk bøjning af et gruppeantal.
 *
 * docs/grupper.md gør det til en regel, at antal bøjes, og at advarslerne
 * lyder ens. Reglen bor her, så alle kan dele den.
 *
 * @param {number} n
 * @returns {string}
 */
export function groupCountText(n) {
    return `${n} ${n === 1 ? 'gruppe' : 'grupper'}`;
}

/**
 * Gruppens navn, som det skal stå for læreren.
 *
 * Internt hedder grupperne "Group 1", "Group 2". Navnet er nøglen til
 * emne-kortet, låse og historik, så det kan ikke oversættes ved kilden.
 * Oversættelsen hører til på vejen ud til skærmen, præcis som
 * `memberDisplayName()` for elevnavne. Alle steder, der tegner et gruppenavn,
 * skal bruge denne, så navnet står som på kortet (docs/grupper.md).
 *
 * Den anden `replace` normaliserer mellemrum ("Gruppe  3" bliver "Gruppe 3").
 *
 * @param {string} name  gruppens interne navn
 * @returns {string}
 */
export function groupDisplayName(name) {
    return String(name ?? '')
        .replace(/^Group/, 'Gruppe')
        .replace(/^Gruppe\s+/, 'Gruppe ');
}

/**
 * Gruppens navn forkortet, til de steder hvor det skal stå ved siden af en
 * elev og ikke må stjæle linjen: oprindelses-mærkatet på matrixkortet, i den
 * kopierede liste og på udskriften. Ét sted, så skærm og papir viser det samme.
 *
 * `SOURCE_RE` i `restoreGroups.js` skræller " (Grp 3 - Klima)" af igen, når
 * listen limes tilbage ind, og kender kun `grp|gruppe|group`. Ændres formen
 * "Grp", skal `SOURCE_RE` med i samme ombæring.
 *
 * @param {string} name  gruppens interne navn ("Group 3" eller "Gruppe 3")
 * @returns {string}     "Grp 3"
 */
export function groupShortName(name) {
    // Kun når der står et tal efter. Mærkatet får også emner ind (kortet viser
    // stamgruppens emne frem for dens navn, når der er et), og et emne, der
    // hedder "Gruppearbejde", må ikke blive til "Grparbejde".
    return groupDisplayName(name).replace(/^Gruppe\s*(?=\d)/, 'Grp ');
}

/**
 * Aftryk af grupperne: hvem står i hvilken gruppe, uden elevernes
 * rækkefølge i kortet, uden emnet og uden låsen.
 *
 * Bruges af "Sidste dannelse"s mærker (runStatusFor i engineRun.js) og af
 * afspilningen ("Se kørslen", GroupResultsPanel.vue). Begge gælder, så længe
 * de samme elever står i de samme grupper, og intet andet:
 *   - **rækkefølgen i kortet**: at trække en elev op eller ned i sit eget
 *     kort ændrer intet af det, motoren har regnet på, og afspilningens
 *     sidste billede tegnes i kortenes rækkefølge (withCardOrder i replay.js)
 *   - **emnet**: mærkerne handler om regler og aftaler, og ingen af dem ser
 *     på gruppens emne (ruleMarks.js, motor/engine/rules.js). Afspilningen
 *     tegner kortene med det emne, de har nu (replayGroups i
 *     GroupResultsPanel.vue). Et nyt emne på et kort må derfor ikke slå
 *     "Se kørslen" fra (inputFingerprint ser heller ikke en låst gruppes emne).
 *   - **låsen**: en lås ændrer ikke, hvem der står i gruppen.
 *
 * Matrix-advarslen "Stamgrupperne er ændret" bruger noget andet
 * (matrixOrigins i matrix.js): dér er emnet kilden med strategien "Emner".
 */
export function groupSetFingerprint(groups) {
    return (groups || []).map(g =>
        `${g.name}:${(g.members || []).map(memberIdStr).sort().join(',')}`
    ).join('|');
}

/**
 * Undgåelser der er brudt i de grupper, der står på skærmen lige nu.
 *
 * En undgåelse er et løfte ("de to må aldrig ende sammen"), og
 * gruppedannelsen holder det som regel. Men der er tre veje udenom bagefter,
 * som ingen af advarslerne før kørslen kan se:
 *
 *   - læreren trækker selv en elev over i en anden gruppe (moveMember)
 *   - begge elever står i en låst gruppe, og så sender buildEngineInput
 *     (engineInput.js) ikke undgåelsen (under to frie elever at adskille)
 *   - en gemt session eller en gendannet backup kommer ind med grupper,
 *     der blev dannet dengang undgåelsen ikke fandtes
 *
 * Og motoren selv kan bryde den: undgåelsen er ikke en hård grænse, men et
 * trin i motorens rangorden (levelPlan i motor/engine/rules.js). Kun "Adskil
 * altid" står over den, og Opdel deler eleverne i puljer, før der rangordnes.
 * Står to, der skal undgå hinanden, i en Opdel-pulje med for få grupper, ender
 * de sammen. Det siger motoren selv før kørslen (`avoid-unavoidable` i
 * motor/engine/messages.js).
 *
 * Derfor måles der her på grupperne selv og ikke på reglerne: uanset hvordan
 * de to elever endte sammen, opdager tjekket det.
 *
 * Hvem der tælles med: kun elever, der stadig står i klassen og ikke er
 * markeret fraværende. Et spøgelse (slettet elevrække) og en fraværende elev
 * er ikke i lokalet, og motorens input (engineRowSplit i engineInput.js)
 * filtrerer dem væk på samme måde. En advarsel om dem ville være falsk alarm.
 *
 * Ren funktion (ingen state-import), af samme grund som memberDisplayName.
 *
 * @param {Array} groups        grupperne som de ser ud nu
 * @param {Array} separations   klassens undgåelser ({ ids: [...] })
 * @param {Map}   [byId]        _rowId → elevrække (se buildStudentIndex).
 *                              Udelades den, tælles alle medlemmer med.
 * @returns {Array<{groupName: string, locked: boolean, ids: string[]}>}
 *          én post pr. undgåelse pr. gruppe hvor to eller flere sidder sammen
 */
export function brokenSeparations(groups, separations, byId) {
    const sets = [];
    for (const sep of (separations || [])) {
        const ids = (sep && Array.isArray(sep.ids)) ? sep.ids : [];
        const cleanIds = [...new Set(ids.map(id => String(id ?? '').trim()).filter(Boolean))];
        // Under to elever er ikke en undgåelse. Der er ingen at holde adskilt.
        if (cleanIds.length >= 2) sets.push(cleanIds);
    }
    if (!sets.length) return [];

    const isPresent = (id) => {
        if (!byId) return true;
        const s = byId.get(id);
        return !!(s && !s._excluded);
    };

    const out = [];
    for (const g of (groups || [])) {
        const memberSet = new Set();
        for (const m of ((g && g.members) || [])) {
            const id = memberIdStr(m);
            if (id && isPresent(id)) memberSet.add(id);
        }
        if (memberSet.size < 2) continue;
        for (const ids of sets) {
            const together = ids.filter(id => memberSet.has(id));
            if (together.length >= 2) {
                out.push({
                    groupName: (g && g.name) ? String(g.name) : '',
                    locked: !!(g && g.locked),
                    ids: together,
                });
            }
        }
    }
    return out;
}

/**
 * Del klassen op i de elever, dannelsen faktisk rører, og dem der er låst fast.
 *
 * Tre slags elever ser ens ud i `g.members`, men er det ikke:
 *   - fraværende (`_excluded`): de bliver aldrig placeret
 *   - spøgelser: medlemmer af en gemt gruppe, hvis elevrække er slettet siden
 *   - låste: tilstedeværende elever i en låst gruppe
 * Kun den sidste slags er "låste elever". Tælles de to første med, som
 * `g.members.length` gør, bliver "de N øvrige elever" for lavt.
 *
 * Derfor tælles der her på elevrækkerne og ikke på medlemslisterne, så
 * free + locked altid giver present. Det er samme opdeling som motorens
 * input (engineRowSplit i engineInput.js), så advarslerne og motoren ikke
 * siger hver sit tal.
 *
 * @param {Array}  data          klassens elevrækker
 * @param {Array}  lockedGroups  de låste grupper i den aktive visning
 * @param {string} idCol         identitetskolonnen (altid _rowId i praksis)
 * @returns {{ free: Array, freeIds: Set<string>,
 *             presentCount: number, freeCount: number, lockedCount: number }}
 */
export function splitByLockedGroups(data, lockedGroups, idCol = ROW_ID) {
    const rows = Array.isArray(data) ? data : [];
    const present = rows.filter(s => s && !s._excluded);

    const lockedIds = new Set();
    for (const g of (lockedGroups || [])) {
        for (const m of ((g && g.members) || [])) {
            const id = memberIdStr(m);
            if (id) lockedIds.add(id);
        }
    }

    const idOf = (s) => String(s[idCol] ?? '').trim();
    const free = present.filter(s => {
        const v = idOf(s);
        return !(v && lockedIds.has(v));
    });

    return {
        free,
        freeIds: new Set(free.map(idOf).filter(Boolean)),
        presentCount: present.length,
        freeCount: free.length,
        // Aldrig negativ: begge tal kommer fra de samme rækker.
        lockedCount: present.length - free.length,
    };
}

// ─── Antal grupper: motorens eget regnestykke ─────────────────────────────

/**
 * Hvor mange nye grupper danner motoren, og hvor store bliver de?
 *
 * Regnes af motorens egen funktion (`planGroupCounts` i motor/engine/sizes.js),
 * ikke af en kopi, så opskriften og motoren aldrig er uenige om antallet.
 * Motoren regner pr. Opdel-pulje.
 *
 * Ind (som buildEngineInput i engineInput.js sender det til motoren):
 *   mode        'size' (elever pr. gruppe) | 'number' (antal grupper i alt)
 *   target      tallet i feltet
 *   mod         '-' = én elev mindre; alt andet = én elev ekstra
 *   poolSizes   frie elever pr. Opdel-pulje (uden Opdel: [antal frie elever])
 *   lockedCount antal låste grupper
 *   topicCount  antal emner (0 i matrix)
 *
 * Ud: { newGroups, sizes }. sizes er de nye gruppers størrelser.
 * Null, når der ingen elever er, eller tallet ikke kan bruges.
 */
export function plannedNewGroups({ mode = 'size', target = 0, mod = '+', poolSizes = [], lockedCount = 0, topicCount = 0 } = {}) {
    const pools = (poolSizes || []).map(n => Math.max(0, Math.floor(Number(n) || 0))).filter(n => n > 0);
    const wanted = Math.floor(Number(target) || 0);
    if (!pools.length || wanted < 1) return null;
    let size;
    if (mode === 'number') {
        // Motoren får slet ikke et antal, der ikke er større end de låste
        // (buildEngineInput siger selv fra). Skønnet er da mindst én ny gruppe.
        size = { mode: 'count', count: Math.max(wanted, lockedCount + 1) };
    } else {
        size = { mode: 'perGroup', target: wanted, adjust: mod === '-' ? 'minus' : 'plus' };
    }
    const { counts } = planGroupCounts(pools, lockedCount, size, topicCount);
    // perPool: de nye gruppers størrelser i hver pulje, i poolSizes' rækkefølge
    // (en pulje med 0 elever er sorteret fra ovenfor; poolSizesFor giver ingen).
    const perPool = counts.map((g, i) => splitEven(pools[i], g));
    const sizes = perPool.flat();
    return { newGroups: sizes.length, sizes, perPool };
}

/**
 * De frie elever delt i Opdel-puljer, som motoren gør det (buildTask i
 * motor/engine/task.js): én pulje pr. kombination af Opdel-kolonnernes værdier,
 * sammenlignet med valueKey (en tom celle er sin egen pulje). Uden en Opdel
 * med kolonne er hele holdet én pulje.
 *
 * @param {Array} freeRows  tilstedeværende elever uden for låste grupper
 * @param {Array} rules     klassens regler (kun stamgrupper har Opdel)
 * @returns {number[]} elever pr. pulje
 */
export function poolSizesFor(freeRows, rules) {
    return [...poolCountsFor(freeRows, rules).values()];
}

/**
 * Elevens Opdel-pulje som en nøgle. Uden Opdel er alle i samme pulje.
 *
 * @param {Array} rules  klassens regler
 * @returns {(row: Object) => string}
 */
export function poolKeyFor(rules) {
    const columns = (rules || [])
        .filter(r => r && (r.type || r.name) === RULE_TYPES.AGGREGATE)
        .map(r => r.column || r.attribute)
        .filter(Boolean);
    return row => JSON.stringify(columns.map(c => valueKey(ownCell(row, c) ?? '')));
}

/**
 * Som poolSizesFor, men med puljens nøgle (poolKeyFor): nøgle → antal elever,
 * i samme rækkefølge som poolSizesFor. Så kan en besked finde netop den
 * pulje, en elev står i, i plannedNewGroups' `perPool`.
 */
export function poolCountsFor(freeRows, rules) {
    const rows = Array.isArray(freeRows) ? freeRows : [];
    const keyOf = poolKeyFor(rules);
    const counts = new Map();
    for (const row of rows) {
        const key = keyOf(row);
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
}

/**
 * Efternøler-vinduets beskeder begynder med disse ord og nævner grupperne
 * ved navn ("Liva Dam bliver i Gruppe 4"). Dannes grupperne om, passer
 * navnene ikke længere, så engineRun.js fjerner beskederne, når de nye
 * grupper lander. Uden det kunne kvitteringen stå videre ved siden af de
 * nye grupper; en ny besked (fx "Session … gemt") forlænger den endda.
 */
export const LATECOMER_PLACED = 'Tilføjet:\n';
export const LATECOMER_BROKEN = 'Noget kunne ikke overholdes:\n';
// "Gruppe 3 er opløst: …" (dissolveGroup.js), af samme grund.
export const DISSOLVED = 'er opløst:\n';
