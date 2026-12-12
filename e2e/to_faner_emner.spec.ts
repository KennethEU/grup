import { test, expect, Page } from '@playwright/test';
import { createClass, gotoAppReady, goToGroups, goToMatrix, generateGroups, addTopics, withoutTabLock } from './helpers';

// Uden fanelåsen: testene her dækker værnene for en browser uden
// `navigator.locks`. Med låsen kan fane B kun se klassen (en_fane_ad_gangen.spec.ts).
test.beforeEach(async ({ context }) => { await withoutTabLock(context); });

/**
 * Emner i to faner (296. gennemsyn, 9/12 2026).
 *
 * Emnekortet (`grupdk_topics_<fil>`) er det, næsten alt læser emnerne fra:
 * Vis for klassen, eksporten, en genindlæsning. Men gruppekortene og en ny
 * dannelse læser gruppernes egen kopi (`g.topic`) i hukommelsen.
 *
 * Før: rettede læreren emnet på en gruppe i fane A, fik fane B kun cachen
 * nulstillet. B's kort viste stadig det gamle emne, og en ny dannelse i B
 * sendte det gamle emne med for en låst gruppe og skrev A's valg væk i
 * lageret uden en lyd.
 *
 * Nu henter B emnerne fra kortet ind i grupperne, men kun når B viser de
 * samme grupper som lageret. Har A dannet NYE grupper, hører emnerne til
 * dem ("Group 1" genbruges), og så venter de på "Hent de nye grupper".
 *
 * BEMÆRK: begge sider skal ligge i SAMME browser-kontekst (samme lager).
 */

const cards = (p: Page) => p.locator('.group-card:not(.group-list-leave-active)');

async function filenameOf(p: Page): Promise<string> {
    return p.evaluate(() => (window as any).appDebug.state.currentClass.filename);
}

async function storedTopic(p: Page, filename: string, groupName: string, prefix = 'S_') {
    return p.evaluate(([f, g, pre]) => {
        const map = JSON.parse(localStorage.getItem('grupdk_topics_' + f) || '{}');
        return map[pre + g] ?? null;
    }, [filename, groupName, prefix]);
}

// Grupper-fanen og matrix-runden (efter en genindlæsning eller i en ny fane).
async function openMatrix(p: Page) {
    await goToGroups(p);
    const inMatrix = await p.evaluate(() => (window as any).appDebug.state.activeView === 'matrix');
    if (!inMatrix) await goToMatrix(p);
    await expect(cards(p).first()).toBeVisible();
}

// Dan grupper og vent på, at den NYE kørsel er landet. generateGroups() venter
// kun på et synligt kort, og kortene står der allerede fra forrige kørsel.
async function generateAgain(p: Page) {
    await p.evaluate(() => { (window as any).__beforeRun = (window as any).appDebug.state.storedStandardGroups; });
    await generateGroups(p);
    await expect.poll(() => p.evaluate(() =>
        (window as any).appDebug.state.storedStandardGroups !== (window as any).__beforeRun
        && !(window as any).appDebug.state.isGenerating), { timeout: 90000 }).toBe(true);
}

test('et emne rettet i den ene fane står på kortet i den anden, og en ny dannelse dér skriver det ikke væk', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Emner To Faner');
    await goToGroups(tabA);
    await addTopics(tabA, ['Klima', 'Krig']);
    await generateGroups(tabA);

    // Første gruppe låses i A, før B åbnes. Så har B låsen fra start, og der
    // er ingen "ændret i en anden fane" at forstyrre billedet.
    const firstA = cards(tabA).first();
    await firstA.locator('.lock-btn').click();
    await expect(firstA).toHaveAttribute('data-locked', 'true');
    const filename = await filenameOf(tabA);
    const groupName: string = await tabA.evaluate(
        () => (window as any).appDebug.state.storedStandardGroups[0].name);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Emner To Faner', { timeout: 30000 });
    await goToGroups(tabB);
    const firstB = cards(tabB).first();
    await expect(firstB).toHaveAttribute('data-locked', 'true');

    // A vælger det ANDET emne til den låste gruppe.
    await tabA.bringToFront();
    const selectA = firstA.locator('select.topic-select');
    const before = await selectA.inputValue();
    const other = before === 'Klima' ? 'Krig' : 'Klima';
    await selectA.selectOption(other);
    await expect.poll(() => storedTopic(tabA, filename, groupName)).toBe(other);

    // B's kort viser det nye emne, og der kom ingen besked om nye grupper.
    await tabB.bringToFront();
    await expect(firstB.locator('select.topic-select')).toHaveValue(other, { timeout: 10000 });
    await expect(tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' })).toHaveCount(0);

    // En ny dannelse i B beholder den låste gruppes emne fra A.
    await generateAgain(tabB);
    await expect(firstB).toHaveAttribute('data-locked', 'true');
    await expect.poll(() => storedTopic(tabB, filename, groupName)).toBe(other);
    await expect(firstB.locator('select.topic-select')).toHaveValue(other);
});

test('nye grupper i den ene fane giver ikke den andens gamle grupper nye emner', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Emner Nye Grupper');
    await goToGroups(tabA);
    await addTopics(tabA, ['Klima', 'Krig']);
    await generateGroups(tabA);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Emner Nye Grupper', { timeout: 30000 });
    await goToGroups(tabB);
    await expect(cards(tabB).first()).toBeVisible();
    const topicsB = () => tabB.evaluate(() => (window as any).appDebug.state.storedStandardGroups
        .map((g: any) => [g.members.join(','), g.topic]));

    // Motoren fordeler emnerne fast efter gruppernes nummer og størrelse, så
    // en ny dannelse giver "Group 1" det samme emne igen. Derfor vælger A
    // først det andet emne med hånden. B får det (samme grupper).
    await tabA.bringToFront();
    const selectA = cards(tabA).first().locator('select.topic-select');
    const auto = await selectA.inputValue();
    const other = auto === 'Klima' ? 'Krig' : 'Klima';
    await selectA.selectOption(other);
    await tabB.bringToFront();
    await expect(cards(tabB).first().locator('select.topic-select')).toHaveValue(other, { timeout: 10000 });
    const beforeB = await topicsB();

    // A danner nye grupper. Emnekortet skrives FØR grupperne.
    await tabA.bringToFront();
    await generateAgain(tabA);
    const afterA = await tabA.evaluate(() => (window as any).appDebug.state.storedStandardGroups
        .map((g: any) => [g.members.join(','), g.topic]));
    // Testen er kun noget værd, når "Group 1" har fået et andet emne i
    // lageret end det, B viser, og eleverne står anderledes.
    expect(afterA[0][1]).not.toEqual(beforeB[0][1]);
    expect(afterA.map((x: any) => x[0])).not.toEqual(beforeB.map((x: any) => x[0]));

    // B siger det og viser stadig sine egne grupper med deres egne emner.
    await tabB.bringToFront();
    const toast = tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' });
    await expect(toast).toBeVisible({ timeout: 10000 });
    // Emnerne hentes først efter en kort pause (_adoptForeignTopics), og en
    // fane i baggrunden kan holde en timer tilbage i op til et sekund. Vent
    // længere end det, før vi slår fast, at intet er sket.
    await tabB.waitForTimeout(1500);
    expect(await topicsB()).toEqual(beforeB);

    // Efter "Hent" står A's grupper med A's emner.
    await toast.getByRole('button', { name: 'Hent de nye grupper' }).click();
    const expected = await tabA.evaluate(() => (window as any).appDebug.state.storedStandardGroups
        .map((g: any) => [g.members.join(','), g.topic]));
    await expect.poll(topicsB).toEqual(expected);
});

// Matrixens emner (M_) går samme vej (297. gennemsyn, 9/12 2026). En ny
// matrix-dannelse giver de låste matrixgrupper `g.topic || getTopic(…)`
// (engineRun.js), så gruppens egen kopi vinder over lageret. Uden hentningen
// i B skrev B's gamle emne A's nye væk.
test('matrix: et emne rettet på et låst matrixkort i den ene fane overlever en ny matrix i den anden', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Matrix To Faner');
    await goToGroups(tabA);
    await generateGroups(tabA);
    await goToMatrix(tabA);
    await generateGroups(tabA);
    const filename = await filenameOf(tabA);
    const groupName: string = await tabA.evaluate(
        () => (window as any).appDebug.state.storedMatrixGroups[0].name);

    // Et matrixkort får kun et emnefelt, når det HAR et emne (fx fra en hentet
    // session). Det lægges i lageret, og A genindlæses.
    await tabA.evaluate(([f, g]) => {
        const key = 'grupdk_topics_' + f;
        const map = JSON.parse(localStorage.getItem(key) || '{}');
        map['M_' + g] = 'Klima';
        localStorage.setItem(key, JSON.stringify(map));
    }, [filename, groupName]);
    await tabA.reload();
    await tabA.waitForFunction(() => (window as any).appDebug?.classStore !== undefined);
    await openMatrix(tabA);
    const firstA = cards(tabA).first();
    await expect(firstA.locator('input.group-topic-input')).toHaveValue('Klima');
    await firstA.locator('.lock-btn').click();
    await expect(firstA).toHaveAttribute('data-locked', 'true');

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Matrix To Faner', { timeout: 30000 });
    await openMatrix(tabB);
    const firstB = cards(tabB).first();
    await expect(firstB).toHaveAttribute('data-locked', 'true');
    await expect(firstB.locator('input.group-topic-input')).toHaveValue('Klima');

    // A retter emnet på det låste matrixkort.
    await tabA.bringToFront();
    const inputA = firstA.locator('input.group-topic-input');
    await inputA.fill('Energi');
    await inputA.blur();
    await expect.poll(() => storedTopic(tabA, filename, groupName, 'M_')).toBe('Energi');

    // B's kort følger med, uden en besked om nye grupper.
    await tabB.bringToFront();
    await expect(firstB.locator('input.group-topic-input')).toHaveValue('Energi', { timeout: 10000 });
    await expect(tabB.locator('.toast').filter({ hasText: 'ændret i en anden fane' })).toHaveCount(0);

    // En ny matrix i B beholder A's emne på den låste gruppe.
    await tabB.evaluate(() => { (window as any).__beforeRun = (window as any).appDebug.state.storedMatrixGroups; });
    await generateGroups(tabB);
    await expect.poll(() => tabB.evaluate(() =>
        (window as any).appDebug.state.storedMatrixGroups !== (window as any).__beforeRun
        && !(window as any).appDebug.state.isGenerating), { timeout: 90000 }).toBe(true);
    await expect(firstB).toHaveAttribute('data-locked', 'true');
    await expect.poll(() => storedTopic(tabB, filename, groupName, 'M_')).toBe('Energi');
    await expect(firstB.locator('input.group-topic-input')).toHaveValue('Energi');
});

test('to faner i samme emnefelt: feltet, læreren skriver i, springer ikke', async ({ context }) => {
    const tabA = await context.newPage();
    await createClass(tabA, '2a Samme Felt');
    await goToGroups(tabA);
    await generateGroups(tabA);
    const filename = await filenameOf(tabA);
    const groupName: string = await tabA.evaluate(
        () => (window as any).appDebug.state.storedStandardGroups[0].name);

    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText('2a Samme Felt', { timeout: 30000 });
    await goToGroups(tabB);
    const inputB = cards(tabB).first().locator('input.group-topic-input');
    await inputB.click();
    await inputB.pressSequentially('Velfærd');

    // A skriver i samme gruppes felt, mens B står i sit.
    await tabA.bringToFront();
    const inputA = cards(tabA).first().locator('input.group-topic-input');
    await inputA.fill('Demokrati');
    await inputA.blur();
    await expect.poll(() => storedTopic(tabA, filename, groupName)).toBe('Demokrati');

    // B's felt har stadig lærerens tekst. Den sidst gemte vinder i lageret.
    await tabB.bringToFront();
    await tabB.waitForTimeout(300);
    await expect(inputB).toHaveValue('Velfærd');
    await inputB.pressSequentially(' i dag');
    await inputB.blur();
    await expect.poll(() => storedTopic(tabB, filename, groupName)).toBe('Velfærd i dag');
    await expect(inputB).toHaveValue('Velfærd i dag');

    // Og A's kort følger med, nu hvor det ikke er i brug.
    await tabA.bringToFront();
    await expect(inputA).toHaveValue('Velfærd i dag', { timeout: 10000 });
});
