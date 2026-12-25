import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Lærertur (645. gennemsyn, 25/12 2026): en helt ny lærer i en tom browser.
// Kun navne på listen, guiderne slået til, og hun trykker kun på det, skærmen
// selv peger på. Skriver billeder ud; ikke en test med grænser.
//
//   TUR_SHOT=<mappe> E2E_BASE_URL=http://localhost:5197 npx playwright test --config tools/tur.config.ts tur-ny-laerer
const NAMES = ['Anna Holm', 'Mads Ærø', 'Emil Hansen', 'Bo Friis', 'Åse Lind', 'Liva Dam', 'Theo Sen', 'Ida Bjerre',
    'Noah Krog', 'Freja Juhl', 'Oskar Toft', 'Clara Ravn', 'Viggo Lauge', 'Selma Hauge', 'Alfred Bork', 'Ella Skov',
    'Malthe Due', 'Karla Vind', 'August Leth', 'Nora Bek', 'Lauge Holst', 'Asta Brix', 'Storm Kjær'];

test('ny laerer', async ({ page, browserName }) => {
    test.setTimeout(120000);
    const OUT = resolve(process.env.TUR_SHOT || test.info().outputDir, browserName);
    mkdirSync(OUT, { recursive: true });
    page.on('console', m => { if (m.type() === 'error') console.log('KONSOL', m.text()); });
    page.on('pageerror', e => console.log('FEJL', String(e)));
    let n = 0;
    const shot = async (name: string) => {
        await page.waitForTimeout(700);
        await page.screenshot({ path: resolve(OUT, `${String(++n).padStart(2, '0')}-${name}.png`) });
    };
    const guide = async (name: string) => {
        const card = page.locator('.rguide__card');
        for (let i = 1; i < 15 && await card.count(); i++) {
            await shot(`${name}-guide${i}`);
            console.log(name, i, (await card.innerText()).replace(/\n+/g, ' / '));
            await card.getByRole('button', { name: /Næste|Færdig|Kom i gang/ }).click();
            await page.waitForTimeout(300);
        }
    };

    await page.setViewportSize({ width: 1366, height: 660 });
    await page.goto('/');
    await shot('forside');
    await page.getByRole('button', { name: /Indsæt klasseliste/ }).click();
    await shot('import');
    await page.locator('textarea:visible').first().fill(NAMES.join('\n'));
    await shot('indsat');
    const name = page.getByPlaceholder('F.eks. 1.g Dansk');
    await name.fill('2.b Samf');
    await shot('navngivet');
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await page.waitForTimeout(1200);
    await guide('elevliste');
    await shot('elevliste');
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.waitForTimeout(1200);
    await guide('opskrift');
    await shot('opskrift');
    const go = page.locator('dialog.recipe-dialog[open] .recipe__go');
    await (await go.count() ? go : page.locator('.recipe-bar .recipe__go')).click();
    await page.locator('.group-card').first().waitFor();
    await shot('grupper');
    await page.waitForTimeout(3000);
    await shot('grupper-senere');
    await page.getByRole('button', { name: 'Vis for klassen' }).click();
    await shot('vis-for-klassen');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Gem', exact: true }).click();
    await shot('gem-menu');
    await page.keyboard.press('Escape');
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await shot('historik');
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.getByRole('button', { name: 'Aftaler', exact: true }).click();
    await shot('aftaler');
});
