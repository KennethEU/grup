// groups.js — grupperne: navne, antal, låste grupper og aftaler, der er brudt.
// (Delt ud af utils.js 30/11 2026. Al kode er flyttet uændret.)

// Motorens rene regneregel for antal grupper (ingen tråd, ingen søgning) —
// se plannedNewGroups længere nede.
import { planGroupCounts, splitEven } from '../../../motor/engine/sizes.js';
import { ownCell, valueKey } from './cells.js';
import { RULE_TYPES } from './ruleTypes.js';
import { ROW_ID, memberIdStr } from './students.js';

/**
 * "1 gruppe" / "3 grupper" — dansk bøjning af et gruppeantal.
 *
 * docs/grupper.md gør det til en regel, at antal bøjes, og at advarslerne
 * lyder ens. HintsStack havde engang sin egen lokale kopi, og `generation.js`
 * skrev "Du har låst 1 grupper". Reglen bor her, så alle kan dele den.
 *
 * @param {number} n
 * @returns {string}
 */
export function groupCountText(n) {
    return `${n} ${n === 1 ? 'gruppe' : 'grupper'}`;
}

/**
 * Gruppens navn, som det skal STÅ for læreren.
 *
 * Internt hedder grupperne "Group 1", "Group 2" — motoren er engelsk, og
 * navnet er samtidig nøglen til emne-kortet, låse og historik, så det kan
 * ikke bare oversættes ved kilden. Oversættelsen hører derfor til på vejen
 * ud til skærmen, præcis som `memberDisplayName()` for elevnavne.
 *
 * HVORFOR DEN FINDES: `.replace(/^Group/, 'Gruppe')` stod skrevet i hånden 13
 * steder i 10 filer — gruppekortet, udskriften, eksporten, historikken,
 * efternøler-modalen, forhåndsvisningen … Den slags regel uden ét hjem bliver
 * glemt af det NÆSTE sted, der tegner et gruppenavn, og det skete: advarslen
 * om en brudt undgåelse skrev "Anna og Bo i Group 1". docs/grupper.md siger
 * udtrykkeligt, at gruppenavne skal vises som på kortet.
 *
 * Den anden `replace` normaliserer mellemrum ("Gruppe  3" → "Gruppe 3") —
 * den fulgte med fra de kaldesteder der havde den, så alle steder nu svarer
 * ens.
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
 * Gruppens navn FORKORTET — til de steder hvor det skal stå ved siden af en
 * elev og ikke må stjæle linjen: oprindelses-mærkatet på matrixkortet, i den
 * kopierede liste og på udskriften.
 *
 * HVORFOR DEN FINDES: forkortelsen stod skrevet i hånden tre steder, og de var
 * ikke ens. `GroupCard.vue` og `groupActions.js` skrev "Grp 3"; `overview.js`
 * skrev "Gr. 3". Samme elev, samme stamgruppe, to forskellige mærkater
 * afhængigt af om læreren kiggede på skærmen eller på papiret.
 *
 * Værre: `SOURCE_RE` i `restoreGroups.js` — den der skræller " (Grp 3 - Klima)"
 * af igen, når listen limes tilbage ind — kender kun `grp|gruppe|group`. "Gr."
 * er altså den ENE af de tre former, vejen tilbage ikke kan læse.
 *
 * "Grp" er valgt, fordi det er den form de to andre steder og parseren allerede
 * bruger. Ændres den, skal `SOURCE_RE` med i samme ombæring.
 *
 * @param {string} name  gruppens interne navn ("Group 3" eller "Gruppe 3")
 * @returns {string}     "Grp 3"
 */
export function groupShortName(name) {
    // Kun når der står et TAL efter. Mærkatet får også emner ind (kortet viser
    // stamgruppens emne frem for dens navn, når der er et), og et emne der
    // hedder "Gruppearbejde" er ikke en gruppe. De gamle håndskrevne
    // `.replace(/^Gruppe/, 'Grp')` skar den slags midt over: "Grparbejde".
    return groupDisplayName(name).replace(/^Gruppe\s*(?=\d)/, 'Grp ');
}

/**
 * Aftryk af grupperne: hvem står i hvilken gruppe — uden elevernes
 * rækkefølge i kortet, uden emnet og uden låsen.
 *
 * Bruges af "Sidste dannelse"s mærker (runStatusFor i engineRun.js) og af
 * afspilningen ("Se kørslen", GroupResultsPanel.vue). Begge gælder, så længe
 * de samme elever står i de samme grupper, og intet andet:
 *   - **rækkefølgen i kortet** — at trække en elev op eller ned i sit EGET
 *     kort ændrer intet af det, motoren har regnet på (129. gennemsyn), og
 *     afspilningens sidste billede tegnes i kortenes rækkefølge (withCardOrder
 *     i replay.js, 136. gennemsyn)
 *   - **emnet** — mærkerne handler om regler og aftaler, og ingen af dem ser
 *     på gruppens emne (ruleMarks.js, motor/engine/rules.js). Afspilningen
 *     tegner kortene med det emne, de har NU (replayGroups i
 *     GroupResultsPanel.vue). Før 137. gennemsyn talte emnet med, så et nyt
 *     emne på et kort slog "Se kørslen" fra med "Grupperne er ændret" og
 *     fjernede mærkerne (inputFingerprint ser heller ikke en låst gruppes
 *     emne).
 *   - **låsen** — en lås ændrer ikke, hvem der står i gruppen.
 *
 * Matrix-advarslen "Stamgrupperne er ændret" bruger noget andet
 * (matrixOrigins herunder): dér ER emnet kilden med strategien "Emner".
 */
export function groupSetFingerprint(groups) {
    return (groups || []).map(g =>
        `${g.name}:${(g.members || []).map(memberIdStr).sort().join(',')}`
    ).join('|');
}

/**
 * Undgåelser der er BRUDT i de grupper, der står på skærmen lige nu.
 *
 * HVORFOR DEN FINDES: en undgåelse er et løfte — "de to må aldrig ende
 * sammen" — og gruppedannelsen holder det som regel. Men der er tre veje
 * udenom BAGEFTER, som ingen af advarslerne før kørslen kan se:
 *
 *   - læreren trækker selv en elev over i en anden gruppe (moveMember)
 *   - begge elever står i en LÅST gruppe, og så dropper generation.js
 *     undgåelsen tavst (der er under to elever tilbage at adskille)
 *   - en gemt session eller en gendannet backup kommer ind med grupper,
 *     der blev dannet dengang undgåelsen ikke fandtes
 *
 * Og motoren selv kan bryde den: undgåelsen er ikke en hård grænse, men et
 * trin i motorens rangorden (levelPlan i motor/engine/rules.js). Kun "Adskil
 * altid" står over den, og Opdel deler eleverne i puljer, FØR der rangordnes.
 * Står to, der skal undgå hinanden, i en Opdel-pulje med for få grupper, ender
 * de sammen — men DET siger motoren selv før kørslen (`avoid-unavoidable` i
 * motor/engine/messages.js).
 *
 * Derfor måles der HER på grupperne selv og ikke på reglerne: uanset hvordan
 * de to elever endte sammen, opdager tjekket det.
 *
 * Hvem der tælles med: kun elever der stadig står i klassen OG ikke er
 * markeret fraværende. Et spøgelse (slettet elevrække) og en fraværende elev
 * er ikke i lokalet, og generation.js filtrerer dem væk på præcis samme måde
 * — en advarsel om dem ville være falsk alarm.
 *
 * Ren funktion (ingen state-import), af samme grund som memberDisplayName.
 *
 * @param {Array} groups        grupperne som de ser ud nu
 * @param {Array} separations   klassens undgåelser ({ ids: [...] })
 * @param {Map}   [byId]        _rowId → elevrække (se buildStudentIndex).
 *                              Udelades den, tælles ALLE medlemmer med.
 * @returns {Array<{groupName: string, locked: boolean, ids: string[]}>}
 *          én post pr. undgåelse pr. gruppe hvor to eller flere sidder sammen
 */
export function brokenSeparations(groups, separations, byId) {
    const sets = [];
    for (const sep of (separations || [])) {
        const ids = (sep && Array.isArray(sep.ids)) ? sep.ids : [];
        const cleanIds = [...new Set(ids.map(id => String(id ?? '').trim()).filter(Boolean))];
        // Under to elever er ikke en undgåelse — der er ingen at holde adskilt.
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
 * Del klassen op i de elever generering FAKTISK rører, og dem der er låst fast.
 *
 * Tre grupper elever ser ens ud i `g.members`, men er det ikke:
 *   - fraværende (`_excluded`) — de bliver aldrig placeret
 *   - spøgelser — medlemmer af en gemt gruppe hvis elevrække er slettet siden
 *   - låste — nulevende, tilstedeværende elever i en låst gruppe
 * Kun den sidste slags er "låste elever". Tælles de to første med — og det
 * gør `g.members.length` — bliver "de N øvrige elever" for lavt, og et
 * undgå-sæt ser større ud end det generering rent faktisk skal fordele.
 *
 * Derfor tælles der her på ELEVRÆKKERNE og ikke på medlemslisterne: alt
 * tælles i samme univers, så free + locked altid giver present. Det er den
 * samme opdeling generation.js laver (activeData → generationData), og
 * grunden til at den bor her er den samme som for computeTopicAdjustedTarget:
 * hint-banneret og motoren må ikke kunne komme til at sige hver sit tal.
 *
 * @param {Array}  data          klassens elevrækker
 * @param {Array}  lockedGroups  de LÅSTE grupper i den aktive visning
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
 * Hvor mange NYE grupper danner motoren, og hvor store bliver de?
 *
 * Regnes af motorens EGEN funktion (`planGroupCounts` i motor/engine/sizes.js),
 * ikke af en kopi. Før 12/11 2026 havde appen sit eget regnestykke fra den
 * gamle motors tid, og de to var uenige: 24 elever, grupper på 5 med "én elev
 * ekstra" og 5 emner gav "ca. 5 grupper" i opskriften og beskeden "der skal
 * være mindst 5 grupper", mens motoren dannede 4 og selv skrev, at et emne
 * ingen gruppe fik. Med en "Opdel" var skønnet forkert i hver tredje klasse,
 * fordi motoren regner pr. pulje.
 *
 * Ind (som buildEngineInput i engineRun.js sender det til motoren):
 *   mode        'size' (elever pr. gruppe) | 'number' (antal grupper i alt)
 *   target      tallet i feltet
 *   mod         '-' = én elev mindre; alt andet = én elev ekstra
 *   poolSizes   frie elever pr. Opdel-pulje (uden Opdel: [antal frie elever])
 *   lockedCount antal låste grupper
 *   topicCount  antal emner (0 i matrix)
 *
 * Ud: { newGroups, sizes } — sizes er de nye gruppers størrelser.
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
    const sizes = counts.flatMap((g, i) => splitEven(pools[i], g));
    return { newGroups: sizes.length, sizes };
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
    const rows = Array.isArray(freeRows) ? freeRows : [];
    const columns = (rules || [])
        .filter(r => r && (r.type || r.name) === RULE_TYPES.AGGREGATE)
        .map(r => r.column || r.attribute)
        .filter(Boolean);
    if (!columns.length) return rows.length ? [rows.length] : [];
    const counts = new Map();
    for (const row of rows) {
        const key = JSON.stringify(columns.map(c => valueKey(ownCell(row, c) ?? '')));
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.values()];
}
