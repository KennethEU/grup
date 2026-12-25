// runHistory.js: de seneste gruppedannelser i denne fane.
//
// Historik-fanen gemmer kun en gruppedannelse, hvis læreren trykker "Gem"
// først. Her lægges et snapshot til side automatisk, hver gang en
// generering er ved at overskrive grupperne.
//
// To ting om designet:
//
// 1. Vi gemmer den udgående tilstand, den der er ved at blive smidt væk.
//    Listen er dermed "kørsler du kan gå tilbage til": der er ingen
//    "nu"-række, og efter den allerførste generering er listen tom.
//
// 2. Et snapshot gemmer alt om kørslen, men gendanner ikke alt. Grupperne og
//    deres emner er resultatet og skrives altid tilbage. Regler, indstillinger
//    og undgåelser er inputtet og gendannes kun, hvis læreren beder om det
//    (`alsoSettings`). Det typiske tilfælde er "jeg rettede en regel,
//    genererede og vil have de gamle grupper tilbage, men beholde min
//    rettelse". Elevrækkerne gendannes aldrig; se hvorfor ved snapshotData().

import { state } from './state.js';
import * as storage from './storage.js';
import { memberDisplayName, memberIdStr, ROW_ID, newUuid, buildStudentIndex } from './students.js';
import { matrixOrigins } from './matrix.js';
import { groupCountText } from './groups.js';
import { mergeClassTopics, classTopicSpelling } from './topics.js';
import { cancelPickUp } from '../../composables/useDragDrop.js';
import * as replay from './replay.js';
import { forgetRunResults } from './setupNotices.js';
import { ruleTypeLabel } from './recipe.js';

// Sidste dannelses noter og mærker. engineRun.js leverer de to
// funktioner (captureLastRun/restoreLastRun), fordi engineRun.js selv
// importerer denne fil. Samme greb som provideRecipeHintIds.
let lastRunState = { capture: () => null, restore: () => false };
export function provideLastRunState(fns) { lastRunState = fns; }

/** Hvor mange kørsler der huskes. Nok til en typisk time. */
export const MAX_RUNS = 5;

/**
 * Dyb kopi via JSON, bevidst ikke structuredClone.
 *
 * structuredClone kaster DataCloneError på en Vue-proxy, og gruppelisterne
 * indeholder proxyer: flere steder i appen skrives `state.storedStandardGroups
 * = [...groups]` (LatecomerModal, addEmptyGroup, deleteGroup), og spredning af
 * et reaktivt array lægger proxy-objekter ned i det nye array. toRaw() hjælper
 * ikke, for den pakker kun det yderste lag ud, ikke elementerne.
 *
 * JSON.stringify læser derimod gennem proxyen uden at blinke. Snapshottene er
 * små (en klasse ad gangen) og indeholder kun tekst, tal og lister, så
 * JSON-vejen koster intet og kan ikke fejle på den her måde.
 */
const deepClone = (v) => JSON.parse(JSON.stringify(v));

/** Klon der tåler null/undefined (de fleste felter er valgfrie på en klasse). */
function cloneOrNull(v) {
    if (v === null || v === undefined) return null;
    return deepClone(v);
}

/**
 * Navnene på gruppernes medlemmer, slået op nu.
 *
 * Et medlem bæres rundt som _rowId ("r7"), og navnet slås normalt op i
 * elevlisten. Slettes eleven inden læreren går tilbage, er der ingen række
 * at slå op i, og kortet ville vise "(uden navn)". Derfor fryses navnene her,
 * samme greb som saveCurrentSession() bruger i history.js.
 */
function captureNames(groupSets) {
    // Object.create(null): nøglen er medlemmets id, og i ældre grupper kan
    // det være elevens navn. Med et almindeligt objekt ville `names[id]`
    // svare med en arvet funktion (fx for navnet "constructor"), og den ville
    // ende som elevens navn på gruppekortet.
    const names = Object.create(null);
    // Ét opslagskort, bygget én gang. captureNames kører ved hver dannelse, og
    // uden kortet gennemløber hvert navn hele den reaktive elevliste (pushRun()
    // tager ellers over 200 ms ved 1200 elever på en langsom maskine).
    const data = state.currentClass?.data;
    const byId = buildStudentIndex(data);
    groupSets.forEach(groups => {
        (groups || []).forEach(g => {
            (g.members || []).forEach(m => {
                const id = memberIdStr(m);
                if (!id || names[id]) return;
                const name = memberDisplayName(m, data, state.displayColumn, byId);
                if (name) names[id] = name;
            });
        });
    });
    return names;
}

/**
 * Sæt de frosne navne på medlemmerne, ellers bliver de aldrig brugt.
 *
 * Et medlem er en ren streng ("r7"), og gruppekortet slår navnet op i
 * elevlisten (`memberDisplayName`). Er eleven slettet siden kørslen, findes
 * rækken ikke længere, og kortet ville skrive "(uden navn)", selvom
 * snapshottet kender navnet.
 *
 * De slettede pakkes derfor ind som spøgelser, nøjagtig som
 * `history.restoreSession()` gør: `{ id, name, isGhost }`. `memberIdStr()`
 * svarer det samme for de to former, så låse, opslag og aftryk er upåvirkede,
 * og `GroupCard` viser spøgelses-mærket, så læreren kan se, hvem der ikke er i
 * klassen længere. Elever, der stadig findes, røres ikke. Deres navn skal
 * komme fra visningskolonnen, så en navnerettelse siden slår igennem.
 */
function withFrozenNames(run, groups) {
    const rows = Array.isArray(state.currentClass?.data) ? state.currentClass.data : [];
    const existingIds = new Set(
        rows.map(r => String(r?.[ROW_ID] ?? '').trim()).filter(Boolean)
    );
    return (groups || []).map(g => ({
        ...g,
        members: (g.members || []).map(m => {
            const id = memberIdStr(m);
            if (!id || existingIds.has(id)) return m;
            const name = (run.names && run.names[id])
                || (typeof m === 'object' && m !== null ? m.name : '');
            if (!name) return m;
            return { id, name: name, isGhost: true, _ghost: true };
        }),
    }));
}

/**
 * Antal elever, der står i et gruppesæt (til listens "27 elever"-linje).
 *
 * Tælles i kørslens egne grupper, ikke i elevlisten: pushRun() kaldes først
 * ved den næste dannelse, og da har læreren typisk lige sat dagens fravær.
 * Så stod der "25 elever" ud for en kørsel med 28 på kortene (597.).
 */
function countMembers(groups) {
    const ids = new Set();
    (groups || []).forEach(g => (g.members || []).forEach(m => {
        const id = memberIdStr(m);
        if (id) ids.add(id);
    }));
    return ids.size;
}

/**
 * Det input, en gruppedannelse blev lavet med: regler, indstillinger,
 * undgåelser, klasse-emner og gruppetilstand.
 *
 * Skilt ud fra snapshotData(), fordi de to ting skal læses på hver sit
 * tidspunkt. Se markClean() nedenfor.
 */
function snapshotInputs() {
    const cls = state.currentClass || {};
    return {
        rules: cloneOrNull(cls.rules) || [],
        matrixRules: cloneOrNull(cls.matrixRules) || [],
        settings: cloneOrNull(cls.settings) || {},
        matrixSettings: cloneOrNull(cls.matrixSettings) || {},
        separations: cloneOrNull(cls.separations) || [],
        togetherGroups: cloneOrNull(cls.togetherGroups) || [],
        preferGroups: cloneOrNull(cls.preferGroups) || [],
        classTopics: cloneOrNull(cls.topics) || [],
        groupMode: state.groupMode,
    };
}

/**
 * Byg snapshottet af den nuværende tilstand.
 *
 * Elevrækkerne (`currentClass.data`) er bevidst ikke med. Tre grunde:
 * fravær ville rulle tilbage (en elev, der er kommet, ville stå fraværende
 * igen), navnerettelser og "Gem som kolonne" ville også ryge, og det ville
 * skrive i den samme liste, som Ctrl+Z-stakken allerede ejer. Vil man have
 * elevlisten tilbage, er det Ctrl+Z's opgave, ikke kørselshistorikkens.
 */
function snapshotData() {
    const cls = state.currentClass || {};
    const standard = cloneOrNull(state.storedStandardGroups);
    const matrix = cloneOrNull(state.storedMatrixGroups);

    // Vigtigt: grupperne læses nu, men inputtet hentes fra da grupperne blev
    // dannet. pushRun() kaldes nemlig i begyndelsen af den næste generering,
    // hvor læreren typisk lige har ændret en regel eller gruppestørrelsen.
    // Læste vi begge dele nu, ville kørsel 1's grupper blive parret med
    // kørsel 2's indstillinger: info-linjen ville lyve, og "tag alt med"
    // ville hente de forkerte regler frem.
    const input = state._lastRunInputs || snapshotInputs();

    return {
        id: newUuid(),
        time: new Date().toISOString(),
        // Vagt mod klasseskift: et snapshot må aldrig kunne lande i en
        // anden klasse end den, det kom fra.
        classFile: cls.filename || null,

        // ── Resultatet: gendannes altid ──
        standard,
        matrix,
        // Hele emne-kortet under ét. Emner ligger både på gruppeobjektet og i
        // localStorage. Tages kun det ene med, viser kortene ét emne, mens
        // badges og matrixfordeling læser et andet.
        topicMap: storage.readTopicMap(),
        names: captureNames([standard, matrix]),

        // ── Inputtet: vises altid, gendannes kun på lærerens ord ──
        ...input,

        // ── Var matrixen forældet, da kørslen blev lagt til side? ──
        // Efter en ny stamrunde står den gamle matrix tilbage som "skal dannes
        // forfra", fordi den hører til de forrige stamgrupper. Uden flaget kan
        // restoreRun() ikke se forskel, og en forældet matrix ville komme
        // tilbage som gyldig. pushRun() kaldes, før en ny dannelse ændrer
        // flaget, så det er de forladte gruppers.
        matrixStale: !!state.matrixGroupsStale,
        matrixSourceFingerprint: state.matrixSourceFingerprint || null,

        // ── Det, sidste dannelse sagde om disse grupper ──
        // Noterne og mærkerne, som de står nu. pushRun() kaldes, før de nye
        // grupper (og deres noter) lander, så det er de forladte gruppers.
        lastRun: lastRunState.capture(),
    };
}

/**
 * Aftryk af grupperne, som de så ud, da snapshottet blev taget.
 * Bruges af hasManualChanges() til at opdage, om læreren har rørt grupperne i
 * hånden siden, så vi kun advarer, når der faktisk er noget at miste.
 *
 * Aftrykket skal dække alt, hvad restoreRun() overskriver. Emnet er med af
 * netop den grund: gendannelsen lægger hele emnekortet tilbage
 * (replaceTopicMap), så et emne, læreren har rettet bagefter, forsvinder lige
 * så stille som en flyttet elev.
 *
 * Emnet læses samme sted som gruppekortet viser det: emnekortet i lageret er
 * autoritet, gruppeobjektets eget felt er reserven.
 */
function setFingerprint(groups, topicLookup) {
    return (groups || []).map(g => {
        const topic = topicLookup(g) || '';
        return `${g.name}:${g.locked ? 'L' : ''}:${topic}:${(g.members || []).map(memberIdStr).join(',')}`;
    }).join('|');
}

/** Emnet, som det står nu. Lageret er autoritet, gruppens eget felt reserven. */
const currentTopic = (prefix) => (g) => storage.getTopic(g.name, prefix) || g.topic || '';

/**
 * Emnet, som det stod i kørslen. En kørsel bærer sit eget emnekort med sig, og
 * det er det, der lægges tilbage ved en gendannelse, ikke det, der ligger i
 * lageret lige nu. Slog vi emnet op i lageret for begge sider, ville to
 * kørsler med hvert sit emne se ens ud.
 */
const topicInRun = (run, prefix) => (g) =>
    (run.topicMap && run.topicMap[`${prefix}${g.name}`]) || g.topic || '';

function fingerprint(standard, matrix) {
    return `${setFingerprint(standard, currentTopic('S_'))}#${setFingerprint(matrix, currentTopic('M_'))}`;
}

/**
 * Hvad sker der med ét gruppesæt, hvis kørslen hentes frem?
 *
 * 'unchanged'  sættet er magen til det, der står nu
 * 'changed'    samme slags sæt, men en anden fordeling
 * 'removed'    kørslen har ingen, du har en (matrixen tømmes)
 * 'added'      kørslen har en, du har ingen
 * 'none'       hverken før eller efter
 */
function diffSets(runGroups, currentGroups, run, prefix) {
    const runHasSet = !!(runGroups && runGroups.length);
    const currentHasSet = !!(currentGroups && currentGroups.length);
    if (!runHasSet && !currentHasSet) return 'none';
    if (!runHasSet) return 'removed';
    if (!currentHasSet) return 'added';
    return setFingerprint(runGroups, topicInRun(run, prefix))
        === setFingerprint(currentGroups, currentTopic(prefix))
        ? 'unchanged' : 'changed';
}

/**
 * Hvad en kørsel ændrer pr. gruppesæt, målt mod det, der står på skærmen nu.
 *
 * Kørselshistorikken gemmer stamgrupper og matrix i ét snapshot, men
 * forhåndsvisningen kan kun tegne det sæt, læreren står i. Matrixen dannes
 * sjældnere end stamgrupperne, så flere kørsler i træk deler som regel den
 * samme matrix og ser ens ud i matrixvisningen. Derfor skal det siges højt,
 * at et klik skriver stamgrupperne om bag skærmen.
 */
export function runChanges(index) {
    const fn = state.currentClass?.filename || null;
    const run = state._runHistory.filter(r => r.classFile === fn)[index];
    if (!run) return { standard: 'none', matrix: 'none' };
    return {
        standard: diffSets(run.standard, state.storedStandardGroups, run, 'S_'),
        matrix: diffSets(run.matrix, state.storedMatrixGroups, run, 'M_'),
    };
}

/**
 * Læg den nuværende tilstand i stakken.
 *
 * Kaldes fra executeGeneration() (generation.js) lige før grupperne
 * overskrives, efter stale-vagterne, så et forældet resultat aldrig lægger noget i stakken.
 * Har klassen ingen grupper endnu (allerførste generering), er der intet at
 * gemme, og stakken forbliver tom.
 */
export function pushRun() {
    if (!state.currentClass) return null;

    // En markeret elev hører til den fordeling, eleven blev markeret i, og
    // pushRun() kaldes lige før fordelingen bliver skiftet ud (generering,
    // hent en tidligere kørsel, gendan grupper, gendan session, "Hent de nye
    // grupper"). Derfor ryddes markeringen her, ét sted, i stedet for på fem
    // kaldesteder, der hver især kunne blive glemt.
    //
    // Overlevede markeringen, ville `canReceivePicked` (der kun ser på
    // gruppenavnet) vise "Flyt hertil" på kortene i den nye fordeling, mens
    // `moveMember()` ikke finder eleven i den gamle gruppe. Så står der døde
    // knapper.
    //
    // Bemærk: dette gælder kun, når fordelingen skiftes ud. Forhåndsvisningen
    // fra kørselsmenuen (musen hen over et tal) rører ikke fordelingen, og
    // dér skal markeringen netop overleve. Se isPreviewing i GroupCard.vue.
    cancelPickUp();

    // Samme tanke for en afspilning: den viser, hvordan den fordeling, der er
    // ved at blive skiftet ud, blev til. Genereringen og "Hent de nye grupper"
    // stopper den også selv, og afspilleren lukker sig, når læreren trykker et
    // andet sted. Det her er værnet for en vej, der ikke gør.
    replay.stop();

    const hasGroups = (state.storedStandardGroups && state.storedStandardGroups.length)
        || (state.storedMatrixGroups && state.storedMatrixGroups.length);
    if (!hasGroups) return null;

    const snap = snapshotData();
    snap.fingerprint = fingerprint(snap.standard, snap.matrix);

    // Hopper læreren frem og tilbage mellem to kørsler, lægger hver
    // gendannelse den forladte tilstand i stakken. Er den identisk med den,
    // der allerede ligger øverst, ville listen fyldes med kopier af det
    // samme og skubbe de rigtigt gamle kørsler ud. At gå tilbage til en
    // tilstand vi allerede har, er alligevel et nulskridt.
    //
    // Opskriften skal også være den samme. Kan klassen kun deles på én måde,
    // giver en ny dannelse de samme grupper, også efter en ny aftale eller
    // regel. Blev den tilstand sprunget over, var aftalen væk uden et ord
    // efter "Ja, tag alt med" på en ældre kørsel: unsavedRecipeChanges()
    // regner med, at opskriften ligger her (597.).
    const newest = state._runHistory[0];
    if (newest && newest.classFile === snap.classFile && newest.fingerprint === snap.fingerprint
        && changedKinds(newest, snap).length === 0) {
        return newest;
    }

    // Nyeste forrest, ældste ud. Vi muterer arrayet frem for at erstatte det,
    // så markRaw-referencen fra state.js bevares.
    state._runHistory.unshift(snap);
    while (state._runHistory.length > MAX_RUNS) state._runHistory.pop();
    return snap;
}

/** Er der noget at gå tilbage til i den aktuelle klasse? */
export function hasRuns() {
    return listRuns().length > 0;
}

/**
 * Letvægts-metadata til popup'en, aldrig snapshottene selv.
 * Filtreret på klasse, så en kørsel fra 2.a ikke kan vises i 3.b.
 */
export function listRuns() {
    const fn = state.currentClass?.filename || null;
    return state._runHistory
        .filter(r => r.classFile === fn)
        .map((r, i) => ({
            index: i,
            id: r.id,
            time: r.time,
            groupCount: (r.standard || []).length,
            matrixGroupCount: (r.matrix || []).length,
            hasMatrix: !!(r.matrix && r.matrix.length),
            // Matrixen hørte til andre stamgrupper, da kørslen blev lagt til
            // side, og kommer tilbage som "skal dannes forfra".
            matrixStale: r.matrixStale === true,
            studentCount: countMembers(r.standard),
            matrixStudentCount: countMembers(r.matrix),
            rulesLabel: describeRules(r),
            // Matrix-rundens egne regler og størrelse: i matrixvisningen er
            // det dem, kørslen blev dannet med (RunHistoryMenu vælger).
            matrixRulesLabel: describeRules(r, { matrix: true }),
            // Hvad kørslen ændrer i hvert sæt. Se runChanges().
            changes: runChanges(i),
        }));
}

/**
 * Kort menneskelig opsummering af, hvad kørslen blev dannet med.
 *
 * Regelnavnene kommer fra ruleTypeLabel(), det samme ord som i opskriften.
 *
 * Med `{ matrix: true }` er det matrix-rundens regler og størrelse, så
 * matrixvisningen ikke viser stamgruppernes regler.
 */
export function describeRules(run, { matrix = false } = {}) {
    const parts = [];
    ((matrix ? run.matrixRules : run.rules) || []).forEach(r => {
        if (!r || !r.column) return;
        parts.push(`${ruleTypeLabel(r.type)} ${r.column}`);
    });

    const s = (matrix ? run.matrixSettings : run.settings) || {};
    // Samme valg som buildEngineInput() i engineInput.js: matrixen har sine
    // egne tre (Én fra hver, Pr. gruppe, Antal), stamgrupperne følger groupMode.
    const strategy = s.matrixStrategy === 'full' || s.matrixStrategy === 'full_flex' ? 'full_strict' : (s.matrixStrategy || 'full_strict');
    if (matrix && strategy === 'full_strict') {
        parts.push('Én fra hver stamgruppe');
    } else if ((matrix ? strategy === 'count' : run.groupMode === 'number') && s.groupTarget) {
        parts.push(groupCountText(Number(s.groupTarget)));
    } else if (s.groupTarget) {
        parts.push(`${s.groupTarget} pr. gruppe`);
    }

    const topicCount = (run.classTopics || []).length;
    if (!matrix && topicCount > 0) {
        parts.push(`${topicCount} ${topicCount === 1 ? 'emne' : 'emner'}`);
    }
    return parts.length > 0 ? parts.join(' · ') : 'Ingen regler';
}

/**
 * Er grupperne rørt i hånden, siden det nyeste snapshot blev taget?
 * Bruges til kun at spørge "er du sikker?", når der faktisk er noget at miste.
 */
export function hasManualChanges() {
    const runs = state._runHistory.filter(r => r.classFile === (state.currentClass?.filename || null));
    if (runs.length === 0) return false;
    // Det nyeste snapshot er tilstanden før den seneste generering, så vi
    // kan ikke sammenligne med det. Vi sammenligner i stedet med aftrykket
    // af den nuværende tilstand, som blev lagt ned ved sidste gendannelse
    // eller generering.
    if (!state._lastGeneratedFingerprint) return false;
    return fingerprint(state.storedStandardGroups, state.storedMatrixGroups)
        !== state._lastGeneratedFingerprint;
}

/**
 * Husk, hvordan grupperne så ud, og hvad de blev dannet med, da de sidst kom
 * fra motoren. Kaldes til sidst i executeGeneration().
 *
 * Aftrykket bruges til at opdage manuelle flytninger. Inputtet gemmes her og
 * ikke i pushRun(), fordi det er nu, det passer til grupperne på skærmen.
 */
export function markClean(view = null) {
    state._lastGeneratedFingerprint =
        fingerprint(state.storedStandardGroups, state.storedMatrixGroups);
    const now = snapshotInputs();
    const before = state._lastRunInputs;
    // Uden `view` (gendannet kørsel, session eller backup) er hele skærmen
    // skiftet ud, og det nuværende input gælder begge sæt. Det samme, når
    // intet er husket (efter en genindlæsning): så er det nuværende det
    // bedste, vi ved.
    if (!view || !before) {
        state._lastRunInputs = now;
        return;
    }
    // En dannelse laver kun ét sæt om. Det andet sæt står uændret og er
    // stadig dannet med sit gamle input, og det er det, kørselsmenuen skal
    // vise ("Fordel Køn · 4 pr. gruppe") og "tag alt med" hente frem.
    //
    // Aftalerne `separations` og `preferGroups` gælder i begge runder og tages
    // altid fra den nyeste dannelse: en "Undgå hinanden" eller "Gerne med én
    // af" er et forhold mellem elever, ikke en indstilling til én runde, og
    // den nyeste runde har brugt den.
    const keep = view === 'matrix' ? OWN_FIELDS.standard : OWN_FIELDS.matrix;
    const next = { ...now };
    for (const k of keep) next[k] = before[k];
    state._lastRunInputs = next;
}

/**
 * De felter i inputtet, kun den ene runde bruger. `togetherGroups` og
 * emnelisten sendes ikke til motoren i matrixrunden (se buildEngineInput i
 * engineInput.js), så de hører til stamrunden. `preferGroups` sendes i begge
 * runder (siden 2/12 2026) og er derfor ikke med her, ligesom `separations`.
 */
const OWN_FIELDS = Object.freeze({
    standard: ['rules', 'settings', 'groupMode', 'togetherGroups', 'classTopics'],
    matrix: ['matrixRules', 'matrixSettings'],
});

/**
 * Som markClean(), men hvor kaldstedet kender en del af det input, grupperne
 * kom fra, og hvor det ikke er det samme som det, der står i båndet lige nu.
 *
 * Det gælder en genoplivet session (`restoreSession()`): grupperne er lavet i
 * sidste uge, men `markClean()` ville parre dem med dagens regler. Næste
 * generering ville så lægge fordelingen i kørselsstakken med et input, den
 * aldrig blev dannet med. `restoreRun()` retter det samme for sig selv.
 *
 * Felter, der ikke er med i `knownInputs`, beholder de nuværende værdier.
 * For en gemt session gælder det gruppestørrelse, undgåelser og emneliste,
 * som sessionen aldrig har gemt. Det er det bedste, vi ved.
 *
 * @param {object} knownInputs  delmængde af snapshotInputs()' felter
 */
export function markCleanWithInputs(knownInputs = {}) {
    markClean();
    state._lastRunInputs = { ...state._lastRunInputs, ...knownInputs };
}

/**
 * Stabil tekst-udgave af en værdi, til sammenligning af betydning.
 *
 * To ting normaliseres:
 *   - nøglerækkefølge, så to ens objekter skrevet i forskellig orden ligner
 *     hinanden
 *   - tal skrives som tekst, fordi indstillingerne ikke er konsekvente:
 *     gruppestørrelsen gemmes som "4" fra genereringen, men som 4 når
 *     +/−-knappen skriver den tilbage (v-model.number). Uden det ville
 *     læreren blive spurgt om indstillinger, hun aldrig havde rørt.
 */
function stableString(v) {
    return JSON.stringify(v, (_, val) => {
        if (typeof val === 'number') return String(val);
        if (val && typeof val === 'object' && !Array.isArray(val)) {
            return Object.keys(val).sort().reduce((o, k) => { o[k] = val[k]; return o; }, {});
        }
        return val;
    });
}

/**
 * Et felt fra inputtet i den form, det sammenlignes i.
 *
 * Reglerne skrives om til det, der betyder noget for dannelsen: en regel
 * uden kolonne er en tom linje, læreren ikke har valgt endnu (motoren får
 * den aldrig, se buildEngineInput), og en manglende `value` er det samme
 * som en tom. Ellers kommer spørgsmålet "Reglerne er ændret siden" efter en
 * gendannet session, hvor intet er ændret: sessionen gemmer kun regler med
 * kolonne og altid med en værdi (captureActiveRules i history.js), mens
 * klassen kan have en tom linje stående eller (fra en importeret eller
 * ældre klasse) en regel uden `value`.
 *
 * En gammel værdiliste (`values`, kun fra en håndrettet backup) tages med,
 * fordi motoren læser den.
 */
function comparable(key, v) {
    if ((key !== 'rules' && key !== 'matrixRules') || !Array.isArray(v)) return v;
    return v
        .filter(r => r && r.column)
        .map(r => ({
            type: r.type || 'distribute',
            column: r.column,
            value: r.value ?? '',
            ...(Array.isArray(r.values) ? { values: r.values } : {}),
        }));
}

function sameInput(key, a, b) {
    return stableString(comparable(key, a)) === stableString(comparable(key, b));
}

/**
 * Er regler, indstillinger, undgåelser, emner eller gruppetilstand anderledes
 * i dag, end da kørslen blev dannet?
 *
 * Bruges til kun at stille spørgsmålet "skal indstillingerne også med?", når
 * der faktisk er noget at svare på. Er der ingen forskel, gør de to svar
 * nøjagtig det samme, og spørgsmålet er en tom formalitet.
 *
 * @param {number} index    plads i listen fra listRuns()
 */
export function hasSettingsChanges(index) {
    return settingsChanges(index).length > 0;
}

/**
 * Hvad "Ja, tag alt med" skifter ud (de felter, restoreRun() kun skriver,
 * når læreren siger ja), samlet i de tre ting, læreren kender dem som.
 *
 * Emnelisten (`classTopics`) er ikke med: restoreRun() fletter den ved begge
 * svar. Var den med, ville spørgsmålet komme, når læreren kun havde tilføjet
 * et emne siden, og de to knapper ville gøre præcis det samme.
 */
const SETTINGS_KINDS = Object.freeze({
    rules: ['rules', 'matrixRules'],
    settings: ['settings', 'matrixSettings', 'groupMode'],
    agreements: ['separations', 'togetherGroups', 'preferGroups'],
});

/** Hvilke af de tre ting er forskellige i to input (snapshotInputs)? */
function changedKinds(a, b) {
    return Object.keys(SETTINGS_KINDS).filter(kind =>
        SETTINGS_KINDS[kind].some(k => !sameInput(k, a[k], b[k])));
}

/**
 * Hvilke af de tre ting er anderledes i dag, end da kørslen blev dannet?
 * Svaret er en liste med 'rules', 'settings' og/eller 'agreements', tom,
 * når "tag alt med" og "kun grupperne" ville gøre det samme.
 *
 * Spørgsmålet nævner dem, så læreren kan se, om det fx kun er en "Undgå
 * hinanden"-aftale, et ja skriver væk. Se også unsavedRecipeChanges().
 *
 * @param {number} index    plads i listen fra listRuns()
 * @returns {string[]}
 */
export function settingsChanges(index) {
    const fn = state.currentClass?.filename || null;
    const run = state._runHistory.filter(r => r.classFile === fn)[index];
    if (!run || !state.currentClass) return [];

    return changedKinds(run, snapshotInputs());
}

/**
 * Hvad har læreren rettet i opskriften, siden grupperne på skærmen blev dannet
 * (eller hentet)? Det, og kun det, er tabt efter "Ja, tag alt med".
 *
 * restoreRun() lægger nemlig fordelingen på skærmen øverst i historikken med
 * det input, den blev dannet med (`_lastRunInputs`). Har læreren ikke rørt
 * opskriften siden, kan "tag alt med" på den øverste kørsel give hende
 * præcis det tilbage, hun forlod. Så må spørgsmålet ikke sige, at noget går
 * tabt. Har hun lavet en aftale eller rettet en regel bagefter, ligger den
 * rettelse ingen steder, og Ctrl+Z gælder kun elevlisten.
 *
 * Uden `_lastRunInputs` (ingen dannelse i fanen endnu) bruger pushRun() de
 * nuværende værdier, så intet går tabt: tom liste.
 *
 * @returns {string[]} 'rules', 'settings' og/eller 'agreements'
 */
export function unsavedRecipeChanges() {
    const last = state._lastRunInputs;
    if (!last || !state.currentClass) return [];
    return changedKinds(last, snapshotInputs());
}

/**
 * Hent en kørsel tilbage.
 *
 * @param {number}  index                plads i listen fra listRuns()
 * @param {boolean} alsoSettings   gendan også regler, indstillinger,
 *                                       undgåelser og gruppetilstand
 * @returns {false|{restored: true, saved: boolean}} false hvis der ikke var
 *          nogen kørsel at hente. Ellers `saved: false`, hvis kørslen nok kom
 *          frem på skærmen, men ikke kunne skrives til lageret.
 */
export function restoreRun(index, alsoSettings = false) {
    const fn = state.currentClass?.filename || null;
    const runs = state._runHistory.filter(r => r.classFile === fn);
    const run = runs[index];
    if (!run) return false;

    // Læg den tilstand, vi forlader, i stakken, så et skridt for langt tilbage
    // kan fortrydes. Uden den kunne et fejlklik koste en kørsel.
    pushRun();

    // Snapshottet ligger stadig i stakken. pushRun() ovenfor har skubbet
    // pladserne én ned, så vi finder det igen på id frem for på index.
    const fresh = state._runHistory.find(r => r.id === run.id) || run;

    // ── Grupperne ──
    // Frosne navne sættes på undervejs, så en elev, der er slettet siden,
    // kommer tilbage med sit navn og et spøgelses-mærke frem for "(uden navn)".
    state.storedStandardGroups = fresh.standard
        ? withFrozenNames(fresh, cloneOrNull(fresh.standard)) : null;
    state.storedMatrixGroups = fresh.matrix
        ? withFrozenNames(fresh, cloneOrNull(fresh.matrix)) : null;

    // ── Emnerne ──
    // Klasse-emnelisten flettes, den erstattes ikke. Læreren kan have
    // tilføjet et emne siden, og det skal ikke forsvinde, fordi hun henter en
    // gammel kørsel. Case-ufølsomt, så "Liberalisme" og "liberalisme" ikke
    // bliver to emner (samme regel som restoreSession()).
    if (Array.isArray(fresh.classTopics) && fresh.classTopics.length > 0) {
        state.currentClass.topics = mergeClassTopics(state.currentClass.topics, fresh.classTopics);
    }

    // Derefter hele kortet, og samme kort ud på gruppeobjekterne. Kortet får
    // klassens stavemåde først: fletningen ovenfor beholder klassens
    // "Klima", og står der "klima" i kørslens kort, er emnevælgeren på
    // kortet tom (den matcher præcist). Derfor fletning før skrivning.
    const classTopics = state.currentClass.topics;
    const topicMap = {};
    Object.entries(fresh.topicMap || {}).forEach(([key, topic]) => {
        topicMap[key] = classTopicSpelling(classTopics, topic);
    });
    // Tavs: RunHistoryMenu.vue siger selv, hvis emnerne eller grupperne ikke
    // kunne gemmes (238).
    const topicsSaved = storage.replaceTopicMap(topicMap, { quiet: true });
    if (state.storedStandardGroups) storage.hydrateGroupTopics(state.storedStandardGroups, 'S_');
    if (state.storedMatrixGroups) storage.hydrateGroupTopics(state.storedMatrixGroups, 'M_');

    // ── Inputtet: kun hvis læreren bad om det ──
    if (alsoSettings) {
        state.currentClass.rules = cloneOrNull(fresh.rules) || [];
        state.currentClass.matrixRules = cloneOrNull(fresh.matrixRules) || [];
        state.currentClass.settings = cloneOrNull(fresh.settings) || {};
        state.currentClass.matrixSettings = cloneOrNull(fresh.matrixSettings) || {};
        state.currentClass.separations = cloneOrNull(fresh.separations) || [];
        state.currentClass.togetherGroups = cloneOrNull(fresh.togetherGroups) || [];
        state.currentClass.preferGroups = cloneOrNull(fresh.preferGroups) || [];
        state.groupMode = fresh.groupMode || state.groupMode;
    }

    // Havde kørslen ingen matrix, er den forældet i forhold til de gendannede
    // stamgrupper (samme regel som restoreSession()). Ellers gælder det, kørslen
    // selv huskede: en matrix, der var forældet, da kørslen blev lagt til side,
    // hører til andre stamgrupper og må ikke komme tilbage som gyldig. Et
    // snapshot uden feltet behandles, som om matrixen hører til stamgrupperne.
    const hasMatrix = !!(fresh.matrix && fresh.matrix.length);
    state.matrixGroupsStale = !hasMatrix || fresh.matrixStale === true;
    // Kørslens gyldige matrix hører til kørslens egne stamgrupper. Begge dele
    // kom fra samme snapshot. En forældet eller manglende matrix har intet at
    // holde øje med: den sag ejer matrixGroupsStale (samme som efter en ny
    // stamrunde i engineRun.js).
    state.matrixSourceFingerprint = state.matrixGroupsStale ? null
        : (fresh.matrixSourceFingerprint
            || matrixOrigins(state.storedStandardGroups, state.storedMatrixGroups, state.currentClass?.matrixSettings?.matrixRepresentationType));

    // ── Noterne og mærkerne fra kørslens egen dannelse ──
    // Kørslen får det tilbage, den selv sagde. Om det vises, afgør
    // lastRunApplies (samme opskrift som dengang). Har snapshottet intet,
    // fjernes noterne om det forladte resultat
    // (forgetRunResults i setupNotices.js).
    if (!lastRunState.restore(fresh.lastRun)) forgetRunResults(['standard', 'matrix']);

    const groupsSaved = storage.saveGroupsToStorage({ quiet: true }) !== false;
    markClean();
    // Grupperne på skærmen kommer nu fra kørslen, så det er også kørslens
    // input, de er dannet med. markClean() lige ovenfor gemte de nuværende
    // indstillinger; her rettes det til kørslens egne, så et senere snapshot
    // af netop disse grupper får det rigtige input med.
    state._lastRunInputs = {
        rules: cloneOrNull(fresh.rules) || [],
        matrixRules: cloneOrNull(fresh.matrixRules) || [],
        settings: cloneOrNull(fresh.settings) || {},
        matrixSettings: cloneOrNull(fresh.matrixSettings) || {},
        separations: cloneOrNull(fresh.separations) || [],
        togetherGroups: cloneOrNull(fresh.togetherGroups) || [],
        preferGroups: cloneOrNull(fresh.preferGroups) || [],
        classTopics: cloneOrNull(fresh.classTopics) || [],
        groupMode: fresh.groupMode,
    };
    // Skrivningen kan være afvist (fuld lagerplads, Safari i privat browsing).
    // Så står kørslen på skærmen, men ikke i lageret, og næste genindlæsning
    // henter de gamle grupper frem igen. Det må ikke kvitteres som en succes,
    // samme regel som resten af persistens-stien.
    // groupsSaved og topicsSaved hver for sig: falder kun emnekortet, er
    // grupperne gemt og står med de emner, der er i lageret (hydreret
    // ovenfor). Det er en anden besked end "kørslen er væk ved genindlæsning".
    return {
        restored: true,
        saved: groupsSaved && topicsSaved !== false,
        groupsSaved,
        topicsSaved: topicsSaved !== false,
    };
}

/**
 * Ryd stakken. Kaldes fra clearClassMemory() ved klasseskift sammen med
 * resten af det, der kun beskriver den klasse, vi forlader.
 *
 * Uden den kunne en kørsel fra én klasse hentes ind i en anden. `listRuns()`
 * og `restoreRun()` filtrerer også på klassenavn, så der er to spærringer.
 */
export function clearRuns() {
    state._runHistory.length = 0;
    // Aftrykket hører til én klasses matrix. Uden nulstillingen kunne 2.a's
    // aftryk sammenlignes med 3.b's stamgrupper og udløse en advarsel om en
    // drift, der aldrig har fundet sted.
    state.matrixSourceFingerprint = null;
    state._lastGeneratedFingerprint = null;
    state._lastRunInputs = null;
}

/**
 * Grupperne fra en kørsel som rå gruppeobjekter, til at tegne direkte på
 * gruppekortene som forhåndsvisning.
 *
 * Returnerer en kopi. Kortene må gerne pege på dem, men intet af det, læreren
 * gør under en forhåndsvisning, må kunne sive ind i det rigtige snapshot.
 *
 * `null` betyder én ting: der er ingen kørsel på den plads. Havde kørslen
 * ingen matrix, er svaret en tom liste, ikke `null`. Kaldstedet falder
 * tilbage på de nuværende grupper, når det får `null`, og så ville en
 * kørsel uden matrix vise den matrix, der står på skærmen nu, i stedet for
 * at vise, at matrixen forsvinder.
 *
 * @param {number} index    plads i listen fra listRuns()
 * @param {boolean} matrix  matrix- eller stamgrupper
 */
export function previewRunGroups(index, matrix = false) {
    const fn = state.currentClass?.filename || null;
    const run = state._runHistory.filter(r => r.classFile === fn)[index];
    if (!run) return null;
    const groups = matrix ? run.matrix : run.standard;
    return withFrozenNames(run, deepClone(groups || []));
}

/**
 * Var matrixen i kørsel nr. `index` forældet, da kørslen blev gemt?
 *
 * Forhåndsvisningen i matrixvisningen tegner kørslens matrix i de rigtige
 * kort. Var den forældet (dannet ud fra tidligere stamgrupper), kommer den
 * tilbage som "skal dannes igen" (restoreRun), og så må billedet heller ikke
 * ligne en gyldig matrix. Snapshots uden feltet svarer false, som restoreRun
 * også behandler dem.
 */
export function previewRunMatrixStale(index) {
    const fn = state.currentClass?.filename || null;
    const run = state._runHistory.filter(r => r.classFile === fn)[index];
    return !!(run && run.matrixStale === true && Array.isArray(run.matrix) && run.matrix.length > 0);
}
