import { test, expect, Page } from '@playwright/test';
import { createClass } from './helpers';

// 640. gennemsyn (25/12 2026): en ny aftale står nederst i Aftaler-vinduet.
// Med mange aftaler åbnede vinduet øverst, så læreren ikke kunne se den, hun
// lige havde lavet. Åbner hun selv listen, skal den stadig starte øverst.
const N = 40;
const CSV = 'Navn\n' + Array.from({ length: N }, (_, i) => `Elev ${String(i + 1).padStart(2, '0')}`).join('\n');
test.use({ viewport: { width: 1366, height: 680 } });

async function withAgreements(page: Page) {
    await createClass(page, 'Mange aftaler', CSV);
    // Direkte i klassen på skærmen; den nye aftale gemmer dem alle.
    await page.evaluate(() => {
        const { state } = (window as any).appDebug;
        const id = state.currentClass.data.map((r: any) => r._rowId);
        const pairs = (step: number) => Array.from({ length: 15 }, (_, i) => ({ ids: [id[i], id[i + step]] }));
        state.currentClass.separations = pairs(15);
        state.currentClass.togetherGroups = Array.from({ length: 12 }, (_, i) => ({ ids: [id[i], id[i + 17]] }));
        state.currentClass.preferGroups = pairs(18);
    });
}

async function make(page: Page, kind: RegExp) {
    for (const name of ['Elev 38', 'Elev 40']) {
        await page.locator('tbody tr').filter({ has: page.getByText(name, { exact: true }) })
            .locator('.cell-checkbox input').first().check();
    }
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: kind }).click();
}

for (const kind of ['Undgå hinanden', 'Skal sammen', 'Gerne med én af']) {
    test(`en ny aftale kan ses, når listen er lang: ${kind}`, async ({ page }) => {
        await withAgreements(page);
        await make(page, new RegExp(kind));
        if (kind === 'Gerne med én af') {
            const choice = page.getByRole('dialog', { name: kind });
            await choice.getByRole('radio', { name: 'Elev 38' }).check();
            await choice.getByRole('button', { name: 'Lav aftalen' }).click();
        }
        const row = page.locator('.avoid-row').last();
        await expect(row).toContainText('Elev 40');
        await expect(row).toBeInViewport({ ratio: 0.95 });

        // Åbnet fra knappen starter listen øverst som før
        await page.locator('.avoid-modal-close').click();
        await page.locator('#together-list-btn').click();
        await expect(page.locator('.avoid-row').first()).toBeInViewport({ ratio: 0.95 });
        await expect(row).not.toBeInViewport();
    });
}
