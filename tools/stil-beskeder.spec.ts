// Måler den beregnede stil og placering for beskederne (NotificationManager)
// i seks tilstande: de tre slags på gruppesiden, en lang besked der ruller,
// beskederne mens et Vue-vindue står åbent, og inde i opskriftens <dialog>.
// Bruges, når beskedernes CSS flyttes uden at læreren må kunne se det: kør
// før og efter (og før igen), og sammenlign med tools/compare-styles.mjs.
// Brugt, da reglerne flyttede fra app.css (html.grup) ind i
// NotificationManager.vue (320. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts stil-beskeder
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass, goToGroups, generateGroups, closeRecipe, openRecipe, openSaveSession } from '../e2e/helpers';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.notification-container')!;
        const key = (e: Element) => {
            const parts: string[] = [];
            let x: Element | null = e;
            while (x && x !== root.parentElement) {
                const p = x.parentElement;
                const i = p ? Array.from(p.children).indexOf(x) : 0;
                parts.unshift(x.tagName.toLowerCase() + ':' + i);
                x = p;
            }
            return parts.join('>');
        };
        const els: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
        for (const e of els) {
            for (const pseudo of [null, '::before', '::after']) {
                const c = getComputedStyle(e, pseudo);
                let s = '';
                for (let i = 0; i < c.length; i++) { const n = c[i]; s += n + ':' + c.getPropertyValue(n) + ';'; }
                if (!pseudo) {
                    const r = e.getBoundingClientRect();
                    s += `rect:${r.x.toFixed(1)},${r.y.toFixed(1)},${r.width.toFixed(1)},${r.height.toFixed(1)};`;
                }
                out[key(e) + (pseudo || '')] = s;
            }
        }
        return out;
    });
    writeFileSync(join(dir, label + '-stil.json'), JSON.stringify(data));
}

const clearToasts = (page: Page) =>
    page.locator('.toast .toast-close').evaluateAll(els => els.forEach(e => (e as HTMLElement).click()));

// Tre beskeder i fast rækkefølge. Fejlen står, til den lukkes; de to andre
// står mindst 5 og 8 sek., længe nok til målingen.
async function threeToasts(page: Page) {
    await page.evaluate(() => {
        const w = window as any;
        w.notifySuccess('Grupperne er gemt.');
        w.notifyInfo('Klassen har 16 elever.');
        w.notifyError('Klassen blev ikke gemt. Lageret er fuldt.');
    });
    await expect(page.locator('.toast')).toHaveCount(3);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(500);
}

const CSV = 'Navn\n' + ['Asta', 'Bo', 'Cille', 'Dan', 'Ea', 'Frej', 'Gry', 'Hugo',
    'Ida', 'Jens', 'Kaja', 'Lasse', 'Mie', 'Nor', 'Oda', 'Pil'].join('\n');

test('beskeder', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil beskeder', CSV);
    await goToGroups(page);
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    await clearToasts(page);
    await expect(page.locator('.toast')).toHaveCount(0);

    await threeToasts(page);
    await snap(page, dir, '01-tre');

    await page.locator('.toast').nth(2).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '02-hover');

    await clearToasts(page);
    await expect(page.locator('.toast')).toHaveCount(0);
    await page.evaluate(() => {
        const line = 'Elev nummer %d står i to grupper og kan ikke flyttes. ';
        (window as any).notifyError(Array.from({ length: 14 }, (_, i) => line.replace('%d', String(i + 1))).join('\n'));
    });
    await expect(page.locator('.toast')).toHaveCount(1);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    await snap(page, dir, '03-lang');
    await page.locator('.toast .toast-message').evaluate(el => { el.scrollTop = 60; });
    await page.waitForTimeout(200);
    await snap(page, dir, '04-lang-rullet');
    await clearToasts(page);

    // Et Vue-vindue: Gem session (body.has-modal)
    await openSaveSession(page);
    await threeToasts(page);
    await snap(page, dir, '05-vindue');
    await clearToasts(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Gem session' })).toHaveCount(0);

    // Opskriftens <dialog> (in-dialog)
    await openRecipe(page);
    await threeToasts(page);
    await snap(page, dir, '06-opskrift');
});
