import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// 444. gennemsyn: "Erstat elevlisten" i en klasse med en låst gruppe og en
// aftale. Bob står i den låste gruppe og i en Skal sammen med Clara; han
// er meldt ud i den nye liste, og to nye kommer til. Bagefter dannes
// grupperne igen: den låste gruppe beholder sine andre elever, de nye får
// en plads, og ingen står som "(uden navn)".

const card = (page: any) => page.locator('.group-card:not(.group-list-leave-active)');

test('Erstat elevlisten med en låst gruppe og en aftale, og dan grupperne igen', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

    await createClass(page, 'Erstat låst');
    await goToGroups(page);
    await generateGroups(page);
    const before = await page.evaluate(() => {
        const state = (window as any).appDebug.state;
        const cls = state.currentClass;
        const idOf = (n: string) => cls.data.find((r: any) => r.Navn === n)._rowId;
        const bob = idOf('Bob');
        cls.togetherGroups = [{ ids: [bob, idOf('Clara')], timestamp: 1 }];
        const g = state.storedStandardGroups.find((x: any) => x.members.some((m: any) => String(m?.id ?? m) === bob));
        g.locked = true;
        const nameOf = (id: string) => cls.data.find((r: any) => r._rowId === id)?.Navn;
        return { lockedName: g.name, others: g.members.map((m: any) => String(m?.id ?? m)).filter((id: string) => id !== bob).map(nameOf) };
    });

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const names = ['Anna', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars', 'Zara', 'Yrsa'];
    await page.locator('textarea:visible').first().fill(['Navn', ...names].join('\n'));
    await expect(page.locator('.replace-preview')).toContainText('2 nye');
    await expect(page.locator('.replace-preview')).toContainText('1 forsvinder');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();

    await goToGroups(page);
    await generateGroups(page);
    await expect(card(page).filter({ hasText: 'Zara' })).toHaveCount(1);
    await expect(card(page).filter({ hasText: 'Yrsa' })).toHaveCount(1);
    await expect(card(page).filter({ hasText: '(uden navn)' })).toHaveCount(0);

    const after = await page.evaluate((lockedName) => {
        const state = (window as any).appDebug.state;
        const cls = state.currentClass;
        const g = state.storedStandardGroups.find((x: any) => x.name === lockedName);
        const nameOf = (id: string) => cls.data.find((r: any) => r._rowId === id)?.Navn ?? `ghost:${id}`;
        return { locked: !!g?.locked, members: (g?.members || []).map((m: any) => (m?.isGhost ? `ghost:${m.name}` : nameOf(String(m?.id ?? m)))) };
    }, before.lockedName);
    expect(after.locked).toBe(true);
    for (const n of before.others) expect(after.members).toContain(n);
    expect(after.members).not.toContain('Zara');
    expect(after.members).not.toContain('Yrsa');
    expect(errors).toEqual([]);
});
