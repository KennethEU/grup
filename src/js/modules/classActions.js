import { state, onRowsGone } from './state.js';
import { modalActions } from './modalState.js';
import * as api from './api.js';
import * as storage from './storage.js';
import { togetherComponents, togetherConflict, togetherPath } from './together.js';
import { namesText } from './recipe.js';
import { endSentence } from './nameList.js';
import { ensureRowIds, ROW_ID, orderIdsByRow, teacherColumns, ghostRemovedMembers } from './students.js';
import { messageName } from './lookups.js';
import { STORAGE_FULL_GENERAL } from './classStore.js';
import { deferredWritesSettled, writeBlocked } from './classLock.js';
import { notificationState, notificationActions } from './notificationState.js';

// Ting, der venter på at blive skrevet ind i klassen, når fanen lukkes.
//
// Flere steder i UI'et samles kald med debounce(), så 30 tastetryk i en celle
// ikke bliver til 30 gem. Prisen er, at ændringen i et kort øjeblik kun
// findes i hukommelsen. Her kan sådan et sted melde sig, så flushPendingWrites()
// kan nå at køre det, inden siden forsvinder.
const pendingWrites = new Set();

/**
 * Meld en udskudt skrivning til. Returnerer en funktion, der framelder igen.
 * Kald den i komponentens onUnmounted, ellers holdes en komponent, der er
 * væk, i live.
 */
export function registerPendingWrite(flushFn) {
    pendingWrites.add(flushFn);
    return () => pendingWrites.delete(flushFn);
}

/**
 * Kør de udskudte skrivninger nu, men gem ikke klassen bagefter.
 *
 * Kaldes, før klassen på skærmen skiftes (selectClass i useClasses.js). En
 * udskudt skrivning slår klassen op, når den kører, ikke da læreren lavede
 * ændringen. Kørte den efter skiftet, ville den ramme den nye klasse eller
 * blive droppet (e2e/klasseskift_gemmer.spec.ts).
 *
 * Hvorfor ikke flushPendingWrites(): den slutter med et autoSave(), uanset om
 * noget ventede. selectClass() nås også lige efter en gendannelse fra backup,
 * og har den skrevet oven i den åbne klasse, er det, fanen har i hukommelsen,
 * den gamle udgave. Et autoSave dér ville skrive den gamle oven i den
 * gendannede. Her gemmes kun det, der faktisk ventede.
 *
 * Gentages, til intet venter: opskriftens flush sender indstillingerne til
 * Grupper-fanen, som så selv sætter et udskudt gem i gang.
 */
export function flushPendingEdits() {
    for (let round = 0; round < 5; round++) {
        let ran = false;
        for (const flush of [...pendingWrites]) {
            try {
                if (flush()) ran = true;
            } catch (e) {
                console.error('[classActions] Udskudt skrivning fejlede:', e);
            }
        }
        if (!ran) return;
    }
}

/**
 * Tag fokus fra det felt, læreren står i, så det skrevne kommer ind i klassen.
 *
 * En celle i elevlisten skrives først ved `blur` (onCellBlur i
 * StudentTable.vue). Fjernes cellen, mens hun skriver i den, sender Chromium
 * selv et blur, men Firefox og Safari gør ikke, og så er teksten væk. Kald
 * derfor denne, før noget andet end et klik skifter visningen: browserens
 * Tilbage og Frem (useTopbarNav.js), og når låsen går til en anden fane
 * (useClasses.js).
 */
export function commitActiveField() {
    const el = typeof document !== 'undefined' ? document.activeElement : null;
    if (el && el !== document.body && typeof el.blur === 'function') el.blur();
}

/**
 * Sidste chance for at få alt ned i localStorage, før fanen lukkes eller
 * genindlæses. Kaldes fra main.js på `pagehide` og `beforeunload`.
 *
 * Rækkefølgen er ikke tilfældig:
 *
 *  1. Tag fokus fra det felt, der redigeres. Elevtabellens celler er
 *     contenteditable, og teksten skrives først ind i klassen ved `blur`.
 *     Lukker læreren fanen med markøren i cellen, fyrer der aldrig et blur.
 *     `blur()` udløser cellens egen handler synkront, så værdien er i
 *     klassen, inden koden går videre.
 *  2. Kør de udskudte opdateringer, så de når at skrive deres ændring ind i
 *     klassen (fx gruppestørrelsen, der venter 0,3 s på flere klik).
 *  3. Gem klassen én gang. Alle de debouncede veje ender alligevel her, så
 *     ét kald dækker dem alle, også elevtabellens celleredigering.
 */
export function flushPendingWrites() {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (active && typeof active.blur === 'function'
        && (active.isContentEditable || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        active.blur();
    }

    for (const flush of pendingWrites) {
        try {
            flush();
        } catch (e) {
            // Én komponent, der fejler, må ikke forhindre gemmet nedenfor.
            console.error('[classActions] Udskudt skrivning fejlede:', e);
        }
    }

    autoSave();
}

/**
 * Sæt Vis-kolonnen (det navn, der står på gruppekortene) ud fra klassen.
 *
 * Prioritet: (1) den kolonne, læreren gemte med klassen (`id_column`, hvis
 * værdi er lærerens valg), (2) et valg, der stadig er gyldigt, (3) ellers
 * den første synlige kolonne.
 *
 * Kaldes, når klassen indlæses (`selectClass` i useClasses.js), og fra
 * ClassView, når klassen skifter. ClassView findes kun, mens læreren står i
 * klassen. Uden kaldet ved indlæsning står Vis-kolonnen tom efter en
 * genindlæsning i Hjælp eller Import & backup, og næste gem skriver den
 * første kolonne ind i stedet for lærerens eget valg.
 */
export function syncDisplayColumn() {
    const cls = state.currentClass;
    const visible = teacherColumns(cls?.columns);
    if (visible.length === 0) {
        state.displayColumn = '';
    } else if (cls.id_column && visible.includes(cls.id_column)) {
        state.displayColumn = cls.id_column;
    } else if (!(state.displayColumn && visible.includes(state.displayColumn))) {
        state.displayColumn = visible[0];
    }
}

/**
 * Gem den åbne klasse. Svaret er lagerets svar (et løfte): `{ success }`,
 * `{ success, unchanged }` eller `{ error }`. De fleste kaldere ser bort fra
 * det. retryFailedSave() nedenfor bruger det.
 */
export function autoSave() {
    if (!state.currentClass) return Promise.resolve(undefined);

    const isMatrix = state.activeView === 'matrix';

    const rawRules = isMatrix
        ? (state.currentClass.matrixRules || [])
        : (state.currentClass.rules || []);

    const settingsKey = isMatrix ? 'matrixSettings' : 'settings';
    const currentUiSettings = state.currentClass[settingsKey] || {
        groupMode: state.groupMode || 'size',
        groupTarget: '4',
        groupMod: '+'
    };

    if (isMatrix) {
        state.currentClass.matrixSettings = currentUiSettings;
        state.currentClass.matrixRules = rawRules;
    } else {
        state.currentClass.settings = currentUiSettings;
        state.currentClass.rules = rawRules;
    }

    // Klassens `id_column`-felt gemmer lærerens visningskolonne. Identiteten
    // (_rowId) ligger på selve elevrækkerne og gemmes ikke separat.
    const displayColValue = state.displayColumn
        || (state.currentClass.columns && state.currentClass.columns[0])
        || '';
    // Hukommelsen skal sige det samme som lageret. syncDisplayColumn() (når
    // elevlistens side tegnes forfra) foretrækker klassens `id_column`, så
    // et gammelt valg her ville tage lærerens nye tilbage.
    state.currentClass.id_column = displayColValue;

    const cls = state.currentClass;
    const result = api.saveClassData(cls.filename, {
        data: cls.data,
        rules: cls.rules,
        id_column: displayColValue,
        separations: cls.separations,
        settings: cls.settings,
        matrixSettings: cls.matrixSettings,
        matrixRules: cls.matrixRules,
        topics: cls.topics || [],
        columnOrders: cls.columnOrders || {},
        togetherGroups: cls.togetherGroups || [],
        preferGroups: cls.preferGroups || [],
        hiddenColumns: cls.hiddenColumns || [],
        // Noter om skalaen pr. kolonne (Ranger og Kategorisér, scaleNotesFor
        // i columnOrders.js).
        scaleNotes: cls.scaleNotes || {},
        // Kun brugt, når klassen ingen elever har: så er der ingen
        // rækker at udlede kolonnerne af (se updateClass i classStore.js).
        columns: cls.columns || [],
    });

    // Blev et gem af netop denne klasse afvist, og går et almindeligt gem nu
    // igennem (der er blevet plads, fx i en anden fane), er det afviste gemt
    // med: et gem skriver hele klassen. Før blev den røde besked stående og
    // sagde "det seneste kunne ikke gemmes", til læreren lukkede den (499.
    // gennemsyn). Kun den samme klasse i hukommelsen tæller (samme objekt):
    // er læreren skiftet klasse, er det afviste tabt, og et gem i den nye
    // klasse må ikke sige "gemt nu" om det. Et svar fra køen efter et hæng
    // (`deferred`) står endnu ikke i lageret.
    return Promise.resolve(result).then(res => {
        if (res && res.error) {
            rejectedClass = cls;
        } else if (res && res.success && !res.unchanged && !res.deferred && rejectedClass === cls) {
            rejectedClass = null;
            settleStorageNotices(res);
        }
        return res;
    });
}

/**
 * Gem den åbne klasse, og vis den grønne kvittering først, når lageret har
 * sagt ja. Afvises klassen (fuldt lager), har gemmet selv vist den røde
 * besked, og retryFailedSave() gemmer, når læreren gør plads. Før stod den
 * grønne "gemt" under den røde, og ændringen var væk efter en genindlæsning
 * (524. gennemsyn, samme regel som Gendan grupper i 520. og Hent frem i 522.).
 *
 * Teksten skal være bygget, før funktionen kaldes: flere vinduer lukker lige
 * efter, og svaret kommer først et øjeblik senere.
 *
 * "Uændret" og et svar fra køen (`deferred`) er ikke en fejl og kvitteres grønt.
 * @param {string} text den grønne kvittering
 * @returns {Promise} lagerets svar, som autoSave()
 */
export function saveAndConfirm(text) {
    return Promise.resolve(autoSave()).then(res => {
        if (!(res && res.error)) window.notifySuccess?.(text);
        return res;
    });
}

// Klassen i hukommelsen, hvis seneste gem blev afvist (se autoSave).
let rejectedClass = null;

/**
 * Venter noget i den åbne klasse på et nyt forsøg, fordi lageret var fuldt
 * (klassen eller dens grupper)? Kun et opslag, skriver intet. Bruges, når en
 * anden fane giver plads med en nøgle, der ikke er klasselisten, fx en
 * slettet session i Historik (onForeignClassesChange i useClasses.js, 512.
 * gennemsyn): så kaldes retryFailedSave() kun, når der er noget at gemme.
 */
export function hasRejectedSave() {
    return (rejectedClass !== null && rejectedClass === state.currentClass)
        || storage.hasUnsavedGroups();
}

/** Den almene røde besked om fuldt lager, hvis den står. */
function storageFullNotice() {
    return notificationState.notifications
        .find(n => n.type === 'error' && n.message === STORAGE_FULL_GENERAL);
}

/**
 * Prøv at gemme den åbne klasse og dens grupper igen, efter at læreren har
 * gjort plads i lageret (slettet en anden klasse eller sessioner i Historik).
 *
 * Et gem, der blev afvist, fordi lageret var fuldt, ligger kun i hukommelsen.
 * Den røde besked beder læreren slette noget, men gjorde hun det, blev
 * ændringen først gemt ved næste ændring i klassen. Skiftede hun klasse før
 * det, var den væk: et klasseskift gemmer kun det, der venter
 * (flushPendingEdits), ikke hele klassen (324. gennemsyn). Grupperne (Dan
 * grupper, et træk, en gendannelse) gemmes for sig og kom ikke med før 326.
 * gennemsyn: de var væk ved næste genindlæsning, og kvitteringen sagde
 * alligevel "gemt nu" (retryUnsavedGroups i storage.js).
 *
 * Gratis, når intet venter: updateClass skriver ingenting, når fanen intet
 * nyt har (_hasOwnChange), og grupperne kun, når de blev afvist.
 *
 * Beskederne: den almene røde besked fjernes kun, når INTET længere venter
 * (klassen gemt eller uændret, og grupperne gemt eller intet at gemme), og
 * mindst én ting faktisk blev gemt nu. De særlige beskeder om grupperne
 * ("… dan grupperne igen") fjernes, når grupperne er gemt. Er en besked
 * fjernet, får læreren at vide, at det nu er gemt.
 *
 * Svaret siger, om noget STADIG ikke er gemt (`{ pending: true }`). Backuppen
 * bruger det: den læser lageret, så det, der kun står i hukommelsen, kommer
 * ikke med (433. gennemsyn).
 *
 * @returns {Promise<{ pending: boolean }>}
 */
export async function retryFailedSave() {
    // En anden fane har klassen nu. Lageret siger ja uden at skrive noget
    // (updateClass og safeStorageSet), og så kvitterede fanen grønt "gemt nu"
    // for grupper, der var tabt (636. gennemsyn).
    if (writeBlocked()) return { pending: hasRejectedSave() };
    let res;
    try {
        res = await autoSave();
        // Har fanen lige hængt (fx efter en time skjult i Chrome), venter
        // gemmet på låseoversigten (deferWrite i classLock.js) og svarer
        // "gemt", før det står i lageret. Backuppen læste så lageret, før
        // køen nåede frem, og filen manglede det, der lige var gemt igen
        // (483. gennemsyn). Vent på køen, og gem igen: det andet svar siger,
        // om noget stadig venter. "Uændret" tæller ikke som "gemt nu", for
        // det er uvist, om køen havde noget nyt. Så kan den røde besked blive
        // stående, men kvitteringen siger aldrig "gemt nu" om noget, der
        // ikke var tabt.
        if (res && res.deferred) {
            await deferredWritesSettled();
            res = await autoSave();
        }
    } catch (e) {
        console.error('[classActions] Nyt forsøg på at gemme fejlede:', e);
        return { pending: true };
    }
    // Er beskeden allerede fjernet af gemmet selv (autoSave ovenfor), finder
    // dette kald ingen besked og kvitterer ikke en gang til.
    return settleStorageNotices(res);
}

/**
 * Prøv grupperne igen, og fjern de røde beskeder om fuldt lager, der ikke
 * længere passer. `res` er svaret fra klassens gem (autoSave). Delt af
 * retryFailedSave() og et almindeligt gem, der går igennem, mens beskeden
 * står (autoSave ovenfor).
 *
 * @returns {{ pending: boolean }}
 */
function settleStorageNotices(res) {
    const notice = storageFullNotice();
    const groups = storage.retryUnsavedGroups();

    const classSaved = !!(res && res.success && !res.unchanged);
    const classOk = !res || !!res.success;
    const groupsSaved = groups.state === 'saved';
    let removed = false;
    if (groupsSaved) {
        for (const n of [...notificationState.notifications]) {
            if (n.type === 'error' && groups.messages.includes(n.message)) {
                notificationActions.remove(n.id);
                removed = true;
            }
        }
    }
    if (notice && classOk && groups.state !== 'failed' && (classSaved || groupsSaved)) {
        notificationActions.remove(notice.id);
        removed = true;
    }
    const pending = !classOk || groups.state === 'failed';
    if (!removed) return { pending };
    // Står klassen stadig ikke gemt, er kun grupperne gemt, og den almene
    // besked bliver stående. Så må kvitteringen ikke sige "det hele".
    window.notifySuccess?.(classOk
        ? 'Der er plads igen, og det, der ikke kunne gemmes, er gemt nu.'
        : 'Grupperne er gemt nu.');
    return { pending };
}

/**
 * Elevrækkerne er fjernet fra klassen (Slet i elevlisten, Erstat elevlisten):
 * de står videre i grupperne med navn og spøgelses-mærke i stedet for "(uden
 * navn)" (forslag W1). Navnet tages fra Vis-kolonnen, som gruppekortene
 * bruger. Grupperne gemmes kun, når noget er ændret.
 *
 * @param {object[]} removedRows  de fjernede elevrækker
 */
export function ghostRemovedStudents(removedRows) {
    const col = state.displayColumn || teacherColumns(state.currentClass?.columns)[0] || '';
    const names = new Map();
    for (const row of removedRows || []) {
        const id = String(row?.[ROW_ID] ?? '').trim();
        if (id) names.set(id, String(row?.[col] ?? '').trim());
    }
    if (!names.size) return;
    const std = ghostRemovedMembers(state.storedStandardGroups, names);
    const mtx = ghostRemovedMembers(state.storedMatrixGroups, names);
    if (!std.changed && !mtx.changed) return;
    if (std.changed) state.storedStandardGroups = std.groups;
    if (mtx.changed) state.storedMatrixGroups = mtx.groups;
    storage.saveGroupsToStorage();
}

// Fortryd og gentag (state.js) melder de elever, de tager ud af klassen,
// hertil, så de også står som spøgelser på gruppekortene.
onRowsGone(ghostRemovedStudents);

export function handleAddRow() {
    if (!state.currentClass) return;
    const newRow = {};
    if (state.currentClass.columns) {
        state.currentClass.columns.forEach(col => newRow[col] = "");
    }
    if (!state.currentClass.data) state.currentClass.data = [];
    state.currentClass.data.unshift(newRow); // øverst
    // Den nye elev skal have sin egen identitet med det samme. Ellers deler
    // to tomme rækker nøgle, og markering/redigering ville smitte mellem dem.
    ensureRowIds(state.currentClass.data);
    autoSave();
    // Id'et, så værktøjslinjen kan sætte markøren i den nye elevs første celle.
    return newRow[ROW_ID];
}

// Kolonner tilføjes og slettes i værktøjslinjen (StudentToolbar.confirmAddCol
// og modalActions.openDeleteColumn), ikke her.

/**
 * De `_rowId`, der faktisk står i klassen lige nu.
 *
 * Begge aftale-veje spørger om det samme, "er eleven her stadig?", og skal
 * svare ens.
 */
function knownRowIds(data) {
    const rows = Array.isArray(data) ? data : [];
    return new Set(rows.map(row => String(row?.[ROW_ID] ?? '').trim()).filter(Boolean));
}

function normalizedRuleIds(rule) {
    return [...new Set((rule?.ids || []).map(id => String(id).trim()).filter(Boolean))].sort();
}

function idsCoveredByRule(ids, rule) {
    const existingIds = normalizedRuleIds(rule);
    if (existingIds.length < ids.length) return false;
    const existing = new Set(existingIds);
    return ids.every(id => existing.has(id));
}

// En undgåelse med flere elever dækker alle sine delmængder: ingen af dem må
// sidde sammen. Den mindre regel gør derfor ingen forskel, så længe den store
// står. Men den er lærerens, og hun har ikke trukket den tilbage.
//
// Derfor slettes den ikke: fjerner læreren senere den store regel, skal
// løftet om de to elever stadig stå. Rækken peges ud i listen, og læreren
// bestemmer selv.
export function coveredSeparationIndexes(rules = []) {
    const covered = new Set();
    rules.forEach((rule, index) => {
        const ids = normalizedRuleIds(rule);
        if (ids.length < 2) return;
        const isCovered = rules.some((other, otherIndex) => {
            if (index === otherIndex) return false;
            const otherIds = normalizedRuleIds(other);
            if (otherIds.length < ids.length) return false;
            // Ved helt ens regler er det den første, der dækker de øvrige.
            if (otherIds.length === ids.length && otherIndex > index) return false;
            return ids.every(id => otherIds.includes(id));
        });
        if (isCovered) covered.add(index);
    });
    return covered;
}

// Vis den aftale, læreren lige har lavet (se modalActions.openAgreements).
// Den står sidst i listen, så med mange aftaler skal vinduet rulle ned til den.
function openAgreements(tab) {
    modalActions.openAgreements(tab);
    state.agreementShowNewest = true;
}

export function handleSeparateAction() {
    const cls = state.currentClass;
    if (!cls) return;
    // Kun elever, der stadig er i klassen. Markeringen peger på _rowId, og
    // id'et overlever eleven. En undgåelse med et dødt id kan aldrig gå i
    // brug (generation.js filtrerer den fra), men den står i listen, tælles i
    // badget og dækker en rigtig undgåelse af de samme elever. Samme vagt som
    // i handleTogetherAction() nedenfor, på det sted, hvor aftalen skrives.
    const known = knownRowIds(cls.data);
    // Rækkefølge = elevlistens, ikke id'ets. Se orderIdsByRow() i students.js:
    // sammenligningerne nedenfor sorterer deres egne kopier, så den gemte
    // orden er ren visning, og den skal følge det, læreren ser.
    const ids = orderIdsByRow(
        [...state.selectedForAction].filter(id => known.has(String(id ?? '').trim())),
        cls.data);
    if (ids.length < 2) {
        if (window.notifyInfo) window.notifyInfo("Vælg mindst 2 elever.");
        return;
    }

    // En undgåelse må ikke oprette en direkte eller indirekte konflikt med
    // en eksisterende Skal sammen-aftale. Kontrollen skal ligge her også,
    // fordi læreren kan starte i den modsatte ende af menuen.
    const togetherGroups = cls.togetherGroups || [];
    if (togetherGroups.length) {
        const allStudents = (cls.data || []).map(student => ({ ...student, _excluded: false }));
        const conflict = togetherConflict(
            togetherComponents(togetherGroups, allStudents),
            [{ ids }]
        );
        if (conflict) {
            // Siger tydeligt, at intet blev gemt, og hvem det gælder.
            const [a, b] = conflict.pair || conflict.ids;
            // Ved ens navne står det, der skiller dem ad (messageName).
            const nameOf = messageName;
            const via = togetherPath(togetherGroups, a, b);
            window.notifyError?.(`Undgå hinanden blev ikke gemt: ${nameOf(a)} og ${nameOf(b)} skal sammen`
                + `${endSentence(via && via.length ? ` via ${namesText(via.map(nameOf))}` : '')} `
                + 'Ret eller fjern Skal sammen-aftalen under Elevliste → Aftaler, hvis de i stedet skal adskilles.');
            return;
        }
    }

    if (!cls.separations) cls.separations = [];

    // Findes reglen allerede, også som del af en større undgåelse, er der
    // intet at tilføje. Læreren får det at vide, og listen står urørt.
    if (cls.separations.some(sep => idsCoveredByRule(ids, sep))) {
        window.notifyInfo?.('Denne undgåelse findes allerede eller er dækket af en større undgåelse.');
        return;
    }

    cls.separations.push({ ids: ids, timestamp: Date.now() });
    autoSave();
    state.selectedForAction.clear();
    // Enten vinduet eller en besked, aldrig begge dele. Vinduet viser selv
    // den nye række.
    openAgreements('separate');
}

// Aftalen ændrer ikke dagens grupper. Den bruges ved næste stamgruppedannelse.
export function handleTogetherAction() {
    const cls = state.currentClass;
    if (!cls || state.isGenerating) return;
    const known = knownRowIds(cls.data);
    // Som ved undgåelser: gemt i elevlistens rækkefølge, ikke id'ets.
    const ids = orderIdsByRow([...state.selectedForAction].filter(id => known.has(String(id ?? '').trim())), cls.data);
    if (ids.length < 2) { window.notifyInfo?.('Vælg mindst 2 elever.'); return; }
    const agreements = cls.togetherGroups || [];
    // Dublet-tjekket skal være ligeglad med rækkefølgen. Derfor sorteres
    // begge sider hver for sig her, og ikke i det, der gemmes.
    const sameSet = JSON.stringify([...ids].sort());
    if (agreements.some(a => JSON.stringify([...a.ids].sort()) === sameSet)) {
        window.notifyInfo?.('Denne Skal sammen-aftale findes allerede.');
        return;
    }
    const next = [...agreements, { ids, timestamp: Date.now() }];
    // Også fraværende elever tæller her: aftalerne skal kunne holde i morgen.
    const allStudents = cls.data.map(s => ({ ...s, _excluded: false }));
    const conflict = togetherConflict(togetherComponents(next, allStudents), cls.separations);
    if (conflict) {
        const [a, b] = conflict.pair || conflict.ids;
        const nameOf = messageName;
        const via = togetherPath(next, a, b);
        window.notifyError?.(`Skal sammen blev ikke gemt: ${nameOf(a)} og ${nameOf(b)} har en Undgå hinanden-aftale, `
            + `${endSentence(`men ville komme til at stå sammen${via && via.length ? ` via ${namesText(via.map(nameOf))}` : ''}`)} `
            + 'Ret eller fjern undgåelsen under Elevliste → Aftaler først.');
        return;
    }
    cls.togetherGroups = next;
    autoSave();
    state.selectedForAction.clear();
    // Vinduet fortæller selv, hvad aftalen betyder. Se openAgreements().
    openAgreements('together');
}

/**
 * De markerede elever, der stadig står i klassen, i elevlistens rækkefølge.
 * "Gerne med én af" åbner sit valgvindue med dem (StudentToolbar.vue).
 */
export function selectedStudentIds() {
    const cls = state.currentClass;
    if (!cls) return [];
    const known = knownRowIds(cls.data);
    return orderIdsByRow([...state.selectedForAction].filter(id => known.has(String(id ?? '').trim())), cls.data);
}

/**
 * Gem en "Gerne med én af"-aftale: `main` kommer helst i gruppe med mindst én
 * af de andre i `ids`. Gemmes som { ids: [main, makker, makker …] }, altså med
 * hovedpersonen først. Det er den samme form, motoren får (engineInput.js).
 *
 * Som de andre aftaler ændrer den ikke dagens grupper. Den bruges ved næste
 * stamgruppedannelse.
 */
export function handlePreferAction(main, ids) {
    const cls = state.currentClass;
    if (!cls || state.isGenerating) return;
    const known = knownRowIds(cls.data);
    const mainId = String(main ?? '').trim();
    const partners = orderIdsByRow(
        [...new Set((ids || []).map(id => String(id ?? '').trim()))].filter(id => id && id !== mainId && known.has(id)),
        cls.data);
    if (!known.has(mainId) || partners.length < 1) {
        window.notifyInfo?.('Vælg mindst 2 elever.');
        return;
    }
    // En makker, hovedpersonen skal undgå, giver ingen mening: Undgå hinanden
    // vejer tungere og vinder altid. Siges tydeligt, og intet gemmes.
    const nameOf = messageName;
    const avoided = partners.filter(id => (cls.separations || []).some(sep =>
        Array.isArray(sep?.ids) && sep.ids.map(x => String(x).trim()).includes(mainId)
        && sep.ids.map(x => String(x).trim()).includes(id)));
    if (avoided.length) {
        window.notifyError?.(`Gerne med én af blev ikke gemt: ${nameOf(mainId)} har en Undgå hinanden-aftale med `
            + `${endSentence(namesText(avoided.map(nameOf)))} Fjern undgåelsen under Elevliste → Aftaler først, `
            + 'eller lav aftalen uden de elever.');
        return;
    }
    const agreements = cls.preferGroups || [];
    // Samme hovedperson og samme makkere (i vilkårlig rækkefølge) er den samme aftale.
    const key = (list) => `${list[0]}|${[...list.slice(1)].sort().join(',')}`;
    const next = [mainId, ...partners];
    if (agreements.some(a => Array.isArray(a?.ids) && a.ids.length && key(a.ids.map(x => String(x).trim())) === key(next))) {
        window.notifyInfo?.('Denne Gerne med én af-aftale findes allerede.');
        return;
    }
    cls.preferGroups = [...agreements, { ids: next, timestamp: Date.now() }];
    autoSave();
    state.selectedForAction.clear();
    openAgreements('prefer');
}
