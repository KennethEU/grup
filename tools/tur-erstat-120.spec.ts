import { test, expect, type Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, closeRecipe } from '../e2e/helpers';

// Lærertur (603. gennemsyn, 23/12 2026): "Erstat elevlisten" på en hel årgang
// med 120 elever: 5 ud, 8 ind, omvendt rækkefølge. Beholder de 115 deres
// gruppe, også efter en genindlæsning, og kommer alt igen med Ctrl+Z?
// Opdigtede navne.
//
//   npx vite --port 5241 --strictPort
//   E2E_BASE_URL=http://localhost:5241 npx playwright test --config tools/tur.config.ts tur-erstat-120
const FIRST = ['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frederik', 'Gry', 'Hans', 'Ida', 'Jonas', 'Karla', 'Lars'];
const LAST = ['Holm', 'Juul', 'Krag', 'Lund', 'Møller', 'Nørgaard', 'Olsen', 'Prøve', 'Riis', 'Storm'];
const students = Array.from({ length: 120 }, (_, i) => ({
    name: `${FIRST[i % 12]} ${LAST[Math.floor(i / 12)]}`, class: `2${'abcd'[Math.floor(i / 30)]}`, mark: [2, 4, 7, 10, 12][i % 5],
}));
const text = (list: typeof students) => 'Navn\tKlasse\tKarakter\n' + list.map(s => [s.name, s.class, s.mark].join('\t')).join('\n');

/**
 * Eleverne i rækkefølge og hver gruppes id'er. En udmeldt elev står i gruppen
 * som `{ id, name, isGhost }` og er en almindelig elev igen, når rækken er
 * tilbage (isMemberGone i students.js), så her læses kun id'et.
 */
const snapshot = (page: Page) => page.evaluate(() => {
    const st = (window as any).appDebug.state;
    const id = (m: any) => String(m && typeof m === 'object' ? m.id : m);
    return {
        rows: st.currentClass.data.map((r: any) => [String(r._rowId), r.Navn, r.Klasse, r.Karakter]),
        groups: st.storedStandardGroups.map((g: any) => [g.name, g.members.map(id)]),
    };
});

test('120 elever: 115 beholder deres plads, og Ctrl+Z giver den gamle liste igen', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(String(e)));
    await createClass(page, 'Årgang', text(students));
    await goToGroups(page);
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.isGenerating), { timeout: 120000 }).toBe(false);
    await closeRecipe(page);
    const before = await snapshot(page);
    expect(before.rows).toHaveLength(120);
    expect(before.groups.flatMap((g: any) => g[1])).toHaveLength(120);

    const next = [...students.slice(5).reverse(),
        ...[...'ABCDEFGH'].map(c => ({ name: `Ny Elev${c}`, class: '2a', mark: 7 }))];
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten/ }).check();
    await page.locator('textarea:visible').first().fill(text(next));
    await expect(page.locator('.replace-preview')).toContainText('115 elever bliver · 8 nye · 5 forsvinder');
    await page.getByRole('button', { name: /^Erstat/ }).click();
    await expect(page.locator('tbody').getByText('Ny ElevH')).toBeVisible();

    const check = async () => {
        const now = await snapshot(page);
        expect(now.rows.map((r: any) => r[1])).toEqual(next.map(s => s.name));
        const oldRows = new Map(before.rows.map((r: any) => [r[0], r]));
        const stayed = now.rows.filter((r: any) => oldRows.has(r[0]));
        expect(stayed).toHaveLength(115);
        for (const r of stayed) expect(r).toEqual(oldRows.get(r[0]));
        // De udmeldte står i gruppen med mærke; alle andre står, hvor de stod.
        expect(now.groups).toEqual(before.groups);
    };
    await check();

    await page.locator('body').click({ position: { x: 5, y: 400 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await snapshot(page)).rows).toEqual(before.rows);
    expect((await snapshot(page)).groups).toEqual(before.groups);
    // Og på kortene: ingen er mærket som udmeldt, og ingen er efternøler.
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await expect(page.locator('.group-card li').first()).toBeVisible();
    await expect(page.locator('.group-card li.ghost')).toHaveCount(0);
    await expect(page.locator('.gh-hint').filter({ hasText: 'er mødt' })).toHaveCount(0);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(page.locator('tbody').getByText('Ny ElevH')).toBeVisible();
    await check();

    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await expect(page.locator('.group-card li.ghost')).toHaveCount(5);
    await expect(page.locator('.gh-hint').filter({ hasText: 'er mødt' })).toContainText('Ny ElevA, Ny ElevB, Ny ElevC og 5 mere');
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass?.data?.length === 123);
    await check();
    expect(errors).toEqual([]);
});
