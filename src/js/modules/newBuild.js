// ═══════════════════════════════════════════════════════════════════════════
// Ny udgave på serveren, mens fanen stod åben
// ═══════════════════════════════════════════════════════════════════════════
//
// En lærer har tit grup.dk åben i dagevis, og der kan komme nye udgaver
// imens. Den åbne fane kører stadig den GAMLE udgave, og den henter først
// nogle af sine dele, når de skal bruges: "Om programmet", GDPR, vejledningen,
// Import & backup, Excel-delen. Er de gamle filer væk fra serveren, fejler
// hentningen.
//
// Løses af ét spørgsmål: "Peger den index.html, der ligger på serveren nu, på
// en anden hovedfil end den, denne fane kører?" Svaret kræver intet ekstra i
// buildet: index.html caches aldrig (docs/server.md), og Vite giver hovedfilen
// et nyt navn, hver gang koden ændrer sig. I udvikling er navnet altid
// /src/js/modules/main.js, så spørgsmålet svarer nej.

export const NEW_BUILD_MESSAGE =
    'grup.dk er blevet opdateret, mens siden stod åben. Genindlæs siden (F5, på Mac Cmd+R) '
    + 'for at hente den nye udgave. Dine klasser er gemt.';

// En del, der ikke kunne hentes, UDEN at der er kommet en ny udgave (typisk
// forbindelsen). Beskeden siger "genindlæs", ikke "prøv igen": WebKit (Safari)
// husker en fejlet hentning af en programdel og spørger aldrig serveren igen
// i den samme fane. Chrome og Firefox prøver igen, men kun en genindlæsning virker overalt.
const RELOAD_HINT = 'Tjek forbindelsen, og genindlæs siden (F5, på Mac Cmd+R). Dine klasser er gemt.';
export const PART_UNAVAILABLE_MESSAGE = `En del af programmet kunne ikke hentes. ${RELOAD_HINT}`;
export const EXCEL_UNAVAILABLE_MESSAGE = `Excel-delen af programmet kunne ikke hentes. ${RELOAD_HINT}`;

// "Dine klasser er gemt" passer ikke, når browserens lager er fuldt, og det
// seneste gem blev afvist. Så ville beskeden få læreren til at genindlæse og
// miste det (gennemgang 22/12 2026). main.js giver opslaget (hasRejectedSave i
// classActions.js), så denne lille fil ikke skal hente resten af programmet.
// En backup læser lageret og mangler netop det ugemte. Før stod den som et
// alternativ, og en genindlæsning bagefter kostede arbejdet (585. gennemsyn).
// Er der gjort plads, gemmer retryFailedSave() det af sig selv.
const SAVED = 'Dine klasser er gemt.';
const NOT_SAVED = 'Men vent: lageret er fuldt, og dit seneste arbejde er ikke gemt. '
    + 'En backup har det ikke med. Gør plads først, så bliver det gemt: Slet gamle sessioner i Historik eller en klasse, du ikke bruger længere.';
let isUnsaved = () => false;
export function setUnsavedCheck(fn) {
    isUnsaved = fn;
}

/** Beskeden, som den skal stå lige nu: passer "Dine klasser er gemt"? */
export function honestAboutSaving(message) {
    return isUnsaved() ? message.replace(SAVED, NOT_SAVED) : message;
}

/** Hovedfilen, som en side peger på: `./assets/index-XXXX.js` i drift. */
function entryScript(doc) {
    const el = doc.querySelector('script[type="module"][src]');
    return el ? el.getAttribute('src') : null;
}

// To steder kan spørge i samme øjeblik (banneret og lytteren nedenfor ved
// den samme manglende fil). De deler én hentning.
let inflight = null;

/**
 * Er der lagt en ny udgave op, siden denne fane blev åbnet?
 *
 * Returnerer `null`, når det ikke kan afgøres her (ingen hovedfil på siden,
 * fx i unit-tests). Så kan kalderen springe ventetiden helt over. Ellers et
 * Promise<boolean>. Alt der går galt (ingen forbindelse, en omdirigering,
 * noget der ikke er HTML) giver `false`: vi siger kun "ny udgave", når vi
 * har SET den.
 */
export function checkForNewBuild() {
    if (typeof document === 'undefined' || typeof fetch !== 'function') return null;
    const own = entryScript(document);
    if (!own) return null;
    if (inflight) return inflight;

    inflight = (async () => {
        try {
            const res = await fetch(new URL('index.html', document.baseURI).href, { cache: 'no-store' });
            // En 302 til forsiden giver status 200 med forsidens HTML. Den
            // peger på en helt anden hovedfil og ville ligne en ny udgave.
            // Derfor både `redirected` og `content-type`.
            if (!res.ok || res.redirected) return false;
            if (!(res.headers.get('content-type') || '').includes('text/html')) return false;
            const served = entryScript(new DOMParser().parseFromString(await res.text(), 'text/html'));
            return !!served && served !== own;
        } catch {
            return false;
        } finally {
            inflight = null;
        }
    })();
    return inflight;
}

// Fejl fra en del af programmet, der ikke kunne hentes. Vite melder dem med
// hændelsen `vite:preloadError`, FØR fejlen når frem til den kode, der bad
// om delen. Så kan App.vue's fejlfanger genkende dem på selve objektet.
const chunkErrors = new WeakSet();

/** Kom fejlen af, at en del af programmet ikke kunne hentes? */
export function isChunkLoadError(err) {
    return !!err && typeof err === 'object' && chunkErrors.has(err);
}

/**
 * Kaldstedets egen besked om en del, der ikke kunne hentes (Excel, zip).
 *
 * Er årsagen en ny udgave, har lytteren nedenfor allerede bedt læreren om at
 * genindlæse, så siges intet her. Ellers kom to beskeder oven i hinanden.
 *
 * @returns {Promise<string|null>} beskeden, der blev vist, eller null, når
 *   det var en ny udgave (så står NEW_BUILD_MESSAGE allerede på skærmen)
 */
export async function reportPartUnavailable(err, message) {
    const check = isChunkLoadError(err) ? checkForNewBuild() : null;
    if (check && await check) return null;
    const text = honestAboutSaving(message);
    window.notifyError?.(text);
    return text;
}

/**
 * Lyt efter dele, der ikke kan hentes. Er årsagen en ny udgave, får læreren
 * den ene besked, der hjælper: genindlæs. Ellers siger den her ingenting,
 * for så har kaldstedet sin egen besked (fx "Excel-delen … kunne ikke hentes").
 */
export function watchForNewBuild() {
    if (typeof window === 'undefined') return;
    window.addEventListener('vite:preloadError', (event) => {
        if (event.payload && typeof event.payload === 'object') chunkErrors.add(event.payload);
        const check = checkForNewBuild();
        if (!check) return;
        check.then((isNew) => {
            if (isNew) window.notifyError?.(honestAboutSaving(NEW_BUILD_MESSAGE));
        });
    });
}
