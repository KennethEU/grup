import { test, expect, Page } from '@playwright/test';
import { createClass } from './helpers';

// 518. gennemsyn, 19/12 2026: "Erstat elevlisten" med fuldt lager. Før kom
// to røde beskeder: den almene om fuldt lager og klassens egen korte tekst
// "Lagerplads fuld! Slet nogle klasser." ved knappen. Læreren blev stående
// på Import med teksten, og udsnittet sagde nu "8 elever bliver · 0 nye",
// fordi listen allerede var skiftet på skærmen. Nu som enhver anden ændring
// i elevlisten: listen står på skærmen, én rød besked, ingen grøn
// kvittering, og visningen går til elevlisten. Navnene er opdigtede.

/** Fyld lageret, så der kun er `room` tegn tilbage (som lager_fuldt_klasser). */
async function fillStorage(page: Page, room: number) {
    await page.evaluate((room) => {
        let lo = 0, hi = 6_000_000;
        while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            try { localStorage.setItem('e2e_fyld', 'x'.repeat(mid)); lo = mid; }
            catch { hi = mid; }
        }
        localStorage.setItem('e2e_fyld', 'x'.repeat(Math.max(0, lo - room)));
    }, room);
}

const storedNames = (p: Page) => p.evaluate(() =>
    JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content?.data?.map((r: any) => r.Navn));
const screenNames = (p: Page) => p.evaluate(() =>
    (window as any).appDebug.state.currentClass.data.map((r: any) => r.Navn));

test('Erstat elevlisten med fuldt lager: én rød besked, og den nye liste står i elevlisten', async ({ page }) => {
    await createClass(page, 'Fuld erstat', 'Navn\tKøn\nEmil Hansen\td\nAnna Berg\tp\nBo Dahl\td');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const list = ['Emil Hansen', 'Anna Berg', 'Emil Berg', 'Ida Lund', 'Karl Holm', 'Lea Vang', 'Mads Ry', 'Nora Krog'];
    await page.locator('textarea:visible').first().fill(list.join('\n'));
    await expect(page.locator('.replace-preview .paste-preview__summary')).toHaveText(/2 elever bliver · 6 nye · 1 forsvinder/);

    await fillStorage(page, 20);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();

    await expect(page.locator('.toast.error', { hasText: 'lagerplads er fuld' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(1);
    await expect(page.locator('.toast.success')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.navView)).toBe('class');
    await expect(page.locator('tbody tr')).toHaveCount(list.length);
    expect(await screenNames(page)).toEqual(list);
    // Lageret har den gamle liste, som beskeden siger.
    expect(await storedNames(page)).toEqual(['Emil Hansen', 'Anna Berg', 'Bo Dahl']);
    // Den korte tekst står ikke længere ved knappen på Import.
    await expect(page.getByText(/^Browserens lagerplads er fuld\. Slet gamle sessioner/)).toHaveCount(0);
});
