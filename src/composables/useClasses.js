// useClasses.js: klasserne i topbjælken: hent listen, vælg og indlæs en
// klasse (med indlæsningens rettelser), luk den åbne klasse, og opret, omdøb
// og slet klasser fra klassemenuen. Holder også øje med en anden fane, der
// ændrer klasselisten. Lytterne sættes på i AppTopbar.vue's onMounted.

import { ref } from 'vue';
import { CLASSES_KEY, NAV_VIEW_KEY, CLASS_TAB_KEY } from '../js/modules/storageKeys.js';
import { reactiveState as state } from '../js/modules/reactiveState.js';
import { CLASS_TABS, NAV_VIEWS } from '../js/modules/state.js';
import * as api from '../js/modules/api.js';
import * as storage from '../js/modules/storage.js';
import { classStore } from '../js/modules/classStore.js';
import { autoSave, syncDisplayColumn, flushPendingEdits, commitActiveField, retryFailedSave, hasRejectedSave } from '../js/modules/classActions.js';
import { migrateRefsToRowIds, teacherColumns, columnsOfRows } from '../js/modules/students.js';
import { normalizeCellText, fillMissingCells } from '../js/modules/cells.js';
import { normalizeColumnNames } from '../js/modules/columnActions.js';
import { clearClassMemory } from '../js/modules/classMemory.js';
import { keepShaped, isRuleShape, isSeparationShape, isUsableTarget } from '../js/modules/classShape.js';
import { tidyClassTopics } from '../js/modules/topicActions.js';
import { modalActions } from '../js/modules/modalState.js';
import { storageRead } from '../js/modules/safeStorage.js';
import { lockClass, classLockSettled, releaseClassLock, setClassLockHandlers, forgetStolenClass, deferredWritesSettled } from '../js/modules/classLock.js';

// Sider, der kan stå uden en åben klasse (se loadClasses og closeOpenClass).
const NAV_VIEWS_WITHOUT_CLASS = ['import', 'help', 'edu', 'gdpr'];
// Dem af siderne, der kun er til at læse (se leaveReadingPage).
const READING_VIEWS = ['help', 'edu', 'gdpr'];

/**
 * @param {import('vue').Ref<boolean>} isClassMenuOpen  klassemenuen (useClassMenu)
 * @param {Function} focusTriggerIfLost                 fra useClassMenu
 * @param {Function} openClassView                      vis klassen som et klik på en fane (useTopbarNav)
 */
export function useClasses({ isClassMenuOpen, focusTriggerIfLost, openClassView }) {
    // Vinduerne for Slet klasse, Omdøb klasse og Ny klasse.
    const showDeleteConfirm = ref(false);
    const deleteTarget = ref(null);
    const showRenamePrompt = ref(false);
    const renameTarget = ref(null);
    const showNewClassPrompt = ref(false);

    const classes = ref([]);

    const loadClasses = async (goToStudents = false, createdFilename = null) => {
        try {
            const classList = await api.fetchClasses();
            // Svaret kan være { error } (api.js). Så står menuen, som den
            // stod, og læreren får beskeden i stedet for en tom forside.
            if (!Array.isArray(classList)) {
                window.notifyError?.('Klasserne kunne ikke læses. Prøv at genindlæse siden. '
                    + (classList?.error || ''));
                return;
            }
            classes.value = classList;
            // Også her: slettes den ÅBNE klasse i menuen, hentes listen denne vej,
            // og Import & backup bliver stående (634.). Uden beskeden stod den
            // slettede klasse tilbage under Eksportér med sit flueben (642.).
            document.dispatchEvent(new CustomEvent('classListChanged'));

            if (classList.length > 0) {
                let targetIdx = 0;

                if (goToStudents) {
                    // En klasse er netop oprettet eller gendannet. Har den, der
                    // skrev den, sagt hvilken, åbnes netop den. "Den sidste i
                    // listen" holder kun for en ny klasse: en backup, der skrives
                    // oven i en eksisterende ("Overskriv mine"), beholder sin plads.
                    const createdIdx = createdFilename
                        ? classList.findIndex(c => c.filename === createdFilename)
                        : -1;
                    targetIdx = createdIdx !== -1 ? createdIdx : classList.length - 1;
                } else {
                    const remembered = storage.lastClassFilenames();
                    if (remembered.length > 0) {
                        const foundIdx = remembered
                            .map(name => classList.findIndex(c => c.filename === name))
                            .find(idx => idx !== -1);
                        if (foundIdx !== undefined) targetIdx = foundIdx;
                    } else {
                        const lastIdx = storage.getLastClassIndex();
                        targetIdx = (lastIdx >= 0 && lastIdx < classList.length) ? lastIdx : 0;
                    }
                }

                const target = classList[targetIdx];
                if (target) {
                    selectClass(target.filename, targetIdx, goToStudents);
                }
            } else {
                // Ingen klasser: Oversigt, med mindre fanen stod på en side,
                // der ikke kræver en klasse (fx Import & backup før F5).
                // Uden dette landede F5 på Import & backup på Oversigt (516.).
                const savedNav = storageRead('sessionStorage', NAV_VIEW_KEY);
                state.navView = NAV_VIEWS_WITHOUT_CLASS.includes(savedNav) ? savedNav : 'dashboard';
            }
        } catch (e) {
            console.error("Failed to load classes", e);
        }
    };

    // Kaldes ved classCreated-event og går til elevlisten.
    // `detail.filename` er den klasse, der skal åbnes (se loadClasses()).
    //
    // `detail.stay`: læreren har forladt importen, før den var færdig (Tilbage,
    // mens den spurgte om næste fil). Så bliver hun, hvor hun er, og kun menuen
    // får de klasser, der nåede ind. Er ingen klasse åben, åbnes den, hun sidst
    // brugte: en backup skrevet oven i den åbne klasse har sluppet den
    // (writeBackupEntries i ImportSection.vue, 609. gennemsyn).
    const onClassCreated = (e) => {
        if (!e?.detail?.stay) return loadClasses(true, e?.detail?.filename || null);
        return state.currentClass ? refreshClassList() : loadClasses();
    };

    /**
     * Hent klasselisten igen, og rør ikke ved den klasse, der er åben.
     *
     * `loadClasses()` henter listen og vælger en klasse. Valget kalder
     * `clearClassMemory()`, som med vilje smider fortryd-stakken,
     * kørselshistorikken og optagelsen væk, fordi de hører til den klasse, man
     * forlader. Sletter eller omdøber læreren en anden klasse i menuen, skal
     * kun menuen opdateres, ikke den klasse, hun arbejder i.
     */
    const refreshClassList = async () => {
        try {
            const classList = await api.fetchClasses();
            // { error }: listen kunne ikke læses, så menuen står, som den stod.
            if (!Array.isArray(classList)) return null;
            classes.value = classList;
            // Andre lister over klasserne henter også forfra (ExportSection.vue).
            document.dispatchEvent(new CustomEvent('classListChanged'));
            return classes.value;
        } catch (e) {
            console.error('Kunne ikke genlæse klasselisten', e);
            return null;   // listen kunne ikke læses, så menuen står, som den stod
        }
    };

    /**
     * Luk den klasse, der står på skærmen, fordi den ikke findes længere.
     *
     * Både en sletning i fanen selv og en sletning i en anden fane ender her, så
     * de to veje ikke kan drive fra hinanden. Oprydningen skal køre, også når
     * læreren sletter sin sidste klasse: ellers bliver elevrækkerne i
     * fortryd-stakken, grupperne og optagelsen af sidste kørsel liggende i
     * fanen.
     */
    const closeOpenClass = () => {
        // Et åbent vindue (Ranger værdier, Efternøler, Gem session …) skriver i
        // `state.currentClass`, når der trykkes OK. Med klassen væk giver OK en
        // fejl, så vinduerne lukkes med klassen.
        modalActions.closeAll();
        clearClassMemory();
        releaseClassLock();
        // Grupperne kommer fra lageret, ikke fra clearClassMemory()s liste,
        // og lageret under den slettede klasse er tomt nu.
        state.storedStandardGroups = null;
        state.storedMatrixGroups = null;
        state.currentClass = null;
        // Uden en åben klasse er der ingen emner at foreslå. Den slettede
        // klasses emner må ikke blive stående i siden.
        storage.populateDatalistFromStorage();
        // Kun klassens egne sider lukkes. Import & backup, Hjælp og de andre
        // bruger ikke klassen. Før forsvandt en indsat liste, og et åbent
        // "Disse klasser findes allerede" lukkede, så gendannelsen stoppede
        // uden en kvittering (634. gennemsyn).
        if (!NAV_VIEWS_WITHOUT_CLASS.includes(state.navView)) state.navView = 'dashboard';
    };

    /**
     * En anden fane har ændret klasselisten.
     *
     * Læreren har tit Grupper åben to steder, fx fordi et link fra Lectio åbner
     * en ny fane. Så skal den gamle fanes menu følge med.
     *
     * `loadClasses()` kan ikke bruges her: den vælger også en klasse, og det
     * ville rive læreren væk fra den, hun står i. Her opdateres kun menuen,
     * plus det ene tilfælde, der ikke kan ignoreres: klassen på skærmen er væk.
     *
     * `classStore`s egen storage-lytter har allerede ryddet sin cache. Den blev
     * tilføjet, da modulet blev læst ind, altså før denne, så listen, der
     * hentes her, er den friske.
     */
    const onForeignClassesChange = async (e) => {
        // e.key er null, når den anden fane har kaldt localStorage.clear().
        if (e.key && e.key !== CLASSES_KEY) {
            // En anden nøgle er fjernet i den anden fane, fx en session, der
            // er slettet i Historik (også "Slet de valgte"), eller den
            // ulæselige kopi. Det giver plads. Et gem her, der blev afvist,
            // fordi lageret var fuldt, gemmes nu, som når en klasse slettes
            // (se nedenfor). Før stod den røde "det seneste kunne ikke
            // gemmes" til næste ændring eller et klasseskift (512.
            // gennemsyn). Kun når noget venter: en Slet de valgte med 40
            // sessioner giver 40 hændelser.
            if (e.newValue === null && e.oldValue !== null && state.currentClass && hasRejectedSave()) {
                await retryFailedSave();
            }
            return;
        }

        // Hvor mange klasser menuen kendte før. Færre bagefter: den anden fane
        // har slettet en klasse og givet plads i lageret (se nedenfor).
        const countBefore = classes.value.length;
        const classList = await refreshClassList();
        if (classList === null) return;

        // Topbjælkens egne vinduer ("Slet klasse", "Omdøb klasse") ligger ikke i
        // modalState, så closeAll() lukker dem ikke. Er deres klasse slettet i den
        // anden fane, lukkes de her. Ellers står "Slet" klar til et filnavn, som
        // den anden fane kan give til en ny klasse (filnavnet kommer af navnet:
        // slet "2.a" og importér "2.a" igen), og et tryk sletter så den nye.
        const gone = (target) => target && !classList.some(c => c.filename === target.filename);
        if (showDeleteConfirm.value && gone(deleteTarget.value)) {
            showDeleteConfirm.value = false;
            deleteTarget.value = null;
        }
        if (showRenamePrompt.value && gone(renameTarget.value)) {
            showRenamePrompt.value = false;
            renameTarget.value = null;
        }

        const open = state.currentClass;
        if (!open) return;
        if (classList.some(c => c.filename === open.filename)) {
            // Klassen findes stadig. Men har den anden fane ændret, hvilke
            // elever den har (en ny elev, en gendannet backup), skal læreren
            // vide det, før hun retter noget her (storage.noticeForeignRoster).
            const stored = classStore.getClasses().find(c => c.filename === open.filename);
            // Er klassen omdøbt i den anden fane, skal den også hedde det her.
            // Før stod det gamle navn i topbjælken, i "Vis for klassen", i
            // Excel-filens navn og som forslag i "Gem session", mens menuen
            // viste det nye (317. gennemsyn). Kun navnet: samme objekt, så
            // intet, der venter på at blive gemt, tabes (se confirmRename).
            const storedName = classList.find(c => c.filename === open.filename)?.name;
            if (typeof storedName === 'string' && storedName && storedName !== open.name) {
                open.name = storedName;
            }
            storage.noticeForeignRoster(stored?.content?.data, classStore.restoredElsewhere(open.filename));
            // Er en anden klasse slettet i den anden fane, er der blevet plads.
            // Et gem her, der blev afvist, fordi lageret var fuldt, gemmes nu,
            // som når klassen slettes i denne fane (deleteClassNow). Før stod
            // den røde "det seneste kunne ikke gemmes" til næste ændring eller
            // et klasseskift (507. gennemsyn). Gratis, når intet venter, og en
            // fane, der kun ser klassen, skriver ingenting.
            if (classList.length < countBefore) await retryFailedSave();
            return;
        }

        // Klassen er slettet i den anden fane. Den lukkes her frem for at lade
        // læreren arbejde videre i noget, der ikke kan gemmes: hvert gem ville
        // blive afvist (se updateClass). Samme oprydning som en sletning i fanen
        // selv. Begge veje går gennem closeOpenClass().
        classStore.warnClassDeletedElsewhere(open.filename, open.name);
        closeOpenClass();
    };

    // To klassevalg kan være i luften på én gang (et klik, mens fanen hang,
    // en lås, der kommer tilbage, mens læreren vælger en anden klasse).
    // Kun det nyeste må lande. Ellers afgjorde rækkefølgen af svarene, hvilken
    // klasse der endte på skærmen, og det kunne være en anden end den, fanen
    // har låsen til (501. gennemsyn).
    let selectSeq = 0;
    let selectingFile = null;   // klassen, det nyeste valg er på vej til
    let selectsRunning = 0;

    const selectClass = async (filename, index, goToStudents = false, fromMenu = false) => {
        const seq = ++selectSeq;
        selectingFile = filename;
        selectsRunning++;
        try {
            await loadSelectedClass(seq, filename, index, goToStudents, fromMenu);
        } finally {
            selectsRunning--;
        }
    };

    /**
     * Læreren klikker på en klasse i klassemenuen.
     *
     * Er det den, der allerede er åben, lukkes menuen bare. Før blev klassen
     * hentet forfra, og så var Ctrl+Z, "Tidligere kørsler" og optagelsen væk
     * efter et klik, der ikke så ud til at gøre noget (597. gennemsyn).
     *
     * Klassen læses stadig forfra, når det gør en forskel: et andet valg er på
     * vej, klassen kan kun ses her (valget prøver låsen igen), eller en anden
     * fane har ændret den.
     */
    const pickClass = (filename, index) => {
        const alreadyOpen = state.currentClass?.filename === filename
            && selectsRunning === 0
            && !state.classReadOnly
            && !storage.hasForeignChanges(filename);
        if (!alreadyOpen) return selectClass(filename, index, false, true);
        isClassMenuOpen.value = false;
        // Oversigt er siden uden klasse, som i loadSelectedClass().
        if (state.navView === 'dashboard') state.navView = 'class';
        leaveReadingPage();
    };

    /**
     * Læreren har valgt en klasse i menuen på en side, der kun er til at læse
     * (Hjælp, Pædagogisk guide, Privatliv): vis klassen på den fane, der sidst var
     * åben (600., Kenneths ja 25/12 2026). Før skiftede kun navnet i topbjælken,
     * så det lignede, at intet skete. Som et klik på en fane, så Tilbage går til
     * siden igen. Import & backup bliver: dér kan en indsat liste stå og vente.
     */
    const leaveReadingPage = () => {
        if (READING_VIEWS.includes(state.navView)) openClassView();
    };

    const loadSelectedClass = async (seq, filename, index, goToStudents, fromMenu) => {
        // Er et nyere valg begyndt, mens dette ventede, stopper dette uden at
        // røre skærmen. Det nyere valg gemmer selv det, der venter.
        const superseded = () => seq !== selectSeq;
        // Det, der venter på at blive gemt, hører til den klasse, der forlades.
        // Gem det, mens den stadig er den åbne (se flushPendingEdits).
        flushPendingEdits();
        // Et gem, der blev afvist, fordi lageret var fuldt, ligger kun i
        // hukommelsen, og flushPendingEdits() tager det ikke med. Er der
        // blevet plads uden om de veje, der selv prøver igen (en anden fane
        // har slettet noget, eller læreren har slettet den ulæselige kopi),
        // ville skiftet tabe det. Prøv derfor igen her, mens klassen stadig er
        // den åbne (498. gennemsyn). Gratis, når intet venter (_hasOwnChange),
        // og en skrivebeskyttet fane skriver ingenting.
        await retryFailedSave();
        if (superseded()) return;
        isClassMenuOpen.value = false;

        try {
            let data = await api.fetchClass(filename);
            if (superseded()) return;
            // Svaret kan være { error }, fx når klassen er slettet i en anden
            // fane lige før. Så må fejlsvaret ikke blive "klassen på skærmen":
            // den har intet filnavn, og hvert gem ville gå til ingenting.
            if (!data || data.error) {
                window.notifyError?.('Klassen kunne ikke åbnes. ' + (data?.error || ''));
                return;
            }
            // Kun én fane ad gangen retter i en klasse (classLock.js, fund
            // 2.1). Har en anden fane den, åbnes klassen til at se på.
            // Afgøres FØR indlæsningen nedenfor, som gemmer det, den retter.
            const wasViewOnly = state.classReadOnly;
            await lockClass(filename);
            if (superseded()) return;
            // Blev den forrige klasse slettet i en anden fane, mens der blev
            // ventet, slap closeOpenClass() også denne lås. Uden låsen kunne to
            // faner rette i klassen på én gang (600. gennemsyn). Spørg igen.
            for (let i = 0; i < 3 && !classLockSettled(filename); i++) {
                await lockClass(filename);
                if (superseded()) return;
            }
            // Den gamle klasse stod på skærmen, mens browseren svarede på låsen.
            // Rettede læreren i den imens, venter gemmet stadig, og det ville
            // være tabt, når den nye klasse lander nedenfor (631. gennemsyn).
            // En fane, der venter på den gamle klasse, læser den først 300 ms
            // efter, at den får låsen (`regained`), så den får rettelsen med.
            // Kunne fanen kun SE den gamle klasse, gemmes intet: værnet er
            // sluppet nu, og fanens udgave er gammel (630. gennemsyn).
            if (!wasViewOnly) flushPendingEdits();
            // Læs klassen igen nu, hvor ingen anden fane kan rette i den. Gemte
            // en anden fane noget, lige før den slap klassen, stod den gamle
            // udgave ellers på skærmen her, og næste gem skrev rettelsen væk
            // (600. gennemsyn). Den første læsning ovenfor bliver: kan klassen
            // ikke åbnes, beholder den forrige sin lås.
            classStore._invalidateClassesCache();
            data = await api.fetchClass(filename, { track: true });
            if (superseded()) return;
            if (!data || data.error) {
                window.notifyError?.('Klassen kunne ikke åbnes. ' + (data?.error || ''));
                // Den forrige klasse står stadig på skærmen: tag dens lås igen
                // (uden en åben klasse slippes låsen bare).
                await lockClass(state.currentClass?.filename);
                return;
            }
            storage.saveLastClassFilename(filename);
            storage.saveLastClassIndex(index);
            // Ryd alt om den forrige klasse, der kun lå i hukommelsen: fortryd-stak,
            // kørselshistorik, optagelse, afspilning, markeringer. Listen står i
            // classMemory.js, så en ny funktion kun skal melde sig ét sted.
            // Først når den nye klasse er hentet: kan den ikke åbnes, står den
            // forrige stadig på skærmen, og så skal dens fortryd og historik
            // også stå (184. gennemsyn, (228)).
            clearClassMemory();
            state.currentClass = data;

            if (state.currentClass.columns) {
                state.currentClass.columns = teacherColumns(state.currentClass.columns);
            } else {
                 if (state.currentClass.data && state.currentClass.data.length > 0) {
                    state.currentClass.columns = teacherColumns(columnsOfRows(state.currentClass.data));
                } else {
                    state.currentClass.columns = [];
                }
            }

            if (!state.currentClass.data) state.currentClass.data = [];
            if (!state.currentClass.separations) state.currentClass.separations = [];

            // Det gamle felt `attribute` samles i `column`. Hele Vue-laget læser
            // `r.column`. Når det normaliseres her, kan generation.js,
            // RuleBuilder, HintsStack osv. nøjes med ét feltnavn.
            const _migrateRules = (arr) => {
                if (!Array.isArray(arr)) return;
                for (const r of arr) {
                    if (r && r.attribute && !r.column) r.column = r.attribute;
                    if (r) delete r.attribute;
                }
            };
            _migrateRules(state.currentClass.rules);
            _migrateRules(state.currentClass.matrixRules);

            // Regler og aftaler uden den form, appen kan regne på, tages ud, fx
            // `null` i listen fra en håndrettet backup. De ville vælte beskederne
            // i Grupper-fanen, hver gruppedannelse eller Aftaler-fanen
            // (classShape.js). Gemmes med autoSave nedenfor.
            for (const [key, isShaped] of [['rules', isRuleShape], ['matrixRules', isRuleShape],
                ['separations', isSeparationShape], ['togetherGroups', isSeparationShape],
                ['preferGroups', isSeparationShape]]) {
                const list = state.currentClass[key];
                if (!Array.isArray(list)) continue;
                const { kept, dropped } = keepShaped(list, isShaped);
                if (dropped > 0) {
                    console.error(`[Klasse] ${dropped} ${key} uden den forventede form er taget ud`);
                    state.currentClass[key] = kept;
                }
            }

            // Usynlige tegn i kolonnenavnene fra en klasse, der er lavet før
            // importen rensede dem. Efter reglerne er på formen `column`, og før
            // noget nedenfor læser id_column. Idempotent. Gemmes nedenfor.
            normalizeColumnNames(state.currentClass);

            // En gruppestørrelse, der ikke er et tal (fx "abc" fra en håndrettet
            // backup), sættes til opskriftens standard, 4. Ellers viser opskriften
            // et tomt felt, og "Dan grupper" danner grupper af én elev
            // (isUsableTarget i classShape.js). Gemmes med autoSave nedenfor.
            for (const key of ['settings', 'matrixSettings']) {
                const s = state.currentClass[key];
                if (s && typeof s === 'object' && !isUsableTarget(s.groupTarget)) {
                    console.error(`[Klasse] ${key}.groupTarget er ikke et tal; sat til 4`);
                    s.groupTarget = 4;
                }
            }

            // Klassens emner udledes af emnerne pr. gruppe, hvis feltet ikke er
            // udfyldt. Resultatet gemmes altid (også en tom liste), så senere
            // indlæsninger springer grenen over.
            if (!Array.isArray(state.currentClass.topics)) {
                state.currentClass.topics = storage.deriveClassTopicsFromGroupTopics();
            }

            const saved = storage.loadGroupsFromStorage();
            if (saved) {
                if (saved.standard) storage.hydrateGroupTopics(saved.standard, 'S_');
                if (saved.matrix) storage.hydrateGroupTopics(saved.matrix, 'M_');
                state.storedStandardGroups = saved.standard;
                state.storedMatrixGroups = saved.matrix;
                // Flaget blev nulstillet i clearClassMemory() ovenfor og må
                // aldrig følge med fra den forrige klasse. Her sættes det fra
                // denne klasses egne gemte grupper (se saveGroupsToStorage()).
                // Gemte grupper uden feltet giver false.
                state.matrixGroupsStale = !!(saved.matrixStale
                    && Array.isArray(saved.matrix) && saved.matrix.length > 0);
            } else {
                state.storedStandardGroups = null;
                state.storedMatrixGroups = null;
            }
            // Skærmen viser nu det, lageret har. En rød besked om, at klassen
            // er en gammel udgave, passer ikke længere.
            storage.forgetForeignNotices(filename);
            // Klassens emneliste uden dubletter ("Århus" tastet og "Århus" med
            // å som a + ring, "EU" og "eu"), og stamgruppernes emner med listens
            // stavemåde. Idempotent, se tidyClassTopics().
            tidyClassTopics();

            // Emneforslagene bygges forfra for denne klasse, også uden gemte
            // grupper, så den forrige klasses emner ikke foreslås.
            storage.populateDatalistFromStorage();

            // Giv hver elev et _rowId, og oversæt alt, der peger på en elev
            // (undgåelser, gemte og låste grupper), fra det navne-baserede id.
            // Kører efter grupperne er hentet, fordi de også skal oversættes.
            // Idempotent: på en klasse i orden laver den ingenting.
            const _mig = migrateRefsToRowIds(
                state.currentClass,
                state.currentClass.id_column,
                {
                    separations: state.currentClass.separations,
                    togetherGroups: state.currentClass.togetherGroups,
                    preferGroups: state.currentClass.preferGroups,
                    groupSets: [state.storedStandardGroups, state.storedMatrixGroups],
                }
            );
            // Skriv resultatet ned med det samme, så migreringen kun kører én
            // gang pr. klasse, og så de nye id'er overlever en lukket fane.
            // (Selve klassen gemmes nedenfor, sammen med alt det andet.)
            if (_mig.refsRemapped > 0) storage.saveGroupsToStorage();

            // "å" som a + ring (kopieret ud af en PDF) gemmes som ét tegn. Se
            // nfc() i cells.js. Idempotent: på en klasse i orden ændres intet.
            normalizeCellText(state.currentClass.data);

            // En række, hvor en celle mangler helt (fx en håndredigeret backup),
            // får en tom celle. Ellers kan en kolonne kaldt fx "constructor" læse
            // en indbygget funktion på hullet. Se fillMissingCells() i cells.js.
            // Idempotent. Gemmes med autoSave nedenfor, kun hvis noget blev fyldt.
            fillMissingCells(state.currentClass.data, state.currentClass.columns);

            if (state.currentClass.settings) {
                state.groupMode = state.currentClass.settings.groupMode || 'size';
            } else {
                state.groupMode = 'size';
            }

            // Gendan fanen fra sessionStorage (fx efter F5), ellers Elevliste.
            const savedNav = storageRead('sessionStorage', NAV_VIEW_KEY);
            const savedTab = storageRead('sessionStorage', CLASS_TAB_KEY);
            // Ved en ny klasse (goToStudents=true): altid til elevlisten.
            // En visning, appen ikke kender (gemt af en ældre udgave), giver
            // klassen, som når intet er gemt.
            // Oversigt er siden uden klasse. Er den gemt (fx efter en
            // sletning af den åbne klasse), åbnes den valgte klasse i stedet.
            const knownNav = NAV_VIEWS.includes(savedNav) && savedNav !== 'dashboard';
            state.navView = goToStudents ? 'class' : (knownNav ? savedNav : 'class');
            state.classViewTab = goToStudents ? 'students' : (CLASS_TABS.includes(savedTab) ? savedTab : 'students');
            if (fromMenu) leaveReadingPage();

            // Vis-kolonnen sættes her og ikke kun i ClassView, som ikke findes,
            // når fanen er genindlæst i Hjælp eller Import & backup. Se
            // syncDisplayColumn().
            syncDisplayColumn();

            // Gem det, indlæsningen har rettet i hukommelsen, nu, mens lageret
            // stadig er præcis det, fanen lige har læst.
            //
            // Ovenfor rettes en del: regler, emner, _rowId, "å" som to tegn,
            // huller i elevrækkerne og felter, som et gem altid skriver
            // (togetherGroups, hiddenColumns, columnOrders, matrixSettings …).
            // Lå det kun i hukommelsen, ville fanens første gem være en
            // "ændring", også når læreren intet har gjort. Med klassen åben i to
            // faner ville en urørt fane så skrive hele sin udgave over det,
            // læreren har rettet i den anden.
            //
            // Har indlæsningen intet rettet, skriver gemmet ingenting
            // (updateClass → _hasOwnChange), så det er gratis at kalde altid.
            setTimeout(autoSave, 0);

        } catch (e) {
            console.error(e);
            window.notifyError("Fejl ved indlæsning af klasse: " + e.message);
        }
    };

    // Låsen skifter hænder (classLock.js). Får fanen låsen efter at have
    // ventet, hentes klassen igen, så fanen retter i det, den anden fane har
    // gemt, og ikke i sin gamle kopi. Visningen (stam/matrix) bliver stående.
    setClassLockHandlers({
        regained: async (filename) => {
            if (state.currentClass?.filename !== filename) return;
            const view = state.activeView;
            // Safari deler lageret mellem faner med en lille forsinkelse. Er
            // den anden fane lige lukket, kan dens sidste gem være på vej. Så
            // ventes et øjeblik, før lageret læses (fanen er stadig
            // skrivebeskyttet imens).
            await new Promise(r => setTimeout(r, 300));
            if (state.currentClass?.filename !== filename) return;
            // Læreren er ved at vælge en anden klasse. Det valg skal lande,
            // ikke en genindlæsning af den, hun forlader.
            if (selectsRunning > 0 && selectingFile !== filename) return;
            // Læs lageret forfra. Fanens mellemkopi ryddes ellers først, når
            // storage-hændelsen fra den anden fane kommer, og i Firefox kommer
            // den efter låsen. Så hentede fanen den gamle udgave.
            classStore._invalidateClassesCache();
            const idx = classes.value.findIndex(c => c.filename === filename);
            await selectClass(filename, idx);
            if (view === 'matrix' && Array.isArray(state.storedMatrixGroups)) state.activeView = 'matrix';
            window.notifyInfo?.('Du kan rette i klassen her nu.');
        },
        lost: () => {
            commitActiveField();
            // Fanen er skrivebeskyttet nu. Det, der ventede på at blive gemt
            // (fx en celle midt i et tastetryk), køres her, så dets timer er
            // brugt op: lageret afviser det, og klassen hentes forfra, når
            // fanen får låsen igen. Ellers kunne timeren fyre senere og
            // skrive den gamle værdi oven i den anden fanes arbejde.
            flushPendingEdits();
            // Et åbent vindue ville skrive i klassen ved OK. Det kan ikke gemmes
            // længere, så vinduerne lukkes.
            modalActions.closeAll();
        },
        flush: () => {
            // En celle, læreren står og skriver i, skrives først i klassen ved
            // blur (onCellBlur i StudentTable.vue). Så fokus tages fra den, før
            // det ventende gemmes og låsen gives videre.
            commitActiveField();
            flushPendingEdits();
            // Og hele klassen, som når fanen lukkes (flushPendingWrites). En
            // ændring, der kun står i hukommelsen uden en ventende timer, kom
            // ellers ikke med til den anden fane, som henter klassen fra
            // lageret (425. gennemsyn: emnerne fra en Gendan i Historik).
            // Skriver synkront og kun, hvis noget er ændret (updateClass).
            autoSave();
        },
        // Er lageret fuldt, så en ændring kun står i hukommelsen, beholder
        // fanen klassen (giveLockAway i classLock.js, 636. gennemsyn).
        unsaved: async () => {
            const { pending } = await retryFailedSave();
            // Har fanen lige hængt, kan grupperne stå i køen endnu.
            await deferredWritesSettled();
            return pending;
        },
    });

    const deleteClass = (c) => {
        deleteTarget.value = c;
        showDeleteConfirm.value = true;
    };

    const confirmDeleteClass = async () => {
        const c = deleteTarget.value;
        showDeleteConfirm.value = false;
        deleteTarget.value = null;
        if (!c) return;
        try {
            await deleteClassNow(c);
        } finally {
            // Knappen, fokus kom tilbage til, er væk med klassen (se
            // focusTriggerIfLost). Næste opgave: efter vinduets og menuens oprydning.
            setTimeout(() => focusTriggerIfLost({ evenIfOpen: true }), 0);
        }
    };

    const deleteClassNow = async (c) => {
        try {
            // Findes klassen stadig? Er den slettet i en anden fane, er der intet
            // at slette, og oprydningen nedenfor må ikke køre på et filnavn, der
            // ikke længere er dens. Læreren får besked i stedet for ingenting.
            const fresh = await refreshClassList();
            if (fresh && !fresh.some(x => x.filename === c.filename)) {
                if (window.notifyInfo) window.notifyInfo(`'${c.name}' er allerede slettet (i en anden fane).`);
                return;
            }
            // Slet først selve klassen, og ryd dens grupper, historik og emner
            // bagefter. Omvendt ville en fejlet sletning efterlade klassen i
            // listen, men tømt for alt, læreren havde gemt om den. Der er ingen
            // kopi at gendanne fra.
            const res = await api.deleteClass(c.filename);
            if (res && res.error) throw new Error(res.error);
            storage.cleanupClassStorage(c.filename);
            // Og et mærke om, at en fane tog låsen til klassen med magt.
            forgetStolenClass(c.filename);

            // To forskellige situationer, og de må ikke behandles ens.
            if (state.currentClass && state.currentClass.filename === c.filename) {
                // Det var klassen på skærmen. Luk den helt, også dens fortryd-stak,
                // kørselshistorik og optagelse, og lad loadClasses() finde den
                // næste klasse frem (eller blive på Oversigt, er der ingen tilbage).
                closeOpenClass();
                // await: fokus rettes først, når menuen er tegnet om (confirmDeleteClass)
                await loadClasses();
            } else {
                // Det var en anden klasse. Læreren bliver stående i sin egen, og så
                // skal kun menuen opdateres: loadClasses() ville vælge klassen om
                // og dermed rydde en hukommelse, der stadig er i brug.
                await refreshClassList();
                // Sletningen gav plads. Et gem af den åbne klasse, der blev
                // afvist, fordi lageret var fuldt, gemmes nu (retryFailedSave).
                await retryFailedSave();
            }
        } catch (e) {
            console.error("Fejl ved sletning:", e);
            if (window.notifyError) window.notifyError("Kunne ikke slette klasse: " + e.message);
        }
    };

    const promptRename = (c) => {
        renameTarget.value = c;
        showRenamePrompt.value = true;
    };

    const confirmRename = async (newName) => {
        const c = renameTarget.value;
        showRenamePrompt.value = false;
        renameTarget.value = null;
        if (!c || !newName || newName === c.name) return;
        try {
            const res = await api.renameClass(c.filename, newName);
            if (res.error) {
                window.notifyError("Fejl ved omdøbning: " + res.error);
            } else {
                window.notifySuccess("Klasse omdøbt!");
                // Kun menuen. loadClasses() ville vælge klassen om.
                refreshClassList();
                // Var det klassen på skærmen, skiftes kun navnet. Filnavnet og
                // indholdet er de samme, så der er intet at hente.
                //
                // Klassen må ikke hentes forfra som et nyt objekt. Det ville tabe
                // det, der endnu kun ligger i hukommelsen, fx en ny regel, der
                // venter 1 sek. på at blive gemt (GroupsTab.debouncedAutoSave,
                // e2e/omdoeb_gemmer.spec.ts). Alt, der holder fast i objektet,
                // skal også blive ved med at pege på klassen på skærmen.
                if (state.currentClass && state.currentClass.filename === c.filename) {
                    state.currentClass.name = res.name || newName;
                }
            }
        } catch (e) {
            console.error(e);
            window.notifyError("Kunne ikke omdøbe klasse.");
        }
    };

    // Luk de tre vinduer uden at gøre noget. De ligger ikke i modalState, så
    // closeAll() lukker dem ikke. Bruges, når Tilbage/Frem skifter visning.
    const closeClassWindows = () => {
        showDeleteConfirm.value = false;
        deleteTarget.value = null;
        showRenamePrompt.value = false;
        renameTarget.value = null;
        showNewClassPrompt.value = false;
    };

    const createEmptyClass = () => {
        showNewClassPrompt.value = true;
    };

    const confirmNewClass = async (name) => {
        showNewClassPrompt.value = false;
        if (!name) return;
        try {
            const res = await api.createClassFromPaste(name, "Navn", true);
            if (res.error) {
                window.notifyError("Fejl: " + res.error);
            } else {
                window.notifySuccess("Klasse oprettet!");
                // Fx at navnet fandtes, og den nye fik et tal bag (createClass).
                if (res.warning) window.notifyInfo?.(res.warning);

                // Kun listen, og derefter ét klassevalg. loadClasses() ville selv
                // vælge en klasse uden at vente på sit `selectClass()`, så to valg
                // kunne være i luften på én gang. Det går kun godt, fordi api.js
                // læser localStorage synkront. Bliver hentningen ægte asynkron, kan
                // det første valg lande sidst: klasse B's elever med klasse A's
                // grupper, som næste `saveGroupsToStorage()` gemmer under B's
                // filnavn (samme fejlform som `landedInOtherClass()` i
                // generation.js). Ét valg fjerner spørgsmålet og sparer en hel
                // klasseindlæsning.
                await refreshClassList();

                // Den nye klasse ligger sidst i listen. Slår opslaget fejl, tages
                // den sidste alligevel, så læreren altid lander i en klasse.
                let idx = res.filename
                    ? classes.value.findIndex(c => c.filename === res.filename)
                    : -1;
                if (idx === -1) idx = classes.value.length - 1;
                // Til elevlisten, som når en klasse oprettes under Import: den
                // nye klasse er tom, og eleverne er det første, der mangler.
                // Før blev læreren stående i Hjælp, Historik eller Grupper.
                if (idx >= 0) selectClass(classes.value[idx].filename, idx, true);
            }
        } catch (e) {
            console.error(e);
            window.notifyError("Kunne ikke oprette klasse: " + e.message);
        }
    };

    return {
        classes,
        showDeleteConfirm, deleteTarget, showRenamePrompt, renameTarget, showNewClassPrompt,
        loadClasses, onClassCreated, onForeignClassesChange, pickClass,
        deleteClass, confirmDeleteClass, promptRename, confirmRename, createEmptyClass, confirmNewClass,
        closeClassWindows,
    };
}
