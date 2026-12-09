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
