import { test, expect } from '@playwright/test';
import { createClassAndGoToGroups, generateGroups, goToMatrix, goToStandard, addRecipeRule, openRecipe, closeRecipe, openSaveColumn } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Matrixen er dannet på et andet billede, end det der står nu.
//
// Matrixgrupper dannes PÅ TVÆRS af stamgrupperne. Flytter læreren bagefter en
// elev i hånden, rører det kun stamgrupperne: matrixen bliver stående og er nu
// skæv — to elever fra samme stamgruppe i én matrixgruppe, og en anden
// stamgruppe uden repræsentant. Vi danner ikke om af os selv (læreren kan have
// rettet i matrixen), men hun skal have det at vide, og en knap at gøre det med.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** Skift mellem stamgrupperne og matrix-runden (knapperne i opskriftens bjælke). */
async function viewName(page, viewLabel: 'Grupper' | 'Matrix') {
    if (viewLabel === 'Matrix') await goToMatrix(page);
    else await goToStandard(page);
}

/** Dan stamgrupper, gå til matrix-runden, og dan matrixen. */
async function homeAndMatrix(page) {
    await generateGroups(page);
    await viewName(page, 'Matrix');
    // Uden matrix åbner opskriftens vindue af sig selv; "Dan matrixgrupper".
    await generateGroups(page);
    // Vent på at aftrykket er skrevet ned — DET er signalet om at matrixen
    // hører til de stamgrupper der står nu.
    await expect.poll(
        () => page.evaluate(() => !!(window as any).appDebug.state.matrixSourceFingerprint),
        { timeout: 90000 }
    ).toBe(true);
}

const hint = (page) => page.locator('.gh-hint', { hasText: 'Stamgrupperne er ændret' });

test('en flyttet elev i stamgrupperne udløser hintet i Matrix-visningen', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix drift');
    await homeAndMatrix(page);

    // Intet er rørt endnu.
    await expect(hint(page)).toHaveCount(0);

    // Flyt en elev i stamgrupperne med markér-og-flyt.
    await viewName(page, 'Grupper');
    await page.locator('.group-card').first().locator('li').first().click();
    await page.locator('.group-card').nth(1).locator('.receive-picked-btn').click();

    await viewName(page, 'Matrix');
    await expect(hint(page)).toBeVisible();
    // Teksten skal advare om BEGGE dele — at antallet af matrixgrupper kan
    // ændre sig er præcis det, en lærer bliver overrasket over.
    await expect(hint(page)).toContainText(/antallet af matrixgrupper/);
});

test('en LÅST stamgruppe er ikke en ændring — og må ikke advare', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix laas');
    await homeAndMatrix(page);

    // At låse en stamgruppe ændrer ikke hvem der står i den, så matrixen er
    // lige så gyldig bagefter. Et hint her ville være et falsk alarm — og et
    // hint man lærer at klikke væk, er værre end intet hint.
    await viewName(page, 'Grupper');
    await page.locator('.group-card').first().locator('.lock-btn').click();

    await viewName(page, 'Matrix');
    await expect(hint(page)).toHaveCount(0);
});

test('knappen danner matrixen igen, og hintet forsvinder', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix dan igen');
    await homeAndMatrix(page);

    await viewName(page, 'Grupper');
    await page.locator('.group-card').first().locator('li').first().click();
    await page.locator('.group-card').nth(1).locator('.receive-picked-btn').click();

    await viewName(page, 'Matrix');
    await expect(hint(page)).toBeVisible();

    await page.locator('.gh-hint-action', { hasText: 'Dan matrixen igen' }).click();

    // Den nye matrix er dannet ud fra de stamgrupper der står nu — så er der
    // ikke længere noget at advare om.
    await expect(hint(page)).toHaveCount(0, { timeout: 90000 });
});

// ── 129. gennemsyn: falske alarmer ─────────────────────────────────────────
// Hintet sammenlignede stamgruppernes medlemslister i rækkefølge. Så gav en
// elev, der blev meldt fraværende (taget ud af BÅDE stam- og matrixgruppen),
// og en elev, der blot fik en anden plads i sit eget kort, en rød advarsel og
// en knap, der danner matrixen forfra og kaster lærerens rettelser i den væk.
// Matrixen passer stadig: ingen af de elever, der står i den, har skiftet
// stamgruppe.

test('en elev meldt fraværende fra et matrixkort udløser ikke hintet', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix fravaer');
    await homeAndMatrix(page);

    const member = page.locator('.group-card').first().locator('li').first();
    await member.focus();
    await page.keyboard.press('Enter');
    await member.getByRole('button', { name: 'Meld fraværende' }).click();
    await expect(page.locator('.pick-status')).not.toContainText('er markeret');

    await expect(hint(page)).toHaveCount(0);
    // Også efter et skift frem og tilbage (hintet regnes ved hver visning).
    await viewName(page, 'Grupper');
    await viewName(page, 'Matrix');
    await expect(hint(page)).toHaveCount(0);
});

test('en elev meldt fraværende fra et stamkort udløser ikke hintet i matrixen', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Stam fravaer');
    await homeAndMatrix(page);

    await viewName(page, 'Grupper');
    const member = page.locator('.group-card').first().locator('li').first();
    await member.focus();
    await page.keyboard.press('Enter');
    await member.getByRole('button', { name: 'Meld fraværende' }).click();
    await expect(page.locator('.pick-status')).not.toContainText('er markeret');

    await viewName(page, 'Matrix');
    await expect(page.locator('.group-card').first()).toBeVisible();
    await expect(hint(page)).toHaveCount(0);
});

test('en ny rækkefølge i et stamkort udløser ikke hintet', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Stam orden');
    await homeAndMatrix(page);

    // Samme ændring som at trække en elev op eller ned i sit eget kort
    // (moveMember med samme kilde og mål): samme elever, ny rækkefølge.
    await page.evaluate(() => {
        const g = (window as any).appDebug.state.storedStandardGroups[0];
        g.members.reverse();
    });
    await viewName(page, 'Grupper');
    await viewName(page, 'Matrix');
    await expect(page.locator('.group-card').first()).toBeVisible();
    await expect(hint(page)).toHaveCount(0);
});

test('en elev meldt fraværende fra matrixen og sat ind igen som efternøler udløser ikke hintet', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix retur');
    await homeAndMatrix(page);

    const member = page.locator('.group-card').first().locator('li').first();
    const name = (await member.locator('.member-name-text').innerText()).trim();
    await member.focus();
    await page.keyboard.press('Enter');
    await member.getByRole('button', { name: 'Meld fraværende' }).click();
    await expect(page.locator('.pick-status')).not.toContainText('er markeret');

    // Tilbage igen, stadig i matrix-runden: eleven får en matrixgruppe, men
    // står ikke længere i nogen stamgruppe (papirkurven tog den ud af begge).
    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    await page.locator('.student-item').filter({ hasText: name })
        .locator('input[type="checkbox"]').check();
    await page.locator('.btn-confirm').click();
    await expect(page.locator('.group-card').filter({ hasText: name })).toHaveCount(1);

    await expect(hint(page)).toHaveCount(0);
});

// 130. gennemsyn: matrixens input har stamgruppernes elever i kortets
// rækkefølge, og aftrykket af input (inputFingerprint) så rækkefølgen. Så
// forsvandt matrixens mærker fra sidste dannelse — og prøvekørslen tog over —
// når en elev blev trukket op eller ned i sit eget stamkort.
test('en ny rækkefølge i et stamkort fjerner ikke matrixens mærker', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix mærker');
    await generateGroups(page);
    await viewName(page, 'Matrix');
    await addRecipeRule(page, { type: 'Fordel', column: 'Køn' });
    await generateGroups(page);
    let dialog = await openRecipe(page);
    await expect(dialog.locator('.rule-mark').first()).toBeVisible({ timeout: 90000 });
    await expect(dialog.locator('.rule-mark--trial')).toHaveCount(0);
    await closeRecipe(page);

    await viewName(page, 'Grupper');
    await page.evaluate(() => {
        (window as any).appDebug.state.storedStandardGroups[0].members.reverse();
    });
    await viewName(page, 'Matrix');
    await page.waitForTimeout(1500);   // prøvekørslen ville gå i gang her
    dialog = await openRecipe(page);
    await expect(dialog.locator('.rule-mark').first()).toBeVisible();
    await expect(dialog.locator('.rule-mark--trial')).toHaveCount(0);
});

// Kenneth 7/12 2026: er stamgrupperne dannet om, dannes matrixen på ny, så
// snart læreren går til matrix-runden. Før stod den gamle matrix der med en
// rød besked, og læreren skulle selv trykke "Dan matrixen igen".
test('nye stamgrupper: matrix-runden danner matrixen på ny af sig selv', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix forny');
    await homeAndMatrix(page);
    await closeRecipe(page);
    const stale = page.locator('.gh-hint', { hasText: 'dannet ud fra de forrige stamgrupper' });
    const showClass = page.locator('.recipe-bar').getByRole('button', { name: 'Vis for klassen' });
    const before = await page.evaluate(() => (window as any).appDebug.state.matrixSourceFingerprint);

    await viewName(page, 'Grupper');
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.matrixGroupsStale)).toBe(true);
    await viewName(page, 'Matrix');
    await expect(page.locator('.notification-container').getByText('matrixgrupperne dannes på ny')).toBeVisible();
    await expect.poll(
        () => page.evaluate(() => (window as any).appDebug.state.matrixGroupsStale),
        { timeout: 90000 }
    ).toBe(false);
    // Aftrykket hører nu til de NYE stamgrupper.
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.matrixSourceFingerprint)).not.toBe(before);
    // Opskriftens vindue åbner ikke oven på dannelsen.
    await expect(page.locator('dialog.recipe-dialog[open]')).toHaveCount(0);
    await expect(stale).toHaveCount(0);
    await expect(showClass).toBeVisible();
});

// Den første matrix dannes ikke af sig selv: uden en matrix åbner opskriften,
// og læreren trykker selv (sådan har det været siden 2/11).
test('den første matrix dannes ikke af sig selv', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix første');
    await generateGroups(page);
    await viewName(page, 'Matrix');
    await expect(page.locator('dialog.recipe-dialog[open]')).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as any).appDebug.state.isGenerating)).toBe(false);
    expect(await page.evaluate(() => ((window as any).appDebug.state.storedMatrixGroups || []).length)).toBe(0);
});

// En forældet matrix kan stadig stå på skærmen: gemt før 7/12, hentet fra
// "Tidligere kørsler", eller dannelsen lykkedes ikke. Så siges det højt, og
// den kommer ikke på "Vis for klassen" (smartboardet).
test('en forældet matrix, der står på skærmen, siges højt og kommer ikke på "Vis for klassen"', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix forældet');
    await homeAndMatrix(page);
    await closeRecipe(page);
    const stale = page.locator('.gh-hint', { hasText: 'dannet ud fra de forrige stamgrupper' });
    const showClass = page.locator('.recipe-bar').getByRole('button', { name: 'Vis for klassen' });
    await expect(stale).toHaveCount(0);
    await expect(showClass).toBeVisible();

    await page.evaluate(() => { (window as any).appDebug.state.matrixGroupsStale = true; });
    await expect(stale).toBeVisible();
    await expect(showClass).toHaveCount(0);
    // Ikke to beskeder om samme sag.
    await expect(hint(page)).toHaveCount(0);

    await stale.locator('.gh-hint-action', { hasText: 'Dan matrixen igen' }).click();
    await expect.poll(
        () => page.evaluate(() => (window as any).appDebug.state.matrixGroupsStale),
        { timeout: 90000 }
    ).toBe(false);
    await expect(stale).toHaveCount(0);
    await expect(showClass).toBeVisible();
});

// 260. gennemsyn: den automatiske dannelse (0be955f) kan mislykkes. Her er en
// af de nye stamgrupper tom (eleverne flyttet til en anden), så "Én fra hver"
// ikke kan lade sig gøre. (En stamgruppe, hvor alle er fraværende, er ikke tom
// siden forslag 255: de fraværende tæller med.) Så skal den gamle matrix blive stående med den røde besked og knappen,
// motorens grund skal stå der, og matrixen må ikke på "Vis for klassen".
test('nye stamgrupper, men matrixen kan ikke dannes: den gamle står med beskeden', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix umulig');
    await homeAndMatrix(page);
    await closeRecipe(page);
    const oldMatrix = await page.evaluate(() =>
        JSON.stringify((window as any).appDebug.state.storedMatrixGroups.map((g: any) => g.members.map(String))));

    await viewName(page, 'Grupper');
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.matrixGroupsStale)).toBe(true);
    // Den første nye stamgruppe tømmes: eleverne flyttes til den anden.
    await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        st.storedStandardGroups[1].members.push(...st.storedStandardGroups[0].members.splice(0));
    });

    await viewName(page, 'Matrix');
    const notes = page.locator('.notification-container');
    await expect(notes.getByText('matrixgrupperne dannes på ny')).toBeVisible();
    await expect(notes.getByText(/har ingen elever, så der kan ikke dannes matrixgrupper/)).toBeVisible({ timeout: 90000 });
    expect(await page.evaluate(() => (window as any).appDebug.state.isGenerating)).toBe(false);
    expect(await page.evaluate(() => (window as any).appDebug.state.matrixGroupsStale)).toBe(true);
    // Den gamle matrix står urørt.
    expect(await page.evaluate(() =>
        JSON.stringify((window as any).appDebug.state.storedMatrixGroups.map((g: any) => g.members.map(String))))).toBe(oldMatrix);
    await expect(page.locator('.gh-hint', { hasText: 'dannet ud fra de forrige stamgrupper' })).toBeVisible();
    await expect(page.locator('.recipe-bar').getByRole('button', { name: 'Vis for klassen' })).toHaveCount(0);
});

// 134. gennemsyn: en forældet matrix kom ikke med i udskriften, Excel,
// Del-menuen, "Vis for klassen" eller Historik — men "Kopiér" og "Gem som
// kolonne" tog den med uden et ord. Med "Inkludér kilde i parentes" fik hver
// elev oven i købet sin NUVÆRENDE stamgruppe i parentes, selvom matrixen er
// dannet ud fra de forrige: listen på Lectio sagde noget forkert.
test('Kopiér og Gem som kolonne tager ikke en forældet matrix med', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix forældet ud');
    await homeAndMatrix(page);
    await closeRecipe(page);
    // Udklipsholderen fanges i siden, så testen ikke afhænger af browserens tilladelser.
    await page.evaluate(() => {
        (window as any).__copied = null;
        navigator.clipboard.writeText = async (t: string) => { (window as any).__copied = t; };
    });
    const note = page.locator('.notification-container').getByText('hører til de forrige stamgrupper');
    const columns = () => page.evaluate(() => [...(window as any).appDebug.state.currentClass.columns]);
    const before = await columns();

    // Frisk matrix: begge dele virker, også kilden i parentes.
    await page.locator('.floating-action-bar').getByRole('button', { name: 'Kopiér' }).click();
    await page.getByRole('checkbox', { name: /Inkludér kilde/ }).check();
    await page.getByRole('button', { name: 'Kopiér nu' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__copied)).toContain('(Grp ');
    await openSaveColumn(page);
    await page.locator('.modal-overlay').getByRole('button', { name: 'Gem kolonne' }).click();
    await expect.poll(columns).toContain('Matrix Runde');

    // Matrixen er forældet og står på skærmen (fx gemt før 7/12 2026: et skift
    // til matrix-runden danner den ellers på ny af sig selv).
    await page.evaluate(() => { (window as any).appDebug.state.matrixGroupsStale = true; });
    await page.evaluate(() => { (window as any).__copied = null; });
    const withColumn = await columns();

    await page.locator('.floating-action-bar').getByRole('button', { name: 'Kopiér' }).click();
    await expect(note.first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Kopiér nu' })).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__copied)).toBeNull();

    await page.locator('.save-anchor .action-pill').click();
    await page.getByRole('menuitem', { name: /Gem som kolonne/ }).click();
    await expect(page.locator('.modal-overlay')).toHaveCount(0);
    expect(await columns()).toEqual(withColumn);
    expect(withColumn.length).toBe(before.length + 1);
});

// Kenneth 7/12 2026 (afløser 135. gennemsyn og hans "nej" 14/11): en låst
// matrixgruppe er sat sammen ud fra de gamle stamgrupper. Dannes stamgrupperne
// igen, ophæves låsen med en besked, og matrixen dannes på ny uden den.
test('en låst matrixgruppe låses op, når stamgrupperne dannes igen', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix forældet låst');
    await homeAndMatrix(page);
    await closeRecipe(page);
    const lockedNow = () => page.evaluate(() =>
        (window as any).appDebug.state.storedMatrixGroups.find((x: any) => x.name === 'Group 1').locked === true);
    await page.getByRole('button', { name: 'Lås gruppe: Gruppe 1' }).click();
    expect(await lockedNow()).toBe(true);

    await viewName(page, 'Grupper');
    await generateGroups(page);
    await expect(page.locator('.notification-container')
        .getByText('Låsen på matrixgruppen Gruppe 1 er ophævet, fordi stamgrupperne er nye')).toBeVisible();
    expect(await lockedNow()).toBe(false);

    await viewName(page, 'Matrix');
    await expect.poll(
        () => page.evaluate(() => (window as any).appDebug.state.matrixGroupsStale),
        { timeout: 90000 }
    ).toBe(false);
    expect(await lockedNow()).toBe(false);
});

// 515. (lærertur): en ny elev kom i klassen efter stamgrupperne og kom med i
// matrixen uden en stamgruppe ("kommer alligevel med i en matrixgruppe").
// Bagefter giver læreren eleven en stamgruppe med "Tilføj efternøler" i
// Stamgrupperne, som beskeden dér siger. Matrixen er ikke dannet af andre
// stamgrupper end før, så den må ikke kalde sig forældet.
test('en ny elev, der kom med i matrixen uden stamgruppe og bagefter får en, udløser ikke hintet', async ({ page }) => {
    await createClassAndGoToGroups(page, 'Matrix ny elev');
    await generateGroups(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('#add-row-btn').click();
    await page.keyboard.type('Ny Elev');
    await page.keyboard.press('Escape');
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await viewName(page, 'Matrix');
    await generateGroups(page);
    await expect.poll(
        () => page.evaluate(() => !!(window as any).appDebug.state.matrixSourceFingerprint),
        { timeout: 90000 }
    ).toBe(true);
    // I matrixen står beskeden i opskriftens advarsler (lukket vindue), så
    // den tælles, ikke ses.
    const homeless = page.locator('.gh-hint-text', { hasText: 'står ikke i nogen stamgruppe (Ny Elev)' });
    await expect(homeless).not.toHaveCount(0);

    await viewName(page, 'Grupper');
    await page.locator('.gh-hint-action', { hasText: 'Tilføj efternøler' }).click();
    await page.locator('.btn-confirm').click();
    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toContainText('Ny Elev → Gruppe');

    await viewName(page, 'Matrix');
    await expect(page.locator('#matrix-display .group-card').filter({ hasText: 'Ny Elev' })).toHaveCount(1);
    await expect(homeless).toHaveCount(0);
    await expect(hint(page)).toHaveCount(0);

    // Næste uge: aftrykket er gemt, så beskeden kommer heller ikke efter en genindlæsning.
    await page.reload();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await expect(page.locator('#matrix-display .group-card, .group-card').first()).toBeVisible();
    if (!(await page.locator('#matrix-display').count())) await viewName(page, 'Matrix');
    await expect(page.locator('#matrix-display .group-card').filter({ hasText: 'Ny Elev' })).toHaveCount(1);
    await expect(hint(page)).toHaveCount(0);
});
