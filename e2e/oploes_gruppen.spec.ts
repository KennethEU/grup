import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, goToMatrix, generateGroups, setGroupSize } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// "Opløs gruppen" (gennemgang 3, Kenneths ja 22/12 2026).
//
// Er flere væk, står en eller to tilbage på kortet. Knappen fordeler dem på de
// andre grupper, og "Fortryd" i beskeden lægger alt tilbage. Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const NAMES = ['Ana Berg', 'Bo Dahl', 'Cai Elm', 'Dan Fjord', 'Eli Grøn', 'Finn Hald', 'Gry Ilse', 'Hanne Juhl', 'Ib Krog', 'Jo Lind', 'Kim Munk', 'Liv Nør'];
const CSV = ['Navn,Køn', ...NAMES.map((n, i) => `${n},${i % 2 ? 'Dreng' : 'Pige'}`)].join('\n');
const cards = (page: Page) => page.locator('.group-card:not(.group-list-leave-active)');
const card = (page: Page, n: number) => page.locator(`.group-card[data-group-id="Group ${n}"]:not(.group-list-leave-active)`);
const button = (page: Page) => page.locator('.dissolve-group-btn');
const shown = async (page: Page) => (await cards(page).evaluateAll(els => els.map(el =>
    `${(el as HTMLElement).dataset.groupId}: ${[...el.querySelectorAll('li:not(.list-leave-active) .member-name-text')].map(e => e.textContent).join(', ')}`))).join('\n');

/** Meld de første `n` elever på kortet fraværende: klik eleven, klik knappen. */
async function reportAbsent(page: Page, group: number, n: number) {
    const here = card(page, group).locator('li:not(.list-leave-active)');
    const size = await here.count();
    for (let i = 1; i <= n; i++) {
        await here.first().click();
        await card(page, group).getByRole('button', { name: 'Meld fraværende' }).click();
        await expect(here).toHaveCount(size - i);
    }
}

test('to er væk: de to andre kommer over i de andre grupper, og Fortryd lægger dem tilbage', async ({ page }) => {
    await createClass(page, 'Opløs', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    await expect(cards(page)).toHaveCount(3);
    await expect(button(page)).toHaveCount(0);          // alle er her

    await reportAbsent(page, 2, 2);
    await expect(button(page)).toHaveCount(1);
    await expect(card(page, 2).locator('.dissolve-group-btn')).toBeVisible();
    const before = await shown(page);

    await button(page).click();
    await expect(cards(page)).toHaveCount(2);
    await expect(card(page, 1).locator('li')).toHaveCount(5);
    await expect(card(page, 3).locator('li')).toHaveCount(5);
    const receipt = page.locator('.toast').filter({ hasText: 'Gruppe 2 er opløst' });
    await expect(receipt).toContainText('→ Gruppe 1');
    await expect(receipt).toContainText('→ Gruppe 3');
    await expect(button(page)).toHaveCount(0);

    await receipt.getByRole('button', { name: 'Fortryd' }).click();
    await expect(cards(page)).toHaveCount(3);
    await expect.poll(() => shown(page)).toBe(before);

    // Det er gemt: en genindlæsning viser det samme. Og igen uden Fortryd.
    await page.reload();
    await goToGroups(page);
    await expect.poll(() => shown(page)).toBe(before);
    await button(page).click();
    await expect(cards(page)).toHaveCount(2);
    const after = await shown(page);
    await page.reload();
    await goToGroups(page);
    await expect(cards(page)).toHaveCount(2);
    expect(await shown(page)).toBe(after);
});

test('med fluebenet i elevlisten: de fraværende nævnes, og de kan sættes ind igen', async ({ page }) => {
    await createClass(page, 'Opløs flueben', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    const gone = (await card(page, 1).locator('.member-name-text').allInnerTexts()).slice(0, 3);
    await page.evaluate((names) => {
        const { state } = (window as any).appDebug;
        state.currentClass.data.filter((r: any) => names.includes(r.Navn)).forEach((r: any) => { r._excluded = true; });
    }, gone);
    await expect(button(page)).toHaveCount(1);
    // Mens en elev fra et andet kort er markeret, står "Flyt hertil" der i stedet.
    await card(page, 2).locator('li').first().click();
    await expect(card(page, 1).locator('.receive-picked-btn')).toBeVisible();
    await expect(button(page)).toHaveCount(0);
    await page.keyboard.press('Escape');

    await button(page).click();
    await expect(cards(page)).toHaveCount(2);
    const receipt = page.locator('.toast').filter({ hasText: 'Gruppe 1 er opløst' });
    for (const n of gone) await expect(receipt).toContainText(n);
    await expect(receipt).toContainText('er væk og står nu uden gruppe');

    await page.getByRole('button', { name: /efternøler/i }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Tilføj efternøler' });
    await expect(dialog.locator('.student-item')).toHaveCount(3);
    await dialog.locator('.student-item').filter({ hasText: gone[0] }).click();
    await dialog.getByRole('button', { name: 'Tilføj til gruppe' }).click();
    await expect(cards(page).locator('.member-name-text', { hasText: gone[0] })).toHaveCount(1);
    // Grupperne er ændret siden: Fortryd siger det og rører intet.
    const now = await shown(page);
    await receipt.getByRole('button', { name: 'Fortryd' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Grupperne er ændret siden' })).toBeVisible();
    expect(await shown(page)).toBe(now);
});

// 594. gennemsyn: "Fortryd" huskede kun id'erne. Meldes en elev ud med "Erstat
// elevlisten", mens beskeden står der, kom eleven tilbage som "(uden navn)".
test('en elev meldt ud imens: Fortryd viser eleven med navn og spøgelse', async ({ page }) => {
    await createClass(page, 'Opløs udmeldt', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    const names = await card(page, 1).locator('.member-name-text').allInnerTexts();
    await page.evaluate((away) => {
        (window as any).appDebug.state.currentClass.data.filter((r: any) => away.includes(r.Navn)).forEach((r: any) => { r._excluded = true; });
    }, names.slice(0, 2));
    await button(page).click();
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    // Ud: én, der var væk (names[0]), og én, der er flyttet over i en anden gruppe (names[2]).
    await page.locator('textarea:visible').first().fill(CSV.split('\n').filter(l => ![names[0], names[2]].includes(l.split(',')[0])).join('\n'));
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'er erstattet' })).toBeVisible();
    await page.locator('.toast').filter({ hasText: 'Gruppe 1 er opløst' }).getByRole('button', { name: 'Fortryd' }).click();
    await goToGroups(page);
    await expect(cards(page)).toHaveCount(3);
    await expect(card(page, 1).locator('.member-name-text')).toHaveText(names);
    await expect(cards(page).locator('.ghost')).toHaveCount(2);
    await page.reload();
    await goToGroups(page);
    await expect(card(page, 1).locator('.member-name-text')).toHaveText(names);
    await expect(cards(page).locator('.ghost')).toHaveCount(2);
});

test('i matrixen: kortet kan opløses, og stamgrupperne er urørte', async ({ page }) => {
    await createClass(page, 'Opløs matrix', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    await goToMatrix(page);
    await generateGroups(page);
    const count = await cards(page).count();
    const size = await card(page, 1).locator('li').count();
    await expect(button(page)).toHaveCount(0);
    await reportAbsent(page, 1, size - 1);
    const homes = await page.evaluate(() => JSON.stringify((window as any).appDebug.state.storedStandardGroups));
    await card(page, 1).locator('.dissolve-group-btn').click();
    await expect(cards(page)).toHaveCount(count - 1);
    expect(await page.evaluate(() => JSON.stringify((window as any).appDebug.state.storedStandardGroups))).toBe(homes);
    // Matrixen passer stadig til stamgrupperne: ingen "Stamgrupperne er ændret".
    await expect(page.locator('.gh-hint').filter({ hasText: 'Stamgrupperne er ændret' })).toHaveCount(0);
    await page.locator('.toast').filter({ hasText: 'er opløst' }).getByRole('button', { name: 'Fortryd' }).click();
    await expect(cards(page)).toHaveCount(count);
});
