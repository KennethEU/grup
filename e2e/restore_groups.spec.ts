import { test, expect, Page } from '@playwright/test';
import { createClassAndGoToGroups, generateGroups, openSaveColumn, addTopics } from './helpers';

// Gendan grupper — de to indgange hele vejen gennem den rigtige app.
//
// Unit-testene i restoreGroups.test.js dækker parsing og planlægning. Det
// der kun kan afprøves her, er at knappen findes, at forhåndsvisningen
// tegner planen, og at elevlisten faktisk står anderledes bagefter.

/**
 * Knapperne i værktøjslinjen kan IKKE slås op på deres tilgængelige navn.
 *
 * `tooltip.js` flytter `title` over i `data-tooltip` + `aria-label`, første
 * gang musen rører knappen. Før den berøring hedder knappen sin synlige tekst
 * ("Gendan"); bagefter hedder den hele title-teksten. Et opslag på navnet
 * virker derfor i den ene halvdel af testen og fejler i den anden — set i
 * praksis, da anden gang vinduet skulle åbnes ikke kunne finde knappen.
 * Den synlige tekst er den samme hele vejen.
 */
function toolbarButton(page: Page, label: string) {
    return page.locator('.action-pill, .pill-btn-sm')
        .filter({ hasText: new RegExp(`^${label}$`) }).first();
}

async function openRestoreDialog(page: Page) {
    await toolbarButton(page, 'Gendan').click();
    await expect(page.getByRole('heading', { name: 'Gendan grupper' })).toBeVisible();
}

/** Alle tolv i DEFAULT_CSV, i den rækkefølge de står. */
const ALL_STUDENTS = [
    'Anna', 'Bob', 'Clara', 'David', 'Emma', 'Frank',
    'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'
];

/** Er eleven markeret fraværende i elevlisten? */
async function isMarkedAbsent(page: Page, studentName: string) {
    const studentRow = page.locator('tbody tr').filter({ hasText: studentName }).first();
    return (await studentRow.getAttribute('class'))?.includes('row-excluded') ?? false;
}

test('gendanner grupper fra en indsat liste — med forslag, ny elev og fravær', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan Tekst');
    await generateGroups(page);

    await openRestoreDialog(page);

    // "Davd" er stavet forkert, "Zenia Ukendt" findes slet ikke, og de otte
    // øvrige elever står ikke på listen. Gruppe 5 er valgt med vilje: tallet
    // skal overleve, selvom der ikke findes en Gruppe 2, 3 og 4.
    await page.locator('#rg-text').fill(
        'Gruppe 1\nAnna\nBob\n\nGruppe 5\nClara\nDavd\nZenia Ukendt\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();

    await expect(page.locator('.preview-head')).toContainText('2 grupper med 5 elever');

    // Forslaget står som det valgte, men det ER synligt og kan fravælges.
    await expect(page.locator('.modal-content .row').filter({ hasText: 'Davd' }))
        .toContainText('Er det David?');
    await expect(page.locator('.modal-content .row').filter({ hasText: 'Zenia Ukendt' }))
        .toContainText('Tilføj som ny elev');

    // De otte der ikke står på listen, nævnes ved navn før der trykkes.
    await expect(page.locator('.checkline')).toContainText('(8)');

    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();

    // Gruppetallet er bevaret — ikke omdøbt til 1 og 2.
    await expect(page.locator('.group-card')).toHaveCount(2);
    const group1 = page.locator('.group-card').filter({ hasText: 'Gruppe 1' });
    await expect(group1).toContainText('Anna');
    await expect(group1).toContainText('Bob');
    const group5 = page.locator('.group-card').filter({ hasText: 'Gruppe 5' });
    await expect(group5).toBeVisible();
    await expect(group5).toContainText('David');       // forslaget blev fulgt
    await expect(group5).toContainText('Zenia Ukendt'); // den nye elev

    // Elevlisten: den nye elev er oprettet, og de otte er markeret fraværende.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await expect(page.locator('tbody tr').filter({ hasText: 'Zenia Ukendt' })).toBeVisible();
    expect(await isMarkedAbsent(page, 'Emma')).toBe(true);
    expect(await isMarkedAbsent(page, 'Anna')).toBe(false);
});

test('gendanner grupper fra en gemt kolonne', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan Kolonne');
    await generateGroups(page);

    // Skriv den nuværende opdeling ned i en kolonne …
    const beforeRestore = await page.locator('.group-card').allInnerTexts();
    await openSaveColumn(page);
    await page.locator('input[placeholder="Runde 2"]').fill('Vismandsgrupper');
    await page.getByRole('button', { name: 'Gem kolonne', exact: true }).click();

    // … riv opdelingen ned, så der ER noget at gendanne. Én gruppe med hele
    // klassen, sat gennem tekst-fanen: en ny generering ville kunne give
    // samme fordeling igen, og så bestod testen uden at kolonnen gjorde
    // noget som helst.
    await openRestoreDialog(page);
    await page.locator('#rg-text').fill(
        'Gruppe 1\n' + ALL_STUDENTS.join('\n') + '\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await page.getByRole('button', { name: 'Gendan 1 gruppe' }).click();
    await expect(page.locator('.group-card')).toHaveCount(1);

    // … og hent den gemte tilbage.
    await openRestoreDialog(page);
    await page.getByRole('button', { name: 'Fra kolonne' }).click();
    await expect(page.locator('#rg-col')).toHaveValue('Vismandsgrupper');
    await expect(page.locator('.preview-head')).toContainText('elever');

    await page.locator('.modal-content .btn.primary').click();

    await expect(page.locator('.group-card').first()).toBeVisible();
    const afterRestore = await page.locator('.group-card').allInnerTexts();

    // Samme grupper, samme medlemmer — rækkefølgen inde i gruppen må gerne
    // være en anden, for kolonnen bærer elevlistens rækkefølge.
    const memberNames = (cards: string[]) => cards.map(k => {
        const lines = k.split('\n').map(l => l.trim()).filter(Boolean);
        return lines[0] + ': ' + lines.slice(1).sort().join(',');
    }).sort();
    expect(memberNames(afterRestore)).toEqual(memberNames(beforeRestore));
});

// Kan "Kopiér" ikke nå udklipsholderen, beder appen læreren kopiere fra
// udskriften. Den tekst har knappen "Udskriv" nederst, og før blev den en ny
// elev i den sidste gruppe (162. gennemsyn). Teksten tages her fra den
// rigtige udskrift, ikke skrevet i hånden.
test('gendanner grupper fra teksten på udskriften', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan Udskrift');
    await generateGroups(page);
    const beforeRestore = await page.locator('.group-card').allInnerTexts();

    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Del', exact: true }).click();
    await page.getByRole('group', { name: 'Del grupperne' }).getByRole('button', { name: /Udskriv/ }).click();
    const popup = await popupPromise;
    await popup.waitForLoadState();
    const printed = await popup.evaluate(() => document.body.innerText);
    await popup.close();
    expect(printed).toContain('Udskriv');

    await openRestoreDialog(page);
    await page.locator('#rg-text').fill(printed);
    await page.getByRole('button', { name: 'Læs listen' }).click();

    await expect(page.locator('.preview-head')).toContainText('med 12 elever');
    // Ingen ukendte navne: hverken "Udskriv" eller sidens overskrift.
    await expect(page.getByText('Se efter her')).toHaveCount(0);
    await page.locator('.modal-content .btn.primary').click();

    const afterRestore = await page.locator('.group-card').allInnerTexts();
    const memberNames = (cards: string[]) => cards.map(k => {
        const lines = k.split('\n').map(l => l.trim()).filter(Boolean);
        return lines[0] + ': ' + lines.slice(1).sort().join(',');
    }).sort();
    expect(memberNames(afterRestore)).toEqual(memberNames(beforeRestore));
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await expect(page.locator('tbody tr').filter({ hasText: 'Udskriv' })).toHaveCount(0);
});

// Samme vej med emner på grupperne og matrixen under stamgrupperne. Emnet står
// på udskriften på sin egen linje under overskriften; det skal blive gruppens
// emne, ikke en ny elev. Matrixens overskrift sættes under den rigtige tekst
// (udskriften har kun en matrix, når den er dannet), og vinduet skal sige, at
// den del ikke er læst. Dækker vinduets halvdel af rettelsen: klassens emner
// gives videre til resolveTextGroups, og skippedMatrix vises (162. gennemsyn).
test('gendanner grupper med emner fra udskriften og springer matrixen over', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan Udskrift Emner');
    await addTopics(page, ['Klima', 'Vand', 'Energi']);
    await generateGroups(page);
    await expect(page.locator('.group-card')).toHaveCount(3);
    const beforeRestore = await page.locator('.group-card').allInnerTexts();

    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Del', exact: true }).click();
    await page.getByRole('group', { name: 'Del grupperne' }).getByRole('button', { name: /Udskriv/ }).click();
    const popup = await popupPromise;
    await popup.waitForLoadState();
    const printed = await popup.evaluate(() => document.body.innerText);
    await popup.close();
    expect(printed).toContain('Klima');

    await openRestoreDialog(page);
    await page.locator('#rg-text').fill(printed + '\nRUNDE 2 · MATRIXGRUPPER\nGruppe 1\nAnna\nfra\nKlima\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();

    await expect(page.locator('.preview-head')).toContainText('3 grupper med 12 elever');
    await expect(page.getByText('Se efter her')).toHaveCount(0);
    await expect(page.getByText('Matrixgrupperne nederst i teksten er ikke læst')).toBeVisible();
    // Emnerne er klassens egne — der lægges ingen nye til.
    await expect(page.getByText('tilføjes til klassens emneliste')).toHaveCount(0);
    await page.getByText('Matrixgrupperne nederst i teksten er ikke læst').scrollIntoViewIfNeeded();
    await page.locator('.modal-content').screenshot({ path: test.info().outputPath('gendan-udskrift.png') });
    await page.locator('.modal-content .btn.primary').click();

    const afterRestore = await page.locator('.group-card').allInnerTexts();
    const memberNames = (cards: string[]) => cards.map(k => {
        const lines = k.split('\n').map(l => l.trim()).filter(Boolean);
        return lines.slice().sort().join(',');
    }).sort();
    expect(memberNames(afterRestore)).toEqual(memberNames(beforeRestore));
});


// 472. gennemsyn: en liste, læreren selv har skrevet i Word eller en mail,
// med navnene efter kolonet og et nummer foran navnene. Før blev
// "Anna, Bob" til gruppens emne, og gruppen blev tom.
test('gendanner en liste med navne efter kolonet og listenumre', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan Komma');
    await generateGroups(page);
    await openRestoreDialog(page);

    await page.locator('#rg-text').fill('Gruppe 1: Anna, Bob og Clara\nGruppe 2\n1. David\n2. Emma\n• Frank\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await expect(page.locator('.preview-head')).toContainText('2 grupper med 6 elever');
    await expect(page.locator('.modal-content')).not.toContainText('Er det');
    await expect(page.locator('.modal-content')).not.toContainText('Tilføj som ny elev');

    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();
    const group1 = page.locator('.group-card').filter({ hasText: 'Gruppe 1' });
    for (const n of ['Anna', 'Bob', 'Clara']) await expect(group1).toContainText(n);
    await expect(group1).not.toContainText('Anna, Bob');
    const group2 = page.locator('.group-card').filter({ hasText: 'Gruppe 2' });
    for (const n of ['David', 'Emma', 'Frank']) await expect(group2).toContainText(n);
});

// 591. gennemsyn (22/12 2026): celler fra et regneark blev til emnet
// "Klima<tab>Gruppe 2 - EU", og "(2 elever)" kom på klassens emneliste.
test('siger fra ved celler fra et regneark, og et antal bag gruppen er ikke et emne', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan Regneark');
    await generateGroups(page);
    await openRestoreDialog(page);

    await page.locator('#rg-text').fill('Gruppe 1 - Klima\tGruppe 2 - EU\nAnna\tClara\nBob\tDavid');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await expect(page.locator('#rg-text-fejl')).toContainText('som i et regneark');
    await expect(page.locator('.preview-head')).toHaveCount(0);

    await page.locator('#rg-text').fill('Gruppe 1 (2 elever)\nAnna\nBob\nGruppe 2 (2 elever)\nClara\nDavid');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    await expect(page.locator('.preview-head')).toContainText('2 grupper med 4 elever');
    await expect(page.locator('.modal-content')).not.toContainText('klassens emneliste');
});

// Advarslen om den forkerte klasse lovede før fravær, også når fluebenet i
// "Fravær" var slået fra, og Gendan så ikke rørte det (653. gennemsyn).
test('advarslen om den forkerte klasse nævner kun fravær, når det bliver sat', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Gendan Forkert Klasse');
    await generateGroups(page);
    await openRestoreDialog(page);
    await page.locator('#rg-text').fill('Gruppe 1\nXenia Ravn\nYrsa Falk\nGruppe 2\nZacharias Lind\nAnna');
    await page.getByRole('button', { name: 'Læs listen' }).click();

    const warning = page.locator('.error-box').filter({ hasText: 'Er det den rigtige' });
    await expect(warning).toContainText('oprettes de som nye elever, og resten af klassen markeres fraværende.');

    await page.locator('.checkline input').uncheck();
    await expect(warning).toContainText('oprettes de som nye elever.');
    await expect(warning).not.toContainText('fraværende');

    await page.getByRole('button', { name: 'Gendan 2 grupper' }).click();
    await expect(page.locator('.group-card')).toHaveCount(2);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await expect(page.locator('tbody tr').filter({ hasText: 'Xenia Ravn' })).toBeVisible();
    await expect(page.locator('tbody tr.row-excluded')).toHaveCount(0);
});
