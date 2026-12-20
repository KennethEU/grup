import { test, expect, Page } from '@playwright/test';
import { createClass, gotoAppReady, goToGroups, generateGroups, goToMatrix, openRecipe, withoutTabLock } from './helpers';

// Uden fanelåsen: testene her dækker værnene for en browser uden
// `navigator.locks`. Med låsen kan fane B kun se klassen (en_fane_ad_gangen.spec.ts).
test.beforeEach(async ({ context }) => { await withoutTabLock(context); });

/**
 * To faner, ét lager.
 *
 * Læreren har tit Grupper åben to steder — et link fra Lectio åbner en ny
 * fane frem for at finde den gamle frem. Begge faner skriver i det SAMME
 * localStorage, og der findes ingen server til at holde styr på hvem der har
 * ret.
 *
 * Det der gik galt før: slettede hun klassen i den ene fane, opdagede den
 * anden det aldrig. Et tastetryk dér — eller bare at LUKKE fanen, hvor
 * `flushPendingWrites()` gemmer en sidste gang — skrev klassen tilbage i
 * listen. Den kom igen uden sine grupper, sin historik og sine emner (de var
 * slettet med klassen), og elevernes navne var tilbage i browseren efter at
 * læreren havde slettet dem.
 *
 * `persistence.test.js` værner om selve afvisningen i `updateClass()`. Den
 * her værner om ledningen: at den anden fane opdager sletningen i det
 * øjeblik den sker, siger det, og lukker klassen.
 *
 * BEMÆRK: begge sider skal ligge i SAMME browser-kontekst. En ny kontekst er
 * et nyt lager, og så deler de to faner ingenting.
 */

/** Slet en klasse via klassemenuen — den vej læreren bruger. */
async function deleteClass(page: Page, name: string) {
    await page.locator('.class-trigger').click();
    const row = page.locator('.class-list .class-item').filter({ hasText: name }).first();
    await row.locator('.delete-btn').click();
    // Scopet til dialogen: rækkens egen slette-knap hedder også "Slet klasse".
    await page.getByRole('dialog').getByRole('button', { name: 'Slet', exact: true }).click();
}

test('sletning i den ene fane lukker klassen i den anden — og den kommer ikke igen', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');

    // Fane B åbnes bagefter og lander på den samme klasse.
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a To Faner', { timeout: 30000 });

    // Læreren sletter klassen i fane B.
    await deleteClass(tabB, '2a To Faner');

    // Fane A skal sige det — og lukke klassen frem for at lade hende arbejde
    // videre i noget, der ikke kan gemmes.
    await expect(tabA.locator('.toast, .notification').filter({ hasText: 'slettet i en anden fane' }))
        .toBeVisible({ timeout: 10000 });
    await expect.poll(
        () => tabA.evaluate(() => (window as any).appDebug.state.currentClass),
        { timeout: 10000 },
    ).toBeNull();

    // Og fane A's sidste gem ved lukning må ikke skrive klassen tilbage.
    await tabA.close({ runBeforeUnload: true });
    await expect.poll(
        () => tabB.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length),
        { timeout: 10000 },
    ).toBe(0);
});

/**
 * Værnet i selve skrivningen — uden hjælp fra beskeden ovenfor.
 *
 * Testen over den her lukker klassen, så snart storage-hændelsen lander, og
 * DERFOR er der intet at gemme, når fanen lukkes. Men hændelsen er ikke et
 * løfte: den kan komme for sent, den kommer slet ikke i den fane der selv
 * skrev, og en fane der lukkes i samme sekund når måske aldrig at behandle
 * den. Så `updateClass()` skal sige nej på egen hånd.
 *
 * Sletningen efterlignes med en skrivning i fane A's EGEN fane: en fane får
 * ikke sin egen storage-hændelse, så appen ved intet — præcis den tilstand,
 * værnet skal kunne stå alene i.
 */
test('et gem skriver ikke en slettet klasse tilbage — også uden beskeden', async ({ page }) => {
    await createClass(page, '2a To Faner');

    // Klassen forsvinder fra lageret, uden at fanen får besked om det.
    await page.evaluate(() => localStorage.setItem('grupdk_classes', '[]'));
    expect(await page.evaluate(
        () => (window as any).appDebug.state.currentClass?.filename)).toBeTruthy();

    // Fanen lukkes — flushPendingWrites() gemmer en sidste gang.
    await page.close({ runBeforeUnload: true });

    const confirmation = await page.context().newPage();
    await gotoAppReady(confirmation);
    expect(await confirmation.evaluate(
        () => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length)).toBe(0);
});

test('en klasse oprettet i den ene fane dukker op i den andens menu', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a To Faner', { timeout: 30000 });

    // Fane B opretter en klasse mere.
    await tabB.locator('.class-trigger').click();
    await tabB.locator('.glass-dropdown .add-btn').click();
    const input = tabB.locator('.modal-overlay input[type="text"]').first();
    await expect(input).toBeVisible({ timeout: 5000 });
    await input.fill('3b To Faner');
    await tabB.getByRole('button', { name: /^Opret$/ }).click();
    await expect(tabB.locator('.class-trigger')).toContainText('3b To Faner', { timeout: 30000 });

    // Fane A's menu skal kende den. Før viste den en liste fra dengang fanen
    // blev åbnet, og læreren kunne ikke skifte til sin nye klasse uden F5.
    await tabA.locator('.class-trigger').click();
    await expect(tabA.locator('.class-list .class-item').filter({ hasText: '3b To Faner' }))
        .toBeVisible({ timeout: 10000 });
});

/**
 * Grupperne dannes i fane A, mens fane B står på den samme klasse. B siger
 * det — og tilbyder at hente A's grupper ind, i stedet for at læreren skal
 * genindlæse siden (eller arbejde videre og skrive A's kørsel væk).
 */
test('"Hent de nye grupper" henter den anden fanes grupper ind', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    await goToGroups(tabA);
    await generateGroups(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a To Faner', { timeout: 30000 });
    const groupsIn = (page: Page) => page.evaluate(() =>
        JSON.stringify(((window as any).appDebug.state.storedStandardGroups || []).map((g: any) => g.members)));
    const before = await groupsIn(tabB);

    // Fane A danner nye grupper (indtil fordelingen faktisk er en anden).
    let fresh = before;
    for (let i = 0; i < 5 && fresh === before; i++) {
        await generateGroups(tabA);
        fresh = await groupsIn(tabA);
    }
    expect(fresh).not.toBe(before);
    // Fane A gemmer igen lidt efter en kørsel (og nogle gange en ny fordeling).
    // Vent, til A står stille, så det er DE grupper, B henter.
    await expect.poll(async () => {
        const a = await groupsIn(tabA);
        await tabA.waitForTimeout(1000);
        return a === await groupsIn(tabA) ? a : null;
    }, { timeout: 20000 }).not.toBeNull();
    fresh = await groupsIn(tabA);

    // Fane B foran: i en fane i baggrunden fryser browseren overgangene, og
    // en lukket besked bliver hængende midt i sin udgang.
    await tabB.bringToFront();
    const toast = tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' });
    await expect(toast).toBeVisible({ timeout: 10000 });
    // B viser stadig de gamle — intet skiftes af sig selv
    expect(await groupsIn(tabB)).toBe(before);

    await toast.getByRole('button', { name: 'Hent de nye grupper' }).click();
    await expect.poll(() => groupsIn(tabB), { timeout: 10000 }).toBe(fresh);
    await expect(toast).toHaveCount(0);
});

/**
 * "Hent de nye grupper" skifter hele fordelingen ud. Noterne om fane B's egen
 * sidste kørsel ("… par ender i samme gruppe (Gruppe 1)") handler så om
 * grupper, der ikke står der længere, og skal væk (106. gennemsyn,
 * forgetRunResults i setupNotices.js).
 */
test('"Hent de nye grupper": "Sidste dannelse" nævner ikke fanens egne, forladte grupper', async ({ context }) => {
    const csv = 'Navn\tKøn\n' +
        'Anna\tK\nBo\tM\nCarl\tM\nDan\tM\nEmil\tM\nFrode\tM\nGustav\tM\nHans\tM\nIb\tM\nJens\tM\nKurt\tM\nLis\tK';
    const separateBoys = (page: Page) => page.evaluate(() => {
        (window as any).appDebug.state.currentClass.rules = [{ type: 'separate', column: 'Køn', value: 'M' }];
    });
    const groupsIn = (page: Page) => page.evaluate(() =>
        JSON.stringify(((window as any).appDebug.state.storedStandardGroups || []).map((g: any) => g.members)));

    const tabA = await context.newPage();
    await createClass(tabA, '2a Faner Noter', csv);
    await separateBoys(tabA);
    await goToGroups(tabA);
    await generateGroups(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Faner Noter', { timeout: 30000 });
    await separateBoys(tabB);
    await goToGroups(tabB);
    await generateGroups(tabB);
    const recipeB = await openRecipe(tabB);
    await expect(recipeB.locator('.gh-hint--last', { hasText: 'ender i samme gruppe' })).not.toHaveCount(0);
    await tabB.keyboard.press('Escape');
    const before = await groupsIn(tabB);

    // Fane A danner nye grupper, indtil fordelingen er en anden.
    await tabA.bringToFront();
    let fresh = before;
    for (let i = 0; i < 5 && fresh === before; i++) {
        await generateGroups(tabA);
        fresh = await groupsIn(tabA);
    }
    expect(fresh).not.toBe(before);

    await tabB.bringToFront();
    const toast = tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' });
    await expect(toast).toBeVisible({ timeout: 10000 });
    await toast.getByRole('button', { name: 'Hent de nye grupper' }).click();
    await expect.poll(() => groupsIn(tabB), { timeout: 10000 }).not.toBe(before);

    const after = await openRecipe(tabB);
    await expect(after.locator('.gh-hint--last', { hasText: 'ender i samme gruppe' })).toHaveCount(0);
});

/**
 * Et klik i en celle er ikke en rettelse.
 *
 * Før gemte elevlisten HELE klassen, hver gang markøren forlod en celle —
 * også når læreren bare havde klikket eller tabbet forbi. Med samme klasse
 * åben i to faner betød det: retter hun et navn i fane A, og klikker hun
 * bagefter blot i en celle i fane B (som stadig viser den gamle udgave),
 * skrev B sin gamle udgave over A's rettelse ét sekund senere. Nu gemmer
 * cellen kun, når teksten faktisk er en anden.
 */
test('et klik i en celle i den anden fane skriver ikke en rettelse væk', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a To Faner', { timeout: 30000 });
    await expect(tabB.locator('#table-container tbody tr')).toHaveCount(12);

    // Klassen, som den ligger i lageret (som tekst: navnet skal bare stå i den)
    const storedNames = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content ?? null));

    // Fane A retter Anna til Annika og forlader cellen; gemmet kommer efter 1 sek.
    await tabA.bringToFront();
    const cellA = tabA.locator('#table-container tbody tr').first().locator('td.cell-data').first();
    await expect(cellA).toHaveText('Anna');
    await cellA.click();
    await tabA.keyboard.press('End');
    await tabA.keyboard.type('ka');
    await tabA.keyboard.press('Tab');
    await expect.poll(() => storedNames(tabA), { timeout: 10000 }).toContain('Annaka');

    // Fane B: læreren klikker i en anden elevs celle og går videre uden at skrive.
    await tabB.bringToFront();
    const cellB = tabB.locator('#table-container tbody tr').nth(3).locator('td.cell-data').first();
    await cellB.click();
    await tabB.keyboard.press('Tab');
    // Længere end gemmets ventetid (1 sek.)
    await tabB.waitForTimeout(2500);

    expect(await storedNames(tabB)).toContain('Annaka');
});

/**
 * Et omdøb i den gamle fane må ikke tie advarslen ihjel (315. gennemsyn).
 *
 * Omdøbet skriver kun navnet. Før advarede det selv, med en tekst der kaldte
 * den ANDEN fane forældet, og flyttede fanens stempel frem. Rettede læreren
 * bagefter en celle i den gamle fane, skrev gemmet den anden fanes rettelse
 * væk uden en lyd. Nu tier omdøbet, og gemmet advarer.
 */
test('et omdøb i den gamle fane tier ikke advarslen, når den bagefter gemmer', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('#table-container tbody tr')).toHaveCount(12);
    const stored = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0] ?? null));
    const warning = (page: Page) => page.locator('.toast, .notification')
        .filter({ hasText: 'også åben i en anden fane' });

    // Fane A retter Anna til Annaka.
    await tabA.bringToFront();
    const cellA = tabA.locator('#table-container tbody tr').first().locator('td.cell-data').first();
    await cellA.click();
    await tabA.keyboard.press('End');
    await tabA.keyboard.type('ka');
    await tabA.keyboard.press('Tab');
    await expect.poll(() => stored(tabA), { timeout: 10000 }).toContain('Annaka');

    // Fane B (som stadig viser Anna) omdøber klassen gennem klassemenuen.
    await tabB.bringToFront();
    await tabB.locator('.class-trigger').click();
    const row = tabB.locator('.class-list .class-item').filter({ hasText: '2a To Faner' }).first();
    await row.locator('.rename-btn, button[title*="Omdøb"]').first().click();
    const input = tabB.locator('.modal-overlay input[type="text"]').first();
    await expect(input).toBeVisible({ timeout: 5000 });
    await input.fill('2a Omdøbt');
    await tabB.getByRole('dialog').getByRole('button', { name: /^(Gem|OK|Omdøb)$/ }).first().click();
    await expect.poll(() => stored(tabB), { timeout: 10000 }).toContain('2a Omdøbt');
    await tabB.keyboard.press('Escape');
    expect(await stored(tabB)).toContain('Annaka');
    await expect(warning(tabB)).toHaveCount(0);

    // Fane B retter en anden elev. Gemmet skriver Annaka væk, men nu siger det det.
    const cellB = tabB.locator('#table-container tbody tr').nth(3).locator('td.cell-data').first();
    await cellB.click();
    await tabB.keyboard.press('End');
    await tabB.keyboard.type('x');
    await tabB.keyboard.press('Tab');
    await expect(warning(tabB)).toBeVisible({ timeout: 10000 });
});

/**
 * Et omdøb i den ene fane skal også stå i den anden (317. gennemsyn).
 *
 * Menuen fik det nye navn, men topbjælken, "Vis for klassen", Excel-filens
 * navn og forslaget i "Gem session" bar det gamle, til fanen blev genindlæst.
 */
test('et omdøb i den ene fane står i den andens topbjælke', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger .class-name')).toHaveText('2a To Faner');

    await tabA.bringToFront();
    await tabA.locator('.class-trigger').click();
    const row = tabA.locator('.class-list .class-item').filter({ hasText: '2a To Faner' }).first();
    await row.locator('.rename-btn, button[title*="Omdøb"]').first().click();
    const input = tabA.locator('.modal-overlay input[type="text"]').first();
    await expect(input).toBeVisible({ timeout: 5000 });
    await input.fill('2a Omdøbt');
    await tabA.getByRole('dialog').getByRole('button', { name: /^(Gem|OK|Omdøb)$/ }).first().click();

    await tabB.bringToFront();
    await expect(tabB.locator('.class-trigger .class-name')).toHaveText('2a Omdøbt', { timeout: 10000 });
});

/**
 * Samme fejl, større: at LUKKE den gamle fane.
 *
 * `flushPendingWrites()` gemmer en sidste gang, når en fane lukkes — for at
 * redde en celle, læreren stod i. Men den gemte også, når fanen intet havde
 * rørt. Åbnede læreren Grupper igen fra Lectio, arbejdede i den nye fane og
 * lukkede så den gamle, skrev den gamle sin udgave over ALT det nye (målt
 * 10/11 2026). Nu skriver en fane kun det, den selv har ændret.
 */
test('lukkes den urørte anden fane, skriver den ikke en rettelse væk', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('#table-container tbody tr')).toHaveCount(12);
    const stored = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content ?? null));

    // Fane A retter et navn og danner grupper (de ligger i deres egen nøgle).
    await tabA.bringToFront();
    const cellA = tabA.locator('#table-container tbody tr').first().locator('td.cell-data').first();
    await cellA.click();
    await tabA.keyboard.press('End');
    await tabA.keyboard.type('ka');
    await tabA.keyboard.press('Tab');
    await expect.poll(() => stored(tabA), { timeout: 10000 }).toContain('Annaka');
    await goToGroups(tabA);
    await generateGroups(tabA);

    // Vent, til fane A står stille, og tag et billede af HELE lageret.
    const everything = (page: Page) => page.evaluate(() =>
        JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    await expect.poll(async () => {
        const a = await everything(tabA);
        await tabA.waitForTimeout(1200);
        return a === await everything(tabA) ? a : null;
    }, { timeout: 20000 }).not.toBeNull();
    const before = await everything(tabA);

    // Den urørte fane B lukkes — og gemmer en sidste gang (flushPendingWrites).
    await tabB.close({ runBeforeUnload: true });
    await tabA.waitForTimeout(1500);

    expect(await stored(tabA)).toContain('Annaka');
    // Intet andet er heller skrevet: grupperne, historikken og indstillingerne
    // ligger i egne nøgler og gemmes kun, når der venter noget (debounce.flush).
    expect(await everything(tabA)).toBe(before);
});

/**
 * En backup i den gamle fane er heller ikke en rettelse.
 *
 * Fanen husker, hvilken udgave af klassen den har på skærmen, og skriver kun,
 * når den selv har ændret noget (_hasOwnChange i classStore.js). Men backuppen
 * læste klasserne gennem samme vej som indlæsningen og flyttede dermed fanens
 * "set" til lagerets NYE udgave — mens skærmen stadig viste den gamle. Tog
 * læreren en backup i den gamle fane og lukkede den bagefter, skrev den sin
 * gamle udgave over den nye fanes rettelser, og uden advarsel. Målt 10/11 2026.
 */
test('en backup i den urørte anden fane skriver ikke en rettelse væk, når den lukkes', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('#table-container tbody tr')).toHaveCount(12);
    const stored = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content ?? null));

    // Fane A retter Anna til Annaka.
    await tabA.bringToFront();
    const cellA = tabA.locator('#table-container tbody tr').first().locator('td.cell-data').first();
    await cellA.click();
    await tabA.keyboard.press('End');
    await tabA.keyboard.type('ka');
    await tabA.keyboard.press('Tab');
    await expect.poll(() => stored(tabA), { timeout: 10000 }).toContain('Annaka');

    // Fane B (viser stadig Anna) tager en backup af alle klasser.
    await tabB.bringToFront();
    await tabB.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await tabB.getByRole('button', { name: 'Eksportér', exact: true }).click();
    // Alle klasser er valgt fra start (249).
    await expect(tabB.getByRole('button', { name: 'Fravælg alle' })).toBeVisible();
    const pending = tabB.waitForEvent('download');
    await tabB.getByRole('button', { name: /Download backup/i }).click();
    await pending;

    // Fane B lukkes — flushPendingWrites() gemmer en sidste gang.
    await tabB.close({ runBeforeUnload: true });
    await tabA.waitForTimeout(1500);

    expect(await stored(tabA)).toContain('Annaka');
});

/**
 * Et klik i gruppestørrelsen er heller ikke en rettelse.
 *
 * Ældre klasser har størrelsen gemt som tekst ("4"), feltet giver et tal (4).
 * Bare at klikke i feltet og videre talte derfor som en ændring, og den
 * gamle fane gemte HELE sin udgave af klassen — oven i den nye fanes
 * rettelser. Målt 10/11 2026. Se sameSettings() i GroupsTab.vue.
 */
test('et klik i gruppestørrelsen i den anden fane skriver ikke en rettelse væk', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('#table-container tbody tr')).toHaveCount(12);
    const stored = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content ?? null));

    await tabA.bringToFront();
    const cellA = tabA.locator('#table-container tbody tr').first().locator('td.cell-data').first();
    await cellA.click();
    await tabA.keyboard.press('End');
    await tabA.keyboard.type('ka');
    await tabA.keyboard.press('Tab');
    await expect.poll(() => stored(tabA), { timeout: 10000 }).toContain('Annaka');

    // Fane B: læreren åbner gruppestørrelsen og går ud af feltet uden at ændre det.
    await tabB.bringToFront();
    await goToGroups(tabB);
    const dialog = await openRecipe(tabB);
    await dialog.locator('.rtok__btn[aria-label^="Gruppernes størrelse:"]').click();
    const input = dialog.locator('.rtok__pop input[type=number]');
    await input.focus();
    await input.blur();
    // Længere end indstillingernes (300 ms) og gemmets (1 sek.) ventetid
    await tabB.waitForTimeout(2500);

    expect(await stored(tabA)).toContain('Annaka');
});

/**
 * Matrix-runden i den gamle fane.
 *
 * Har stamgrupperne ingen emner, skifter matrix-opskriften selv til
 * "Stamgruppe" — og gemte før hele klassen i samme øjeblik, så bare at
 * åbne Matrix-runden i den gamle fane skrev den nye fanes rettelser væk.
 * Et klik på det, der allerede er valgt ("Én fra hver"), gjorde det samme.
 * Målt 10/11 2026.
 */
test('at åbne Matrix-runden i den anden fane skriver ikke en rettelse væk', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    await goToGroups(tabA);
    await generateGroups(tabA);
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a To Faner', { timeout: 30000 });
    const stored = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content ?? null));

    // Fane A går tilbage til elevlisten og retter Anna til Annaka.
    await tabA.bringToFront();
    await tabA.locator('.nav-tab').filter({ hasText: /Elevliste|Elever/ }).first().click();
    const cellA = tabA.locator('#table-container tbody tr').first().locator('td.cell-data').first();
    await cellA.click();
    await tabA.keyboard.press('End');
    await tabA.keyboard.type('ka');
    await tabA.keyboard.press('Tab');
    await expect.poll(() => stored(tabA), { timeout: 10000 }).toContain('Annaka');

    // Fane B: Matrix-runden, opskriften, og et klik på det, der allerede er valgt.
    await tabB.bringToFront();
    await goToGroups(tabB);
    await goToMatrix(tabB);
    const dialog = await openRecipe(tabB);
    await dialog.locator('.rtok__btn[aria-label^="Sådan blandes der"]').click();
    await dialog.locator('.rtok__pop').getByRole('button', { name: 'Én fra hver', exact: true }).click();
    // Længere end indstillingernes (300 ms) og gemmets (1 sek.) ventetid
    await tabB.waitForTimeout(2500);

    expect(await stored(tabA)).toContain('Annaka');
});

/**
 * En klasse gemt af en ældre udgave af Grupper.
 *
 * Indlæsningen retter en del i hukommelsen: regler i det gamle format
 * (`attribute` i stedet for `column`), og felter, som nyere udgaver altid
 * gemmer (`hiddenColumns`, `togetherGroups`, `columnOrders` …). Før 10/11 2026
 * blev det ikke gemt med det samme, så fanens første gem var en "ændring" —
 * også det sidste gem, når en urørt fane blev lukket. Den skrev så hele sin
 * gamle udgave over det, læreren havde rettet i den anden fane. Målt med en
 * sonde over 17 gamle klasseformer; nu gemmes rettelserne, mens fanen
 * indlæser (`selectClass` i useClasses.js).
 */
test('en klasse fra en ældre udgave: den urørte anden fane skriver ikke en rettelse væk', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const stored = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content ?? null));
    await expect.poll(() => stored(tabA), { timeout: 10000 }).toContain('hiddenColumns');

    // Klassen ligger i lageret, som en ældre udgave gemte den.
    await tabA.evaluate(() => {
        const list = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const c = list[0].content;
        delete c.hiddenColumns;
        delete c.togetherGroups;
        delete c.columnOrders;
        c.rules = [{ type: 'distribute', attribute: 'Køn', value: '' }];
        localStorage.setItem('grupdk_classes', JSON.stringify(list));
    });

    // Fane B åbner den, som den ligger.
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('#table-container tbody tr')).toHaveCount(12);
    await tabB.waitForTimeout(500);

    // Fane A retter Anna til Annaka.
    await tabA.bringToFront();
    const cellA = tabA.locator('#table-container tbody tr').first().locator('td.cell-data').first();
    await cellA.click();
    await tabA.keyboard.press('End');
    await tabA.keyboard.type('ka');
    await tabA.keyboard.press('Tab');
    await expect.poll(() => stored(tabA), { timeout: 10000 }).toContain('Annaka');

    // Den urørte fane B lukkes — flushPendingWrites() gemmer en sidste gang.
    await tabB.close({ runBeforeUnload: true });
    await tabA.waitForTimeout(1500);

    expect(await stored(tabA)).toContain('Annaka');
});

/**
 * Vis-kolonnen efter en genindlæsning i Hjælp.
 *
 * Vis-kolonnen blev før kun sat af elevlistens side (ClassView), som ikke
 * findes, når siden er genindlæst, mens læreren står i Hjælp. Så stod den
 * tom, og det sidste gem, når fanen blev lukket, skrev den første kolonne
 * ind i stedet for lærerens valg — og var dermed også en "ændring", der
 * skrev hele klassen. Nu sætter indlæsningen den (`syncDisplayColumn`).
 */
test('lukkes fanen efter en genindlæsning i Hjælp, bliver lærerens Vis-kolonne stående', async ({ context }) => {
    const tab = await context.newPage();
    await createClass(tab, '2a To Faner');
    await expect.poll(() => tab.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content?.hiddenColumns), { timeout: 10000 })
        .toBeTruthy();

    // Læreren har valgt "Vis: Køn" og står i Hjælp, da siden genindlæses.
    await tab.evaluate(() => {
        const list = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        list[0].content.id_column = 'Køn';
        localStorage.setItem('grupdk_classes', JSON.stringify(list));
        sessionStorage.setItem('grupdk_nav_view', 'help');
    });
    await tab.reload();
    await tab.waitForFunction(() => (window as any).appDebug?.state?.currentClass?.filename, null, { timeout: 30000 });
    expect(await tab.evaluate(() => (window as any).appDebug.state.navView)).toBe('help');
    expect(await tab.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Køn');

    await tab.close({ runBeforeUnload: true });
    const st = await context.storageState();
    const raw = st.origins.flatMap(o => o.localStorage).find(e => e.name === 'grupdk_classes')!.value;
    expect(JSON.parse(raw)[0].content.id_column).toBe('Køn');
});

/**
 * Vis-kolonnen efter en tur i Hjælp — uden genindlæsning.
 *
 * Elevlistens side tegnes forfra, hver gang læreren kommer tilbage til den,
 * og den satte Vis-kolonnen ud fra klassens gemte `id_column`. Men valget
 * under "Vis:" skrev kun til skærmen, aldrig til klassen, så efter Hjælp →
 * Elevliste stod den gamle kolonne der igen, og næste gem skrev den tilbage.
 * Fundet 10/11 2026 (75. gennemsyn). Nu gemmes valget med det samme.
 */
test('Vis-kolonnen bliver stående efter en tur i Hjælp', async ({ page }) => {
    await createClass(page, '2a To Faner');
    await page.locator('#id-column-select').selectOption('Køn');
    await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content?.id_column), { timeout: 10000 })
        .toBe('Køn');

    await page.getByRole('button', { name: 'Om programmet' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.navView)).toBe('help');
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await expect(page.locator('#table-container tbody tr')).toHaveCount(12);

    expect(await page.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Køn');
    await page.close({ runBeforeUnload: true });
    const st = await page.context().storageState();
    const raw = st.origins.flatMap(o => o.localStorage).find(e => e.name === 'grupdk_classes')!.value;
    expect(JSON.parse(raw)[0].content.id_column).toBe('Køn');
});

/**
 * Beskeden lukket med krydset — og den anden fane danner igen.
 *
 * Før huskede fanen bare "sagt til om denne klasse", til læreren trykkede
 * "Hent de nye grupper". Lukkede hun beskeden med krydset, var den brugt op:
 * dannede den anden fane grupper én gang til, kom der ingen ny besked, og et
 * træk i den gamle fane skrev den nye kørsel væk uden en lyd. Nu kommer
 * beskeden igen, når den anden fane gemmer en anden fordeling.
 */
test('en ny kørsel i den anden fane siges højt igen, når beskeden er lukket med krydset', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Kryds');
    await goToGroups(tabA);
    await generateGroups(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Kryds', { timeout: 30000 });
    const groupsIn = (page: Page) => page.evaluate(() =>
        JSON.stringify(((window as any).appDebug.state.storedStandardGroups || []).map((g: any) => g.members)));
    const shownInB = await groupsIn(tabB);

    /** Lad A danne, til fordelingen er en anden end `than`, og vent, til A står stille. */
    async function newRunInA(than: string[]) {
        let fresh = await groupsIn(tabA);
        for (let i = 0; i < 8 && than.includes(fresh); i++) {
            await generateGroups(tabA);
            fresh = await groupsIn(tabA);
        }
        expect(than).not.toContain(fresh);
        await expect.poll(async () => {
            const a = await groupsIn(tabA);
            await tabA.waitForTimeout(1000);
            return a === await groupsIn(tabA) ? a : null;
        }, { timeout: 20000 }).not.toBeNull();
        return groupsIn(tabA);
    }

    const firstRun = await newRunInA([shownInB]);
    await tabB.bringToFront();
    const toast = tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' });
    await expect(toast).toBeVisible({ timeout: 10000 });
    await toast.getByRole('button', { name: 'Luk' }).click();
    await expect(toast).toHaveCount(0);

    await tabA.bringToFront();
    await newRunInA([shownInB, firstRun]);
    await tabB.bringToFront();
    await expect(toast).toBeVisible({ timeout: 10000 });
    // B viser stadig sine egne — intet skiftes af sig selv
    expect(await groupsIn(tabB)).toBe(shownInB);
});

/**
 * Et vindue står åbent, mens klassen slettes i den anden fane.
 *
 * Vinduerne (Ranger værdier, Kategorisér, Efternøler, Gem session …) skriver
 * i `state.currentClass`, når der trykkes OK. Sletningen i den anden fane
 * lukker klassen her (closeOpenClass), men vinduet blev stående over
 * Oversigten — om en klasse, der ikke findes længere. OK gav så en fejl i
 * konsollen (`state.currentClass` er null), og vinduet stod der stadig.
 * Nu lukkes vinduerne med klassen.
 */
test('et åbent vindue lukkes, når klassen slettes i den anden fane', async ({ context }) => {
    const tabA = await context.newPage();
    const errors: string[] = [];
    tabA.on('pageerror', e => errors.push(e.message));
    await createClass(tabA, '2a To Faner');

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a To Faner', { timeout: 30000 });

    // Fane A: læreren har "Ranger værdier" åbent.
    await tabA.bringToFront();
    await tabA.locator('#rank-btn').click();
    await expect(tabA.locator('.modal-overlay')).toHaveCount(1);
    // Vinduet gør siden bagved inert — tjekkes, så "levende igen" længere
    // nede beviser noget (145. gennemsyn).
    await expect(tabA.locator('[inert]:not([data-modal-keep])')).not.toHaveCount(0);

    await tabB.bringToFront();
    await deleteClass(tabB, '2a To Faner');

    await expect(tabA.locator('.toast, .notification').filter({ hasText: 'slettet i en anden fane' }))
        .toBeVisible({ timeout: 10000 });
    await expect(tabA.locator('.modal-overlay')).toHaveCount(0);
    // Og siden bagved kan bruges igen (vinduet gjorde den inert).
    await expect(tabA.locator('[inert]:not([data-modal-keep])')).toHaveCount(0);
    expect(errors).toEqual([]);
});

/**
 * "Hent de nye grupper", mens Efternøler-vinduet står åbent.
 *
 * Beskeden kan trykkes på oven over vinduet (data-modal-keep). Får en valgt
 * elev en gruppe i den anden fanes grupper, forsvinder hun fra vinduets
 * liste — men hun blev hængende i valget, "Tilføj til gruppe" kunne stadig
 * trykkes, og så blev hun flyttet ud af den gruppe, hun lige havde fået, uden
 * at læreren kunne se, at hun var valgt.
 */
test('Efternøler: en valgt elev, der får en gruppe ved "Hent de nye grupper", bliver ikke flyttet', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    await goToGroups(tabA);
    await generateGroups(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a To Faner', { timeout: 30000 });
    await goToGroups(tabB);

    // Fane B: én elev står uden gruppe (kun i fanens hukommelse — som efter
    // en elev, der er kommet til siden dannelsen).
    const loose = await tabB.evaluate(() => {
        const g = (window as any).appDebug.state.storedStandardGroups;
        return String(g[0].members.shift());
    });
    await tabB.locator('button.action-pill[title="Tilføj efternøler"]').click();
    const dialog = tabB.locator('.modal-overlay');
    await expect(dialog).toBeVisible();
    await dialog.locator(`input[type="checkbox"][value="${loose}"]`).check();
    const add = dialog.getByRole('button', { name: 'Tilføj til gruppe' });
    await expect(add).toBeEnabled();

    // Fane A danner igen — dér har alle en gruppe.
    await tabA.bringToFront();
    await generateGroups(tabA);
    const groupsIn = (page: Page) => page.evaluate(() =>
        JSON.stringify(((window as any).appDebug.state.storedStandardGroups || []).map((g: any) => g.members)));
    await expect.poll(async () => {
        const a = await groupsIn(tabA);
        await tabA.waitForTimeout(1000);
        return a === await groupsIn(tabA) ? a : null;
    }, { timeout: 20000 }).not.toBeNull();
    const fresh = await groupsIn(tabA);

    await tabB.bringToFront();
    const toast = tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' });
    await expect(toast).toBeVisible({ timeout: 10000 });
    await toast.getByRole('button', { name: 'Hent de nye grupper' }).click();
    await expect.poll(() => groupsIn(tabB), { timeout: 10000 }).toBe(fresh);

    // Hun står ikke på listen længere, og intet er valgt.
    await expect(dialog.locator(`input[type="checkbox"][value="${loose}"]`)).toHaveCount(0);
    await expect(add).toBeDisabled();
});

/** En tom klasse via klassemenuens "+" — virker også, når der allerede er klasser. */
async function newClassViaMenu(page: Page, name: string) {
    await page.locator('.class-trigger').click();
    await page.getByTitle('Opret ny klasse').click();
    const input = page.getByPlaceholder('Navn på klasse');
    await input.fill(name);
    await page.getByRole('button', { name: 'Opret', exact: true }).click();
    await expect(page.locator('.class-trigger')).toContainText(name, { timeout: 30000 });
}

/**
 * Topbjælkens "Slet klasse" står åben i fane A, og klassen slettes i fane B.
 *
 * Vinduet ligger ikke i modalState, så closeAll() lukkede det ikke, og "Slet"
 * stod klar til et filnavn, som fane B kunne give til en NY klasse (filnavnet
 * kommer af navnet). Nu lukkes vinduet, når klassen forsvinder (tematik 109).
 */
test('"Slet klasse" lukkes, når klassen slettes i den anden fane', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '3b Bliver');
    await newClassViaMenu(tabA, '2a Slettes');

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Slettes', { timeout: 30000 });

    // Fane A: åbn "Slet klasse" for 2a — men tryk ikke endnu.
    await tabA.locator('.class-trigger').click();
    await tabA.locator('.class-list .class-item').filter({ hasText: '2a Slettes' })
        .locator('.delete-btn').click();
    const confirmA = tabA.getByRole('dialog').filter({ hasText: 'Slet klasse' });
    await expect(confirmA).toBeVisible();

    // Fane B sletter 2a.
    await deleteClass(tabB, '2a Slettes');

    await expect(confirmA).toHaveCount(0, { timeout: 10000 });
    // Den anden klasse er urørt.
    const names = await tabB.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: any) => c.name));
    expect(names).toEqual(['3b Bliver']);
});

/**
 * "Overskriv mine" i fane A må kun overskrive de klasser, der stod på listen.
 *
 * Backuppen har 2a (findes, står på listen) og 3b (fandtes ikke). Mens
 * vinduet står åbent, opretter fane B en klasse "3b". Før blev den overskrevet
 * uden at stå på listen; nu gendannes backuppens 3b som kopi ved siden af.
 */
test('"Overskriv mine" overskriver ikke en klasse, der blev oprettet i den anden fane imens', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Gendan');
    const stored = await tabA.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]);
    const entry = (filename: string, name: string, student: string) => ({
        ...stored.content, filename, name,
        data: [{ Navn: student, Køn: 'K', Karakter: '10', _rowId: 'r_' + student }],
    });
    const backup = JSON.stringify([
        entry(stored.filename, '2a Gendan', 'Backup-Anna'),
        entry('3b_ny.csv', '3b Ny', 'Backup-Bo'),
    ]);

    await tabA.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await tabA.getByRole('button', { name: 'Importér', exact: true }).click();
    await tabA.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await tabA.setInputFiles('input[type=file]', {
        name: 'grupdk_backup.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf-8'),
    });
    await tabA.getByRole('button', { name: /Importér Filer/i }).click();
    const overwrite = tabA.getByRole('button', { name: /Overskriv mine/i });
    await expect(overwrite).toBeVisible();
    // Kun 2a står på listen. Siden 410. siger linjen også, at klassens 12
    // elever ikke er i backup-filen (den har kun Backup-Anna).
    const listed = tabA.locator('.collision-list li');
    await expect(listed).toHaveCount(1);
    await expect(listed).toContainText('2a Gendan');
    await expect(listed).toContainText('12 elever i klassen er ikke i backup-filen');

    // Imens: fane B opretter "3b Ny" (filnavn 3b_ny.csv).
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Gendan', { timeout: 30000 });
    await newClassViaMenu(tabB, '3b Ny');

    await overwrite.click();
    await expect.poll(() => tabA.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length), { timeout: 10000 }).toBe(3);

    const classes = await tabA.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')
            .map((c: any) => ({ f: c.filename, n: c.name, first: c.content.data[0]?.Navn ?? null })));
    // Fane B's 3b (tom, oprettet med "+") er urørt …
    expect(classes.find((c: any) => c.f === '3b_ny.csv')).toEqual({ f: '3b_ny.csv', n: '3b Ny', first: null });
    // … backuppens 3b står ved siden af …
    expect(classes.find((c: any) => c.n === '3b Ny (gendannet)')?.first).toBe('Backup-Bo');
    // … og 2a, som læreren sagde ja til, er overskrevet.
    expect(classes.find((c: any) => c.f === stored.filename)?.first).toBe('Backup-Anna');
    await expect(tabA.locator('.toast, .notification').filter({ hasText: 'gendannet som kopi' }))
        .toBeVisible({ timeout: 10000 });
});

/**
 * Værnet i selve sletningen — uden hjælp fra storage-hændelsen.
 *
 * Klassen fjernes fra lageret i fanens EGEN fane (en fane får ikke sin egen
 * storage-hændelse), så "Slet klasse" står stadig åben. "Slet" skal så sige,
 * at klassen allerede er væk, i stedet for at rydde op i tavshed.
 */
test('"Slet" på en klasse, der allerede er væk, siger det — og rører ikke de andre', async ({ page }) => {
    await createClass(page, '3b Bliver');
    await newClassViaMenu(page, '2a Væk');

    await page.locator('.class-trigger').click();
    await page.locator('.class-list .class-item').filter({ hasText: '2a Væk' })
        .locator('.delete-btn').click();
    const confirm = page.getByRole('dialog').filter({ hasText: 'Slet klasse' });
    await expect(confirm).toBeVisible();

    await page.evaluate(() => {
        const list = JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        localStorage.setItem('grupdk_classes',
            JSON.stringify(list.filter((c: any) => c.name !== '2a Væk')));
        (window as any).appDebug.classStore._invalidateClassesCache();
    });
    await confirm.getByRole('button', { name: 'Slet', exact: true }).click();

    await expect(page.locator('.toast, .notification').filter({ hasText: 'allerede slettet' }))
        .toBeVisible({ timeout: 10000 });
    const names = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: any) => c.name));
    expect(names).toEqual(['3b Bliver']);
});

/**
 * En lås i den anden fane (269. gennemsyn, 8/12 2026).
 *
 * Før talte kun eleverne, når fanen så efter, om grupperne var ændret i en
 * anden fane. Låste læreren en gruppe i fane A uden at flytte nogen, sagde
 * fane B intet. Næste lås i B skrev så B's låse (uden A's) over i lageret,
 * og låsen fra A var væk uden en lyd.
 */
test('en lås i den anden fane siges højt og kan hentes', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Laas');
    await goToGroups(tabA);
    await generateGroups(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Laas', { timeout: 30000 });
    await goToGroups(tabB);
    const cardsB = tabB.locator('.group-card:not(.group-list-leave-active)');
    await expect(cardsB.first()).toBeVisible();
    await expect(cardsB.first()).toHaveAttribute('data-locked', 'false');

    // A låser første gruppe. Ingen elev flyttes.
    await tabA.bringToFront();
    const firstA = tabA.locator('.group-card:not(.group-list-leave-active)').first();
    await firstA.locator('.lock-btn').click();
    await expect(firstA).toHaveAttribute('data-locked', 'true');

    await tabB.bringToFront();
    const toast = tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' });
    await expect(toast).toBeVisible({ timeout: 10000 });
    // Intet skiftes af sig selv
    await expect(cardsB.first()).toHaveAttribute('data-locked', 'false');
    await toast.getByRole('button', { name: 'Hent de nye grupper' }).click();
    await expect(cardsB.first()).toHaveAttribute('data-locked', 'true');
});

/**
 * Et kolonneomdøb i den ene fane (335. gennemsyn).
 *
 * Omdøbet skriver det nye navn i hver elevrække, i reglerne og i rangeringen.
 * Den anden fane har stadig det gamle navn i hukommelsen. Lukkes den urørt,
 * må den ikke skrive kolonnen tilbage under det gamle navn. Retter læreren
 * en celle dér, skriver gemmet omdøbet væk, men så skal det siges.
 * Grupperne gemmes som elev-id'er og rører ikke kolonnenavnene.
 */
test('et kolonneomdøb i den ene fane: den anden skriver ikke det gamle navn tilbage uden at sige det', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a To Faner');
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('#table-container tbody tr')).toHaveCount(12);
    const tabC = await context.newPage();
    await gotoAppReady(tabC);
    await expect(tabC.locator('#table-container tbody tr')).toHaveCount(12);
    const columns = (page: Page) => page.evaluate(() =>
        JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content?.columns ?? null));
    const warning = (page: Page) => page.locator('.toast, .notification')
        .filter({ hasText: 'også åben i en anden fane' });

    // Fane A omdøber Karakter til Niveau.
    await tabA.bringToFront();
    await tabA.locator('th').filter({ hasText: 'Karakter' }).first().dblclick();
    const input = tabA.locator('.modal-content input[type="text"]');
    await expect(input).toBeVisible();
    await input.fill('Niveau');
    await tabA.getByRole('button', { name: 'Omdøb', exact: true }).click();
    await expect.poll(() => columns(tabA), { timeout: 10000 }).toContain('Niveau');

    // Den urørte fane C lukkes og gemmer en sidste gang: intet skrives.
    await tabC.close({ runBeforeUnload: true });
    await tabA.waitForTimeout(1500);
    expect(await columns(tabA)).toContain('Niveau');
    expect(await columns(tabA)).not.toContain('Karakter');

    // Fane B (som stadig viser Karakter) retter en celle: gemmet advarer.
    await tabB.bringToFront();
    await expect(tabB.locator('th').filter({ hasText: 'Karakter' })).toHaveCount(1);
    const cellB = tabB.locator('#table-container tbody tr').nth(3).locator('td.cell-data').first();
    await cellB.click();
    await tabB.keyboard.press('End');
    await tabB.keyboard.type('x');
    await tabB.keyboard.press('Tab');
    await expect(warning(tabB)).toBeVisible({ timeout: 10000 });
});

/**
 * Samme klasse slettes to gange i den anden fane (534. gennemsyn).
 *
 * Fane B sletter "2a", importerer "2a" igen (samme filnavn, for det kommer af
 * navnet), og fane A åbner den nye. Sletter B den igen, skal A sige det igen.
 * Før huskede A, at den allerede havde advaret om filnavnet, og lukkede
 * klassen anden gang uden et ord.
 */
test('en klasse, der slettes anden gang i den anden fane, giver beskeden igen', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Igen');
    // Tæl beskederne i fane A, så en besked, der forsvinder af sig selv,
    // ikke gør tællingen usikker.
    await tabA.evaluate(() => {
        const w = window as any;
        w.__deletedWarnings = 0;
        const orig = w.notifyError;
        w.notifyError = (m: string, ...rest: unknown[]) => {
            if (String(m).includes('slettet i en anden fane')) w.__deletedWarnings++;
            return orig(m, ...rest);
        };
    });
    const warnings = () => tabA.evaluate(() => (window as any).__deletedWarnings);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Igen', { timeout: 30000 });

    await deleteClass(tabB, '2a Igen');
    await expect.poll(warnings, { timeout: 10000 }).toBe(1);
    await expect.poll(() => tabA.evaluate(() => (window as any).appDebug.state.currentClass), { timeout: 10000 }).toBeNull();

    // B opretter klassen igen med samme navn, og A åbner den i klassemenuen.
    await createClass(tabB, '2a Igen');
    await tabA.locator('.class-trigger').click();
    await tabA.locator('.class-list .class-item').filter({ hasText: '2a Igen' })
        .filter({ has: tabA.locator('.delete-btn') }).first().locator('.name').click();
    await expect.poll(() => tabA.evaluate(() => (window as any).appDebug.state.currentClass?.name), { timeout: 10000 })
        .toBe('2a Igen');

    await deleteClass(tabB, '2a Igen');
    await expect.poll(warnings, { timeout: 10000 }).toBe(2);
    await expect.poll(() => tabA.evaluate(() => (window as any).appDebug.state.currentClass), { timeout: 10000 }).toBeNull();
});
