// useCloseOnReadOnly.js: et vindue, en komponent selv åbner, lukkes, når
// fanen mister låsen til klassen (classLock.js).
//
// Når en anden fane trykker "Arbejd her i stedet", lukker useClasses.js alle
// vinduer i modalState (modalActions.closeAll). Nogle vinduer styres af en
// lokal ref i komponenten (fx "Omdøb kolonne" i StudentTable.vue). Dem kender
// closeAll ikke. De ligger i <body> (Teleport), uden for det område, der er
// spærret i den skrivebeskyttede fane, så OK kunne stadig trykkes. Så stod
// kolonnen omdøbt på skærmen, men intet blev gemt, og der kom ingen besked
// (398. gennemsyn).
//
// Brug: useCloseOnReadOnly(showRenameCol, showDeleteRow). En ref med et
// objekt (fx shortNameDialog) sættes til null, en med true/false til false.

import { watch } from 'vue';
import { isClassReadOnly } from '../js/modules/classLock.js';

/** @param {...import('vue').Ref} dialogs */
export function useCloseOnReadOnly(...dialogs) {
    watch(() => isClassReadOnly(), (readOnly) => {
        if (!readOnly) return;
        for (const d of dialogs) {
            if (!d.value) continue;
            d.value = typeof d.value === 'boolean' ? false : null;
        }
    });
}
