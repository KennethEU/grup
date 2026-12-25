// ruleMarks.js: hvad blev opfyldt ved sidste kørsel?
//
// Motoren svarer med en linje pr. regel ({ rule, met: true | false | null },
// kontrakten 3.5) og med beskederne. Her bliver det til et lille mærke pr.
// regel i opskriften og "4 af 4 aftaler holdt" ved aftalerne.
//
// Ren omregning uden Vue og uden tilstand, så den kan prøves for sig
// (ruleMarks.test.js). Om mærkerne stadig hører til det, der står på skærmen,
// afgør engineRun.js (runStatusFor).

import { RULE_TYPES } from './ruleTypes.js';
import { valueKey } from './cells.js';
import { studentsKey } from '../../../motor/engine/message-key.js';

/**
 * Nøglen for én Gerne med én af: hovedpersonen (den første) og makkerne i
 * vilkårlig orden. Samme nøgle som motorens besked om aftalen.
 */
export const preferKey = (ids) => studentsKey({ agreement: 'prefer', students: ids });

/** Nøglen for én Undgå hinanden: eleverne i vilkårlig orden. */
export const avoidKey = (ids) => studentsKey({ students: ids });

/** Regler, motoren giver ét resultat pr. pulje med Opdel. */
const PER_POOL_TYPES = new Set([RULE_TYPES.SEPARATE, RULE_TYPES.STRICT_SEPARATE, RULE_TYPES.CLUSTER, RULE_TYPES.DISTRIBUTE]);

/**
 * Hvor mange Opdel-puljer har input'et? (Kombinationen af alle Opdel-kolonner.)
 * Værdierne sammenlignes som motoren gør (valueKey: mellemrum, tegnform og
 * store/små bogstaver tæller ikke), så "Klima" og "klima" er én pulje.
 */
export function poolCount(input) {
    const columns = (input?.rules || []).filter(r => r.type === RULE_TYPES.AGGREGATE).map(r => r.column);
    if (!columns.length) return 0;
    return new Set((input.students || []).map(s => columns.map(c => valueKey(s[c] ?? '')).join('\u0000'))).size;
}

/**
 * Hvor slemt er et "ikke opfyldt"? Rødt ('fix') kun for det, læreren skal
 * rette; 'best', når alle brud var uundgåelige (eller nok det bedste); ellers
 * 'open' (blå pil: en ny dannelse kan måske gøre det bedre). Fælles for
 * reglerne og aftalerne.
 */
function failureState(messages, severityOf, status) {
    if (messages.some(m => severityOf(m, status) === 'error')) return 'fix';
    const best = messages.length > 0 && messages.every(m => m.unavoidable === true || m.likelyBest === true);
    return best ? 'best' : 'open';
}

/** Halen på teksten, der siger det samme som mærkets farve. */
const STATE_TAIL = { best: ' (det bedst mulige)', fix: ' (skal rettes)', open: '' };

/**
 * Mærket for én regel.
 *   state 'met'        opfyldt
 *   state 'best'       ikke helt, men det bedst mulige (unavoidable/likelyBest)
 *   state 'open'       ikke opfyldt, men en ny dannelse kan måske gøre det bedre
 *   state 'fix'        ikke opfyldt, og det er noget, læreren skal rette (rød)
 *   state 'unmeasured' ikke målt (fx en talregel uden tal)
 * `label` er teksten til skærmlæseren og værktøjstippet.
 */
function markFor(rule, met, messages, pools, severityOf, status) {
    if (met === true) return { state: 'met', label: 'Opfyldt' };
    if (met !== false) return { state: 'unmeasured', label: 'Ikke målt' };
    const state = failureState(messages, severityOf, status);
    const failedPools = new Set(messages.filter(m => m.pool != null).map(m => m.pool)).size;
    if (pools > 1 && failedPools > 0 && PER_POOL_TYPES.has(rule?.type)) {
        return { state, label: `Opfyldt i ${Math.max(0, pools - failedPools)} af ${pools} puljer${STATE_TAIL[state]}`, pools: { met: pools - failedPools, total: pools } };
    }
    if (state === 'best') return { state, label: 'Ikke helt (det bedst mulige)' };
    if (state === 'fix') return { state, label: 'Ikke opfyldt (skal rettes)' };
    return { state, label: 'Ikke opfyldt' };
}

/**
 * Klassens aftaler målt på de grupper, svaret giver: de låste fra input og de
 * nye fra motoren. Hver aftale for sig:
 *   - Undgå hinanden er brudt, når to eller flere af dens elever står i samme gruppe
 *   - Gerne med én af er brudt, når hovedpersonen (første id) ikke står med
 *     nogen af sine makkere
 *   - Skal sammen er brudt, når dens elever står i hver sin gruppe
 * `lockedBreak`: mindst ét brud ligger i en låst gruppe, så en ny dannelse
 * ikke retter det.
 */
function judgeOnGroups(input, answer, judged) {
    const groupOf = new Map();
    const lockedIndexes = new Set();
    const groups = [...(input?.lockedGroups || []).map(g => g.members || []), ...answer.groups.map(g => g?.members || [])];
    (input?.lockedGroups || []).forEach((_, i) => lockedIndexes.add(i));
    groups.forEach((members, i) => members.forEach(id => groupOf.set(String(id), i)));
    const at = (id) => groupOf.get(String(id));

    let lockedBreak = false;
    const brokenAvoid = [];
    const brokenAvoidKeys = [];
    for (const ids of judged.avoid || []) {
        const seen = new Map();
        let clash = null;
        for (const id of ids) {
            const g = at(id);
            if (g === undefined) continue;
            if (seen.has(g)) { clash = g; break; }
            seen.set(g, id);
        }
        if (clash === null) continue;
        brokenAvoid.push(ids.filter(id => at(id) === clash));
        brokenAvoidKeys.push(avoidKey(ids));
        if (lockedIndexes.has(clash)) lockedBreak = true;
    }
    const brokenPrefer = [];
    for (const ids of judged.prefer || []) {
        const [main, ...partners] = ids;
        const g = at(main);
        if (g === undefined) continue;
        if (partners.some(id => at(id) === g)) continue;
        brokenPrefer.push(ids);
        // En låst gruppe får ingen nye elever: står hovedpersonen i en, eller
        // står alle makkerne i andre, kan en ny dannelse ikke samle dem.
        if (lockedIndexes.has(g) || partners.every(id => lockedIndexes.has(at(id)))) lockedBreak = true;
    }
    const brokenTogether = (judged.together || []).filter(ids => new Set(ids.map(at)).size > 1);
    if (brokenTogether.some(ids => ids.some(id => lockedIndexes.has(at(id))))) lockedBreak = true;
    return {
        total: (judged.avoid || []).length + (judged.prefer || []).length + (judged.together || []).length,
        brokenPrefer,
        brokenTogether,
        brokenAvoidKeys,
        brokenAvoid: [...brokenAvoid, ...brokenTogether, ...brokenPrefer],
        lockedBreak,
    };
}

/**
 * Svaret → mærker pr. regel i klassens liste og status for aftalerne.
 *
 * @param input       det input, motoren fik
 * @param answer      motorens svar ("ok" eller "stopped")
 * @param sources     for hver regel i input: dens plads i klassens liste
 * @param severityOf  engineAnswer.severityOf (rød/blå), sendt med for at
 *                    undgå en import-kreds
 * @param judged      klassens aftaler blandt de fremmødte (judgedAgreements i
 *                    engineInput.js). Med dem og svarets grupper måles
 *                    aftalerne på grupperne; uden dem ud fra beskederne
 * @returns {{ rules: Object<number, mark>, agreements: { total, broken, brokenPrefer, brokenTogether, brokenTogetherIds, brokenAvoidKeys, brokenPreferKeys, mark } }}
 */
export function ruleMarks(input, answer, sources, severityOf, judged = null) {
    const pools = poolCount(input);
    const messages = answer?.messages || [];
    const rules = {};
    for (const line of answer?.rules || []) {
        const at = sources?.[line.rule];
        if (!Number.isInteger(at)) continue;
        // Fordel i en pulje, hvor grupperne er så lige, som klassen tillader
        // (evenAsPossible, 250. gennemsyn), er ikke et brud i den pulje.
        const own = messages.filter(m => m.code === 'rule-not-met' && m.rule === line.rule && m.evenAsPossible !== true);
        rules[at] = markFor(input.rules[line.rule], line.met, own, pools, severityOf, answer.status);
        // Motoren får ikke de låste grupper at se. Står to "Leder" sammen i en
        // låst gruppe, var Adskil altså bare "Opfyldt" (gennemgang 22/12).
        if (line.met === true && (input.lockedGroups || []).length) rules[at].label = 'Opfyldt i de nye grupper';
    }
    // Aftalerne: Skal sammen brydes aldrig i et svar med grupper (så er det
    // "impossible"). Undgå hinanden giver én rule-not-met pr. brudt aftale og
    // pulje, med aftalens elever.
    // Tælles på de aftaler, motoren fik (to ens Undgå-aftaler er to aftaler,
    // selv om motoren kun sender én besked om dem).
    // Gerne med én af giver også én rule-not-met pr. brudt aftale, med
    // hovedpersonen og makkerne som elever.
    const results = messages.filter(m => m.code === 'rule-not-met' && !Number.isInteger(m.rule) && (m.students || []).length);
    const measured = judged && Array.isArray(answer?.groups) ? judgeOnGroups(input, answer, judged) : null;
    let total, brokenPrefer, brokenAvoid, lockedBreak = false, brokenTogether = [], brokenAvoidKeys;
    if (measured) {
        // Målt på grupperne, aftale for aftale (kritisk gennemgang 15/12, F8
        // og F13). Tre "Gerne med én af" med de samme tre elever er tre
        // aftaler med hver sin hovedperson, og en undgåelse i en låst gruppe
        // er brudt, selv om motoren aldrig fik den.
        ({ total, brokenPrefer, brokenAvoid, lockedBreak, brokenTogether, brokenAvoidKeys } = measured);
    } else {
        // Uden grupper (eller uden klassens aftaler): som før, ud fra beskederne.
        const together = input?.agreements?.together || [];
        const avoid = input?.agreements?.avoid || [];
        const prefer = input?.agreements?.prefer || [];
        const keyOf = (ids) => [...ids].map(String).sort().join(',');
        const brokenKeys = new Set(results.filter(m => m.agreement !== 'prefer').map(m => keyOf(m.students)));
        const brokenWishes = new Set(results.filter(m => m.agreement === 'prefer').map(m => studentsKey(m)));
        brokenPrefer = prefer.filter(ids => brokenWishes.has(preferKey(ids)));
        const brokenPairs = avoid.filter(ids => brokenKeys.has(keyOf(ids)));
        brokenAvoidKeys = brokenPairs.map(avoidKey);
        brokenAvoid = [...brokenPairs, ...brokenPrefer];
        total = together.length + avoid.length + prefer.length;
    }
    const broken = brokenAvoid.length;
    // Mærket som for en regel (se failureState). Et brud, en ny dannelse ikke
    // kan rette (en låst gruppe), er rødt: læreren skal selv gøre noget.
    const state = !broken ? 'met' : lockedBreak ? 'fix' : failureState(results, severityOf, answer.status);
    const label = !broken ? 'Alle aftaler holdt'
        : `${broken === 1 ? '1 aftale' : `${broken} aftaler`} brudt${STATE_TAIL[state]}`;
    return {
        rules,
        agreements: {
            total,
            broken,
            // Hvor mange af de brudte, der er Gerne med én af (så "Vis den
            // brudte" kan åbne den rigtige fane).
            brokenPrefer: brokenPrefer.length,
            // Og hvor mange der er Skal sammen (så den åbner "Skal sammen").
            // Uden grupper kan en Skal sammen ikke være brudt (så stoppede
            // motoren i stedet), og tallet er 0.
            brokenTogether: brokenTogether.length,
            // Eleverne i de brudte Skal sammen.
            brokenTogetherIds: [...new Set(brokenTogether.flat().map(String))],
            // De brudte Undgå hinanden, aftale for aftale (avoidKey). Med
            // elevernes id'er blev "Anna × Carl" også markeret, når det var
            // "Anna × Bo" og "Carl × Dan", der var brudt (622.).
            brokenAvoidKeys,
            // De brudte Gerne med én af, aftale for aftale (preferKey). Elevernes
            // id'er alene er ikke nok: tre venner, der ønsker hinanden, har tre
            // aftaler med de samme elever, og måske er kun den ene brudt (616.).
            brokenPreferKeys: brokenPrefer.map(preferKey),
            mark: { state, label },
        },
    };
}
