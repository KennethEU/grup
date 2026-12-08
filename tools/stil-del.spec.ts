// Måler den beregnede stil og placering for hvert element i Del-menuen
// (ShareMenu.vue) i otte tilstande: åben på stamgrupperne, hover og
// tastaturfokus på et menupunkt, åben på matrix (med valget af gruppesæt),
// hover og fokus på et felt i valget, et andet felt valgt, og smal skærm.
// Bruges, når Del-menuens CSS flyttes uden at læreren må kunne se det: kør
// før og efter (og før igen), og sammenlign med tools/compare-styles.mjs.
// Brugt, da Del-menuens regler flyttede fra app.css ind i ShareMenu.vue
// (259. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts stil-del
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass, goToGroups, generateGroups, setGroupSize, goToMatrix, closeRecipe } from '../e2e/helpers';

const names = ['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'];
const CSV = 'Navn\tKøn\n' + names.map((n, i) => [n, i % 2 ? 'M' : 'K'].join('\t')).join('\n');

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.share-menu')!;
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
        for (const e of [root, ...Array.from(root.querySelectorAll('*'))]) {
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

async function openShare(page: Page) {
    await page.getByRole('button', { name: 'Del', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Del grupperne' })).toBeVisible();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
}

test('del', async ({ page, browserName }) => {
    test.setTimeout(180000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stildel', CSV);
    await goToGroups(page);
    await setGroupSize(page, 3);
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    let n = 0; const L = (s: string) => String(++n).padStart(2, '0') + '-' + s;

    await openShare(page);
    const menu = page.locator('.share-menu');
    await snap(page, dir, L('stam-aaben'));

    await menu.locator('.share-item').first().hover();
    await page.waitForTimeout(250);
    await snap(page, dir, L('stam-hover'));
    await page.mouse.move(2, 2);

    // Tastaturfokus (fokus-ringen) på det første menupunkt. Ikke Tab: WebKit
    // springer knapper over med Tab, og menuen lukker, når fokus forlader den.
    await page.keyboard.press('Shift');
    await menu.locator('.share-item').first().focus();
    await page.waitForTimeout(250);
    await snap(page, dir, L('stam-fokus'));
    await page.keyboard.press('Escape');

    await goToMatrix(page);
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    await openShare(page);
    await expect(menu.locator('.seg')).toBeVisible();
    await snap(page, dir, L('matrix-aaben'));

    const opts = menu.locator('.seg-opt');
    await opts.nth(0).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, L('matrix-seg-hover'));
    await page.mouse.move(2, 2);

    await opts.nth(2).click();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    await snap(page, dir, L('matrix-begge'));

    // Tastaturfokus i valget: piletasten flytter til et andet felt
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(250);
    await snap(page, dir, L('matrix-seg-fokus'));

    await page.setViewportSize({ width: 600, height: 800 });
    await page.waitForTimeout(300);
    await snap(page, dir, L('smal'));
});
