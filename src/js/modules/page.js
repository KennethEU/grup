// page.js: siden gøres klar, og knappernes navne står ét sted.

/**
 * Gør siden klar: Rolig-temaet og klassen `grup` på <html>, som stilarkene
 * hænger på (står allerede i index.html). Kaldes én gang fra main.js.
 */
export function preparePage() {
    const root = document.documentElement;
    root.classList.add('grup');
    root.setAttribute('data-theme', 'rolig');
    document.title = 'grup.dk';
}

/**
 * Navnene på knapperne, som de står på skærmen. Beskeder og hjælpetekster
 * skal nævne den knap, læreren faktisk ser. Brug disse i stedet for at skrive
 * navnet direkte i teksten, så et nyt navn kun skal rettes her.
 */
export const UI_NAMES = Object.freeze({
    generate: 'Dan grupper',
    generateMatrix: 'Dan matrixgrupper',
    matrix: 'Matrix-runde',
    runHistory: 'Tidligere kørsler',
});
