import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// Et klasseskift venter på, at browseren svarer på låsen til den nye klasse
// (630. gennemsyn, 24/12 2026). Imens står den gamle klasse stadig på skærmen.
// Kunne fanen kun SE den, må den heller ikke rette i den i det øjeblik: den
// har en gammel udgave, og et gem skrev den oven i den anden fanes rettelser.
// Navnene er opdigtede.

const stored = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes')!)
    .find((c: any) => c.name === 'Klasse Aa').content.data.map((r: any) => [r.Navn, !!r._excluded]));

test('en fane, der kun kan se klassen, skriver ikke i den, mens den skifter klasse', async ({ context }) => {
    const a = await context.newPage();
    await gotoAppReady(a);
    await a.evaluate(() => {
        for (const n of ['Klasse Aa', 'Klasse Bb']) (window as any).appDebug.classStore.createClass(n, 'Navn\nAnne Lund\nBo Krog\n', true);
    });
    await a.reload();
    await expect(a.locator('.class-trigger')).toContainText('Klasse Aa');
    const b = await context.newPage();
    await gotoAppReady(b);
    await expect(b.locator('.readonly-banner')).toBeVisible();

    // Fane A retter; fane B viser stadig det gamle.
    const cell = a.locator('tbody tr').first().locator('td.cell-data').first();
    await cell.click();
    await a.keyboard.press('ControlOrMeta+a');
    await a.keyboard.type('Rettet i A');
    await a.locator('.settings-panel').click();
    await expect.poll(() => stored(a)).toContainEqual(['Rettet i A', false]);

    // Browserens svar på låsen til Klasse Bb lader vente på sig.
    await b.evaluate(() => {
        const real = navigator.locks.request.bind(navigator.locks) as any;
        (navigator.locks as any).request = async (n: string, ...rest: any[]) => {
            if (rest[0]?.ifAvailable) {
                (window as any).__asked = true;
                await new Promise(r => setTimeout(r, 1500));
            }
            return real(n, ...rest);
        };
    });
    await b.locator('.class-trigger').click();
    await b.locator('.class-list').first().getByRole('button', { name: 'Klasse Bb', exact: true }).click();
    await b.waitForFunction(() => (window as any).__asked);
    // Læreren når at klikke på en elevs fravær i den gamle klasse.
    const box = (await b.locator('td .presence-toggle').first().boundingBox())!;
    await b.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

    await expect(b.locator('.class-trigger')).toContainText('Klasse Bb');
    await expect(b.locator('.readonly-banner')).toHaveCount(0);
    await b.waitForTimeout(300);
    expect(await stored(b)).toEqual([['Rettet i A', false], ['Bo Krog', false]]);
    // Og fane B kan rette i sin nye klasse.
    expect(await b.evaluate(() => (window as any).appDebug.state.classReadOnly)).toBe(false);
});
