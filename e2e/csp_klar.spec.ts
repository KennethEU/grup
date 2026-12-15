import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Klar til en Content-Security-Policy (forslag 405., 411. gennemsyn).
//
// En politik med script-src 'self' afviser kode i selve HTML'en. Det ramte
// to steder: Udskriv-knappen i gruppeoversigten (onclick="window.print()") og
// kontaktlinket på privatlivssiden (et <script> i siden). Begge ligger nu i
// filer fra grup.dk (public/udskriv.js og public/privatliv.js).
//
// Testene klikker på knappen og læser linket. De består uden politik, og de
// består under den: kør dem mod en server, der sender politikken, så tæller
// konsollens CSP-beskeder også (se TODO.md, 405.).
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** Saml konsollens beskeder om en afvist politik. */
function watchCsp(page: Page): string[] {
    const seen: string[] = [];
    page.on('console', (msg) => {
        if (/Content[- ]Security[- ]Policy|Content-Security/i.test(msg.text())) seen.push(msg.text());
    });
    return seen;
}

test('Udskriv-knappen i gruppeoversigten kalder udskriften, også når grup.dk-fanen er lukket', async ({ page }) => {
    const mainCsp = watchCsp(page);
    await createClass(page, 'CSP Udskrift');
    await goToGroups(page);
    await generateGroups(page);

    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Del', exact: true }).click();
    await page.getByRole('group', { name: 'Del grupperne' }).getByRole('button', { name: /Udskriv/ }).click();
    const popup = await popupPromise;
    const popupCsp = watchCsp(popup);
    await popup.waitForLoadState('load');
    await expect(popup.locator('.print-btn')).toBeVisible();
    // Firefox melder "load", før udskriv.js er hentet; mod https://grup.dk
    // klikkede testen derfor før knappen havde sin handling (15/12 2026).
    // En lærer klikker aldrig så hurtigt. Vent, til siden er læst færdig.
    await expect.poll(() => popup.evaluate(() => document.readyState)).not.toBe('loading');

    // Browserens udskriftsdialog åbnes ikke i en test: tæl kaldene i stedet.
    await popup.evaluate(() => {
        (window as any).printCalls = 0;
        window.print = () => { (window as any).printCalls++; };
    });
    await popup.locator('.print-btn').click();
    await expect.poll(() => popup.evaluate(() => (window as any).printCalls)).toBe(1);

    // Læreren lukker grup.dk og udskriver bagefter: knappens kode ligger i
    // vinduet selv, så den virker stadig.
    await page.close();
    await popup.locator('.print-btn').click();
    await expect.poll(() => popup.evaluate(() => (window as any).printCalls)).toBe(2);

    expect(mainCsp).toEqual([]);
    expect(popupCsp).toEqual([]);
});

test('privatlivssiden viser kontaktadressen som et mail-link', async ({ page }) => {
    const csp = watchCsp(page);
    await page.goto('/privatliv.html');
    const links = page.locator('.contact-link');
    await expect(links).toHaveCount(2);
    for (const link of await links.all()) {
        await expect(link).toHaveAttribute('href', /^mailto:km@dida\.dk$/);
        await expect(link).toHaveText('km@dida.dk');
    }
    expect(csp).toEqual([]);
});
