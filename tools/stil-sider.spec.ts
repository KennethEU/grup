// Måler den beregnede stil og placering for hvert element på de tre sider
// med PageLayout: Pædagogisk guide, Privatliv & GDPR og Om programmet. Bruges,
// når sidernes CSS flyttes uden at læreren må kunne se det: kør før og
// efter (og før igen), og sammenlign med tools/compare-styles.mjs. Brugt, da
// de globale .card-regler i style.css blev fjernet (265. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts stil-sider
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.card')!.parentElement!;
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

test('sider', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');

    const pages: [string, string][] = [
        ['Pædagogisk guide', '01-guide'],
        ['Privatliv & GDPR', '02-gdpr'],
        ['Om programmet', '03-om'],
    ];
    for (const [name, label] of pages) {
        await page.getByRole('button', { name, exact: true }).click();
        await expect(page.locator('.card')).toHaveCount(1);
        await page.mouse.move(2, 2);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.waitForTimeout(400);
        await snap(page, dir, label);
    }
});
