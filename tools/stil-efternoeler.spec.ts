// Måler den beregnede stil og placering for hvert element i "Tilføj
// efternøler"-vinduet i fem tilstande (åbent, hover på en elev, en valgt
// elev, rullet liste, lav skærm). Bruges, når vinduets CSS flyttes uden at
// læreren må kunne se det: kør før og efter (og før igen), og sammenlign med
// tools/compare-styles.mjs. Brugt, da efternøler-reglerne flyttede fra
// vinduer.css ind i LatecomerModal.vue (263. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts stil-efternoeler
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass, goToGroups, generateGroups } from '../e2e/helpers';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.modal-overlay[aria-labelledby="dlg-efternoeler"]')!;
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

// 16 opdigtede elever; efter dannelsen tages 10 ud af grupperne (mærket
// "ikke tildelt"), og én meldes fraværende (mærket "fraværende").
const NAMES = ['Asta', 'Bo', 'Cille', 'Dan', 'Ea', 'Frej', 'Gry', 'Hugo',
    'Ida', 'Jens', 'Kaja', 'Lasse', 'Mie', 'Nor', 'Oda', 'Pil'];
const CSV = 'Navn\n' + NAMES.join('\n');

test('efternøler', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil efternøler', CSV);
    await goToGroups(page);
    await generateGroups(page);
    await page.evaluate(() => {
        const state = (window as any).appDebug.state;
        const data = state.currentClass.data;
        const keep = new Set(data.slice(0, 6).map((s: any) => s._rowId));
        state.storedStandardGroups.forEach((g: any) => {
            g.members = g.members.filter((m: any) => keep.has(String(m?.id ?? m)));
        });
        data[0]._excluded = true;
    });
    await page.locator('.toast .toast-close').evaluateAll(els => els.forEach(e => (e as HTMLElement).click()));
    await page.locator('button.action-pill[title="Tilføj efternøler"]').click();
    const dialog = page.locator('.modal-overlay[aria-labelledby="dlg-efternoeler"]');
    await expect(dialog.locator('.badge-returning')).toHaveCount(1);
    await expect(dialog.locator('.badge-new')).toHaveCount(10);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    await snap(page, dir, '01-aaben');

    await dialog.locator('.student-item').nth(1).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '02-elev-hover');

    await dialog.locator('.student-item').nth(2).locator('input').check();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    await snap(page, dir, '03-valgt');

    await dialog.locator('.student-list').evaluate(el => { el.scrollTop = 600; });
    await page.waitForTimeout(250);
    await snap(page, dir, '04-rullet');

    await page.setViewportSize({ width: 1280, height: 480 });
    await page.waitForTimeout(300);
    await snap(page, dir, '05-lav');
});
