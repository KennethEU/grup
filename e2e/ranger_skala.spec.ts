import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, openRecipe, closeRecipe } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Ranger værdier: forslaget og "Uden for skalaen" (424., 428. og 430. gennemsyn).
//
// 424: Ranger foreslog alfabetisk (Høj, Lav, Middel) og åbnede på Køn.
// Trykkede læreren bare "Gem rækkefølge", regnede Balancér, Ensartede og Saml
// med Lav i midten. Nu åbner vinduet på kolonnen, der ligner en skala, og
// foreslår Lav, Middel, Høj.
// 428: en kolonne fra Kategorisér foreslås i reglernes rækkefølge.
// 430: en værdi kan sættes uden for skalaen og bliver dér.
// 18/12 (Kenneths valg): forslaget sætter ukendte værdier som "Andet" uden
// for skalaen fra start. Nederst på skalaen var de det højeste trin.
// Navnene er opdigtede.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CSV =
    'Navn\tKøn\tNiveau\n' +
    'Anna\tPige\tLav\nBo\tDreng\tMiddel\nCarl\tDreng\tHøj\nDorte\tPige\tLav\n' +
    'Emil\tDreng\tMiddel\nFrida\tPige\tHøj\nGustav\tDreng\tAndet\nHanne\tPige\tAndet';

const cls = (page: Page) => page.evaluate(() => {
    const c = (window as any).appDebug.state.currentClass;
    return JSON.parse(JSON.stringify({ columnOrders: c.columnOrders || {}, scaleNotes: c.scaleNotes || {} }));
});

async function openRanger(page: Page) {
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('#rank-btn').click();
    await expect(page.getByRole('heading', { name: 'Ranger værdier' })).toBeVisible();
}

test('424: Ranger åbner på kolonnen med skalaord og foreslår Lav, Middel, Høj', async ({ page }) => {
    await createClass(page, 'Skala E2E', CSV);
    await openRanger(page);

    // Ikke Køn, som står først.
    await expect(page.locator('#order-col')).toHaveValue('Niveau');
    // Kendte ord i stigende orden, det ukendte "Andet" uden for skalaen.
    await expect(page.locator('.order-row .col-name')).toHaveText(['Lav', 'Middel', 'Høj']);
    await expect(page.locator('.outside-row .col-name')).toHaveText(['Andet']);

    // Køn har ingen skalaord: alfabetisk som før.
    await page.locator('#order-col').selectOption('Køn');
    await expect(page.locator('.order-row .col-name')).toHaveText(['Dreng', 'Pige']);
    await page.locator('#order-col').selectOption('Niveau');

    await page.getByRole('button', { name: 'Gem rækkefølge' }).click();
    const saved = await cls(page);
    expect(saved.columnOrders.Niveau).toEqual(['Lav', 'Middel', 'Høj']);
    expect(saved.scaleNotes.Niveau.outside).toEqual(['Andet']);
});

test('428: en kolonne fra Kategorisér foreslås i reglernes rækkefølge med "Andet" uden for skalaen', async ({ page }) => {
    await createClass(page, 'Kategori-skala E2E',
        'Navn\tPoint\nAnna\t1\nBo\t2\nCarl\t3\nDorte\t4\nEmil\t5\nFrida\t1');

    await page.locator('#cat-btn').click();
    await page.locator('#kat-kilde').selectOption('Point');
    await page.locator('#kat-navn').fill('Medalje');
    // Bronze, Sølv, Guld som regel 1, 2 og 3. Alfabetisk ville give Bronze,
    // Guld, Sølv, og "Andet" (5) ville stå øverst.
    const labels = ['Bronze', 'Sølv', 'Guld'];
    for (let i = 0; i < labels.length; i++) {
        if (i > 0) await page.locator('.btn.dashed').click();
        const row = page.locator('.mapping-row').nth(i);
        await row.locator('.value-chip').filter({ hasText: String(i + 1) }).click();
        await row.locator('.map-input.label').fill(labels[i]);
    }
    await page.getByRole('button', { name: 'Opret kolonne' }).click();
    await expect(page.locator('th').filter({ hasText: 'Medalje' })).toBeVisible();

    await page.locator('#rank-btn').click();
    await page.locator('#order-col').selectOption('Medalje');
    await expect(page.locator('.order-row .col-name')).toHaveText(['Bronze', 'Sølv', 'Guld']);
    await expect(page.locator('.outside-row .col-name')).toHaveText(['Andet']);

    // Kun et forslag: kolonnen er ikke rangeret, før læreren gemmer.
    const before = await cls(page);
    expect(before.columnOrders.Medalje).toBeUndefined();
    expect(before.scaleNotes.Medalje?.outside).toBeUndefined();

    // Og forslaget overlever en genindlæsning.
    await page.getByRole('button', { name: 'Annuller' }).click();
    await page.reload();
    await openRanger(page);
    await page.locator('#order-col').selectOption('Medalje');
    await expect(page.locator('.order-row .col-name')).toHaveText(['Bronze', 'Sølv', 'Guld']);
    await expect(page.locator('.outside-row .col-name')).toHaveText(['Andet']);
});

// Advarslen fra motoren om værdier uden for rækkefølgen, i opskriften.
const offNote = (page: Page) => page.locator('dialog.recipe-dialog[open] .gh-hint')
    .filter({ hasText: 'som ikke står i rækkefølgen' });

test('430: en værdi uden for skalaen bliver dér, og motoren klager ikke over den', async ({ page }) => {
    // Lang tur: opskriften tre gange, Ranger to gange og en genindlæsning.
    test.setTimeout(60_000);
    await createClass(page, 'Udenfor E2E', CSV);
    // Rangeret uden "Andet", som en ældre rangering: "Andet" er så en værdi,
    // ingen har taget stilling til, og opskriften siger det.
    await page.evaluate(() => {
        const c = (window as any).appDebug.state.currentClass;
        c.columnOrders = { Niveau: ['Lav', 'Middel', 'Høj'] };
        c.rules = [{ type: 'minimizediff', column: 'Niveau', value: '' }];
    });
    await goToGroups(page);
    await openRecipe(page);
    await expect(offNote(page)).toBeVisible();
    await expect(offNote(page)).toContainText('Andet');
    await closeRecipe(page);

    // I Ranger står "Andet" som ny værdi nederst på skalaen. Læreren tager
    // den ud.
    await openRanger(page);
    await expect(page.locator('.order-row .col-name')).toHaveText(['Lav', 'Middel', 'Høj', 'Andet']);
    await page.getByRole('button', { name: 'Tag Andet ud af skalaen' }).click();
    await expect(page.locator('.order-row .col-name')).toHaveText(['Lav', 'Middel', 'Høj']);
    await expect(page.locator('.outside-heading')).toHaveText('Uden for skalaen');
    await expect(page.locator('.outside-row .col-name')).toHaveText(['Andet']);
    await expect(page.locator('.order-row .rank')).toHaveText(['1', '2', '3']);
    await page.getByRole('button', { name: 'Gem rækkefølge' }).click();

    const saved = await cls(page);
    expect(saved.columnOrders.Niveau).toEqual(['Lav', 'Middel', 'Høj']);
    expect(saved.scaleNotes.Niveau.outside).toEqual(['Andet']);

    // Opskriften klager ikke længere, med det samme. Rækkefølgen, motoren
    // får, er den samme som før (Lav, Middel, Høj), så det er noten om
    // "Andet", der skal gøre tjekket forældet (outsideScalePlain).
    await goToGroups(page);
    await openRecipe(page);
    // Motorens tjek svarer i en tråd. Vent på det, før fraværet tælles.
    await page.waitForTimeout(1500);
    await expect(offNote(page)).toHaveCount(0);
    await closeRecipe(page);

    // Næste gang er "Andet" stadig uden for skalaen, ikke en ny værdi på den.
    // Også efter en genindlæsning, og opskriften klager stadig ikke.
    // Fra Elevliste, så opskriften ikke står åben efter genindlæsningen.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.reload();
    await openRanger(page);
    await expect(page.locator('.order-row .col-name')).toHaveText(['Lav', 'Middel', 'Høj']);
    await expect(page.locator('.outside-row .col-name')).toHaveText(['Andet']);
    await page.getByRole('button', { name: 'Annuller' }).click();
    await goToGroups(page);
    await openRecipe(page);
    await page.waitForTimeout(1500);
    await expect(offNote(page)).toHaveCount(0);
    await closeRecipe(page);

    // Tilbage på skalaen: nederst, og noten forsvinder.
    await openRanger(page);
    await page.getByRole('button', { name: 'Tag Andet med på skalaen' }).click();
    await expect(page.locator('.order-row .col-name')).toHaveText(['Lav', 'Middel', 'Høj', 'Andet']);
    await expect(page.locator('.outside-row')).toHaveCount(0);
    await page.getByRole('button', { name: 'Gem rækkefølge' }).click();
    const back = await cls(page);
    expect(back.columnOrders.Niveau).toEqual(['Lav', 'Middel', 'Høj', 'Andet']);
    expect(back.scaleNotes.Niveau).toBeUndefined();
});

test('430: "Gem rækkefølge" kræver mindst to værdier på skalaen', async ({ page }) => {
    await createClass(page, 'Udenfor-to E2E', CSV);
    await openRanger(page);
    const scale = page.locator('.order-row .col-name');
    // "Andet" står allerede uden for skalaen (forslaget).
    await expect(scale).toHaveText(['Lav', 'Middel', 'Høj']);
    await page.getByRole('button', { name: 'Tag Høj ud af skalaen' }).click();
    await expect(scale).toHaveText(['Lav', 'Middel']);
    await expect(page.getByRole('button', { name: 'Gem rækkefølge' })).toBeEnabled();
    await page.getByRole('button', { name: 'Tag Middel ud af skalaen' }).click();
    // Listen bliver stående, så værdierne kan tages tilbage.
    await expect(scale).toHaveText(['Lav']);
    await expect(page.locator('.outside-row .col-name')).toHaveText(['Andet', 'Høj', 'Middel']);
    await expect(page.getByText('Der skal stå mindst to værdier på skalaen.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Gem rækkefølge' })).toBeDisabled();
    await page.getByRole('button', { name: 'Tag Middel med på skalaen' }).click();
    await expect(page.getByRole('button', { name: 'Gem rækkefølge' })).toBeEnabled();
});

test('430: "Fjern rangering" tager værdierne uden for skalaen med, og "Fortryd" lægger dem tilbage', async ({ page }) => {
    await createClass(page, 'Udenfor-fjern E2E', CSV);
    await openRanger(page);
    // "Andet" står uden for skalaen fra start (forslaget).
    await expect(page.locator('.outside-row .col-name')).toHaveText(['Andet']);
    await page.getByRole('button', { name: 'Gem rækkefølge' }).click();

    await page.locator('#rank-btn').click();
    await page.getByRole('button', { name: 'Fjern rangering' }).click();
    let now = await cls(page);
    expect(now.columnOrders.Niveau).toBeUndefined();
    expect(now.scaleNotes.Niveau).toBeUndefined();

    await page.locator('.toast-action').filter({ hasText: 'Fortryd' }).click();
    now = await cls(page);
    expect(now.columnOrders.Niveau).toEqual(['Lav', 'Middel', 'Høj']);
    expect(now.scaleNotes.Niveau.outside).toEqual(['Andet']);
});
