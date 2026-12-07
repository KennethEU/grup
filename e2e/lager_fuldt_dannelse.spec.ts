import { test, expect } from '@playwright/test';
import { addTopics, createClass, createClassAndGoToGroups, generateGroups, goToGroups, setGroupSize } from './helpers';

// (236), 5/12 2026: lageret er fuldt, når nye grupper skal gemmes.
// (237) og (238), 5/12 2026: Tilføj gruppe, og kun én rød besked pr. gem.
//
// Gendannelsen og en hentet session sagde det allerede. Den almindelige
// dannelse så bort fra svaret, så læreren kun fik den almene "lagerplads er
// fuld" uden at vide, at grupperne på skærmen er væk efter en genindlæsning.
// Her fyldes browserens RIGTIGE kvote op (ingen falsk setItem), så testen
// også viser, at browseren faktisk afviser skrivningen af gruppenøglen.
//
// Målt undervejs: en ny fordeling af de samme elever i lige så mange grupper
// fylder præcis det samme, og browseren tæller kun forskellen, når en nøgle
// skrives om. Den går derfor igennem selv med 20 tegn tilbage. Gemmet fejler
// først, når nøglen vokser, fx med flere grupper. Derfor skifter testen fra
// 4 til 2 elever pr. gruppe.

/** Fyld lageret, så der kun er `room` tegn tilbage. Returnerer fyldets størrelse. */
async function fillStorage(page, room: number) {
    return page.evaluate((room) => {
        let lo = 0, hi = 6_000_000;
        while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            try { localStorage.setItem('e2e_fyld', 'x'.repeat(mid)); lo = mid; }
            catch { hi = mid; }
        }
        const size = Math.max(0, lo - room);
        localStorage.setItem('e2e_fyld', 'x'.repeat(size));
        return size;
    }, room);
}

test('nye grupper, der ikke kan gemmes: beskeden siger det, og genindlæsningen viser de forrige', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Fuldt lager');
    await generateGroups(page);

    const groupsKey = await page.evaluate(() =>
        Object.keys(localStorage).find(k => k.startsWith('grupdk_groups_')));
    expect(groupsKey).toBeTruthy();
    const firstSaved = await page.evaluate((k) => localStorage.getItem(k), groupsKey);

    // Flere grupper næste gang: gruppenøglen vokser. Skiftet gemmes i
    // klassen, før lageret fyldes.
    await setGroupSize(page, 2);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));

    // Kun 20 tegn tilbage.
    await fillStorage(page, 20);

    const dialog = page.locator('dialog.recipe-dialog[open]');
    await dialog.locator('.recipe__go').click();
    await expect(page.locator('.toast.error', { hasText: 'De nye grupper står på skærmen' }))
        .toBeVisible({ timeout: 90000 });
    await expect(page.locator('.group-card:not(.group-list-leave-active)')).toHaveCount(6);

    // Lageret har stadig de første grupper.
    expect(await page.evaluate((k) => localStorage.getItem(k), groupsKey)).toBe(firstSaved);
    const toast = page.locator('.toast.error', { hasText: 'De nye grupper står på skærmen' });
    await expect(toast).toContainText('Genindlæser du siden, kommer de forrige grupper frem igen');
    // (238): kun den ene røde besked. Før stod den almene "lagerplads er
    // fuld" ved siden af, fordi teksterne er forskellige.
    await expect(page.locator('.toast.error')).toHaveCount(1);

    // Og genindlæsningen viser netop dem, som beskeden lover.
    await page.evaluate(() => localStorage.removeItem('e2e_fyld'));
    await page.reload();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.group-card:not(.group-list-leave-active)')).toHaveCount(3);
});

// (238) med emner: emnekortet skrives før grupperne og afvises også. Før stod
// tre røde beskeder: den almene, emnernes og gruppernes. (238) gjorde dem til
// to, og (241), 5/12 2026, til én: emnerne er væk, også i lageret, så
// gruppernes besked siger, at grupperne står uden emner, og at de forrige
// grupper også kommer frem uden emner efter en genindlæsning.
test('Dan grupper med emner og fuldt lager: én besked om grupperne og emnerne', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Fuldt lager emner');
    await addTopics(page, ['Alfa', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta']);
    await generateGroups(page);
    const selects = page.locator('.group-card:not(.group-list-leave-active) select.topic-select');
    await expect(selects).toHaveCount(3);
    expect(await selects.first().inputValue()).not.toBe('');
    await setGroupSize(page, 2);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));

    await fillStorage(page, 20);

    await page.locator('dialog.recipe-dialog[open] .recipe__go').click();
    const toast = page.locator('.toast.error', { hasText: 'De nye grupper står på skærmen uden emner' });
    await expect(toast).toBeVisible({ timeout: 90000 });
    await expect(toast).toContainText('Genindlæser du siden, kommer de forrige grupper frem igen, også uden emner');
    await expect(page.locator('.toast.error', { hasText: 'emnerne kunne ikke gemmes' })).toHaveCount(0);
    await expect(page.locator('.toast.error', { hasText: 'så det seneste kunne ikke gemmes' })).toHaveCount(0);
    await expect(page.locator('.toast.error')).toHaveCount(1);
    await expect(selects).toHaveCount(6);
    for (const value of await selects.evaluateAll(els => els.map(e => (e as HTMLSelectElement).value))) {
        expect(value).toBe('');
    }

    // Og genindlæsningen viser de forrige tre grupper, uden emner, som beskeden lover.
    await page.evaluate(() => localStorage.removeItem('e2e_fyld'));
    await page.reload();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 30000 });
    await expect(selects).toHaveCount(3);
    for (const value of await selects.evaluateAll(els => els.map(e => (e as HTMLSelectElement).value))) {
        expect(value).toBe('');
    }
});

// Tilføj efternøler gør gruppenøglen længere (en elev mere), så her kan
// gemmet også afvises. Før kom den grønne kvittering "Tilføjet" alligevel.
test('Tilføj efternøler med fuldt lager: ingen grøn kvittering, beskeden siger det', async ({ page }) => {
    await createClass(page, 'Fuldt lager efternøler');
    // Anna er væk, da grupperne dannes.
    await page.locator('tr').filter({ hasText: 'Anna' }).locator('.cell-checkbox input').nth(1).uncheck();
    await goToGroups(page);
    await generateGroups(page);
    await expect(page.locator('.group-members-list li').filter({ hasText: 'Anna' })).toHaveCount(0);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));

    await fillStorage(page, 20);

    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    await page.locator('.student-item').filter({ hasText: 'Anna' }).locator('input[type="checkbox"]').check();
    await page.locator('.btn-confirm').click();

    await expect(page.locator('.toast.error', { hasText: 'Tilføjet på skærmen, men grupperne kunne ikke gemmes' }))
        .toBeVisible();
    await expect(page.locator('.toast.success')).toHaveCount(0);
    await expect(page.locator('.toast.error')).toHaveCount(1); // (238)
    // Anna står i en gruppe på skærmen.
    await expect(page.locator('.group-members-list li').filter({ hasText: 'Anna' })).toHaveCount(1);

    // Efter en genindlæsning står hun uden gruppe og kan tilføjes igen.
    await page.evaluate(() => localStorage.removeItem('e2e_fyld'));
    await page.reload();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.group-members-list li').filter({ hasText: 'Anna' })).toHaveCount(0);
    // Hintet over grupperne peger selv på "Tilføj efternøler".
    await page.locator('.gh-hint-action', { hasText: 'Tilføj efternøler' }).click();
    await expect(page.locator('.student-item').filter({ hasText: 'Anna' })).toHaveCount(1);
});

// (237): Tilføj gruppe gør også gruppenøglen længere. Før kom kun den almene
// besked, som ikke siger, at den nye gruppe er væk efter en genindlæsning.
test('Tilføj gruppe med fuldt lager: beskeden siger, at gruppen kun står på skærmen', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Fuldt lager ny gruppe');
    await generateGroups(page);
    const cards = page.locator('.group-card:not(.group-list-leave-active)');
    const before = await cards.count();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));

    await fillStorage(page, 20);

    await page.locator('button[title="Tilføj gruppe"], button[aria-label="Tilføj gruppe"]').first().click();
    await expect(cards).toHaveCount(before + 1);
    await expect(page.locator('.toast.error', { hasText: 'Den nye gruppe står på skærmen, men kunne ikke gemmes' }))
        .toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(1);

    // Efter en genindlæsning er den væk, som beskeden siger.
    await page.evaluate(() => localStorage.removeItem('e2e_fyld'));
    await page.reload();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 30000 });
    await expect(cards).toHaveCount(before);
});

// 238. gennemsyn, 7/12 2026: en gendannelse, der gik ind, men efterlod
// lageret næsten fuldt. Advarslen om lagerpladsen kom kun, når siden åbnede,
// så næste gem kunne fejle uden varsel. Nu står den i kvitteringen.
test('gendannelse, der fylder lageret over 80 %: kvitteringen siger det', async ({ page }) => {
    await createClass(page, 'Næsten fuldt');

    // Eksportér klassen. Blobben fanges i stedet for at blive downloadet.
    await page.evaluate(() => {
        (window as any).__blobs = [];
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (b: any) => { (window as any).__blobs.push(b); return original(b); };
        HTMLAnchorElement.prototype.click = function () {};
    });
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Eksportér', exact: true }).click();
    await page.getByRole('button', { name: /Download backup/i }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__blobs.length),
        { timeout: 15000 }).toBeGreaterThan(0);
    const backup = await page.evaluate(async () => (window as any).__blobs.at(-1).text());

    // Ca. 82 % af de 5 Mi tegn, som appen regner med. Der er stadig rigeligt
    // plads til den lille backup, så gendannelsen går ind.
    await page.evaluate(() => localStorage.setItem('e2e_fyld', 'x'.repeat(4_300_000)));

    await page.getByRole('button', { name: 'Importér', exact: true }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'grupdk_backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(backup, 'utf-8'),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await page.getByRole('button', { name: /Overskriv mine/i }).click();

    const receipt = page.locator('.toast', { hasText: '1 klasse gendannet' });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt).toContainText('Browserens lagerplads er 8');
    await expect(receipt).toContainText('% fuld');
    // Rød som advarslen ved opstart: den bliver stående, til den klikkes væk.
    await expect(receipt).toHaveClass(/error/);
    // Tjekket efter hvert gem (242.) holder pause under gendannelsen, så der
    // ikke kommer en rød besked nummer to et par sekunder efter.
    await page.waitForTimeout(3000);
    await expect(page.locator('.toast', { hasText: 'lagerplads er' })).toHaveCount(1);
    // Og kun én besked om det: AppTopbar gentager den ikke ved genindlæsning.
    await page.reload();
    await expect(page.locator('.nav-tab').first()).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(500);
    await expect(page.locator('.toast', { hasText: 'lagerplads er' })).toHaveCount(0);
    await page.evaluate(() => localStorage.removeItem('e2e_fyld'));
});

// 242. gennemsyn, 7/12 2026: en fane står tit åben i dagevis. Advarslen om
// næsten fuld lagerplads kom kun, når siden åbnede. Nu kommer den et par
// sekunder efter et gem, én gang pr. fane.
test('en fane, der står åben: advarslen kommer efter et gem, når lageret er over 80 %', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Åben fane');
    const warning = page.locator('.toast.error', { hasText: 'Browserens lagerplads er 8' });
    await expect(warning).toHaveCount(0);

    // Ca. 82 % af de 5 Mi tegn. Ingen genindlæsning: fanen kører videre.
    await page.evaluate(() => localStorage.setItem('e2e_fyld', 'x'.repeat(4_300_000)));
    await generateGroups(page);
    await expect(warning).toBeVisible({ timeout: 10000 });
    await expect(warning).toContainText('Gem en backup under Import & backup');
    await expect(page.locator('.toast.error')).toHaveCount(1);

    // Kun én gang pr. fane: endnu et gem siger det ikke igen.
    await warning.locator('.toast-close').click();
    await expect(warning).toHaveCount(0);
    await generateGroups(page);
    await page.waitForTimeout(3000);
    await expect(warning).toHaveCount(0);
    await page.evaluate(() => localStorage.removeItem('e2e_fyld'));
});
