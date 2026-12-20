import { test, expect } from '@playwright/test';
import { gotoAppReady } from './helpers';

// 454. gennemsyn: samme elev (navn og nummer) på to kopierede Lectio-sider
// blev til to elever, og noten om ens navne bad læreren skrive et mellemnavn.
// Nu kommer eleven med én gang, og Lectio-mærket siger det.
test('samme elev på to Lectio-sider kommer med én gang, og mærket siger det', async ({ page }) => {
    await gotoAppReady(page);
    await page.evaluate(() => { (window as any).appDebug.state.navView = 'import'; });
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    const text = ['Emil Hansen, 2a 04 (2a)', 'Ida Lund, 2a 05 (2a)', 'Antal elever: 2', 'Tidspunkt: 8',
        'Emil Hansen, 2a 04 (2a)', 'Bo Berg, 2b 01 (2b)'].join('\n');
    await page.locator('textarea:visible').first().fill(text);
    await expect(page.locator('.lectio-badge')).toContainText('3 elever');
    await expect(page.locator('.lectio-badge')).toContainText('1 elev stod to gange med samme navn og nummer');
    await expect(page.locator('.paste-preview')).toContainText('3 elever');
    await expect(page.locator('.paste-preview')).not.toContainText('hedder Emil Hansen');
});
