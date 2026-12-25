import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, clickGenerate, addRecipeRule, setGroupSize, closeRecipe, openRecipe, openSaveColumn } from '../e2e/helpers';
// Guidens opskrift 5, "Nye makkere hver gang", fulgt over fem uger (652.
// gennemsyn, 25/12 2026): dan, Gem som kolonne, Fordel på kolonnen, den nyeste
// uge øverst, den ældste regel væk, når der er mere end tre, dan igen. To elever er væk hver uge, og det skifter hvem. Ikke en test med
// grænser: den skriver gengangerne ud og gemmer et billede pr. uge i TUR_OUT.
//
//   npx vite --port 5207 --strictPort   (i en ren kopi)
//   E2E_BASE_URL=http://localhost:5207 npx playwright test --config tools/tur.config.ts tur-nye-makkere --project=chromium
const OUT = process.env.TUR_OUT || 'test-results/tur-makkere';
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const paste = [C.columns.join('\t'), ...C.rows.map((r: any) => C.columns.map((c: string) => String(r[c] ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');

test('Nye makkere i fem uger', async ({ page, browserName }) => {
    test.setTimeout(300000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize({ width: 1366, height: 768 });
    await createClass(page, '2.x samfundsfag', paste);
    const met = new Map<string, number>();   // par -> sidste uge, de var sammen
    for (let week = 34; week < 39; week++) {
        await closeRecipe(page);
        // Ugens fravær: to nye elever hver gang
        await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
        await page.evaluate((w) => {
            const rows = (window as any).appDebug.state.currentClass.data;
            rows.forEach((r: any, i: number) => { r._excluded = (i === (w - 34) * 2 || i === (w - 34) * 2 + 1); });
        }, week);
        await goToGroups(page);
        if (week === 34) await setGroupSize(page, 4);
        else await addRecipeRule(page, { type: 'Fordel', column: `Uge ${week - 1}` });
        const dialog = await openRecipe(page);
        const lines = dialog.locator('.recipe__line--rule');
        // Den nye regel lander nederst: op med pilen, til den står øverst
        for (let at = await lines.count() - 1; at > 0; at--) {
            await lines.nth(at).hover();
            await lines.nth(at).locator('[data-tool="up"]').click();
        }
        if (await lines.count() > 3) {
            await lines.last().hover();
            await lines.last().locator('[data-tool="remove"]').click();
            await expect(lines).toHaveCount(3);
        }
        console.log('  regler', await page.evaluate(() => (window as any).appDebug.state.currentClass.rules.map((r: any) => r.column).join(', ')));
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${OUT}/${browserName}-${week}-opskrift.png` });
        await clickGenerate(page);
        await page.waitForTimeout(500);
        const groups: string[][] = await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups
            .map((g: any) => g.members.map((m: any) => String(m?.id ?? m))));
        const again: string[] = [];
        for (const g of groups) for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) {
            const key = [g[a], g[b]].sort().join('|');
            if (met.has(key)) again.push(`uge ${met.get(key)}`);
            met.set(key, week);
        }
        console.log(`Uge ${week}: ${groups.length} grupper (${groups.map(g => g.length).join(',')}), gengangere: ${again.length} ${again.sort().join(', ')}`);
        console.log('  beskeder', JSON.stringify(await page.locator('.toast').allInnerTexts()));
        await closeRecipe(page);
        await page.screenshot({ path: `${OUT}/${browserName}-${week}-grupper.png` });
        await openSaveColumn(page);
        await page.locator('#gk-navn').fill(`Uge ${week}`);
        await page.getByRole('button', { name: 'Gem kolonne' }).click();
        await expect(page.locator('.modal-overlay')).toHaveCount(0);
        console.log('  tomme celler', await page.evaluate((c) => (window as any).appDebug.state.currentClass.data.filter((r: any) => !r[c]).length, `Uge ${week}`));
    }
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/${browserName}-elevliste.png` });
    console.log('konsolfejl', errors);
});
