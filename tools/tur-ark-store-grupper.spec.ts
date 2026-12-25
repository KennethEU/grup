import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClass, goToGroups, closeRecipe, clickGenerate } from '../e2e/helpers';

// "Vis for klassen" med FÅ, STORE grupper (598. gennemsyn, 23/12 2026).
// Et stort hold med mange stamgrupper giver få matrixgrupper på 20 til 60
// elever, når matrixen tager én fra hver. Målingen lægger grupperne direkte i
// state og skriver skrift, spalter og rulning ud for fire skærme.
// Ikke en test med grænser.
//
// Målt 23/12 ved 1366×768, før og efter navnespalterne (ens i tre browsere):
// 1×27 13 → 24 px, 2×27 13 → 23 px, 3×27 13 → 19 px, og 2×60 rullede ca.
// 600 px og står nu i ét billede med 15,5 px. 4×27 og 5×27 er uændrede
// (13 px): fire grupper fylder bredden, og spalterne bliver for smalle.
// Grupper på op til 14 er uændrede. WebKit kan skrive "ResizeObserver loop"
// i konsollen, når vinduet skifter størrelse; det gjorde den også før.
//
//   npx vite --port 5297 --strictPort   (i en ren kopi)
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5297 npx playwright test --config tools/tur.config.ts tur-ark-store-grupper
const C = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'testdata', 'realistisk_klasse.json'), 'utf8'));
const names: string[] = Array.from({ length: 135 }, (_, i) =>
    C.rows[i % C.rows.length].Navn + ['', ' B', ' C', ' D', ' E'][Math.floor(i / C.rows.length)]);
const CASES: [number, number][] = [[1, 27], [2, 14], [2, 27], [2, 60], [3, 10], [3, 20], [3, 27], [4, 7], [4, 20], [4, 27], [4, 30], [5, 20], [5, 27], [6, 15], [6, 20], [8, 12], [8, 15]];
const SCREENS = [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]];

test('arket med få, store grupper', async ({ page, browserName }) => {
    test.setTimeout(300000);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await createClass(page, 'Stort hold', 'Navn\n' + names.join('\n'));
    await goToGroups(page);
    await clickGenerate(page);
    await closeRecipe(page).catch(() => {});
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('.group-card').first()).toBeVisible();
    for (const [n, size] of CASES) {
        const out: string[] = [];
        await page.evaluate(async ([n, size]) => {
            const { reactiveState: s } = await import('/src/js/modules/reactiveState.js' as any);
            const ids = s.currentClass.data.map((r: any) => String(r._rowId));
            s.storedStandardGroups = Array.from({ length: n }, (_, g) => ({ name: `Group ${g + 1}`, members: ids.slice(g * size, (g + 1) * size) }));
        }, [n, size]);
        for (const [width, height] of SCREENS) {
            await page.setViewportSize({ width, height });
            await page.getByRole('button', { name: /Vis for klassen/ }).click();
            await page.waitForFunction(() => document.querySelector('.show')?.getAttribute('style')?.includes('--fit'));
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
            out.push(await page.evaluate(() => {
                const el = document.querySelector('.show') as HTMLElement;
                const list = el.querySelector('.show__names') as HTMLElement;
                const cols = getComputedStyle(el.querySelector('.show__grid')!).gridTemplateColumns.split(' ').length;
                const spalter = new Set([...list.children].map(li => Math.round(li.getBoundingClientRect().left))).size;
                const over = el.scrollHeight - el.clientHeight;
                return `fit ${el.style.getPropertyValue('--fit')} ${parseFloat(getComputedStyle(list).fontSize).toFixed(1)}px k${cols} s${spalter}${over > 1 ? ` RULLER ${over}` : ''}`;
            }));
            if (process.env.TUR_SHOT) await page.screenshot({ path: `${process.env.TUR_SHOT}/ark-${browserName}-${n}x${size}-${width}.png` });
            await page.keyboard.press('Escape');
            await expect(page.locator('.show')).toHaveCount(0);
        }
        console.log(`[${browserName}] ${n}×${size}: ${out.join(' | ')}`);
    }
    console.log('konsolfejl:', errors.length, errors.slice(0, 3));
});
