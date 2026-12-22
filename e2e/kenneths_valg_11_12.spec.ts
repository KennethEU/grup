import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, addTopics, openRecipe, openSaveSession, goToMatrix } from './helpers';

// Tre forslag, Kenneth sagde ja til 11/12 2026.

test.setTimeout(120000);

// (306) En indsat liste med ét emne pr. linje bliver til ét emne pr. linje.
// Før blev hele listen ét langt emne, skåret af ved 60 tegn.
test('306: en indsat emneliste bliver til ét emne pr. linje', async ({ page }) => {
    await createClass(page, 'Emneliste');
    await goToGroups(page);
    await addTopics(page, ['Klima']);
    const dialog = await openRecipe(page);
    await dialog.locator('.rtok__btn[aria-label^="Emner:"]').click();
    const input = dialog.getByRole('textbox', { name: 'Nyt emne' });
    await input.focus();
    // En liste fra et dokument: punkttegn, en tom linje, en dublet og et emne,
    // der begynder med et tal.
    await input.evaluate((el) => {
        // Firefox fylder ikke clipboardData fra konstruktøren, så den sættes på selv.
        const dt = new DataTransfer();
        dt.setData('text/plain', '• Energi\r\n- Migration\n\nklima\n2. verdenskrig\n');
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        el.dispatchEvent(ev);
    });
    const names = dialog.locator('.recipe-topics__name');
    await expect(names).toHaveText(['Klima', 'Energi', 'Migration', '2. verdenskrig']);
    await expect(dialog.locator('.recipe-pop-note[role="status"]')).toHaveText('3 emner tilføjet, 1 stod der allerede.');
    await expect(input).toHaveValue('');
    expect(await page.evaluate(() => (window as any).appDebug.state.currentClass.topics))
        .toEqual(['Klima', 'Energi', 'Migration', '2. verdenskrig']);

    // Ét emne (også med et linjeskift til sidst) sættes ind som før, i feltet.
    await input.evaluate((el) => {
        // Firefox fylder ikke clipboardData fra konstruktøren, så den sættes på selv.
        const dt = new DataTransfer();
        dt.setData('text/plain', 'Demokrati\n');
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        el.dispatchEvent(ev);
    });
    await expect(names).toHaveCount(4);

    // Et halvt skrevet emne i feltet bliver stående, og kvitteringen bliver
    // (345. gennemsyn: før blev feltet tømt, og kvitteringen forsvandt med det).
    await input.fill('Ulig');
    await input.evaluate((el) => {
        const dt = new DataTransfer();
        dt.setData('text/plain', 'Velfærd\nEU');
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        el.dispatchEvent(ev);
    });
    await expect(names).toHaveCount(6);
    await expect(input).toHaveValue('Ulig');
    await page.waitForTimeout(300);
    await expect(dialog.locator('.recipe-pop-note[role="status"]')).toHaveText('2 emner tilføjet.');

    // En nummereret liste og en punktliste fra Word kommer som "1.<tab>Magt"
    // og "•<tab>Medier" (352. gennemsyn: før blev "1.", "2." og "•" selv emner).
    await input.fill('');
    await input.evaluate((el) => {
        const dt = new DataTransfer();
        dt.setData('text/plain', '1.\tMagt\r\n2.\tMedier\r\n•\tLighed\r\n');
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        el.dispatchEvent(ev);
    });
    await expect(names).toHaveText(['Klima', 'Energi', 'Migration', '2. verdenskrig', 'Velfærd', 'EU', 'Magt', 'Medier', 'Lighed']);
    await expect(dialog.locator('.recipe-pop-note[role="status"]')).toHaveText('3 emner tilføjet.');
});

async function addLatecomer(page: Page, name: string) {
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    for (const close of await page.locator('.toast .toast-close').all()) await close.click({ timeout: 2000 }).catch(() => {});
    // Anna står uden gruppe, så en besked over grupperne tilbyder også
    // "Tilføj efternøler"; knappen i værktøjslinjen er den faste vej.
    await page.locator('.action-pill[title="Tilføj efternøler"]').click();
    await page.locator('.student-item').filter({ hasText: name }).locator('input[type="checkbox"]').check();
    await page.locator('.btn-confirm').click();
}

// (338) Klyng vejer over "mindste gruppe", så længe gruppen ikke bliver
// større, end opskriften tillader. Anna (Fransk) står uden gruppe; den eneste
// anden med Fransk sidder i en af de største grupper. Opskriften tillader én
// elev mere dér, så Anna kommer derhen i stedet for til den mindste gruppe.
test('338: en efternøler kommer i gruppen med samme værdi, når der er plads', async ({ page }) => {
    await createClass(page, 'Klyng efternøler');
    await goToGroups(page);
    await generateGroups(page);
    const setup = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const cls = st.currentClass;
        const idOf = (m: any) => String(m?.id ?? m);
        const anna = cls.data.find((s: any) => s.Navn === 'Anna')._rowId;
        st.storedStandardGroups.forEach((g: any) => { g.members = g.members.filter((m: any) => idOf(m) !== anna); });
        const groups = st.storedStandardGroups.filter((g: any) => g.members.length);
        const biggest = groups.reduce((a: any, b: any) => (b.members.length > a.members.length ? b : a));
        const bo = idOf(biggest.members[0]);
        cls.data.forEach((s: any) => { s.Sprog = (s._rowId === anna || s._rowId === bo) ? 'Fransk' : 'Tysk'; });
        cls.rules = [{ type: 'cluster', column: 'Sprog' }];
        cls.settings = { ...(cls.settings || {}), groupTarget: biggest.members.length, groupMod: '+' };
        st.groupMode = 'size';
        return {
            target: biggest.name,
            biggestSize: biggest.members.length,
            smallest: Math.min(...st.storedStandardGroups.map((g: any) => g.members.length)),
        };
    });
    // Ellers ville "mindste gruppe" alene have sendt Anna det samme sted hen.
    expect(setup.smallest).toBeLessThan(setup.biggestSize);
    await addLatecomer(page, 'Anna');

    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toHaveCount(1);
    await expect(page.locator('.toast').filter({ hasText: 'kunne ikke overholdes' })).toHaveCount(0);
    const where = await page.evaluate((target) => {
        const st = (window as any).appDebug.state;
        const anna = st.currentClass.data.find((s: any) => s.Navn === 'Anna')._rowId;
        const g = st.storedStandardGroups.find((x: any) => x.members.some((m: any) => String(m?.id ?? m) === anna));
        return { name: g?.name, size: g?.members.length, target };
    }, setup.target);
    expect(where.name).toBe(where.target);
    expect(where.size).toBe(setup.biggestSize + 1);
});

// (371. gennemsyn) To efternølere, men kun én plads under opskriftens loft.
// Grupperne står på 5 og 4 (Ida er fraværende), og loftet er 5. Den ene
// gruppe skal alligevel op på 6, så Anna (Fransk) må komme til Clara (Fransk),
// og Bob fylder den anden gruppe op. Før gik Anna til den mindste gruppe og
// stod alene med Fransk, fordi vinduet ikke sagde, at Bob også kom.
test('371: to efternølere bruger pladsen over loftet til Klyng', async ({ page }) => {
    await createClass(page, 'Klyng to efternølere');
    await goToGroups(page);
    await generateGroups(page);
    await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const cls = st.currentClass;
        const id = (n: string) => cls.data.find((s: any) => s.Navn === n)._rowId;
        cls.data.forEach((s: any) => { s.Sprog = ['Anna', 'Clara'].includes(s.Navn) ? 'Fransk' : 'Tysk'; });
        cls.data.find((s: any) => s.Navn === 'Ida')._excluded = true;
        cls.rules = [{ type: 'cluster', column: 'Sprog' }];
        cls.settings = { ...(cls.settings || {}), groupTarget: 5, groupMod: '-' };
        st.groupMode = 'size';
        const [g1, g2] = st.storedStandardGroups;
        g1.members = ['Clara', 'David', 'Emma', 'Frank', 'Gitte'].map(id);
        g2.members = ['Hans', 'Ida', 'Jens', 'Karen', 'Lars'].map(id);
        st.storedStandardGroups = [g1, g2];
    });
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    for (const close of await page.locator('.toast .toast-close').all()) await close.click({ timeout: 2000 }).catch(() => {});
    await page.locator('.action-pill[title="Tilføj efternøler"]').click();
    for (const name of ['Anna', 'Bob']) {
        await page.locator('.student-item').filter({ hasText: name }).locator('input[type="checkbox"]').check();
    }
    await expect(page.locator('.student-item').filter({ hasText: 'Ida' }).locator('input[type="checkbox"]')).not.toBeChecked();
    await page.locator('.btn-confirm').click();

    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toHaveCount(1);
    await expect(page.locator('.toast').filter({ hasText: 'kunne ikke overholdes' })).toHaveCount(0);
    const result = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const name = (m: any) => st.currentClass.data.find((s: any) => s._rowId === String(m?.id ?? m))?.Navn;
        return st.storedStandardGroups.map((g: any) => g.members.map(name).sort());
    });
    expect(result).toEqual([
        ['Anna', 'Clara', 'David', 'Emma', 'Frank', 'Gitte'],
        ['Bob', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'],
    ]);
});

// (Efterløbet til 371.) Vinduet placerer de valgte én ad gangen. Anna
// (Fransk) kan sidde med Emma eller Hans, og lodtrækningen sender hende til
// Gruppe 1. Så er Gruppe 1 fuld, og Bob (Spansk) må i Gruppe 2 uden en anden
// spansk, selvom Clara sidder i Gruppe 1. Reparationsrunden bytter dem, så
// begge får selskab, og kvitteringen nævner de rigtige grupper.
test('371b: reparationsrunden bytter to efternølere, så ingen står alene med Klyng', async ({ page }) => {
    await createClass(page, 'Klyng bytte');
    await goToGroups(page);
    await generateGroups(page);
    await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const cls = st.currentClass;
        const id = (n: string) => cls.data.find((s: any) => s.Navn === n)._rowId;
        const sprog: Record<string, string> = { Anna: 'Fransk', Bob: 'Spansk', Clara: 'Spansk', Emma: 'Fransk', Hans: 'Fransk' };
        cls.data.forEach((s: any) => { s.Sprog = sprog[s.Navn] || 'Tysk'; });
        ['Ida', 'Jens', 'Karen', 'Lars'].forEach(n => { cls.data.find((s: any) => s.Navn === n)._excluded = true; });
        cls.rules = [{ type: 'cluster', column: 'Sprog' }];
        cls.settings = { ...(cls.settings || {}), groupTarget: 3, groupMod: '-' };
        st.groupMode = 'size';
        const [g1, g2] = st.storedStandardGroups;
        g1.members = ['Clara', 'David', 'Emma'].map(id);
        g2.members = ['Frank', 'Gitte', 'Hans'].map(id);
        st.storedStandardGroups = [g1, g2];
        // Lodtrækningen ved lige score vælger altid den første gruppe.
        Math.random = () => 0;
    });
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    for (const close of await page.locator('.toast .toast-close').all()) await close.click({ timeout: 2000 }).catch(() => {});
    await page.locator('.action-pill[title="Tilføj efternøler"]').click();
    for (const name of ['Anna', 'Bob']) {
        await page.locator('.student-item').filter({ hasText: name }).locator('input[type="checkbox"]').check();
    }
    await page.locator('.btn-confirm').click();

    const toast = page.locator('.toast').filter({ hasText: 'Tilføjet' });
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText('Anna → Gruppe 2');
    await expect(toast).toContainText('Bob → Gruppe 1');
    await expect(page.locator('.toast').filter({ hasText: 'kunne ikke overholdes' })).toHaveCount(0);
    const result = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const name = (m: any) => st.currentClass.data.find((s: any) => s._rowId === String(m?.id ?? m))?.Navn;
        return st.storedStandardGroups.map((g: any) => g.members.map(name).sort());
    });
    expect(result).toEqual([
        ['Bob', 'Clara', 'David', 'Emma'],
        ['Anna', 'Frank', 'Gitte', 'Hans'],
    ]);
});

// (379. gennemsyn) Samme runde i matrixen, når læreren står i stamgrupperne
// og matrixen findes: de nye elever sættes også i en matrixgruppe, én ad
// gangen. Anna (Fransk) kan sidde med Frank eller Hans, og lodtrækningen
// sender hende til den første. Så er den fuld, og Bob (Spansk) må i den
// anden uden Clara. Runden bytter dem. Begge kommer fra Gruppe 1, så "Én fra
// hver stamgruppe" er lige god før og efter.
test('379: reparationsrunden bytter også i matrixen fra stamgrupperne', async ({ page }) => {
    await createClass(page, 'Klyng bytte matrix');
    await goToGroups(page);
    await generateGroups(page);
    await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const cls = st.currentClass;
        const id = (n: string) => cls.data.find((s: any) => s.Navn === n)._rowId;
        const sprog: Record<string, string> = { Anna: 'Fransk', Bob: 'Spansk', Clara: 'Spansk', Frank: 'Fransk', Hans: 'Fransk' };
        cls.data.forEach((s: any) => { s.Sprog = sprog[s.Navn] || 'Tysk'; });
        ['Anna', 'Bob', 'Emma', 'Jens', 'Karen', 'Lars'].forEach(n => { cls.data.find((s: any) => s.Navn === n)._excluded = true; });
        cls.rules = [];
        cls.matrixRules = [{ type: 'cluster', column: 'Sprog' }];
        st.groupMode = 'size';
        const [g1, g2] = st.storedStandardGroups;
        g1.members = ['Clara', 'David'].map(id);
        g2.members = ['Frank', 'Gitte', 'Hans', 'Ida'].map(id);
        st.storedStandardGroups = [g1, g2];
        const copy = (g: any, names: string[]) => ({ ...JSON.parse(JSON.stringify(g)), locked: false, members: names.map(id) });
        st.storedMatrixGroups = [copy(g1, ['Clara', 'Frank', 'Gitte']), copy(g2, ['David', 'Hans', 'Ida'])];
        st.matrixGroupsStale = false;
        // Lodtrækningen ved lige score vælger altid den første gruppe.
        Math.random = () => 0;
    });
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    for (const close of await page.locator('.toast .toast-close').all()) await close.click({ timeout: 2000 }).catch(() => {});
    await page.locator('.action-pill[title="Tilføj efternøler"]').click();
    for (const name of ['Anna', 'Bob']) {
        await page.locator('.student-item').filter({ hasText: name }).locator('input[type="checkbox"]').check();
    }
    await page.locator('.btn-confirm').click();

    const toast = page.locator('.toast').filter({ hasText: 'Tilføjet' });
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText('Anna → matrixgruppe Gruppe 2');
    await expect(toast).toContainText('Bob → matrixgruppe Gruppe 1');
    await expect(page.locator('.notification-container')).not.toContainText('er den eneste med');
    const result = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const name = (m: any) => st.currentClass.data.find((s: any) => s._rowId === String(m?.id ?? m))?.Navn;
        return {
            home: st.storedStandardGroups.map((g: any) => g.members.map(name).sort()),
            matrix: st.storedMatrixGroups.map((g: any) => g.members.map(name).sort()),
        };
    });
    expect(result.home).toEqual([['Anna', 'Bob', 'Clara', 'David'], ['Frank', 'Gitte', 'Hans', 'Ida']]);
    expect(result.matrix).toEqual([['Bob', 'Clara', 'Frank', 'Gitte'], ['Anna', 'David', 'Hans', 'Ida']]);
});

// (341) "Erstat elevlisten" i den åbne klasse. En ny liste fra Lectio: Bob
// er udmeldt, Mie er ny, og "anna" står med småt (samme elev). De, der
// bliver, beholder deres række (_rowId), celler, fravær og aftaler;
// opskriften, rangeringen, emnerne og Historik står, og Ctrl+Z tager den
// gamle liste tilbage.
test('341: Erstat elevlisten beholder klassen og eleverne, der bliver', async ({ page }) => {
    await createClass(page, 'Erstat liste');
    await goToGroups(page);
    await addTopics(page, ['Klima', 'Energi']);
    await generateGroups(page);
    await openSaveSession(page);
    await page.locator('.modal-overlay #gs-navn').fill('Uge 50');
    await page.locator('.modal-overlay #gs-navn').press('Enter');
    await expect(page.locator('.toast.success').filter({ hasText: 'Uge 50' })).toBeVisible();

    const before = await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        const id = (n: string) => cls.data.find((r: any) => r.Navn === n)._rowId;
        cls.rules = [{ type: 'distribute', column: 'Køn' }];
        cls.columnOrders = { Karakter: ['4', '7', '10', '12'] };
        cls.togetherGroups = [{ ids: [id('Anna'), id('Clara')] }, { ids: [id('Bob'), id('David')] }];
        cls.data.find((r: any) => r.Navn === 'Clara')._excluded = true;
        return {
            ids: Object.fromEntries(cls.data.map((r: any) => [r.Navn, r._rowId])),
            count: cls.data.length,
        };
    });

    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: 'Erstat elevlisten i Erstat liste' }).check();
    await expect(page.getByPlaceholder('F.eks. 1.g Dansk')).toHaveCount(0);
    const names = ['anna', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars', 'Mie'];
    await page.locator('textarea:visible').first().fill(['Navn', ...names].join('\n'));

    const preview = page.locator('.replace-preview');
    await expect(preview.locator('.paste-preview__summary')).toHaveText(/11 elever bliver · 1 ny · 1 forsvinder/);
    await expect(preview).toContainText('Nye: Mie');
    await expect(preview).toContainText('Forsvinder: Bob');
    // Kun navne (som fra Lectio): de nye får tomme celler (350. gennemsyn).
    await expect(preview).toContainText('De, der bliver, beholder deres celler, grupper og aftaler. Nye elever får tomme celler.');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();

    await expect(page.locator('.toast.success').filter({ hasText: 'Elevlisten i Erstat liste er erstattet' })).toBeVisible();
    await expect(page.locator('th').filter({ hasText: 'Navn' })).toBeVisible();
    const after = await page.evaluate(() => {
        const cls = (window as any).appDebug.state.currentClass;
        return {
            rows: cls.data.map((r: any) => ({ Navn: r.Navn, id: r._rowId, Køn: r.Køn, away: !!r._excluded })),
            rules: cls.rules, columnOrders: cls.columnOrders, topics: cls.topics,
            together: cls.togetherGroups,
            stored: JSON.parse(localStorage.getItem('grupdk_classes') || '[]')
                .find((c: any) => c.name === 'Erstat liste')?.content?.data?.length,
        };
    });
    expect(after.rows.map((r: any) => r.Navn)).toEqual(['Anna', ...names.slice(1)]);
    const byName = Object.fromEntries(after.rows.map((r: any) => [r.Navn, r]));
    for (const n of ['Anna', 'Clara', 'David', 'Lars']) expect(byName[n].id).toBe(before.ids[n]);
    expect(byName.Anna.Køn).toBe('K');
    expect(byName.Clara.away).toBe(true);
    expect(byName.Mie.id).toMatch(/^r-/);
    expect(Object.values(before.ids)).not.toContain(byName.Mie.id);
    expect(byName.Mie.Køn).toBe('');
    expect(after.rules).toEqual([{ type: 'distribute', column: 'Køn' }]);
    expect(after.columnOrders).toEqual({ Karakter: ['4', '7', '10', '12'] });
    expect(after.topics).toEqual(['Klima', 'Energi']);
    expect(after.together[0].ids).toEqual([before.ids.Anna, before.ids.Clara]);
    expect(after.stored).toBe(12);

    // Historik står.
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await expect(page.getByText('Uge 50').first()).toBeVisible();

    // Ctrl+Z i elevlisten tager den gamle liste tilbage.
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('th').filter({ hasText: 'Navn' }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => page.evaluate(() =>
        (window as any).appDebug.state.currentClass.data.map((r: any) => r._rowId).sort().join()))
        .toBe(Object.values(before.ids).sort().join());
});

// (341) Står et navn to gange, gætter Grupper ikke på, hvem der er hvem.
test('341: Erstat elevlisten siger fra ved to ens navne', async ({ page }) => {
    await createClass(page, 'Ens navne');
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill('Navn\nAnna\nBob\nbob\nClara');
    await expect(page.locator('.replace-preview__ambiguous')).toContainText('Bob');
    await expect(page.getByRole('button', { name: 'Erstat elevlisten' })).toBeDisabled();
});

// (341) dobbelttjek, 343. gennemsyn: passer intet navn, siges det højt.
// Læsningens advarsler (her en sumlinje nederst) vises også i udsnittet. Ét
// Ctrl+Z tager den gamle liste tilbage. Før parrede listen på løbenumrene i
// første kolonne; siden 2.9 i den kritiske gennemgang (12/12) parres der på
// "Navn", så her står navne, klassen ikke har.
test('341: Erstat elevlisten siger det, når intet navn passer, og viser læsningens advarsler', async ({ page }) => {
    await createClass(page, 'Ingen passer');
    const ids = await page.evaluate(() =>
        (window as any).appDebug.state.currentClass.data.map((r: any) => r._rowId).sort().join());
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    const box = page.locator('textarea:visible').first();
    const preview = page.locator('.replace-preview');

    await box.fill('Nr\tNavn\tKarakter\n1\tOle Ny\t7\n2\tPia Ny\t10\n3\tRud Ny\t4\nGennemsnit\t\t7');
    await expect(preview.locator('.replace-preview__no-match')).toContainText('Ingen af navnene i listen passer');
    await expect(preview.locator('.paste-preview__warnings')).toContainText('"Gennemsnit"');

    // Med klassens navne passer de, og beskeden forsvinder.
    await box.fill('Navn\tKarakter\nAnna\t7\nBob\t10\nClara\t4\nNy Elev\t12');
    await expect(preview.locator('.replace-preview__no-match')).toHaveCount(0);
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' }).first()).toBeVisible();

    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.locator('th').filter({ hasText: 'Navn' }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => page.evaluate(() =>
        (window as any).appDebug.state.currentClass.data.map((r: any) => r._rowId).sort().join()))
        .toBe(ids);
});

// Workflow-gennemsynet 12/12: et emne over 60 tegn siges, og kvitteringen
// står ikke der næste gang, menuen åbnes.
test('306: et langt emne siges, og kvitteringen forsvinder, når menuen lukkes', async ({ page }) => {
    await createClass(page, 'Lange emner');
    await goToGroups(page);
    const dialog = await openRecipe(page);
    const token = dialog.locator('.rtok__btn[aria-label^="Emner:"]');
    await token.click();
    const input = dialog.getByRole('textbox', { name: 'Nyt emne' });
    await input.focus();
    await input.evaluate((el) => {
        const dt = new DataTransfer();
        dt.setData('text/plain', 'Klima\n' + 'Lang'.repeat(20));
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        el.dispatchEvent(ev);
    });
    const note = dialog.locator('.recipe-pop-note[role="status"]');
    await expect(note).toHaveText('2 emner tilføjet. Ét emne er skåret af ved 60 tegn.');
    await page.keyboard.press('Escape');
    await expect(dialog.locator('.rtok__pop')).toHaveCount(0);
    await token.click();
    await expect(dialog.getByRole('textbox', { name: 'Nyt emne' })).toBeVisible();
    await expect(note).toHaveCount(0);
});

// Workflow-gennemsynet 12/12: en navnekolonne fra Excel med "Efternavn,
// Fornavn" deles ikke ved kommaet, og der parres på Vis-kolonnen.
test('341: Erstat elevlisten med "Hansen, Bo" og en Nr-kolonne forrest', async ({ page }) => {
    await createClass(page, 'Komma navne', 'Nr\tNavn\tKøn\n1\tHansen, Bo\tM\n2\tJensen, Ida\tK\n3\tLund, Ali\tM');
    await page.evaluate(() => { (window as any).appDebug.state.displayColumn = 'Navn'; });
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByRole('radio', { name: /Erstat elevlisten i/ }).check();
    await page.locator('textarea:visible').first().fill('Navn\nHansen, Bo\nJensen, Ida\nMøller, Sif');
    const summary = page.locator('.replace-preview .paste-preview__summary');
    await expect(summary).toHaveText(/2 elever bliver · 1 ny · 1 forsvinder/);
    await expect(page.locator('.replace-preview')).toContainText('Møller, Sif');
    await page.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(page.locator('.toast.success').filter({ hasText: 'er erstattet' })).toBeVisible();
    const rows = await page.evaluate(() => (window as any).appDebug.state.currentClass.data.map((r: any) => [r.Nr, r.Navn]));
    expect(rows).toEqual([['1', 'Hansen, Bo'], ['2', 'Jensen, Ida'], ['', 'Møller, Sif']]);
});

// (553. gennemsyn) Samme runde for stamgruppen, vinduet finder fra matrixen
// (391.). Anna (Fransk) kan sidde med Emma eller Hans, og lodtrækningen
// sender hende til Gruppe 1. Så er Gruppe 1 fuld, og Bob (Spansk) må i
// Gruppe 2 uden Clara. Før stod Bob alene med Spansk i stamgruppen og fik
// Klyng-advarslen; nu bytter runden dem, før matrixgruppen findes.
test('553: reparationsrunden bytter også stamgruppen fra matrixen', async ({ page }) => {
    await createClass(page, 'Klyng bytte fra matrix');
    await goToGroups(page);
    await generateGroups(page);
    await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const cls = st.currentClass;
        const id = (n: string) => cls.data.find((s: any) => s.Navn === n)._rowId;
        const sprog: Record<string, string> = { Anna: 'Fransk', Bob: 'Spansk', Clara: 'Spansk', Emma: 'Fransk', Hans: 'Fransk' };
        cls.data.forEach((s: any) => { s.Sprog = sprog[s.Navn] || 'Tysk'; });
        ['Anna', 'Bob', 'Ida', 'Jens', 'Karen', 'Lars'].forEach(n => { cls.data.find((s: any) => s.Navn === n)._excluded = true; });
        cls.rules = [{ type: 'cluster', column: 'Sprog' }];
        cls.matrixRules = [];
        cls.settings = { ...(cls.settings || {}), groupTarget: 3, groupMod: '-' };
        st.groupMode = 'size';
        const [g1, g2] = st.storedStandardGroups;
        g1.members = ['Clara', 'David', 'Emma'].map(id);
        g2.members = ['Frank', 'Gitte', 'Hans'].map(id);
        st.storedStandardGroups = [g1, g2];
        const copy = (g: any, names: string[]) => ({ ...JSON.parse(JSON.stringify(g)), locked: false, members: names.map(id) });
        st.storedMatrixGroups = [copy(g1, ['Clara', 'Frank', 'Gitte']), copy(g2, ['David', 'Emma', 'Hans'])];
        st.matrixGroupsStale = false;
        // Lodtrækningen ved lige score vælger altid den første gruppe.
        Math.random = () => 0;
    });
    await goToMatrix(page);
    for (const close of await page.locator('.toast .toast-close').all()) await close.click({ timeout: 2000 }).catch(() => {});
    await page.locator('.action-pill[title="Tilføj efternøler"]').click();
    for (const name of ['Anna', 'Bob']) {
        await page.locator('.student-item').filter({ hasText: name }).locator('input[type="checkbox"]').check();
    }
    await page.locator('.btn-confirm').click();

    const toast = page.locator('.toast').filter({ hasText: 'Tilføjet' });
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText('Anna → stamgruppe Gruppe 2');
    await expect(toast).toContainText('Bob → stamgruppe Gruppe 1');
    await expect(page.locator('.notification-container')).not.toContainText('i stamgruppe');
    const home = await page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const name = (m: any) => st.currentClass.data.find((s: any) => s._rowId === String(m?.id ?? m))?.Navn;
        return st.storedStandardGroups.map((g: any) => g.members.map(name).sort());
    });
    expect(home).toEqual([['Bob', 'Clara', 'David', 'Emma'], ['Anna', 'Frank', 'Gitte', 'Hans']]);
});
