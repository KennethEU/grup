import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

// 266. gennemsyn: en navnekolonne kopieret fra Excel med "Efternavn, Fornavn"
// blev delt i to kolonner (Navn "Hansen" og Info 1 "Anne"). Nu bliver den én
// navnekolonne, både i udsnittet og i klassen. Reglen bor i csv.js
// (isSurnameFirstList); de mange grænsetilfælde er testet i utils.test.js.

const NAMES = [
    'Hansen, Anne', 'Jensen, Bo', 'Berg, Carl', 'Dahl, Dea',
    'Holm, Emil', 'Krag, Frida', 'Lund, Gry', 'Due Hansen, Anne Sofie',
];

test('en kolonne med "Efternavn, Fornavn" bliver én navnekolonne', async ({ page }) => {
    await createClass(page, 'Efternavn først', NAMES.join('\n'));

    const headers = page.locator('thead th').filter({ hasText: /\S/ });
    await expect(headers.filter({ hasText: 'Navn' })).toHaveCount(1);
    await expect(page.locator('thead th').filter({ hasText: 'Info 1' })).toHaveCount(0);
    for (const name of NAMES) {
        await expect(page.locator('tbody').getByText(name, { exact: true })).toBeVisible();
    }
});
