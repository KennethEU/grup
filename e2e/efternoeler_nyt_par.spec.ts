import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize } from './helpers';

// Dannelsen kan tage tid, når alle tests kører samtidig. generateGroups venter
// op til 90 sekunder, så testens eget loft på 30 er for lavt.
test.describe.configure({ timeout: 120000 });

// 578. og 579. gennemsyn: to elever med "Skal sammen" har ingen gruppe og
// tilføjes i samme tryk. Den første valgte den mindste gruppe uden at se, at
// partneren skal undgå en dér, og partneren blev trukket med. Nu vælger de
// gruppe sammen. 14 elever i grupper på 4 giver 5, 5 og 4.
const CSV = 'Navn\n' + Array.from({ length: 16 }, (_, i) => `Elev ${i + 1}`).join('\n');

test('et nyt par går uden om en, den ene skal undgå', async ({ page }) => {
    await createClass(page, 'Nyt par', CSV);
    const pair = ['Elev 1', 'Elev 2'];
    for (const name of pair) await page.getByRole('checkbox', { name: `${name} er til stede`, exact: true }).uncheck();
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);

    // Aftalerne: parret skal sammen, og Elev 2 skal undgå en i den mindste gruppe.
    const { small, ids } = await page.evaluate((names) => {
        const s = (window as any).appDebug.state;
        const idOf = (name: string) => String(s.currentClass.data.find((r: any) => r.Navn === name)._rowId);
        const members = s.storedStandardGroups.map((g: any) => g.members.map(String));
        const sizes = members.map((m: string[]) => m.length);
        const small = sizes.indexOf(Math.min(...sizes));
        const ids = names.map(idOf);
        s.currentClass.togetherGroups = [{ ids }];
        s.currentClass.separations = [{ ids: [ids[1], members[small][0]] }];
        return { small, ids };
    }, pair);

    await page.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
    for (const name of pair) {
        await page.locator('.student-item', { hasText: new RegExp(`^\\s*${name}(?!\\d)`) }).locator('input').check();
    }
    await page.locator('.btn-confirm').click();
    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toBeVisible();
    await expect(page.locator('.toast').filter({ hasText: 'undgå hinanden' })).toHaveCount(0);

    const homes: string[][] = await page.evaluate(() =>
        (window as any).appDebug.state.storedStandardGroups.map((g: any) => g.members.map(String)));
    const at = homes.findIndex(g => g.includes(ids[0]));
    expect(at).not.toBe(small);
    expect(homes[at]).toContain(ids[1]);
});

// 620.: Elev 1 kan stå i alle tre grupper, Elev 2 kun i den første. Før fik den
// første gruppe dem begge, når lodtrækningen faldt sådan: 6, 4 og 4.
test('to nye elever i stamgrupperne: ingen gruppe får dem begge, når det kan undgås', async ({ page }) => {
    await createClass(page, 'To nye', 'Navn\n' + Array.from({ length: 14 }, (_, i) => `Elev ${i + 1}`).join('\n'));
    const names = ['Elev 1', 'Elev 2'];
    for (const name of names) await page.getByRole('checkbox', { name: `${name} er til stede`, exact: true }).uncheck();
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    const before = await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const members = s.storedStandardGroups.map((g: any) => g.members.map(String));
        const second = String(s.currentClass.data.find((r: any) => r.Navn === 'Elev 2')._rowId);
        s.currentClass.separations = [{ ids: [second, members[1][0]] }, { ids: [second, members[2][0]] }];
        Math.random = () => 0;
        return members.map((m: string[]) => m.length).join(',');
    });
    expect(before).toBe('4,4,4');

    await page.getByRole('button', { name: 'Tilføj efternøler' }).first().click();
    for (const name of names) {
        await page.locator('.student-item', { hasText: new RegExp(`^\\s*${name}(?!\\d)`) }).locator('input').check();
    }
    await page.locator('.btn-confirm').click();

    // Kvitteringen nævner de grupper, eleverne endte i.
    const toast = page.locator('.toast').filter({ hasText: 'Tilføjet' });
    await expect(toast).toContainText('Elev 1 → Gruppe 2');
    await expect(toast).toContainText('Elev 2 → Gruppe 1');
    expect(await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups
        .map((g: any) => g.members.length).join(','))).toBe('5,5,4');
});
