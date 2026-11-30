// ruleTypes.js — regeltyperne og deres navne og forklaringer (samme navne som motorens kontrakt).
// (Delt ud af utils.js 30/11 2026. Al kode er flyttet uændret.)

// --- Regeltyperne (de samme navne som i motorens kontrakt, docs/grupper-js-motor-kontrakt.md) ---
export const RULE_TYPES = Object.freeze({
    DISTRIBUTE: 'distribute',
    AGGREGATE: 'aggregate',
    CLUSTER: 'cluster',
    SEPARATE: 'separate',
    BALANCE: 'balance',
    MINIMIZEDIFF: 'minimizediff',
    GROUP_SORT: 'group_sort',
    STRICT_SEPARATE: 'strict_separate'
});

// Reglernes navne i opskriften (værdi → dansk navn). Korte, ét ord, så de
// passer ind i sætningen; forklaringen står under navnet i regelmenuen.
export const RULE_OPTIONS = Object.freeze([
    { value: RULE_TYPES.DISTRIBUTE, label: 'Fordel' },
    { value: RULE_TYPES.SEPARATE, label: 'Adskil' },
    { value: RULE_TYPES.MINIMIZEDIFF, label: 'Ensartede' },
    { value: RULE_TYPES.BALANCE, label: 'Balancér' },
    { value: RULE_TYPES.CLUSTER, label: 'Klyng' },
    { value: RULE_TYPES.GROUP_SORT, label: 'Saml' },
    { value: RULE_TYPES.AGGREGATE, label: 'Opdel' }
]);

// Forklaringen af hver regel — det ENESTE sted, teksten til læreren står.
// Vises under regelnavnet i opskriftens regelmenu (RecipeRules.vue). Hold dem
// konkrete og uden fagord.
export const RULE_DESCRIPTIONS = Object.freeze({
    [RULE_TYPES.DISTRIBUTE]: 'Spreder en egenskab jævnt ud — fx lige mange drenge og piger i hver gruppe.',
    [RULE_TYPES.SEPARATE]: 'Spreder elever med en valgt værdi, så højst én af dem er i hver gruppe.',
    [RULE_TYPES.MINIMIZEDIFF]: 'Gør medlemmerne i hver gruppe så ens som muligt (fx ens karakterniveau sammen).',
    [RULE_TYPES.BALANCE]: 'Gør gruppernes gennemsnit ens — fx samme karaktergennemsnit i hver gruppe.',
    [RULE_TYPES.CLUSTER]: 'Sørger for at elever med samme værdi ikke ender alene — mindst to sammen.',
    [RULE_TYPES.GROUP_SORT]: 'Forsøger blødt at samle elever med samme værdi i samme gruppe.',
    [RULE_TYPES.AGGREGATE]: 'Hver gruppe får kun elever med samme værdi — streng opdeling efter en egenskab.',
    [RULE_TYPES.STRICT_SEPARATE]: 'Adskil altid — bestemte elever må aldrig være i samme gruppe.'
});

/**
 * Hvor tungt vejer reglen — og er den overhovedet til forhandling?
 *
 * Læreren kunne se HVAD en regel gør (RULE_DESCRIPTIONS), men ikke hvad der
 * sker, når to regler vil hver sin vej. Motoren har faste, skjulte vægte
 * (scoring.WEIGHTS), og de afgør resultatet uden at nogen får det at vide.
 * Vægtene kan ikke sættes af læreren — men de kan siges højt.
 *
 * Tre niveauer, og de er ikke et skøn:
 *   Opdel        deler klassen i puljer FØR nogen anden regel bruges
 *                (solvers.solve_aggregate). Den er strukturel, ikke en vægt.
 *   Klyng/Adskil koster millioner pr. overtrædelse (2.000.000 og 1.000.000).
 *                De vinder i praksis over resten — men kan brydes.
 *   Resten       koster hundreder eller mindre og viger for de to ovenfor.
 *
 * De numeriske regler (Balancér, Ensartede) ganges med en afstand og en
 * varians, ikke med et antal brud, så deres tal kan ikke stilles op ved siden
 * af de andres. Derfor siger teksten "vejer lettere", ikke et rangnummer.
 */
export const RULE_WEIGHT_NOTES = Object.freeze({
    [RULE_TYPES.AGGREGATE]: 'Ligger altid øverst og deler klassen op først — de øvrige regler arbejder inde i hver del.',
    [RULE_TYPES.CLUSTER]: 'Vejer tungt: viger kun, hvis den ikke kan gå op.',
    [RULE_TYPES.SEPARATE]: 'Vejer tungt: viger kun, hvis den ikke kan gå op.',
    [RULE_TYPES.STRICT_SEPARATE]: 'Vejer tungest af alt — brydes kun, hvis intet andet er muligt.',
    [RULE_TYPES.DISTRIBUTE]: 'Et mål: viger for Opdel, Klyng og Adskil.',
    [RULE_TYPES.BALANCE]: 'Et mål: viger for Opdel, Klyng og Adskil.',
    [RULE_TYPES.MINIMIZEDIFF]: 'Et mål: viger for Opdel, Klyng og Adskil.',
    [RULE_TYPES.GROUP_SORT]: 'Et mål, og det letteste af dem — viger for alle de andre.'
});

/**
 * Regeltyper, hvor en valgt VÆRDI ikke betyder noget — værdifeltet skjules.
 *
 * Balancér og Ensartede regner på tal og har aldrig haft et værdifelt. De fire
 * andre HAVDE et, og det var en løgn: de arbejder alle på hele kolonnen, og
 * ingen af dem så nogensinde på `values`.
 *
 *   Opdel, Saml, Klyng og Fordel ser på alle værdier i kolonnen; ingen af
 *   dem filtrerer på en valgt værdi. Med den gamle Python-motor (til 3/11
 *   2026) var Fordel den værste: dens ene motor spredte kun den valgte
 *   værdi, den anden hele kolonnen, alt efter hvilke ANDRE regler læreren
 *   havde valgt. Appen sender `values` kun med Adskil og Adskil altid
 *   (VALUE_RULES i engineRun.js), og JS-motoren regner de fire på hele
 *   kolonnen — reglen gælder kolonnen.
 *
 * Skal én bestemt værdi behandles for sig, er det "Adskil", der gør det — den
 * er den eneste regel, hvor værdien har haft en virkning hele vejen igennem.
 */
export const RULES_WITHOUT_VALUES = Object.freeze([
    RULE_TYPES.BALANCE,
    RULE_TYPES.MINIMIZEDIFF,
    RULE_TYPES.DISTRIBUTE,
    RULE_TYPES.CLUSTER,
    RULE_TYPES.GROUP_SORT,
    RULE_TYPES.AGGREGATE
]);

// Regler, der IKKE kan vælges i matrix-runden.
// Opdel strider mod matrixen: matrixen spreder eleverne fra stamgrupperne,
// mens Opdel holder elever med samme værdi sammen. Matrixen har i forvejen en
// fast, automatisk fordeling på __MatrixSource__.
export const MATRIX_EXCLUDED_RULES = Object.freeze([
    RULE_TYPES.AGGREGATE
]);
