import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, openRecipe, setGroupSize } from './helpers';

// 519. gennemsyn (19/12 2026): Saml på tekst (ingen rangering). Anna (Lav) og
// Emil (Middel) skal sammen, så deres gruppe blandes i enhver deling. Før sagde
// noten efter kørslen kun "nok det bedste" eller "Prøv at danne igen". Nu
// nævner den parret, og advarslen om aftalen står ikke ved siden af.
// Fire Lav, én Middel og tre uden niveau i to grupper på 4: den anden gruppe
// (én Lav og tre uden niveau) er ren, så parret er den eneste grund.
const CSV =
    'Navn\tNiveau\n' +
    'Anna\tLav\nBo\tLav\nCarl\tLav\nDorte\tLav\n' +
    'Emil\tMiddel\nFrida\t\nGustav\t\nHanne\t';

async function setup(page: Page) {
    await createClass(page, 'Saml sammen', CSV);
    await goToGroups(page);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.rules = [{ type: 'group_sort', column: 'Niveau', value: '' }];
        cls.togetherGroups = [{ ids: [id('Anna'), id('Emil')], timestamp: 1 }];
    });
    await setGroupSize(page, 4);
}

test('Saml på tekst: noten nævner parret, og advarslen før står ikke ved siden af', async ({ page }) => {
    // Står advarslen og noten nogensinde i stakken på samme tid? En
    // MutationObserver tæller det ved hver ændring af siden, også i det
    // øjeblik prøvekørslens note afløser advarslen.
    await page.addInitScript(() => {
        (window as any).bothShown = 0;
        new MutationObserver(() => {
            const texts = [...document.querySelectorAll('.gh-hint')].map(e => e.textContent || '');
            if (texts.some(t => t.includes('de har forskellige værdier'))
                && texts.some(t => t.includes('Det kommer af et par, der skal være sammen'))) (window as any).bothShown++;
        }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await setup(page);
    await openRecipe(page);
    // Før dannelsen: advarslen om aftalen, eller prøvekørslens note, der
    // nævner parret. Aldrig begge.
    const warning = page.locator('.gh-hint').filter({ hasText: 'de har forskellige værdier' });
    const note = page.locator('.gh-hint').filter({ hasText: 'Det kommer af et par, der skal være sammen' });
    // Tælles i ÉN måling. To count() efter hinanden kunne tælle advarslen, før
    // prøvekørslens note nåede frem, og noten bagefter, så summen blev 2, selv
    // om de aldrig stod samtidig (flaky i Firefox under parallel kørsel, 556.
    // gennemsyn). "Aldrig begge" bevises af bothShown herunder.
    await expect(warning.or(note)).toHaveCount(1);
    await generateGroups(page);
    await expect(note).toHaveCount(1);
    if (process.env.SHOT) { await openRecipe(page); await page.waitForTimeout(1500); await page.screenshot({ path: process.env.SHOT }); }
    await expect(note).toContainText('Saml på "Niveau" er ikke helt opfyldt');
    await expect(note).toContainText('men har hver sin værdi (Anna, Emil)');
    await expect(warning).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).bothShown)).toBe(0);
});

// Noten om Saml må kun tie advarslen om Saml. Har opskriften også Ensartede
// på en anden kolonne, bliver advarslen om Ensartede på samme par stående
// (rådgiverens fund ved 519.: nøglen har regelnummeret).
// Snit 6,5 og 4,5 med 5,5 og 5,5 er ensartet nok, så Ensartede har ingen egen
// note. Decimaltal, for på små hele tal er 6 og 4 mere end ét trin fra hinanden,
// og så nævner motorens note parret (584., testen herunder).
test('Saml-noten skjuler ikke advarslen om Ensartede på samme par', async ({ page }) => {
    const csv = 'Navn\tNiveau\tSnit\n' +
        'Anna\tLav\t6,5\nBo\tLav\t5,5\nCarl\tLav\t5,5\nDorte\tLav\t5,5\n' +
        'Emil\tMiddel\t4,5\nFrida\t\t5,5\nGustav\t\t5,5\nHanne\t\t5,5';
    await createClass(page, 'Saml og Ensartede', csv);
    await goToGroups(page);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.rules = [
            { type: 'group_sort', column: 'Niveau', value: '' },
            { type: 'minimizediff', column: 'Snit', value: '' },
        ];
        cls.togetherGroups = [{ ids: [id('Anna'), id('Emil')], timestamp: 1 }];
    });
    await setGroupSize(page, 4);
    await openRecipe(page);
    await generateGroups(page);
    const note = page.locator('.gh-hint').filter({ hasText: 'men har hver sin værdi (Anna, Emil)' });
    await expect(note).toHaveCount(1);
    const warning = page.locator('.gh-hint').filter({ hasText: 'de har forskellige værdier' });
    await expect(warning).toContainText('Ensartede på "Snit"');
    await expect(warning).not.toContainText('Saml på "Niveau"');
});

// Små hele tal er trin (584., Kenneths ja 22/12 2026). Snit 6 og 4 er to trin
// fra hinanden, så parret gør altid Ensartede rød. Det siger motorens egen note
// efter dannelsen, og advarslen fra før om det samme står der ikke ved siden af.
test('Ensartede på små hele tal: noten nævner parret, og advarslen står der ikke to gange', async ({ page }) => {
    const csv = 'Navn\tSnit\nAnna\t6\nBo\t5\nCarl\t5\nDorte\t5\nEmil\t4\nFrida\t5\nGustav\t5\nHanne\t5';
    await createClass(page, 'Ensartede på trin', csv);
    await goToGroups(page);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (name: string) => cls.data.find((s: any) => s.Navn === name)._rowId;
        cls.rules = [{ type: 'minimizediff', column: 'Snit', value: '' }];
        cls.togetherGroups = [{ ids: [id('Anna'), id('Emil')], timestamp: 1 }];
    });
    await setGroupSize(page, 4);
    await openRecipe(page);
    await generateGroups(page);
    const note = page.locator('.gh-hint').filter({ hasText: 'men er mere end 1 fra hinanden (Anna, Emil)' });
    await expect(note).toContainText('Ensartede på "Snit": i 1 gruppe er nogen mere end 1 fra hinanden');
    await expect(note).toHaveCount(1);
    await expect(page.locator('.gh-hint').filter({ hasText: 'skal sammen, men er mere end 1 fra hinanden' })).toHaveCount(0);
});
