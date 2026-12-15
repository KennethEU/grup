// ruleTypes.js: regeltyperne og deres navne og forklaringer.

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

// Forklaringen af hver regel. Det eneste sted, teksten til læreren står.
// Vises under regelnavnet i opskriftens regelmenu (RecipeRules.vue). Hold dem
// konkrete og uden fagord.
export const RULE_DESCRIPTIONS = Object.freeze({
    [RULE_TYPES.DISTRIBUTE]: 'Spreder en egenskab så jævnt som muligt ud over grupperne, fx drenge og piger.',
    [RULE_TYPES.SEPARATE]: 'Spreder elever med en valgt værdi, så højst én af dem er i hver gruppe.',
    [RULE_TYPES.MINIMIZEDIFF]: 'Gør medlemmerne i hver gruppe så ens som muligt (fx ens karakterniveau sammen).',
    [RULE_TYPES.BALANCE]: 'Gør gruppernes gennemsnit ens, fx samme karaktergennemsnit i hver gruppe.',
    [RULE_TYPES.CLUSTER]: 'Sørger for at elever med samme værdi ikke ender alene, men mindst to sammen.',
    [RULE_TYPES.GROUP_SORT]: 'Forsøger blødt at samle elever med samme værdi i samme gruppe.',
    [RULE_TYPES.AGGREGATE]: 'Hver gruppe får kun elever med samme værdi. Det er en streng opdeling efter en egenskab.',
    [RULE_TYPES.STRICT_SEPARATE]: 'Adskil altid: bestemte elever må aldrig være i samme gruppe.'
});

/**
 * Hvor tungt vejer reglen, og er den overhovedet til forhandling?
 *
 * RULE_DESCRIPTIONS siger, hvad en regel gør. Noterne her siger, hvad der
 * sker, når to regler vil hver sin vej. Læreren kan ikke ændre rangordenen,
 * men den kan siges højt. Den følger motorens trin (levelPlan i
 * motor/engine/rules.js):
 *   Opdel          deler klassen i puljer, før nogen anden regel bruges.
 *                  Den er strukturel, ikke en vægt.
 *   Adskil altid   det tungeste trin.
 *   Klyng/Adskil   tunge trin, der vinder over målene, men kan brydes.
 *   Målene og Saml viger for de tunge. Saml er det letteste.
 */
export const RULE_WEIGHT_NOTES = Object.freeze({
    [RULE_TYPES.AGGREGATE]: 'Ligger altid øverst og deler klassen op først. De øvrige regler arbejder inde i hver del.',
    [RULE_TYPES.CLUSTER]: 'Vejer tungt: viger kun, hvis den ikke kan gå op.',
    [RULE_TYPES.SEPARATE]: 'Vejer tungt: viger kun, hvis den ikke kan gå op.',
    [RULE_TYPES.STRICT_SEPARATE]: 'Vejer tungest af alt og brydes kun, hvis intet andet er muligt.',
    [RULE_TYPES.DISTRIBUTE]: 'Et mål: viger for Opdel, Klyng og Adskil.',
    [RULE_TYPES.BALANCE]: 'Et mål: viger for Opdel, Klyng og Adskil.',
    [RULE_TYPES.MINIMIZEDIFF]: 'Et mål: viger for Opdel, Klyng og Adskil.',
    [RULE_TYPES.GROUP_SORT]: 'Et mål, og det letteste af dem. Det viger for alle de andre.'
});

/**
 * Regeltyper, hvor en valgt værdi ikke betyder noget, så værdifeltet skjules.
 *
 * Balancér og Ensartede regner på tal. Opdel, Saml, Klyng og Fordel ser på
 * alle værdier i kolonnen og filtrerer ikke på en valgt værdi. Appen sender
 * `values` kun med Adskil og Adskil altid (VALUE_RULES i engineInput.js).
 * Skal én bestemt værdi behandles for sig, er det "Adskil", der gør det.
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
