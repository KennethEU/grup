// useGroupTopic.js: emnet på ét gruppekort, feltet eller vælgeren i kortets
// hoved. Holder lærerens kladde, gemmer den udskudt og viser emnets farve.
// Bruges af GroupCard.vue.
import { computed, ref, watch, onUnmounted } from 'vue';
import { reactiveState } from '../js/modules/reactiveState.js';
import { getColorForString, debounce } from '../js/modules/utils.js';
import { lockStillHeld } from '../js/modules/classLock.js';
import { getTopic, saveTopic, saveGroupsToStorage, refreshTopicDatalistSoon } from '../js/modules/storage.js';
import { registerPendingWrite } from '../js/modules/classActions.js';

export function useGroupTopic(props, isMatrix) {
    const topicPrefix = computed(() => isMatrix.value ? 'M_' : 'S_');

    // Emne-autocompletens <datalist> er ét element i body, delt af alle kort.
    // Den udskudte vej samler alle kortenes kald til én genopbygning.
    refreshTopicDatalistSoon();

    // Emnefeltet sættes ved mount ud fra localStorage.
    // Vue genbruger komponenten, når :key="group.name" er den samme på
    // tværs af kørsler, så setup() kører ikke igen. Der skal derfor en eksplicit
    // watch til, for at holde feltet i takt, når gruppens emne ryddes udefra
    // (clearAllTopics / gruppedannelse uden klasseemner).
    const topicValue = ref(getTopic(props.group.name, topicPrefix.value) || '');

    // Sand, mens læreren står i emnefeltet. Så er det hendes tekst, der står i
    // feltet, og intet udefra må skrive i det. Emnet gemmes trimmet, så en
    // watch, der skrev midt i en sætning, ville æde mellemrummet ("Den " bliver
    // "Den"). Et tømt matrixkort ville miste sit felt, fordi et matrixkort uden
    // emne ikke har et felt.
    //
    // Alt, der skifter emnet udefra (Ryd emner, en ny dannelse, Hent session),
    // begynder med et klik et andet sted, og klikket tager fokus fra feltet
    // først. onTopicBlur henter så gruppens emne ind igen.
    const topicEditing = ref(false);

    watch(
        () => props.group.topic,
        (newTopic) => {
            // Hold den lokale, redigerbare ref i takt, hver gang gruppens emne
            // sættes udefra (fx efter clearAllTopics eller en ny kørsel uden emner).
            if (topicEditing.value) return;
            topicValue.value = newTopic || '';
        }
    );

    // Sand, når klassen har emner på klasseniveau. Så tildeles emnerne automatisk
    // af gruppedannelsen, men læreren kan stadig overstyre pr. gruppe.
    const hasClassTopics = computed(() => {
        if (isMatrix.value) return false; // matrixgrupper kan altid redigeres
        const t = reactiveState.currentClass?.topics;
        return Array.isArray(t) && t.length > 0;
    });

    // Den ordnede liste af klassens emner (til vælgeren).
    const classTopicList = computed(() => {
        const t = reactiveState.currentClass?.topics;
        return Array.isArray(t) ? t.filter(x => x && String(x).trim()) : [];
    });

    function onClassTopicChange(e) {
        const val = e.target.value.trim();
        const cleanVal = val || null;
        if (saveTopic(props.group.name, cleanVal, topicPrefix.value, { fromCard: true }) === false) {
            // Vue ser ingen ændring i modellen, så selve select-elementet skal
            // også sættes tilbage efter browserens allerede udførte valg.
            e.target.value = topicDisplay.value || '';
            return;
        }
        props.group.topic = cleanVal;

        const groups = reactiveState.storedStandardGroups;
        if (groups) {
            const g = groups.find(xg => xg.name === props.group.name);
            if (g) g.topic = cleanVal;
            saveGroupsToStorage();
        }
    }

    // Reaktiv visningsværdi: når klasseemnerne styrer det hele, læses direkte fra
    // props.group.topic (holdt i takt af generation.js / hydrateGroupTopics) i
    // stedet for den lokale ref. Ellers bruges den lokale, redigerbare ref.
    const topicDisplay = computed(() => {
        if (hasClassTopics.value) {
            return props.group.topic || getTopic(props.group.name, topicPrefix.value) || '';
        }
        return topicValue.value;
    });

    // Kortets eget emne, når det ikke står på klassens emneliste: skrevet på
    // kortet, før listen fik sit første emne.
    // Vælgeren skal have det som valg. Ellers stod kortet tomt, mens Vis for
    // klassen og udskriften viste emnet (628. gennemsyn).
    const offListTopic = computed(() => {
        const own = topicDisplay.value;
        return hasClassTopics.value && own && !classTopicList.value.some(t => String(t) === own) ? own : null;
    });

    const topicStyle = computed(() => {
        const val = topicDisplay.value;
        if (!val || val === 'MATRIX' || val.length === 0) return {};
        const colors = getColorForString(val);
        // backgroundColor, ikke background: genvejen nulstiller også
        // background-image, og dér ligger emnevælgerens pil (.topic-select).
        return { backgroundColor: colors.bg, color: colors.color };
    });

    // En udskudt skrivning tilhører netop den klasse og det gruppeobjekt,
    // læreren tastede i. Gruppenavnet genbruges ved nye kørsler og klasseskift,
    // så opslag alene på "Group 1" kan skrive et gammelt emne i nye grupper.
    function persistTopic(group, cleanVal, isMatrixCard, filename) {
        if (reactiveState.currentClass?.filename !== filename) return;
        const groups = isMatrixCard ? reactiveState.storedMatrixGroups : reactiveState.storedStandardGroups;
        if (!groups?.includes(group)) return;
        const prefix = isMatrixCard ? 'M_' : 'S_';
        if (saveTopic(group.name, cleanVal, prefix, { fromCard: true }) === false) {
            // Det afviste emne må ikke vises som gemt eller komme med i en
            // efterfølgende matrix/session via gruppens kopi af emnet.
            topicValue.value = getTopic(group.name, prefix) || '';
            return;
        }
        group.topic = cleanVal;
        saveGroupsToStorage();
    }

    // Emnefeltet skriver ved hvert tastetryk. Gemmet udskydes, fordi hver
    // skrivning til localStorage er en selvstændig chance for at ramme en fuld
    // kvote midt i et ord og efterlade lageret et andet sted end skærmen.
    //
    // Feltet viser straks kladden. Gruppens emne ændres først, når emnekortet
    // er gemt, så resten af appen ikke bruger et afvist emne som et gemt valg.
    // gate: skriv ikke, hvis en anden fane har taget låsen imens (476.).
    const debouncedPersistTopic = debounce(persistTopic, 250, { gate: lockStillHeld });

    // Ventetiden må ikke æde det sidst tastede: lukker læreren fanen inden
    // de 250 ms, findes emnet kun i hukommelsen. Samme melding som
    // gruppeindstillingerne bruger.
    const unregisterPendingTopic = registerPendingWrite(debouncedPersistTopic.flush);
    onUnmounted(() => {
        unregisterPendingTopic();
        // Kortet forsvinder (ny generering, klasseskift). Det, der stod i
        // feltet, skal gemmes, inden komponenten er væk.
        debouncedPersistTopic.flush();
    });

    function onTopicInput(e) {
        const val = e.target.value.trim();
        topicValue.value = e.target.value;
        const cleanVal = (isMatrix.value && val === 'MATRIX') ? null : val;
        debouncedPersistTopic(props.group, cleanVal, isMatrix.value, reactiveState.currentClass?.filename);
    }

    function onTopicFocus() {
        topicEditing.value = true;
    }

    function onTopicBlur() {
        // Klik videre til fx Matrix eller en anden klasse: emnet skal være
        // gemt, inden den næste handling begynder at læse eller udskifte grupper.
        debouncedPersistTopic.flush();
        topicEditing.value = false;
        // Feltet viser nu det, der faktisk er gemt (trimmet). Blev gemmet
        // afvist, eller hørte skrivningen til grupper, der er skiftet ud, står
        // det rigtige emne der i stedet for lærerens kladde. Et tømt matrixkort
        // mister her sit felt (se skabelonen i GroupCard.vue).
        topicValue.value = props.group.topic || '';
    }


    return {
        topicValue, topicEditing, hasClassTopics, classTopicList, topicDisplay, offListTopic, topicStyle,
        onClassTopicChange, onTopicInput, onTopicFocus, onTopicBlur
    };
}
