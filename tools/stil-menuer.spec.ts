// Måler den beregnede stil og placering for hvert element i de to menuer på
// bundbjælken, der ikke er Del: "Optag og afspil" (ReplayMenu.vue) og
// kørselshistorikken (RunHistoryMenu.vue). Tilstande: afspilleren sat på
// pause, hover på en knap, tastaturfokus på en knap; kørselshistorikken
// åben, hover og fokus på en kørsel, en anden kørsel valgt (prikken) og
// spørgsmålet med Tilbage og Hent, med hover på begge.
// Bruges, når menuernes CSS flyttes uden at læreren må kunne se det: kør
// før og efter (og før igen), og sammenlign med tools/compare-styles.mjs.
// Brugt, da menuernes regler flyttede fra app.css ind i komponenterne
// (261. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5211 \
//     npx playwright test -c tools/stil.config.ts stil-menuer
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass, goToGroups, generateGroups, stepGroupSize, closeRecipe } from '../e2e/helpers';

const names = ['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'];
const CSV = 'Navn\tKøn\n' + names.map((n, i) => [n, i % 2 ? 'M' : 'K'].join('\t')).join('\n');

async function snap(page: Page, dir: string, sel: string, label: string) {
    const data = await page.evaluate((sel) => {
        const out: Record<string, string> = {};
        const root = document.querySelector(sel)!;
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
    }, sel);
    writeFileSync(join(dir, label + '-stil.json'), JSON.stringify(data));
}

const settle = (page: Page) => page.waitForTimeout(350);

test('menuer', async ({ page, browserName }) => {
    test.setTimeout(240000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stilmenuer', CSV);
    await goToGroups(page);
    await generateGroups(page);
    await stepGroupSize(page, 1);
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    let n = 0; const L = (s: string) => String(++n).padStart(2, '0') + '-' + s;

    // ── Optag og afspil ──
    await page.locator('.replay-anchor .action-pill').click();
    const rm = page.locator('.replay-menu');
    await expect(rm.locator('.play-toggle')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.replay?.playing)).toBe(true);
    await rm.locator('.play-toggle').click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.replay?.playing)).toBe(false);
    // Spol til start, så status og knapper står ens fra kørsel til kørsel
    const restart = rm.locator('.btn').first();
    if (await restart.isEnabled()) await restart.click();
    await page.mouse.move(2, 2);
    await settle(page);
    await snap(page, dir, '.replay-menu', L('afspil-pause'));

    await rm.locator('.btn').last().hover();
    await settle(page);
    await snap(page, dir, '.replay-menu', L('afspil-hover'));
    await page.mouse.move(2, 2);

    await page.keyboard.press('Shift');
    await rm.locator('.play-toggle').focus();
    await settle(page);
    await snap(page, dir, '.replay-menu', L('afspil-fokus'));
    await page.keyboard.press('Escape');
    await expect(rm).toBeHidden();
    await expect.poll(() => page.evaluate(() => !!(window as any).appDebug.state.replay)).toBe(false).catch(() => {});

    // ── Kørselshistorik ──
    await page.locator('.run-history-anchor .action-pill').click();
    const run = page.locator('.run-menu');
    await expect(run).toBeVisible();
    await page.mouse.move(2, 2);
    await settle(page);
    await snap(page, dir, '.run-menu', L('koersel-aaben'));

    const chips = run.locator('.chip');
    await chips.last().hover();
    await settle(page);
    await snap(page, dir, '.run-menu', L('koersel-hover'));
    await page.mouse.move(2, 2);

    await page.keyboard.press('Shift');
    await chips.last().focus();
    await settle(page);
    await snap(page, dir, '.run-menu', L('koersel-fokus'));

    await chips.last().click();
    await page.mouse.move(2, 2);
    await settle(page);
    await snap(page, dir, '.run-menu', L('koersel-valgt'));

    if (await run.locator('.k-back').isVisible().catch(() => false)) {
        await run.locator('.k-back').hover();
        await settle(page);
        await snap(page, dir, '.run-menu', L('koersel-tilbage-hover'));
        await run.locator('.btn-primary-confirm').hover();
        await settle(page);
        await snap(page, dir, '.run-menu', L('koersel-hent-hover'));
    }

    // ── "Se kørslen" (før afspilningen): efter en hentet kørsel passer
    // optagelsen ikke længere, så menuen åbner med knappen og en forklaring.
    if (await run.locator('.btn-primary-confirm').isVisible().catch(() => false)) {
        await run.locator('.btn-primary-confirm').click();
    }
    await expect(run).toBeHidden();
    await page.locator('.replay-anchor .action-pill').click();
    await page.mouse.move(2, 2);
    await settle(page);
    await expect(rm).toBeVisible();
    if (await rm.locator('.start').isVisible().catch(() => false)) {
        await snap(page, dir, '.replay-menu', L('afspil-start'));
        await rm.locator('.start').hover();
        await settle(page);
        await snap(page, dir, '.replay-menu', L('afspil-start-hover'));
        // Knappen står slået fra her. Slås den til i DOM'en, kan dens
        // hover-farve også måles.
        await page.mouse.move(2, 2);
        await page.evaluate(() => document.querySelector('.replay-menu .start')!.removeAttribute('disabled'));
        await rm.locator('.start').hover();
        await settle(page);
        await snap(page, dir, '.replay-menu', L('afspil-start-slaaet-til-hover'));
    }
});
