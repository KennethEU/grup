import { test, expect, Page } from '@playwright/test';
import { createClass, gotoAppReady, withoutTabLock } from './helpers';

// Uden fanelåsen: testene her dækker værnene for en browser uden
// `navigator.locks`. Med låsen kan fane B kun se klassen (en_fane_ad_gangen.spec.ts).
test.beforeEach(async ({ context }) => { await withoutTabLock(context); });

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// HISTORIK I TO FANER (244. gennemsyn).
//
// Stod Historik åben i én fane, og blev en session slettet eller gemt i
// en anden fane, stod listen uændret, til læreren skiftede fane. "Gendan"
// på den slettede session gav "Kunne ikke hente session data!", og "Omdøb"
// sagde, at lagerpladsen var fuld. Nu læser listen sig selv igen, og et
// åbent vindue for en session, der er væk, lukkes.
//
// Begge sider ligger i SAMME browser-kontekst (samme lager).
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function seedSessions(page: Page, names: string[]) {
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate(({ filename, names }) => {
        const entries = names.map((name, i) => ({
            id: `s${i}`, name, date: new Date(Date.now() - i * 3600000).toISOString(),
            type: 'STANDARD_ONLY', stats: { groupCount: 1, matrixCount: 0 },
        }));
        for (const e of entries) {
            localStorage.setItem(`grupdk_session_${e.id}`, JSON.stringify({
                ...e, groups: [{ name: 'Gruppe 1', members: [] }], matrixGroups: [], activeRules: [],
            }));
        }
        localStorage.setItem(`grupdk_history_${filename}`, JSON.stringify(entries));
    }, { filename: file, names });
}

const openHistory = (page: Page) => page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
const row = (page: Page, name: string) => page.locator('#history-list-view .history-item-row').filter({ hasText: name });

async function deleteInUi(page: Page, name: string) {
    await page.getByRole('button', { name: `Slet ${name}`, exact: true }).click();
    const dialog = page.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet session' });
    await dialog.getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(dialog).toHaveCount(0);
}

test('en session slettet i den anden fane forsvinder også fra Historik her', async ({ context }) => {
    const tabA = await context.newPage();
    const errors: string[] = [];
    tabA.on('pageerror', e => errors.push(e.message));
    await createClass(tabA, '7h');
    await seedSessions(tabA, ['Mandag', 'Tirsdag', 'Onsdag']);
    await openHistory(tabA);
    await expect(row(tabA, 'Tirsdag')).toHaveCount(1);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('7h', { timeout: 30000 });
    await openHistory(tabB);
    await deleteInUi(tabB, 'Tirsdag');

    await expect(row(tabA, 'Tirsdag')).toHaveCount(0, { timeout: 10000 });
    await expect(row(tabA, 'Mandag')).toHaveCount(1);
    await expect(row(tabA, 'Onsdag')).toHaveCount(1);
    expect(errors).toEqual([]);
});

test('et åbent Gendan-vindue lukkes, når sessionen slettes i den anden fane', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '7h');
    await seedSessions(tabA, ['Mandag', 'Tirsdag']);
    await openHistory(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('7h', { timeout: 30000 });
    await openHistory(tabB);

    await tabA.bringToFront();
    await tabA.getByRole('button', { name: 'Gendan Mandag', exact: true }).click();
    const restoreDialog = tabA.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Gendan session' });
    await expect(restoreDialog).toBeVisible();

    // En sletning af en ANDEN session lader vinduet stå.
    await deleteInUi(tabB, 'Tirsdag');
    await expect(row(tabA, 'Tirsdag')).toHaveCount(0, { timeout: 10000 });
    await expect(restoreDialog).toBeVisible();

    await deleteInUi(tabB, 'Mandag');
    await expect(restoreDialog).toHaveCount(0, { timeout: 10000 });
    await expect(tabA.getByText('Ingen gemte sessioner')).toBeVisible();
});

test('en session gemt i den anden fane dukker op i Historik her', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '7h');
    await seedSessions(tabA, ['Mandag']);
    await openHistory(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('7h', { timeout: 30000 });
    // Fane B skriver listen, som saveHistory() gør (én skrivning af nøglen).
    await tabB.evaluate(() => {
        const filename = (window as any).appDebug.state.currentClass.filename;
        const key = `grupdk_history_${filename}`;
        const list = JSON.parse(localStorage.getItem(key) || '[]');
        const e = { id: 'ny', name: 'Fredag', date: new Date().toISOString(), type: 'STANDARD_ONLY', stats: { groupCount: 1, matrixCount: 0 } };
        localStorage.setItem(`grupdk_session_${e.id}`, JSON.stringify({ ...e, groups: [{ name: 'Gruppe 1', members: [] }], matrixGroups: [], activeRules: [] }));
        list.push(e);
        localStorage.setItem(key, JSON.stringify(list));
    });

    await expect(row(tabA, 'Fredag')).toHaveCount(1, { timeout: 10000 });
});

// 246. gennemsyn: Forhåndsvisningen og "Slet de valgte" lukkes også.
test('en åben forhåndsvisning lukkes, når sessionen slettes i den anden fane', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '7h');
    await seedSessions(tabA, ['Mandag', 'Tirsdag']);
    await openHistory(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('7h', { timeout: 30000 });
    await openHistory(tabB);

    await tabA.bringToFront();
    await tabA.getByRole('button', { name: 'Forhåndsvis Mandag', exact: true }).click();
    const preview = tabA.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Forhåndsvisning' });
    await expect(preview).toBeVisible();

    // En anden session slettes: forhåndsvisningen bliver stående.
    await deleteInUi(tabB, 'Tirsdag');
    await expect(row(tabA, 'Tirsdag')).toHaveCount(0, { timeout: 10000 });
    await expect(preview).toBeVisible();

    await deleteInUi(tabB, 'Mandag');
    await expect(preview).toHaveCount(0, { timeout: 10000 });
    // Fokus står i listen, ikke på <body>.
    await expect(tabA.locator('#history-list-view')).toBeFocused();
});

test('"Slet de valgte" lukkes, når alle de valgte slettes i den anden fane', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '7h');
    await seedSessions(tabA, ['Mandag', 'Tirsdag', 'Onsdag']);
    await openHistory(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('7h', { timeout: 30000 });
    await openHistory(tabB);

    await tabA.bringToFront();
    await tabA.getByRole('checkbox', { name: 'Vælg Mandag', exact: true }).check();
    await tabA.getByRole('checkbox', { name: 'Vælg Tirsdag', exact: true }).check();
    await tabA.getByRole('button', { name: /Slet de valgte \(2\)/ }).click();
    const bulk = tabA.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet sessioner' });
    await expect(bulk).toContainText('Vil du slette 2 sessioner');

    // Én af de valgte forsvinder: tallet og navnene følger med.
    await deleteInUi(tabB, 'Tirsdag');
    await expect(bulk).toContainText('Vil du slette sessionen "Mandag"', { timeout: 10000 });

    await deleteInUi(tabB, 'Mandag');
    await expect(bulk).toHaveCount(0, { timeout: 10000 });
    await expect(tabA.getByText('undefined')).toHaveCount(0);
    await expect(row(tabA, 'Onsdag')).toHaveCount(1);
});

test('"Slet de valgte" sletter kun de valgte, ikke en session gemt i den anden fane imens', async ({ context }) => {
    // 294. gennemsyn: deleteSessions() læser listen friskt og fjerner kun de
    // valgte id'er. En session, den anden fane gemmer, mens vinduet står
    // åbent, skal blive stående, også når "Vælg alle" var sat.
    const tabA = await context.newPage();
    await createClass(tabA, '7h');
    await seedSessions(tabA, ['Mandag', 'Tirsdag']);
    await openHistory(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('7h', { timeout: 30000 });

    await tabA.bringToFront();
    await tabA.getByRole('checkbox', { name: 'Vælg alle sessioner' }).check();
    await tabA.getByRole('button', { name: /Slet de valgte \(2\)/ }).click();
    const bulk = tabA.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet sessioner' });
    await expect(bulk).toContainText('Vil du slette 2 sessioner');

    // Fane B gemmer en ny session (liste og payload, som saveCurrentSession).
    await tabB.evaluate(() => {
        const filename = (window as any).appDebug.state.currentClass.filename;
        const key = `grupdk_history_${filename}`;
        const meta = { id: 'ny', name: 'Fredag', date: new Date().toISOString(),
            type: 'STANDARD_ONLY', stats: { groupCount: 1, matrixCount: 0 } };
        localStorage.setItem('grupdk_session_ny', JSON.stringify({
            ...meta, groups: [{ name: 'Gruppe 1', members: [] }], matrixGroups: [], activeRules: [],
        }));
        const list = JSON.parse(localStorage.getItem(key) || '[]');
        list.push(meta);
        localStorage.setItem(key, JSON.stringify(list));
    });
    await expect(row(tabA, 'Fredag')).toHaveCount(1, { timeout: 10000 });
    await expect(bulk).toContainText('Vil du slette 2 sessioner');

    await bulk.getByRole('button', { name: 'Slet', exact: true }).click();
    await expect(bulk).toHaveCount(0);
    await expect(row(tabA, 'Mandag')).toHaveCount(0);
    await expect(row(tabA, 'Tirsdag')).toHaveCount(0);
    await expect(row(tabA, 'Fredag')).toHaveCount(1);
    expect(await tabA.evaluate(() => localStorage.getItem('grupdk_session_ny'))).not.toBeNull();
});

test('Slet-vinduet viser det nye navn, når sessionen omdøbes i den anden fane', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '7h');
    await seedSessions(tabA, ['Mandag']);
    await openHistory(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('7h', { timeout: 30000 });

    await tabA.bringToFront();
    await tabA.getByRole('button', { name: 'Slet Mandag', exact: true }).click();
    const dialog = tabA.locator('.modal-overlay[role="dialog"]').filter({ hasText: 'Slet session' });
    await expect(dialog).toContainText('"Mandag"');

    // Fane B omdøber, som renameSession() gør (én skrivning af listen).
    await tabB.evaluate(() => {
        const filename = (window as any).appDebug.state.currentClass.filename;
        const key = `grupdk_history_${filename}`;
        const list = JSON.parse(localStorage.getItem(key) || '[]');
        list[0].name = 'Mandag hold 2';
        localStorage.setItem(key, JSON.stringify(list));
    });
    await expect(dialog).toContainText('"Mandag hold 2"', { timeout: 10000 });
});
