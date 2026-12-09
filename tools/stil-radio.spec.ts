// Måler den beregnede stil og placering for hvert element i de tre vinduer
// med radioknapper (.radio-option): "Gerne med én af", "Gem som kolonne" med
// emner og "Gem session" med matrix, også når Matrixgrupper er lukket. Bruges,
// når vinduernes CSS flyttes uden at læreren må kunne se det: kør før og efter
// (og før igen), og sammenlign med tools/compare-styles.mjs. Brugt, da
// .radio-option-reglerne flyttede fra vinduer.css ind i komponenterne
// (280. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5241 \
//     npx playwright test -c tools/stil.config.ts stil-radio
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page, Locator } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    createClass, goToGroups, generateGroups, goToMatrix, goToStandard,
    openSaveSession, openSaveColumn, addTopics,
} from '../e2e/helpers';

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

async function hover(page: Page, target: Locator) {
    await target.hover();
    await page.waitForTimeout(300);
}

async function closeDialog(page: Page) {
    await page.locator('.modal-overlay').getByRole('button', { name: 'Annuller' }).click();
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
}

test('radio', async ({ page, browserName }) => {
    test.setTimeout(240000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil radio', CSV);

    // "Gerne med én af": tre elever markeret i elevlisten
    for (const n of ['Anna Holm', 'Bo Lind', 'Clara Dam']) {
        // Lige efter oprettelsen kan Chromium tabe et flueben (tabellen tegnes
        // om), så hvert flueben tjekkes, før det næste sættes
        const box = page.locator('tr').filter({ hasText: n }).locator('.cell-checkbox input').first();
        await expect(async () => {
            await box.check();
            await expect(box).toBeChecked({ timeout: 500 });
        }).toPass();
    }
    for (const n of ['Anna Holm', 'Bo Lind', 'Clara Dam']) {
        await expect(page.locator('tr').filter({ hasText: n }).locator('.cell-checkbox input').first()).toBeChecked();
    }
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: /Gerne med én af/ }).click();
    let dialog = page.locator('.modal-overlay');
    await expect(dialog.getByRole('heading', { name: 'Gerne med én af' })).toBeVisible();
    await expect(dialog.locator('.radio-option')).toHaveCount(3);
    await calm(page, dialog);
    await snap(page, dir, '01-gerne');
    await hover(page, dialog.locator('.radio-option').nth(1));
    await snap(page, dir, '02-gerne-hover');
    await dialog.getByRole('radio', { name: 'Bo Lind' }).check();
    await calm(page, dialog);
    await snap(page, dir, '03-gerne-valgt');
    await closeDialog(page);

    // "Gem som kolonne" med emner: tre formater at vælge mellem
    await goToGroups(page);
    await addTopics(page, ['Klima', 'Energi']);
    await generateGroups(page);
    await openSaveColumn(page);
    dialog = page.locator('.modal-overlay');
    await expect(dialog.locator('.radio-option')).toHaveCount(3);
    await calm(page, dialog);
    await snap(page, dir, '04-kolonne');
    await hover(page, dialog.locator('.radio-option').nth(2));
    await snap(page, dir, '05-kolonne-hover');
    await closeDialog(page);

    // "Gem session" med en matrix: begge valg kan tages
    await goToMatrix(page);
    await generateGroups(page);
    await expect.poll(
        () => page.evaluate(() => !!(window as any).appDebug.state.matrixSourceFingerprint),
        { timeout: 90000 }
    ).toBe(true);
    await openSaveSession(page);
    dialog = page.locator('.modal-overlay');
    await calm(page, dialog);
    await snap(page, dir, '06-session');
    await hover(page, dialog.locator('.radio-option').first());
    await snap(page, dir, '07-session-hover');
    await closeDialog(page);

    // Nye stamgrupper: matrixen er forældet, og Matrixgrupper er lukket med en forklaring
    await goToStandard(page);
    await generateGroups(page);
    await openSaveSession(page);
    dialog = page.locator('.modal-overlay');
    await expect(dialog.locator('.radio-option.disabled')).toBeVisible();
    await expect(dialog.locator('.radio-note')).toBeVisible();
    await calm(page, dialog);
    await snap(page, dir, '08-session-lukket');
    await hover(page, dialog.locator('.radio-option.disabled'));
    await snap(page, dir, '09-session-lukket-hover');
});
