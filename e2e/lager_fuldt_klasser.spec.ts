import { test, expect, Page } from '@playwright/test';
import { createClass, gotoAppReady, closeRecipe } from './helpers';

// (322. gennemsyn), 10/12 2026: oprette, omdøbe og gendanne en klasse med
// fuldt lager.
//
// Før gav hver af dem to røde beskeder: den almene "lagerplads er fuld, så
// det seneste kunne ikke gemmes" og kalderens egen ("Fejl: Lagerplads fuld!
// Slet nogle klasser.", "Fejl ved omdøbning: Lagerplads fuld!" eller
// gendannelsens kvittering). Teksterne er forskellige og slås ikke sammen
// (samme fejl som 238 ved Dan grupper). Nu er skrivningen tavs, og kalderens
// egen tekst siger, at lageret er fuldt, og hvad læreren kan gøre.
// Her fyldes browserens RIGTIGE kvote (ingen falsk setItem), undtagen i den
// sidste test (324. gennemsyn), der bruger en fast kvote. Se dens kommentar.

/** Fyld lageret, så der kun er `room` tegn tilbage. */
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

/** Fjern beskederne fra opsætningen (fx "Klasse oprettet!"), så kun det,
 *  handlingen viser, tælles. */
async function clearToasts(page: Page) {
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
}

const CSV = 'Navn\nAnna\nBo\nCarl\nDitte\n';
const classCount = (page: Page) => page.evaluate(() =>
    JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length);

test('Ny klasse fra menuen med fuldt lager: én rød besked, der siger det', async ({ page }) => {
    await createClass(page, 'Fuld a', CSV);
    await closeRecipe(page);
    await fillStorage(page, 20);
    await clearToasts(page);

    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('Fuld b');
    await page.getByRole('button', { name: /^Opret$/ }).click();

    await expect(page.locator('.toast.error', { hasText: 'klassen kunne ikke oprettes' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(1);
    await expect(page.locator('.toast.success')).toHaveCount(0);
    expect(await classCount(page)).toBe(1);
});

test('Indsæt klasseliste med fuldt lager: beskeden står ved knappen, og listen bliver stående', async ({ page }) => {
    await gotoAppReady(page);
    await fillStorage(page, 20);

    await page.getByRole('button', { name: 'Indsæt klasseliste fra Excel / Sheets' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill('Fuld c');
    await page.locator('textarea:visible').first().fill(CSV);
    await page.getByRole('button', { name: /Opret klasse/i }).click();

    const inline = page.locator('.error-msg');
    await expect(inline).toContainText('klassen kunne ikke oprettes');
    await expect(inline).toBeInViewport();
    // Den almene røde besked kommer ikke oveni.
    await page.waitForTimeout(500);
    await expect(page.locator('.toast.error')).toHaveCount(0);
    // Det indsatte er ikke tabt: læreren kan rydde op og trykke igen.
    await expect(page.locator('textarea:visible').first()).toHaveValue(CSV);
    expect(await classCount(page)).toBe(0);
});

test('Upload en fil med fuldt lager: én rød besked med filnavnet', async ({ page }) => {
    await createClass(page, 'Fuld d', CSV);
    await closeRecipe(page);
    await fillStorage(page, 20);
    await clearToasts(page);

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Importér', exact: true }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'hold.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(CSV, 'utf-8'),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();

    const toast = page.locator('.toast.error', { hasText: 'hold.csv' });
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('klassen kunne ikke oprettes');
    await page.waitForTimeout(500);
    await expect(page.locator('.toast.error')).toHaveCount(1);
    expect(await classCount(page)).toBe(1);
});

test('Omdøb klasse med fuldt lager: én rød besked, og det gamle navn står', async ({ page }) => {
    await createClass(page, 'Fuld e', CSV);
    await closeRecipe(page);
    await fillStorage(page, 20);
    await clearToasts(page);

    const trigger = page.locator('.class-trigger');
    await trigger.click();
    await page.locator('.class-list .class-item').filter({ hasText: 'Fuld e' }).locator('.edit-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('Fuld e med et meget længere navn');
    await page.keyboard.press('Enter');

    await expect(page.locator('.toast.error', { hasText: 'det nye navn kunne ikke gemmes' })).toBeVisible();
    await expect(page.locator('.toast.error')).toHaveCount(1);
    await expect(trigger).toContainText('Fuld e');
    await expect(trigger).not.toContainText('længere');
});

test('Gendan en backup, hvor klassen ikke kan skrives: én rød kvittering', async ({ page }) => {
    await createClass(page, 'Fuld f', CSV);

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

    // Gendannelsen skriver klassen med et spor (restored_at), så den bliver
    // længere end den, der står. 20 tegn er ikke plads nok.
    await fillStorage(page, 20);
    await clearToasts(page);

    await page.getByRole('button', { name: 'Importér', exact: true }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'grupdk_backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(backup, 'utf-8'),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await page.getByRole('button', { name: /Overskriv mine/i }).click();

    const receipt = page.locator('.toast.error', { hasText: 'kunne IKKE gendannes' });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(500);
    await expect(page.locator('.toast.error')).toHaveCount(1);
});

// (324. gennemsyn), 10/12 2026: en ændring, der ikke kunne gemmes, fordi
// lageret var fuldt, gemmes, når læreren sletter en anden klasse.
//
// Den almene besked siger "Slet klasser, du ikke bruger længere". Gjorde
// læreren det, lå ændringen stadig kun i hukommelsen, til næste ændring i
// klassen. Skiftede læreren klasse før det, var den væk: et klasseskift gemmer
// kun det, der venter (flushPendingEdits), ikke hele klassen.
test('Slet en anden klasse med fuldt lager: det, der ikke kunne gemmes, gemmes nu', async ({ page }) => {
    // Klassen med eleverne slettes. Den åbne er den nye, tomme fra menuen
    // (createClass virker kun én gang: forsiden er væk bagefter).
    await createClass(page, 'Fuld h', CSV);
    await closeRecipe(page);
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('Fuld g');
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld g', { timeout: 30000 });
    await closeRecipe(page);

    const storedRows = () => page.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const cls = classes.find((c: any) => c.name === 'Fuld g');
        return cls?.content?.data?.length ?? -1;
    });
    expect(await storedRows()).toBe(0);

    // Fuldt lager som en fast kvote på det, der står nu: en skrivning, der
    // gør lageret større, afvises, og en, der gør det mindre, går igennem.
    // Sådan regner browserne. Den rigtige kvote (fillStorage) gav her af og
    // til plads til den tomme elev (ca. 30 tegn) i Chromium.
    await page.evaluate(() => {
        const size = () => {
            let total = 0;
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i)!;
                total += k.length + (localStorage.getItem(k) || '').length;
            }
            return total;
        };
        const limit = size();
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
            if (this === localStorage) {
                const old = localStorage.getItem(key);
                const after = size() - (old === null ? 0 : key.length + old.length)
                    + key.length + String(value).length;
                if (after > limit) {
                    throw new DOMException('Kvoten er fuld (e2e)', 'QuotaExceededError');
                }
            }
            return original.call(this, key, value);
        };
    });
    await clearToasts(page);

    // En ny elev: klassen vokser, og gemmet afvises.
    await page.locator('#add-row-btn').click();
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    // Markøren står i den nye elevs første celle, og når den forlades,
    // gemmer elevtabellen selv 1 sek. efter (StudentTable.debouncedAutoSave).
    // Det gem skal være afvist, før læreren rydder op. Ellers er det det,
    // der gemmer, og testen viser ingenting.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(1500);
    expect(await storedRows()).toBe(0);

    // Læreren gør, som beskeden siger: sletter en klasse, hun ikke bruger.
    const trigger = page.locator('.class-trigger');
    await trigger.click();
    const row = page.locator('.class-list .class-item').filter({ hasText: 'Fuld h' }).first();
    await row.locator('.delete-btn').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(page.locator('.class-list .class-item').filter({ hasText: 'Fuld h' })).toHaveCount(0);

    // Uden en ny ændring i klassen står den nye elev nu i lageret.
    await expect.poll(storedRows).toBe(1);
    // Og den røde besked, der sagde det modsatte, er afløst af en kvittering.
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toHaveCount(0);
    await expect(page.locator('.toast.success', { hasText: 'er gemt nu' })).toBeVisible();

    // Et klasseskift taber den ikke længere: ud og ind igen, og eleven står der.
    await page.locator('.glass-dropdown .add-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('Fuld i');
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld i', { timeout: 30000 });
    await closeRecipe(page);
    await page.locator('.class-trigger').click();
    await page.locator('.class-list .class-item button.name').filter({ hasText: 'Fuld g' }).first().click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld g', { timeout: 30000 });
    await expect(page.locator('#table-container tr[data-row-id]')).toHaveCount(1);
});

// (498. gennemsyn) Plads kan også komme andre veje end de tre, der prøver
// igen (slet en klasse i menuen, slet sessioner i Historik, Eksportér): en
// anden fane sletter noget, eller læreren sletter den ulæselige kopi. Før
// gemte et klasseskift så kun det, der ventede (flushPendingEdits), og den
// afviste ændring var væk, selv om der nu var plads. Skiftet prøver nu selv
// igen (retryFailedSave i selectClass).
test('Et klasseskift gemmer det afviste, når der er blevet plads en anden vej', async ({ page }) => {
    await createClass(page, 'Fuld k', CSV);
    await closeRecipe(page);
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('Fuld j');
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld j', { timeout: 30000 });
    await closeRecipe(page);

    const storedRows = () => page.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const cls = classes.find((c: any) => c.name === 'Fuld j');
        return cls?.content?.data?.length ?? -1;
    });
    expect(await storedRows()).toBe(0);

    // Et ballastfelt, som "den anden vej" fjerner. Så en fast kvote på det,
    // der står nu (som i testen ovenfor).
    await page.evaluate(() => {
        localStorage.setItem('e2e_ballast', 'x'.repeat(5000));
        const size = () => {
            let total = 0;
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i)!;
                total += k.length + (localStorage.getItem(k) || '').length;
            }
            return total;
        };
        const limit = size();
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
            if (this === localStorage) {
                const old = localStorage.getItem(key);
                const after = size() - (old === null ? 0 : key.length + old.length)
                    + key.length + String(value).length;
                if (after > limit) {
                    throw new DOMException('Kvoten er fuld (e2e)', 'QuotaExceededError');
                }
            }
            return original.call(this, key, value);
        };
    });
    await clearToasts(page);

    await page.locator('#add-row-btn').click();
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(1500);
    expect(await storedRows()).toBe(0);

    // Pladsen kommer uden om appens tre veje (som en sletning i en anden fane).
    await page.evaluate(() => localStorage.removeItem('e2e_ballast'));

    // Læreren skifter klasse uden at røre klassen igen.
    await page.locator('.class-trigger').click();
    await page.locator('.class-list .class-item button.name').filter({ hasText: 'Fuld k' }).first().click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld k', { timeout: 30000 });

    await expect.poll(storedRows).toBe(1);
    await page.locator('.class-trigger').click();
    await page.locator('.class-list .class-item button.name').filter({ hasText: 'Fuld j' }).first().click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld j', { timeout: 30000 });
    await expect(page.locator('#table-container tr[data-row-id]')).toHaveCount(1);
});

// (499. gennemsyn) Pladsen kom en anden vej, og læreren retter videre i samme
// klasse. Gemmet skriver hele klassen, også det afviste. Før stod den røde
// "det seneste kunne ikke gemmes" alligevel, til læreren lukkede den.
test('Næste gem efter plads fjerner den røde besked og siger, at det er gemt', async ({ page }) => {
    await createClass(page, 'Fuld m', CSV);
    await closeRecipe(page);
    const storedRows = () => page.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const cls = classes.find((c: any) => c.name === 'Fuld m');
        return cls?.content?.data?.length ?? -1;
    });
    expect(await storedRows()).toBe(4);

    await page.evaluate(() => {
        localStorage.setItem('e2e_ballast', 'x'.repeat(5000));
        const size = () => {
            let total = 0;
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i)!;
                total += k.length + (localStorage.getItem(k) || '').length;
            }
            return total;
        };
        const limit = size();
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
            if (this === localStorage) {
                const old = localStorage.getItem(key);
                const after = size() - (old === null ? 0 : key.length + old.length)
                    + key.length + String(value).length;
                if (after > limit) {
                    throw new DOMException('Kvoten er fuld (e2e)', 'QuotaExceededError');
                }
            }
            return original.call(this, key, value);
        };
    });
    await clearToasts(page);

    await page.locator('#add-row-btn').click();
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(1500);
    expect(await storedRows()).toBe(4);

    // Pladsen kommer uden om appens egne veje (som en sletning i en anden fane).
    await page.evaluate(() => localStorage.removeItem('e2e_ballast'));

    await page.locator('#add-row-btn').click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect.poll(storedRows).toBe(6);
    await expect(page.locator('.toast.error')).toHaveCount(0);
    await expect(page.locator('.toast', { hasText: 'er gemt nu' })).toBeVisible();
});

// (499. gennemsyn) Den røde besked siger ikke, hvilken klasse der blev
// afvist. Skifter læreren klasse, mens lageret stadig er fuldt, er det
// afviste tabt. Et gem i den nye klasse må så ikke sige "gemt nu" om det.
test('Plads efter et klasseskift: et gem i den nye klasse siger ikke, at det tabte er gemt', async ({ page }) => {
    await createClass(page, 'Fuld n', CSV);
    await closeRecipe(page);
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .add-btn').click();
    await page.locator('.modal-overlay input[type="text"]').first().fill('Fuld o');
    await page.getByRole('button', { name: /^Opret$/ }).click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld o', { timeout: 30000 });
    await closeRecipe(page);

    await page.evaluate(() => {
        localStorage.setItem('e2e_ballast', 'x'.repeat(5000));
        const size = () => {
            let total = 0;
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i)!;
                total += k.length + (localStorage.getItem(k) || '').length;
            }
            return total;
        };
        const limit = size();
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
            if (this === localStorage) {
                const old = localStorage.getItem(key);
                const after = size() - (old === null ? 0 : key.length + old.length)
                    + key.length + String(value).length;
                if (after > limit) {
                    throw new DOMException('Kvoten er fuld (e2e)', 'QuotaExceededError');
                }
            }
            return original.call(this, key, value);
        };
    });
    await clearToasts(page);

    // Afvist i Fuld o, og skiftet sker, mens lageret stadig er fuldt.
    await page.locator('#add-row-btn').click();
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(1500);
    await page.locator('.class-trigger').click();
    await page.locator('.class-list .class-item button.name').filter({ hasText: 'Fuld n' }).first().click();
    await expect(page.locator('.class-trigger')).toContainText('Fuld n', { timeout: 30000 });

    // Nu kommer pladsen, og læreren retter i Fuld n.
    await page.evaluate(() => localStorage.removeItem('e2e_ballast'));
    const storedRows = () => page.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        return classes.find((c: any) => c.name === 'Fuld n')?.content?.data?.length ?? -1;
    });
    await page.locator('#add-row-btn').click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect.poll(storedRows).toBe(5);
    await page.waitForTimeout(500);
    await expect(page.locator('.toast', { hasText: 'er gemt nu' })).toHaveCount(0);
    await expect(page.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
});
