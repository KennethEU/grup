import { test, expect } from '@playwright/test';
import { createClass, goToGroups, generateGroups } from './helpers';

// 470. gennemsyn: "Emil" alene passer på Emil Hansen og Emil Berg og står i
// "Hvem er hvem?". Før kunne navnet kun bindes til en af dem eller springes
// over. Nu kan det også blive en ny elev. Navnene er opdigtede.

test('Gendan: et tvetydigt navn kan tilføjes som ny elev', async ({ page }) => {
    await createClass(page, 'Gendan to Emil', 'Navn\nEmil Hansen\nEmil Berg\nAnna Krog\nBo Dahl');
    await goToGroups(page);
    await generateGroups(page);
    await page.locator('.action-pill, .pill-btn-sm').filter({ hasText: /^Gendan$/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Gendan grupper' })).toBeVisible();
    await page.locator('#rg-text').fill('Gruppe 1\nEmil\nAnna Krog\n\nGruppe 2\nBo Dahl\n');
    await page.getByRole('button', { name: 'Læs listen' }).click();
    const select = page.getByRole('combobox', { name: 'Hvilken elev er ”Emil”?' });
    await expect(select).toBeVisible();
    const restore = page.getByRole('button', { name: 'Gendan 2 grupper' });
    await expect(restore).toBeDisabled();
    await select.selectOption({ label: 'Ingen af dem: tilføj som ny elev' });
    await expect(restore).toBeEnabled();
    // 471.: Spring over og tilbage igen husker "Ingen af dem".
    const skip = page.getByRole('checkbox', { name: 'Spring navnet over' });
    await skip.check();
    await skip.uncheck();
    await expect(select).toHaveValue('tilføj ny');
    await expect(restore).toBeEnabled();
    await restore.click();
    await expect(page.locator('.group-card')).toHaveCount(2);
    const names = await page.evaluate(() => (window as any).appDebug.state.currentClass.data
        .map((r: any) => r.Navn));
    expect(names).toHaveLength(5);
    expect(names.filter((n: string) => n === 'Emil')).toHaveLength(1);
});
