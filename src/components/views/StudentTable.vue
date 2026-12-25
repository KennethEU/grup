<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue';
import { reactiveState } from '../../js/modules/reactiveState.js';
import { pushUndo, undo, redo, discardLastUndo, undoShortcut, undoRenameColumn, pruneSelection } from '../../js/modules/state.js';
import { renameColumn } from '../../js/modules/columnActions.js';
import { useCloseOnReadOnly } from '../../composables/useCloseOnReadOnly.js';
import { teacherColumns } from '../../js/modules/students.js';
import { debounce } from '../../js/modules/utils.js';
import { lockStillHeld } from '../../js/modules/classLock.js';
import { shownRows, rankSteps, scaleNotesFor } from '../../js/modules/columnOrders.js';
import { nfc, cellTextOf } from '../../js/modules/cells.js';
import { nameTypedAsShort, SHORT_NAME_COLUMN } from '../../js/modules/shortNames.js';
import { autoSave, registerPendingWrite, ghostRemovedStudents } from '../../js/modules/classActions.js';
import { ClipboardList, ChartNoAxesColumnIncreasing } from 'lucide-vue-next';
import ConfirmModal from '../ConfirmModal.vue';
import PromptModal from '../PromptModal.vue';

// Vinduet til at omdøbe en kolonne
const showRenameCol = ref(false);
const renameColTarget = ref('');

// Vinduet til at slette en elev
const showDeleteRow = ref(false);
const deleteRowTarget = ref(null);
const deleteRowName = ref('');
// Mister fanen låsen til klassen, lukkes de to vinduer (useCloseOnReadOnly.js).
useCloseOnReadOnly(showRenameCol, showDeleteRow);

const props = defineProps({
    idColumn: { type: String, required: true }
});

// Markeringen af elever ligger i reactiveState.selectedForAction (et reaktivt Set)

// gate: skriv ikke, hvis en anden fane har taget låsen imens (476.).
const debouncedAutoSave = debounce(autoSave, 1000, { gate: lockStillHeld });
// En rettet celle står i klassen i hukommelsen, men gemmes først 1 sek. efter.
// autoSave() gemmer den klasse, der er åben, når den kører. Skifter læreren
// klasse i menuen inden da, ville den gemme den nye klasse og tabe den
// rettede celle i den gamle. Meld gemmet til, så flushPendingEdits() i
// selectClass() tager det med, før klassen skiftes.
const unregisterPending = registerPendingWrite(debouncedAutoSave.flush);

// Mange kolonner: tabellen ruller vandret, men tre kolonner står fast til
// venstre (Aftale, Mødt og Vis-kolonnen med navnet), og slet-krydset står
// fast til højre (stilen nederst), så man altid kan se, hvis række man er i.
// Kolonne 2 og 3 skal vide, hvor brede kolonnerne før dem er. Det måles her
// og gives videre som --sticky-2 og --sticky-3. Stregerne ved de faste
// kolonner kommer kun, når noget faktisk er rullet ind under dem:
// .cut-left (rullet til højre) og .cut-right (mere at rulle til).
const tableContainer = ref(null);
const cutLeft = ref(false);
const cutRight = ref(false);
const stickyOffsets = ref({ '--sticky-2': '0px', '--sticky-3': '0px' });
function updateScrollEdges() {
    const el = tableContainer.value;
    if (!el) return;
    cutLeft.value = el.scrollLeft > 0;
    cutRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
}
function updateStickyOffsets() {
    const heads = tableContainer.value?.querySelector('thead tr')?.children;
    if (!heads || heads.length < 3) return;
    // Rundet ned: bredderne er brøkdele af en pixel, og en sprække på under
    // 1 px mellem to faste kolonner lader det rullende indhold skinne igennem
    // (prikker i Safari). Et overlap på under 1 px ses ikke.
    const first = Math.floor(heads[0].getBoundingClientRect().width);
    const second = Math.floor(heads[0].getBoundingClientRect().width + heads[1].getBoundingClientRect().width) - first;
    const next = { '--sticky-2': `${first}px`, '--sticky-3': `${first + second}px` };
    // Kun ved en rigtig ændring: ellers udløser hver gentegning en ny
    // gentegning (onUpdated → ny værdi → onUpdated …).
    if (next['--sticky-2'] !== stickyOffsets.value['--sticky-2']
        || next['--sticky-3'] !== stickyOffsets.value['--sticky-3']) {
        stickyOffsets.value = next;
    }
}
// Tastaturet og de faste kolonner: tabber man (især med Skift+Tab) gennem en
// række, der er rullet vandret, ruller browseren kun cellen frem, hvis den
// er helt ude af syne. Den ved ikke, at de faste kolonner dækker kanten, så
// fokus kan lande i en celle bag Vis-kolonnen eller slet-krydset.
// Her rulles cellen fri af de faste kolonner i begge sider. Ikke
// scroll-padding i CSS: Firefox følger den ikke ved Tab, og de andre ruller
// ikke en halvt skjult celle. Lodret, under den faste overskriftsrække, er
// der intet problem.
function revealFocused(event) {
    const el = tableContainer.value;
    const cell = event.target.closest?.('td, th');
    if (!el || !cell) return;
    const r = cell.getBoundingClientRect();
    const cells = cell.parentElement.children;
    const index = Array.prototype.indexOf.call(cells, cell);
    // De faste celler står altid fremme. Kun de rullende skal flyttes vandret
    if (index >= 3 && index < cells.length - 1) {
        const left = cells[2].getBoundingClientRect().right;
        const right = cells[cells.length - 1].getBoundingClientRect().left;
        if (r.left < left) el.scrollLeft -= left - r.left;
        else if (r.right > right) el.scrollLeft += Math.min(r.right - right, r.left - left);
    }
}
// Bredden på datakolonnerne (Kenneth 13/12 2026). Først: "hvorfor bliver
// længden ikke udnyttet?" Hver kolonne var kun så bred som indholdet, så tre
// kolonner stod klemt til venstre. Så delte vi al den ledige plads ud (op til
// 320 px hver), og det blev "for langt". Nu følger hver kolonne sit indhold
// og får lige meget ekstra luft, højst EXTRA_MAX. Resten går til slet-krydset.
// Kun det, der er ledigt, deles ud, så tabellen ruller aldrig vandret af den
// grund. Med mange kolonner er intet ledigt, og alt er som før.
const EXTRA_MAX = 64;
// Slet-kolonnen: krydset og luften til højre (målt 63 px), med lidt til overs.
const DELETE_COL = 72;
function updateDataColumnWidth() {
    const el = tableContainer.value;
    const heads = el?.querySelector('table thead tr')?.children;
    if (!el || !heads || heads.length < 4) return;
    const cells = Array.from(heads);
    const dataHeads = cells.slice(2, -1);
    // Mål de naturlige bredder uden den forrige luft (det tvinger en ny
    // opsætning af tabellen, men kun her).
    dataHeads.forEach(th => { th.style.minInlineSize = ''; });
    const natural = dataHeads.map(th => th.getBoundingClientRect().width);
    const fixed = cells[0].getBoundingClientRect().width + cells[1].getBoundingClientRect().width;
    const free = el.clientWidth - fixed - DELETE_COL - natural.reduce((a, b) => a + b, 0);
    const extra = Math.min(EXTRA_MAX, Math.floor(free / dataHeads.length));
    if (extra <= 0) return;
    // 24 px er cellens luft til siderne (padding-inline 12 + 12):
    // min-inline-size gælder indholdet.
    dataHeads.forEach((th, i) => { th.style.minInlineSize = `${Math.floor(natural[i]) - 24 + extra}px`; });
}
function onLayoutChange() {
    updateDataColumnWidth();
    updateStickyOffsets();
    updateScrollEdges();
}
let resizeObserver = null;
let observedTable = null;
// Tabellen findes ikke, mens klassen er tom, og kommer først senere. Så den
// skal (gen)observeres, hver gang komponenten er tegnet om.
function observeTable() {
    const table = tableContainer.value?.querySelector('table') || null;
    if (!resizeObserver || table === observedTable) return;
    if (observedTable) resizeObserver.unobserve(observedTable);
    if (table) resizeObserver.observe(table);
    observedTable = table;
}
onMounted(() => {
    const el = tableContainer.value;
    if (!el) return;
    el.addEventListener('scroll', updateScrollEdges, { passive: true });
    el.addEventListener('focusin', revealFocused);
    // Både beholderen (vinduets bredde) og tabellen (kolonner tilføjet,
    // omdøbt, skjult) kan ændre bredderne, og om der er noget at rulle til.
    resizeObserver = new ResizeObserver(onLayoutChange);
    resizeObserver.observe(el);
    observeTable();
    onLayoutChange();
});
onUpdated(() => {
    observeTable();
    updateStickyOffsets();
});
onBeforeUnmount(() => {
    // Elevlisten forlades (fx til Grupper): gem den rettede celle nu.
    debouncedAutoSave.flush();
    unregisterPending();
    tableContainer.value?.removeEventListener('scroll', updateScrollEdges);
    tableContainer.value?.removeEventListener('focusin', revealFocused);
    resizeObserver?.disconnect();
});

// Gem ved lukning af fanen, også af den celle, læreren står midt i, sker ét
// sted for alle faner: flushPendingWrites() i classActions.js, koblet på i
// main.js.

const visibleColumns = computed(() =>
    teacherColumns(reactiveState.currentClass?.columns));

// Opslag i O(1) af skjulte kolonner i stedet for gentagne .includes() pr. celle.
const hiddenSet = computed(() => new Set(reactiveState.currentClass?.hiddenColumns || []));

// Sorterede data til visning. Uden aktiv sortering returneres selve arrayet.
// Det sparer en kopi af 30-500 elever ved hver reaktiv berøring.
const displayData = computed(() => {
    const cls = reactiveState.currentClass;
    if (!cls || !cls.data) return [];
    // shownRows() bor i columnOrders.js sammen med sortRowsByColumn() og
    // rankSteps(). En kolonne med en rækkefølge (Lav, Middel, Høj) sorteres
    // efter den. Se kommentaren dér og ved compareCellValues(). Samme
    // rækkefølge tæller "nr. 3 i elevlisten" ved ens navne (lookups.js).
    return shownRows(cls, reactiveState.sortState);
});

// "Indsæt fra Excel / Google Sheets" i den tomme liste: land direkte på
// fanen, hvor man indsætter (se ImportSection).
function goToPasteImport() {
    // Også fanen Importér, ellers kunne genvejen lande på Eksportér.
    reactiveState.importViewTab = 'import';
    reactiveState.importModeRequest = 'paste';
    reactiveState.navView = 'import';
}

function isHidden(col) {
    return hiddenSet.value.has(col);
}

// Skjult, og "Vis skjult" er slået fra: cellen viser prikker og kan ikke redigeres.
function isMasked(col) {
    return isHidden(col) && !reactiveState.showHiddenContent;
}

function sortIndicator(col) {
    if (reactiveState.sortState.col !== col) return '';
    return reactiveState.sortState.dir === 'asc' ? ' \u25B2' : ' \u25BC';
}

function onHeaderClick(col) {
    if (reactiveState.sortState.col === col) {
        reactiveState.sortState.dir = reactiveState.sortState.dir === 'asc' ? 'desc' : 'asc';
    } else {
        reactiveState.sortState.col = col;
        reactiveState.sortState.dir = 'asc';
    }
}

// Overskriften kan betjenes med tastaturet: Enter/Mellemrum sorterer, F2
// omdøber, og menutasten (eller Skift+F10) sender browserens egen
// contextmenu-hændelse, som skjuler/viser kolonnen.
function onHeaderKeydown(e, col) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onHeaderClick(col);
    } else if (e.key === 'F2') {
        e.preventDefault();
        onHeaderDblClick(e, col);
    }
}

// Det, tippet viser med musen, skal en skærmlæser også have: hvilke taster
// overskriften kan bruges med, og om kolonnens indhold er skjult. Det visuelle
// tip (data-tooltip) hører skærmlæseren aldrig.
// Rangerede kolonner (Ranger-vinduet): trinene pr. kolonne, kun for dem med
// mindst to trin. Overskriften viser et lille ikon, og tippet viser
// rækkefølgen, så læreren kan se, at Ensartede, Balancér og Saml regner med
// den, uden at åbne vinduet.
const rankedSteps = computed(() => {
    const orders = reactiveState.currentClass?.columnOrders || {};
    // Uden prototype: ellers er rankedSteps['constructor'] en indbygget
    // funktion, og en kolonne kaldt "constructor" ville regnes for rangeret
    // (og tegningen gå i stå på .join). Se e2e/hul_i_raekke.spec.ts.
    const out = Object.create(null);
    for (const col of Object.keys(orders)) {
        const steps = rankSteps(orders[col]);
        if (steps.length >= 2) out[col] = steps;
    }
    return out;
});

const HEADER_TIP = 'Venstre-klik / Enter: Sorter\nHøjre-klik / menutast: Skjul/Vis indhold\nDobbelt-klik / F2: Omdøb';

function headerTooltip(col) {
    const steps = rankedSteps.value[col];
    if (!steps) return HEADER_TIP;
    // Værdier, læreren har sat uden for skalaen i Ranger (430. gennemsyn).
    const outside = scaleNotesFor(reactiveState.currentClass, col).outside;
    const out = outside.length ? `\nUden for skalaen: ${outside.join(', ')}` : '';
    return `Rangeret, lavest først: ${steps.join(' → ')}${out}\n\n${HEADER_TIP}`;
}

function headerDescription(col) {
    const keys = 'Enter sorterer, menutasten skjuler eller viser indholdet, F2 omdøber.';
    return isHidden(col) ? `Indholdet er skjult. ${keys}` : keys;
}

function ariaSort(col) {
    if (reactiveState.sortState.col !== col) return 'none';
    return reactiveState.sortState.dir === 'asc' ? 'ascending' : 'descending';
}

function onHeaderContextMenu(e, col) {
    e.preventDefault();
    if (!reactiveState.currentClass.hiddenColumns) {
        reactiveState.currentClass.hiddenColumns = [];
    }
    const idx = reactiveState.currentClass.hiddenColumns.indexOf(col);
    if (idx === -1) {
        reactiveState.currentClass.hiddenColumns.push(col);
    } else {
        reactiveState.currentClass.hiddenColumns.splice(idx, 1);
    }
    autoSave();
}

function onHeaderDblClick(e, col) {
    e.stopPropagation();
    renameColTarget.value = col;
    showRenameCol.value = true;
}

function confirmRenameCol(newName) {
    const col = renameColTarget.value;
    showRenameCol.value = false;
    renameColTarget.value = '';
    if (!newName || newName === col) return;

    // Alt, der peger på kolonnenavnet, flyttes ét sted. Se columnActions.js.
    const res = renameColumn(reactiveState.currentClass, reactiveState, col, newName);
    if (!res.ok) {
        if (window.notifyError) window.notifyError(res.error);
        return;
    }

    // Fortryd-stakken indeholder elevrækker med det gamle kolonnenavn. De
    // omdøbes også, så et Ctrl+Z bagefter lægger cellerne tilbage under det
    // nye navn. Før blev stakken tømt (fund 2.11).
    undoRenameColumn(col, res.name);

    autoSave();
}

function getRowId(row) {
    // props.idColumn er _rowId, altid udfyldt og altid unikt. 'unknown' er
    // kun en sikkerhed.
    return row[props.idColumn] || 'unknown';
}

// Kort fra hver rækkes objekt til dens plads i det underliggende (usorterede)
// data-array. Bruges til at bygge en unik Vue-:key, også når to elever har
// samme navn / id-værdi. Alene getRowId() ville give nøgler, der støder
// sammen, så Vue genbruger den forkerte række (redigering og afkrydsning
// smitter mellem elever med samme navn).
const rowIndexMap = computed(() => {
    const m = new Map();
    const arr = reactiveState.currentClass?.data || [];
    arr.forEach((r, i) => m.set(r, i));
    return m;
});

// Stabil nøgle uden sammenstød, bundet til rækkens identitet (overlever
// sortering; er forskellig for elever med samme navn, fordi deres pladser i
// data-arrayet er forskellige).
function rowKey(row) {
    return `${getRowId(row)}#${rowIndexMap.value.get(row) ?? 'x'}`;
}

/**
 * Navnet på eleven, som det skal lyde for en skærmlæser.
 *
 * Ikke props.idColumn: den er rækkens interne id ("r1"), ikke et navn (se
 * state.js: idColumn er ROW_ID). Det, læreren har valgt at få vist, står i
 * `displayColumn`. Er den ikke sat endnu, er den første kolonne næsten altid
 * navnekolonnen, samme fald tilbage som RestoreGroupsModal bruger.
 *
 * Vis-kolonnen behøver hverken være unik eller udfyldt, så der skal være et
 * sidste fald tilbage: rækkens id er grimt, men entydigt, og det er bedre end
 * en afkrydsning uden navn.
 */
const labelColumn = computed(() =>
    reactiveState.displayColumn || reactiveState.currentClass?.columns?.[0] || '');

// Kolonnerne, som tabellen viser dem: Vis-kolonnen (det, der står på
// gruppekortene) først, så den står lige efter Mødt-knappen og bliver
// stående til venstre, når tabellen ruller. Resten står i den rækkefølge,
// læreren har valgt med Flyt. Kun visningen: klassens egen rækkefølge (og
// Excel-eksporten) er urørt.
const orderedColumns = computed(() => {
    const cols = visibleColumns.value;
    const pinned = labelColumn.value;
    if (!pinned || !cols.includes(pinned) || cols[0] === pinned) return cols;
    return [pinned, ...cols.filter(col => col !== pinned)];
});

function studentLabel(row) {
    const label = labelColumn.value ? row?.[labelColumn.value] : '';
    return (label === undefined || label === null || String(label).trim() === '')
        ? `elev ${getRowId(row)}`
        : String(label).trim();
}

function isSelected(row) {
    return reactiveState.selectedForAction.has(getRowId(row));
}

function toggleSelection(row) {
    const id = getRowId(row);
    if (reactiveState.selectedForAction.has(id)) {
        reactiveState.selectedForAction.delete(id);
    } else {
        reactiveState.selectedForAction.add(id);
    }
}

// Fravær er data: `_excluded` står på elevrækken, og fortryd-stakken gemmer
// hele rækken. Snapshottet her gør, at Ctrl+Z også kan tage fluebenet
// tilbage. Et fejlklik rammer typisk den forkerte elev i en lang liste, hvor
// det ikke ses igen, før grupperne er dannet uden hende.
function toggleAttendance(row) {
    pushUndo();
    row._excluded = !row._excluded;
    autoSave();
}

// Fraværs-flueben for hele klassen: tæl de fraværende én gang.
const absentCount = computed(() =>
    (reactiveState.currentClass?.data || []).filter(row => row._excluded).length);
const allPresent = computed(() => absentCount.value === 0);

// Til hjælpeteksten på knappen i overskriften: "15 af 17 er mødt …". Ikke
// som tekst i overskriften, for den ville gøre Vis-kolonnen for bred, og
// Grupper viser antallet over opskriften.
const studentCount = computed(() => reactiveState.currentClass?.data?.length || 0);
const presentCount = computed(() => studentCount.value - absentCount.value);

// Mindst én til stede og mindst én fraværende: fluebenet står "halvt".
const someAbsent = computed(() =>
    absentCount.value > 0 && absentCount.value < reactiveState.currentClass.data.length);

// Fluebenet i tabelhovedet vender hele klassen med ét klik. Det er den mest
// vidtrækkende ændring i elevlisten og den letteste at ramme ved et uheld,
// fordi den sidder lige over den enkelte elevs eget flueben.
function toggleAllAttendance() {
    if (!reactiveState.currentClass || !reactiveState.currentClass.data) return;
    pushUndo();
    const newValue = allPresent.value; // alle til stede → alle fraværende, ellers alle til stede
    reactiveState.currentClass.data.forEach(row => {
        row._excluded = newValue;
    });
    autoSave();
}

let hasPushedUndo = false;

/**
 * Snapshot til fortryd-stakken ved første tastetryk i cellen, ikke ved fokus.
 *
 * Et snapshot ved fokus ville koste en plads i stakken bare ved at klikke i
 * en celle eller tabbe forbi den. Stakken er 50 dyb, så en lærer, der tabber
 * gennem tabellen for at læse den, ville skubbe hver rigtig ændring ud af
 * stakken med identiske kopier, og Ctrl+Z ville se ud til ikke at gøre noget.
 *
 * `input` er tidligt nok: cellen er contenteditable, og `row[col]` skrives
 * først ved blur. Klassens data er altså stadig urørt her, og snapshottet
 * viser tilstanden før redigeringen.
 */
function onCellInput(event) {
    // Browserens egen fortryd i et contenteditable-felt sender også et
    // input-event. Det er ikke lærerens redigering, og et snapshot af det
    // ville bare være en kopi af det, der allerede står. main.js holder
    // tasten væk herfra, men den samme fortryd kan også komme fra
    // Rediger-menuen eller en mus med en fortryd-knap. Så vi siger nej her
    // også, hvor vi kan se præcis, hvad det var (inputType).
    if (event?.inputType === 'historyUndo' || event?.inputType === 'historyRedo') return;
    if (!hasPushedUndo) {
        pushUndo();
        hasPushedUndo = true;
    }
}

function onCellBlur(row, col, event) {
    // Et Ctrl+Z inde i cellen bytter hele data-arrayet ud (undo() lægger en
    // klon tilbage), og `row` peger derefter på et objekt, der ikke længere er
    // i klassen. Skrivningen nedenfor ville ramme det døde objekt og sætte
    // endnu et gem i gang for en ændring, der ikke findes.
    //
    // Vue har allerede tegnet den fortrudte værdi ind i cellen, så intet går
    // tabt. Men en skrivning ud i det blå holder ikke, hvis undo en dag
    // begynder at røre mere end `data`. Bedre at sige nej her.
    if (!rowIndexMap.value.has(row)) {
        hasPushedUndo = false;
        return;
    }
    // Gem den endelige værdi ved blur. Det udløser reaktivitet og gemning.
    // nfc(): tekst sat ind fra en PDF kan have "å" som a + ring. Se cells.js.
    const cell = event.target;
    // Er der kommet formatering ind i cellen (fed, eller tekst trukket ind
    // som HTML), læses teksten med et mellemrum mellem blokkene. Se
    // cellTextOf() i cells.js. Ellers som altid: cellens rene tekst.
    const formatted = cell.children.length > 0;
    const value = nfc(formatted ? cellTextOf(cell) : cell.textContent).trim();
    // Endte rettelsen med det, der stod i forvejen (et bogstav skrevet og
    // slettet igen), er snapshottet fra første tastetryk en kopi af klassen,
    // som den er. Bliver det liggende, gør næste Ctrl+Z eller klik på Fortryd
    // ingenting synligt (337. gennemsyn). Så smides det væk her.
    if (hasPushedUndo && value === String(row[col] ?? '')) discardLastUndo();
    // Et helt navn skrevet i "Kort navn" på en ny elev, mens "Vis:" står dér:
    // navnet hører til i Navn, og det korte regnes ud (nameTypedAsShort, 624.).
    // Snapshottet fra første tastetryk dækker begge celler, så ét Ctrl+Z tager dem.
    const typed = col === SHORT_NAME_COLUMN && reactiveState.displayColumn === col && value !== String(row[col] ?? '')
        ? nameTypedAsShort(row, value, reactiveState.currentClass.data, reactiveState.currentClass.columns) : null;
    if (typed) row[typed.column] = typed.full;
    row[col] = typed ? typed.short : value;
    // Og cellen viser kun teksten igen. Er værdien den samme som før, tegner
    // Vue ikke cellen om, og den fede skrift ville blive stående på skærmen.
    if (formatted || typed) cell.textContent = row[col];
    // Med debounce: en lærer, der tabber gennem 30 celler, skal ikke udløse
    // 30 skrivninger af hele klassen som JSON. Der skrives én gang efter
    // 1 sek. pause. Flush ved beforeunload dækker, hvis fanen lukkes inden for
    // vinduet.
    debouncedAutoSave();
    hasPushedUndo = false;
}

/**
 * Indsæt i en celle kun som ren tekst på én linje.
 *
 * Cellen er contenteditable, og browseren sætter ellers det kopierede ind som
 * HTML: en celle fra Excel kommer med Excels skrift og farve, og to celler
 * eller to linjer kommer som en lille tabel eller to afsnit INDE i cellen.
 * Ved blur læses kun teksten (textContent), og så blev "Anna" og "Bo" til
 * "AnnaBo" i klassen. Og var værdien den samme som før, tegnede Vue ikke
 * cellen om, så den fremmede formatering blev stående på skærmen.
 *
 * Her tages kun den rene tekst. Tabulator og linjeskift bliver til ét
 * mellemrum, som når man sætter ind i et almindeligt tekstfelt, og Excels
 * linjeskift til sidst forsvinder. insertText sender selv et input-event, så
 * onCellInput() tager snapshottet til Ctrl+Z som ved et tastetryk.
 */
function onCellPaste(event) {
    const data = event.clipboardData;
    if (!data) return;
    event.preventDefault();
    const text = data.getData('text/plain').replace(/[\t\r\n]+/g, ' ').trim();
    if (!text) return;
    if (!document.execCommand('insertText', false, text)) {
        // Sikkerhed, hvis browseren en dag ikke kan insertText: sæt teksten
        // ind i markeringen selv og meld det som en redigering.
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return;
        const range = selection.getRangeAt(0);
        range.deleteContents();
        range.insertNode(document.createTextNode(text));
        range.collapse(false);
        onCellInput(event);
    }
}

/**
 * Ingen fed, kursiv eller understregning i en celle (Ctrl+B, Ctrl+I, Ctrl+U).
 *
 * Klassen gemmer kun tekst, så formateringen ville forsvinde ved næste
 * tegning af listen. Indtil da så det ud, som om den var gemt. Kan en
 * browser ikke sige nej her, rydder onCellBlur() op bagefter.
 */
function onCellBeforeInput(event) {
    if (event.inputType && event.inputType.startsWith('format')) event.preventDefault();
}

function getCellText(row, col) {
    if (isMasked(col)) return '\u2022\u2022\u2022\u2022\u2022';
    // ?? og ikke ||: tallet 0 skal stå der (gennemgang 22/12 2026).
    return row[col] ?? '';
}

function onCellKeydown(e, rowIndex, colIndex) {
    const shortcut = undoShortcut(e);

    if (shortcut === 'undo') {
        e.preventDefault();
        // Står læreren midt i en rettelse af denne celle, tager Ctrl+Z det
        // skrevne tilbage, som i et regneark. Appens fortryd ville lægge
        // billedet fra første tastetryk tilbage (= det, der allerede stod i
        // klassen), mens cellen stadig viste det skrevne, og blur ville gemme
        // det bagefter. Ctrl+Z ville altså ikke gøre noget synligt.
        if (hasPushedUndo) {
            const row = displayData.value[rowIndex];
            const col = orderedColumns.value[colIndex];
            if (row && col) {
                e.currentTarget.textContent = getCellText(row, col);
                selectCellContents(e.currentTarget);
                discardLastUndo();
                hasPushedUndo = false;
                return;
            }
        }
        if (undo()) autoSave();
    } else if (shortcut === 'redo') {
        e.preventDefault();
        if (redo()) autoSave();
    } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
        e.preventDefault();
        focusCell(rowIndex + 1, colIndex);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        focusCell(rowIndex - 1, colIndex);
    }
}

function focusCell(rowIndex, colIndex) {
    nextTick(() => {
        const table = document.getElementById('table-container');
        if (!table) return;
        const rows = table.querySelectorAll('tbody tr');
        if (rows[rowIndex]) {
            // +2 for afkrydsnings- og fremmødekolonnen
            const cells = rows[rowIndex].querySelectorAll('td');
            const targetCell = cells[colIndex + 2];
            if (targetCell && targetCell.contentEditable === 'true') {
                targetCell.focus();
                selectCellContents(targetCell);
            }
        }
    });
}

/**
 * Markér hele cellens indhold, når markøren flytter dertil med Enter eller
 * pil op/ned, som i Excel, hvor man skriver oven i det, der står. Ellers
 * lægger focus() markøren forrest i cellen, og "Bob" bliver til "XBob". Vil
 * man rette et enkelt bogstav, virker et klik stadig som før.
 */
function selectCellContents(cell) {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(cell);
    selection.removeAllRanges();
    selection.addRange(range);
}

function deleteRow(row) {
    deleteRowTarget.value = row;
    // Samme navn som på knappen ("Slet Anna"): Vis-kolonnen, ikke altid den
    // første kolonne, så knappen og vinduet nævner det samme navn.
    const label = labelColumn.value ? row[labelColumn.value] : '';
    deleteRowName.value = String(label ?? '').trim() || 'denne elev';
    showDeleteRow.value = true;
}

async function confirmDeleteRow() {
    const row = deleteRowTarget.value;
    showDeleteRow.value = false;
    deleteRowTarget.value = null;
    if (!row) return;
    // Rækkens plads i listen, som læreren ser den (sorteret), før den slettes.
    const shownIndex = displayData.value.indexOf(row);
    pushUndo();
    const idx = reactiveState.currentClass.data.indexOf(row);
    if (idx !== -1) {
        reactiveState.currentClass.data.splice(idx, 1);
    }
    // Markeringen peger på _rowId og overlever eleven. Se pruneSelection() i
    // state.js for, hvorfor et dødt id skal ryddes.
    pruneSelection();
    // Eleven står videre i grupperne med navn og spøgelses-mærke (forslag W1).
    ghostRemovedStudents([row]);
    autoSave();
    // Fokus. Vinduet giver fokus tilbage til slet-krydset, men det forsvinder
    // med rækken, og så ville fokus stå på <body>. Derfor får rækken, der
    // rykker op (eller den nye nederste), fokus på sit slet-kryds. Er klassen
    // tom, får listen selv fokus. Opslaget sker i DOM'en efter tegningen:
    // rækkerne efter den slettede får nye nøgler (rowKey) og er nye elementer.
    await nextTick();
    const buttons = tableContainer.value?.querySelectorAll('.delete-row-btn') || [];
    const target = buttons.length
        ? buttons[Math.min(Math.max(shownIndex, 0), buttons.length - 1)]
        : tableContainer.value;
    target?.focus();
}
</script>

<template>
    <!-- tabindex -1 kun i den tomme liste: den får fokus, når den sidste elev
         er slettet (confirmDeleteRow). Den er ikke et Tab-stop. -->
    <div id="table-container" ref="tableContainer" class="table-container"
         :tabindex="reactiveState.currentClass?.data?.length ? null : -1"
         :class="{ 'cut-left': cutLeft, 'cut-right': cutRight }" :style="stickyOffsets">
        <div v-if="!reactiveState.currentClass || !reactiveState.currentClass.data || reactiveState.currentClass.data.length === 0"
             class="empty-state-box">
            <div class="empty-icon"><ClipboardList :size="40" style="opacity: 0.5;" /></div>
            <p class="empty-title">Ingen elever endnu</p>
            <p class="empty-desc">Tilføj elever én ad gangen med <strong>+ Elev</strong> ovenfor, eller importer hele klassen på én gang:</p>
            <button class="empty-import-btn" @click="goToPasteImport">
                <svg class="hi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M12 11v6"/><path d="m9 14 3 3 3-3"/></svg>
                Indsæt fra Excel / Google Sheets
            </button>
        </div>
        <!-- Datakolonnernes ekstra luft sættes på overskrifterne af updateDataColumnWidth. -->
        <!-- aria-label: uden et navn hedder tabellen bare "tabel" for en
             skærmlæser. -->
        <table v-else aria-label="Elevliste">
            <thead>
                <tr>
                    <!-- Hakket bruges kun til "Lav aftale" (Skal sammen / Undgå). Derfor
                         hedder kolonnen det. -->
                    <th style="inline-size:40px;" title="Sæt hak ved de elever, aftalen gælder, og tryk Lav aftale">AFTALE</th>
                    <!-- Fremmødet står foran navnet: en rund knap i sin egen
                         smalle celle lige før første datakolonne, ikke inde i
                         navnecellen. Den kan man skrive i (contenteditable), og
                         en knap derinde ville komme med i teksten og forstyrre
                         Enter/pil-tasterne. Det er et rigtigt afkrydsningsfelt,
                         bare tegnet rundt (stilen nederst), så tastatur,
                         skærmlæser og den halve markering virker. Feltet
                         reagerer selv (@change), så det også virker med
                         Tab + Mellemrum. Hvor mange der er mødt, står i
                         knappens hjælpetekst (title). -->
                    <!-- 18px = knappens bredde. Aldrig en %-bredde her: den tager
                         den overskydende plads fra slet-kolonnen (stilen nederst). -->
                    <th class="th-attendance" style="inline-size:18px;">
                        <input type="checkbox" class="presence-toggle"
                               :checked="allPresent" :indeterminate.prop="someAbsent"
                               aria-label="Alle til stede"
                               :title="allPresent ? `Alle ${studentCount} er mødt. Klik for at melde alle væk` : `${presentCount} af ${studentCount} er mødt. Klik for at melde alle mødt`"
                               @change="toggleAllAttendance">
                    </th>
                    <th v-for="(col, colIndex) in orderedColumns"
                        :key="col"
                        class="col-header"
                        :class="{
                            'col-active': reactiveState.sortState.col === col,
                            'col-hidden': isHidden(col)
                        }"
                        tabindex="0"
                        :aria-sort="ariaSort(col)"
                        :aria-description="headerDescription(col)"
                        :data-tooltip="headerTooltip(col)"
                        @keydown="onHeaderKeydown($event, col)"
                        @click="onHeaderClick(col)"
                        @contextmenu="onHeaderContextMenu($event, col)"
                        @dblclick="onHeaderDblClick($event, col)">
                        <!-- Pilen er kun til øjet: aria-sort siger det samme, og
                             ellers ville overskriften hedde "NAVN sort pil op". -->
                        {{ col.toUpperCase() }}<ChartNoAxesColumnIncreasing v-if="rankedSteps[col]" class="rank-icon" :size="12" aria-hidden="true" /><span aria-hidden="true">{{ sortIndicator(col) }}</span>
                    </th>
                    <!-- Slet-kolonnen tager den overskydende bredde (stilen nederst).
                         aria-label: en tom overskrift giver kolonnen intet navn. -->
                    <th class="th-delete" aria-label="Slet"></th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="(row, rowIndex) in displayData"
                    :key="rowKey(row)"
                    :data-row-id="getRowId(row)"
                    :class="{ 'row-excluded': row._excluded, 'selected': isSelected(row) }">
                    <!-- Afkrydsning til markering.
                         aria-label: uden den hedder begge felter bare
                         "afkrydsning", og en skærmlæser kan ikke vide, hvilken
                         elev feltet gælder. -->
                    <td class="cell-checkbox">
                        <input type="checkbox"
                               :aria-label="`${studentLabel(row)} med i aftale`"
                               :checked="isSelected(row)"
                               @change="toggleSelection(row)">
                    </td>
                    <!-- Fremmøde: den runde knap foran navnet. Er eleven væk, er
                         ringen tom og rækken grå. Intet "VÆK"-mærke, for ringen
                         og den grå tekst siger det. -->
                    <td class="cell-checkbox cell-attendance">
                        <input type="checkbox" class="presence-toggle"
                               :aria-label="`${studentLabel(row)} er til stede`"
                               :title="row._excluded ? 'Væk. Klik, når eleven er mødt' : 'Mødt. Klik, hvis eleven er væk i dag'"
                               :checked="!row._excluded"
                               @change="toggleAttendance(row)">
                    </td>
                    <!-- Cellerne -->
                    <td v-for="(col, colIndex) in orderedColumns"
                        :key="col"
                        :contenteditable="!isMasked(col)"
                        class="cell-data"
                        :class="{
                            'cell-hidden': isHidden(col),
                            'cell-hidden-masked': isMasked(col)
                        }"
                        :title="isMasked(col) ? 'Indhold skjult. Klik på Vis skjult for at se.' : ''"
                        :aria-label="isMasked(col) ? 'Skjult' : null"
                        @beforeinput="onCellBeforeInput($event)"
                        @input="onCellInput($event)"
                        @paste="onCellPaste($event)"
                        @blur="onCellBlur(row, col, $event)"
                        @keydown="onCellKeydown($event, rowIndex, colIndex)"
                        v-text="getCellText(row, col)">
                    </td>
                    <!-- Slet-knap -->
                    <td class="cell-delete">
                        <button class="delete-row-btn" @click="deleteRow(row)" :aria-label="`Slet ${studentLabel(row)}`" title="Slet elev">&times;</button>
                    </td>
                </tr>
            </tbody>
        </table>
    </div>

    <!-- Vinduer -->
    <PromptModal
      v-if="showRenameCol"
      title="Omdøb kolonne"
      placeholder="Nyt navn"
      :initial-value="renameColTarget"
      confirm-text="Omdøb"
      @confirm="confirmRenameCol"
      @cancel="showRenameCol = false"
    />

    <ConfirmModal
      v-if="showDeleteRow"
      title="Slet elev"
      :message="`Er du sikker på, at du vil slette '${deleteRowName}'?`"
      confirm-text="Slet"
      variant="danger"
      @confirm="confirmDeleteRow"
      @cancel="showDeleteRow = false"
    />
</template>

<style scoped>
.empty-state-box {
    text-align: center;
    padding: 48px 20px;
    color: var(--text-muted);
}
.empty-icon { font-size: 2.5rem; margin-block-end: 12px; }
.empty-title { font-size: 16px; font-weight: 600; color: var(--text-main); margin: 0 0 8px; }
.empty-desc { font-size: 13px; max-inline-size: 340px; margin: 0 auto 16px; line-height: 1.5; }
.empty-import-btn {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 9px 18px;
    background: var(--primary);
    color: var(--text-on-primary);
    border: none;
    border-radius: 8px;
    /* Tre erklæringer, ikke `font: 600 13px inherit`. Skrifttypen i
       `font`-genvejen skal være et navn. `inherit` er ikke lovligt dér, og
       så falder hele genvejen bort. */
    font-weight: 600;
    font-size: 13px;
    font-family: inherit;
    cursor: pointer;
    transition: opacity 0.15s, transform 0.15s;
}
.empty-import-btn:hover { opacity: 0.88; transform: translateY(-1px); }
.empty-import-btn .hi { inline-size: 15px; block-size: 15px; flex-shrink: 0; }

/* CSS-klasser i stedet for inline :style-objekter pr. celle, så Vue ikke
   opretter hundredvis af style-objekter pr. rendering. */
.col-header {
    cursor: pointer;
    text-align: left;
    min-inline-size: 84px;
}
/* Rangeret kolonne: et lille ikon efter navnet (rækkefølgen står i tippet) */
.col-header .rank-icon {
    margin-inline-start: 4px;
    vertical-align: -1px;
    color: var(--primary);
}
.col-header:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
}
.col-header.col-hidden {
    background: oklch(1 0 0 / 2%);
    /* --text-muted: navnet på en skjult kolonne skal stadig kunne læses */
    color: var(--text-muted);
    font-style: italic;
}

.row-excluded {
    opacity: 0.4;
    background: oklch(1 0 0 / 2%);
}

/* Mange kolonner: beholderen ruller vandret, og datakolonnerne har en
   mindstebredde, så navnet (første datakolonne) står på én linje og de
   sidste kolonner kan nås. */
.table-container {
    overflow-x: auto;
}
.cell-data {
    /* Mindst 84 px. Er der ledig plads, får hver kolonne lidt ekstra luft
       (updateDataColumnWidth: højst 64 px, sat på overskriften). */
    min-inline-size: 84px;
}
/* Vis-kolonnen (navnet, altid første datakolonne) står på én linje. */
.cell-data:nth-child(3) {
    white-space: nowrap;
}
.cell-checkbox,
.cell-delete {
    text-align: center;
}
.cell-data.cell-hidden {
    background: oklch(1 0 0 / 2%);
    color: var(--text-muted);
}
.cell-data.cell-hidden-masked {
    color: var(--text-subtle);
    -webkit-user-select: none;
    user-select: none;
    cursor: not-allowed;
}

/* ═══════════ Tabellen i den rolige stil (fra screens/elevliste.css, 241. gennemsyn) ═══════════ */

/* ---------- Tabellen som et ark ----------
   Ingen ydre ramme, afrunding eller skygge; kun vandrette hårlinjer.
   `.table-container` i vælgeren løfter os over rolig-temaets th/td-regler.
   Reglerne stod før i screens/elevliste.css under html.grup, fx
   `html.grup .table-container th` (0,2,2). Scoped bliver den til
   `.table-container th[data-v-…]` (0,2,1): stadig over rolig-temaets
   `html[data-theme="rolig"] th` (0,1,2). De står efter komponentens egne
   regler ovenfor, så de også vinder, hvor specificiteten er lige (fx
   overflow her over overflow-x ovenfor). Historik bruger også klassen
   .table-container, men har sin egen stil i HistoryTab.vue. */
.table-container {
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
    /* Vandret rulning med en synlig kant: har klassen mange kolonner, skal den
       sidste ikke bare forsvinde. Højden begrænses til det synlige, så
       rullepanelet nederst kan ses uden at rulle hele siden ned først, og
       overskriftsrækken (sticky nedenfor) bliver stående. */
    overflow: auto;
    /* Hele skærmen: tabellen går til vinduets bund (topbjælken 64 + 1 px
       streg + værktøjslinjen) og ud til begge kanter.
       Værktøjslinjen er 49 px på én række, men bryder over to på en smal
       skærm. StudentsTab.vue måler den og sætter --students-toolbar-h, så
       tabellens rullebjælke ikke havner under vindueskanten. Fanens 32 px til
       siderne lægges i stedet i første og sidste celle, så teksten flugter
       med værktøjslinjen. Nederst slutter tabellen 8 px over kanten. */
    max-block-size: calc(100dvh - var(--header-height, 64px) - 1px - var(--students-toolbar-h, 49px) - 8px);
    min-block-size: 240px;
    margin-inline: -32px;
    /* En fast, synlig rullekant: macOS skjuler ellers den slanke bjælke, indtil
       man rører ved den, og så ser tabellen bare afskåret ud. */
    scrollbar-width: thin;
    scrollbar-color: var(--ink-4) var(--paper-2);
}
.table-container th {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    /* Papirfarve, ikke gennemsigtig: overskriften står fast foroven, og
       rækkerne må ikke skinne igennem, når de ruller forbi under den. */
    background: var(--paper);
    font: 500 10.5px var(--mono);
    letter-spacing: 0.14em;
    text-align: start;
    color: var(--ink-3);
    padding-block: 12px;
    padding-inline: 12px;
    border-inline: 0;
    border-block-end: 1px solid var(--rule-2);
}
.table-container th.col-header:hover { color: var(--ink); }
.table-container th.col-active { color: var(--primary); }
/* Skjult kolonne: StudentTable giver den en egen tone (.col-header.col-hidden),
   som er stærkere end th-reglen ovenfor */
.table-container th.col-hidden { background: var(--paper); }
/* Bredden: tabellen går helt ud til kanten. Den ledige plads deles ud
   mellem datakolonnerne (højst 64 px ekstra hver), og resten går til
   den sidste kolonne (slet-krydset), som står yderst til højre. Med mange kolonner er der intet
   tilovers: slet-kolonnen er smal, og beholderen ruller vandret.
   NB: kun slet-kolonnen må have en bredde i %. En %-bredde andre steder
   (fx "width:1%" på fremmødet) tager pladsen fra den. */
.table-container th.th-delete { inline-size: 100%; }
.table-container td.cell-delete { text-align: end; }
/* Mange kolonner: slet-krydset står fast i højre kant, mens resten ruller
   under det, så man ikke skal rulle for at finde det. Cellen skal derfor
   være uigennemsigtig i rækkens egen farve. Stregen til venstre kommer kun,
   når der er mere at rulle til (.cut-right, sat af StudentTable). */
.table-container th.th-delete,
.table-container td.cell-delete {
    position: sticky;
    inset-inline-end: 0;
}
/* "tbody tr" for at vinde over fraværs-rækkens gennemsigtige baggrund */
.table-container tbody tr td.cell-delete { background: var(--paper-2); }
/* Valgt række: samme gennemsigtige blå som de andre celler, lagt oven på
   papirfarven. Ikke en color-mix med --paper-2: i oklch går blandingen af
   blå og det varme papir over gulgrøn, så de faste celler bliver olivenfarvede. */
.table-container tbody tr.selected td.cell-delete,
.table-container tbody tr.selected:hover td.cell-delete {
    background: linear-gradient(var(--selected-row), var(--selected-row)) var(--paper-2);
}
.table-container.cut-right :is(th.th-delete, td.cell-delete) {
    box-shadow: inset 1px 0 0 var(--rule-2);
}
/* Til venstre står Aftale, Mødt og Vis-kolonnen fast, så man kan se, hvis
   række man er i, når tabellen er rullet. Kolonne 2 og 3 står lige efter den
   forrige: bredderne måler StudentTable (--sticky-2/-3). Overskrifterne til
   venstre ligger over de andre overskrifter (z-index 2), cellerne er
   uigennemsigtige i rækkens farve, og stregen efter Vis-kolonnen kommer kun,
   når noget er rullet ind under den (.cut-left). */
.table-container :is(th, td):nth-child(-n+3) { position: sticky; }
.table-container :is(th, td):nth-child(1) { inset-inline-start: 0; }
.table-container :is(th, td):nth-child(2) { inset-inline-start: var(--sticky-2, 0px); }
.table-container :is(th, td):nth-child(3) { inset-inline-start: var(--sticky-3, 0px); }
.table-container th:nth-child(-n+3) { z-index: 2; }
.table-container tbody tr td:nth-child(-n+3) { background: var(--paper-2); }
.table-container tbody tr.selected td:nth-child(-n+3),
.table-container tbody tr.selected:hover td:nth-child(-n+3) {
    background: linear-gradient(var(--selected-row), var(--selected-row)) var(--paper-2);
}
.table-container.cut-left :is(th, td):nth-child(3) {
    box-shadow: inset -1px 0 0 var(--rule-2);
}
.table-container td {
    padding-block: 0;
    padding-inline: 12px;
    block-size: 44px;
    border-inline: 0;
    border-block-end: 1px solid var(--rule);
    color: var(--ink);
    font-size: 14px;
}
.table-container tbody tr:hover td { background: var(--paper-2); }
/* Rækker med afkrydset "Aftale" (StudentTable sætter klassen .selected).
   Valgt skal kunne skelnes tydeligt fra hover: en blå tone og en 2 px blå
   streg i venstre kant, mens hover kun er en tak mørkere papir. Står efter
   hover-reglen, så en valgt række bliver blå også under musen. */
.table-container { --selected-row: oklch(var(--primary-lch) / 9%); }
.table-container tbody tr.selected td,
.table-container tbody tr.selected:hover td {
    background: var(--selected-row);
}
.table-container tbody tr.selected td:first-child {
    box-shadow: inset 2px 0 0 var(--primary);
}
.table-container td.cell-data:focus-visible,
.table-container td.cell-data:focus {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
    background: var(--paper);
}
/* Fraværende: dæmpet i ink-3 i stedet for gennemsigtighed, så hårlinjerne
   ikke også bliver svage */
.table-container tr.row-excluded { opacity: 1; background: transparent; }
.table-container tr.row-excluded td { color: var(--ink-3); background: transparent; }
.table-container tr.row-excluded:hover td { background: var(--paper-2); }
.table-container .cell-data.cell-hidden { background: transparent; color: var(--ink-3); }

/* Afkrydsningsfelter: ink i stedet for skarp blå */
.table-container input[type="checkbox"] {
    accent-color: var(--ink-2);
    inline-size: 15px;
    block-size: 15px;
    margin: 0;
}
/* Slet-kryds: næsten usynligt, rødt først ved hover */
.table-container .delete-row-btn {
    color: var(--ink-4);
    background: transparent;
    font-size: 18px;
    line-height: 1;
    transition: none;
}
.table-container .delete-row-btn:hover {
    color: var(--color-error);
    background: oklch(var(--color-error-lch) / 8%);
}
/* Aftale-kolonnen har feltet midt i cellen, så overskriften skal stå over
   feltet, ikke i venstre kant. */
.table-container th:first-child { text-align: center; }
/* Fremmødet foran navnet: en smal celle uden luft til højre, så den runde
   knap står 12 px fra navnet, og knappen i overskriften står lige over
   rækkernes. */
.table-container th.th-attendance,
.table-container td.cell-attendance {
    padding-inline: 12px 0;
    text-align: start;
}
/* Et rigtigt afkrydsningsfelt, tegnet som en rund knap: fyldt med et hak =
   mødt, tom ring = væk, fyldt med en streg = nogle er væk (kun overskriften).
   Står efter input[type="checkbox"]-reglen ovenfor og har samme styrke, så
   den vinder. Ringen er --ink-4 (3,3:1 mod papiret, over kravet på 3:1 for
   en kontrolkant). */
.table-container input.presence-toggle {
    appearance: none;
    inline-size: 18px;
    block-size: 18px;
    border: 1.5px solid var(--ink-4);
    border-radius: 50%;
    background: transparent center / 11px no-repeat;
    vertical-align: middle;
    cursor: pointer;
}
.table-container input.presence-toggle:checked {
    border-color: var(--ink-2);
    background-color: var(--ink-2);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='20 6 9 17 4 12'/%3E%3C/svg%3E");
}
.table-container input.presence-toggle:indeterminate {
    border-color: var(--ink-2);
    background-color: var(--ink-2);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.5' stroke-linecap='round'%3E%3Cline x1='6' y1='12' x2='18' y2='12'/%3E%3C/svg%3E");
}
.table-container input.presence-toggle:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
}
/* Windows' høj kontrast tegner ikke baggrundsbilleder: brug browserens eget felt */
@media (forced-colors: active) {
    .table-container input.presence-toggle { appearance: auto; }
}

/* Første og sidste celle bærer fanens 32 px (se .table-container). */
.table-container :is(th, td):first-child { padding-inline-start: 32px; }
/* Sidste kolonne er slet-krydset: 24 px + krydsets 8 px luft i knappen =
   selve krydset slutter 32 px fra kanten, under "Slet kolonne". */
.table-container :is(th, td):last-child { padding-inline-end: 24px; }
</style>
