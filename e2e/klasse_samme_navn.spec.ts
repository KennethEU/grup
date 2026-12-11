import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// En ny klasseliste med samme navn som en klasse, der findes, må ikke give to
// ens navne i klassemenuen. Så kan læreren ikke se, hvilken "3.a" der har
// regler og rangering, og sletter måske den forkerte (341. gennemsyn).
test('en ny liste med et navn, der findes, får et tal bag navnet', async ({ page }) => {
    await createClass(page, '3.a');

    await page.getByText('Import & backup').first().click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('3.a');
    await page.locator('textarea:visible').first().fill('Navn\nOle\nPia\nRasmus\nSara');
    await page.getByRole('button', { name: /Opret klasse/i }).click();

    await expect(page.getByText('Den nye hedder "3.a (2)"', { exact: false })).toBeVisible({ timeout: 10000 });
    const names = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: { name: string }) => c.name));
    expect(names).toEqual(['3.a', '3.a (2)']);
});
