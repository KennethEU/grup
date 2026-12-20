import { test, expect } from '@playwright/test';
import { createClass, createClassAndGoToGroups, generateGroups, openSaveSession, gotoAppReady } from './helpers';

// 516. gennemsyn: genindlæsningen åbner den visning, der står i
// sessionStorage (selectClass i useClasses.js). Veje, der skifter visning
// uden at skrive den dér, landede efter F5 et andet sted end læreren stod.

test('F5 efter Gendan i Historik bliver på Grupper', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan og F5');
    await generateGroups(page);
    await openSaveSession(page);
    const dialog = page.locator('.modal-overlay');
    await dialog.locator('#gs-navn').fill('Mandag');
    await dialog.getByRole('button', { name: 'Gem session', exact: true }).click();
    await expect(page.locator('.toast.success', { hasText: 'Session "Mandag" gemt' })).toBeVisible();

    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('button', { name: 'Gendan Mandag', exact: true }).click();
    await page.locator('.modal-overlay').getByRole('button', { name: 'Gendan', exact: true }).click();
    await expect(page.locator('.nav-tab.active')).toContainText('Grupper');

    await page.reload();
    await expect(page.locator('.nav-tab.active')).toContainText('Grupper', { timeout: 30000 });
});

test('F5 på Import & backup uden klasser bliver på Import & backup', async ({ page }) => {
    await gotoAppReady(page);
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await expect(page.locator('.nav-tab.active')).toContainText('Import & backup');
    await page.reload();
    await expect(page.locator('.nav-tab.active')).toContainText('Import & backup', { timeout: 30000 });
});

// Sletningen af den åbne klasse giver et øjeblik Oversigt (closeOpenClass),
// før den næste klasse åbnes, og det skrives nu i sessionStorage. Klassen,
// der åbnes, skal stå i sin klasse, ikke på Oversigt med en klasse åben,
// både med det samme og efter F5.
test('F5 efter sletning af den åbne klasse åbner den anden klasse, ikke Oversigt', async ({ page }) => {
    await createClass(page, 'Bliver');
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    const input = page.locator('.modal-overlay input[type="text"]').first();
    await input.fill('Slettes');
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText('Slettes', { timeout: 30000 });

    const trigger = page.locator('.class-trigger');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    const row = page.locator('.class-list .class-item').filter({ hasText: 'Slettes' }).first();
    await row.locator('.delete-btn').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(page.locator('.class-trigger')).toContainText('Bliver', { timeout: 30000 });
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.navView)).toBe('class');

    await page.reload();
    await expect(page.locator('.class-trigger')).toContainText('Bliver', { timeout: 30000 });
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.navView)).toBe('class');
    await expect(page.locator('.nav-tab.active')).toContainText('Elevliste');
});
