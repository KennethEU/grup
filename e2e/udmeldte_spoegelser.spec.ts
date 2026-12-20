import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// Forslag W1 (Kenneth 12/12 2026): en elev, der slettes i elevlisten eller
// forsvinder med "Erstat elevlisten", står videre på gruppekortet med navn og
// spøgelses-mærke, som i Historik. Før stod der "(uden navn)".

const card = (page: any) => page.locator('.group-card:not(.group-list-leave-active)');

test('Slet i elevlisten: eleven står med navn og spøgelse, og Ctrl+Z gør eleven levende igen', async ({ page }) => {
    await createClass(page, 'Spøgelser slet');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('tr').filter({ hasText: 'Bob' }).locator('.delete-row-btn').click();
    await page.locator('.modal-content .actions button', { hasText: /^Slet$/ }).click();
    await expect(page.locator('tr').filter({ hasText: 'Bob' })).toHaveCount(0);
    await goToGroups(page);
    await expect(card(page).filter({ hasText: '(uden navn)' })).toHaveCount(0);
    const bob = card(page).locator('.ghost').filter({ hasText: 'Bob' });
    await expect(bob).toHaveCount(1);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.evaluate(() => (window as any).appDebug.undo());
    await expect(page.locator('tr').filter({ hasText: 'Bob' })).toHaveCount(1);
    await goToGroups(page);
    await expect(card(page).filter({ hasText: 'Bob' })).toHaveCount(1);
    await expect(card(page).locator('.ghost')).toHaveCount(0);
});

test('Erstat elevlisten: de udmeldte står med navn og spøgelse', async ({ page }) => {
    await createClass(page, 'Spøgelser erstat');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const names = ['Anna', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'];
    await page.locator('textarea:visible').first().fill(['Navn', ...names].join('\n'));
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    await goToGroups(page);
    await expect(card(page).filter({ hasText: '(uden navn)' })).toHaveCount(0);
    await expect(card(page).locator('.ghost').filter({ hasText: 'Bob' })).toHaveCount(1);
    // Spøgelset overlever en genindlæsning.
    await page.reload();
    await goToGroups(page);
    await expect(card(page).locator('.ghost').filter({ hasText: 'Bob' })).toHaveCount(1);
});

// 420. gennemsyn: fortryd efter Erstat elevlisten skal også holde efter en
// genindlæsning. Ctrl+Z i elevlisten gemmer den gamle liste (autoSave), og
// Bob er levende igen på gruppekortet og i sin aftale.
test('Erstat elevlisten: Ctrl+Z tager Bob tilbage, også efter en genindlæsning', async ({ page }) => {
    await createClass(page, 'Spøgelser fortryd');
    const bobId = await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (n: string) => cls.data.find((r: any) => r.Navn === n)._rowId;
        cls.togetherGroups = [{ ids: [id('Anna'), id('Bob')] }];
        return id('Bob');
    });
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const names = ['Anna', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'];
    await page.locator('textarea:visible').first().fill(['Navn', ...names].join('\n'));
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();

    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('th').filter({ hasText: 'Navn' }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('tr').filter({ hasText: 'Bob' })).toHaveCount(1);
    // Gemt med det samme, ikke først ved genindlæsningen: pagehide gemmer
    // klassen (flushPendingWrites), så en genindlæsning alene ville skjule et
    // fortryd, der ikke gemmes. Lukker fanen hårdt, er det dette, der står.
    await expect.poll(() => page.evaluate((id) => {
        const cls = JSON.parse(localStorage.getItem('grupdk_classes') || '[]')
            .find((c: any) => c.name === 'Spøgelser fortryd');
        return (cls?.content?.data || []).some((r: any) => r._rowId === id);
    }, bobId)).toBe(true);

    await page.reload();
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await expect(page.locator('tr').filter({ hasText: 'Bob' })).toHaveCount(1);
    const after = await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        return { ids: cls.data.map((r: any) => r._rowId), together: cls.togetherGroups };
    });
    expect(after.ids).toContain(bobId);
    expect(after.together.some((t: any) => t.ids.includes(bobId))).toBe(true);
    await goToGroups(page);
    await expect(card(page).filter({ hasText: 'Bob' })).toHaveCount(1);
    await expect(card(page).locator('.ghost')).toHaveCount(0);
});

// 431. gennemsyn: fortryd kan også tage elever UD af klassen, fx de nye fra
// "Erstat elevlisten". Er grupperne dannet med dem imellem, stod de bagefter
// som "(uden navn)" på kortene. Nu står de med navn og spøgelse, som efter
// Slet, og et gentag gør dem levende igen.
test('Erstat, Dan grupper og Ctrl+Z: de nye står med navn og spøgelse', async ({ page }) => {
    await createClass(page, 'Spøgelser nye');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const names = ['Anna', 'Bob', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars', 'Mie', 'Ole'];
    await page.locator('textarea:visible').first().fill(['Navn', ...names].join('\n'));
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    await goToGroups(page);
    await generateGroups(page);
    await expect(card(page).filter({ hasText: 'Mie' })).toHaveCount(1);

    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('th').filter({ hasText: 'Navn' }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('tr').filter({ hasText: 'Mie' })).toHaveCount(0);
    await goToGroups(page);
    await expect(card(page).filter({ hasText: '(uden navn)' })).toHaveCount(0);
    await expect(card(page).locator('.ghost').filter({ hasText: 'Mie' })).toHaveCount(1);
    await expect(card(page).locator('.ghost').filter({ hasText: 'Ole' })).toHaveCount(1);
    // Gentag: de nye er levende igen.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.evaluate(() => (window as any).appDebug.redo());
    await goToGroups(page);
    await expect(card(page).filter({ hasText: 'Mie' })).toHaveCount(1);
    await expect(card(page).locator('.ghost')).toHaveCount(0);

    // Fortryd igen: spøgelserne er gemt og overlever en genindlæsning.
    await page.evaluate(() => (window as any).appDebug.undo());
    await expect(card(page).locator('.ghost').filter({ hasText: 'Mie' })).toHaveCount(1);
    await page.reload();
    await goToGroups(page);
    await expect(card(page).locator('.ghost').filter({ hasText: 'Mie' })).toHaveCount(1);
    await expect(card(page).filter({ hasText: '(uden navn)' })).toHaveCount(0);
});
