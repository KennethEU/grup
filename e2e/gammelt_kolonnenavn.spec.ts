import { test, expect } from '@playwright/test';

/**
 * En klasse fra før importen fjernede usynlige tegn (581. gennemsyn).
 * Kolonnerne ser rigtige ud på skærmen, men "Erstat elevlisten" kendte dem
 * ikke. Navnene renses, når klassen åbnes, og gemmes med det samme. Vis-
 * kolonnen, reglen og cellerne skal følge med. Navnene er opdigtede.
 */
test('usynlige tegn i kolonnenavnene fjernes, når klassen åbnes, og alt følger med', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/');
    await page.evaluate(() => {
        localStorage.clear();
        const name = 'Na\u00ADvn', sex = 'Køn\u200B';
        localStorage.setItem('grupdk_classes', JSON.stringify([{
            filename: 'gammel.csv', name: 'Gammel', content: {
                // Vis-kolonnen er ikke den første: falder den ud, viser kortene "1".
                columns: ['Nr', name, sex], id_column: name,
                data: [
                    { _rowId: 'r1', Nr: '1', [name]: 'Asta Prøve', [sex]: 'Pige' },
                    { _rowId: 'r2', Nr: '2', [name]: 'Bo Test', [sex]: 'Dreng' },
                ],
                rules: [{ type: 'Fordel', column: sex, value: '' }],
            },
        }]));
        localStorage.setItem('grupdk_last_class', 'gammel.csv');
    });

    for (let round = 0; round < 2; round++) {   // og igen efter en genindlæsning
        await page.reload();
        await expect(page.locator('.class-trigger')).toContainText('Gammel');
        await expect.poll(() => page.evaluate(() => {
            const c = JSON.parse(localStorage.getItem('grupdk_classes') || '[]')[0]?.content;
            return { columns: c?.columns, id: c?.id_column, rule: c?.rules?.[0]?.column, row: c?.data?.[0] };
        })).toEqual({
            columns: ['Nr', 'Navn', 'Køn'], id: 'Navn', rule: 'Køn',
            row: { _rowId: 'r1', Nr: '1', Navn: 'Asta Prøve', Køn: 'Pige' },
        });
        expect(await page.evaluate(() => (window as any).appDebug.state.displayColumn)).toBe('Navn');
    }
    expect(errors).toEqual([]);
});
