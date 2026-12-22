import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// 577. gennemsyn: en klasse, der er lavet, før importen rensede usynlige tegn,
// har dem stadig i navnene. Den samme liste sat ind igen skal kende alle
// eleverne, så grupperne bliver stående.
test('Erstat elevlisten kender eleverne i en gammel klasse med usynlige tegn', async ({ page }) => {
    await createClass(page, 'Usynlige tegn');
    await goToGroups(page);
    await generateGroups(page);
    const groupsNow = () => page.evaluate(() => (window as any).appDebug.state.storedStandardGroups
        .map((g: any) => g.members.map((m: any) => String(m?.id ?? m))));
    const groupsBefore = await groupsNow();
    // Tegnene lægges i den gemte klasse, som en ældre udgave ville have gemt
    // den. FØR appen starter ved genindlæsningen, ellers kunne fanens eget gem
    // skrive de rene navne tilbage (som i backup_former.spec.ts).
    await page.addInitScript(() => {
        if (sessionStorage.getItem('tegnSat')) return;
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const rows = (classes[0].content || classes[0]).data;
        rows.forEach((r: any) => { r.Navn += '\u200B'; });
        localStorage.setItem('grupdk_classes', JSON.stringify(classes));
        sessionStorage.setItem('tegnSat', JSON.stringify({
            names: rows.map((r: any) => r.Navn), ids: rows.map((r: any) => r._rowId),
        }));
    });
    await page.reload();
    await expect(page.locator('.group-card').first()).toBeVisible();
    const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('tegnSat')!));
    expect(before.names).toHaveLength(12);

    // Åbnet: cellerne er rensede, grupperne er de samme, og intet er rødt.
    const opened = await page.evaluate(() => (window as any).appDebug.state.currentClass.data.map((r: any) => r.Navn));
    expect(opened).toEqual(before.names.map((n: string) => n.replace('\u200B', '')));
    expect(await groupsNow()).toEqual(groupsBefore);
    await expect(page.locator('.toast.error')).toHaveCount(0);

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill(['Navn', ...before.names, 'Zara'].join('\n'));
    await expect(page.locator('.replace-preview')).toContainText('12 elever bliver · 1 ny · 0 forsvinder');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();

    const ids = await page.evaluate(() => (window as any).appDebug.state.currentClass.data.map((r: any) => r._rowId));
    expect(ids.slice(0, before.ids.length)).toEqual(before.ids);
    expect(await groupsNow()).toEqual(groupsBefore);
});
