// useGroupDrag.js: træk og slip på ét gruppekort, pladsholderen under trækket
// og byt af to elever. Selve flytningen og den fælles træk-tilstand ligger i
// useDragDrop.js. Bruges af GroupCard.vue.
import { computed, ref } from 'vue';
import { reactiveState } from '../js/modules/reactiveState.js';
import { memberDisplayName } from '../js/modules/students.js';
import { studentById } from '../js/modules/lookups.js';
import {
    startDrag, endDrag, dropOnGroup, getInsertIndex, draggingMemberId, draggingFromGroup, dragOverCard,
    swapTarget, setSwapTarget, clearSwapTarget, justSwappedIds, SWAP_DWELL_MS,
    resolveMemberId as resolveDragMemberId,
} from './useDragDrop.js';

// Pladsholderen under et træk har sit eget id. Ellers samme id som trækket bruger.
export function resolveMemberId(m) {
    if (m && m.isPreview) return 'PREVIEW_ITEM';
    return resolveDragMemberId(m);
}

export function isPreview(m) {
    return m && m.isPreview;
}

// Nøglen i memberInfo for eleven, der er på vej hertil i et byt. Den kan
// ikke kollidere med et rigtigt id ("r…" eller elevens navn fra en gammel
// session), som aldrig har mellemrum og store bogstaver som her.
export const INCOMING_KEY = 'SWAP INCOMING';

/**
 * info: en funktion, der giver det færdigregnede om ét medlem (navnet
 * bruges, når et byt vises). Den kaldes først under et træk.
 */
export function useGroupDrag(props, { info }) {
    // Er musen over dette kort under et træk? Svaret står ét sted for alle kort
    // (dragOverCard i useDragDrop.js), så højst ét kort kan svare ja.
    const cardMark = Symbol('kort');
    const isDragOver = computed(() => dragOverCard.value === cardMark);

    function onDragStart(e, member) {
        if (props.group.locked) {
            e.preventDefault();
            return;
        }
        e.dataTransfer.effectAllowed = 'move';
        startDrag(resolveMemberId(member), props.group);
    }

    // Står i skabelonen som `@dragend="onDragEnd"`, et rent navn, som Vue kalder.
    // Et udtryk som `x && onDragEnd` pakker Vue ind som en sætning, så
    // funktionen aldrig kaldes, og papirkurven bliver ved med at lyse.
    // Forhåndsvisningens række er ikke `draggable`, så den behøver intet værn.
    function onDragEnd() {
        endDrag();
    }

    const dragOverIndex = ref(-1);

    const membersWithPreview = computed(() => {
        // Den oprindelige liste, hvis der ikke trækkes hen over dette kort.
        if (!isDragOver.value || !draggingMemberId.value) {
            return props.group.members;
        }
        // Viser kortet et byt, står listen som den er: eleven, der byttes med,
        // bliver på sin plads og markeres (se isSwapTarget). Ingen pladsholder.
        if (isSwapHere.value) return props.group.members;

        const list = [...props.group.members];

        // Pladsholderen viser navnet, ikke id'et ("r17"). Medlemmer bæres rundt
        // som _rowId, så det oprindelige medlem slås op i kildegruppen og
        // oversættes af memberDisplayName, samme vej som memberInfo
        // (useMemberInfo.js). Objektet, ikke kun id'et, sendes videre, så en
        // ghost-elev uden række i klassen kan vise sit medbragte navn.
        const draggedMember = draggingFromGroup.value?.members
            .find(m => resolveMemberId(m) === String(draggingMemberId.value))
            ?? String(draggingMemberId.value);

        const previewItem = {
            id: 'PREVIEW_ITEM',
            name: memberDisplayName(draggedMember, null, reactiveState.displayColumn, studentById.value),
            isPreview: true
        };

        // Flytter læreren rundt inden for sit eget kort, tages den trukne elev ud
        // først: dragOverIndex er en plads i listen uden den trukne elev (se
        // getInsertIndex), præcis som moveMember() tæller ved slippet.
        const existingIdx = list.findIndex(m => resolveMemberId(m) === String(draggingMemberId.value));
        if (existingIdx !== -1) list.splice(existingIdx, 1);

        // -1 (ingen plads endnu) og alt for store tal betyder: sidst i listen.
        let idx = dragOverIndex.value;
        if (idx < 0 || idx > list.length) idx = list.length;

        // Sæt forhåndsvisningen ind på den udregnede plads.
        list.splice(idx, 0, previewItem);

        return list;
    });

    // ─── Byt to elever ──────────────────────────────────────────────────────
    // Et træk flytter som udgangspunkt eleven herover (pladsholderen). Hviler
    // musen over en elev på dette kort i SWAP_DWELL_MS, skifter kortet til et
    // byt: eleven markeres med to pile, og i gruppen, der trækkes fra, står
    // elevens navn stiplet på den trukne elevs plads. Går musen væk fra eleven,
    // er det en flytning igen. Selve byttet sker i swapMembers() (useDragDrop.js).

    /** Viser dette kort et byt lige nu? */
    const isSwapHere = computed(() => swapTarget.value?.groupName === props.group.name);

    /** Er rækken eleven, den trukne elev vil bytte med? */
    function isSwapTarget(m) {
        return isSwapHere.value && !isPreview(m)
            && resolveMemberId(m) === String(swapTarget.value.memberId);
    }

    /**
     * Er rækken den trukne elev, i den gruppe eleven trækkes fra, mens et byt
     * vises et andet sted? Så står den anden elevs navn stiplet på pladsen.
     * Rækken bliver i DOM'en (samme `:key`): kun navnet og udseendet skifter.
     * En fjernet kilderække får stadig sin egen `dragend`, men hændelsen når
     * ikke op til `document`. Se tooltip.js.
     */
    function isSwapIncoming(m) {
        // Først den billige computed: er der ikke et byt på vej til dette kort,
        // læses swapTarget slet ikke. Så tegnes de andre kort ikke om, hver gang
        // et byt begynder eller slutter et andet sted.
        if (!incomingMember.value) return false;
        return !!swapTarget.value && !isPreview(m)
            && draggingFromGroup.value?.name === props.group.name
            && resolveMemberId(m) === String(draggingMemberId.value);
    }

    /**
     * Den anden elev i et byt, når den er på vej ind på dette kort. Ellers null.
     * Står i en computed, så memberInfo kun regnes om, når byttet skifter.
     */
    const incomingMember = computed(() => {
        const t = swapTarget.value;
        if (!t || draggingFromGroup.value?.name !== props.group.name) return null;
        return t.member ?? t.memberId;
    });

    // De elever på dette kort, der lige har byttet plads, samlet i én tekst,
    // '' når ingen af kortets elever var med. Samme grund som pickedHereId
    // (GroupCard.vue): `justSwappedIds` sættes ved hvert bytte og ryddes 1,5 s
    // efter. Læst direkte for hver elev ville det tegne alle kort om begge gange.
    // Teksten er uændret på alle andre kort end de to, så Vue lader dem være.
    const justSwappedHere = computed(() => {
        const ids = justSwappedIds.value;
        if (!ids.size) return '';
        return (props.group.members || [])
            .map(m => resolveMemberId(m))
            .filter(id => ids.has(id))
            .join('\u0001');
    });

    function isJustSwapped(m) {
        if (isPreview(m)) return false;
        const here = justSwappedHere.value;
        return here !== '' && here.split('\u0001').includes(resolveMemberId(m));
    }

    // Hvilken elev musen hviler over, og siden hvornår.
    let dwellId = null;
    let dwellSince = 0;
    // Hvor eleven stod (lodret), da byttet blev vist. Se updateSwap().
    let swapBand = null;

    function resetDwell() {
        dwellId = null;
        dwellSince = 0;
        swapBand = null;
    }

    /**
     * Rækkens lodrette placering i vinduet, uden en igangværende overgang.
     * getBoundingClientRect() tæller transformen med, og rækkerne glider, når
     * pladsholderen kommer og går. Så ville musen "forlade" eleven, mens rækken
     * stadig er på vej hen under den, og byttet ville slukke med det samme.
     */
    function rowSpan(row, listEl) {
        const listTop = listEl.getBoundingClientRect().top;
        const offset = row.offsetParent === listEl
            ? row.offsetTop
            : row.offsetTop - listEl.offsetTop;
        const top = listTop + offset;
        return { top, bottom: top + row.offsetHeight };
    }

    /**
     * Eleven under musen, kun når musen står på et rigtigt navn.
     *
     * Står musen på pladsholderen (det grå mellemrum), er svaret null: dér
     * flytter læreren eleven ind, og det skal blive ved at være en flytning,
     * uanset hvor længe musen hviler.
     */
    function memberUnder(listEl, clientY) {
        const row = [...listEl.children].find(el => {
            if (el.tagName !== 'LI') return false;
            const { top, bottom } = rowSpan(el, listEl);
            return clientY >= top && clientY < bottom;
        });
        if (!row || row.classList.contains('placeholder-item')) return null;
        const id = row.dataset.id;
        return id && id !== 'PREVIEW_ITEM' ? id : null;
    }

    function updateSwap(listEl, clientY) {
        // Kun mellem to grupper: inden for én gruppe er et byt bare en ny
        // rækkefølge, og dér er pladsholderen det rigtige svar.
        const from = draggingFromGroup.value;
        if (!from || from.name === props.group.name) return;

        // Vises et byt allerede, holder det, så længe musen er over eleven eller
        // dér, hvor eleven stod, da byttet blev vist. Pladsholderen forsvinder
        // med byttet, og så rykker rækkerne op: eleven kan glide væk under en
        // mus, der står stille. Uden båndet blinker byttet til og fra.
        if (isSwapHere.value) {
            const row = [...listEl.children].find(el =>
                el.dataset?.id === String(swapTarget.value.memberId));
            const inBand = swapBand && clientY >= swapBand.top && clientY < swapBand.bottom;
            if (inBand) return;
            if (row) {
                const { top, bottom } = rowSpan(row, listEl);
                if (clientY >= top && clientY < bottom) return;
            }
            clearSwapTarget();
            resetDwell();
            return;
        }

        const id = memberUnder(listEl, clientY);
        const now = Date.now();
        if (id !== dwellId) {
            dwellId = id;
            dwellSince = now;
            return;
        }
        if (id && now - dwellSince >= SWAP_DWELL_MS) {
            const member = props.group.members.find(m => resolveMemberId(m) === id);
            if (!member) return;
            const row = [...listEl.children].find(el => el.dataset?.id === id);
            swapBand = row ? rowSpan(row, listEl) : null;
            // Selve medlemmet går med, så kortet, der trækkes fra, kan vise
            // eleven helt (fravær, tags og oprindelse) og ikke kun navnet.
            setSwapTarget({ groupName: props.group.name, memberId: id, name: info(member).name, member });
        }
    }

    function onDragOver(e) {
        if (props.group.locked) return;
        e.preventDefault();
        e.stopPropagation(); // vigtigt: hændelsen bliver her og bobler ikke videre

        // Trækkes der noget andet end en elev (fx en fil), er der intet at vise.
        if (!draggingMemberId.value) return;

        if (!isDragOver.value) {
            // Musen kommer hertil: glem pladsen og hvilet fra sidste gang.
            dragOverIndex.value = -1;
            resetDwell();
            // Et byt på kortet, musen kom fra, gælder ikke længere.
            if (swapTarget.value && !isSwapHere.value) clearSwapTarget();
            dragOverCard.value = cardMark;
        }

        // Pladsen regnes ud fra musens højde i forhold til rækkerne, højst
        // ca. 30 gange i sekundet, så pladsholderen ikke ryster.
        const now = Date.now();
        if (now - lastDragUpdate.value > 30) {
            updateSwap(e.currentTarget, e.clientY);
            const idx = getInsertIndex(e.currentTarget, e.clientY, draggingMemberId.value);
            if (dragOverIndex.value !== idx) {
                dragOverIndex.value = idx;
            }
            lastDragUpdate.value = now;
        }
    }

    const lastDragUpdate = ref(0);

    function onDragLeave(e) {
        const current = e.currentTarget;
        const related = e.relatedTarget;
        // Kun når musen virkelig forlod liste-beholderen.
        if (related && (current.contains(related) || current === related)) {
            return;
        }
        if (isDragOver.value) dragOverCard.value = null;
        dragOverIndex.value = -1;
        // Musen er ude af kortet: et byt her gælder ikke længere.
        if (isSwapHere.value) clearSwapTarget();
        resetDwell();
    }

    function onDrop(e) {
        if (props.group.locked) return;
        e.preventDefault();
        e.stopPropagation();

        // 1. Hent den endelige placering fra forhåndsvisningen.
        // Er dragOverIndex gyldig, bruges den. Ellers regnes den ud en sidste gang.
        let finalIndex = dragOverIndex.value;
        if (finalIndex === -1) finalIndex = getInsertIndex(e.currentTarget, e.clientY, draggingMemberId.value);

        // 2. Nulstil den lokale visning med det samme, så forhåndsvisningen
        // forsvinder, og UI'et ikke hakker.
        dragOverCard.value = null;
        dragOverIndex.value = -1;

        // 3. Udfør selve flytningen (et byt, hvis kortet viser et).
        dropOnGroup(props.group, finalIndex);
        resetDwell();

        // Ryd den fælles træk-tilstand.
        endDrag();
    }

    return {
        isDragOver, membersWithPreview, incomingMember,
        isSwapTarget, isSwapIncoming, isJustSwapped,
        onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop
    };
}
