// agreementLoss.js: hvilke af klassens aftaler er IKKE i backuppen?
//
// "Overskriv mine" lægger backuppens aftaler i stedet for klassens. En aftale,
// læreren har lavet efter backuppen, er derfor væk bagefter, og aftaler tager
// længst tid at lave igen (606. gennemsyn). Bruges af backup.js, som
// lostStudentNames gør det for elever. Rene funktioner uden lager.

import { ROW_ID } from './students.js';
import { mergeTogether } from './together.js';
import { keepShaped, isSeparationShape } from './classShape.js';

const text = v => String(v ?? '').trim();

/** Slå en elev i en aftale op: på _rowId, ellers på navnet (gamle klasser). -1, når eleven ikke findes. */
function rowFinder(rows, idColumn) {
    const byId = new Map();
    const byName = new Map();
    rows.forEach((row, i) => {
        const id = text(row[ROW_ID]);
        const name = idColumn ? text(row[idColumn]) : '';
        if (id && !byId.has(id)) byId.set(id, i);
        if (name && !byName.has(name)) byName.set(name, i);
    });
    return ref => byId.get(text(ref)) ?? byName.get(text(ref)) ?? -1;
}

const lists = cls => ['separations', 'togetherGroups', 'preferGroups']
    .map(key => keepShaped(cls?.[key], isSeparationShape).kept);

/**
 * Tæl de af klassens aftaler, som backuppen ikke dækker.
 *
 * Eleverne sammenlignes gennem `pairs`, ikke på rå id'er: en klasse, der er
 * oprettet på ny fra samme liste, har nye _rowId'er. Hver slags har sin egen
 * lighed:
 *  - Undgå hinanden: hvert par undgår også hinanden i backuppen
 *  - Skal sammen: eleverne holdes sammen, evt. gennem flere aftaler
 *  - Gerne med én af: samme hovedperson (den første) og samme makkere
 * En aftale, der kun har én elev tilbage i klassen, gør intet og tælles ikke.
 *
 * @param {{ rows: Object[], idColumn: string } & Object} local   klassen her
 * @param {{ rows: Object[], idColumn: string } & Object} backup  klassen i filen
 * @param {Map<Object, number>} pairs  elev i klassen → elevens plads i backup.rows
 * @returns {number}
 */
export function countLostAgreements(local, backup, pairs) {
    const findLocal = rowFinder(local.rows, local.idColumn);
    const findBackup = rowFinder(backup.rows, backup.idColumn);

    // Ét fælles navn pr. elev, som de to udgaver kan sammenlignes på.
    const backupToken = ref => {
        const i = findBackup(ref);
        return i >= 0 ? `b${i}` : `?${text(ref)}`;
    };
    const localToken = ref => {
        const i = findLocal(ref);
        // Slettet her siden backuppen: eleven kan stadig stå i filen.
        if (i < 0) return backupToken(ref);
        const row = local.rows[i];
        return pairs.has(row) ? `b${pairs.get(row)}` : `l${i}`;
    };
    const isHere = ref => findLocal(ref) >= 0;
    const inBackup = list => list.map(a => [...new Set(a.ids.map(backupToken))]);

    const [separations, together, prefer] = lists(local);
    const [backupSeparations, backupTogether, backupPrefer] = lists(backup).map(inBackup);
    const within = (sets, tokens) => sets.some(set => tokens.every(t => set.includes(t)));
    const preferKey = tokens => `${tokens[0]}|${tokens.slice(1).sort().join(',')}`;

    // Kun de elever, der står i klassen, og hver elev én gang.
    const here = agreement => [...new Set(agreement.ids.filter(isHere).map(localToken))];

    let lost = 0;
    for (const a of separations) {
        const t = here(a);
        const covered = t.every((x, i) => t.slice(i + 1).every(y => within(backupSeparations, [x, y])));
        if (!covered) lost++;
    }
    const components = mergeTogether(backupTogether.map(ids => ({ ids })));
    for (const a of together) {
        const t = here(a);
        if (t.length > 1 && !within(components, t)) lost++;
    }
    const preferKeys = new Set(backupPrefer.map(preferKey));
    for (const a of prefer) {
        if (!isHere(a.ids[0]) || here(a).length < 2) continue;
        if (!preferKeys.has(preferKey([...new Set(a.ids.map(localToken))]))) lost++;
    }
    return lost;
}
