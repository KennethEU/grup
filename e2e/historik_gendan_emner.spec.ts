import { test, expect, Page } from '@playwright/test';
import { addTopics, closeRecipe, createClassAndGoToGroups, generateGroups, gotoAppReady, openSaveSession } from './helpers';

// 425. gennemsyn, 15/12 2026: "Gendan" i Historik føjer sessionens emner til
// klassens emneliste, men gemte kun grupperne, ikke klassen. Listen lå kun i
// hukommelsen, til noget andet gemte klassen eller fanen blev lukket. Trykkede
// læreren så "Arbejd her i stedet" i en anden fane, gemte den første fane kun
// det, der ventede, og den anden hentede klassen uden emnerne: grupperne stod
// med emner, som opskriften ikke kendte.

const classTopics = (p: Page) => p.evaluate(() => (window as any).appDebug.state.currentClass?.topics);
const storedTopics = (p: Page) => p.evaluate(() =>
    JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content?.topics);

test('Gendan gemmer sessionens emner i klassen, også til en anden fane', async ({ context }) => {
    const a = await context.newPage();
    await createClassAndGoToGroups(a, 'Gendan emner');
    await addTopics(a, ['Alfa', 'Beta', 'Gamma']);
    await closeRecipe(a);
    await generateGroups(a);
    await openSaveSession(a);
    const dialog = a.locator('.modal-overlay');
    await dialog.locator('#gs-navn').fill('Mandag');
    await dialog.getByRole('button', { name: 'Gem session', exact: true }).click();
    await expect(a.locator('.toast.success', { hasText: 'Session "Mandag" gemt' })).toBeVisible();

    // Emnelisten tømmes (som efter "Ryd emner"), og det er gemt.
    await a.evaluate(() => {
        const st = (window as any).appDebug.state;
        st.currentClass.topics = [];
        const r = (window as any).appDebug.classStore.updateClass(st.currentClass.filename,
            JSON.parse(JSON.stringify(st.currentClass)));
        if (r.error) throw new Error(r.error);
    });
    await expect.poll(() => storedTopics(a)).toEqual([]);

    await a.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await a.getByRole('button', { name: 'Gendan Mandag', exact: true }).click();
    await a.locator('.modal-overlay').getByRole('button', { name: 'Gendan', exact: true }).click();
    await expect.poll(() => classTopics(a)).toEqual(['Alfa', 'Beta', 'Gamma']);
    // Gemt med det samme, ikke først når fanen lukkes.
    await expect.poll(() => storedTopics(a)).toEqual(['Alfa', 'Beta', 'Gamma']);

    // Fane B tager over og har emnerne.
    const b = await context.newPage();
    await gotoAppReady(b);
    await expect(b.locator('.class-trigger')).toContainText('Gendan emner', { timeout: 30000 });
    await b.getByRole('button', { name: 'Arbejd her i stedet' }).click();
    await expect(b.locator('.readonly-banner')).toHaveCount(0);
    await expect.poll(() => classTopics(b)).toEqual(['Alfa', 'Beta', 'Gamma']);
});
