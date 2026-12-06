import { test, expect } from '@playwright/test';
import { createClass, createClassAndGoToGroups, goToGroups, openRecipe, addRecipeRule, addTopics } from './helpers';

// Fire kolonner, der alle kan fordeles — så tre Fordel-regler er gentagne
// typer, og rækkefølgen er en prioritering (pilene vises)
const CSV_FOUR =
    'Navn\tKøn\tKarakter\tHold\tSprog\n' +
    'Anna\tK\t10\tA\tTysk\nBob\tM\t7\tB\tFransk\nClara\tK\t12\tA\tTysk\nDavid\tM\t4\tB\tFransk\n' +
    'Emma\tK\t10\tA\tTysk\nFrank\tM\t7\tB\tFransk\nGitte\tK\t12\tA\tTysk\nHans\tM\t4\tB\tFransk';

// Opskriftens ord-menuer og regellinjer med tastaturet alene. Fokus må aldrig
// falde ud af vinduet (til siden selv), og en knap skal virke igen ved næste
// tryk. Knapperne trykkes med Enter på en fokuseret knap — ikke klik — fordi
// det er tastaturvejen, der testes.

const ruleLine = (dialog, i: number) => dialog.locator(`.recipe__line--rule[data-rule-index="${i}"]`);
const ruleTexts = (dialog) => dialog.locator('.recipe__line--rule .recipe__text').allTextContents();

test('et fjernet emne giver fokus videre til næste emnes kryds', async ({ page }) => {
    await createClassAndGoToGroups(page);
    await addTopics(page, ['Alfa', 'Beta', 'Gamma']);
    const dialog = await openRecipe(page);
    await dialog.locator('.rtok__btn[aria-label^="Emner:"]').focus();
    await page.keyboard.press('Enter');
    const pop = dialog.locator('.rtok__pop');
    // Menuen åbner med fokus i feltet. Før stod feltet usynligt i 0,2 sek.
    // (en global `transition` på alt, også visibility), og fokus blev på ordet.
    await expect(pop.getByRole('textbox', { name: 'Nyt emne' })).toBeFocused();

    await pop.getByRole('button', { name: 'Fjern Beta' }).focus();
    await page.keyboard.press('Enter');
    await expect(pop.getByRole('button', { name: 'Fjern Gamma' })).toBeFocused();
    // Det sidste: fokus går til det forrige
    await page.keyboard.press('Enter');
    await expect(pop.getByRole('button', { name: 'Fjern Alfa' })).toBeFocused();
    // Det allersidste: fokus til feltet
    await page.keyboard.press('Enter');
    await expect(pop.getByRole('textbox', { name: 'Nyt emne' })).toBeFocused();
});

test('et emne, der står der i forvejen, siges højt — og teksten bliver stående', async ({ page }) => {
    // 142. gennemsyn, småting (o): "eu", når "EU" står der, tømte feltet uden
    // et ord, så det så ud, som om emnet var tilføjet.
    await createClassAndGoToGroups(page);
    await addTopics(page, ['EU']);
    const dialog = await openRecipe(page);
    await dialog.locator('.rtok__btn[aria-label^="Emner:"]').click();
    const pop = dialog.locator('.rtok__pop');
    const input = pop.getByRole('textbox', { name: 'Nyt emne' });
    await input.fill('eu');
    await input.press('Enter');
    await expect(pop.getByRole('status')).toHaveText('"EU" står der allerede.');
    await expect(input).toHaveValue('eu');
    await expect(input).toBeFocused();
    await expect(pop.locator('.recipe-topics__name')).toHaveCount(1);
    // Beskeden går, så snart læreren retter i feltet; et nyt emne tilføjes som før.
    await input.fill('Nato');
    await expect(pop.getByRole('status')).toHaveCount(0);
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await expect(pop.locator('.recipe-topics__name')).toHaveCount(2);
});

test('"Flyt ned" to gange flytter reglen to pladser', async ({ page }) => {
    await createClass(page, 'Fire kolonner', CSV_FOUR);
    await goToGroups(page);
    for (const column of ['Køn', 'Hold', 'Sprog', 'Karakter']) await addRecipeRule(page, { column });
    const dialog = await openRecipe(page);
    const before = await ruleTexts(dialog);
    const first = before[0];

    await ruleLine(dialog, 0).getByRole('button', { name: 'Flyt ned' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect.poll(() => ruleTexts(dialog).then(t => t.indexOf(first))).toBe(2);
    await expect(ruleLine(dialog, 2).getByRole('button', { name: 'Flyt ned' })).toBeFocused();
    // Helt nederst er "Flyt ned" grå; fokus går til "Flyt op" på samme linje
    await page.keyboard.press('Enter');
    await expect.poll(() => ruleTexts(dialog).then(t => t.indexOf(first))).toBe(3);
    await expect(ruleLine(dialog, 3).getByRole('button', { name: 'Flyt op (vigtigere)' })).toBeFocused();
});

test('"Fjern reglen" giver fokus videre — og til "+ Tilføj regel", når der ikke er flere', async ({ page }) => {
    await createClassAndGoToGroups(page);
    await addRecipeRule(page, { column: 'Køn' });
    await addRecipeRule(page, { type: 'Saml', column: 'Karakter' });
    const dialog = await openRecipe(page);
    const n = await dialog.locator('.recipe__line--rule').count();

    // Krydset siger, hvilken regel det fjerner (ens navne på hver linje kan
    // en skærmlæser ikke skelne). Tippet er stadig det korte "Fjern reglen".
    const names = await dialog.locator('button[data-tool="remove"]').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label')));
    expect(names).toContain('Fjern reglen: Fordel Køn');
    expect(names).toContain('Fjern reglen: Saml Karakter');
    expect(new Set(names).size).toBe(names.length);
    const cross = ruleLine(dialog, 0).locator('button[data-tool="remove"]');
    expect(await cross.evaluate(b => b.getAttribute('title') || b.getAttribute('data-tooltip'))).toBe('Fjern reglen');

    // Den sidste: fokus til den forrige linjes kryds
    await ruleLine(dialog, n - 1).getByRole('button', { name: 'Fjern reglen' }).focus();
    await page.keyboard.press('Enter');
    await expect(ruleLine(dialog, n - 2).getByRole('button', { name: 'Fjern reglen' })).toBeFocused();
    // Videre til der ikke er flere
    for (let i = n - 2; i > 0; i--) await page.keyboard.press('Enter');
    await expect(dialog.locator('.recipe__line--rule')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(dialog.locator('.recipe__line--rule')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '+ Tilføj regel' })).toBeFocused();
});

test('Tab ud af en ord-menu lukker den, og Escape bagefter flytter ikke fokus tilbage', async ({ page, browserName }) => {
    // Safari (og Playwrights WebKit) lader som standard Tab springe knapper
    // over, så fokus forlader menuen ad en anden vej end her
    test.skip(browserName === 'webkit', 'Tab rammer ikke knapper i WebKit');
    await createClassAndGoToGroups(page);
    await addRecipeRule(page, { column: 'Køn' });
    const dialog = await openRecipe(page);
    await ruleLine(dialog, 0).locator('.rtok__btn[aria-label^="Kolonne:"]').focus();
    await page.keyboard.press('Enter');
    const pop = dialog.locator('.rtok__pop');
    await expect(pop).toBeVisible();

    // Tab gennem menuens valg og videre ud
    let left = false;
    for (let i = 0; i < 10 && !left; i++) {
        await page.keyboard.press('Tab');
        left = await page.evaluate(() => !document.activeElement?.closest('.rtok__pop'));
    }
    expect(left).toBe(true);
    await expect(pop).toHaveCount(0);
    const where = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80));

    // Escape lukker nu vinduet (der er ingen menu at lukke) — ikke et spring tilbage til ordet
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.recipe-dialog[open]')).toHaveCount(0);
    expect(where).not.toContain('Kolonne:');
});

test('størrelses-menuen kan bruges med tastaturet alene', async ({ page }) => {
    await createClassAndGoToGroups(page);
    const dialog = await openRecipe(page);
    const token = dialog.locator('.rtok__btn[aria-label^="Gruppernes størrelse:"]');
    await token.focus();
    await page.keyboard.press('Enter');
    const pop = dialog.locator('.rtok__pop');
    await expect(pop.getByRole('button', { name: 'Elever pr. gruppe' })).toBeFocused();

    // Skift til "Antal grupper": ordet skifter tekst, men menuen må ikke
    // monteres om (så lukkede den, og fokus faldt ud af vinduet)
    await page.keyboard.press('ArrowDown');
    await expect(pop.getByRole('button', { name: 'Antal grupper' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(pop.getByRole('button', { name: 'Antal grupper' })).toHaveAttribute('aria-pressed', 'true');
    await expect(pop.getByRole('button', { name: 'Antal grupper' })).toBeFocused();
    await expect(token).toHaveAttribute('aria-label', /grupper?$/);

    // Talfeltet: pil op tæller op, og "Færre" tæller ned igen
    const field = pop.getByRole('spinbutton', { name: 'Antal grupper' });
    await field.focus();
    const start = Number(await field.inputValue());
    await page.keyboard.press('ArrowUp');
    await expect(field).toHaveValue(String(start + 1));
    await pop.getByRole('button', { name: 'Færre' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue(String(start - 1));
    await expect(pop.getByRole('button', { name: 'Færre' })).toBeFocused();
    await expect(token).toHaveAttribute('aria-label', new RegExp(`${start - 1} grupper?$`));

    // Escape lukker kun menuen og giver fokus tilbage på ordet
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(token).toBeFocused();
});

test('en ord-menu lukker, når vinduet skifter størrelse — uden en fejl i konsollen', async ({ page }) => {
    // Før delte resize lytteren med scroll: `pop.contains(window)` kastede
    // "parameter 1 is not of type 'Node'", og menuen blev stående på den
    // gamle plads, løsrevet fra ordet (140. gennemsyn).
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await createClassAndGoToGroups(page);
    const dialog = await openRecipe(page);
    await dialog.locator('.rtok__btn[aria-label^="Gruppernes størrelse:"]').click();
    const pop = dialog.locator('.rtok__pop');
    await expect(pop).toBeVisible();
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width - 40, height: size.height - 40 });
    await expect(pop).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('en ord-menu åbner på det valgte, og en menu uden valg får selv fokus', async ({ page }) => {
    // 222. gennemsyn: menuerne åbnede altid på det første valg, og "Hvorfor?"
    // (intet at vælge) lod fokus blive på ordet, så Tab sprang forbi teksten.
    await createClass(page, 'Test Klasse E2E', CSV_FOUR);
    await goToGroups(page);
    await addRecipeRule(page, { column: 'Hold' });
    await addRecipeRule(page, { type: 'Adskil' });
    const dialog = await openRecipe(page);
    const pop = dialog.locator('.rtok__pop');

    await ruleLine(dialog, 0).locator('.rtok__btn[aria-label^="Kolonne:"]').focus();
    await page.keyboard.press('Enter');
    const hold = pop.getByRole('button', { name: 'Hold', exact: true });
    await expect(hold).toBeFocused();
    await expect(hold).toHaveAttribute('aria-current', 'true');
    await expect(pop.getByRole('button', { name: 'Køn', exact: true })).not.toHaveAttribute('aria-current', /.*/);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);

    // Værdi uden kolonne: kun en note, så menuen selv har fokus
    const value = ruleLine(dialog, 1).locator('.rtok__btn[aria-label^="Værdi:"]');
    await value.focus();
    await page.keyboard.press('Enter');
    await expect(pop).toBeFocused();
    await expect(pop).toContainText('Vælg først en kolonne.');
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(value).toBeFocused();

    const why = dialog.locator('.rtok__btn[aria-label^="Hvorfor"]');
    await why.focus();
    await page.keyboard.press('Enter');
    await expect(pop).toBeFocused();
    await expect(pop).toHaveAttribute('role', 'dialog');
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(why).toBeFocused();
    await expect(dialog).toBeVisible();
});

test('at vælge det, der allerede står, gemmer ikke klassen', async ({ page }) => {
    // 222. gennemsyn: menuen åbner nu på det valgte, så Enter lige efter
    // vælger det, der allerede står. Det må ikke skrive i lageret: med klassen
    // åben i to faner ville den gamle fane ellers skrive sin udgave over den
    // nye. Lageret springer et uændret gem over (_hasOwnChange i classStore.js).
    await createClass(page, 'Test Klasse E2E', CSV_FOUR);
    await goToGroups(page);
    await addRecipeRule(page, { column: 'Hold' });
    const dialog = await openRecipe(page);
    const pop = dialog.locator('.rtok__pop');
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
        (window as any).__writes = 0;
        const orig = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) { (window as any).__writes++; return orig.call(this, k, v); };
    });
    const column = ruleLine(dialog, 0).locator('.rtok__btn[aria-label^="Kolonne:"]');
    await column.focus();
    await page.keyboard.press('Enter');
    await expect(pop.getByRole('button', { name: 'Hold', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(pop).toHaveCount(0);
    await expect(column).toBeFocused();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as any).__writes)).toBe(0);

    // Et rigtigt skift gemmer stadig
    await column.focus();
    await page.keyboard.press('Enter');
    await pop.getByRole('button', { name: 'Sprog', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(column).toHaveAttribute('aria-label', 'Kolonne: Sprog');
    await expect.poll(() => page.evaluate(() => (window as any).__writes), { timeout: 5000 }).toBeGreaterThan(0);
});

test.describe('på en lav skærm', () => {
    test.use({ viewport: { width: 1280, height: 520 } });
    test('det valgte langt nede i en lang menu rulles ind, og menuen bliver åben', async ({ page }) => {
        // 222. gennemsyn: menuen åbner på det valgte, men med preventScroll
        // stod den 25. kolonne under menuens kant, og fokus kunne ikke ses.
        const cols = Array.from({ length: 25 }, (_, i) => `Kol${String(i).padStart(2, '0')}`);
        const csv = ['Navn', ...cols].join('\t') + '\n'
            + Array.from({ length: 8 }, (_, r) => [`Elev ${r}`, ...cols.map((_, i) => String((r + i) % 3))].join('\t')).join('\n');
        await createClass(page, 'Test Klasse E2E', csv);
        await goToGroups(page);
        await addRecipeRule(page, { column: 'Kol24' });
        const dialog = await openRecipe(page);
        await ruleLine(dialog, 0).locator('.rtok__btn[aria-label^="Kolonne:"]').focus();
        await page.keyboard.press('Enter');
        const pop = dialog.locator('.rtok__pop');
        const chosen = pop.getByRole('button', { name: 'Kol24', exact: true });
        await expect(chosen).toBeFocused();
        await page.waitForTimeout(300);
        await expect(pop).toBeVisible();
        const inside = await page.evaluate(() => {
            const a = document.activeElement!.getBoundingClientRect();
            const p = document.activeElement!.closest('.rtok__pop')!.getBoundingClientRect();
            return a.top >= p.top && a.bottom <= p.bottom;
        });
        expect(inside).toBe(true);
    });
});

test('regelmenuen i to spalter: pil ned går ned i spalten, højre og venstre til naboen', async ({ page }) => {
    // 224. gennemsyn: knapperne står række for række i to spalter, og pil ned
    // gik til den næste i rækkefølgen, altså til højre. Venstre/højre gjorde intet.
    await createClass(page, 'Test Klasse E2E', CSV_FOUR);
    await goToGroups(page);
    await addRecipeRule(page, { column: 'Karakter' });
    const dialog = await openRecipe(page);
    const pop = dialog.locator('.rtok__pop');
    await ruleLine(dialog, 0).locator('.rtok__btn[aria-label^="Regel:"]').focus();
    await page.keyboard.press('Enter');
    const start = pop.locator('button.on');
    await expect(start).toBeFocused();

    // Hvor det fokuserede står, og hvor mange der kan vælges i hver spalte
    const at = () => page.evaluate(() => {
        const r = (document.activeElement as HTMLElement).getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), text: document.activeElement!.textContent };
    });
    const first = await at();

    await page.keyboard.press('ArrowRight');
    const right = await at();
    expect(right.y).toBe(first.y);
    expect(right.x).toBeGreaterThan(first.x);
    await page.keyboard.press('ArrowRight');
    expect(await at()).toEqual(right); // ingen nabo længere til højre
    await page.keyboard.press('ArrowLeft');
    expect(await at()).toEqual(first);

    await page.keyboard.press('ArrowDown');
    const down = await at();
    expect(down.x).toBe(first.x);
    expect(down.y).toBeGreaterThan(first.y);
    await page.keyboard.press('ArrowUp');
    expect(await at()).toEqual(first);
    // Pil op fra toppen går rundt til spaltens nederste, stadig i spalten
    await page.keyboard.press('ArrowUp');
    const bottom = await at();
    expect(bottom.x).toBe(first.x);
    expect(bottom.y).toBeGreaterThan(down.y - 1);

    // Ingen grå knap får fokus
    await expect(pop.locator('button:disabled:focus')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
});
