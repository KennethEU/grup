// Måler den beregnede stil og placering for hvert element i "Gendan
// grupper"-vinduet i ni tilstande (Fra tekst tom, hover på den anden fane,
// listen skrevet, hover på "Læs listen", en fejl, en læst liste med "Hvem er
// hvem?", "Se efter her" og Fravær, Fravær slået til, Fra kolonne,
// tastaturfokus på en fane). Bruges, når vinduets CSS flyttes uden at læreren
// må kunne se det: kør før og efter (og før igen), og sammenlign med
// tools/compare-styles.mjs. Brugt, da fanerne, "Læs listen" og Fravær-linjen
// flyttede fra vinduer.css ind i RestoreGroupsModal.vue (268. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5241 \
//     npx playwright test -c tools/stil.config.ts stil-gendan
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass, goToGroups, generateGroups, openSaveColumn } from '../e2e/helpers';

async function snap(page: Page, dir: string, label: string) {
    const data = await page.evaluate(() => {
        const out: Record<string, string> = {};
        const root = document.querySelector('.modal-overlay[aria-labelledby="dlg-restore"]')!;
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

// Opdigtede navne; to hedder Emil Hansen, så "Hvem er hvem?" kommer frem.
const CSV = 'Navn\tKøn\n' + ['Anna Holm', 'Emil Hansen', 'Emil Hansen', 'Clara Dam', 'Bo Lind',
    'Ida Krag', 'Noah Berg', 'Liva Juul'].map((n, i) => `${n}\t${i % 2 ? 'M' : 'K'}`).join('\n');

const restoreButton = (page: Page) => page.locator('.action-pill, .pill-btn-sm')
    .filter({ hasText: /^Gendan$/ }).first();

test('gendan', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stil gendan', CSV);
    await goToGroups(page);
    await generateGroups(page);
    // En gemt gruppekolonne, så "Fra kolonne" har noget at vise
    await openSaveColumn(page);
    await page.locator('.modal-content .btn.primary').click();
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
    await page.locator('.toast .toast-close').evaluateAll(els => els.forEach(e => (e as HTMLElement).click()));

    await restoreButton(page).click();
    const dialog = page.locator('.modal-overlay[aria-labelledby="dlg-restore"]');
    await expect(dialog.getByRole('heading', { name: 'Gendan grupper' })).toBeVisible();
    const calm = async () => {
        await dialog.locator('h2').evaluate(el => { (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus(); });
        await page.mouse.move(2, 2);
        await page.waitForTimeout(300);
    };
    await calm();
    await snap(page, dir, '01-tekst-tom');

    // Tekstfeltet med hover og med fokus (300. gennemsyn: .paste-area flyttede)
    await dialog.locator('#rg-text').hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '01b-felt-hover');
    await dialog.locator('#rg-text').focus();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    await snap(page, dir, '01c-felt-fokus');

    await dialog.getByRole('button', { name: 'Fra kolonne' }).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '02-fane-hover');

    await dialog.locator('#rg-text').fill('bare noget tekst uden navne');
    await calm();
    await snap(page, dir, '03-tekst-skrevet');

    await dialog.getByRole('button', { name: 'Læs listen' }).hover();
    await page.waitForTimeout(250);
    await snap(page, dir, '04-laes-hover');

    await dialog.getByRole('button', { name: 'Læs listen' }).click();
    await expect(dialog.locator('.error-box')).toBeVisible();
    await calm();
    await snap(page, dir, '05-fejl');

    await dialog.locator('#rg-text').fill('Gruppe 1\nEmil Hansen\nAnna Holm\nZenia Ukendt\n\nGruppe 2\nClara Dam\nBo Lind\n');
    await dialog.getByRole('button', { name: 'Læs listen' }).click();
    await expect(dialog.getByText('Hvem er hvem?')).toBeVisible();
    await expect(dialog.getByText('Se efter her')).toBeVisible();
    await calm();
    await snap(page, dir, '06-laest');

    await dialog.locator('label.checkline input').check();
    await calm();
    await snap(page, dir, '07-fravaer');

    await dialog.getByRole('button', { name: 'Fra kolonne' }).click();
    await expect(dialog.locator('#rg-col')).toBeVisible();
    await calm();
    await snap(page, dir, '08-kolonne');

    // Tastaturfokus: Shift og focus(), ikke Tab (WebKit springer knapper over)
    await page.keyboard.press('Shift');
    await dialog.getByRole('button', { name: 'Fra tekst' }).focus();
    await page.waitForTimeout(250);
    await snap(page, dir, '09-fane-fokus');
});
