import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

/**
 * GDPR-siden og privatlivspolitikken lover, at gemte sessioner højst lever
 * 90 dage. Før blev det kun holdt, når læreren gemte en ny session i netop
 * den klasse — en klasse fra august, der aldrig blev åbnet igen, beholdt sine
 * sessioner (med elevnavne) for evigt. Nu luges der ud ved hver opstart
 * (storage.pruneStaleHistories, kaldt fra AppTopbar).
 */
test('en session over 90 dage i en klasse, der ikke åbnes, er væk efter opstart', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
        const put = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v));
        localStorage.clear();
        put('grupdk_classes', [
            { filename: 'nu.csv', name: 'Nu', content: { data: [{ Navn: 'Bo' }], columns: ['Navn'] } },
            { filename: 'august.csv', name: 'August', content: { data: [{ Navn: 'Anna' }], columns: ['Navn'] } },
        ]);
        localStorage.setItem("grupdk_last_class", "nu.csv");
        put('grupdk_history_august.csv', [
            { id: 'gammel', date: daysAgo(120), name: 'Gammel' },
            { id: 'frisk', date: daysAgo(10), name: 'Frisk' },
        ]);
        put('grupdk_session_gammel', { id: 'gammel', groups: [{ name: 'Gruppe 1', members: [{ Navn: 'Anna' }] }] });
        put('grupdk_session_frisk', { id: 'frisk', groups: [{ name: 'Gruppe 1', members: [{ Navn: 'Anna' }] }] });
    });

    await page.reload();
    await expect(page.locator('.class-trigger')).toBeVisible();

    const after = await page.evaluate(() => ({
        history: JSON.parse(localStorage.getItem('grupdk_history_august.csv') || 'null'),
        old: localStorage.getItem('grupdk_session_gammel'),
        fresh: localStorage.getItem('grupdk_session_frisk'),
    }));
    expect(after.history.map((e: { id: string }) => e.id)).toEqual(['frisk']);
    expect(after.old).toBeNull();
    expect(after.fresh).not.toBeNull();
});

/**
 * En fane, der står åben, mens en session passerer 90 dage, viser den
 * stadig i Historik (udrensningen kører ved opstart og ved et gem). Omdøbes
 * den, luger gemmet den ud. Før forsvandt rækken uden et ord; nu siger
 * Historik hvorfor (354. gennemsyn).
 */
test('omdøb af en session, der er blevet over 90 dage i en åben fane, siger hvorfor den forsvinder', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await createClass(page, '7h');
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate((filename) => {
        const entry = {
            id: 'naesten', name: 'Forår', date: new Date(Date.now() - 89 * 86400000).toISOString(),
            type: 'STANDARD_ONLY', stats: { groupCount: 1, matrixCount: 0 },
        };
        localStorage.setItem(`grupdk_session_naesten`, JSON.stringify({
            ...entry, groups: [{ name: 'Gruppe 1', members: [] }], matrixGroups: [], activeRules: [],
        }));
        localStorage.setItem(`grupdk_history_${filename}`, JSON.stringify([entry]));
    }, file);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await expect(page.getByRole('button', { name: 'Omdøb Forår', exact: true })).toBeVisible();

    // Fanen har stået åben i to døgn.
    await page.clock.setFixedTime(Date.now() + 2 * 86400000);

    await page.getByRole('button', { name: 'Omdøb Forår', exact: true }).click();
    const dialog = page.locator('.modal-overlay[role="dialog"]');
    await dialog.locator('input').fill('Forår 2');
    await dialog.getByRole('button').last().click();

    await expect(page.getByText('Sessionen "Forår" er over 90 dage gammel og er derfor slettet.', { exact: false })).toBeVisible();
    await expect(page.getByText('Ingen gemte sessioner')).toBeVisible();
    // Uret sprang to døgn, så fanen ligner en, der har hængt, og sletningen
    // står et øjeblik i kø hos låseoversigten (deferWrite i classLock.js).
    // Skærmen læser gennem køen, men lageret får den få ms senere; en direkte
    // læsning her var rød 1 af 15 i Chromium (483. gennemsyn).
    await expect.poll(() => page.evaluate(() => localStorage.getItem('grupdk_session_naesten'))).toBeNull();
    expect(errors).toEqual([]);
});
