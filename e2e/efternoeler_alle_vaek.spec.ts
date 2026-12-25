import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize, goToMatrix, clickGenerate } from './helpers';

test.describe.configure({ timeout: 120000 });

// 621. (Kenneths ja 25/12 2026): er alle i en gruppe væk i dag, er den mindst,
// og før sad en ny elev alene i den. Nu kommer eleven i en gruppe med nogen i,
// to nye må gerne sidde der sammen, og en elev, der kommer tilbage, får sin
// egen gruppe.
const CSV = 'Navn\n' + Array.from({ length: 12 }, (_, i) => `Elev ${i + 1}`).join('\n');

const groupsOf = (page: Page, matrix = false) => page.evaluate((m) => {
    const s = (window as any).appDebug.state;
    const id = (x: any) => String(typeof x === 'object' ? x.id : x);
    return (m ? s.storedMatrixGroups : s.storedStandardGroups).map((g: any) => g.members.map(id)
        .map((i: string) => s.currentClass.data.find((r: any) => String(r._rowId) === i).Navn)) as string[][];
}, matrix);

async function setUp(page: Page, matrix: boolean) {
    await createClass(page, 'Alle væk', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    if (matrix) { await goToMatrix(page); await clickGenerate(page); await expect.poll(async () => (await groupsOf(page, true)).length).toBeGreaterThan(1); }
    const away = (await groupsOf(page, matrix))[0];
    // Fluebenene i elevlisten: eleverne bliver stående på kortet.
    await page.evaluate((names) => {
        const st = (window as any).appDebug.state;
        st.currentClass.data.forEach((r: any) => { if (names.includes(r.Navn)) r._excluded = true; });
    }, away);
    return away;
}

async function addNew(page: Page, names: string[]) {
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    for (const name of names) {
        await page.locator('#add-row-btn').click();
        await page.keyboard.type(name);
        await page.keyboard.press('Tab');
    }
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
}

async function addLate(page: Page, names: string[]) {
    await page.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
    for (const name of names) {
        const box = page.locator('.student-item', { hasText: new RegExp(`^\\s*${name}(?!\\d)`) }).locator('input');
        if (!(await box.isChecked())) await box.check();
    }
    await page.locator('.btn-confirm').click();
    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toBeVisible();
}

for (const matrix of [false, true]) {
    const where = matrix ? 'matrixen' : 'stamgrupperne';
    test(`én ny elev sættes ikke alene (${where})`, async ({ page }) => {
        await setUp(page, matrix);
        await addNew(page, ['Nye Selma']);
        await addLate(page, ['Nye Selma']);
        const after = await groupsOf(page, matrix);
        expect(after[0]).not.toContain('Nye Selma');
        expect(after.slice(1).flat()).toContain('Nye Selma');
        await expect(page.locator('.toast').filter({ hasText: 'er alene i' })).toHaveCount(0);
    });
}

test('en elev, der kommer tilbage, får sin egen gruppe', async ({ page }) => {
    const away = await setUp(page, false);
    await addLate(page, [away[0]]);
    expect((await groupsOf(page))[0]).toContain(away[0]);
    await expect(page.locator('.toast').filter({ hasText: 'er alene i' })).toHaveCount(0);
});

test('to nye må gerne sidde der sammen', async ({ page }) => {
    await setUp(page, false);
    await addNew(page, ['Nye Selma', 'Nye Theo']);
    await addLate(page, ['Nye Selma', 'Nye Theo']);
    const after = await groupsOf(page);
    expect(after[0].filter(n => n.startsWith('Nye'))).toHaveLength(2);
});
