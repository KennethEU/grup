import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize, goToMatrix, openRecipe } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// "Gerne med én af": læreren markerer en elev og de mulige makkere, vælger
// hovedpersonen i et lille vindue, og aftalen står i Aftaler under sin egen
// fane. Den gemmes (også efter genindlæsning), sendes til motoren med
// hovedpersonen først, og ved dannelsen kommer hovedpersonen i gruppe med
// mindst én af makkerne. Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CSV =
    'Navn\tKøn\n' +
    'Anna\tK\nBo\tM\nCarl\tM\nDorte\tK\n' +
    'Emil\tM\nFrida\tK\nGustav\tM\nHanne\tK';

async function select(page: Page, names: string[]) {
    for (const n of names) {
        await page.locator('tr').filter({ hasText: n })
            .locator('.cell-checkbox input').first().check();
    }
}

async function makePrefer(page: Page, main: string, names: string[]) {
    await select(page, names);
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: /Gerne med én af/ }).click();
    const choice = page.getByRole('dialog', { name: 'Gerne med én af' });
    await expect(choice).toBeVisible();
    // Knappen er slukket, til en hovedperson er valgt.
    await expect(choice.getByRole('button', { name: 'Lav aftalen' })).toBeDisabled();
    await choice.getByRole('radio', { name: main }).check();
    await choice.getByRole('button', { name: 'Lav aftalen' }).click();
}

const appState = (page: Page) => page.evaluate(() => (window as any).appDebug.state.currentClass.preferGroups);

test('Gerne med én af: vælg hovedperson, se aftalen, og den overlever en genindlæsning', async ({ page }) => {
    await createClass(page, 'Gerne med en af', CSV);
    await makePrefer(page, 'Carl', ['Anna', 'Bo', 'Carl']);

    // Aftaler åbner på den nye fane med aftalen: Carl først og med fed.
    const dialog = page.getByRole('dialog', { name: 'Aftaler', exact: true });
    await expect(dialog.getByRole('tab', { name: /Gerne med én af/ })).toHaveAttribute('aria-selected', 'true');
    const row = dialog.locator('.avoid-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Carl gerne med én af Anna eller Bo');
    await expect(row.locator('.name--main')).toHaveText('Carl');

    // Gemt med hovedpersonen først.
    const stored = await appState(page);
    expect(stored).toHaveLength(1);
    const ids: string[] = stored[0].ids;
    const names = await page.evaluate((list) => list.map((id: string) =>
        (window as any).appDebug.state.currentClass.data.find((r: any) => r._rowId === id)?.Navn), ids);
    expect(names).toEqual(['Carl', 'Anna', 'Bo']);

    // Samme aftale igen: ikke en dublet.
    await page.locator('.avoid-modal-close').click();
    await makePrefer(page, 'Carl', ['Anna', 'Bo', 'Carl']);
    await expect(page.getByText('Denne Gerne med én af-aftale findes allerede.')).toBeVisible();
    expect(await appState(page)).toHaveLength(1);

    // Tælleren på Aftaler-knappen tæller den med.
    await expect(page.locator('#together-list-btn .avoid-badge')).toHaveText('1');

    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.classStore !== undefined, null, { timeout: 30000 });
    await page.locator('#together-list-btn').click();
    await dialog.getByRole('tab', { name: /Gerne med én af/ }).click();
    await expect(dialog.locator('.avoid-row')).toContainText('Carl gerne med én af Anna eller Bo');
});

test('Gerne med én af afvises, når hovedpersonen skal undgå en af makkerne', async ({ page }) => {
    await createClass(page, 'Gerne og undgaa', CSV);
    await select(page, ['Anna', 'Bo']);
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: /Undgå hinanden/ }).click();
    await page.locator('.avoid-modal-close').click();

    await makePrefer(page, 'Anna', ['Anna', 'Bo', 'Carl']);
    await expect(page.getByText(/Gerne med én af blev ikke gemt: Anna har en Undgå hinanden-aftale med Bo/)).toBeVisible();
    expect(await appState(page) ?? []).toHaveLength(0);
});

test('Dan grupper: hovedpersonen står med mindst én af makkerne, og motoren fik aftalen', async ({ page }) => {
    await createClass(page, 'Gerne og dannelse', CSV);
    await makePrefer(page, 'Hanne', ['Anna', 'Emil', 'Hanne']);
    await page.locator('.avoid-modal-close').click();

    await goToGroups(page);
    await setGroupSize(page, 2);
    await generateGroups(page);

    const input = await page.evaluate(() => (window as any).appDebug.engineInput);
    const idOf = (name: string) => page.evaluate((n) =>
        (window as any).appDebug.state.currentClass.data.find((r: any) => r.Navn === n)._rowId, name);
    expect(input.agreements.prefer).toEqual([[await idOf('Hanne'), await idOf('Anna'), await idOf('Emil')]]);

    const card = page.locator('.group-card:not(.group-list-leave-active)').filter({ hasText: 'Hanne' });
    await expect(card).toHaveCount(1);
    const text = await card.innerText();
    expect(/Anna|Emil/.test(text)).toBe(true);
});

test('Gerne med én af står først: i Lav aftale, blandt fanerne, og fokus starter dér', async ({ page }) => {
    await createClass(page, 'Gerne foerst', CSV);
    await select(page, ['Anna', 'Bo']);
    await page.locator('#create-agreement-btn').click();
    const items = page.locator('.agreement-menu [role="menuitem"]');
    await expect(items.first()).toContainText('Gerne med én af');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await page.locator('#together-list-btn').click();
    const tabs = page.getByRole('dialog', { name: 'Aftaler', exact: true }).getByRole('tab');
    await expect(tabs.first()).toContainText('Gerne med én af');
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
});

test('Matrix: aftalen sendes med, står i opskriften, og blandingen holder', async ({ page }) => {
    await createClass(page, 'Gerne i matrix', CSV);
    await makePrefer(page, 'Hanne', ['Anna', 'Emil', 'Bo', 'Hanne']);
    await page.locator('.avoid-modal-close').click();

    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    await goToMatrix(page);

    // Matrix-opskriften nævner aftalen.
    const dialog = await openRecipe(page);
    await expect(dialog.getByRole('button', { name: '1 aftale om Gerne med én af' })).toBeVisible();
    await generateGroups(page);
    await page.waitForFunction(() => (window as any).appDebug.state.storedMatrixGroups?.length > 0, null, { timeout: 90000 });

    const ids = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const id = (n: string) => st.currentClass.data.find((r: any) => r.Navn === n)._rowId;
        const memberId = (m: any) => (typeof m === 'object' ? m.id : m);
        return {
            main: id('Hanne'), partners: ['Anna', 'Emil', 'Bo'].map(id),
            input: (window as any).appDebug.engineInput,
            home: (st.storedStandardGroups || []).map((g: any) => g.members.map(memberId)),
        };
    });
    expect(ids.input.view).toBe('matrix');
    // Hovedpersonen først; makkerne i elevlistens rækkefølge.
    expect(ids.input.agreements.prefer).toHaveLength(1);
    expect(ids.input.agreements.prefer[0][0]).toBe(ids.main);
    expect([...ids.input.agreements.prefer[0].slice(1)].sort()).toEqual([...ids.partners].sort());

    // Hver matrixgruppe har højst én fra hver stamgruppe.
    const homeOf = (id: string) => ids.home.findIndex((g: string[]) => g.includes(id));
    const matrix = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const memberId = (m: any) => (typeof m === 'object' ? m.id : m);
        return (st.storedMatrixGroups || []).map((g: any) => g.members.map(memberId));
    });
    expect(matrix.length).toBe(4);
    for (const g of matrix) {
        const homes = g.map(homeOf);
        expect(new Set(homes).size).toBe(homes.length);
    }
    // Står en makker i en anden stamgruppe end Hanne, kommer Hanne med en af dem.
    const mine = matrix.find((g: string[]) => g.includes(ids.main));
    const elsewhere = ids.partners.filter((p: string) => homeOf(p) !== homeOf(ids.main));
    if (elsewhere.length) expect(elsewhere.some((p: string) => mine.includes(p))).toBe(true);
});

// Kritisk gennemgang 15/12 (F8): tre ønsker med de samme tre elever og hver
// sin hovedperson. Med fire elever i par kan præcis to af dem holde, så
// opskriften skal sige "1 brudt", ikke "3 brudt".
test('tre ønsker med de samme tre elever: opskriften tæller ét brud', async ({ page }) => {
    // Motoren leder hele sin tid efter en løsning, der ikke findes.
    test.setTimeout(120000);
    const four = 'Navn\tKøn\nAnna\tK\nBo\tM\nCarl\tM\nDorte\tK';
    await createClass(page, 'Tre onsker', four);
    for (const main of ['Anna', 'Bo', 'Carl']) {
        await makePrefer(page, main, ['Anna', 'Bo', 'Carl']);
        await page.locator('.avoid-modal-close').click();
        // Fjern markeringen igen (kun markeringsfeltet, ikke fremmøde)
        for (const n of ['Anna', 'Bo', 'Carl']) {
            await page.locator('tr').filter({ hasText: n }).locator('.cell-checkbox input').first().uncheck();
        }
    }
    expect(await appState(page)).toHaveLength(3);

    await goToGroups(page);
    await setGroupSize(page, 2);
    await generateGroups(page);
    const dialog = await openRecipe(page);
    await expect(dialog.locator('.recipe__agreed')).toContainText('1 brudt');
    const show = dialog.getByRole('button', { name: 'Vis den brudte' });
    await expect(show).toBeVisible();

    // Kun den brudte af de tre markeres, selv om alle tre har de samme elever
    // (616.): den, der er sat sammen med Dorte.
    const card = page.locator('.group-card:not(.group-list-leave-active)').filter({ hasText: 'Dorte' });
    const alone = (await card.innerText()).match(/Anna|Bo|Carl/)![0];
    await show.click();
    const agreements = page.getByRole('dialog', { name: 'Aftaler', exact: true });
    await expect(agreements.locator('.avoid-row')).toHaveCount(3);
    await expect(agreements.locator('.avoid-row--highlight')).toHaveCount(1);
    await expect(agreements.locator('.avoid-row--highlight .name--main')).toHaveText(alone);
});

// 616.: tre venner, som Adskil altid skiller. Alle tre ønsker er brudt, og hver
// af dem nævnes. En fraværende makker må ikke skjule markeringen i Aftaler.
test('tre brudte ønsker med de samme elever nævnes alle, også med en fraværende makker', async ({ page }) => {
    test.setTimeout(120000);
    await createClass(page, 'Tre brudte', CSV);
    await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (n: string) => cls.data.find((r: any) => r.Navn === n)._rowId;
        const [bo, carl, emil, gustav] = ['Bo', 'Carl', 'Emil', 'Gustav'].map(id);
        cls.data.find((r: any) => r.Navn === 'Gustav')._excluded = true;
        cls.preferGroups = [[bo, carl, emil, gustav], [carl, bo, emil], [emil, bo, carl]].map(ids => ({ ids }));
        cls.rules = [{ type: 'strict_separate', column: 'Køn', values: ['M'] }];
    });
    await goToGroups(page);
    await setGroupSize(page, 2);
    await generateGroups(page);
    const dialog = await openRecipe(page);
    for (const text of ['Bo står ikke i gruppe med Carl eller Emil', 'Carl står ikke i gruppe med Bo eller Emil', 'Emil står ikke i gruppe med Bo eller Carl']) {
        await expect(dialog.getByText(text)).toBeVisible();
    }
    await dialog.getByRole('button', { name: 'Vis de 3 brudte' }).click();
    await expect(page.locator('.avoid-row--highlight')).toHaveCount(3);
});

// 640. (Kenneths ja 25/12 2026): i en lang liste står de to elever tit langt fra
// hinanden. Navnene står øverst i menuen, i elevlistens rækkefølge.
test('Lav aftale: menuen viser, hvem aftalen gælder', async ({ page }) => {
    await createClass(page, 'Hvem', CSV + '\nAnna\tM');
    await select(page, ['Hanne', 'Bo']);
    const names = page.locator('.agreement-menu-names');
    await page.locator('#create-agreement-btn').click();
    await expect(names).toHaveText('Bo og Hanne');
    await page.keyboard.press('Escape');
    // To med samme navn kan skilles ad, og ved mange forkortes listen.
    const annas = page.locator('#table-container tbody tr').filter({ hasText: 'Anna' });
    for (const i of [0, 1]) await annas.nth(i).locator('.cell-checkbox input').first().check();
    await page.locator('#create-agreement-btn').click();
    await expect(names).toHaveText('Anna (K), Bo, Hanne og Anna (M)');
    await page.keyboard.press('Escape');
    await select(page, ['Carl', 'Dorte']);
    await page.locator('#create-agreement-btn').click();
    await expect(names).toHaveText('Anna (K), Bo, Carl og 3 andre');
});
