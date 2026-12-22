import { state } from './state.js';
import * as storage from './storage.js';
import { saveTopicsOrSettle } from './topicSettle.js';
import { groupTopic, isTopicPlaceholder } from './groupTopic.js';
import { nfc } from './cells.js';
import { ROW_ID, newUuid, memberIdStr, memberDisplayName, buildStudentIndex, teacherColumns } from './students.js';
import { joinNames } from './nameList.js';
import { messageName } from './lookups.js';
import { matrixOrigins } from './matrix.js';
import { mergeClassTopics, classTopicSpelling } from './topics.js';
import { pushRun, markClean, markCleanWithInputs } from './runHistory.js';
import { forgetRunResults } from './setupNotices.js';
import { isRuleShape, giveUsableGroupNames, topicText } from './classShape.js';
import { autoSave } from './classActions.js';

// Reglerne fra den reaktive tilstand, i den form sessionerne gemmer.
function captureActiveRules() {
    if (!state.currentClass) return [];
    const rules = state.currentClass.rules || [];
    return rules
        .filter(r => r.column)
        .map(r => ({
            name: r.type || 'distribute',
            attribute: r.column,
            values: r.value || ''
        }));
}

// --- Opslag af en gemt session i klassen, som den er nu ---

// En payload er læselig, når den HAR en liste af grupper. `writeClassExtras()`
// tjekker kun, at payloaden er et objekt, så en ødelagt eller håndredigeret
// backup kan bære noget andet ind. Den skal afvises, før gendannelsen går i
// gang.
function isReadableSession(session) {
    return !!session && typeof session === 'object' && Array.isArray(session.groups);
}

function readableGroups(groups) {
    return Array.isArray(groups) ? groups.filter(g => g && typeof g === 'object') : [];
}

function membersOf(group) {
    return Array.isArray(group.members) ? group.members : [];
}

// Et id eller navn som tekst. Alt andet end tekst og tal er tomt, så et
// spøgelse ikke står som "[object Object]" på kortet.
function plainText(value) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return '';
}

// Payloads gemmer `{ id, name }`. En ren streng er både id og navn.
function savedMemberOf(raw) {
    if (typeof raw === 'string') return { id: raw, name: raw };
    if (raw && typeof raw === 'object') return { id: plainText(raw.id), name: plainText(raw.name) };
    return { id: '', name: '' };
}

// Et gemt emne, som groupTopic() læser et emne: tekst, trimmet, og
// matrixkortets pladsholder ('MATRIX', 'M_') er intet emne. Sessioner gemt
// før 13/12 2026 (4f3c7a3) tog emnet råt og kan bære begge dele med; uden
// rensningen kom 'MATRIX' tilbage som et rigtigt emne (439. gennemsyn).
function savedTopic(value) {
    const s = topicText(value).trim();
    return isTopicPlaceholder(s) ? '' : s;
}

/**
 * Ét gemt gruppesæt, som det kan bruges: kun grupper, der er objekter, hver
 * med et navn, der kan bruges som identitet (giveUsableGroupNames), og et
 * emne, der er tekst (savedTopic). Rører ikke den gemte payload.
 *
 * Tælleren siger, hvor mange grupper der blev ladt ude eller omdøbt, så
 * beskeden til læreren kan sige det.
 *
 * @returns {{ groups: Array, dropped: number, renamed: number }}
 */
function usableSavedGroups(groups) {
    const list = Array.isArray(groups) ? groups : [];
    const kept = readableGroups(list).map(g => ({ ...g, topic: savedTopic(g.topic) }));
    const renamed = giveUsableGroupNames(kept);
    return { groups: kept, dropped: list.length - kept.length, renamed };
}

/**
 * Byg opslaget for ÉT gruppesæt fra en gemt session (stam- ELLER matrixsættet).
 *
 * Først på identiteten (`_rowId`). Dernæst på navnet: det redder sessioner,
 * hvor det gemte id er et navn, og sessioner fra før klassen blev importeret
 * på ny. Historik-payloads migreres bevidst ikke. De reddes her.
 *
 * Navnene uddeles fra en PULJE, én elev ad gangen, som
 * `migrateRefsToRowIds()` i students.js. Et almindeligt kort (navn → én elev)
 * ville give to elever med samme navn den SAMME elev: én i to grupper og den
 * anden i ingen. Puljen gælder ét gruppesæt, fordi et sæt er en opdeling.
 * Matrixen indeholder de samme elever igen og får sin egen.
 *
 * Et id-match lægger beslag på eleven FØR navnene uddeles, så et navn i
 * gruppe 1 ikke tager den elev, gruppe 2 peger direkte på.
 *
 * @returns {(raw: *) => { saved: {id, name}, student: Object|null }}
 *   student er null for et spøgelse (eleven findes ikke i klassen længere)
 */
function makeSessionResolver(groups, currentStudents) {
    const byId = new Map();
    const byName = new Map();   // navn -> ALLE elever med navnet, i rækkefølge
    currentStudents.forEach(s => {
        if (!s) return;
        if (s[ROW_ID] != null) byId.set(String(s[ROW_ID]), s);
        // Store og små bogstaver tæller: to elever, hvis navne kun adskiller
        // sig dér, er stadig to forskellige elever.
        const possibleName = s[state.displayColumn] || s.Navn || s.name || s.navn;
        if (!possibleName) return;
        // nfc() på begge sider: cellerne renses for usynlige tegn, når klassen
        // åbnes, men sessionen har navnet, som det var (577. gennemsyn).
        const key = nfc(possibleName).trim();
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(s);
    });

    const taken = new Set();
    groups.forEach(g => membersOf(g).forEach(raw => {
        const direct = byId.get(String(savedMemberOf(raw).id));
        if (direct) taken.add(direct);
    }));

    return (raw) => {
        const saved = savedMemberOf(raw);
        const direct = byId.get(String(saved.id));
        if (direct) return { saved, student: direct };
        const candidates = saved.name ? byName.get(nfc(saved.name).trim()) : null;
        const student = (candidates || []).find(s => !taken.has(s)) || null;
        if (student) taken.add(student);
        return { saved, student };
    };
}

const SESSION_STORAGE_FULL = 'Kunne ikke gemme sessionen. Browserens lagerplads er fuld. '
    + 'Slet en gammel session eller klasse og prøv igen.';

// Alle skrivninger i Historik er stille i lageret (`quiet`): kalderen
// (her eller i HistoryTab.vue) siger selv præcist, hvad der ikke blev gemt.
// Før fik læreren to røde beskeder ved fuldt lager, safeStorageSets
// generelle og den præcise (319. gennemsyn).
const QUIET = { quiet: true };

export function saveCurrentSession(baseName, includeMatrix) {
    const historyMeta = storage.getHistory();
    const id = newUuid();
    const date = new Date().toISOString();

    // Findes navnet i forvejen, får det et tal bag: "Uge 34 (2)".
    let finalName = baseName;
    let counter = 2;
    while (historyMeta.some(s => s.name === finalName)) {
        finalName = `${baseName} (${counter})`;
        counter++;
    }

    // 1. Byg det tunge objekt (payload).
    // Vi gemmer {id, name}. Navnet slås op NU via lærerens visningskolonne og
    // fryses: id'et (_rowId) siger intet om, hvem eleven er, så uden navnet
    // ville en session om en slettet elev blive ulæselig. Opslagskortet
    // bygges én gang, så hvert navn ikke gennemløber hele elevlisten.
    const classData = state.currentClass?.data;
    const byId = buildStudentIndex(classData);
    const mapMembers = (members) => members.map(m => ({
        id: memberIdStr(m),
        name: memberDisplayName(m, classData, state.displayColumn, byId),
    }));
    // Ét gruppesæt, som det gemmes. `prefix` er emnernes ('S_' stam, 'M_' matrix).
    const snapshotGroups = (groups, prefix) => groups.map(g => ({
        name: g.name,
        members: mapMembers(g.members),
        // Elever, papirkurven har taget ud. Gruppen husker dem, så de kommer
        // tilbage til deres egen gruppe, og så én fraværende ikke giver en
        // matrixgruppe mindre (forslag 255 og 391). Uden dem glemte en hentet
        // session det (gennemgang 22/12 2026).
        ...(Array.isArray(g.absentIds) && g.absentIds.length ? { absentIds: mapMembers(g.absentIds) } : {}),
        locked: !!g.locked,
        // Samme læsning som udskriften og eksporten (groupTopic.js): trimmet,
        // og pladsholderen 'MATRIX' er intet emne. Ellers kunne en session
        // bære pladsholderen med og gendanne den som et rigtigt emne.
        topic: groupTopic(g, prefix)
    }));

    // Matrixen kommer kun med, hvis der ER en, og den passer til stamgrupperne.
    // En ny stam-generering lader den gamle matrix blive liggende i state og
    // sætter kun flaget (læreren danner den igen i matrix-runden). Gemte vi
    // den med, kom sessionen senere tilbage med en matrix fra ANDRE
    // stamgrupper, og restoreSession() markerer den som frisk.
    // SaveSessionModal lukker for valget i begge tilfælde. Tjekket her er
    // beslutningen, knappen kun affordancen.
    const withMatrix = includeMatrix && !state.matrixGroupsStale
        && Array.isArray(state.storedMatrixGroups) && state.storedMatrixGroups.length > 0;

    const fullSession = {
        id: id,
        date: date,
        name: finalName,
        type: withMatrix ? "WITH_MATRIX" : "STANDARD_ONLY",
        activeRules: captureActiveRules(),
        // `locked` gemmes med: en låst gruppe er en beslutning, læreren har
        // truffet ("de her fire bliver siddende"), præcis som medlemmerne og
        // emnet. Payloads uden feltet giver undefined, altså ulåst.
        groups: snapshotGroups(state.storedStandardGroups, 'S_'),
        matrixGroups: withMatrix ? snapshotGroups(state.storedMatrixGroups, 'M_') : []
    };

    // 2. Gem payloaden for sig, og afbryd, hvis lageret er fuldt. Ellers ville vi
    // gemme metadata uden payload og efterlade en "spøgelses-session" i listen
    // der ikke kan gendannes ("Kunne ikke hente session data!").
    const payloadOk = storage.saveSessionPayload(fullSession, QUIET);
    if (payloadOk === false) {
        if (window.notifyError) window.notifyError(SESSION_STORAGE_FULL);
        return null;
    }

    // 3. Gem de lette metadata i listen.
    const meta = {
        id: id,
        date: date,
        name: finalName,
        type: fullSession.type,
        stats: {
            groupCount: fullSession.groups.length,
            matrixCount: fullSession.matrixGroups.length
        }
    };

    historyMeta.push(meta);

    // Lofterne (50 pr. klasse, ingen over 90 dage) luger ud i samme
    // skrivning (saveHistory). Før skete det uden et ord: session nummer 51
    // slettede den ældste, og kvitteringen sagde bare "gemt" (386.
    // gennemsyn). Nu siger svaret, hvad der ryger, så SaveSessionModal kan
    // sige det. Ryger den NYE selv (en ulæselig dato tæller som nyeste, så
    // 50 af dem skubber den nye ud), er intet gemt: så ryddes payloaden, og
    // listen skrives ikke.
    const { dropped } = storage.pruneHistoryMeta(historyMeta);
    if (dropped.includes(meta)) {
        storage.deleteSessionPayload(id);
        if (window.notifyError) {
            window.notifyError('Kunne ikke gemme sessionen. Historik har allerede 50 sessioner '
                + 'uden en dato, grup.dk kan læse (de står uden dato i listen). '
                + 'Slet nogle af dem og prøv igen.');
        }
        return null;
    }

    // Payloaden ligger allerede i lageret (trin 2). Kommer LISTEN ikke med,
    // findes sessionen ikke for nogen: Historik-fanen læser listen, ikke
    // payloadsene. Så må læreren ikke få kvitteringen "Session gemt". Payloaden
    // ryddes med det samme, så den ikke fylder netop den plads, der slap op.
    if (storage.saveHistory(historyMeta, QUIET) === false) {
        storage.deleteSessionPayload(id);
        if (window.notifyError) window.notifyError(SESSION_STORAGE_FULL);
        return null;
    }
    // Navnene på dem, udrensningen tog, i den rækkefølge listen havde dem.
    // Ikke en del af det gemte (meta står allerede i listen ovenfor).
    return { ...meta, prunedNames: dropped.map(e => topicText(e.name).trim() || 'Uden navn') };
}

/**
 * Slet en gemt session.
 *
 * Rækkefølgen er med vilje: listen først, payloaden bagefter, og kun hvis
 * listen faktisk blev skrevet. Omvendt (eller uden tjekket) ville en afvist
 * liste-skrivning efterlade en session i listen, hvis data er væk: den kan
 * ikke gendannes og siger bare "Kunne ikke hente session data!".
 *
 * @returns {boolean} false hvis sletningen ikke kunne skrives
 */
export function deleteSession(sessionId) {
    return deleteSessions([sessionId]);
}

/**
 * Slet flere gemte sessioner på én gang ("Slet de valgte" i Historik-fanen).
 * Listen skrives ÉN gang. Først derefter slettes datafilerne. Afviser lageret
 * skrivningen af listen, slettes intet, og så står alle sessionerne der
 * stadig. Omvendt (datafilerne først) kunne en afvist skrivning efterlade
 * sessioner i listen uden data.
 *
 * @param {Array} sessionIds
 * @returns {boolean} false hvis listen ikke kunne skrives
 */
export function deleteSessions(sessionIds) {
    const doomed = new Set(sessionIds);
    // 1. Fjern fra listen.
    const history = storage.getHistory().filter(s => !doomed.has(s.id));
    if (storage.saveHistory(history, QUIET) === false) return false;

    // 2. Slet datafilerne, men ikke dem, en anden klasse (fx en kopi) har i
    // sin liste.
    for (const id of doomed) {
        if (!storage.sessionUsedElsewhere(id)) storage.deleteSessionPayload(id);
    }
    return true;
}

/**
 * Omdøb en gemt session. Navnet står to steder, i listen og i payloaden,
 * og BEGGE skal med, ellers viser listen ét navn og forhåndsvisningen et
 * andet. Lykkes den ene skrivning ikke, meldes hele omdøbningen som fejlet.
 * En halv omdøbning må ikke kvitteres som en hel.
 *
 * Afvises payloaden, efter at listen er skrevet, skrives listen tilbage med
 * det gamle navn. Ellers stod det nye navn i Historik (også efter en
 * genindlæsning), mens beskeden sagde "Kunne ikke gemme det nye navn"
 * (319. gennemsyn). Et længere navn gør payloaden længere, så den kan
 * afvises, selv om listen lige gik igennem. Den gamle liste fyldte det,
 * den fyldte før, så den kan altid skrives tilbage.
 *
 * En session, der er blevet over 90 dage gammel, mens fanen stod åben,
 * luges ud af saveHistory() i samme skrivning (pruneHistoryMeta), som
 * oprydningen ved næste opstart ville have gjort. Så svares 'expired', så
 * Historik kan sige, hvorfor rækken forsvandt. Før svarede funktionen
 * true, og rækken forsvandt uden et ord (354. gennemsyn).
 *
 * @returns {boolean|'expired'} false hvis navnet er tomt, sessionen ikke
 *   findes, eller en af de to skrivninger blev afvist
 */
export function renameSession(sessionId, newName) {
    if (!newName || !newName.trim()) return false;
    const trimmed = newName.trim();

    // 1. Opdater metadata-listen.
    const history = storage.getHistory();
    const entry = history.find(s => s.id === sessionId);
    if (!entry) return false;
    const oldName = entry.name;
    entry.name = trimmed;
    const expired = storage.pruneHistoryMeta(history).dropped.includes(entry);
    if (storage.saveHistory(history, QUIET) === false) return false;
    // Udrensningen har slettet både linjen og payloaden. Intet at omdøbe.
    if (expired) return 'expired';

    // 2. Opdater payload. Deler en anden klasse sessionen (se
    // storage.sessionUsedElsewhere), røres den ikke, ellers får sessionen
    // også det nye navn dér. Forhåndsvisningen tager navnet fra listen.
    const payload = storage.sessionUsedElsewhere(sessionId) ? null : storage.loadSessionPayload(sessionId);
    if (payload) {
        payload.name = trimmed;
        if (storage.saveSessionPayload(payload, QUIET) === false) {
            entry.name = oldName;
            storage.saveHistory(history, QUIET);
            return false;
        }
    }

    return true;
}

export function restoreSession(sessionId) {
    // 1. Hent payloaden.
    const session = storage.loadSessionPayload(sessionId);
    // Tjekkes FØR pushRun() og før den første overskrivning: en payload uden
    // grupper skal hverken give en ekstra linje i kørselsmenuen eller en halv
    // gendannelse. Se isReadableSession().
    if (!isReadableSession(session)) { if (window.notifyError) window.notifyError("Kunne ikke hente session data!"); return; }

    // Gruppesættene, som de kan bruges (usableSavedGroups), også før
    // pushRun(). Er der INGEN læselig gruppe tilbage (fx kun `null` i listen
    // fra en håndrettet backup), ville gendannelsen ellers skrive en tom
    // fordeling oven i dagens grupper. Så hellere sige fra og lade dem stå.
    const standardSet = usableSavedGroups(session.groups);
    if (standardSet.groups.length === 0) {
        window.notifyError?.('Sessionen kunne ikke hentes frem: der er ingen grupper i den, '
            + 'som kan læses. Dine grupper står uændret.');
        return;
    }
    // Matrixen hentes kun, når der er mindst én læselig matrixgruppe, ikke ud
    // fra det rå felt. Ellers kunne `matrixGroups: "abc"` eller en liste med
    // kun `null` give en tom matrix, der står som frisk.
    const matrixSet = session.type === "WITH_MATRIX"
        ? usableSavedGroups(session.matrixGroups)
        : { groups: [], dropped: 0, renamed: 0 };
    const withMatrix = matrixSet.groups.length > 0;

    // Den fordeling der er ved at blive overskrevet, skal kunne hentes tilbage
    // fra kørselsmenuen, præcis som ved en generering. Kaldes FØR den første
    // overskrivning nedenfor.
    pushRun();
    // Noterne om sidste kørsels RESULTAT handler ikke om grupperne herefter
    // (forgetRunResults i setupNotices.js).
    forgetRunResults(['standard', 'matrix']);

    // 2. Find status på eleverne.
    const currentStudents = state.currentClass.data; // alle elever i klassen NU

    // Identiteten er altid _rowId, hverken lærerens valg eller en synlig kolonne.
    // Opslaget (id først, så navnet fra en pulje) bygges pr. gruppesæt af
    // makeSessionResolver() øverst i filen.
    const activeIdCol = ROW_ID;

    // De elever sessionen FANDT i klassen, som de hedder NU. Efternølerne
    // nedenfor tælles på dem, ikke på de gemte id'er. Ved opslag på navnet
    // er de to forskellige (det gemte id er et navn, eleven har et _rowId).
    const placedIds = new Set();

    // Spøgelser: elever i sessionen, der ikke længere står i klassen (slettet
    // eller udmeldt siden). Ét pr. gemt id, også når eleven er spøgelse i både
    // stam- og matrixgrupperne. De nævnes i beskeden nedenfor.
    const ghostNames = new Map();

    // `resolve` er gruppesættets eget opslag. Se makeSessionResolver().
    const mapRestoredMembers = (resolve, savedMembers) => savedMembers.map(raw => {
        const { saved, student: studentObj } = resolve(raw);

        if (studentObj) {
            // Eleven er fundet. Id'et returneres, så GroupCard kan slå eleven
            // op og vise tags.
            const resolvedId = studentObj[activeIdCol] || studentObj.id || saved.id;
            placedIds.add(String(resolvedId).trim());
            return resolvedId;
        } else {
            // Spøgelse: eleven står ikke længere i klasselisten.
            const ghostKey = String(saved.id ?? saved.name ?? '').trim();
            if (!ghostNames.has(ghostKey)) ghostNames.set(ghostKey, plainText(saved.name) || 'Ukendt');
            return {
                id: saved.id,
                name: saved.name || "Ukendt",
                isGhost: true,
                _ghost: true
            };
        }
    });

    // Ét gemt gruppesæt tilbage som grupper. Hvert sæt er en opdeling for sig
    // og får sin egen pulje i opslaget (makeSessionResolver).
    // `set` er allerede renset af usableSavedGroups() ovenfor.
    const restoreSet = (set) => {
        const resolve = makeSessionResolver(set, currentStudents);
        const groups = set.map(g => ({
            name: g.name,
            members: mapRestoredMembers(resolve, membersOf(g)),
            // Kun et rigtigt `true` låser, så teksten "false" ikke låser.
            locked: g.locked === true,
            topic: g.topic
        }));
        // Bagefter, så de, der sidder i en gruppe, får deres navn først. En
        // fraværende, der ikke står i klassen længere, er der intet at huske om.
        set.forEach((g, i) => {
            const absent = (Array.isArray(g.absentIds) ? g.absentIds : [])
                .map(raw => resolve(raw).student).filter(Boolean)
                .map(s => String(s[activeIdCol] || s.id).trim());
            if (absent.length) groups[i].absentIds = absent;
        });
        return groups;
    };
    const restoredStandardGroups = restoreSet(standardSet.groups);

    // Emnerne skrives samlet nedenfor (saveTopicsOrSettle), ikke ét kald pr.
    // gruppe, så en fuld kvote ikke efterlader et kort med halvt nye emner.
    //
    // Kan kortet slet ikke skrives, står det FORRIGE kort tilbage med de
    // samme gruppenavne. Så får grupperne det, der står i lageret (se
    // topicSettle.js), så skærmen, matrix-runden og eksporten viser det samme
    // (restoreTopics.test.js).
    const topicResults = [];

    // 3. Opdater tilstanden.
    state.storedStandardGroups = restoredStandardGroups;

    // Klassens emneliste følger de gendannede gruppers emner, så mærkaten og
    // vælgeren siger det samme. Lærerens nuværende liste BEVARES og udvides
    // med nye emner fra sessionen. Store og små bogstaver er samme emne (som
    // findTopicIndex/eqTopic), ellers bliver
    // "Liberalisme" og "liberalisme" to emner, og gruppe-antallet rundes så
    // til et multiplum af et kunstigt højt emne-antal. Det gælder OGSÅ to
    // grupper i samme session, der staver emnet hver sin vej.
    const sessionTopics = restoredStandardGroups
        .map(g => g.topic && String(g.topic).trim())
        .filter(t => t);
    if (sessionTopics.length > 0) {
        state.currentClass.topics = mergeClassTopics(state.currentClass.topics, sessionTopics);
    }

    // Gruppens emne får KLASSENS stavemåde, FØR kortet skrives. Emnevælgeren
    // på gruppekortet er en <select>, der matcher præcist: stod der "klima"
    // på gruppen og "Klima" i emnelisten, var vælgeren tom.
    const classTopics = Array.isArray(state.currentClass.topics) ? state.currentClass.topics : [];
    const useClassSpelling = (groups) => groups.forEach(g => {
        if (g.topic) g.topic = classTopicSpelling(classTopics, g.topic);
    });
    useClassSpelling(restoredStandardGroups);

    // Sessionens emner ind, og emner for grupper, sessionen ikke har, ud,
    // i én skrivning.
    // Stamgrupperne FØR matrixen: begge ligger i samme nøgle, så matrixens
    // skrivning skal bære stamgruppernes endelige emner med.
    topicResults.push(saveTopicsOrSettle('S_', restoredStandardGroups));

    // Matrixen, hvis sessionen har en.
    if (withMatrix) {
        state.storedMatrixGroups = restoreSet(matrixSet.groups);
        useClassSpelling(state.storedMatrixGroups);
        // Matrixens emner ind, og de gamle ud, i én skrivning som ovenfor.
        topicResults.push(saveTopicsOrSettle('M_', state.storedMatrixGroups));
        // Matrixen passer nu til de netop gendannede stamgrupper, så
        // "forældet"-flaget nulstilles. Ellers kunne et skift til
        // matrixvisningen danne matrixen forfra.
        state.matrixGroupsStale = false;
        // Sessionens matrix hører til sessionens EGNE stamgrupper, som lige er
        // skrevet ind ovenfor, så aftrykket tages af dem. Uden det ville
        // hintet enten tie for evigt eller fyre med det samme.
        state.matrixSourceFingerprint = matrixOrigins(state.storedStandardGroups, state.storedMatrixGroups, state.currentClass?.matrixSettings?.matrixRepresentationType);
    } else {
        state.storedMatrixGroups = null; // sessionen havde kun stamgrupper
        // Ingen matrixgrupper, så ingen matrix-emner. Afvises skrivningen, er
        // der ingen matrixgrupper at vise dem på, og næste matrix-runde
        // rydder dem selv (landAnswer), så ingen besked om det.
        storage.replaceTopicsForPrefix('M_', []);
        // Sessionen havde ingen matrix, men stamgrupperne er nye, så en
        // matrix skal netop dannes forfra (matrix-runden siger det: matrixStaleHint).
        state.matrixGroupsStale = true;
        state.matrixSourceFingerprint = null;
    }

    // 4. Gem (Vue tegner selv om, fordi tilstanden er reaktiv).
    //
    // Skrivningen kan blive afvist (fuld lagerplads, Safari i privat browsing).
    // Så står den gendannede session på skærmen UDEN at ligge i lageret, og
    // næste genindlæsning henter de gamle grupper frem igen. Beskeden gives
    // her, fordi begge kaldsteder (HistoryTab og PreviewSessionModal) kalder
    // funktionen uden at se på svaret, som i `restoreRun()` i runHistory.js.
    // Emnekortet får sin egen besked: falder KUN den skrivning, er grupperne
    // gemt og står rigtigt efter en genindlæsning, men uden emne eller med
    // de forrige emner (saveTopicsOrSettle har lagt det samme på grupperne).
    const groupsSaved = storage.saveGroupsToStorage({ quiet: true }) !== false;
    if (!groupsSaved) {
        storage.notifyGroupsNotSaved(
            'Sessionen er hentet frem, men kunne IKKE gemmes. Browserens '
            + 'lagerplads er fuld. Grupperne står på skærmen nu, men er væk, '
            + 'når du genindlæser siden. Ryd op og hent sessionen igen.'
        );
    } else if (topicResults.includes('stale')) {
        // Grupperne ER gemt; kun emnerne kunne ikke skrives, og de forrige
        // står tilbage, nu også på grupperne, så alt viser det samme.
        window.notifyError?.(
            'Sessionen er hentet frem, men dens emner kunne ikke gemmes. '
            + 'Browserens lagerplads er fuld. Grupperne står med emnerne fra før. '
            + 'Slet en gammel session for at frigøre plads, og hent sessionen igen.'
        );
    } else if (topicResults.includes('cleared')
        && (sessionTopics.length > 0 || matrixSet.groups.some(g => g.topic))) {
        window.notifyError?.(
            'Sessionen er hentet frem, men dens emner kunne ikke gemmes. '
            + 'Browserens lagerplads er fuld, så grupperne står uden emne. '
            + 'Slet en gammel session for at frigøre plads, og hent sessionen igen.'
        );
    }

    // Klassen selv gemmes også: emnelisten kan have fået sessionens emner
    // (mergeClassTopics ovenfor). Før lå den kun i hukommelsen, til noget
    // andet gemte klassen eller fanen blev lukket. Trykkede læreren
    // "Arbejd her i stedet" i en anden fane imens, gemte denne fane kun det,
    // der ventede, og den anden fane fik klassen uden emnerne (425.
    // gennemsyn). Samme kald som gendannelsen af grupper (restoreGroups.js)
    // og kørselsmenuen (RunHistoryMenu.vue). Er intet ændret, skrives intet.
    // Kun når grupperne er gemt: ellers kommer de forrige grupper frem ved
    // en genindlæsning, og så hører sessionens emner ikke til dem. Og
    // beskeden ovenfor skal stå alene, ikke sammen med den almene om et
    // fuldt lager (238).
    const classSaved = groupsSaved ? autoSave() : undefined;

    // Aftrykket skal følge med, ellers peger det stadig på de grupper, der
    // lige blev skiftet ud, og så tror kørselsmenuen, at læreren har flyttet
    // elever i hånden.
    //
    // Og reglerne skal med: sessionen gemte selv de regler, den blev dannet
    // med (`activeRules`). Ellers parres grupperne med dagens regler i
    // kørselsstakken. `captureActiveRules()` gemmer i formen
    // `name`/`attribute`/`values`, så den pakkes tilbage til UI'ets
    // `{type, column, value}`. Ellers ville `hasSettingsChanges()` se to
    // forskellige former og spørge læreren om indstillinger, der er ens.
    //
    // Kun regler med en form, appen kan regne på (isRuleShape i
    // classShape.js). En regel, der er `null`, må ikke kaste her, EFTER at
    // grupperne er skrevet.
    //
    // Og kun regler på kolonner, klassen har NU. Sessionens kopi af reglerne
    // følger ikke med, når en kolonne omdøbes eller slettes (det gør kun
    // kørselshistorikkens, se forEachRunRuleList i columnActions.js). Kom en
    // regel på en kolonne, der er væk, med herind, lagde næste "Dan grupper"
    // den i kørselsmenuen, og "Ja, tag alt med" satte den tilbage i
    // opskriften (286. gennemsyn).
    const knownColumns = new Set(teacherColumns(state.currentClass.columns));
    const sessionRules = Array.isArray(session.activeRules)
        ? session.activeRules.filter(isRuleShape).map(r => ({
            type: r.name || r.type || 'distribute',
            column: r.attribute || r.column || '',
            value: r.values ?? r.value ?? '',
        })).filter(r => knownColumns.has(r.column))
        : null;
    if (sessionRules) markCleanWithInputs({ rules: sessionRules });
    else markClean();

    // Skift til gruppe-fanen.
    state.classViewTab = 'groups';

    // Har sessionen kun stamgrupper, vises de (ikke matrix).
    state.activeView = withMatrix ? 'matrix' : 'standard';

    // Det, der blev ladt ude eller omdøbt, siges. En halv gendannelse må
    // ikke ligne en hel (samme regel som backup-kvitteringen).
    const dropped = standardSet.dropped + matrixSet.dropped;
    const renamed = standardSet.renamed + matrixSet.renamed;
    if ((dropped > 0 || renamed > 0) && window.notifyInfo) {
        const parts = [];
        if (dropped > 0) parts.push(`${dropped} ${dropped === 1 ? 'gruppe' : 'grupper'} i den kunne ikke læses og er ladt ude`);
        if (renamed > 0) parts.push(`${renamed} ${renamed === 1 ? 'gruppe' : 'grupper'} havde intet brugbart navn og har fået et nyt`);
        window.notifyInfo(`Sessionen er hentet frem, men ${parts.join(', og ')}.`);
    }

    // Efternølere: elever i klassen NU, som hverken en stam- eller en
    // matrixgruppe fandt. Tælles her, EFTER matrixen er slået op, så
    // placedIds har begge sæt med. Fraværende (_excluded) er ikke efternølere.
    const latecomers = currentStudents.filter(s => {
        if (s._excluded) return false;
        const studentId = s[activeIdCol] || s.id;
        return !placedIds.has(String(studentId).trim());
    });
    // Beskeden NÆVNER eleverne (op til tre) og siger, hvad læreren kan gøre,
    // så hun ikke selv skal lede kortene igennem. Eleven er ikke nødvendigvis
    // ny, måske bare fraværende, da sessionen blev gemt. Samme mønster som
    // matrix-advarslen i generation.js.
    if (latecomers.length > 0 && window.notifyInfo) {
        const n = latecomers.length;
        // Ved ens navne står det, der skiller dem ad (messageName).
        const names = joinNames(latecomers.slice(0, 3)
            .map(s => messageName(s[ROW_ID]))
            .filter(Boolean));
        window.notifyInfo(
            `${n} ${n === 1 ? 'elev' : 'elever'} fra klassen står ikke i nogen gruppe i sessionen`
            + (names ? ` (${names}${n > 3 ? ' m.fl.' : ''})` : '')
            + `. Sæt ${n === 1 ? 'eleven' : 'dem'} ind med "Tilføj efternøler".`
        );
    }

    // Spøgelser: sessionen har elever, der ikke længere står i klassen. De
    // står på kortene med et mærke, men en grøn "hentet frem" alene lignede
    // en hel gendannelse, og grupperne har nu en elev mindre end dengang
    // (535. gennemsyn: 120 elever, to slettet, Gendan sagde intet).
    if (ghostNames.size > 0 && window.notifyInfo) {
        const n = ghostNames.size;
        const names = joinNames([...ghostNames.values()].slice(0, 3));
        window.notifyInfo(
            `${n} ${n === 1 ? 'elev' : 'elever'} i sessionen står ikke længere i klassen`
            + ` (${names}${n > 3 ? ' m.fl.' : ''}).`
            + ` ${n === 1 ? 'Eleven står' : 'De står'} stadig på kortene med et mærke.`
        );
    }

    // Gik alt godt, siges det, hvilken session der nu står på skærmen (489.
    // gennemsyn). Før skiftede Gendan bare til Grupper-fanen uden et ord,
    // mens "Gendan grupper" og kørselsmenuen begge kvitterer. Sessioner, der
    // er gemt samme dag, ligner hinanden, så navnet er det, læreren kan
    // genkende. Navnet tages fra Historiks liste (den omdøbes altid), ellers
    // fra sessionen selv. Er der allerede sagt noget ovenfor, står den besked
    // alene.
    const nothingSaid = groupsSaved && topicResults.every(r => r !== 'stale')
        && !(topicResults.includes('cleared') && (sessionTopics.length > 0 || matrixSet.groups.some(g => g.topic)))
        && dropped === 0 && renamed === 0 && latecomers.length === 0
        && ghostNames.size === 0;
    if (nothingSaid) {
        const entry = storage.getHistory().find(s => s && s.id === sessionId);
        const name = topicText(entry?.name ?? session.name).trim();
        // Den grønne kvittering venter på klassens gem (emnelisten kan have
        // fået sessionens emner). Bliver klassen afvist, fordi lageret er
        // fuldt, har gemmet allerede vist den røde besked, og
        // retryFailedSave() gemmer klassen, når læreren gør plads. En grøn
        // "hentet frem" under den røde var to beskeder, der sagde hver sit
        // (522. gennemsyn, som Gendan grupper i 520.).
        Promise.resolve(classSaved).then(res => {
            if (res && res.error) return;
            window.notifySuccess?.(name ? `Sessionen "${name}" er hentet frem.` : 'Sessionen er hentet frem.');
        });
    }
}

export function loadSessionForPreview(sessionId) {
    const session = storage.loadSessionPayload(sessionId);
    // null → PreviewSessionModal viser "Kunne ikke indlæse sessionen."
    if (!isReadableSession(session)) return null;
    // Samme rensning og samme "ingen grupper"-grænse som restoreSession(),
    // så forhåndsvisningen ikke lover noget andet end "Gendan" gør.
    const standardSet = usableSavedGroups(session.groups);
    if (standardSet.groups.length === 0) return null;

    const currentStudents = state.currentClass.data;
    const byId = buildStudentIndex(currentStudents);

    // De gemte medlemmer bliver til { name, isGhost } til forhåndsvisningen.
    // Spøgelse = en elev, der ikke længere står i klassen. Flaget er det samme
    // som restoreSession sætter. Navnet får ingen markering her:
    // PreviewSessionModal tegner den selv.
    // Opslaget er det SAMME som gendannelsens (makeSessionResolver), ellers
    // kunne forhåndsvisningen love noget andet end det "Gendan" gør.
    const mapMembers = (resolve, savedMembers) => savedMembers.map(raw => {
        const { saved, student: studentObj } = resolve(raw);

        if (studentObj) {
            // Aktiv elev: vis lærerens valgte visningskolonne.
            const name = memberDisplayName(studentObj[ROW_ID], currentStudents, state.displayColumn, byId);
            return { name, isGhost: false };
        } else {
            // Spøgelse: eleven står ikke længere i klassen.
            return { name: saved.name || 'Ukendt', isGhost: true };
        }
    });

    // Ét opslag pr. gruppesæt. Se makeSessionResolver().
    // Emnet i klassens stavemåde, som "Gendan" giver gruppen (useClassSpelling
    // i restoreSession). Ellers stod "klima" her og "Klima" på kortet bagefter.
    const classTopics = Array.isArray(state.currentClass.topics) ? state.currentClass.topics : [];
    const previewSet = (set) => {
        const resolve = makeSessionResolver(set, currentStudents);
        return set.map(g => ({
            name: g.name,
            members: mapMembers(resolve, membersOf(g)),
            topic: g.topic ? classTopicSpelling(classTopics, g.topic) : ''
        }));
    };

    const standard = previewSet(standardSet.groups);

    let matrix = null;
    if (session.type === "WITH_MATRIX") {
        const matrixSet = usableSavedGroups(session.matrixGroups);
        if (matrixSet.groups.length > 0) matrix = previewSet(matrixSet.groups);
    }

    // Navnet fra klassens liste, som Historik-fanen viser. Payloadens navn
    // kan være et andet, når to klasser deler sessionen (renameSession).
    const meta = storage.getHistory().find(e => e.id === sessionId);
    return { name: meta && meta.name != null ? meta.name : session.name, standard, matrix };
}
