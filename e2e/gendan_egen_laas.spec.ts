import { test, expect } from '@playwright/test';
import { gotoAppReady } from './helpers';

/**
 * "Overskriv mine" med flere klasser (605. gennemsyn).
 *
 * Gendannelsen holder låsen til hver klasse, den skriver i. Den sidste klasse
 * åbnes bagefter, og fanen spurgte om dens lås, før browseren havde sluppet
 * gendannelsens. Så troede fanen, at klassen var åben i en anden fane: den
 * blev kort skrivebeskyttet, og "Du kan rette i klassen her nu." dukkede op,
 * selv om læreren kun havde én fane.
 */
test('efter "Overskriv mine" kan læreren rette i klassen med det samme', async ({ page }) => {
    const cls = (n: number) => ({
        filename: `proevehold_${n}.csv`, name: `Prøvehold ${n}`, columns: ['Navn'],
        id_column: 'Navn', rules: [], separations: [],
        data: ['Anna', 'Bo', 'Clara', 'David'].map((Navn, i) => ({ Navn, _rowId: `k${n}r${i}` })),
    });
    const backup = JSON.stringify([1, 2, 3].map(cls));

    await gotoAppReady(page);
    const restore = async () => {
        await page.setInputFiles('input[type=file]', {
            name: 'grupdk_backup.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf-8'),
        });
        await page.getByRole('button', { name: /Importér Filer/i }).click();
    };
    const openName = () => page.evaluate(() => (window as any).appDebug.state.currentClass?.name);
    await page.getByRole('button', { name: 'Har du en backup-fil? Gendan den her' }).click();
    await restore();
    await expect.poll(openName).toBe('Prøvehold 3');

    // Skift væk, så gendannelsen selv skal tage låsen til den sidste klasse.
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .class-item .name').filter({ hasText: 'Prøvehold 1' }).click();
    await expect.poll(openName).toBe('Prøvehold 1');

    // Alt, fanen når at sige undervejs, også det, der kun står et øjeblik.
    await page.evaluate(() => {
        const w = window as any;
        w.__seen = [];
        new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(n => {
            const text = n.textContent?.trim();
            if (text) w.__seen.push(text);
        }))).observe(document.body, { childList: true, subtree: true });
    });

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await restore();
    await page.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect.poll(openName).toBe('Prøvehold 3');
    // Beskeden kom cirka 0,3 sek. efter, at klassen var åbnet.
    await page.waitForTimeout(1200);

    const seen = (await page.evaluate(() => (window as any).__seen as string[])).join('\n');
    expect(seen).toContain('3 klasser gendannet');
    expect(seen).not.toContain('er åben i en anden fane');
    expect(seen).not.toContain('Du kan rette i klassen her nu');
});
