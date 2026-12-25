// classMemory.js: alt om én klasse, der kun findes i hukommelsen.
//
// Det meste af det, læreren arbejder med, ligger i localStorage under
// klassens filnavn og hentes frem igen ved et klasseskift. Men en håndfuld
// ting lever kun i `state` og hører alligevel til én bestemt klasse:
// fortryd-stakken, kørselshistorikken, optagelsen af sidste kørsel, en
// afspilning, der er i gang. Ryddes de ikke, beskriver de en klasse, der
// ikke er på skærmen længere.
//
// Her står det ét sted, hvad der skal ryddes ved et klasseskift. Tilføjes en
// ny ting i `state`, der beskriver én klasse, hører den hjemme her.
//
// Prøven på, om noget hører til: overlever det en genindlæsning af siden?
// Gør det ikke, er tomt netop den tilstand, læreren ville have haft efter
// F5, og så skal det ryddes her.

import { state, clearUndoHistory } from './state.js';
import { clearRuns } from './runHistory.js';
import { clearColorRegistry } from './utils.js';
import * as replay from './replay.js';
import { cancelPickUp } from '../../composables/useDragDrop.js';
import { clearSetupNotices } from './setupNotices.js';
import { lastRunStatus } from './engineRun.js';
import { clearDismissedHints } from './dismissedHints.js';

/**
 * Ryd al hukommelses-tilstand, der hører til den klasse, der forlades.
 *
 * Kaldes fra `selectClass()`, når den nye klasse er hentet, men før den
 * sættes på skærmen. Så er der ingen mellemtilstand, hvor den gamle klasses
 * optagelse står side om side med den nye klasses grupper, og kan den nye
 * ikke åbnes, beholder den gamle sin hukommelse (184. gennemsyn, (228)).
 */
export function clearClassMemory() {
    // Elevlistens fortryd-stak, så Ctrl+Z ikke skriver den forrige klasses
    // elevrækker ind i den nuværende.
    clearUndoHistory();

    // Kørselshistorikken ("gå tilbage til forrige kørsel") og de tre aftryk,
    // der beskriver, hvor grupperne på skærmen kom fra, så en kørsel fra 2.a
    // ikke kan hentes ind i 3.b.
    clearRuns();

    // Forhåndsvisningen af en tidligere kørsel. Historik-menuen rydder den
    // selv, når fokus eller musen forlader den, men et klasseskift kan komme
    // fra en genvej, hvor ingen af de to ting sker.
    state.previewRunIndex = null;

    // Optagelsen af sidste kørsel og aftrykket af de grupper, den hører til.
    // Begge dele lever kun i hukommelsen (se state.js), så tomt er præcis det,
    // en genindlæsning ville give.
    state.lastRecording = { standard: null, matrix: null };
    state.lastRecordingFingerprint = { standard: null, matrix: null };

    // En afspilning, der kører. `stop()` frem for `state.replay = null`, fordi
    // den også slukker timeren.
    replay.stop();

    // Visningen. Matrix betyder kun noget i en klasse, der har stamgrupper, og
    // knappen til den tegnes kun dér. En genindlæsning giver 'standard'
    // (visningen gemmes ingen steder), så det er også svaret her.
    state.activeView = 'standard';

    // "Matrixen skal dannes forfra". Et flag fra den forrige klasse ville få
    // matrixStaleHint og "Vis for klassen" til at tale om den forkerte klasse.
    // Flaget gemmes med hver klasses grupper, så selectClass() sætter det igen
    // fra den nye klasses eget lager. Her nulstilles det bare.
    state.matrixGroupsStale = false;

    // En markeret elev hører til den klasse, den blev markeret i. Både
    // gruppenavne ("Group 1") og elev-id'er ("r7") går igen fra klasse til
    // klasse, så en markering, der overlevede skiftet, kunne flytte en helt
    // anden elev i den nye klasse.
    state.showAgreementsModal = false;
    state.agreementTab = 'prefer';
    state.agreementHighlight = [];
    state.selectedForAction.clear();
    cancelPickUp();

    // Gruppekortenes farver tildeles i den rækkefølge, grupperne dukker op.
    // Uden en nulstilling arver den nye klasse den gamles fordeling.
    clearColorRegistry();

    // Hvilke beskeder om opsætningen læreren har set. De handlede om den
    // forrige klasse. Den nye skal have sine egne første gang (setupNotices.js).
    clearSetupNotices();

    // Advarsler, læreren har lukket med krydset. Mange har samme id i alle
    // klasser ("hint:too-many-groups"), så uden rydningen er en advarsel,
    // der blev lukket i 2.a, også skjult i 3.b (dismissedHints.js).
    clearDismissedHints();

    // Mærkerne i opskriften fra sidste dannelse (flueben pr. regel) og
    // aftrykket af det, motoren fik. En kopi af en klasse har de samme
    // elev-id'er og dermed præcis samme aftryk, så uden rydningen kunne
    // kopien svare "ja, sidste dannelse handler om det, der står nu" om en
    // dannelse, der blev lavet i originalen (engineRun.js, runStatusFor og
    // lastRunInputIsCurrent). En genindlæsning giver ingen mærker.
    lastRunStatus.standard = null;
    lastRunStatus.matrix = null;

    // "Vis skjult" og Tags er midlertidige kig, læreren slog til i den
    // forrige klasse. Fulgte de med, stod den nye klasses skjulte kolonne
    // åben, uden at læreren havde valgt det dér (kritisk gennemgang 15/12,
    // F19). Kolonnernes Skjul-valg er klassens egne og bliver stående.
    state.showHiddenContent = false;

    // Sorteringen i elevlisten er også et kig (gemmes ingen steder). Ellers
    // stod 3.b sorteret efter "Køn", fordi læreren sorterede 2.a (597.).
    state.sortState = { col: null, dir: 'asc' };
    state.showGroupTags = false;
}
