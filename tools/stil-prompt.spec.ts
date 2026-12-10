// Måler den beregnede stil og placering for hvert element i tekstvinduet
// (PromptModal: Ny kolonne, Omdøb klasse, Omdøb kolonne …): tomt, hover på
// feltet, fokus i feltet og med tekst. Brugt, da .input-field-reglerne
// flyttede fra vinduer.css ind i komponenten (300. gennemsyn). Kør før og
// efter (og før igen), og sammenlign med tools/compare-styles.mjs.
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5241 \
//     npx playwright test -c tools/stil.config.ts stil-prompt
import { test, expect, Page, Locator } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass } from '../e2e/helpers';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.modal-overlay[aria-labelledby="dlg-prompt"]')!;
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
            for (const pseudo of [null, '::before', '::after', '::placeholder']) {
                if (pseudo === '::placeholder' && e.tagName !== 'INPUT') continue;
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

async function calm(page: Page, dialog: Locator) {
    await dialog.locator('h2').evaluate(el => { (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus(); });
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
}

test('prompt', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil prompt');

    await page.locator('#add-col-btn').click();
    const dialog = page.locator('.modal-overlay[aria-labelledby="dlg-prompt"]');
    await expect(dialog.getByRole('heading', { name: 'Ny kolonne' })).toBeVisible();
    const field = dialog.getByRole('textbox');
    await calm(page, dialog);
    await snap(page, dir, '01-tom');

    await field.hover();
    await page.waitForTimeout(300);
    await snap(page, dir, '02-felt-hover');

    await field.focus();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
    await snap(page, dir, '03-felt-fokus');

    await field.fill('Niveau');
    await page.waitForTimeout(300);
    await snap(page, dir, '04-skrevet');

    await calm(page, dialog);
    await snap(page, dir, '05-skrevet-uden-fokus');
});
