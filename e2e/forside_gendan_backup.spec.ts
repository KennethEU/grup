import { test, expect } from '@playwright/test';
import { createClass, gotoAppReady } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FORSIDEN HAR EN VEJ TIL BACKUPPEN (285. gennemsyn, 9/12 2026).
//
// Backup-filen bruges, når browseren er tom: en ny computer eller ryddede
// browserdata. Dér ser læreren kun forsiden ("Ingen klasse valgt"), og den
// tilbød før kun at indsætte en klasseliste eller prøve testdata. Vejen til
// at gendanne stod kun under Import & backup → "Upload fil eller gendan backup".
// Nu står linket "Har du en backup-fil? Gendan den her" på forsiden og åbner
// netop den side, også hvis læreren sidst stod på Eksportér.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('Tom browser: linket på forsiden åbner gendannelsen, og backuppen kommer ind', async ({ page }) => {
    await createClass(page, '2.b Samfundsfag');

    // Lav en backup gennem knappen. Blobben fanges i stedet for at blive downloadet.
    await page.evaluate(() => {
        (window as any).__blobs = [];
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return original(b); };
        HTMLAnchorElement.prototype.click = function () {};
    });
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect.poll(async () => await page.evaluate(() => (window as any).__blobs.length),
        { timeout: 15000 }).toBeGreaterThan(0);
    const backup = await page.evaluate(async () => await (window as any).__blobs.at(-1).text());

    // En tom browser: alt er væk. Også sessionStorage, for siden 516. åbner
    // F5 den fane, læreren stod på (her Import & backup). En ny computer har
    // ingen af de to lagre, så den lander på forsiden.
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await gotoAppReady(page);
    await expect(page.getByRole('heading', { name: 'Ingen klasse valgt' })).toBeVisible();

    // Læreren kigger først under Eksportér og går så tilbage til forsiden:
    // linket skal alligevel lande på Importér.
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.locator('.nav-tab').filter({ hasText: 'Oversigt' }).click();

    await page.getByRole('button', { name: 'Har du en backup-fil? Gendan den her' }).click();
    await expect(page.getByRole('button', { name: 'Upload fil eller gendan backup' }))
        .toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Importér', exact: true }))
        .toHaveAttribute('aria-pressed', 'true');

    await page.setInputFiles('input[type=file]', {
        name: 'grupdk_backup_2026-12-09.json',
        mimeType: 'application/json',
        buffer: Buffer.from(backup, 'utf-8'),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await expect(page.locator('.toast').filter({ hasText: '1 klasse gendannet' })).toBeVisible({ timeout: 15000 });
    // Klassen er valgt bagefter: klassemenuen bærer dens navn.
    await expect(page.locator('.class-name')).toHaveText('2.b Samfundsfag');
});

// Indsæt-genvejen ved siden af skal stadig åbne "Indsæt tekst / Excel".
test('Indsæt-genvejen på forsiden åbner stadig Indsæt tekst / Excel', async ({ page }) => {
    await gotoAppReady(page);
    await page.getByRole('button', { name: 'Har du en backup-fil? Gendan den her' }).click();
    await expect(page.getByRole('button', { name: 'Upload fil eller gendan backup' }))
        .toHaveAttribute('aria-pressed', 'true');
    await page.locator('.nav-tab').filter({ hasText: 'Oversigt' }).click();
    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await expect(page.getByRole('button', { name: 'Indsæt tekst / Excel' }))
        .toHaveAttribute('aria-pressed', 'true');
});
