import { test, expect } from '@playwright/test';
import { skipGuides, goToGroups, generateGroups } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// EN KLASSE MED ET FELT I FORKERT FORM KAN STADIG ÅBNES OG BRUGES.
//
// Appen skriver altid felterne rigtigt, men lageret kan være rørt af andet.
// Før gjorde ét felt hele klassen ubrugelig: `separations` som objekt gav
// "Fejl ved indlæsning af klasse", en elevrække som `null` væltede
// elevlisten, og `rules` som objekt væltede Grupper-fanen (184. gennemsyn,
// (225); tidyClassFields i classShape.js).
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const NAMES = ['Cecilie', 'Dorte', 'Eva', 'Frej', 'Gorm', 'Hans', 'Ida', 'Jens'];

async function seedAndOpen(page, content) {
    await skipGuides(page);
    await page.goto('/');
    await page.evaluate((content) => {
        localStorage.clear();
        localStorage.setItem('grupdk_classes', JSON.stringify([{
            filename: '3a.csv', name: '3a', last_modified: new Date().toISOString(), content,
        }]));
    }, content);
    await page.reload();
    await page.waitForFunction(() => (window as any).appDebug?.classStore);
    await expect.poll(async () => await page.evaluate(() =>
        (window as any).appDebug.state.currentClass?.filename), { timeout: 15000 }).toBe('3a.csv');
}

test('separations og rules som objekt og en null-række: klassen åbner, og grupperne dannes', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await seedAndOpen(page, {
        data: [null, ...NAMES.map((n, i) => ({ Navn: n, _rowId: 'r' + (i + 1) }))],
        columns: ['Navn'], id_column: 'Navn',
        rules: { a: 1 }, separations: { ids: ['r1', 'r2'] }, preferGroups: 'x',
    });

    await expect(page.locator('td').filter({ hasText: 'Cecilie' }).first()).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(NAMES.length);

    await goToGroups(page);
    await generateGroups(page);
    await expect(page.locator('.group-card')).toHaveCount(2);

    // Næste gem har skrevet klassen i den rigtige form.
    await expect.poll(async () => await page.evaluate(() => {
        const c = JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0].content;
        return [c.data.includes(null), Array.isArray(c.separations), Array.isArray(c.rules)];
    })).toEqual([false, true, true]);
    expect(errors).toEqual([]);
});
