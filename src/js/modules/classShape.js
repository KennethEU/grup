// classShape.js: de former, en klasses regler, aftaler og grupper skal have.
//
// En backup-fil er tekst, som alle kan rette i: en kollega, et regneark, der
// har gemt den om, eller en fil, der er gået i stykker undervejs. Har en del
// den forkerte form, vælter den noget senere:
//
//   - en regel, der ikke er et objekt (fx `null`), eller hvis type ikke er
//     tekst: fejl i Grupper-fanens beskeder, og "Dan grupper" kan ikke trykkes
//   - en "Undgå hinanden"-aftale, der ikke er et objekt med en liste af id'er:
//     hver gruppedannelse fejler
//   - gemte grupper, der ikke er lister af grupper med en elevliste: klassen
//     kan slet ikke åbnes
//   - emner pr. gruppe, der ikke er tekst: emnerne kan hverken læses eller
//     gemmes
//
// Elevlisten er det vigtigste og gendannes altid. Det, der ikke har den
// rigtige form, lades ude, og kvitteringen siger hvad. Samme tjek bruges, når
// en klasse åbnes, så en klasse, der allerede ligger sådan i lageret, kan
// åbnes igen.

/** Et almindeligt objekt (ikke null, ikke en liste). */
export function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Felterne i en regel, som appen behandler som tekst (`.toLowerCase()`,
// kolonnenavne). Mangler de, er det i orden. Så er reglen bare tom.
const RULE_TEXT_FIELDS = ['type', 'name', 'column', 'attribute'];

/** Har reglen en form, appen kan regne på? */
export function isRuleShape(rule) {
    return isRecord(rule)
        && RULE_TEXT_FIELDS.every(key => rule[key] == null || typeof rule[key] === 'string');
}

/**
 * En "Undgå hinanden"-aftale: `{ ids: [...] }`. Kun selve listen kræves:
 * en aftale, der er `null`, eller `ids` som tekst, vælter dannelsen. Hvad der
 * står i listen (id'er, eller elevnavne i en gammel
 * klasse, måske et tal fra en Excel-celle) tåler appen allerede (String(id)),
 * og en aftale må ikke forsvinde, fordi ét navn har en uventet form.
 */
export function isSeparationShape(sep) {
    return isRecord(sep) && Array.isArray(sep.ids);
}

/**
 * Del en liste i det brugbare og det, der ikke har formen.
 * Er `list` slet ikke en liste, er der intet at beholde og intet at tælle.
 *
 * @returns {{ kept: Array, dropped: number }}
 */
export function keepShaped(list, isShaped) {
    if (!Array.isArray(list)) return { kept: [], dropped: 0 };
    const kept = list.filter(item => isShaped(item));
    return { kept, dropped: list.length - kept.length };
}

/**
 * Én gruppeliste (stam- eller matrixgrupper). Bevidst rummelig: en gruppe
 * skal bare være et objekt med en elevliste uden huller. Navnet må være
 * hvad som helst (groupDisplayName laver det om til tekst), og et medlem må
 * være et id ("r7") eller et objekt fra en gammel session ({ id, name }).
 * For streng her ville skjule rigtige grupper, og et senere gem ville så
 * skrive dem væk.
 */
export function isGroupList(value) {
    return Array.isArray(value) && value.every(g => isRecord(g)
        && Array.isArray(g.members) && g.members.every(m => m != null));
}

/** Det, der ligger under klassens gruppenøgle: `{ standard, matrix, … }` eller null. */
export function isStoredGroups(value) {
    return value === null || (isRecord(value)
        && ['standard', 'matrix'].every(key => value[key] == null || isGroupList(value[key])));
}

/** Emnet pr. gruppe: `{ "S_Group 1": "Klima", … }`, kun tekst eller null. Samme krav som getTopicMap(). */
export function isTopicMap(value) {
    return isRecord(value)
        && Object.values(value).every(topic => topic === null || typeof topic === 'string');
}

/**
 * Et emnekort i en form, appen kan bruge, eller null, hvis det ikke kan
 * bruges uden at miste noget.
 *
 * Tekst og null bliver stående, og et tal bliver til tekst (5 → "5"). Det er
 * tabsfrit: emnet er det samme, og næste gem skriver det som tekst. Før
 * gjorde ét emne, der var et tal, HELE kortet ulæseligt: ingen emner på
 * grupperne, intet emne kunne gemmes, og backuppen sprang emnerne over, så
 * beskedens råd ("gendan fra en backup") ikke kunne hjælpe (227. gennemsyn).
 *
 * Alt andet (et objekt eller en liste som emne, et kort, der ikke er et
 * objekt) giver null som før: kortet er ulæseligt, og ingen skrivning må
 * røre det (topic-persistence.test.js, "bevarer ugyldige gemte data").
 *
 * @returns {Object|null}
 */
export function tidyTopicMap(value) {
    if (!isRecord(value)) return null;
    if (isTopicMap(value)) return value;
    const map = {};
    for (const key of Object.keys(value)) {
        const topic = value[key];
        if (topic === null || typeof topic === 'string') map[key] = topic;
        else if (typeof topic === 'number' && Number.isFinite(topic)) map[key] = String(topic);
        else return null;
    }
    return map;
}

// ─── Gruppenavne ─────────────────────────────────────────────────────────
//
// Gruppens navn ("Group 3") er dens identitet i appen, ikke bare en
// overskrift: kortene tegnes med `:key="group.name"`, træk-og-slip finder
// kildegruppen på navnet, og emnekortet gemmer emnet under "S_Group 3".
// To grupper med samme navn, eller en gruppe uden navn, giver derfor kort,
// der bytter indhold, et træk, der lander i den forkerte gruppe, og et emne,
// der ikke bliver gemt. Sådan et navn kan kun komme udefra: en gemt session eller
// en backup, der er rettet i hånden. Appen selv navngiver altid "Group N".

/** Navnet som tekst, hvis det kan bruges som navn. Ellers null. */
function nameText(name) {
    if (typeof name === 'string') return name.trim() ? name : null;
    if (typeof name === 'number' && Number.isFinite(name)) return String(name);
    return null;
}

/**
 * Giv hver gruppe et brugbart navn, der ikke findes to gange.
 *
 * Et navn, der allerede er tekst og ikke er taget, bliver stående (også
 * emnet, der hører til det). Mangler navnet, er det ikke tekst, eller er det
 * taget af en gruppe før, får gruppen det første ledige "Group N", ledigt
 * også blandt de navne, der kommer senere i listen, så en ny "Group 2" ikke
 * støder ind i en rigtig "Group 2" længere nede.
 *
 * Rettes på stedet (grupperne er nylæste kopier).
 *
 * @returns {number} hvor mange grupper, der fik et nyt navn
 */
export function giveUsableGroupNames(groups) {
    if (!Array.isArray(groups)) return 0;
    const used = new Set(groups.map(g => (isRecord(g) ? nameText(g.name) : null)).filter(Boolean));
    const seen = new Set();
    let next = 1;
    let renamed = 0;
    groups.forEach(g => {
        if (!isRecord(g)) return;
        const name = nameText(g.name);
        if (name !== null && !seen.has(name)) {
            seen.add(name);
            if (g.name !== name) g.name = name;   // et tal bliver til tekst
            return;
        }
        while (used.has(`Group ${next}`)) next++;
        g.name = `Group ${next}`;
        used.add(g.name);
        seen.add(g.name);
        renamed++;
    });
    return renamed;
}

/**
 * Et gruppeemne som tekst. Tekst bliver stående, et tal bliver til tekst,
 * alt andet (et objekt, en liste) er intet emne, ikke "[object Object]".
 */
export function topicText(topic) {
    if (typeof topic === 'string') return topic;
    if (typeof topic === 'number' && Number.isFinite(topic)) return String(topic);
    return '';
}

/**
 * Kan gruppestørrelsen (`settings.groupTarget`) bruges som tal? Mangler den,
 * er det i orden. Så viser opskriften sin standard. Er den der, skal den
 * være et tal på mindst 1 (tekst som "5" er fint, det er sådan, den gemmes).
 *
 * En backup med `groupTarget: "abc"` ville give et tomt talfelt i opskriften,
 * og "Dan grupper" ville sende `clampTarget("abc")` = 1 til motoren: grupper
 * af én elev, uden en besked.
 */
export function isUsableTarget(value) {
    if (value == null) return true;
    if (typeof value !== 'number' && typeof value !== 'string') return false;
    const n = Math.round(Number(value));
    return Number.isFinite(n) && n >= 1;
}

// ─── Klassens egne felter ────────────────────────────────────────────────
//
// Det samme som ovenfor, men ét niveau højere: selve felterne i en klasse,
// som den ligger i lageret. Appen skriver dem altid i den rigtige form, men
// lageret kan være rørt af andet end appen (en håndrettelse i browserens
// udviklerværktøjer, en udvidelse, en gammel udgave). Før gjorde ét felt med
// forkert form hele klassen ubrugelig (184. gennemsyn, (225)):
//
//   - `data` som objekt eller tekst, eller en elevrække, der er `null`:
//     elevlisten væltede, og der var ingen elever at se
//   - `separations` eller `togetherGroups` som objekt: klassen kunne slet
//     ikke åbnes ("Fejl ved indlæsning af klasse")
//   - `rules` som objekt: Grupper-fanen væltede
//   - `preferGroups` som objekt eller tekst: hver gruppedannelse fejlede
//   - `columns` som tekst: lærerens visningskolonne forsvandt uden et ord
//
// Og en backup af sådan en klasse blev afvist HELT ved gendannelsen
// ("data skal være en liste" osv.), med eleverne. Derfor renses klassen,
// når den læses (fetchClass i api.js), så både åbningen og backuppen får
// den rensede udgave.

// Felter, der skal være lister. Er feltet ikke en liste, kan intet i det
// bruges, og det bliver en tom liste. De enkelte regler og aftaler i en
// rigtig liste renses for sig (keepShaped ved åbningen og gendannelsen).
const LIST_FIELDS = ['rules', 'matrixRules', 'separations', 'togetherGroups', 'preferGroups', 'hiddenColumns'];
// Felter, der skal være et opslag (et objekt).
const RECORD_FIELDS = ['settings', 'matrixSettings', 'columnOrders', 'scaleNotes'];

/**
 * Ret de felter i en læst klasse, der ikke har den form, appen regner med.
 * Rettes på stedet (klassen er en nylæst kopi).
 *
 * Elevrækkerne er det vigtigste: en række, der ikke er et objekt, bærer
 * ingen elev og tages ud; de andre bliver. `columns` og `topics`, der ikke
 * er lister, fjernes, så åbningen udleder dem igen (kolonnerne af rækkerne,
 * emnerne af grupperne), frem for at gemme en tom liste.
 *
 * @returns {string[]} hvad der er rettet (til konsollen); tom, hvis intet
 */
export function tidyClassFields(cls) {
    const fixed = [];
    if (!isRecord(cls)) return fixed;
    if (cls.data != null && !Array.isArray(cls.data)) {
        cls.data = [];
        fixed.push('data var ikke en liste');
    } else if (Array.isArray(cls.data)) {
        const { kept, dropped } = keepShaped(cls.data, isRecord);
        if (dropped > 0) {
            cls.data = kept;
            fixed.push(`${dropped} elevrække(r) var ikke en række`);
        }
    }
    for (const key of ['columns', 'topics']) {
        if (cls[key] != null && !Array.isArray(cls[key])) {
            delete cls[key];
            fixed.push(`${key} var ikke en liste`);
        }
    }
    for (const key of LIST_FIELDS) {
        if (cls[key] != null && !Array.isArray(cls[key])) {
            cls[key] = [];
            fixed.push(`${key} var ikke en liste`);
        }
    }
    for (const key of RECORD_FIELDS) {
        if (cls[key] != null && !isRecord(cls[key])) {
            cls[key] = {};
            fixed.push(`${key} var ikke et opslag`);
        }
    }
    return fixed;
}
