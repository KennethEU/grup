// Måler den beregnede stil og placering for hvert element i de to vinduer med
// en liste, man flytter rundt i: "Flyt kolonner" (med den låste VIS-række) og
// "Ranger værdier", i ro og med musen over en række. Brugt, da .order-row-
// reglerne flyttede fra vinduer.css ind i reorderModal.css (283. gennemsyn).
// Kør før og efter (og før igen), og sammenlign med tools/compare-styles.mjs,
// som i tools/stil-radio.spec.ts.
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5241 \
//     npx playwright test -c tools/stil.config.ts stil-lister
import { test, expect, Page, Locator } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass } from '../e2e/helpers';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.modal-overlay')!;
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

// Opdigtede navne
const NAMES = ['Anna Holm', 'Bo Lind', 'Clara Dam', 'Dorte Juul', 'Emil Hansen', 'Frida Krag'];
const LEVELS = ['Lav', 'Middel', 'Høj'];
const CSV = 'Navn\tKøn\tNiveau\n' + NAMES.map((n, i) => `${n}\t${i % 2 ? 'M' : 'K'}\t${LEVELS[i % 3]}`).join('\n');

async function calm(page: Page, dialog: Locator) {
    await dialog.locator('h2').evaluate(el => { (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus(); });
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
}

async function hover(page: Page, target: Locator) {
    await target.hover();
    await page.waitForTimeout(300);
}

test('lister', async ({ page, browserName }) => {
    test.setTimeout(240000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil lister', CSV);

    // "Flyt kolonner": VIS-kolonnen låst øverst og to rækker, der kan flyttes
    await page.locator('#col-layout-btn').click();
    let dialog = page.locator('.modal-overlay');
    await expect(dialog.locator('.order-row')).toHaveCount(3);
    await expect(dialog.locator('.pinned-row')).toHaveCount(1);
    await calm(page, dialog);
    await snap(page, dir, '01-flyt');
    await hover(page, dialog.locator('.order-row:not(.pinned-row)').first());
    await snap(page, dir, '02-flyt-hover');
    await hover(page, dialog.locator('.pinned-row'));
    await snap(page, dir, '03-flyt-hover-laast');
    await hover(page, dialog.locator('.order-row').last());
    await snap(page, dir, '04-flyt-hover-sidste');
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-overlay')).toHaveCount(0);

    // "Ranger værdier" på Niveau: tre værdier
    await page.locator('#rank-btn').click();
    dialog = page.locator('.modal-overlay');
    await dialog.locator('#order-col').selectOption('Niveau');
    await expect(dialog.locator('.order-row')).toHaveCount(3);
    await calm(page, dialog);
    await snap(page, dir, '05-ranger');
    await hover(page, dialog.locator('.order-row').first());
    await snap(page, dir, '06-ranger-hover');
    await hover(page, dialog.locator('.order-row').last());
    await snap(page, dir, '07-ranger-hover-sidste');
});
