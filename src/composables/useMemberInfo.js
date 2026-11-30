// useMemberInfo.js: alt, hvad der skal stå om ét medlem på et gruppekort:
// navn, fravær, oprindelse og regel-tags. Bruges af GroupCard.vue.
import { computed } from 'vue';
import { reactiveState } from '../js/modules/reactiveState.js';
import { getColorForString } from '../js/modules/utils.js';
import { memberDisplayName, isMemberAbsent } from '../js/modules/students.js';
import { groupShortName } from '../js/modules/groups.js';
import { ownCell } from '../js/modules/cells.js';
import { studentById, homeGroupOriginById } from '../js/modules/lookups.js';
import { resolveMemberId, isPreview, INCOMING_KEY } from './useGroupDrag.js';

// Alt om ét medlem regnes ét sted, én gang pr. gennemtegning, så skabelonen
// ikke gennemløber elevlisten for hvert felt. Med 300 elever og 75 kort
// tegnes alle kort om på under 10 ms. Opslagene går gennem de delte kort i
// lookups.js.
const EMPTY_INFO = Object.freeze({ name: '', absent: false, originTags: [], ruleTags: [] });

export function useMemberInfo(props, { isMatrix, membersWithPreview, incomingMember, isSwapIncoming }) {
    // Oprindelsen (stamgruppen) for kun dette korts elever, og det gamle Map
    // igen, når intet af det har ændret sig.
    //
    // `homeGroupOriginById` bygges forfra, hver gang en stamgruppe ændrer sig,
    // fx når "Meld fraværende" i Matrix tager eleven ud af stamgruppen. Uden
    // sammenligningen tegner hvert matrixkort hele sin elevliste om. Vue giver
    // den forrige værdi med (`prev`). Returneres den, sker der intet videre.
    const originsHere = computed((prev) => {
        if (!isMatrix.value) return null;
        const all = homeGroupOriginById.value;
        const next = new Map();
        const add = (m) => {
            const id = resolveMemberId(m);
            const origin = all.get(id);
            if (origin) next.set(id, origin);
        };
        for (const m of membersWithPreview.value) {
            if (!isPreview(m)) add(m);
        }
        // Under et byt står den anden elev også på kortet (se memberInfo).
        if (incomingMember.value) add(incomingMember.value);

        if (prev && prev.size === next.size) {
            let same = true;
            for (const [id, origin] of next) {
                if (prev.get(id) !== origin) { same = false; break; }
            }
            if (same) return prev;
        }
        return next;
    });

    const memberInfo = computed(() => {
        const byId = studentById.value;
        const origins = originsHere.value;
        const ruleCols = props.activeRuleColumns;
        const map = new Map();

        for (const m of membersWithPreview.value) {
            const id = resolveMemberId(m);
            if (map.has(id)) continue;

            if (isPreview(m)) {
                // Placeholderen under et træk bærer sit navn med sig.
                map.set(id, { name: m.name, absent: false, originTags: [], ruleTags: [] });
                continue;
            }

            map.set(id, describeMember(m, byId, origins, ruleCols));
        }

        // Under et byt står den anden elev på den trukne elevs plads her, så
        // eleven skal regnes med, selvom den ikke er medlem af kortet endnu.
        const incoming = incomingMember.value;
        if (incoming) map.set(INCOMING_KEY, describeMember(incoming, byId, origins, ruleCols));
        return map;
    });

    /** Alt om ét medlem: navn, fravær, oprindelse og regel-tags. */
    function describeMember(m, byId, origins, ruleCols) {
        const id = resolveMemberId(m);
        const student = byId.get(id);
        const info = {
            name: memberDisplayName(m, null, reactiveState.displayColumn, byId),
            absent: isMemberAbsent(m, null, byId),
            originTags: [],
            ruleTags: []
        };

        // Oprindelses-badget (kun matrix): hvilken stamgruppe kommer eleven
        // fra. Det hører til navnet og vises ved siden af det, ikke i
        // tag-rækken, som læreren kan slå fra med Tags-knappen. Kun for elever,
        // der stadig står i klassen.
        if (origins && student) {
            const originVal = origins.get(id);
            if (originVal) {
                const colors = getColorForString(originVal);
                info.originTags.push({
                    text: groupShortName(originVal),
                    style: { background: colors.bg, color: colors.color }
                });
            }
        }

        // Regel-tags: elevens værdi i hver kolonne, der er en aktiv regel.
        // Nøglen er forkortet til 3 tegn (kolonnenavne er ofte datoer), så
        // hele kolonnenavnet lægges i title. Ellers er "17-" ikke at gætte.
        if (student && ruleCols.length > 0) {
            for (const col of ruleCols) {
                // ownCell: et kolonnenavn som "constructor" må ikke læse en
                // indbygget funktion, og et tal 0 fra en backup er også en værdi.
                const val = ownCell(student, col);
                if (val !== null && val !== undefined && String(val).trim() !== '') {
                    info.ruleTags.push({
                        key: col.substring(0, 3).toLowerCase(),
                        value: String(val),
                        title: `${col}: ${val}`
                    });
                }
            }
        }

        return info;
    }

    /** Det færdigregnede om ét medlem. Faldback'en er tom, aldrig undefined. */
    function info(m) {
        return memberInfo.value.get(resolveMemberId(m)) || EMPTY_INFO;
    }

    /**
     * Det, rækken skal vise. Under et byt står den anden elev på den trukne
     * elevs plads, og så skal hele rækken være den andens: navnet, fraværet,
     * tags og oprindelsen. Ellers står den andens navn med den trukne elevs
     * fraværs-ikon.
     */
    function rowInfo(m) {
        if (isSwapIncoming(m)) return memberInfo.value.get(INCOMING_KEY) || EMPTY_INFO;
        return info(m);
    }

    /** Medlemmet, rækken viser: den anden elev, når den er på vej hertil. */
    function rowMember(m) {
        return isSwapIncoming(m) ? incomingMember.value : m;
    }

    return { info, rowInfo, rowMember };
}
