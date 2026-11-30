// utils.js: små hjælpere uden emne. HTML-escape, debounce, farver og filnavne.
// Hjælpere med et emne ligger i ruleTypes, csv, students, cells,
// columnOrders, groups, matrix og topics.

// Escape HTML, så tekst fra CSV og celler ikke kan blive til kode (XSS).
export function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * Saml gentagne kald til ét, `wait` millisekunder efter det sidste.
 *
 * Den returnerede funktion har en `flush()`: kør det, der venter, NU i stedet
 * for at vente resten af tiden. En udskudt skrivning er ikke sket endnu, og
 * lukker læreren fanen imens, er ændringen tabt. Se flushPendingWrites() i
 * classActions.js.
 * `flush()` gør ingenting, hvis der ikke er noget at gøre.
 */
export function debounce(func, wait) {
    let timeout;
    let pendingArgs = null;

    function executedFunction(...args) {
        const later = () => {
            timeout = null;
            pendingArgs = null;
            func(...args);
        };
        pendingArgs = args;
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    }

    executedFunction.flush = () => {
        if (!timeout) return false;
        clearTimeout(timeout);
        timeout = null;
        const args = pendingArgs || [];
        pendingArgs = null;
        func(...args);
        return true;
    };

    return executedFunction;
}

// Husker, hvilken farve hver tekst har fået, så forskellige tekster får forskellige farver.
const colorRegistry = new Map();

// Farvetoner valgt, så tekster efter hinanden står så tydeligt adskilt som muligt.
// Rækkefølge: blå, rød, grøn, lilla, orange, blågrøn, pink, indigo, gul, cyan, brun, lime
const distinctHues = [220, 0, 120, 280, 30, 170, 330, 250, 50, 190, 15, 80];

export function clearColorRegistry() {
    colorRegistry.clear();
}

export function getColorForString(str) {
    if (!str || str.toLowerCase() === 'matrix') return {};

    const key = str.trim().toLowerCase();

    // En ny tekst får den næste ledige farve.
    if (!colorRegistry.has(key)) {
        const index = colorRegistry.size;
        let hue;
        if (index < distinctHues.length) {
            // De første 12 tekster bruger de håndvalgte toner ovenfor.
            hue = distinctHues[index];
        } else {
            // Derefter laves NYE toner med den gyldne vinkel (137,5°), så
            // teksterne stadig kan skelnes i stedet for at starte forfra ved tone 1.
            hue = (index * 137.5) % 360;
        }
        colorRegistry.set(key, hue);
    }

    const hue = colorRegistry.get(key);

    // Samme tone i tre lysheder: meget lys baggrund, mørk mættet tekst og
    // mellemlys kant, så mærkaterne er bløde og læselige.
    return {
        bg: `oklch(0.96 0.03 ${hue})`,
        color: `oklch(0.45 0.13 ${hue})`,
        border: `oklch(0.85 0.06 ${hue})`
    };
}

/**
 * Dagens dato som ÅÅÅÅ-MM-DD i lærerens egen tidszone.
 *
 * toISOString() er UTC: henter man en fil kl. 01:00 dansk sommertid, får den
 * gårsdagens dato på sig og lander forkert i lærerens mappe. Bruges af
 * backup-eksporten (ExportSection.vue) og Del-menuens Excel-filer.
 */
export function todayStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Gør et klassenavn til et lovligt filnavn: alt andet end bogstaver (også
 * æøå), tal, mellemrum, bindestreg og understreg bliver til "_".
 *
 * "3.a" og "3/a" bliver begge til "3_a". Skal navnet være UNIKT (fx i en zip
 * med flere klasser), må kalderen selv sørge for det (se uniqueZipName i
 * ExportSection.vue).
 */
export function safeFileName(rawName) {
    return String(rawName || 'Klasse').replace(/[^a-z0-9æøåÆØÅ \-_]/gi, '_') || 'Klasse';
}
