import { test, expect, Page } from '@playwright/test';
import { createClass } from './helpers';

// "Vis for klassen" (den nye udgave) ligger OVEN PÅ siden, men ligner en ny
// side. Læreren trykker derfor browserens Tilbage for at komme væk fra den —
// og blev før sendt helt ud af Grupper. Nu lukker Tilbage arket, og man står
// på Grupper.

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        try {
            localStorage.setItem('grupper-opskrift-guide-set', '1');
            localStorage.setItem('grupper-elevliste-guide-set', '1');
        } catch { /* uden lager vises guiden */ }
    });
});

// Klasse → Grupper → dan grupper (vinduet lukker af sig selv) → åbn arket
async function groupsAndShow(page: Page, name: string, { keyboard = false } = {}) {
    test.setTimeout(120000);
    await createClass(page, name);
    await page.waitForFunction(() => (window as any).appDebug?.classStore !== undefined, null, { timeout: 30000 });
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // Med tastaturet: Safari giver ikke en knap fokus ved et klik, så der er
    // intet at give fokus tilbage til, når arket lukkes
    if (keyboard) {
        await page.getByRole('button', { name: /Vis for klassen/ }).focus();
        await page.keyboard.press('Enter');
    } else {
        await page.getByRole('button', { name: /Vis for klassen/ }).click();
    }
    await expect(page.locator('.show')).toBeVisible();
}

test('Tilbage lukker Vis for klassen — og man står stadig på Grupper', async ({ page }) => {
    await groupsAndShow(page, 'Tilbage Vis');
    await page.goBack();
    await expect(page.locator('.show')).toHaveCount(0);
    await expect(page.locator('.nav-tab[aria-current="page"]')).toContainText('Grupper');
});

test('Lukket med "Luk" — skridtet i historikken fjernes igen', async ({ page }) => {
    await groupsAndShow(page, 'Luk Vis');
    await page.locator('.show__close').click();
    await expect(page.locator('.show')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => !!history.state?.classShow)).toBe(false);
    await expect(page.locator('.nav-tab[aria-current="page"]')).toContainText('Grupper');
});

// Efter en genindlæsning huskes visningen først, når klassen er hentet. Luk
// sendte før læreren til "Ingen klasse valgt", fordi historikken stadig sagde Oversigt.
test('Lukket efter en genindlæsning — man står stadig på Grupper', async ({ page }) => {
    await groupsAndShow(page, 'Genindlaes Vis');
    await page.locator('.show__close').click();
    await page.reload();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    await page.locator('.show__close').click();
    await expect(page.locator('.show')).toHaveCount(0);
    await expect(page.locator('.nav-tab[aria-current="page"]')).toContainText('Grupper');
    await expect(page.locator('.group-card').first()).toBeVisible();
    await expect(page.locator('#view-dashboard')).not.toBeVisible();
});

// Tilbage mellem fanerne må ikke tage skade af, at historikken holdes ajour.
test('Tilbage fra Grupper går stadig til Elevlisten', async ({ page }) => {
    await groupsAndShow(page, 'Tilbage faner');
    await page.locator('.show__close').click();
    await expect(page.locator('.show')).toHaveCount(0);
    await page.goBack();
    await expect(page.locator('.nav-tab[aria-current="page"]')).toContainText('Elevliste');
    await page.goForward();
    await expect(page.locator('.nav-tab[aria-current="page"]')).toContainText('Grupper');
});

// På en lav skærm (bærbar i et browservindue) skulle man før rulle for at se
// den sidste gruppe: alle størrelser fulgte skærmens BREDDE.
test('Arket kan ses i ét billede på en lav skærm', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 440 });
    await groupsAndShow(page, 'Lav skaerm');
    const { scroll, client } = await page.locator('.show').evaluate(el => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(scroll).toBeLessThanOrEqual(client + 1);
});

// Gøres vinduet mindre, mens arket står (fx en projektor med lavere
// opløsning), tilpasses arket igen, og gøres det større, vokser skriften
// tilbage. Tilpasningen sker højst én gang pr. billede (scheduleFit i
// ClassShow.vue, 179. gennemsyn), så den skal stadig nå at ske.
test('Arket tilpasses igen, når vinduet ændrer størrelse', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await groupsAndShow(page, 'Skift stoerrelse');
    const sheet = page.locator('.show');
    const fit = () => sheet.evaluate(el => Number((el as HTMLElement).style.getPropertyValue('--fit') || 1));
    const fitsOnScreen = () => sheet.evaluate(el => el.scrollHeight <= el.clientHeight + 1);
    await expect.poll(fit).toBe(1);

    // Flere størrelser lige efter hinanden: kun den sidste tæller
    for (const h of [600, 400, 300]) await page.setViewportSize({ width: 1366, height: h });
    await expect.poll(fit).toBeLessThan(1);
    expect(await fitsOnScreen()).toBe(true);

    await page.setViewportSize({ width: 1366, height: 900 });
    await expect.poll(fit).toBe(1);
    expect(await fitsOnScreen()).toBe(true);
});

// Arket er et vindue som de andre: siden bagved må ikke kunne nås med
// tastaturet. Før kunne Ctrl+Enter danne nye grupper BAG arket (og klassen så
// dem skifte), og Tab gik videre ned i de skjulte knapper.
// Arket åbnes med tastaturet: WebKit giver ikke en knap fokus ved klik (som
// Safari), og så er der intet at give fokus tilbage til.
test('Siden bagved kan ikke nås med tastaturet, og Escape giver fokus tilbage', async ({ page }) => {
    await groupsAndShow(page, 'Tastatur Vis');
    await page.locator('.show__close').click();
    await expect(page.locator('.show')).toHaveCount(0);
    const showBtn = page.getByRole('button', { name: /Vis for klassen/ });
    await showBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.show')).toBeVisible();

    // Gruppekortene bagved er sandheden: dannes der nye grupper, skifter de.
    // (Firefox lader Cmd+Enter trykke på den fokuserede "Luk", så arket kan
    // lukke — det er i orden, så længe grupperne er de samme.)
    const cards = () => page.locator('.group-card').allInnerTexts();
    const before = await cards();
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.waitForTimeout(1500);
    expect(await cards()).toEqual(before);

    if (await page.locator('.show').count() === 0) {
        await showBtn.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('.show')).toBeVisible();
    }
    for (let i = 0; i < 3; i++) {
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => !!document.activeElement?.closest('.show'))).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(page.locator('.show')).toHaveCount(0);
    await expect(showBtn).toBeFocused();
});

// Med skærmlæser: siden bagved er inert (læsemarkøren går uden om
// fokusfælden), navnelisterne er lister i Safari (role="list"), nummeret
// læses ikke foran "Gruppe 1", og knappen hedder "Luk" med Escape som genvej.
// Fokus skal stadig tilbage på "Vis for klassen" — inert skal væk først.
test('Arket med skærmlæser: siden bagved er inert, og fokus kommer tilbage', async ({ page }) => {
    await groupsAndShow(page, 'Skaermlaeser Vis', { keyboard: true });
    const sheet = page.getByRole('dialog', { name: 'Grupperne vist for klassen' });
    const close = sheet.getByRole('button', { name: 'Luk', exact: true });
    await expect(close).toBeFocused();
    await expect(close).toHaveAttribute('aria-keyshortcuts', 'Escape');
    await expect(page.locator('#app')).toHaveAttribute('inert', '');
    await expect(sheet.locator('ul.show__names').first()).toHaveAttribute('role', 'list');
    await expect(sheet.getByRole('heading', { level: 2 }).first()).toHaveAccessibleName(/^Gruppe 1/);
    await expect(sheet.locator('header, footer')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(page.locator('.show')).toHaveCount(0);
    await expect(page.locator('#app')).not.toHaveAttribute('inert', /.*/);
    await expect(page.getByRole('button', { name: /Vis for klassen/ })).toBeFocused();
});

// Hovedet sagde "7 grupper · 4 elever" om en klasse på 28. Tallet er pr.
// gruppe, men lød som eleverne i alt; nu står "pr. gruppe" med (239. gennemsyn).
test('Hovedet siger, at elevtallet er pr. gruppe', async ({ page }) => {
    await groupsAndShow(page, 'Hoved Vis');
    const meta = page.locator('.show__meta');
    await expect(meta).toHaveText(/^\s*\d+ grupper · \d+(–\d+)? elever pr\. gruppe\s*$/);
    // Tallene passer med arket: hver gruppes navne ligger inden for intervallet
    const sizes = await page.locator('.show__group').evaluateAll(gs =>
        gs.map(g => g.querySelectorAll('li').length));
    expect(sizes.length).toBeGreaterThan(1);
    const text = (await meta.innerText()).trim();
    const [lo, hi = lo] = text.split(' · ')[1].split(' ')[0].split('–').map(Number);
    expect(Math.min(...sizes)).toBe(lo);
    expect(Math.max(...sizes)).toBe(hi);
});

// Forslag 239 (Kenneth 8/12 2026): to elever med samme navn kan se, hvilken
// matrixgruppe der er deres. Stamgruppen står med småt KUN ved de ens navne;
// arket skal læses på afstand, så de andre navne står alene.
test('matrix: stamgruppen står ved et navn, to elever har, og kun dér', async ({ page }) => {
    test.setTimeout(120000);
    const names = ['Emil Hansen', 'Emil  hansen', ...Array.from({ length: 10 }, (_, i) => `Elev ${i + 1}`)];
    await createClass(page, 'Ens navne', 'Navn\n' + names.join('\n'));
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await page.getByRole('button', { name: /Matrix-runde/ }).click();
    await page.getByRole('button', { name: /Dan matrixgrupper/ }).last().click();
    await expect(page.locator('#matrix-display .group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    await expect(page.locator('.show')).toBeVisible();

    const emil = page.locator('.show__names li', { hasText: /Emil/i });
    await expect(emil).toHaveCount(2);
    for (const li of await emil.all()) await expect(li.locator('.show__origin')).toHaveText(/^Grp \d+$/);
    // De andre navne står alene.
    await expect(page.locator('.show__origin')).toHaveCount(2);
    // Hvert "Emil" får sin egen stamgruppe (de to stod i hver sin stamgruppe,
    // eller i samme; mærket er stamgruppens, som på lærerens kort).
    const origins = await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const emils = s.currentClass.data.filter((r: any) => /emil/i.test(r.Navn)).map((r: any) => String(r._rowId));
        return emils.map((e: string) => s.storedStandardGroups.findIndex((g: any) => g.members.map(id).includes(e)) + 1).sort();
    });
    const shown = (await page.locator('.show__origin').allInnerTexts()).map(t => Number(t.replace('Grp ', ''))).sort();
    expect(shown).toEqual(origins);
});

// Mærket er stamgruppens EMNE, når den har et. Et langt emne kunne ikke brydes:
// "Emil Hansen" blev til to linjer, og emnet løb ind i nabokolonnen (648.).
test('matrix: et langt emne ved et ens navn bliver i sin egen kolonne', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const names = ['Emil Hansen', 'Emil Hansen', 'Anne-Sofie Elisabeth Østergaard', ...Array.from({ length: 24 }, (_, i) => `Elev ${i + 1}`)];
    await createClass(page, 'Lange emner', 'Navn\n' + names.join('\n'));
    // To stamgrupper på 13 og 14 giver mindst 13 matrixgrupper, altså fem smalle kolonner
    await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const ids = s.currentClass.data.map((r: any) => r._rowId);
        s.storedStandardGroups = [
            { name: 'Gruppe 1', members: ids.filter((_: any, i: number) => i % 2 === 0), topic: 'Global opvarmning og klimapolitik' },
            { name: 'Gruppe 2', members: ids.filter((_: any, i: number) => i % 2 === 1), topic: 'Velfærdsstatens finansiering' },
        ];
    });
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Matrix-runde/ }).click();
    await page.getByRole('button', { name: /Dan matrixgrupper/ }).last().click();
    await expect(page.locator('#matrix-display .group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    await expect(page.locator('.show__origin')).toHaveCount(2);
    await expect(page.locator('.show__origin').filter({ hasText: 'Global opvarmning og klimapolitik' })).toHaveCount(1);

    const rows = await page.locator('.show__names li').evaluateAll(lis => lis.map(li => {
        const range = document.createRange();
        const text = li.firstChild!;
        range.selectNodeContents(text);
        const lefts = [...range.getClientRects()].filter(r => r.width > 2).map(r => r.left);
        return {
            name: text.textContent, lefts, overflow: li.scrollWidth - li.clientWidth,
            hasOrigin: !!li.querySelector('.show__origin'),
        };
    }));
    // Intet stikker ud over sin kolonne
    expect(rows.filter(r => r.overflow > 1)).toEqual([]);
    // "Emil Hansen" står på én linje
    for (const r of rows.filter(r => r.hasOrigin)) expect(r.lefts).toHaveLength(1);
    // Linje to af et langt navn er rykket ind, så det ikke ligner to elever
    const long = rows.find(r => r.name!.startsWith('Anne-Sofie'))!;
    expect(long.lefts.length).toBeGreaterThan(1);
    expect(long.lefts[1]).toBeGreaterThan(long.lefts[0] + 5);
});

test('stamgrupperne: intet mærke ved ens navne (der er stamgruppen selve gruppen)', async ({ page }) => {
    test.setTimeout(120000);
    await createClass(page, 'Ens navne stam', 'Navn\nEmil Hansen\nEmil Hansen\nAnna\nBo\nCarl\nDitte');
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    await expect(page.locator('.show')).toBeVisible();
    await expect(page.locator('.show__origin')).toHaveCount(0);
});

// 84 elever i grupper på 4 er 21 grupper. I fem kolonner stod den sidste
// gruppe alene i en sjette række under skærmkanten, selv med den mindste
// skrift (0,55), mens seks kolonner kunne være der. Nu prøver arket flere
// kolonner, når det ellers ville rulle (fitToScreen i ClassShow.vue).
// Korte navne, så ingen ombrydes: højden er den samme i alle tre browsere.
// Ingen regler, så motoren er hurtig, også med 84.
test('21 grupper kan ses i ét billede: arket får en kolonne mere', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const names = Array.from({ length: 84 }, (_, i) => `Elev ${i + 1}`);
    await createClass(page, 'Mange grupper', 'Navn\n' + names.join('\n'));
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    const count = await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups.length);
    expect(count).toBe(21);
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    const sheet = page.locator('.show');
    await expect(sheet).toBeVisible();
    await expect.poll(() => sheet.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    const columns = await page.locator('.show__grid').evaluate(el =>
        getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(6);
    // Den sidste gruppe står inden for skærmen
    const last = await page.locator('.show__group').last().boundingBox();
    expect(last!.y + last!.height).toBeLessThanOrEqual(768);
});

// 108 elever er 27 grupper. På 1440×900 kunne de være i syv kolonner, men
// afstanden mellem kolonnerne blev ikke mindre med skriften (43 px), så hver
// kolonne blev smallere end MIN_COLUMN_WIDTH, og arket rullede 180 px med
// gruppe 22–27 under kanten. Nu følger afstanden skriften (399. gennemsyn).
test('27 grupper på 1440×900 kan ses i ét billede: afstanden følger skriften', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const names = Array.from({ length: 108 }, (_, i) => `Elev ${i + 1}`);
    await createClass(page, 'Hele årgangen', 'Navn\n' + names.join('\n'));
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups.length)).toBe(27);
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    const sheet = page.locator('.show');
    await expect(sheet).toBeVisible();
    await expect.poll(() => sheet.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    const columns = await page.locator('.show__grid').evaluate(el =>
        getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(7);
    const last = await page.locator('.show__group').last().boundingBox();
    expect(last!.y + last!.height).toBeLessThanOrEqual(900);
});

// Kan arket slet ikke være i ét billede, står det med det antal kolonner, der
// ruller mindst (493. gennemsyn). Før faldt det tilbage til fem kolonner, som
// ruller mest. To veje i fitToScreen: 112 elever på 1280×720 er "håbløs"
// (selv seks kolonner kan ikke spare rækker nok), og 160 elever på
// 1920×1080 prøver seks til ni kolonner, uden at nogen passer. Otte og ni
// kolonner giver begge fem rækker; ved samme højde vinder færrest kolonner.
for (const { students, width, height, want } of [
    { students: 112, width: 1280, height: 720, want: 6 },
    { students: 160, width: 1920, height: 1080, want: 8 },
]) {
    test(`${students / 4} grupper på ${width}×${height} ruller så lidt som muligt: ${want} kolonner`, async ({ page }) => {
        test.setTimeout(120000);
        await page.setViewportSize({ width, height });
        const names = Array.from({ length: students }, (_, i) => `Elev ${i + 1}`);
        await createClass(page, 'Ruller', 'Navn\n' + names.join('\n'));
        await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
        await page.getByRole('button', { name: /Dan grupper/ }).last().click();
        await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        expect(await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups.length)).toBe(students / 4);
        await page.getByRole('button', { name: /Vis for klassen/ }).click();
        const sheet = page.locator('.show');
        await expect(sheet).toBeVisible();
        await page.waitForFunction(() => document.querySelector('.show')?.getAttribute('style')?.includes('--fit'));
        const columns = () => page.locator('.show__grid').evaluate(el =>
            getComputedStyle(el).gridTemplateColumns.split(' ').length);
        await expect.poll(columns).toBe(want);
        // Det ruller stadig (ellers var det ikke denne vej), men mindre end
        // med fem kolonner og den mindste skrift.
        const heights = await sheet.evaluate(el => {
            const grid = el.querySelector('.show__grid') as HTMLElement;
            const shown = el.scrollHeight;
            const keep = grid.style.gridTemplateColumns;
            grid.style.gridTemplateColumns = 'repeat(5, minmax(0, 1fr))';
            const five = el.scrollHeight;
            grid.style.gridTemplateColumns = keep;
            return { shown, five, client: el.clientHeight, fit: el.style.getPropertyValue('--fit') };
        });
        expect(heights.fit).toBe('0.55');
        expect(heights.shown).toBeGreaterThan(heights.client + 1);
        expect(heights.shown).toBeLessThan(heights.five);
    });
}

// Med få grupper er alt som før: fem kolonner, også når skriften er skruet ned.
test('16 grupper beholder fem kolonner', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const names = Array.from({ length: 64 }, (_, i) => `Elev ${i + 1}`);
    await createClass(page, 'Seksten grupper', 'Navn\n' + names.join('\n'));
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).appDebug.state.storedStandardGroups.length)).toBe(16);
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    await expect(page.locator('.show')).toBeVisible();
    await expect.poll(() => page.locator('.show').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    const columns = await page.locator('.show__grid').evaluate(el =>
        getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(5);
});

// Kritisk gennemgang 2.23: arket læser gruppens emne med groupTopic(), samme
// læsning som udskriften og eksporten. Emnet rettes på kortet, mens arket er
// lukket; åbnes det igen, står det nye emne der, ikke det gamle.
test('et emne rettet på kortet står på arket, også når kortet havde et før', async ({ page }) => {
    test.setTimeout(120000);
    await createClass(page, 'Emne på arket');
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    const field = page.locator('.group-card').first().locator('.group-topic-input');
    const title = page.locator('.show__group-title').first();
    const showBtn = page.getByRole('button', { name: /Vis for klassen/ });

    await field.fill('Klima');
    await field.blur();
    await showBtn.click();
    await expect(title).toContainText('Klima');
    await page.keyboard.press('Escape');
    await expect(page.locator('.show')).toHaveCount(0);

    await field.fill('Energi');
    await field.blur();
    await showBtn.click();
    await expect(title).toContainText('Energi');
    await expect(title).not.toContainText('Klima');
});

// Kritisk gennemgang 15/12 (F5): med Tags slået til stod karaktererne ved hver
// elev på smartboardet, så snart læreren trykkede Escape på arket.
test('Tags er slået fra, når arket lukkes igen med Escape', async ({ page }) => {
    await createClass(page, 'Tags Vis');
    await page.waitForFunction(() => (window as any).appDebug?.classStore !== undefined, null, { timeout: 30000 });
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await page.getByRole('button', { name: /Dan grupper/ }).last().click();
    await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    const tags = page.locator('button.action-pill[aria-pressed]').filter({ hasText: /Tags/ });
    await tags.click();
    await expect(tags).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.hide-tags')).toHaveCount(0);
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    await expect(page.locator('.show')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.show')).toHaveCount(0);
    await expect(tags).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.hide-tags')).toHaveCount(1);
});

// Lærertur 558. gennemsyn (120 elever i 1440×900): titlen "Gruppe 2 · Migration"
// blev brudt før prikken, så der stod "· Migration" alene på linjen under.
// Prikken skal altid stå på samme linje som gruppens navn. Kolonnerne gøres
// smalle i flere bredder, så titlen brydes forskellige steder.
test('Titlen brydes aldrig foran prikken mellem gruppe og emne', async ({ page }) => {
    await groupsAndShow(page, 'Prik Vis');
    await page.keyboard.press('Escape');
    await expect(page.locator('.show')).toHaveCount(0);
    const field = page.locator('.group-card').first().locator('.group-topic-input');
    await field.fill('Migration');
    await field.blur();
    await page.getByRole('button', { name: /Vis for klassen/ }).click();
    const title = page.locator('.show__group-title').first();
    await expect(title).toContainText('Migration');
    const broken = await title.evaluate(h2 => {
        const span = h2.querySelectorAll('span')[1];
        const node = span.firstChild as Text;
        const dot = node.data.indexOf('·');
        const top = (i: number) => {
            const r = document.createRange();
            r.setStart(node, i); r.setEnd(node, i + 1);
            return r.getBoundingClientRect().top;
        };
        const out: number[] = [];
        const grid = document.querySelector('.show__grid') as HTMLElement;
        for (let w = 90; w <= 260; w += 4) {
            grid.style.gridTemplateColumns = `repeat(3, ${w}px)`;
            // Prikken på en anden linje end tegnet før mellemrummet (navnets sidste ciffer)
            if (Math.abs(top(dot) - top(dot - 2)) > 2) out.push(w);
        }
        return out;
    });
    expect(broken, 'kolonnebredder, hvor prikken står på en ny linje').toEqual([]);
});

// Få, store grupper (598. gennemsyn, 23/12 2026): navnene stod i én lang spalte
// pr. gruppe. Tre grupper på 27 fik 13 px skrift på 1366×768 med det meste af
// arket tomt, og to på 60 rullede. Nu står navnene i flere spalter i gruppen,
// når skriften bliver mærkbart større. Små og mellemstore grupper er som før.
for (const { groups, size, spalter, minFit } of [
    { groups: 3, size: 27, spalter: 2, minFit: 0.7 },
    { groups: 2, size: 60, spalter: 3, minFit: 0.6 },
    { groups: 2, size: 14, spalter: 1, minFit: 0.9 },
    { groups: 4, size: 7, spalter: 1, minFit: 1 },
]) {
    test(`${groups} grupper på ${size}: ${spalter} navnespalte(r), og alt i ét billede`, async ({ page }) => {
        test.setTimeout(120000);
        await page.setViewportSize({ width: 1366, height: 768 });
        const names = Array.from({ length: groups * size }, (_, i) => `Elev ${i + 1}`);
        await createClass(page, 'Store grupper', 'Navn\n' + names.join('\n'));
        await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
        await page.getByRole('button', { name: /Dan grupper/ }).last().click();
        await expect(page.locator('.group-card').first()).toBeVisible({ timeout: 60000 });
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await page.evaluate(({ groups, size }) => {
            const s = (window as any).appDebug.state;
            const ids = s.currentClass.data.map((r: any) => String(r._rowId));
            s.storedStandardGroups = Array.from({ length: groups }, (_, g) =>
                ({ name: `Group ${g + 1}`, members: ids.slice(g * size, (g + 1) * size) }));
        }, { groups, size });
        await page.getByRole('button', { name: /Vis for klassen/ }).click();
        await page.waitForFunction(() => document.querySelector('.show')?.getAttribute('style')?.includes('--fit'));
        await expect(page.locator('.show__group')).toHaveCount(groups);
        const shown = () => page.locator('.show').evaluate(el => {
            const li = [...el.querySelector('.show__names')!.children];
            return {
                spalter: new Set(li.map(x => Math.round(x.getBoundingClientRect().left))).size,
                fit: Number((el as HTMLElement).style.getPropertyValue('--fit')),
                scrolls: el.scrollHeight > el.clientHeight + 1,
                names: el.querySelectorAll('.show__names li').length,
            };
        });
        await expect.poll(async () => (await shown()).spalter).toBe(spalter);
        const now = await shown();
        expect(now.fit).toBeGreaterThanOrEqual(minFit);
        expect(now.scrolls).toBe(false);
        expect(now.names).toBe(groups * size);
        // Et smalt vindue og tilbage igen: arket regner forfra og lander samme sted.
        await page.setViewportSize({ width: 700, height: 768 });
        await page.waitForTimeout(100);
        await page.setViewportSize({ width: 1366, height: 768 });
        await expect.poll(shown).toEqual(now);
    });
}
