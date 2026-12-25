import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// HISTORIK MED TASTATUR (167. gennemsyn, tematik 195).
//
// Efter "Slet" forsvandt rækken og med den den knap, vinduet gav fokus
// tilbage til. Fokus stod så på <body>, og med tastatur eller skærmlæser
// begyndte læreren forfra øverst på siden. Bekræftelsen sagde kun "denne
// session", mens vinduet dækkede listen. Nu nævnes sessionen ved navn, og
// fokus lander på slet-knappen i den række, der rykker op.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function seedSessions(page, names: string[], { withPayload = true } = {}) {
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate(({ filename, names, withPayload }) => {
        // Nyeste først i tabellen: den første i `names` får den nyeste dato.
        const entries = names.map((name, i) => ({
            id: `s${i}`, name, date: new Date(Date.now() - i * 3600000).toISOString(),
            type: 'STANDARD_ONLY', stats: { groupCount: 1, matrixCount: 0 },
        }));
        if (withPayload) {
            for (const e of entries) {
                localStorage.setItem(`grupdk_session_${e.id}`, JSON.stringify({
                    ...e, groups: [{ name: 'Gruppe 1', members: [] }], matrixGroups: [], activeRules: [],
                }));
            }
        }
        localStorage.setItem(`grupdk_history_${filename}`, JSON.stringify([...entries].reverse()));
    }, { filename: file, names, withPayload });
}

const focusedLabel = (page) => page.evaluate(() =>
    document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.id ?? document.activeElement?.tagName);

test('efter Slet står fokus på rækken, der rykker op — og bekræftelsen nævner sessionen', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await createClass(page, '7h');
    await seedSessions(page, ['Mandag', 'Tirsdag', 'Onsdag']);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();

    const slet = (name: string) => page.getByRole('button', { name: `Slet ${name}`, exact: true });
    const confirm = async (name: string) => {
        const dialog = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet session' });
        await expect(dialog).toContainText(`"${name}"`);
        await dialog.getByRole('button', { name: 'Slet', exact: true }).click();
        await expect(dialog).toHaveCount(0);
    };

    // Midterste række: den under rykker op.
    await slet('Tirsdag').focus();
    await page.keyboard.press('Enter');
    await confirm('Tirsdag');
    await expect(slet('Tirsdag')).toHaveCount(0);
    await expect.poll(() => focusedLabel(page)).toBe('Slet Onsdag');

    // Nederste række: fokus går til den, der nu er nederst.
    await page.keyboard.press('Enter');
    await confirm('Onsdag');
    await expect.poll(() => focusedLabel(page)).toBe('Slet Mandag');

    // Den sidste: listen selv får fokus.
    await page.keyboard.press('Enter');
    await confirm('Mandag');
    await expect(page.getByText('Ingen gemte sessioner')).toBeVisible();
    await expect.poll(() => focusedLabel(page)).toBe('history-list-view');
    expect(errors).toEqual([]);
});

test('en session, der ikke kan læses, kan forhåndsvises, men ikke gendannes derfra', async ({ page }) => {
    await createClass(page, '7i');
    await seedSessions(page, ['Uden indhold'], { withPayload: false });
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('button', { name: 'Forhåndsvis Uden indhold' }).click();
    const dialog = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Forhåndsvisning' });
    await expect(dialog).toContainText('Kunne ikke indlæse sessionen.');
    await expect(dialog.getByRole('button', { name: 'Gendan denne session' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Luk', exact: true }).last()).toBeVisible();
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SLET DE VALGTE (forslag 242, Kenneths ja 5/12 2026): et flueben pr. session,
// "Vælg alle" og én knap med én samlet bekræftelse.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
test('Slet de valgte: flere sessioner med én bekræftelse, og resten står', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await createClass(page, '7j');
    await seedSessions(page, ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag']);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();

    const pick = (name: string) => page.getByRole('checkbox', { name: `Vælg ${name}`, exact: true });
    const bulk = page.getByRole('button', { name: /Slet de valgte/ });
    // Uden valg: ingen bjælke, men linjen om grænserne på dens plads (605.).
    await expect(bulk).toHaveCount(0);
    const limits = page.getByText('sletter dem efter 90 dage');
    await expect(limits).toBeVisible();
    const top = (await page.locator('.history-item-row').first().boundingBox())!.y;

    // Flere end tre valgt: tre navne i listens rækkefølge og "og 2 til".
    const dialog = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet sessioner' });
    await page.getByRole('checkbox', { name: 'Vælg alle sessioner' }).check();
    // Bjælken afløser linjen, uden at listen rykker sig.
    await expect(limits).toHaveCount(0);
    expect((await page.locator('.history-item-row').first().boundingBox())!.y).toBeCloseTo(top, 0);
    await bulk.click();
    await expect(dialog).toContainText('Vil du slette 5 sessioner permanent ("Mandag", "Tirsdag", "Onsdag" og 2 til)?');
    await dialog.getByRole('button', { name: /Annuller|Fortryd/ }).click();
    await page.getByRole('button', { name: 'Fravælg' }).click();
    await expect(bulk).toHaveCount(0);

    await pick('Tirsdag').check();
    await pick('Torsdag').check();
    await pick('Fredag').check();
    await expect(bulk).toHaveText(/Slet de valgte \(3\)/);
    // "Vælg alle" står halvt.
    const all = page.getByRole('checkbox', { name: 'Vælg alle sessioner' });
    expect(await all.evaluate((el: HTMLInputElement) => el.indeterminate)).toBe(true);

    await bulk.click();
    // Vinduet dækker listen, så det nævner de valgte ved navn (247).
    await expect(dialog).toContainText('Vil du slette 3 sessioner permanent ("Tirsdag", "Torsdag" og "Fredag")?');
    await dialog.getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    for (const gone of ['Tirsdag', 'Torsdag', 'Fredag']) await expect(pick(gone)).toHaveCount(0);
    await expect(pick('Mandag')).toBeVisible();
    await expect(pick('Onsdag')).toBeVisible();
    await expect(bulk).toHaveCount(0);
    // Datafilerne er væk for de slettede, ikke for resten.
    const left = await page.evaluate(() => ['s0', 's1', 's2', 's3', 's4'].map(id => localStorage.getItem(`grupdk_session_${id}`) !== null));
    expect(left).toEqual([true, false, true, false, false]);
    // Fokus står på rækken, der rykkede op på Tirsdags plads.
    await expect.poll(() => focusedLabel(page)).toBe('Slet Onsdag');

    // Fortryd i bekræftelsen sletter intet; "Vælg alle" og "Fravælg".
    await all.check();
    await expect(bulk).toHaveText(/\(2\)/);
    await bulk.click();
    await expect(dialog).toContainText('Vil du slette 2 sessioner permanent ("Mandag" og "Onsdag")?');
    await dialog.getByRole('button', { name: /Annuller|Fortryd/ }).click();
    await expect(pick('Mandag')).toBeChecked();
    await page.getByRole('button', { name: 'Fravælg' }).click();
    await expect(pick('Mandag')).not.toBeChecked();
    await expect(bulk).toHaveCount(0);

    // Én valgt: bekræftelsen nævner sessionen ved navn. Den sidste: listen får fokus.
    await all.check();
    await bulk.click();
    await dialog.getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(page.getByText('Ingen gemte sessioner')).toBeVisible();
    await expect.poll(() => focusedLabel(page)).toBe('history-list-view');
    expect(errors).toEqual([]);
});

// Bjælken "Slet de valgte" står over listen. Dukkede den først op ved det
// første flueben, rykkede alle rækker ca. én række ned, og lærerens næste klik
// ramte rækken over den, hun sigtede på (195. gennemsyn). Nu holder bjælken
// sin plads, så rækkerne står stille, mens der vælges.
test('Slet de valgte: rækkerne står stille, når det første flueben sættes og det sidste fjernes', async ({ page }) => {
    await createClass(page, '7k');
    await seedSessions(page, ['Mandag', 'Tirsdag', 'Onsdag']);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    const pick = (name: string) => page.getByRole('checkbox', { name: `Vælg ${name}`, exact: true });
    const top = async (name: string) => (await pick(name).boundingBox())!.y;

    const before = await top('Tirsdag');
    // Med musen, som læreren: klik på Mandag, så på det sted, Tirsdag stod.
    const box = (await pick('Tirsdag').boundingBox())!;
    await pick('Mandag').click();
    await expect(page.getByRole('button', { name: /Slet de valgte/ })).toBeEnabled();
    expect(await top('Tirsdag')).toBe(before);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(pick('Mandag')).toBeChecked();
    await expect(pick('Tirsdag')).toBeChecked();

    await pick('Mandag').uncheck();
    await pick('Tirsdag').uncheck();
    expect(await top('Tirsdag')).toBe(before);
});

// "Fravælg" skjuler bjælken (visibility), og så skjuler den også sig selv,
// mens den har fokus. Browseren flytter fokus til <body>, og med tastatur
// eller skærmlæser begyndte læreren forfra øverst på siden (203. gennemsyn).
// Nu lander fokus på "Vælg alle sessioner", det næste i tabulatorrækkefølgen.
test('Fravælg med tastatur: fokus lander på "Vælg alle sessioner", ikke på siden', async ({ page }) => {
    await createClass(page, '7m');
    await seedSessions(page, ['Mandag', 'Tirsdag']);
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('checkbox', { name: 'Vælg Mandag', exact: true }).check();
    const clear = page.getByRole('button', { name: 'Fravælg' });
    await clear.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('checkbox', { name: 'Vælg Mandag', exact: true })).not.toBeChecked();
    await expect.poll(() => focusedLabel(page)).toBe('Vælg alle sessioner');
});
