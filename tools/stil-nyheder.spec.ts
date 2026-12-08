// Måler den beregnede stil og placering for hvert element i Nyheder-vinduet i
// seks tilstande (åbent, hover og tastaturfokus på krydset, rullet liste, smal
// og lav skærm). Bruges, når Nyheders CSS flyttes uden at læreren må kunne se
// det: kør før og efter (og før igen), og sammenlign med
// tools/compare-styles.mjs. Brugt, da Nyheders regler flyttede fra app.css og
// vinduer.css ind i NewsDialog.vue (257. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts stil-nyheder
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gotoAppReady } from '../e2e/helpers';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('dialog.news-dialog')!;
        const key = (e: Element) => {
            const parts: string[] = [];
            let x: Element | null = e;
            while (x && x !== document.documentElement) {
                const p = x.parentElement;
                const i = p ? Array.from(p.children).indexOf(x) : 0;
                parts.unshift(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + ':' + i);
                x = p;
            }
            return parts.join('>');
        };
        const els: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
        for (const e of els) {
            // ::backdrop hører til selve vinduet; ::marker til punkterne.
            const pseudos = e === root ? [null, '::backdrop'] : e.tagName === 'LI' ? [null, '::before', '::after', '::marker'] : [null, '::before', '::after'];
            for (const pseudo of pseudos) {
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

test('nyheder', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Nyheder' }).click();
    const dialog = page.locator('dialog.news-dialog');
    await expect(dialog).toBeVisible();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    await snap(page, dir, '01-aaben');

    const x = dialog.locator('.close-btn');
    await x.hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '02-kryds-hover');
    await page.mouse.move(2, 2);

    // Tastaturfokus på krydset (fokus-ringen)
    await x.evaluate(el => (el as HTMLElement).blur());
    await dialog.locator('.news-intro').click();
    await page.keyboard.press('Tab');
    await page.waitForTimeout(250);
    await snap(page, dir, '03-kryds-fokus');

    await dialog.locator('.news-list').evaluate(el => { el.scrollTop = 600; });
    await page.waitForTimeout(250);
    await snap(page, dir, '04-rullet');

    await page.setViewportSize({ width: 600, height: 800 });
    await page.waitForTimeout(300);
    await snap(page, dir, '05-smal');

    await page.setViewportSize({ width: 1280, height: 480 });
    await page.waitForTimeout(300);
    await snap(page, dir, '06-lav');
});
