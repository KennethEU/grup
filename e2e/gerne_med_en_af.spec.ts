import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize } from './helpers';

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
