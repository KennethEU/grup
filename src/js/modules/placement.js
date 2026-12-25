// placement.js: hvor skal ÉN elev (en efternøler eller en fraværende, der
// kommer tilbage) sættes ind i grupper, der allerede er dannet? Bruges af
// LatecomerModal.
//
// Prioritering (vigtigst først). Niveauerne sammenlignes ét ad gangen
// (compareLevels nedenfor), så et højere niveau aldrig kan overtrumfes af et
// lavere, heller ikke af mange brud på det lavere:
// 1. Skal sammen: en aftale er lærerens KRAV, ikke en vægt. Motoren pakker
//    aftaler som hele enheder, før noget andet afgøres. Her trækker de eleven
//    hen til dem, eleven har en aftale med.
// 2. Opdel: en gruppe må kun rumme én værdi. Strukturel som i motoren, der
//    deler klassen i puljer, før noget andet sker. Står over emnet, fordi
//    motoren aldrig flytter en elev over på det andet hold for at jævne
//    emnerne ud (emner gives først bagefter, assignTopics i
//    motor/engine/topics.js).
// 3. "Adskil altid": vejer tungest af REGLERNE, som i motoren, hvor den er
//    det første trin i rangordenen (`levelPlan` i motor/engine/rules.js), før
//    undgåelserne og før matrixens stamgrupper. Opskriften lover: "brydes
//    kun, hvis intet andet er muligt".
// 4. Matrix: én pr. stamgruppe. I matrix-visningen findes der ingen emner og
//    ingen Opdel (se placementRules). Dér holder dette trin styr på "én pr.
//    kilde", som motoren har som sit eget trin (kilderne).
// 5. Undgåelser OG almindelige Adskil-regler: brydes KUN, når et højere
//    hensyn tvinger det. Læreren får så en advarsel i stedet for en
//    blokering (håndteres i LatecomerModal). De står over emnet siden
//    22/12 2026 (576., Kenneths ja). Før kunne emnerne sætte eleven sammen
//    med en, eleven skulle undgå, selv om en gruppe med et andet emne var
//    fri for konflikten.
// 6. Elevens egen gruppe: en fraværende, der stadig stod i sin gruppe
//    (`homeGroup`), bliver dér, medmindre et af niveauerne ovenfor siger
//    andet. Emnet, gruppestørrelsen og de bløde regler kan ikke flytte
//    eleven, for grupperne på tavlen skal holde. Over emnet siden 22/12 2026
//    (574., Kenneths ja): før kunne en elev komme tilbage til et nyt emne,
//    fordi andre stadig var væk.
//    Samme niveau holder en NY elev ude af en gruppe, hvor alle er væk i dag
//    (621., Kenneths ja 25/12 2026). Den er mindst, så før sad eleven alene i
//    den. Venter der flere nye i samme tryk, må de godt sidde der sammen.
// 7. Emne med færrest elever pr. gruppe, så emnefordelingen går op.
// 7½. Gerne med én af: helst en gruppe, hvor aftalen bliver opfyldt (eleven
//    er hovedperson og en makker sidder der, eller eleven er makker til en
//    hovedperson, der ellers ingen makker har i gruppen). Blød som i motoren,
//    hvor den er et trin lige under undgåelserne. Den står under elevens egen
//    gruppe, så et ønske aldrig flytter en elev væk fra den gruppe, eleven
//    sidder i på tavlen.
// 7¾. Klyng: helst en gruppe, hvor en anden har samme værdi, så eleven ikke
//    står alene med den. Vejer over gruppestørrelsen (forslag 338, Kenneths
//    valg 11/12 2026), for i motoren er Klyng et af de tunge trin. Men kun
//    så længe gruppen ikke bliver større end opskriften tillader
//    (`maxGroupSize`, se clusterRoom nedenfor). Står alle grupper på loftet,
//    eller venter der flere elever, end der er plads til under det, vælger
//    Klyng blandt de grupper, der alligevel skal vokse (clusterRoomCheck).
// 8. Mindste gruppe: balance inden for emnet.
// 9. Øvrige regler som svag tiebreaker: Fordel, Klyng, Saml, Balancér og
//    Ensartede, kun når alt ovenfor står lige.
//    En Klyng, der ender brudt, siges højt bagefter (aloneInClusterRules).
// Står flere grupper helt lige: lodtrækning.
//
// Venter en partner (Skal sammen) i samme tryk, vælger den første elev for
// dem begge: partnerens Opdel, Adskil, undgåelser, Gerne med én af, Klyng og
// bløde regler tælles med (`waiting`, se waitingPartners nedenfor). Ellers
// blev partneren trukket hen til en, partneren skal undgå (578. gennemsyn).
//
// Niveauerne er en liste, ikke ét tal med vægte. Med vægte ville fire brud
// på et lavere niveau kunne veje som ét på niveauet over (placement.test.js).
//
// Hele regelsættet tæller, ikke kun Fordel og Klyng: dialogen lover læreren,
// at systemet "finder den bedste gruppe", og en efternøler må ikke bryde en
// Opdel, en Adskil eller en aftale, uden at noget siger fra.
//
// GENNEMGÅENDE: alt, der måles på kolonner og pladser (niveau 2-5 og 7-9),
// tæller kun de elever, der FAKTISK sidder i gruppen. Se isPresentMember()
// nedenfor. Elev↔elev-aftalerne (niveau 1, undgåelserne i niveau 5 og Gerne
// med én af i niveau 7½) tæller
// bevidst også de fraværende: de er beslutninger om gruppens sammensætning,
// og stamgrupperne lever videre efter timen.

import { RULE_TYPES, MATRIX_EXCLUDED_RULES } from './ruleTypes.js';
import { findTopicIndex } from './topics.js';
import { memberIdStr } from './students.js';
import { cellNumber, valueKey } from './cells.js';
import { applyColumnOrders } from './columnOrders.js';

// Pladsen for hvert niveau i en gruppes score (en liste, vigtigst først,
// se prioriteringen øverst). Højere er bedre på alle pladser, så et brud
// tælles negativt.
const L_TOGETHER  = 0;
const L_AGGREGATE = 1;
const L_STRICT    = 2;   // "Adskil altid"
const L_SOURCE    = 3;   // matrix: én pr. stamgruppe
const L_AVOID     = 4;   // undgåelser og almindelig "Adskil" (over emnet, 576.)
const L_HOME      = 5;   // elevens egen gruppe (over emnet, 574.); minus: alene, hvor alle er væk (621.)
const L_TOPIC     = 6;   // emnet med færrest elever pr. gruppe
const L_PREFER    = 7;   // Gerne med én af
const L_CLUSTER   = 8;   // Klyng: en anden med samme værdi (forslag 338)
const L_SIZE      = 9;
const L_RULES     = 10;  // de bløde regler, 0-1
const LEVELS      = 11;

/**
 * Sammenlign to gruppers score niveau for niveau: det første niveau, hvor de
 * er forskellige, afgør. Positivt, hvis `a` er bedst; 0, hvis de står helt lige.
 */
function compareLevels(a, b) {
    for (let i = 0; i < LEVELS; i++) {
        if (a[i] !== b[i]) return a[i] - b[i];
    }
    return 0;
}

/**
 * Opslagskort: id → elevrække, bygget på DEN kolonne kalderen bruger som id.
 *
 * `buildStudentIndex()` i students.js gør det samme, men altid på `_rowId`.
 * placement.js er med vilje skrevet mod en id-kolonne, kalderen bestemmer
 * (sådan kan unit-testene køre på "Navn"), så kortet bygges her.
 *
 * Et kort, så regel-leddet ikke gennemløber HELE elevlisten pr. medlem pr.
 * regel pr. gruppe. Læreren kan placere tyve elever ad gangen (se også
 * lookups.js).
 *
 * Første række vinder ved dublet-id.
 */
function buildIndex(rows, idCol) {
    const map = new Map();
    for (const s of (Array.isArray(rows) ? rows : [])) {
        if (!s) continue;
        const id = String(s[idCol] ?? '').trim();
        if (id && !map.has(id)) map.set(id, s);
    }
    return map;
}

/**
 * Sidder medlemmet der i dag?
 *
 * Fraværende elever bliver STÅENDE i `g.members`: fluebenet sætter
 * `_excluded` på elevrækken, gruppen røres ikke. `g.members.length` er derfor
 * ikke gruppens størrelse i lokalet, og netop denne modal bruges typisk, mens
 * flere elever er væk. En gruppe med tre fraværende må ikke se fuld ud.
 *
 * Et medlem, vi ikke kan finde en række til (spøgelse), tælles kun med, når
 * ctx slet ingen elevrækker har: ellers ville hver gruppe klappe ned til
 * størrelse nul. Har ctx rækker, er spøgelset en slettet eller udmeldt elev,
 * som ikke sidder i lokalet (workflow-gennemsynet 12/12: efter W1 bliver de
 * stående i grupperne, og en gruppe med to spøgelser så fuld ud).
 */
const isPresentMember = (mIdStr, byId) => {
    const row = byId.get(mIdStr);
    // Uden række: et spøgelse. Er der elevrækker i ctx, er det en elev, der
    // er slettet eller udmeldt (forslag W1), og eleven sidder ikke i lokalet.
    // Kun når ctx slet ingen rækker har, tælles medlemmet med (se ovenfor).
    if (!row) return byId.size === 0;
    return !row._excluded;
};

/**
 * Hører der nogen til i gruppen, men er de alle væk i dag? Fraværende og
 * udmeldte på kortet tæller, og også dem, gruppen husker fra papirkurven
 * (`absentIds`). En helt tom gruppe, læreren lige har lavet, er ikke med: den
 * skal fyldes. `exceptId` er eleven selv, som ikke tæller.
 */
function everyoneAway(group, byId, exceptId = '') {
    const others = (group.members || []).map(memberIdStr).filter(id => id !== exceptId);
    if (others.some(id => isPresentMember(id, byId))) return false;
    if (others.length) return true;
    return (Array.isArray(group.absentIds) ? group.absentIds : [])
        .map(memberIdStr).some(id => id !== exceptId && byId.get(id)?._excluded);
}

/**
 * Sidder eleven alene i dag, fordi de andre i gruppen er væk? Til noten i
 * "Tilføj efternøler", når der ikke var en bedre plads (621.).
 */
export function aloneToday(student, group, { idCol, allStudents = [] }) {
    return everyoneAway(group, buildIndex(allStudents, idCol), String(student[idCol] ?? '').trim());
}

/** Antal medlemmer der faktisk sidder i gruppen. */
function countPresent(group, byId) {
    let n = 0;
    for (const m of (group.members || [])) {
        if (isPresentMember(memberIdStr(m), byId)) n++;
    }
    return n;
}

/**
 * Kategorisk værdi, normaliseret til den ækvivalensklasse gruppedannelsen
 * selv bruger.
 *
 * Motoren sammenligner værdier med `normalizeText()` (motor/engine/values.js):
 * NFC-form, trimmet og med små bogstaver: "Dreng", "dreng" og " Dreng " er
 * ét og samme svar, når grupperne dannes. `valueKey()` i cells.js er appens
 * udgave af samme nøgle, så et "ø" skrevet på to måder er én værdi både her
 * og i motoren.
 *
 * En tom celle er IKKE en kategori (samme som motorens `normalizeText`, der
 * svarer null). Den returnerer `null` og tælles hverken som match eller som
 * nævner. `valueKey` selv svarer '' for en tom celle, så det tjekkes her.
 */
function normValue(v) {
    if (v === null || v === undefined) return null;
    const key = valueKey(v);
    return key === '' ? null : key;
}

/**
 * De regler, placeringen skal regne med i den visning, læreren står i.
 *
 * I matrix-visningen sender appen ALDRIG en "Opdel" til motoren
 * (`MATRIX_EXCLUDED_RULES`, se buildEngineInput i engineInput.js). Opskriften
 * tilbyder den ikke, men en ældre gemt eller importeret matrixregel kan
 * stadig have den. Så må placeringen heller ikke bruge den, ellers regner
 * den på en opdeling, motoren aldrig laver.
 */
export function placementRules(rules, isMatrix) {
    const list = Array.isArray(rules) ? rules : [];
    if (!isMatrix) return list;
    return list.filter(r => !MATRIX_EXCLUDED_RULES.includes(r?.type || r?.name));
}

/**
 * "Adskil"-reglerne, der kan sige noget om `student`: dem, hvor eleven har en
 * af de værdier, læreren har valgt. Bruges både af scoringen og af advarslen
 * bagefter (`brokenSeparateRules`), så de to altid er enige.
 */
function separateRulesFor(student, rules) {
    const out = [];
    for (const r of (rules || [])) {
        const type = r?.type || r?.name;
        if (type !== RULE_TYPES.SEPARATE && type !== RULE_TYPES.STRICT_SEPARATE) continue;
        const col = r.column || r.attribute;
        if (!col) continue;
        const studVal = normValue(student[col]);
        if (studVal === null) continue;
        // "Adskil" gælder KUN de værdier, læreren har valgt. Det er den
        // eneste regeltype, hvor værdien betyder noget hele vejen ned
        // gennem motoren (se RULES_WITHOUT_VALUES i ruleTypes.js). Har eleven
        // ikke en af dem, kan reglen ikke sige noget om eleven.
        const values = Array.isArray(r.values) ? r.values : (r.value ? [r.value] : []);
        const wanted = new Set(values.map(normValue).filter(v => v !== null));
        if (!wanted.size || !wanted.has(studVal)) continue;
        out.push({ col, wanted, strict: type === RULE_TYPES.STRICT_SEPARATE });
    }
    return out;
}

/**
 * De "Adskil"-regler, eleven bryder ved at sidde i `group`: for hver regel
 * kolonnen, om det er "Adskil altid", og id'erne på dem i gruppen, der har en
 * af de valgte værdier. Kun dem, der SIDDER der i dag, tæller, som i
 * scoringen nedenfor.
 *
 * Placeringen lover læreren en advarsel, når en undgåelse ELLER en
 * Adskil-regel må brydes. LatecomerModal bruger den til advarslen om Adskil.
 */
export function brokenSeparateRules(student, group, { idCol, rules = [], allStudents = [] }) {
    const byId = buildIndex(allStudents, idCol);
    const studId = String(student[idCol] ?? '').trim();
    const out = [];
    for (const r of separateRulesFor(student, rules)) {
        const ids = [];
        for (const m of (group.members || [])) {
            const mIdStr = memberIdStr(m);
            if (mIdStr === studId || !isPresentMember(mIdStr, byId)) continue;
            const mate = byId.get(mIdStr);
            if (!mate) continue;
            const mv = normValue(mate[r.col]);
            if (mv !== null && r.wanted.has(mv)) ids.push(mIdStr);
        }
        if (ids.length) out.push({ column: r.col, strict: r.strict, ids });
    }
    return out;
}

/**
 * Bryder eleven "Opdel" ved at sidde i `group`? Svarer `{ column, ids }` med
 * id'erne på dem i gruppen, der har en ANDEN værdi i kolonnen end eleven,
 * eller `null`, hvis reglen holder (eller ikke kan sige noget: ingen Opdel,
 * eller eleven har ikke svaret). Samme måling som scoringen: kun dem, der
 * sidder der i dag, og værdierne som motoren ser dem (`normValue`).
 *
 * Placeringen kan blive tvunget over på det andet hold (af en aftale med en
 * på det andet hold, eller fordi alle grupper på elevens eget hold er
 * låst), og så skal læreren have en advarsel, som ved en brudt Adskil.
 *
 * `rules` skal være dem, placeringen bruger (`placementRules`), så en gammel
 * Opdel i matrix, som motoren aldrig får, heller ikke advarer.
 *
 * `mixed: true` følger med, når gruppen var blandet i forvejen, og eleven
 * hører til de fleste i den. Så koster pladsen intet i scoringen (niveau 2),
 * og der kan godt have været en ren gruppe, der bare var større (579.).
 */
export function brokenSplitRule(student, group, { idCol, rules = [], allStudents = [] }) {
    const split = (rules || []).find(r => (r?.type || r?.name) === RULE_TYPES.AGGREGATE);
    const col = split ? (split.column || split.attribute) : null;
    if (!col) return null;
    const studVal = normValue(student[col]);
    if (studVal === null) return null;
    const byId = buildIndex(allStudents, idCol);
    const studId = String(student[idCol] ?? '').trim();
    const ids = [];
    const counts = new Map();
    for (const m of (group.members || [])) {
        const mIdStr = memberIdStr(m);
        if (mIdStr === studId || !isPresentMember(mIdStr, byId)) continue;
        const mate = byId.get(mIdStr);
        if (!mate) continue;
        const mv = normValue(mate[col]);
        if (mv === null) continue;
        counts.set(mv, (counts.get(mv) || 0) + 1);
        if (mv !== studVal) ids.push(mIdStr);
    }
    if (!ids.length) return null;
    const mixed = counts.get(studVal) === Math.max(...counts.values());
    return { column: col, ids, ...(mixed ? { mixed } : {}) };
}

/**
 * Står eleven alene med sin værdi i `group`, selvom en "Klyng" skal samle
 * dem? Svarer en liste `{ column, value }`, én pr. brudt Klyng-regel (tom,
 * hvis alle holder).
 *
 * Klyng vejer over "mindste gruppe" i placeringen (niveau 7¾), men kun så
 * længe gruppen har plads (clusterRoom). I motoren er den et af de tunge
 * trin, og opskriften lover
 * "så ingen står alene med sin værdi". Vinduet lover besked, når noget ikke
 * kan overholdes, så et brud skal siges højt (338. gennemsyn).
 *
 * Kun når der FINDES en anden elev i klassen i dag med samme værdi. Er
 * eleven den eneste (fx den ene med "Spansk"), kan reglen ikke holde nogen
 * steder, og opskriften har allerede advaret om det.
 *
 * Samme måling som scoringen: kun dem, der sidder der i dag, og værdierne
 * som motoren ser dem (`normValue`). Kald den, når ALLE de valgte elever er
 * sat ind, ellers kan to efternølere med samme værdi advare om hinanden.
 */
export function aloneInClusterRules(student, group, { idCol, rules = [], allStudents = [] }) {
    const byId = buildIndex(allStudents, idCol);
    const studId = String(student[idCol] ?? '').trim();
    const out = [];
    const seen = new Set();
    for (const r of (rules || [])) {
        if ((r?.type || r?.name) !== RULE_TYPES.CLUSTER) continue;
        const col = r.column || r.attribute;
        if (!col || seen.has(col)) continue;
        seen.add(col);
        const studVal = normValue(student[col]);
        if (studVal === null) continue;
        // Har gruppen en anden, der sidder der, med samme værdi? Så holder reglen.
        const company = (group.members || []).some(m => {
            const mIdStr = memberIdStr(m);
            if (mIdStr === studId || !isPresentMember(mIdStr, byId)) return false;
            const mate = byId.get(mIdStr);
            return !!mate && normValue(mate[col]) === studVal;
        });
        if (company) continue;
        // Findes der overhovedet en anden i klassen i dag med samme værdi?
        const others = (Array.isArray(allStudents) ? allStudents : []).some(row =>
            row && !row._excluded
            && String(row[idCol] ?? '').trim() !== studId
            && normValue(row[col]) === studVal);
        if (others) out.push({ column: col, value: String(student[col]).trim() });
    }
    return out;
}

/**
 * Id'erne på dem i `group`, eleven skal undgå (undgåelses-aftalerne). Eleven
 * er aldrig i konflikt med sig selv. Det tæller, når en fraværende, der
 * stadig står i gruppen, sættes tilbage.
 *
 * BEMÆRK at fraværende medlemmer tæller MED her, i modsætning til de tre
 * andre niveauer. `brokenSeparations()` i groups.js gør det modsatte, men
 * den beskriver lokalet i dag (badget på gruppekortet). En undgåelse er en
 * beslutning om gruppens sammensætning, og stamgrupperne lever videre efter
 * timen, så efternøleren må ikke sættes ved en fraværende, eleven skal
 * undgå.
 */
export function separationConflictIds(student, group, { idCol, separations = [] }) {
    const studId = String(student[idCol]).trim();
    const ids = [];
    group.members.forEach(m => {
        const mIdStr = memberIdStr(m);
        if (mIdStr === studId) return;
        if (separations.some(sep => sep.ids.includes(studId) && sep.ids.includes(mIdStr))) {
            ids.push(mIdStr);
        }
    });
    return ids;
}

/**
 * De elever, `student` har en "Skal sammen"-aftale med, og som IKKE sidder i
 * `group`. Tom liste betyder, at aftalen er hel, også når eleven slet ingen
 * aftale har.
 *
 * Bruges to steder: til at trække eleven hen til sine egne (niveau 1) og til
 * at sige det højt, hvis eleven alligevel må placeres et andet sted, fx fordi
 * de andre sidder i en låst gruppe.
 *
 * `ctx.togetherComponents` er de færdige aftale-klynger med overlap samlet
 * (`mergeTogether()` i together.js). BEMÆRK at fravær IKKE filtreres fra her,
 * i modsætning til gruppedannelsen: modalen er lavet til at sætte en fraværende
 * tilbage, så eleven er stadig markeret fraværende, mens placeringen regnes
 * ud, og en fraværende partner sidder stadig i sin gruppe. Samme afvejning som
 * `separationConflictIds()` gør rede for.
 */
export function partnersOutside(student, group, { idCol, togetherComponents = [] }) {
    const studId = String(student[idCol]).trim();
    const component = togetherComponents.find(ids => ids.some(id => String(id).trim() === studId));
    if (!component) return [];
    const inGroup = new Set((group.members || []).map(memberIdStr));
    return component
        .map(id => String(id).trim())
        .filter(id => id !== studId && !inGroup.has(id));
}

/**
 * De elever, `student` har en "Skal sammen"-aftale med, og som SIDDER i
 * `group`: modstykket til partnersOutside(). Bruges af LatecomerModal til at
 * sige, at det var aftalen, der trak eleven over på det andet hold, når Opdel
 * må brydes.
 */
export function partnersInGroup(student, group, { idCol, togetherComponents = [] }) {
    const studId = String(student[idCol]).trim();
    const component = togetherComponents.find(ids => ids.some(id => String(id).trim() === studId));
    if (!component) return [];
    const inGroup = new Set((group.members || []).map(memberIdStr));
    return component
        .map(id => String(id).trim())
        .filter(id => id !== studId && inGroup.has(id));
}

/**
 * Balancér, Ensartede og Saml på en RANGERET tekstkolonne ("Lav < Middel <
 * Høj"). Gruppedannelsen regner dem med rangen 1, 2, 3: buildEngineInput
 * sender trinene til motoren, som selv giver hvert trin sit tal. Læst direkte
 * er `cellNumber("Høj")` ingenting, og reglen ville blive sprunget over.
 *
 * Derfor samme trin her som i motorens input (`rankSteps()` i
 * columnOrders.js, som både `applyColumnOrders()` og buildEngineInput
 * bruger), så "hvad tæller som rangeret" (store/små bogstaver, mellemrum,
 * dubletter, ét trin, en rangering ingen elev rammer) ikke kan drive fra
 * gruppedannelsen. Rækkerne kopieres. Klassens egne rækker røres ikke.
 *
 * Eleven sendes med i rækkerne, hvis kalderen ikke allerede har eleven dér
 * (unit-testene gør det tit), så eleven også får sin rang.
 */
function rankForPlacement(student, rules, allStudents, columnOrders) {
    if (!columnOrders) return { rules, allStudents, student };
    const at = allStudents.indexOf(student);
    const rows = at === -1 ? [...allStudents, student] : allStudents;
    const ranked = applyColumnOrders(rows, rules, columnOrders);
    if (ranked.data === rows) return { rules, allStudents, student };
    return {
        rules: ranked.rules,
        allStudents: at === -1 ? ranked.data.slice(0, -1) : ranked.data,
        student: ranked.data[at === -1 ? ranked.data.length - 1 : at],
    };
}

/**
 * Den ulåste stamgruppe, der husker en elev lagt i papirkurven (`absentIds`,
 * se rememberAbsent i useDragDrop.js), eller null. En elev har kun én
 * stamgruppe, så den første gruppe, der husker hende, er hendes. Bruges som
 * `homeGroup` (niveau 6), når eleven kommer igen.
 *
 * @param {Array}  groups  stamgrupperne
 * @param {string} idStr   elevens id (trimmet streng)
 */
export function rememberedHomeGroup(groups, idStr) {
    for (const g of groups || []) {
        if (!g || g.locked || !Array.isArray(g.absentIds)) continue;
        if (g.absentIds.some(a => memberIdStr(a) === idStr)) return g;
    }
    return null;
}

/**
 * Rækkefølgen, de valgte efternølere sættes ind i (574. gennemsyn): først dem,
 * der har en gruppe at komme tilbage til (de står i den, eller den husker dem,
 * se rememberedHomeGroup), derefter de helt nye. Eleverne placeres én ad
 * gangen, og en ny elev går til den mindste gruppe. Kom hun først, tog hun
 * pladsen efter en fraværende, som så kom tilbage oveni eller blev flyttet.
 * Ellers er rækkefølgen uændret.
 *
 * @param {Array} ids     de valgte elevers id'er
 * @param {Array} groups  de grupper, eleverne kan høre til i
 */
export function returningFirst(ids, groups) {
    const own = new Set();
    for (const g of groups || []) {
        for (const m of [...(g?.members || []), ...(Array.isArray(g?.absentIds) ? g.absentIds : [])]) own.add(memberIdStr(m));
    }
    const hasOwn = id => own.has(memberIdStr(id));
    return [...ids.filter(hasOwn), ...ids.filter(id => !hasOwn(id))];
}

/**
 * Rækkefølgen, vinduet sætter de valgte elever ind i (578. gennemsyn):
 *
 * 1. Dem, der har en gruppe at komme tilbage til (returningFirst).
 * 2. Nye elever med en "Skal sammen"-partner, der er valgt eller allerede
 *    sidder i en gruppe. En aftale samles, så partnerne følger hinanden: kom
 *    en fri elev imellem dem, tog den frie måske pladsen ved siden af den
 *    første, og den anden kom oveni.
 * 3. De frie nye elever, som kan stå hvor som helst.
 *
 * Uden aftaler er det præcis returningFirst.
 *
 * @param {Array} ids                 de valgte elevers id'er
 * @param {Array} groups              de grupper, eleverne kan høre til i
 * @param {Array} togetherComponents  aftalerne med overlap samlet (mergeTogether)
 */
export function placementOrder(ids, groups, togetherComponents = []) {
    const ordered = returningFirst(ids, groups);
    if (!togetherComponents.length) return ordered;
    const seated = new Set();
    const own = new Set();
    for (const g of groups || []) {
        for (const m of g?.members || []) { seated.add(memberIdStr(m)); own.add(memberIdStr(m)); }
        for (const m of (Array.isArray(g?.absentIds) ? g.absentIds : [])) own.add(memberIdStr(m));
    }
    const chosen = new Set(ordered.map(memberIdStr));
    const componentOf = id => togetherComponents.find(c => c.some(x => String(x).trim() === id));
    const returning = [];
    const bound = new Map();   // aftale → dens nye elever, i den valgte rækkefølge
    const free = [];
    for (const id of ordered) {
        const idStr = memberIdStr(id);
        if (own.has(idStr)) { returning.push(id); continue; }
        const component = componentOf(idStr);
        const partner = component?.some(x => {
            const other = String(x).trim();
            return other !== idStr && (chosen.has(other) || seated.has(other));
        });
        if (!partner) { free.push(id); continue; }
        if (!bound.has(component)) bound.set(component, []);
        bound.get(component).push(id);
    }
    return [...returning, ...[...bound.values()].flat(), ...free];
}

/**
 * De "Skal sammen"-partnere, der er valgt i samme tryk og endnu ikke står i
 * nogen gruppe. De bliver trukket hen til eleven bagefter (niveau 1), så
 * elevens gruppe er også deres.
 *
 * Kun for en elev uden egen gruppe (`homeGroup`): en tilbagevendende skal
 * ikke flyttes væk fra sin gruppe på tavlen, fordi en ny partner kommer.
 *
 * @returns {Array<object>} partnernes elevrækker
 */
function waitingPartners(student, groups, { idCol, waiting = [], homeGroup = null, togetherComponents = [], allStudents = [] }) {
    if (homeGroup || !waiting.length || !togetherComponents.length) return [];
    const queue = new Set(waiting.map(id => String(id).trim()));
    const partners = partnersOutside(student, { members: [] }, { idCol, togetherComponents })
        .filter(id => queue.has(id) && !groups.some(g => (g.members || []).some(m => memberIdStr(m) === id)));
    if (!partners.length) return [];
    const byId = buildIndex(allStudents, idCol);
    return partners.map(id => byId.get(id)).filter(Boolean);
}

/**
 * Hvad afgjorde, at eleven måtte sættes i en gruppe med en konflikt (en
 * undgåelse eller en Adskil)? Svarer
 *
 * - 'agreement': en "Skal sammen"-aftale trak eleven derhen.
 * - null: der var ingen bedre plads.
 *
 * Emnerne kan ikke være grunden: de står under undgåelserne og Adskil (576.).
 *
 * Kald den, FØR eleven sættes ind i gruppen. Beskeden i vinduet sagde før
 * altid "ingen bedre plads" ved Adskil og ved en aftale, også når der var en.
 *
 * @param {(group: object) => boolean} hasConflict  har gruppen den konflikt?
 */
export function conflictReason(student, groups, ctx, hasConflict) {
    // ALLE de lige gode grupper skal være fri for konflikten, ikke kun den,
    // lodtrækningen rammer: en undgåelse og en Adskil vejer det samme, så to
    // grupper med hver sin konflikt kan stå lige (579. gennemsyn).
    const openWith = extra => {
        const best = bestGroups(student, groups, { ...ctx, ...extra });
        return best.length > 0 && !best.some(hasConflict);
    };
    const seatedPartner = groups.some(g => partnersInGroup(student, g, ctx).length > 0);
    if ((seatedPartner || waitingPartners(student, groups, ctx).length)
        && openWith({ classTopics: [], togetherComponents: [] })) return 'agreement';
    return null;
}

/**
 * Find den bedste ulåste gruppe til `student`.
 *
 * @param {object} student     - elevens række i klassens data
 * @param {Array}  groups      - alle grupper (en låst gruppe vælges aldrig,
 *                               men dens medlemmer TÆLLER med i emne-optællingen
 *                               som i generation.js' LPT, der begynder
 *                               optællingen med de låste grupper)
 * @param {object} ctx         - { idCol, rules, separations, classTopics, allStudents,
 *                               togetherComponents, sourceById, columnOrders }
 *                               `togetherComponents`: færdige aftale-klynger
 *                               (se partnersOutside). `sourceById`: Map fra
 *                               elev-id til kilde-mærke i matrix-visningen,
 *                               samme mærke, motoren lægger i
 *                               __MatrixSource__. Begge er valgfri.
 *                               `columnOrders`: klassens rangering af
 *                               tekstkolonner (Lav < Middel < Høj). Se
 *                               rankForPlacement() ovenfor.
 *                               `homeGroup`: gruppen, en tilbagevendende
 *                               elev stod i (samme objekt som i `groups`);
 *                               den vinder over emnet, gruppestørrelsen og de bløde regler (niveau 6).
 *                               `maxGroupSize`: det største antal elever,
 *                               opskriften tillader i en gruppe (fx 5 ved
 *                               "4 elever, én elev ekstra"). Se clusterRoom().
 *                               `pending`: hvor mange valgte elever, der
 *                               venter efter denne og ikke står i en gruppe
 *                               (valgfri). Se clusterRoomCheck().
 *                               `waiting`: id'erne på de valgte elever, der
 *                               sættes ind efter denne (valgfri). Er en af
 *                               dem elevens partner, vælges der for begge.
 *                               Se waitingPartners().
 * @returns den valgte gruppe, eller null når ingen gruppe er ulåst
 */
export function findBestGroup(student, groups, ctx) {
    const best = bestGroups(student, groups, ctx);
    const random = ctx.random || Math.random;

    // Står flere grupper 100 % lige, trækkes der lod, så en efternøler ikke
    // altid går til Gruppe 1. Kun helt ens scorer tæller: er én gruppe bare
    // en smule bedre, vinder den stadig.
    return best[Math.floor(random() * best.length)] ?? null;
}

/** ALLE ulåste grupper med den højeste score (tom liste, hvis ingen er ulåst). */
function bestGroups(student, groups, ctx) {
    const scorer = makeUnitScorer(student, groups, ctx);
    let best = [];
    let bestScore = null;
    (scorer?.unlocked || []).forEach(g => {
        const score = scorer.score(g);
        const cmp = bestScore ? compareLevels(score, bestScore) : 1;
        if (cmp > 0) { bestScore = score; best = [g]; }
        else if (cmp === 0) best.push(g);
    });
    return best;
}

// Det, der lægges sammen for eleven og de ventende partnere. Emnet og
// størrelsen er de samme for dem alle, og Skal sammen er deres fælles aftale.
const UNIT_LEVELS = [L_AGGREGATE, L_STRICT, L_AVOID, L_PREFER, L_CLUSTER, L_RULES];

/**
 * Som makeScorer, men eleven og de ventende partnere scores som en enhed:
 * hvert niveau i UNIT_LEVELS er summen for dem alle. Uden ventende partnere
 * er det præcis makeScorer.
 */
function makeUnitScorer(student, groups, ctx) {
    const partners = groups?.length ? waitingPartners(student, groups, ctx) : [];
    if (!partners.length) return makeScorer(student, groups, ctx);
    const unitCtx = { ...ctx, unitExtra: partners.length };
    const scorers = [student, ...partners].map(s => makeScorer(s, groups, unitCtx));
    if (!scorers[0]) return null;
    return {
        unlocked: scorers[0].unlocked,
        score: g => {
            const [own, ...rest] = scorers.map(s => s.score(g));
            for (const level of UNIT_LEVELS) for (const r of rest) own[level] += r[level];
            return own;
        },
    };
}

/**
 * Forberedelsen til findBestGroup: alt, der kun afhænger af eleven og
 * klassen, regnes én gang. Svarer `{ unlocked, score(g) }`, hvor `score(g)`
 * er gruppens score (én plads pr. niveau, se L_ ovenfor), som om eleven blev
 * sat ind i `g`. Svarer null, når ingen gruppe er ulåst.
 *
 * Bruges også af improveClusterPlacements(), som skal kunne spørge "hvordan
 * står eleven i DEN gruppe" uden at vælge en.
 */
function makeScorer(student, groups, ctx) {
    if (!groups?.length) return null;

    const unlocked = groups.filter(g => !g.locked);
    if (!unlocked.length) return null;

    // `random` kan sættes af testene, så lodtrækningen nedenfor bliver
    // forudsigelig. I appen er det altid Math.random.
    const { idCol, separations = [], togetherComponents = [], sourceById = null,
            preferGroups = [] } = ctx;
    // Rækker, regler og eleven selv, med rang-kolonner, hvis klassen har
    // rangeret en tekstkolonne, som en tal-regel bruger.
    const { rules, allStudents, student: stud } = rankForPlacement(
        student, ctx.rules || [], ctx.allStudents || [], ctx.columnOrders);
    student = stud;
    const classTopics = (ctx.classTopics || []).filter(t => t && String(t).trim());
    const byId = buildIndex(allStudents, idCol);

    // Elever pr. GRUPPE i hvert emne, talt i ALLE grupper (låste og ulåste).
    // Pr. gruppe, ikke i alt: med 6 grupper og 4 emner giver motoren emnerne
    // 2, 2, 1 og 1 gruppe, og et emne med én gruppe har altid færrest elever
    // i alt. Talt i alt hobede efternølerne sig op dér, og grupperne voksede
    // til 6 og 7 uden et ord (workflow-gennemsynet 12/12). Emnet slås op med
    // findTopicIndex, så forskelle i store/små bogstaver mellem klassens
    // emneliste og gruppens emne ikke stille slår prioriteringen fra.
    let topicTotals = null;
    let maxTopicTotal = 0;
    if (classTopics.length > 0) {
        const sums = classTopics.map(() => 0);
        const counts = classTopics.map(() => 0);
        groups.forEach(g => {
            const idx = findTopicIndex(classTopics, g.topic);
            if (idx === -1) return;
            sums[idx] += countPresent(g, byId);
            counts[idx] += 1;
        });
        // Har ingen gruppe et af klassens emner, er der intet at fordele efter.
        if (counts.some(Boolean)) {
            topicTotals = sums.map((n, i) => (counts[i] ? n / counts[i] : 0));
            maxTopicTotal = Math.max(...topicTotals);
        }
    }

    // Reglerne sorteres ÉN gang i stedet for pr. gruppe. En regel på en kolonne
    // eleven ikke har svaret i, kan ikke sige noget om, hvor eleven hører
    // hjemme, og ryger fra her. Det gælder alle tre bunker.
    const tieRules = [];      // niveau 9: svag retning (fordel/klyng/saml)
    const numericRules = [];  // niveau 9: Balancér og Ensartede
    const hardRules = [];     // niveau 2, 3 og 5: Opdel og Adskil

    // Hvem Balancér skal ligne: de elever, der er HER i dag (plus eleven selv,
    // som kan stå som fraværende, mens eleven sættes tilbage), og under Opdel
    // kun dem på elevens eget hold. Det er det, gruppedannelsen gør:
    // fraværende sendes aldrig med, og under Opdel dannes hvert hold for sig
    // og måles mod sit eget snit (puljens snit, measureBalance i
    // motor/engine/rules.js).
    const studId = String(student[idCol] ?? '').trim();
    const countsHere = row => !row._excluded || String(row[idCol] ?? '').trim() === studId;
    const splitRule = rules.find(r => (r.type || r.name) === RULE_TYPES.AGGREGATE);
    const splitCol = splitRule ? (splitRule.column || splitRule.attribute) : null;
    const studSplit = splitCol ? normValue(student[splitCol]) : null;

    for (const r of rules) {
        const col = r.column || r.attribute;
        if (!col) continue;
        const type = r.type || r.name;

        if (type === RULE_TYPES.BALANCE || type === RULE_TYPES.MINIMIZEDIFF) {
            const studNum = cellNumber(student[col]);
            if (studNum === null) continue;
            // Tærsklen for "tæt på" skal betyde det samme på en 1-12-skala og
            // en 0-100-skala, så afstanden måles som en andel af klassens
            // spændvidde, som motorens tærskel. Spændvidden regnes over hele
            // klassen, snittet kun over elevens hold (se `countsHere` ovenfor),
            // også som i motoren.
            let min = Infinity;
            let max = -Infinity;
            let sum = 0;
            let count = 0;
            for (const row of allStudents) {
                if (!row || !countsHere(row)) continue;
                const v = cellNumber(row[col]);
                if (v === null) continue;
                if (v < min) min = v;
                if (v > max) max = v;
                if (studSplit !== null && normValue(row[splitCol]) !== studSplit) continue;
                sum += v;
                count += 1;
            }
            if (!count) continue;
            const range = max - min;
            numericRules.push({
                col,
                studNum,
                range: range > 0 ? range : 1,
                targetMean: sum / count,
                balance: type === RULE_TYPES.BALANCE,
            });
            continue;
        }

        const studVal = normValue(student[col]);
        if (studVal === null) continue;

        if (type === RULE_TYPES.AGGREGATE) {
            hardRules.push({ col, studVal, aggregate: true });
        } else if (type === RULE_TYPES.SEPARATE || type === RULE_TYPES.STRICT_SEPARATE) {
            // Samlet nedenfor via separateRulesFor, samme udvalg som advarslen.
            continue;
        } else if (type === RULE_TYPES.DISTRIBUTE) {
            tieRules.push({ col, studVal, weight: -1 });
        } else if (type === RULE_TYPES.CLUSTER) {
            tieRules.push({ col, studVal, weight: 2 });
        } else if (type === RULE_TYPES.GROUP_SORT) {
            // Saml trækker samme vej som Klyng, men blødere. I motoren er
            // Klyng et af de tunge trin og Saml det nederste (levelPlan).
            tieRules.push({ col, studVal, weight: 1 });
        }
    }
    for (const r of separateRulesFor(student, rules)) {
        hardRules.push({ col: r.col, wanted: r.wanted, aggregate: false, strict: r.strict });
    }

    // Elevens aftale-partnere, hentet én gang, ikke pr. gruppe. Den tomme
    // gruppe som andet argument giver netop "alle partnere", uanset hvor de
    // sidder.
    const allPartners = togetherComponents.length
        ? partnersOutside(student, { members: [] }, { idCol, togetherComponents })
        : [];

    // Klyng-reglerne, eleven har en værdi i: én pr. kolonne (niveau 7¾).
    const clusterCols = [];
    for (const r of rules) {
        if ((r?.type || r?.name) !== RULE_TYPES.CLUSTER) continue;
        const col = r.column || r.attribute;
        if (!col || clusterCols.some(c => c.col === col)) continue;
        const studVal = normValue(student[col]);
        if (studVal !== null) clusterCols.push({ col, studVal });
    }
    const hasRoom = clusterCols.length
        ? clusterRoomCheck(unlocked, byId, ctx.maxGroupSize, ctx.pending, ctx.unitExtra)
        : () => false;

    // Kommer der ingen andre nye med, som eleven kan sidde sammen med?
    const mayEndAlone = !(ctx.pending > 0) && !(ctx.unitExtra > 0);

    // Elevens Gerne med én af-aftaler, hentet én gang. ids[0] er
    // hovedpersonen, resten er makkerne (som i engineInput.js).
    const preferWishes = preferWishesFor(student, idCol, preferGroups);

    // Elevens eget kilde-mærke i matrix-visningen. `null` betyder "ingen
    // matrix" eller "eleven står ikke i nogen stamgruppe", og så er der ingen
    // kilde at sprede.
    const studentSource = sourceById
        ? (sourceById.get(String(student[idCol]).trim()) ?? null)
        : null;

    // Hvor mange i gruppen kommer fra elevens egen stamgruppe? (matrix)
    const sameSourceIn = g => g.members.map(memberIdStr)
        .filter(id => isPresentMember(id, byId) && sourceById.get(id) === studentSource).length;

    const score = g => {
        const score = new Array(LEVELS).fill(0);
        const present = countPresent(g, byId);
        // Ville eleven sidde alene her, fordi de andre er væk? (621.)
        const lonely = mayEndAlone && g !== ctx.homeGroup && everyoneAway(g, byId, studId);

        // Niveau 1: Skal sammen. Hver partner, der allerede sidder her, trækker
        // eleven hen til gruppen. Kan aftalen ikke opfyldes (partneren sidder
        // i en LÅST gruppe, som ikke er en kandidat), vinder ingen gruppe
        // noget her, og LatecomerModal siger det højt bagefter.
        if (allPartners.length) {
            const here = new Set((g.members || []).map(memberIdStr));
            score[L_TOGETHER] = allPartners.filter(id => here.has(id)).length;
        }

        // Niveau 7 og 4: emnet med færrest elever eller, i matrix-visningen,
        // den gruppe, der ikke i forvejen har en elev fra samme stamgruppe.
        if (topicTotals) {
            const idx = findTopicIndex(classTopics, g.topic);
            // En gruppe uden emne (typisk lige tilføjet) er sit eget emne og
            // tæller sine egne elever. Før fik den 0 point, som det mest
            // fyldte emne, og kunne stå tom, mens de andre voksede
            // (gennemgang 22/12 2026).
            score[L_TOPIC] = maxTopicTotal - (idx !== -1 ? topicTotals[idx] : present);
        } else if (sourceById && studentSource !== null) {
            // Matrixens hele pointe: én fra hver stamgruppe. Motoren har det
            // som sit eget trin ("kilderne") ud fra matrix-delen af input, som
            // ikke er en regel i lærerens liste, så her genskabes det ud fra
            // kilde-mærkerne, kalderen sender med (matrixSourceById).
            const mixed = lonely ? unlocked.filter(o => !everyoneAway(o, byId, studId)) : [];
            // Er alle i gruppen væk, er der ingen at blande med, og så er den
            // ikke bedre end den bedste af de andre (621.).
            score[L_SOURCE] = -(mixed.length ? Math.min(...mixed.map(sameSourceIn)) : sameSourceIn(g));
        }

        // Niveau 2, 3 og 5: Opdel, "Adskil altid" og Adskil. Alle måles på
        // dem, der sidder der.
        for (const r of hardRules) {
            const counts = new Map();
            let matching = 0;
            let valued = 0;
            for (const m of g.members) {
                const mIdStr = memberIdStr(m);
                if (!isPresentMember(mIdStr, byId)) continue;
                const mate = byId.get(mIdStr);
                if (!mate) continue;
                const mv = normValue(mate[r.col]);
                if (mv === null) continue;
                valued++;
                if (r.aggregate) counts.set(mv, (counts.get(mv) || 0) + 1);
                else if (r.wanted.has(mv)) matching++;
            }
            if (r.aggregate) {
                // "Hvor mange sidder ved det forkerte bord". Motoren kan ikke
                // bryde Opdel (puljerne dannes hver for sig), men her er
                // grupperne allerede dannet, så det måles. Forskellen FØR og
                // EFTER eleven sættes ind er det, placeringen koster.
                const before = valued ? valued - Math.max(...counts.values()) : 0;
                counts.set(r.studVal, (counts.get(r.studVal) || 0) + 1);
                const after = (valued + 1) - Math.max(...counts.values());
                score[L_AGGREGATE] -= after - before;
            } else {
                // "Adskil": højst én med værdien pr. gruppe. Sidder der en i
                // forvejen, er pladsen her et brud. En almindelig Adskil vejer
                // som en undgåelse (samme slags ønske); "Adskil altid" vejer
                // over undgåelserne og stamgrupperne, som i motoren.
                score[r.strict ? L_STRICT : L_AVOID] -= matching;
            }
        }

        // Niveau 5: undgåelser. Blødt: et højere hensyn kan tvinge det, og så
        // advarer LatecomerModal i stedet for at blokere.
        score[L_AVOID] -= separationConflictIds(student, g, { idCol, separations }).length;

        // Niveau 7½: Gerne med én af. Hver aftale, der bliver opfyldt af, at
        // eleven sættes her, tæller én. Fraværende i gruppen tæller med, som
        // ved Skal sammen: gruppen er deres, også i dag.
        if (preferWishes.length) {
            const here = new Set((g.members || []).map(memberIdStr));
            score[L_PREFER] = preferWishes.filter(w => w.fulfilledBy(here)).length;
        }

        // Niveau 7¾: Klyng. Én for hver Klyng-regel, hvor en anden, der
        // sidder i gruppen, har elevens værdi. Kun når gruppen har plads
        // (`hasRoom`, clusterRoomCheck), ellers ville Klyng kunne gøre én gruppe ved med at
        // vokse, mens de andre står små.
        if (clusterCols.length && hasRoom(present)) {
            let kept = 0;
            for (const c of clusterCols) {
                const company = g.members.some(m => {
                    const mIdStr = memberIdStr(m);
                    if (!isPresentMember(mIdStr, byId)) return false;
                    const mate = byId.get(mIdStr);
                    return !!mate && normValue(mate[c.col]) === c.studVal;
                });
                if (company) kept++;
            }
            score[L_CLUSTER] = kept;
        }

        // Niveau 8: helst den mindste gruppe (balance inden for emnet).
        score[L_SIZE] = -present;

        // Niveau 9: reglerne (Fordel spreder, Klyng og Saml samler).
        //
        // Leddet afgør KUN, når alt ovenfor står lige (eget niveau), så
        // reglerne aldrig kan overtrumfe "mindste gruppe".
        //
        // Hver regel måles som en ANDEL (0-1) af gruppens medlemmer og vægtes
        // 1 for fordel og 2 for klyng. Leddet er gennemsnittet (0-1), så
        // mange regler ikke vejer mere end få.
        //
        // For Klyng og Saml er nævneren de medlemmer, der SIDDER DER og HAR
        // svaret: en gruppe på seks, hvor to celler er tomme, skal måles på de
        // fire, der har et svar. Fordel tæller derimod ELEVER med værdien, som
        // motoren (fairDeviation i motor/engine/rules.js). Grupperne er lige
        // store her (niveau 8), så dér er nævneren gruppens størrelse. Før gik
        // en dreng til gruppen med to drenge og fem svar frem for den med én
        // dreng og to svar (579. gennemsyn).
        let ruleScore = 0;
        let ruleWeight = 0;
        for (const r of tieRules) {
            let sameCount = 0;
            let valued = 0;
            for (const m of g.members) {
                const mIdStr = memberIdStr(m);
                if (!isPresentMember(mIdStr, byId)) continue;
                const mate = byId.get(mIdStr);
                if (!mate) continue;
                const mv = normValue(mate[r.col]);
                if (mv === null) continue;
                valued++;
                if (mv === r.studVal) sameCount++;
            }
            // Ingen at måle på: hverken en tom gruppe eller en gruppe, hvor
            // ingen har svaret, siger noget om, hvor eleven hører hjemme. Den
            // tomme gruppe er i forvejen den mest attraktive via "mindste
            // gruppe" og skal ikke straffes her.
            const outOf = r.weight < 0 ? present : valued;
            const ratio = outOf > 0 ? sameCount / outOf : 0;
            const weight = Math.abs(r.weight);
            ruleScore += ratio * r.weight;
            ruleWeight += weight;
        }
        // Balancér og Ensartede måler tal og har ingen "samme værdi" at tælle.
        // De regnes som en NÆRHED i 0-1: hvor tæt kommer gruppen på sit mål,
        // hvis eleven sættes ind her. Samme 0-1-skala som de kategoriske, så
        // loftet på hele leddet stadig holder.
        for (const r of numericRules) {
            const vals = [];
            for (const m of g.members) {
                const mIdStr = memberIdStr(m);
                if (!isPresentMember(mIdStr, byId)) continue;
                const mate = byId.get(mIdStr);
                if (!mate) continue;
                const v = cellNumber(mate[r.col]);
                if (v !== null) vals.push(v);
            }
            // En tom gruppe (eller en uden tal) siger intet om, hvor eleven
            // hører hjemme, og skal ikke straffes for det. Samme valg som de
            // kategoriske regler ovenfor.
            if (!vals.length) continue;
            const meanWith = (vals.reduce((a, b) => a + b, 0) + r.studNum) / (vals.length + 1);
            // Balancér: gruppens gennemsnit skal ligne klassens (under Opdel: holdets).
            // Ensartede: gruppen skal ligne sig selv, altså eleven skal ligne
            // dem, der sidder der.
            const target = r.balance ? r.targetMean : (vals.reduce((a, b) => a + b, 0) / vals.length);
            const distance = Math.abs((r.balance ? meanWith : r.studNum) - target) / r.range;
            ruleScore += Math.max(0, 1 - distance);
            ruleWeight += 1;
        }
        if (ruleWeight > 0) score[L_RULES] = ruleScore / ruleWeight;

        // Niveau 6: elevens egen gruppe. En fraværende, der er meldt væk med
        // fluebenet, bliver stående i sin gruppe; LatecomerModal tager eleven
        // ud lige før placeringen og giver gruppen med her som `homeGroup`.
        // En ny elev, der er den eneste, der skal have plads, sættes ikke
        // alene i en gruppe, hvor alle er væk (621.). Kommer der flere efter
        // (`pending`), eller følger en partner med (`unitExtra`), kan de
        // sidde der sammen; settlePlacements() samler op, hvis de ikke gør.
        if (ctx.homeGroup && g === ctx.homeGroup) score[L_HOME] = 1;
        else if (lonely) score[L_HOME] = -1;

        return score;
    };

    return { unlocked, score };
}

/**
 * Hvor mange elever må en gruppe højst have, før Klyng ikke længere må
 * trække en efternøler derhen? Klyng må fylde en gruppe op til dette tal
 * (eleven medregnet), ikke længere.
 *
 * - Kender kalderen opskriftens loft (`maxGroupSize`, fx 5 ved "4 elever,
 *   én elev ekstra"), bruges det. Også når en gruppe allerede er større
 *   (fx fordi læreren har flyttet elever): én for stor gruppe må ikke give
 *   de andre lov til at vokse forbi opskriften (workflow-gennemsynet 12/12).
 * - Ellers (antal grupper eller matrix): den største gruppe, der sidder der
 *   i dag. Klyng må fylde en mindre gruppe op, men aldrig gøre en gruppe
 *   større end den største.
 * - Men altid mindst den mindste gruppe plus én. Står alle grupper på loftet
 *   (eller, uden loft, lige store), må eleven gøre en af dem større uanset
 *   hvad, og så vælger Klyng blandt de mindste. Ellers var Klyng helt slået
 *   fra, og en blød regel som Fordel kunne sætte eleven alene med sin værdi,
 *   uden at nogen gruppe blev mindre (371. gennemsyn). Er én gruppe mindre end
 *   de andre, er det stadig kun den, der har plads.
 *
 * @returns {number} loftet; en gruppe med `present < loft` har plads
 */
export function clusterRoom(groups, byId, maxGroupSize) {
    let largest = 0;
    let smallest = Infinity;
    for (const g of groups || []) {
        const n = countPresent(g, byId);
        largest = Math.max(largest, n);
        smallest = Math.min(smallest, n);
    }
    const cap = Number(maxGroupSize);
    const room = Number.isFinite(cap) && cap >= 1 ? cap : largest;
    return Number.isFinite(smallest) ? Math.max(room, smallest + 1) : room;
}

/**
 * Har en gruppe med `n` elever plads til, at Klyng trækker eleven derhen?
 * Svarer en funktion `n => true/false`.
 *
 * Som regel er svaret bare `n < clusterRoom(...)`. Men vinduet placerer de
 * valgte elever én ad gangen, og `pending` er antallet, der venter efter
 * denne (og ikke allerede står i en gruppe). Kan de ikke alle være under
 * loftet, ender nogle grupper alligevel over det. Uden at vide det fyldte
 * de første efternølere de små grupper op uden selskab, og de sidste kom
 * bagefter i en fuld gruppe, også uden selskab (efternøler-målingen 13/12:
 * 19 af 25 forsøg, nu 9).
 *
 * Så må Klyng bruge de pladser over loftet, som en jævn fordeling giver:
 * med `total` elever i `G` grupper ender `big` grupper på `hi` og resten på
 * `hi - 1`. En gruppe på `hi - 1` har plads, så længe færre end `big`
 * grupper allerede står på `hi`. Ingen gruppe kommer over `hi`, og når alle
 * er placeret, er størrelserne lige så jævne som uden Klyng.
 *
 * `unitExtra` er antallet af ventende partnere, der følger med eleven
 * (makeUnitScorer). Så skal der være plads til dem alle, eller også skal det
 * være en af de mindste grupper.
 */
export function clusterRoomCheck(groups, byId, maxGroupSize, pending, unitExtra = 0) {
    const room = clusterRoom(groups, byId, maxGroupSize);
    if (unitExtra > 0) {
        const smallest = Math.min(...(groups || []).map(g => countPresent(g, byId)));
        return n => n + unitExtra < room || n === smallest;
    }
    const sizes = (groups || []).map(g => countPresent(g, byId));
    const rest = Math.max(0, Math.floor(Number(pending)) || 0);
    const free = sizes.reduce((sum, n) => sum + Math.max(0, room - n), 0);
    // Alle kan være under loftet (eller ingen venter): som altid.
    if (!rest || !sizes.length || free >= 1 + rest) return n => n < room;
    const total = sizes.reduce((a, b) => a + b, 0) + 1 + rest;
    const hi = Math.ceil(total / sizes.length);
    const big = total - sizes.length * (hi - 1);
    const atTop = sizes.filter(n => n >= hi).length;
    return n => n < room || n < hi - 1 || (n === hi - 1 && atTop < big);
}

// Niveauerne over Klyng, emnet undtaget. En elev, som en reparationsrunde
// flytter, må ikke stå dårligere på nogen af dem.
const HIGHER = [L_TOGETHER, L_AGGREGATE, L_STRICT, L_SOURCE, L_AVOID, L_HOME, L_PREFER];

// Tag medlemmet ud og husk både pladsen og selve medlemmet, så det kan
// sættes tilbage uændret, hvis ændringen ikke hjælper.
const take = (g, id) => {
    const at = g.members.findIndex(m => memberIdStr(m) === id);
    const item = at >= 0 ? g.members.splice(at, 1)[0] : id;
    return { at, item };
};
const put = (g, { at, item }) => {
    if (at >= 0 && at <= g.members.length) g.members.splice(at, 0, item);
    else g.members.push(item);
};

/**
 * Svarer en funktion `gruppe → antal, der står alene med deres Klyng-værdi`.
 * Bruges af begge reparationsrunder nedenfor. Uden Klyng-regler altid 0.
 */
function makeAloneCounter(rules, allStudents, byId) {
    // Klyng-kolonnerne og, pr. kolonne, hvor mange i klassen i dag, der har
    // hver værdi. Regnet én gang: runden tæller "alene" mange gange, og med
    // 100+ elever var det for langsomt at slå op pr. medlem.
    const clusterCols = [...new Set(rules
        .filter(r => (r?.type || r?.name) === RULE_TYPES.CLUSTER)
        .map(r => r.column || r.attribute)
        .filter(Boolean))];
    const classCounts = clusterCols.map(col => {
        const counts = new Map();
        for (const row of allStudents) {
            if (!row || row._excluded) continue;
            const v = normValue(row[col]);
            if (v !== null) counts.set(v, (counts.get(v) || 0) + 1);
        }
        return counts;
    });
    // Hvor mange (elev, Klyng-regel), der står alene i gruppen, talt blandt
    // dem, der sidder der. Samme måling som aloneInClusterRules(): alene er
    // den, der har en værdi, som ingen anden i gruppen har, men som mindst én
    // anden i klassen har i dag.
    return g => {
        const rows = [];
        for (const m of (g.members || [])) {
            const mIdStr = memberIdStr(m);
            if (!isPresentMember(mIdStr, byId)) continue;
            const row = byId.get(mIdStr);
            if (row) rows.push(row);
        }
        let n = 0;
        clusterCols.forEach((col, c) => {
            const here = new Map();
            const vals = rows.map(row => normValue(row[col]));
            vals.forEach(v => { if (v !== null) here.set(v, (here.get(v) || 0) + 1); });
            vals.forEach(v => {
                if (v !== null && here.get(v) === 1 && (classCounts[c].get(v) || 0) >= 2) n++;
            });
        });
        return n;
    };
}

/**
 * Reparationsrunden efter vinduets placering (efterløbet til 371.).
 *
 * Vinduet placerer de valgte én ad gangen. Rækkefølgen kan gøre, at en
 * efternøler står alene med sin Klyng-værdi, selvom en anden fordeling af de
 * samme efternølere havde givet selskab (efternøler-målingen 13/12: 9 til 14
 * af 25 forsøg, alle undgåelige). Her prøves to slags små ændringer, der ikke
 * ændrer gruppestørrelserne:
 *
 * - Byt: to efternølere i hver sin gruppe bytter plads.
 * - Flyt: en efternøler flytter fra en gruppe med n elever til en med n - 1
 *   og samme emne. Størrelserne er de samme bagefter, bare på andre grupper.
 *
 * Emnefordelingen og gruppestørrelserne ændres altså ikke. En ændring tages
 * kun, når færre står alene med deres Klyng-værdi i de to grupper (alle, der
 * sidder der, også dem, der sad der i forvejen), og ingen af de flyttede
 * står dårligere på et niveau over Klyng (aftaler, Opdel, Adskil,
 * stamgrupper i matrix, undgåelser, egen gruppe, Gerne med én af). Fordel
 * og de andre bløde regler står under Klyng og kan godt blive lidt dårligere,
 * som når findBestGroup vælger.
 *
 * @param {Array<{student: object, group: object}>} moves  de efternølere, der
 *        må flyttes, og gruppen, hver står i nu (samme objekt som i `groups`).
 *        Kalderen udelader elever, der står i deres egen gruppe, og elever,
 *        som vinduet allerede har advaret om (beskeden ville så nævne den
 *        forkerte gruppe).
 * @param {Array} groups  alle grupper; låste røres ikke
 * @param {object} ctx    samme som til findBestGroup (homeGroup og pending
 *        bruges ikke)
 * @returns {number} antal ændringer. `groups[].members` og `moves[].group`
 *        er rettet, så de passer.
 */
export function improveClusterPlacements(moves, groups, ctx) {
    const rules = ctx?.rules || [];
    if (!rules.some(r => (r?.type || r?.name) === RULE_TYPES.CLUSTER)) return 0;
    const list = (moves || []).filter(m => m?.student && m.group && !m.group.locked);
    if (!list.length) return 0;
    const { idCol } = ctx;
    const allStudents = ctx.allStudents || [];
    const byId = buildIndex(allStudents, idCol);
    const scoreCtx = { ...ctx, homeGroup: null, pending: 0 };
    const idOf = student => String(student[idCol] ?? '').trim();
    const classTopics = (ctx.classTopics || []).filter(t => t && String(t).trim());
    const topicOf = g => (classTopics.length ? findTopicIndex(classTopics, g.topic) : -1);

    const aloneIn = makeAloneCounter(rules, allStudents, byId);
    // Niveauerne over Klyng, emnet undtaget (det ændrer en byt eller flyt
    // ikke). Eleven må ikke stå dårligere på nogen af dem. Elevens scorer
    // gemmes: niveauerne her læser gruppens medlemmer, når der spørges, og
    // forberedelsen (rangeringen af kolonner) er det dyre.
    const scorers = new Map();
    const notWorse = (student, from, to) => {
        if (!scorers.has(student)) scorers.set(student, makeScorer(student, groups, scoreCtx));
        const scorer = scorers.get(student);
        if (!scorer) return false;
        const before = scorer.score(from);
        const after = scorer.score(to);
        return HIGHER.every(l => after[l] >= before[l]);
    };

    // Én ændring ad gangen, den første, der hjælper. Hver ændring gør antallet
    // af elever alene mindre, så løkken stopper. Loftet er en ekstra sikring.
    let changes = 0;
    for (let round = 0; round < 50; round++) {
        let improved = false;
        // Byt to efternølere.
        for (let i = 0; i < list.length && !improved; i++) {
            for (let j = i + 1; j < list.length && !improved; j++) {
                const a = list[i];
                const b = list[j];
                const A = a.group;
                const B = b.group;
                if (A === B) continue;
                const before = aloneIn(A) + aloneIn(B);
                if (!before) continue;
                const aId = idOf(a.student);
                const bId = idOf(b.student);
                const aOut = take(A, aId);
                const bOut = take(B, bId);
                const ok = notWorse(a.student, A, B) && notWorse(b.student, B, A);
                // Byt pladserne: eleven a får b's plads i kortet og omvendt.
                put(B, { at: bOut.at, item: aOut.item });
                put(A, { at: aOut.at, item: bOut.item });
                if (ok && aloneIn(A) + aloneIn(B) < before) {
                    a.group = B;
                    b.group = A;
                    improved = true;
                } else {
                    take(B, aId);
                    take(A, bId);
                    put(A, aOut);
                    put(B, bOut);
                }
            }
        }
        // Flyt én efternøler til en gruppe med én elev mindre og samme emne.
        for (let i = 0; i < list.length && !improved; i++) {
            const a = list[i];
            const A = a.group;
            const sizeA = countPresent(A, byId);
            for (const B of groups) {
                if (improved) break;
                if (B === A || B.locked) continue;
                if (countPresent(B, byId) !== sizeA - 1) continue;
                if (topicOf(B) !== topicOf(A)) continue;
                const before = aloneIn(A) + aloneIn(B);
                if (!before) continue;
                const aId = idOf(a.student);
                const aOut = take(A, aId);
                const ok = notWorse(a.student, A, B);
                put(B, { at: -1, item: aOut.item });
                if (ok && aloneIn(A) + aloneIn(B) < before) {
                    a.group = B;
                    improved = true;
                } else {
                    take(B, aId);
                    put(A, aOut);
                }
            }
        }
        if (!improved) break;
        changes++;
    }
    return changes;
}

/**
 * Gør grupperne lige store igen, når flere efternølere er sat ind (619.
 * gennemsyn i matrixen, 620. også i stamgrupperne).
 *
 * Eleverne placeres én ad gangen, og "én fra hver stamgruppe", Adskil og
 * undgåelserne vejer over størrelsen. Kan Anna stå i Gruppe 1 og 2, og Bo kun i Gruppe 1, så får
 * Gruppe 1 dem begge, hvis Anna kommer først og lodtrækningen giver hende
 * Gruppe 1. Her flyttes nye elever, så ingen gruppe har to flere end en
 * anden, når det kan undgås.
 *
 * Et flyt kan være en kæde: en ny elev går fra den store gruppe til en
 * mellemgruppe, og en anden ny elev går derfra til den lille. Hver kæde gør
 * den store gruppe én mindre og den lille én større. Den tages kun, når ingen
 * flyttet elev står dårligere på et niveau over Klyng, og når ikke flere står
 * alene med deres Klyng-værdi. Har klassen emner, må der heller ikke blive
 * større forskel på, hvor mange elever emnerne har pr. gruppe. Opskriftens
 * største gruppe behøver intet værn: den lille gruppe bliver altid mindst én
 * mindre, end den store var.
 *
 * Kaldes gennem settlePlacements().
 *
 * @param {Array<{student: object, group: object}>} moves  som til
 *        improveClusterPlacements()
 * @param {Array} groups  alle grupper; låste røres ikke
 * @param {object} ctx    samme som til findBestGroup
 * @returns {number} antal kæder. `groups[].members` og `moves[].group` er rettet.
 */
export function evenOutSizes(moves, groups, ctx) {
    const open = (groups || []).filter(g => g && !g.locked);
    const list = (moves || []).filter(m => m?.student && open.includes(m.group));
    if (!list.length || open.length < 2) return 0;
    const { idCol } = ctx;
    const allStudents = ctx.allStudents || [];
    const byId = buildIndex(allStudents, idCol);
    const scoreCtx = { ...ctx, homeGroup: null, pending: 0 };
    const idOf = move => String(move.student[idCol] ?? '').trim();
    const sizeOf = g => countPresent(g, byId);
    const aloneIn = makeAloneCounter(ctx.rules || [], allStudents, byId);
    const aloneSum = gs => gs.reduce((sum, g) => sum + aloneIn(g), 0);
    const scorers = new Map(list.map(m => [m, makeScorer(m.student, groups, scoreCtx)]));

    // Emnerne: forskellen på det emne, der har flest elever pr. gruppe, og det,
    // der har færrest. Låste grupper tæller med, og en gruppe uden emne er sit
    // eget emne, som i makeScorer. Scorerens eget tal (L_TOPIC) kan ikke bruges:
    // det er regnet ud, før nogen blev flyttet.
    const classTopics = (ctx.classTopics || []).filter(t => t && String(t).trim());
    const topicSpread = () => {
        if (!classTopics.length) return 0;
        const byTopic = new Map();
        groups.forEach(g => {
            const idx = findTopicIndex(classTopics, g.topic);
            const key = idx === -1 ? g : idx;
            const t = byTopic.get(key) || { students: 0, groups: 0 };
            t.students += sizeOf(g);
            t.groups += 1;
            byTopic.set(key, t);
        });
        const perGroup = [...byTopic.values()].map(t => t.students / t.groups);
        return Math.max(...perGroup) - Math.min(...perGroup);
    };

    // Elevens score i gruppen, målt uden eleven selv.
    const scoreIn = (move, g) => {
        const id = idOf(move);
        const seated = g.members.some(m => memberIdStr(m) === id);
        const out = seated ? take(g, id) : null;
        const score = scorers.get(move).score(g);
        if (out) put(g, out);
        return score;
    };
    const notWorse = (after, before) => HIGHER.every(l => after[l] >= before[l]);

    // Prøv hele kæden, og rul den tilbage, hvis noget over størrelsen lider.
    const tryChain = chain => {
        const touched = [...new Set(chain.flatMap(({ from, to }) => [from, to]))];
        const members = touched.map(g => g.members.slice());
        const aloneBefore = aloneSum(touched);
        const spreadBefore = topicSpread();
        const before = chain.map(({ move, from }) => scoreIn(move, from));
        chain.forEach(({ move, from, to }) => put(to, { at: -1, item: take(from, idOf(move)).item }));
        // En lille margen, for 10/3 er ikke et helt præcist tal.
        if (aloneSum(touched) <= aloneBefore
            && topicSpread() <= spreadBefore + 1e-9
            && chain.every(({ move, to }, i) => notWorse(scoreIn(move, to), before[i]))) {
            chain.forEach(({ move, to }) => { move.group = to; });
            return true;
        }
        touched.forEach((g, i) => { g.members = members[i]; });
        return false;
    };

    // Den korteste kæde fra `start` til en gruppe med mindst to færre
    // elever. Søger bredt ud: hvilke grupper kan nås med ét flyt, med to osv.
    const shrink = start => {
        const goal = sizeOf(start) - 2;
        const cameBy = new Map([[start, null]]);
        const queue = [start];
        while (queue.length) {
            const from = queue.shift();
            for (const move of list) {
                if (move.group !== from) continue;
                const here = scoreIn(move, from);
                for (const to of open) {
                    if (cameBy.has(to) || !notWorse(scoreIn(move, to), here)) continue;
                    cameBy.set(to, { move, from, to });
                    queue.push(to);
                    if (sizeOf(to) > goal) continue;
                    const chain = [];
                    for (let step = cameBy.get(to); step; step = cameBy.get(step.from)) chain.push(step);
                    if (tryChain(chain)) return true;
                }
            }
        }
        return false;
    };

    // Hver kæde gør to grupper mere ens, så løkken stopper. Loftet er en
    // ekstra sikring.
    let changes = 0;
    while (changes < 50) {
        const largestFirst = open.slice().sort((a, b) => sizeOf(b) - sizeOf(a));
        if (!largestFirst.some(shrink)) break;
        changes++;
    }
    return changes;
}

/**
 * Er en ny elev endt alene i en gruppe, hvor alle andre er væk, findes en ny
 * plads (621., Kenneths ja 25/12 2026). Den første af flere nye må gerne vælge
 * sådan en gruppe, for de næste kan komme efter; her samles den op, hvor de
 * ikke gjorde. To, der sidder alene hver for sig, kan ende sammen.
 *
 * @returns {number} antal flytninger. `groups[].members` og `moves[].group` er rettet.
 */
function seatLonely(moves, groups, ctx) {
    const { idCol } = ctx;
    const byId = buildIndex(ctx.allStudents || [], idCol);
    let changes = 0;
    for (const move of moves || []) {
        if (!move?.student || !move.group || move.group.locked) continue;
        const id = String(move.student[idCol] ?? '').trim();
        if (!everyoneAway(move.group, byId, id)) continue;
        const out = take(move.group, id);
        const target = findBestGroup(move.student, groups, { ...ctx, homeGroup: null, pending: 0, waiting: [] });
        if (!target || target === move.group) { put(move.group, out); continue; }
        put(target, { at: -1, item: out.item });
        move.group = target;
        changes++;
    }
    return changes;
}

/**
 * Runden, når alle de nye elever er sat ind: ingen alene, hvor alle er væk,
 * derefter Klyng, størrelserne og Klyng igen.
 * Bruges af "Tilføj efternøler" og "Opløs gruppen".
 *
 * Klyng vejer over størrelsen, så den kommer først: evenOutSizes() lader ikke
 * flere stå alene, end der gjorde før den. Bagefter kan de nye størrelser have
 * åbnet et byt mere, og Klyng-runden ændrer aldrig størrelserne.
 *
 * @returns {number} antal ændringer. `groups[].members` og `moves[].group` er rettet.
 */
export function settlePlacements(moves, groups, ctx) {
    const seated = seatLonely(moves, groups, ctx);
    const clustered = improveClusterPlacements(moves, groups, ctx);
    const evened = evenOutSizes(moves, groups, ctx);
    const again = evened ? improveClusterPlacements(moves, groups, ctx) : 0;
    // Et flyt kan have taget den ene af to nye, der sad der sammen.
    return seated + clustered + evened + again + seatLonely(moves, groups, ctx);
}

/**
 * Elevens Gerne med én af-aftaler som små prøver: bliver aftalen opfyldt, hvis
 * eleven sættes i en gruppe med disse medlemmer (`here`, et Set af id'er)?
 *
 * - Eleven er hovedperson: opfyldt, når mindst én makker sidder i gruppen.
 * - Eleven er makker: opfyldt (af eleven), når hovedpersonen sidder i gruppen
 *   og ingen af de andre makkere gør. Har hovedpersonen allerede en makker,
 *   ændrer eleven intet.
 *
 * @param {object} student
 * @param {string} idCol
 * @param {Array<{ids: string[]}>} preferGroups  klassens aftaler
 * @returns {Array<{fulfilledBy: (here: Set<string>) => boolean}>}
 */
export function preferWishesFor(student, idCol, preferGroups) {
    const studId = String(student?.[idCol] ?? '').trim();
    if (!studId || !Array.isArray(preferGroups)) return [];
    const wishes = [];
    for (const agreement of preferGroups) {
        const ids = (Array.isArray(agreement?.ids) ? agreement.ids : []).map(id => String(id ?? '').trim());
        const [main, ...rest] = ids;
        const partners = rest.filter(id => id && id !== main);
        if (!main || partners.length === 0) continue;
        if (main === studId) {
            const others = partners.filter(id => id !== studId);
            if (others.length) wishes.push({ fulfilledBy: here => others.some(id => here.has(id)) });
        } else if (partners.includes(studId)) {
            const others = partners.filter(id => id !== studId);
            wishes.push({ fulfilledBy: here => here.has(main) && !others.some(id => here.has(id)) });
        }
    }
    return wishes;
}
