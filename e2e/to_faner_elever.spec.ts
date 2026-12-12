import { test, expect, Page } from '@playwright/test';
import { createClass, gotoAppReady, goToGroups, generateGroups, withoutTabLock } from './helpers';

// Uden fanelåsen: testene her dækker værnene for en browser uden
// `navigator.locks`. Med låsen kan fane B kun se klassen (en_fane_ad_gangen.spec.ts).
test.beforeEach(async ({ context }) => { await withoutTabLock(context); });

/**
 * To faner: den anden fane ændrer, HVILKE elever klassen har (267. gennemsyn).
 *
 * En rettet celle i den anden fane er gammelt nyt: gemmet her advarer
 * (_checkForeignEdit). Men gendannede læreren en backup oven i klassen i fane
 * B, sagde fane A intet, før hun rettede en celle. Så var den gamle elevliste
 * allerede skrevet tilbage over gendannelsen. Og "Hent de nye grupper" efter
 * en ny elev i fane B viste elevens tekniske id ("r_ny") på gruppekortet.
 */

const NOTICE = 'er ændret i en anden fane';
const RESTORED = 'er gendannet fra en backup i en anden fane';

/** Gendan en backup med "Overskriv mine" i fanen, som læreren gør. */
async function restoreOverwrite(page: Page, backup: string) {
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Importér', exact: true }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'grupdk_backup.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf-8'),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
    await page.getByRole('button', { name: /Overskriv mine/i }).click();
}

/** Fane B åbner appen og lander på klassen. */
async function openSecondTab(page: Page, name: string) {
    await gotoAppReady(page);
    await expect(page.locator('.class-trigger')).toContainText(name, { timeout: 30000 });
}

test('en backup gendannet i fane B siges i fane A, før læreren retter noget', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Elever');
    const stored = await tabA.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]);
    // En backup af klassen med andre elever (andre id'er), uden grupper.
    const backup = JSON.stringify([{
        ...stored.content, filename: stored.filename, name: '2a Elever',
        data: [{ Navn: 'Backup-Anna', Køn: 'K', Karakter: '10', _rowId: 'r_backup_anna' }],
    }]);

    const tabB = await context.newPage();
    await openSecondTab(tabB, '2a Elever');
    await restoreOverwrite(tabB, backup);
    await expect.poll(() => tabB.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0].content.data[0]?.Navn)).toBe('Backup-Anna');

    // Fane A siger det, uden at læreren har rørt noget.
    const notice = tabA.locator('.toast, .notification').filter({ hasText: RESTORED });
    await expect(notice).toBeVisible({ timeout: 10000 });
    await expect(notice.getByRole('button', { name: 'Genindlæs siden' })).toBeVisible();

    // Og genindlæsningen viser den gendannede klasse, uden at skrive den gamle tilbage.
    await notice.getByRole('button', { name: 'Genindlæs siden' }).click();
    await expect(tabA.locator('.class-trigger')).toContainText('2a Elever', { timeout: 30000 });
    await expect.poll(() => tabA.evaluate(() =>
        (window as any).appDebug?.state?.currentClass?.data?.map((r: any) => r.Navn)), { timeout: 10000 })
        .toEqual(['Backup-Anna']);
    expect(await tabA.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0].content.data.map((r: any) => r.Navn)))
        .toEqual(['Backup-Anna']);
});

// Den almindelige gendannelse: en backup af samme klasse fra i går, for at
// fortryde rettede celler. Samme elever (samme _rowId), så elevsættet er ens.
test('en backup med de samme elever gendannet i fane B siges også i fane A', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Elever');
    const stored = await tabA.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]);
    const data = stored.content.data.map((r: any, i: number) => (i === 0 ? { ...r, Navn: 'Backup-Navn' } : r));
    const backup = JSON.stringify([{ ...stored.content, filename: stored.filename, name: '2a Elever', data }]);

    const tabB = await context.newPage();
    await openSecondTab(tabB, '2a Elever');
    await restoreOverwrite(tabB, backup);

    const notice = tabA.locator('.toast, .notification').filter({ hasText: RESTORED });
    await expect(notice).toBeVisible({ timeout: 10000 });
    await notice.getByRole('button', { name: 'Genindlæs siden' }).click();
    await expect(tabA.locator('.class-trigger')).toContainText('2a Elever', { timeout: 30000 });
    await expect.poll(() => tabA.evaluate(() =>
        (window as any).appDebug?.state?.currentClass?.data?.[0]?.Navn), { timeout: 10000 }).toBe('Backup-Navn');
    // Efter genindlæsningen kender fanen gendannelsen: ingen ny besked.
    await expect(tabA.locator('.toast, .notification').filter({ hasText: RESTORED })).toHaveCount(0);
});

// 351. gennemsyn: en gammel eller håndrettet backup kan mangle klassens navn.
// Det er stadig en gendannelse. Før satte den ikke stemplet, og fane A sagde
// intet, fordi eleverne var de samme.
test('en backup uden navn med de samme elever gendannet i fane B siges også i fane A', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Elever');
    const stored = await tabA.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]);
    const data = stored.content.data.map((r: any, i: number) => (i === 0 ? { ...r, Navn: 'Backup-Navn' } : r));
    const backup = JSON.stringify([{ ...stored.content, filename: stored.filename, data }]);

    const tabB = await context.newPage();
    await openSecondTab(tabB, '2a Elever');
    await restoreOverwrite(tabB, backup);

    const notice = tabA.locator('.toast, .notification').filter({ hasText: RESTORED });
    await expect(notice).toBeVisible({ timeout: 10000 });
    // Backuppen havde intet navn: klassen beholder sit.
    expect(await tabA.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0].name))
        .toBe('2a Elever');
});

test('en ny elev og nye grupper i fane B: "Hent de nye grupper" viser ikke et id', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Elever');
    await goToGroups(tabA);
    await generateGroups(tabA);
    const cardsBefore = await tabA.locator('.group-card:not(.group-list-leave-active)').allInnerTexts();

    const tabB = await context.newPage();
    await openSecondTab(tabB, '2a Elever');
    // Fane B's to skrivninger, som når læreren tilføjer en elev og danner igen.
    await tabB.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes')!);
        const c = classes[0];
        c.content.data.push({ ...c.content.data[0], Navn: 'Ny Elev', _rowId: 'r_ny' });
        c.last_modified = new Date().toISOString();
        localStorage.setItem('grupdk_classes', JSON.stringify(classes));
        const key = 'grupdk_groups_' + c.filename;
        const groups = JSON.parse(localStorage.getItem(key)!);
        groups.standard[0].members.push('r_ny');
        localStorage.setItem(key, JSON.stringify(groups));
    });

    // Den nye besked om eleverne kommer.
    await expect(tabA.locator('.toast, .notification').filter({ hasText: NOTICE }).first())
        .toBeVisible({ timeout: 10000 });
    // "Hent de nye grupper" henter ikke grupper med en elev, fanen ikke kender.
    await tabA.getByRole('button', { name: 'Hent de nye grupper' }).first().click();
    await expect(tabA.locator('.toast, .notification').filter({ hasText: 'De nye grupper er hentet' })).toHaveCount(0);
    const cardsAfter = await tabA.locator('.group-card:not(.group-list-leave-active)').allInnerTexts();
    expect(cardsAfter.join('\n')).not.toContain('r_ny');
    expect(cardsAfter).toEqual(cardsBefore);
});

test('en rettet celle i fane B giver ikke beskeden om eleverne', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Elever');
    const tabB = await context.newPage();
    await openSecondTab(tabB, '2a Elever');
    await tabB.evaluate(() => {
        const classes = JSON.parse(localStorage.getItem('grupdk_classes')!);
        classes[0].content.data[0].Navn = 'Rettet';
        classes[0].last_modified = new Date().toISOString();
        // Et signal i samme skrivning: når klassen "Signal" står i fane A's
        // menu, er hændelsen behandlet dér.
        classes.push({ filename: 'signal.csv', name: 'Signal', last_modified: classes[0].last_modified, content: { data: [] } });
        localStorage.setItem('grupdk_classes', JSON.stringify(classes));
    });
    await tabA.locator('.class-trigger').click();
    await expect(tabA.locator('.class-list .class-item').filter({ hasText: 'Signal' }).first())
        .toBeVisible({ timeout: 10000 });
    await expect(tabA.locator('.toast, .notification').filter({ hasText: NOTICE })).toHaveCount(0);
});

// (341) "Erstat elevlisten" i fane B, 347. gennemsyn. Den nye liste skifter
// elevsættet (Bob ud, Mie ind), så fane A skal sige det, før læreren retter
// noget dér. Ellers skrev første rettede celle i fane A den gamle liste
// tilbage: Bob kom igen, og Mie var væk.
test('en elevliste erstattet i fane B siges i fane A, og genindlæsningen viser den nye', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Elever');
    const names = await tabA.evaluate(() =>
        (window as any).appDebug.state.currentClass.data.map((r: any) => r.Navn));
    const newList = [...names.filter((n: string) => n !== 'Bob'), 'Mie'];

    const tabB = await context.newPage();
    await openSecondTab(tabB, '2a Elever');
    await tabB.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await tabB.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await tabB.getByRole('radio', { name: 'Erstat elevlisten i 2a Elever' }).check();
    await tabB.locator('textarea:visible').first().fill(['Navn', ...newList].join('\n'));
    await expect(tabB.locator('.replace-preview')).toContainText('Forsvinder: Bob');
    await tabB.getByRole('button', { name: 'Erstat elevlisten' }).click();
    await expect(tabB.locator('.toast.success').filter({ hasText: 'er erstattet' }).first()).toBeVisible();

    // Fane A siger det, uden at læreren har rørt noget, og har intet skrevet.
    const notice = tabA.locator('.toast, .notification').filter({ hasText: NOTICE }).first();
    await expect(notice).toBeVisible({ timeout: 10000 });
    const stored = () => tabA.evaluate(() =>
        JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0].content.data.map((r: any) => r.Navn));
    expect(await stored()).toEqual(newList);

    // Genindlæsningen viser den nye liste og skriver ikke den gamle tilbage.
    await notice.getByRole('button', { name: 'Genindlæs siden' }).click();
    await expect(tabA.locator('.class-trigger')).toContainText('2a Elever', { timeout: 30000 });
    await expect.poll(() => tabA.evaluate(() =>
        (window as any).appDebug?.state?.currentClass?.data?.map((r: any) => r.Navn)), { timeout: 10000 })
        .toEqual(newList);
    expect(await stored()).toEqual(newList);
});
