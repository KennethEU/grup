// pasteDraft.js: det, læreren har skrevet under "Indsæt tekst", men ikke har
// brugt endnu.
//
// Importen (ImportSection.vue) tages ned, hver gang læreren går til Eksportér,
// Elevliste eller en anden side. Stod teksten kun i komponenten, var den
// indsatte liste og klassens navn væk, når hun kom tilbage (644. gennemsyn).
// Derfor bor de her. Kun i hukommelsen: listen er elevnavne, og den skrives
// ikke i lageret, før læreren opretter klassen. En genindlæsning rydder den.
import { ref } from 'vue';

/** Den indsatte liste. */
export const draftText = ref('');
/** Klassens navn (feltet deles med "Vælg fil"). */
export const draftClassName = ref('');
/**
 * Filnavnet på den klasse, listen skulle erstatte elevlisten i, eller null
 * ("Opret en ny klasse"). Er en anden klasse åben, når læreren kommer tilbage,
 * begynder valget forfra, så listen ikke rammer den forkerte klasse.
 */
export const draftReplaceFile = ref(null);
