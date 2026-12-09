import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize, goToMatrix, clickGenerate, openRecipe, closeRecipe } from './helpers';

// Forslag 255 (Kenneth 8/12 2026): fravær må ikke give færre matrixgrupper.
// 28 elever i 7 stamgrupper på 4 giver 4 matrixgrupper på 7. Før gav én
// fraværende 3 grupper på 9 og rådet "dan dem fx igen med et andet antal
// grupper", hvilket er forkert på selve matrixdagen. Nu tæller de fraværende
// med i stamgruppens fulde størrelse, ad begge veje til fravær.

const CSV = 'Navn\n' + Array.from({ length: 28 }, (_, i) => `Elev ${i + 1}`).join('\n');
const matrixCards = (page: Page) => page.locator('#matrix-display .group-card:not(.group-list-leave-active)');

async function homeGroupsOfFour(page: Page) {
    await createClass(page, 'Matrix fravær', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
}

// Navnet på første elev i første stamgruppe, og stamgruppens elev-id'er.
async function firstOfGroupOne(page: Page) {
    return page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const ids = s.storedStandardGroups[0].members.map(id);
        const row = s.currentClass.data.find((r: any) => String(r._rowId) === ids[0]);
        return { name: row.Navn as string, ids: ids as string[] };
    });
}

async function expectFourWithAbsenceNote(page: Page) {
    await goToMatrix(page);
    await clickGenerate(page);
    await expect(matrixCards(page)).toHaveCount(4, { timeout: 90000 });
    // Advarslerne står i opskriften (ligesom den gamle besked om "kun 3 elever").
    const dialog = await openRecipe(page);
    await expect(dialog.getByText(/Der er fravær i stamgruppen "Gruppe 1", så i dag får 1 matrixgruppe ingen fra "Gruppe 1"/)).toBeVisible();
    await expect(dialog.getByText('4 matrixgrupper', { exact: false }).first()).toBeVisible();
    await expect(dialog.getByText('dan dem fx igen med et andet antal grupper')).toHaveCount(0);
    await closeRecipe(page);
}

test('fravær med fluebenet i elevlisten giver stadig 4 matrixgrupper', async ({ page }) => {
    await homeGroupsOfFour(page);
    const { name } = await firstOfGroupOne(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.getByRole('checkbox', { name: `${name} er til stede`, exact: true }).uncheck();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await expectFourWithAbsenceNote(page);
});

test('fravær med papirkurven: stamgruppen husker eleven, og efternøleren lander dér, hvor stamgruppen mangler', async ({ page }) => {
    await homeGroupsOfFour(page);
    const { name, ids } = await firstOfGroupOne(page);

    // Papirkurven uden mus (samme vej gennem excludeMember som et slip på kurven).
    await page.locator('.group-card li', { hasText: new RegExp(`^\\s*${name}\\b(?!\\d)`) }).first().click();
    await page.getByRole('button', { name: 'Meld fraværende' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.storedStandardGroups[0].members.length)).toBe(3);

    // Hukommelsen overlever en genindlæsning.
    await page.reload();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug?.state?.storedStandardGroups?.[0]?.absentIds ?? null))
        .toEqual([ids[0]]);
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();

    await expectFourWithAbsenceNote(page);

    // Gør en ANDEN matrixgruppe (med en fra Gruppe 1) til den mindste: to af
    // dens elever, ikke fra Gruppe 1, meldes fraværende. Uden elevens
    // stamgruppe ville efternøleren lande i den mindste gruppe og give den to
    // fra Gruppe 1. Kilden vejer tungere end størrelsen (placement.js).
    const twoOthers = await page.evaluate((home) => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const g = s.storedMatrixGroups.find((x: any) => x.members.map(id).some((m: string) => home.includes(m)));
        const others = g.members.map(id).filter((m: string) => !home.includes(m)).slice(0, 2);
        return others.map((o: string) => s.currentClass.data.find((r: any) => String(r._rowId) === o).Navn);
    }, ids);
    for (const other of twoOthers) {
        await page.locator('#matrix-display .group-card li', { hasText: new RegExp(`^\\s*${other}(?!\\d)`) }).first().click();
        await page.getByRole('button', { name: 'Meld fraværende' }).click();
        await expect(page.locator('#matrix-display .group-card li', { hasText: new RegExp(`^\\s*${other}(?!\\d)`) })).toHaveCount(0);
    }
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.storedMatrixGroups
        .map((g: any) => g.members.length).sort().join(','))).toBe('5,6,7,7');

    // Eleven kommer: efternøler-vinduet i matrix-visningen.
    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    await page.getByRole('checkbox', { name: `${name} fraværende`, exact: true }).check();
    await page.locator('.btn-confirm').click();

    // Hver matrixgruppe har nu præcis én fra Gruppe 1.
    await expect.poll(() => page.evaluate((home) => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        return s.storedMatrixGroups.map((g: any) => g.members.map(id).filter((x: string) => home.includes(x)).length).join(',');
    }, ids)).toBe('1,1,1,1');
});
