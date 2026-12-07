import { test, expect, Page } from '@playwright/test';
import { createClass, createClassAndGoToGroups, generateGroups } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Omdøb, Kategorisér og Gendan grupper, set med en skærmlæser (252. gennemsyn).
//
// Tekstvinduet (Omdøb klasse, Omdøb kolonne, Ny kolonne …) havde et felt uden
// navn: kun pladsholderen "Nyt navn". Kategorisér viste advarslen om
// overskrivning uden live-region. Gendan grupper sagde ingenting, når "Læs
// listen" gav en fejl eller en forhåndsvisning, valgene for et ukendt navn
// hed ens i hver række, og den gråtonede Gendan-knap sagde ikke hvorfor.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('tekstvinduets felt hedder det samme som vinduet', async ({ page }) => {
    await createClass(page, 'Prompt navn E2E');

    await page.locator('#add-col-btn').click();
    await expect(page.getByRole('heading', { name: 'Ny kolonne' })).toBeVisible();
    const field = page.getByRole('dialog').getByRole('textbox');
    await expect(field).toHaveAccessibleName('Ny kolonne');
    // Pladsholderen er der stadig (andre tests slår feltet op på den).
    await expect(field).toHaveAttribute('placeholder', 'Navn på kolonne');
});

test('Kategorisér: advarslen om overskrivning står i en live region og beskriver feltet', async ({ page }) => {
    await createClass(page, 'Kat varsel E2E');

    await page.locator('#cat-btn').click();
    await expect(page.getByRole('heading', { name: 'Kategorisér data' })).toBeVisible();

    const field = page.locator('#kat-navn');
    const live = page.getByRole('dialog').locator('[aria-live="polite"]');
    await expect(live).toHaveCount(1);
    await expect(live).toHaveText('');
    await expect(field).not.toHaveAttribute('aria-describedby', /./);

    await field.fill('Karakter');
    await expect(live).toContainText('Kolonnen "Karakter" findes allerede');
    await expect(field).toHaveAccessibleDescription(/findes allerede/);

    await field.fill('Niveau');
    await expect(live).toHaveText('');
    await expect(field).not.toHaveAttribute('aria-describedby', /./);
});

async function openRestore(page: Page) {
    // Synlig tekst, ikke navnet: tooltip.js skifter knappens navn ved hover.
    await page.locator('.action-pill, .pill-btn-sm').filter({ hasText: /^Gendan$/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Gendan grupper' })).toBeVisible();
}

test('Gendan grupper: fejl, forhåndsvisning og det der blokerer, siges højt', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan skærmlæser E2E');
    await generateGroups(page);
    await openRestore(page);

    const dialog = page.getByRole('dialog');
    const text = page.locator('#rg-text');
    // Fejl, forhåndsvisning og det, der blokerer: tre faste live-regioner.
    const live = dialog.locator('[aria-live="polite"]');
    await expect(live).toHaveCount(3);

    // 1. En liste uden overskrifter: fejlen står i en live-region og beskriver feltet.
    await text.fill('Anna\nBob');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await expect(live.nth(0)).toContainText('Kunne ikke finde nogen gruppeoverskrifter');
    await expect(text).toHaveAttribute('aria-invalid', 'true');
    await expect(text).toHaveAccessibleDescription(/Kunne ikke finde/);

    // 2. Anna står to steder, og Zenia findes ikke i klassen.
    await text.fill('Gruppe 1\nAnna\nBob\n\nGruppe 2\nAnna\nZenia Ukendt\n');
    await expect(text).not.toHaveAttribute('aria-invalid', /./);
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await expect(live.nth(0)).toHaveText('');
    await expect(live.nth(1)).toContainText('2 grupper med');

    // Valgene for det ukendte navn hører til en gruppe med navnets række.
    const choices = dialog.getByRole('radiogroup', { name: /Zenia Ukendt/ });
    await expect(choices).toHaveCount(1);
    await expect(choices.getByRole('radio', { name: 'Tilføj som ny elev' })).toBeVisible();

    // Det, der blokerer, står i den tredje live-region og beskriver knappen.
    await expect(live.nth(2)).toContainText('Anna står i både Gruppe 1 og Gruppe 2');
    const restoreBtn = dialog.locator('.modal-single-action .btn.primary');
    await expect(restoreBtn).toBeDisabled();
    await expect(restoreBtn).toHaveAccessibleDescription(/Anna står i både/);
});
