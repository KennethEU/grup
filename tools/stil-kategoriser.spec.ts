// Måler den beregnede stil og placering for hvert element i "Kategorisér
// data"-vinduet i syv tilstande (åbent uden kilde, med mange værdier, hover
// på en værdi, en valgt værdi, hover på den valgte, en regel mere med en
// spærret værdi, tastaturfokus på en værdi). Bruges, når vinduets CSS
// flyttes uden at læreren må kunne se det: kør før og efter (og før igen),
// og sammenlign med tools/compare-styles.mjs. Brugt, da værdivælgerens
// regler flyttede fra vinduer.css ind i CategoryModal.vue (264. gennemsyn).
// Tilstand 8 og 9 (hover på "+ Tilføj regel" og på krydset) kom til i 291.
// gennemsyn, da .btn.dashed og .btn-icon.delete flyttede samme vej.
// Tilstand 10 og 11 (hover og fokus i feltet "ny kategori") kom til i 295.
// gennemsyn, da .map-input og .field-hint flyttede samme vej.
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts stil-kategoriser
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass } from '../e2e/helpers';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.modal-overlay[aria-labelledby="dlg-kategoriser"]')!;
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

// 30 opdigtede elever med hver sin "Kode", så værdivælgeren skal rulle.
const ROWS = Array.from({ length: 30 }, (_, i) => `Elev ${i + 1}\tK${String(i + 1).padStart(2, '0')}`);
const CSV = 'Navn\tKode\n' + ROWS.join('\n');

test('kategorisér', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil kategorisér', CSV);
    await page.locator('.toast .toast-close').evaluateAll(els => els.forEach(e => (e as HTMLElement).click()));

    await page.locator('#cat-btn').click();
    const dialog = page.locator('.modal-overlay[aria-labelledby="dlg-kategoriser"]');
    await expect(dialog.getByRole('heading', { name: 'Kategorisér data' })).toBeVisible();
    // Fokus væk fra navnefeltet (autofocus), så det ikke blinker forskelligt
    await dialog.locator('h2').evaluate(el => { (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus(); });
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    await snap(page, dir, '01-uden-kilde');

    await dialog.locator('#kat-kilde').selectOption('Kode');
    const chips = dialog.locator('.mapping-row').first().locator('.value-chip');
    await expect(chips).toHaveCount(30);
    await dialog.locator('h2').focus();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    await snap(page, dir, '02-vaerdier');

    await chips.nth(1).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '03-hover');

    await chips.nth(2).click();
    await dialog.locator('h2').focus();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    await snap(page, dir, '04-valgt');

    await chips.nth(2).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '05-valgt-hover');

    await dialog.locator('.btn.dashed').click();
    const second = dialog.locator('.mapping-row').nth(1).locator('.value-chip');
    await expect(second.nth(2)).toBeDisabled();
    await dialog.locator('h2').focus();
    await second.nth(2).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '06-spaerret');

    // Tastaturfokus: Shift og focus(), ikke Tab (WebKit springer knapper over)
    await page.mouse.move(2, 2);
    await page.keyboard.press('Shift');
    await second.nth(4).focus();
    await page.waitForTimeout(250);
    await snap(page, dir, '07-fokus');

    // "+ Tilføj regel" og krydset med musen over (291. gennemsyn, da
    // .btn.dashed og .btn-icon.delete flyttede ind i komponenten)
    await dialog.locator('h2').focus();
    await dialog.locator('.btn.dashed').hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '08-tilfoej-hover');

    await dialog.locator('.mapping-row').nth(1).locator('.btn-icon.delete').hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '09-kryds-hover');

    // Feltet "ny kategori" med musen over og med fokus (295. gennemsyn, da
    // .map-input flyttede ind i komponenten)
    await dialog.locator('h2').focus();
    await dialog.locator('.mapping-row').first().locator('.map-input').hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '10-felt-hover');

    await page.mouse.move(2, 2);
    await dialog.locator('.mapping-row').first().locator('.map-input').focus();
    await page.waitForTimeout(250);
    await snap(page, dir, '11-felt-fokus');
});
