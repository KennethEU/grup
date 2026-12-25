// Lister med elevnavne i beskeder og vinduer.
//
// Et navn kan selv have et komma: "Hansen, Bo" fra en liste med efternavnet
// først (se isSurnameFirstList i csv.js). Står navnene med komma imellem,
// ligner "Emil Hansen, Hansen, Bo" tre elever, "Emil Hansen", "Hansen" og
// "Bo". Dansk typografi: har ét af leddene selv et komma, skilles de med
// semikolon ("Emil Hansen; Hansen, Bo og Ida Lund"). Ellers komma som før.
//
// Kun til elevnavne. Kolonner, klasser og grupper har deres egne lister.

/** '; ' når ét af navnene har et komma, ellers ', '. */
export function nameSeparator(names) {
    return names.some(name => String(name ?? '').includes(',')) ? '; ' : ', ';
}

/** Navnene efter hinanden uden "og" til sidst (fx foran "og 3 mere"). */
export function joinNames(names) {
    return names.join(nameSeparator(names));
}

/**
 * "Emma og Noah" / "Emma, Ida og Noah" / "Emma; Hansen, Bo og Noah".
 * `conj` er ordet før det sidste navn: 'og' eller 'eller'.
 */
export function namesText(names, conj = 'og') {
    const list = names.filter(Boolean);
    if (list.length <= 1) return list[0] || '';
    return `${list.slice(0, -1).join(nameSeparator(list))} ${conj} ${list[list.length - 1]}`;
}

/**
 * Navnene på en linje, der ikke må blive lang (menuen under "Lav aftale", 640.):
 * op til `max` navne står alle; ellers de første og "og 5 andre". Der står aldrig
 * "og 1 anden", for så var der plads til navnet.
 */
export function fewNamesText(names, max = 4) {
    const list = names.filter(Boolean);
    if (list.length <= max) return namesText(list);
    return `${list.slice(0, max - 1).join(nameSeparator(list))} og ${list.length - max + 1} andre`;
}

/**
 * Slut sætningen med et punktum, men kun ét. Et kort navn kan selv ende på
 * punktum: "To elever hedder Emil H.", ikke "Emil H..".
 */
export function endSentence(text) {
    return /\.$/.test(text) ? text : `${text}.`;
}
