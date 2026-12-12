import { describe, it, expect } from 'vitest';
import { splitTopicList } from './topics.js';

// En indsat emneliste (forslag 306). Words punkt- og nummerlister kommer
// som "•<tab>Klima" og "1.<tab>Klima", når de kopieres som ren tekst.
describe('splitTopicList', () => {
    it('ét emne pr. linje, tomme linjer springes over', () => {
        expect(splitTopicList('Klima\r\nEnergi\n\nMigration\r')).toEqual(['Klima', 'Energi', 'Migration']);
    });

    it('en række fra Excel: tabulator skiller emnerne', () => {
        expect(splitTopicList('Klima\tEnergi\tMigration')).toEqual(['Klima', 'Energi', 'Migration']);
    });

    it('en punktliste fra Word: tegnet og tabulatoren fjernes', () => {
        expect(splitTopicList('•\tKlima\n•\tEnergi')).toEqual(['Klima', 'Energi']);
        expect(splitTopicList('\tKlima\r\n\tEnergi')).toEqual(['Klima', 'Energi']);
        expect(splitTopicList('·\tKlima\no\tUnderpunkt\n\tEnergi')).toEqual(['Klima', 'Underpunkt', 'Energi']);
    });

    it('en nummereret liste fra Word: nummeret og tabulatoren fjernes', () => {
        expect(splitTopicList('1.\tKlima\n2.\tEnergi\n10.\tMigration')).toEqual(['Klima', 'Energi', 'Migration']);
        expect(splitTopicList('a)\tKlima\nb)\tEnergi\niv.\tMigration')).toEqual(['Klima', 'Energi', 'Migration']);
    });

    it('et punkttegn med mellemrum fjernes, men ikke et tal med mellemrum', () => {
        expect(splitTopicList('• Energi\n- Migration\n2. verdenskrig\n1920 Genforeningen'))
            .toEqual(['Energi', 'Migration', '2. verdenskrig', '1920 Genforeningen']);
    });

    it('en linje med kun et listetegn er intet emne', () => {
        expect(splitTopicList('•\t\nKlima\n•\n-')).toEqual(['Klima']);
    });

    it('tom eller manglende tekst giver ingen emner', () => {
        expect(splitTopicList('')).toEqual([]);
        expect(splitTopicList(undefined)).toEqual([]);
    });
});
