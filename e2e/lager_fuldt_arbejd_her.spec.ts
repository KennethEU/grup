import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { createClass, closeRecipe, generateGroups, goToGroups, gotoAppReady } from './helpers';

// (636. gennemsyn) Lageret er fuldt i fane A, så en rettelse kun står på
// skærmen. Trykkede læreren så "Arbejd her i stedet" i fane B, gav fane A
// klassen fra sig alligevel, og rettelsen var væk. Gjorde læreren plads
// bagefter, sagde fane A endda grønt, at det var "gemt nu".

const CSV = 'Navn\nAnna\nBo\nCarl\nDitte\nErik\nFrida\nGeorg\nHanne\n';

/** Fast kvote på det, der står nu (som i lager_fuldt_to_faner.spec.ts). */
async function fixQuota(page: Page) {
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
                const after = size() - (old === null ? 0 : key.length + old.length) + key.length + String(value).length;
                if (after > limit) throw new DOMException('Kvoten er fuld (e2e)', 'QuotaExceededError');
            }
            return original.call(this, key, value);
        };
    });
}

const banner = (p: Page) => p.locator('.readonly-banner');
const savedNow = (p: Page) => p.locator('.toast.success', { hasText: 'gemt nu' });
const LONG = 'Anna med et meget langt navn, som der ikke er plads til';

const stored = (p: Page) => p.evaluate(() => {
    const cls = JSON.parse(localStorage.getItem('grupdk_classes') || '[]').find((c: any) => c.name === 'Fuld q');
    const groups = JSON.parse(localStorage.getItem(`grupdk_groups_${cls.filename}`) || 'null');
    return { first: cls.content.data[0].Navn, groups: (groups?.standard || []).length };
});

/** To klasser. Begge faner viser "Fuld q"; fane A har den. */
async function twoTabs(context: BrowserContext) {
    const a = await context.newPage();
    await createClass(a, 'Fuld p', CSV);
    await a.evaluate((csv) => (window as any).appDebug.classStore.createClass('Fuld q', csv, true), CSV);
    await a.reload();
    await a.locator('.class-trigger').click();
    await a.locator('.class-list').first().getByRole('button', { name: 'Fuld q', exact: true }).click();
    await expect(a.locator('.class-trigger')).toContainText('Fuld q');
    const b = await context.newPage();
    await gotoAppReady(b);
    await expect(b.locator('.class-trigger')).toContainText('Fuld q', { timeout: 30000 });
    await expect(banner(b)).toBeVisible();
    await fixQuota(a);
    await fixQuota(b);
    await a.bringToFront();
    return { a, b };
}

async function editFirst(p: Page, text: string) {
    await p.locator('tbody tr').first().locator('td.cell-data').first().click();
    await p.keyboard.press('ControlOrMeta+a');
    await p.keyboard.type(text);
    await p.keyboard.press('Tab');
}

async function deleteOther(p: Page) {
    await p.bringToFront();
    await p.locator('.class-trigger').click();
    const row = p.locator('.class-list .class-item').filter({ hasText: 'Fuld p' }).first();
    await row.hover();
    await row.locator('.delete-btn').click();
    await p.getByRole('dialog').getByRole('button', { name: 'Slet', exact: true }).click();
    await expect.poll(() => p.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').length)).toBe(1);
}

for (const kind of ['en rettet celle', 'nye grupper']) {
    test(`${kind}, der ikke kunne gemmes: fanen beholder klassen, til der er plads`, async ({ context }) => {
        const { a, b } = await twoTabs(context);
        if (kind === 'nye grupper') {
            await goToGroups(a);
            await generateGroups(a);
            await expect(a.locator('.toast.error', { hasText: 'kunne ikke gemmes' })).toBeVisible();
        } else {
            await editFirst(a, LONG);
            await expect(a.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
        }

        await b.bringToFront();
        await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
        await expect(b.locator('.toast.error', { hasText: 'Den anden fane har ændringer i "Fuld q"' })).toBeVisible();
        // Heller ikke efter det sekund, hvor låsen ellers tages med magt.
        await b.waitForTimeout(1500);
        await expect(banner(b)).toBeVisible();
        await expect(banner(a)).toHaveCount(0);

        // Der gøres plads: fane A gemmer, og så kan fane B få klassen.
        await deleteOther(b);
        await expect(savedNow(a)).toBeVisible();
        const now = await stored(a);
        if (kind === 'nye grupper') expect(now.groups).toBeGreaterThan(1);
        else expect(now.first).toBe(LONG);
        await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
        await expect(banner(b)).toHaveCount(0);
        await expect(banner(a)).toBeVisible();
        // Beskeden passer ikke mere: fane B har klassen med ændringen i.
        await expect(b.locator('.toast.error', { hasText: 'Den anden fane har ændringer i "Fuld q"' })).toHaveCount(0);
        if (kind === 'en rettet celle') await expect(b.locator('tbody tr').first()).toContainText(LONG);
    });
}

test('En ny rettelse, der tager den gamle tilbage, spærrer ikke for den anden fane', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await editFirst(a, LONG);
    await expect(a.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await editFirst(a, 'Anna');
    await b.bringToFront();
    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(banner(b)).toHaveCount(0);
    await expect(banner(a)).toBeVisible();
});

test('Tages klassen med magt fra en fane, der hænger, siger den ikke "gemt nu" om det tabte', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await goToGroups(a);
    await generateGroups(a);
    await expect(a.locator('.toast.error', { hasText: 'kunne ikke gemmes' })).toBeVisible();

    await b.bringToFront();
    const hang = a.evaluate(() => { const t = Date.now(); while (Date.now() - t < 3500); });
    await b.waitForTimeout(200);
    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(banner(b)).toHaveCount(0);
    await hang;
    await expect(banner(a)).toBeVisible();

    await deleteOther(b);
    await a.waitForTimeout(1500);
    await expect(savedNow(a)).toHaveCount(0);
    await expect(a.locator('.toast.error', { hasText: 'kunne ikke gemmes' })).toBeVisible();
    expect((await stored(a)).groups).toBe(0);
});

test('Lukkes fanen med ændringen, får den anden fane klassen, og beskeden går væk', async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await editFirst(a, LONG);
    await expect(a.locator('.toast.error', { hasText: 'det seneste kunne ikke gemmes' })).toBeVisible();
    await b.bringToFront();
    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    const refusal = b.locator('.toast.error', { hasText: 'Den anden fane har ændringer i "Fuld q"' });
    await expect(refusal).toBeVisible();
    await a.close();
    await expect(banner(b)).toHaveCount(0);
    await expect(refusal).toHaveCount(0);
});
