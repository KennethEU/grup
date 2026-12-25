import { test, expect } from '@playwright/test';
import { createClassAndGoToGroups, generateGroups, clickGenerate } from './helpers';

// 589. gennemsyn (22/12 2026): motoren tæller kun de grupper, den selv danner.
// Er Gruppe 1 låst, er motorens første gruppe Gruppe 2 på skærmen. Statuslinjen
// i "Se kørslen" skrev motorens tal, så den sagde "gruppe 1", mens eleven
// landede på kortet Gruppe 2. Nu skriver den kortets navn.
test('Afspilningen nævner gruppen med kortets navn, når en gruppe er låst', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Afspilning laast');
    await generateGroups(page);
    const cards = page.locator('.group-card:not(.group-list-leave-active)');
    await cards.first().locator('.lock-btn').click();
    await clickGenerate(page);

    await page.getByTitle('Afspil kørslen', { exact: true }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const status = page.locator('.replay-menu .status');
    for (const step of ['1', '2']) {
        await page.locator('.replay-menu input[type="range"]').fill(step);
        await expect(status).toContainText(`Deler ud · elev ${step} af`);
        // Kortet, hvor den elev, der lige blev lagt, står fremhævet.
        const card = page.locator('.group-card:not(.group-list-leave-active)')
            .filter({ has: page.locator('li.replay-moved') });
        await expect(card).toHaveCount(1);
        const name = (await card.innerText()).match(/Gruppe \d+/)![0];
        expect(name).not.toBe('Gruppe 1');
        await expect(status).toHaveText(new RegExp(`→ ${name}$`));
    }
});
