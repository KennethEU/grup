import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize, goToMatrix, clickGenerate } from './helpers';

// 574. gennemsyn (lærertur 22/12 2026): to fra Gruppe 1 er meldt væk på
// kortet, og en helt ny elev er skrevet ind i elevlisten. Alle tre tilføjes på
// én gang. Den nye stod først i vinduet og tog en plads i Gruppe 1 (den
// mindste), og så kom de to tilbage oveni: 5 elever i Gruppe 1, mens Gruppe 2
// manglede en. Nu sættes de, der har en gruppe, ind først.
const CSV = 'Navn\n' + Array.from({ length: 16 }, (_, i) => `Elev ${i + 1}`).join('\n');

const homes = (page: Page) => page.evaluate(() => {
    const s = (window as any).appDebug.state;
    const id = (m: any) => String(typeof m === 'object' ? m.id : m);
    return s.storedStandardGroups.map((g: any) => g.members.map(id)
        .map((i: string) => s.currentClass.data.find((r: any) => String(r._rowId) === i).Navn)) as string[][];
});

for (const view of ['stamgrupperne', 'matrixen']) {
    test(`en ny elev tager ikke pladsen fra dem, der kommer tilbage (${view})`, async ({ page }) => {
        await createClass(page, 'Egen plads', CSV);
        await goToGroups(page);
        await setGroupSize(page, 4);
        await generateGroups(page);
        const before = await homes(page);
        expect(before.map(g => g.length)).toEqual([4, 4, 4, 4]);

        // To væk fra Gruppe 1 og én fra Gruppe 2.
        const back = [before[0][0], before[0][1]];
        for (const name of [...back, before[1][0]]) {
            await page.locator('.group-card li', { hasText: new RegExp(`^\\s*${name}(?!\\d)`) }).first().click();
            await page.getByRole('button', { name: 'Meld fraværende' }).click();
            await expect(page.locator('.group-card li', { hasText: new RegExp(`^\\s*${name}(?!\\d)`) })).toHaveCount(0);
        }
        await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
        await page.locator('#add-row-btn').click();
        await page.keyboard.type('Nye Selma');
        await page.keyboard.press('Tab');
        await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
        if (view === 'matrixen') {
            // Selma er væk, mens matrixen dannes, og står derfor ingen steder.
            await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
            await page.getByRole('checkbox', { name: 'Nye Selma er til stede', exact: true }).uncheck();
            await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
            await goToMatrix(page);
            await clickGenerate(page);
        }

        await page.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
        for (const name of ['Nye Selma', ...back]) {
            await page.locator('.student-item', { hasText: new RegExp(`^\\s*${name}(?!\\d)`) }).locator('input').check();
        }
        await page.locator('.btn-confirm').click();
        await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toBeVisible();

        // De to er hjemme i Gruppe 1, og Selma fik den ledige plads i Gruppe 2.
        const after = await homes(page);
        expect([...after[0]].sort()).toEqual([...before[0]].sort());
        expect(after[1]).toContain('Nye Selma');
        expect(after.map(g => g.length)).toEqual([4, 4, 4, 4]);
    });
}
