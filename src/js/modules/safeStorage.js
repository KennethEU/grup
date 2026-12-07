// safeStorage.js: læs og skriv i browserens lager uden at kunne vælte siden.
// Bruges til topbjælkens tema og fane-hukommelse og advarslen om fuldt lager.

// Browserens lager kan være slået helt fra ("Bloker alle cookies" i Safari
// eller en skoles låste browserprofil). Så kaster selve opslaget
// `localStorage` en SecurityError, også ved læsning. Et af opslagene kører i
// modul-toppen, så en ubeskyttet fejl giver en hvid skærm. Fane-hukommelsen
// er pynt og må aldrig kunne vælte resten.
export const storageRead = (store, key) => {
    try { return window[store].getItem(key); } catch (e) { return null; }
};
export const storageWrite = (store, key, value) => {
    try { window[store].setItem(key, value); } catch (e) { /* ingen hukommelse, fint */ }
};
export const storageRemove = (store, key) => {
    try { window[store].removeItem(key); } catch (e) { /* ingen hukommelse, fint */ }
};
