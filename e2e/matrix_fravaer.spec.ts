import { test, expect, Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, setGroupSize, goToMatrix, clickGenerate, openRecipe, closeRecipe } from './helpers';

// Forslag 255 (Kenneth 8/12 2026): fravær må ikke give færre matrixgrupper.
// 28 elever i 7 stamgrupper på 4 giver 4 matrixgrupper på 7. Før gav én
// fraværende 3 grupper på 9 og rådet "dan dem fx igen med et andet antal
// grupper", hvilket er forkert på selve matrixdagen. Nu tæller de fraværende
// med i stamgruppens fulde størrelse, ad begge veje til fravær.

const CSV = 'Navn\n' + Array.from({ length: 28 }, (_, i) => `Elev ${i + 1}`).join('\n');
const matrixCards = (page: Page) => page.locator('#matrix-display .group-card:not(.group-list-leave-active)');

async function homeGroupsOfFour(page: Page) {
    await createClass(page, 'Matrix fravær', CSV);
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
}

// Navnet på første elev i første stamgruppe, og stamgruppens elev-id'er.
async function firstOfGroupOne(page: Page) {
    return page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const ids = s.storedStandardGroups[0].members.map(id);
        const row = s.currentClass.data.find((r: any) => String(r._rowId) === ids[0]);
        return { name: row.Navn as string, ids: ids as string[] };
    });
}

async function expectFourWithAbsenceNote(page: Page) {
    await goToMatrix(page);
    await clickGenerate(page);
    await expect(matrixCards(page)).toHaveCount(4, { timeout: 90000 });
    // Advarslerne står i opskriften (ligesom den gamle besked om "kun 3 elever").
    const dialog = await openRecipe(page);
    await expect(dialog.getByText(/Der er fravær i stamgruppen "Gruppe 1", så i dag får 1 matrixgruppe ingen fra "Gruppe 1"/)).toBeVisible();
    await expect(dialog.getByText('4 matrixgrupper', { exact: false }).first()).toBeVisible();
    await expect(dialog.getByText('dan dem fx igen med et andet antal grupper')).toHaveCount(0);
    await closeRecipe(page);
}

test('fravær med fluebenet i elevlisten giver stadig 4 matrixgrupper', async ({ page }) => {
    await homeGroupsOfFour(page);
    const { name } = await firstOfGroupOne(page);
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.getByRole('checkbox', { name: `${name} er til stede`, exact: true }).uncheck();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await expectFourWithAbsenceNote(page);
});

test('fravær med papirkurven: stamgruppen husker eleven, og efternøleren lander dér, hvor stamgruppen mangler', async ({ page }) => {
    await homeGroupsOfFour(page);
    const { name, ids } = await firstOfGroupOne(page);

    // Papirkurven uden mus (samme vej gennem excludeMember som et slip på kurven).
    await page.locator('.group-card li', { hasText: new RegExp(`^\\s*${name}\\b(?!\\d)`) }).first().click();
    await page.getByRole('button', { name: 'Meld fraværende' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.storedStandardGroups[0].members.length)).toBe(3);

    // Hukommelsen overlever en genindlæsning.
    await page.reload();
    await expect.poll(() => page.evaluate(() => (window as any).appDebug?.state?.storedStandardGroups?.[0]?.absentIds ?? null))
        .toEqual([ids[0]]);
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();

    await expectFourWithAbsenceNote(page);

    // Gør en ANDEN matrixgruppe (med en fra Gruppe 1) til den mindste: to af
    // dens elever, ikke fra Gruppe 1, meldes fraværende. Uden elevens
    // stamgruppe ville efternøleren lande i den mindste gruppe og give den to
    // fra Gruppe 1. Kilden vejer tungere end størrelsen (placement.js).
    const twoOthers = await page.evaluate((home) => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const g = s.storedMatrixGroups.find((x: any) => x.members.map(id).some((m: string) => home.includes(m)));
        const others = g.members.map(id).filter((m: string) => !home.includes(m)).slice(0, 2);
        return others.map((o: string) => s.currentClass.data.find((r: any) => String(r._rowId) === o).Navn);
    }, ids);
    for (const other of twoOthers) {
        await page.locator('#matrix-display .group-card li', { hasText: new RegExp(`^\\s*${other}(?!\\d)`) }).first().click();
        await page.getByRole('button', { name: 'Meld fraværende' }).click();
        await expect(page.locator('#matrix-display .group-card li', { hasText: new RegExp(`^\\s*${other}(?!\\d)`) })).toHaveCount(0);
    }
    await expect.poll(() => page.evaluate(() => (window as any).appDebug.state.storedMatrixGroups
        .map((g: any) => g.members.length).sort().join(','))).toBe('5,6,7,7');

    // Eleven kommer: efternøler-vinduet i matrix-visningen.
    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    await page.getByRole('checkbox', { name: `${name} fraværende`, exact: true }).check();
    await page.locator('.btn-confirm').click();

    // Hver matrixgruppe har nu præcis én fra Gruppe 1.
    await expect.poll(() => page.evaluate((home) => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        return s.storedMatrixGroups.map((g: any) => g.members.map(id).filter((x: string) => home.includes(x)).length).join(',');
    }, ids)).toBe('1,1,1,1');
});

// 391.: eleven i papirkurven kommer på matrixdagen, mens læreren står i
// matrixen. Vinduet sætter eleven tilbage i Gruppe 1, som husker hende, også
// når en anden gruppe er mindre, og i en matrixgruppe (Kenneths ja 15/12
// 2026: ét tryk, ingen tur forbi Stamgrupperne). Før landede hun i den
// mindste gruppe, og matrixgruppen fik to fra den og ingen fra Gruppe 1.
test('papirkurv-elev på matrixdagen: tilbage i sin egen stamgruppe, ikke den mindste', async ({ page }) => {
    await homeGroupsOfFour(page);
    const { name } = await firstOfGroupOne(page);
    const card = (n: string) => page.locator('.group-card li', { hasText: new RegExp(`^\\s*${n}\\b(?!\\d)`) }).first();
    await card(name).click();
    await page.getByRole('button', { name: 'Meld fraværende' }).click();
    // To fra Gruppe 2 i papirkurven: nu er Gruppe 2 den mindste.
    const twoFromGroupTwo = await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        return s.storedStandardGroups[1].members.slice(0, 2).map(id)
            .map((o: string) => s.currentClass.data.find((r: any) => String(r._rowId) === o).Navn);
    });
    for (const other of twoFromGroupTwo) {
        await card(other).click();
        await page.getByRole('button', { name: 'Meld fraværende' }).click();
        await expect(page.locator('.group-card li', { hasText: new RegExp(`^\\s*${other}\\b(?!\\d)`) })).toHaveCount(0);
    }

    await goToMatrix(page);
    await clickGenerate(page);
    await expect(matrixCards(page)).toHaveCount(4, { timeout: 90000 });
    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    await page.getByRole('checkbox', { name: `${name} fraværende`, exact: true }).check();
    await page.locator('.btn-confirm').click();
    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toContainText(`${name} → stamgruppe Gruppe 1`);
    // 515.: den anden linje siger, at det er matrixgruppen.
    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toContainText(new RegExp(`${name} → matrixgruppe Gruppe \\d`));
    await expect(page.getByText('ikke i sin stamgruppe')).toHaveCount(0);
    // Matrixen passer stadig til stamgrupperne: eleven kom i begge, og
    // matrixens aftryk fik hendes stamgruppe med.
    // (Nyhedsvinduets overskrift "… når stamgrupperne er ændret …" står skjult
    // på siden; derfor hele advarslens start.)
    await expect(page.getByText('Stamgrupperne er ændret, siden matrixen blev dannet')).toHaveCount(0);
    // Aftrykket kender nu elevens stamgruppe, så en senere flytning af hende
    // i Stamgrupperne giver advarslen (extendMatrixOrigins).
    expect(await page.evaluate((n) => {
        const s = (window as any).appDebug.state;
        const rid = String(s.currentClass.data.find((r: any) => r.Navn === n)._rowId);
        return JSON.parse(s.matrixSourceFingerprint).from.find(([id]: [string]) => id === rid)?.[1] ?? null;
    }, name)).toMatch(/^\["(Gruppe|Group) 1",/);
    await expect.poll(() => page.evaluate((n) => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const rid = String(s.currentClass.data.find((r: any) => r.Navn === n)._rowId);
        return s.storedStandardGroups.findIndex((g: any) => g.members.map(id).includes(rid));
    }, name)).toBe(0);
});

// 438.: syg, da stamgrupperne blev dannet, og mødt på matrixdagen. Beskeden
// siger, at vinduet også finder en stamgruppe (391.), og det gør det.
test('syg ved stamgrupperne, mødt på matrixdagen: beskeden nævner stamgruppen, og eleven kommer i begge', async ({ page }) => {
    await createClass(page, 'Matrix syg', CSV);
    await page.getByRole('checkbox', { name: 'Elev 1 er til stede', exact: true }).uncheck();
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    await goToMatrix(page);
    await clickGenerate(page);
    await expect(matrixCards(page)).toHaveCount(4, { timeout: 90000 });
    await page.locator('.nav-tab').filter({ hasText: 'Elevliste' }).click();
    await page.getByRole('checkbox', { name: 'Elev 1 er til stede', exact: true }).check();
    await page.locator('.nav-tab').filter({ hasText: 'Grupper' }).click();
    await expect(page.getByText('Elev 1 er mødt, men står ikke i nogen matrixgruppe')).toContainText(
        'finde den bedste stamgruppe og matrixgruppe til eleven');
    await page.locator('.gh-hint-action', { hasText: 'Tilføj efternøler' }).click();
    await page.locator('.btn-confirm').click();
    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toContainText('Elev 1 → stamgruppe Gruppe');
    expect(await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const rid = String(s.currentClass.data.find((r: any) => r.Navn === 'Elev 1')._rowId);
        const inSet = (gs: any[]) => gs.filter(g => g.members.map(id).includes(rid)).length;
        return [inSet(s.storedStandardGroups), inSet(s.storedMatrixGroups)];
    })).toEqual([1, 1]);
});

// 552.: stamgruppen, vinduet finder fra matrixen (391.), får de samme
// advarsler som stamgruppe-vejen. Elev 1 skal helst undgå én i hver
// stamgruppe, så en undgåelse må brydes. Før kom eleven i stamgruppen uden et
// ord; kun matrixgruppen blev tjekket.
test('efternøler fra matrixen: en brudt undgåelse i stamgruppen siges højt', async ({ page }) => {
    await createClass(page, 'Matrix undgå', CSV);
    await page.getByRole('checkbox', { name: 'Elev 1 er til stede', exact: true }).uncheck();
    await goToGroups(page);
    await setGroupSize(page, 4);
    await generateGroups(page);
    await goToMatrix(page);
    await clickGenerate(page);
    await expect(matrixCards(page)).toHaveCount(4, { timeout: 90000 });
    await page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(typeof m === 'object' ? m.id : m);
        const rid = String(s.currentClass.data.find((r: any) => r.Navn === 'Elev 1')._rowId);
        s.currentClass.separations = s.storedStandardGroups.map((g: any) =>
            ({ ids: [rid, id(g.members[0])], timestamp: 1 }));
    });
    await page.getByRole('button', { name: 'Tilføj efternøler' }).click();
    await page.getByRole('checkbox', { name: 'Elev 1 fraværende', exact: true }).check();
    await page.locator('.btn-confirm').click();
    await expect(page.locator('.toast').filter({ hasText: 'Tilføjet' })).toContainText('Elev 1 → stamgruppe Gruppe');
    await expect(page.locator('.toast').filter({ hasText: /i stamgruppe Gruppe \d+, selvom de helst skal undgå hinanden/ }))
        .toContainText('Byt manuelt i Stamgrupperne');
});
