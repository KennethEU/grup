import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

test.describe.configure({ timeout: 120000 });

// 592. (Kenneths ja 25/12 2026): en låst gruppe uden emne får emnet fra Opdel,
// som de nye grupper. Før fik den det emne, der var færrest af. Et emne, den
// låste gruppe allerede har, bliver stående.
const CSV = 'Navn\tEmne\n' + Array.from({ length: 12 }, (_, i) =>
    `Elev ${i + 1}\t${['Klima', 'Energi', 'Migration'][i % 3]}`).join('\n');

for (const [title, own] of [['uden emne', null], ['med et andet emne', 'Energi']] as const) {
    test(`en låst gruppe ${title}`, async ({ page }) => {
        await createClass(page, 'Låst emne', CSV);
        await page.evaluate(() => {
            (window as any).appDebug.state.currentClass.rules = [{ type: 'aggregate', column: 'Emne' }];
        });
        await goToGroups(page);
        await generateGroups(page);
        // Lås Klima-gruppen, og giv først bagefter klassen emner.
        const name = await page.evaluate((topic) => {
            const st = (window as any).appDebug.state;
            const value = (m: any) => st.currentClass.data.find((s: any) => s._rowId === String(m?.id ?? m)).Emne;
            const group = st.storedStandardGroups.find((g: any) => g.members.every((m: any) => value(m) === 'Klima'));
            group.locked = true;
            group.topic = topic;
            st.currentClass.topics = ['Migration', 'Energi', 'Klima'];
            return group.name;
        }, own);
        await page.getByRole('button', { name: /^Dan grupper/ }).first().click();
        // Hver ny gruppe har sine elevers emne, og den låste har Klima eller sit eget.
        await expect.poll(() => page.evaluate((locked) => {
            const st = (window as any).appDebug.state;
            const value = (m: any) => st.currentClass.data.find((s: any) => s._rowId === String(m?.id ?? m)).Emne;
            return st.storedStandardGroups.map((g: any) => g.name === locked
                ? `låst: ${g.topic}` : (g.members.every((m: any) => value(m) === g.topic) ? 'ens' : 'forskellig')).sort();
        }, name), { timeout: 60000 }).toEqual(['ens', 'ens', `låst: ${own ?? 'Klima'}`]);
        await expect(page.locator('.group-card')).toHaveCount(3);
    });
}
