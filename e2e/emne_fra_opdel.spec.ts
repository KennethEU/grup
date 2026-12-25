import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { createClass, goToGroups, generateGroups } from './helpers';

// Dannelsen kan tage tid, når alle tests kører samtidig. generateGroups venter
// op til 90 sekunder, så testens eget loft på 30 er for lavt.
test.describe.configure({ timeout: 120000 });

// 413. (Kenneths ja 15/12 2026): Opdel på Emne, og emnelisten hedder det
// samme som værdierne. Hver gruppe får sine elevers emne (før fik 4 af 6
// grupper et andet), og beskeden om "lige mange grupper pr. emne" tier.
// Den realistiske klasse har opdigtede navne.
const D = JSON.parse(readFileSync(resolve('testdata/realistisk_klasse.json'), 'utf8'));

test('emnet følger Opdel, og "går ikke lige op" tier', async ({ page }) => {
    const cols = D.columns as string[];
    const text = [cols.join('\t'), ...D.rows.map((r: any) => cols.map(c => r[c] ?? '').join('\t'))].join('\n');
    await createClass(page, 'Emner fra Opdel', text);
    await page.evaluate(() => {
        const c = (window as any).appDebug.state.currentClass;
        c.rules = [{ type: 'aggregate', column: 'Emne' }];
        c.topics = ['Klima', 'Energi', 'Migration', 'Demokrati'];
    });
    await goToGroups(page);
    await generateGroups(page);
    await expect.poll(() => page.evaluate(() => {
        const st = (window as any).appDebug.state;
        const cls = st.currentClass;
        const value = (m: any) => cls.data.find((s: any) => s._rowId === String(m?.id ?? m))?.Emne;
        return st.storedStandardGroups.every((g: any) => {
            const vals = [...new Set(g.members.map(value))];
            return vals.length !== 1 || vals[0] === '' || vals[0] === g.topic;
        });
    })).toBe(true);
    await expect(page.locator('body')).not.toContainText('går ikke lige op med 4 emner');
});
