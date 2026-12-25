import { test, expect } from '@playwright/test';
import { createClass, goToGroups, openRecipe } from './helpers';

// Et tryk der starter i et felt og slippes på det slørede overlay (man trækker
// for at markere tekst og overskyder) er IKKE et klik udenfor. Browseren sender
// klikket til overlayet, og vinduet lukkede med det indtastede. Nu tæller kun et
// tryk der både starter og slutter på overlayet (useModalFocus → onBackdropClick).
test('at trække ud af et felt lukker ikke vinduet — et rigtigt klik udenfor gør', async ({ page }) => {
    await createClass(page, 'Traek Udenfor');

    await page.locator('#add-col-btn').click();
    const heading = page.getByRole('heading', { name: 'Ny kolonne' });
    await expect(heading).toBeVisible();

    const input = page.locator('.modal-overlay input[type="text"]');
    await input.fill('Runde 2');
    const box = (await input.boundingBox())!;

    // Ned i feltet, op på overlayet (øverste venstre hjørne er altid overlay).
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await expect(heading).toBeVisible();
    await expect(input).toHaveValue('Runde 2');

    // Den anden vej: ned lidt uden for vinduet, op inde i feltet.
    await page.mouse.move(5, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(heading).toBeVisible();
    await expect(input).toHaveValue('Runde 2');

    // Et almindeligt klik på overlayet lukker stadig.
    await page.mouse.click(5, 5);
    await expect(heading).toBeHidden();
});

// Opskriften er et <dialog> med sin egen vagt (RecipeLayout.vue).
test('opskriften: et tryk på mørket, der slippes i vinduet, lukker det ikke', async ({ page }) => {
    await createClass(page, 'Traek Opskrift');
    await goToGroups(page);
    const dialog = await openRecipe(page);
    const box = (await dialog.locator('.recipe-dialog__head').boundingBox())!;

    await page.mouse.move(5, 5);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    await expect(dialog).toBeVisible();

    // Et rigtigt klik på mørket lukker stadig.
    await page.mouse.click(5, 5);
    await expect(dialog).toHaveCount(0);
});
