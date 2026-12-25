import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// En rettelse, læreren når at lave, mens et klasseskift venter på låsen til
// den nye klasse (631. gennemsyn, 24/12 2026). Den gamle klasse står stadig
// på skærmen, og rettelsen gemmes først et sekund senere. Før var den væk, når
// den nye klasse landede. Ventetiden er normalt 10 til 50 ms; her er den
// gjort længere, som på en presset maskine. Navnene er opdigtede.

test('en celle rettet midt i et klasseskift bliver gemt i sin egen klasse', async ({ page }) => {
    await createClass(page, '2a Vent');
    await page.evaluate(() => (window as any).appDebug.classStore
        .createClass('3b Vent', 'Navn\nCarla Friis\nDavid Holt\n', true));
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass);
    await expect(page.locator('.class-trigger')).toContainText('2a Vent');
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();

    await page.evaluate(() => {
        const real = navigator.locks.request.bind(navigator.locks);
        (navigator.locks as any).request = async (...args: any[]) => {
            if (String(args[0]).startsWith('grupdk-class-')) await new Promise(r => setTimeout(r, 700));
            return (real as any)(...args);
        };
    });
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .class-item button.name').filter({ hasText: '3b Vent' }).click();
    const cell = page.locator('tbody tr').first().locator('td.cell-data').first();
    await cell.click();
    await cell.fill('Zenia Ændret');
    await cell.press('Enter');
    await expect(page.locator('.class-trigger')).toContainText('3b Vent');

    const stored = (name: string) => page.evaluate((n) => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')
        .find((c: any) => c.name === n).content.data.map((r: any) => r.Navn), name);
    await expect.poll(() => stored('2a Vent')).toContain('Zenia Ændret');
    await page.waitForTimeout(1200);
    expect(await stored('3b Vent')).toEqual(['Carla Friis', 'David Holt']);
});
