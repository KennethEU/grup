import { describe, it, expect } from 'vitest';
import { ghostRemovedMembers, isMemberGone, UNNAMED_STUDENT, pickDisplayColumn } from './students.js';

describe('ghostRemovedMembers (forslag W1)', () => {
    it('gør fjernede medlemmer til spøgelser med navn og rører resten', () => {
        const g1 = { name: 'G1', members: ['r1', 'r2'] };
        const g2 = { name: 'G2', members: ['r3'] };
        const { groups, changed } = ghostRemovedMembers([g1, g2], new Map([['r2', 'Bo Kjær']]));
        expect(changed).toBe(true);
        expect(groups[0].members).toEqual(['r1', { id: 'r2', name: 'Bo Kjær', isGhost: true, _ghost: true }]);
        expect(groups[1]).toBe(g2);
        expect(g1.members).toEqual(['r1', 'r2']);
    });
    it('intet at gøre giver de samme grupper tilbage', () => {
        const gs = [{ members: ['r1'] }];
        expect(ghostRemovedMembers(gs, new Map([['r9', 'X']]))).toEqual({ groups: gs, changed: false });
        expect(ghostRemovedMembers(null, new Map([['r1', 'X']]))).toEqual({ groups: null, changed: false });
    });
    it('et tomt navn giver "(uden navn)", og et spøgelse med navn røres ikke', () => {
        const ghost = { id: 'r1', name: 'Ida', isGhost: true };
        const { groups } = ghostRemovedMembers([{ members: [ghost, 'r2'] }], new Map([['r1', 'Ny'], ['r2', '']]));
        expect(groups[0].members[0]).toBe(ghost);
        expect(groups[0].members[1].name).toBe(UNNAMED_STUDENT);
    });
});

describe('isMemberGone (forslag W1)', () => {
    const data = [{ _rowId: 'r1', Navn: 'Anna' }];
    it('kun et spøgelses-objekt uden række er udmeldt', () => {
        expect(isMemberGone({ id: 'r9', name: 'Bo', isGhost: true }, data)).toBe(true);
        expect(isMemberGone({ id: 'r1', name: 'Anna', isGhost: true }, data)).toBe(false);
        expect(isMemberGone('r9', data)).toBe(false);
        expect(isMemberGone('r1', data)).toBe(false);
    });
});

describe('pickDisplayColumn (kritisk gennemgang 2.20)', () => {
    it('tager kolonnen, der hedder Navn, også når den ikke står først', () => {
        expect(pickDisplayColumn(['Nr.', 'Navn', 'Køn'], [{ 'Nr.': '1', Navn: 'Anna', Køn: 'K' }])).toBe('Navn');
        expect(pickDisplayColumn(['Klasse', 'Elev'], [{ Klasse: '2a', Elev: 'Bo' }])).toBe('Elev');
    });
    it('springer en kolonne med løbenumre over', () => {
        const rows = [{ '#': '1', Fornavn: 'Anna' }, { '#': '2', Fornavn: 'Bo' }];
        expect(pickDisplayColumn(['#', 'Fornavn'], rows)).toBe('Fornavn');
    });
    it('tager ellers den første', () => {
        expect(pickDisplayColumn(['Fornavn', 'Efternavn'], [{ Fornavn: 'Anna', Efternavn: 'Berg' }])).toBe('Fornavn');
        expect(pickDisplayColumn(['A', 'B'], [])).toBe('A');
    });
});
