// Måler den beregnede stil og placering for hvert element i "Kopieringsindstillinger"
// (CopyOptionsModal, Kopiér i matrix-visningen): tomt, hover og med flueben.
// Brugt, da .option-box-reglerne flyttede fra vinduer.css ind i komponenten
// (283. gennemsyn). Kør før og efter (og før igen), og sammenlign med
// tools/compare-styles.mjs, som i tools/stil-radio.spec.ts.
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5241 \
//     npx playwright test -c tools/stil.config.ts stil-kopier
import { test, expect, Page, Locator } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass, goToGroups, generateGroups, goToMatrix } from '../e2e/helpers';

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
const CSV = 'Navn\tKøn\n' + ['Anna Holm', 'Bo Lind', 'Clara Dam', 'Dorte Juul', 'Emil Hansen',
    'Frida Krag', 'Gustav Berg', 'Hanne Bach'].map((n, i) => `${n}\t${i % 2 ? 'M' : 'K'}`).join('\n');

async function calm(page: Page, dialog: Locator) {
    await dialog.locator('h2').evaluate(el => { (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus(); });
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
}

test('kopier', async ({ page, browserName }) => {
    test.setTimeout(240000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil kopier', CSV);
    await goToGroups(page);
    await generateGroups(page);
    await goToMatrix(page);
    await generateGroups(page);
    await expect.poll(
        () => page.evaluate(() => !!(window as any).appDebug.state.matrixSourceFingerprint),
        { timeout: 90000 }
    ).toBe(true);

    await page.locator('.floating-action-bar').getByRole('button', { name: /Kopiér/ }).first().click();
    const dialog = page.locator('.modal-overlay');
    await expect(dialog.getByRole('heading', { name: 'Kopieringsindstillinger' })).toBeVisible();
    await calm(page, dialog);
    await snap(page, dir, '01-kopier');
    await dialog.locator('.option-box').hover();
    await page.waitForTimeout(300);
    await snap(page, dir, '02-kopier-hover');
    await dialog.getByRole('checkbox').check();
    await calm(page, dialog);
    await snap(page, dir, '03-kopier-valgt');
});
