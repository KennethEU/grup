import { test, expect } from '@playwright/test';
import { createClass, goToGroups, closeRecipe } from './helpers';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FORHÅNDSVISNINGEN I HISTORIK SER ENS UD (243. gennemsyn).
//
// Grupper-fanens stilark (GroupsTab.vue) er ikke scoped og bliver liggende,
// når læreren har været på Grupper. Dets regler for `.group-grid` og
// `.group-card` ramte også forhåndsvisningen (samme klassenavne): kortene
// mistede ramme og hjørner, men kun efter et besøg på Grupper. Nu står
// reglerne under `:where(.groups-tab-content)`.
//
// Forhåndsvisningen kan ikke trækkes i, men fik de globale regler for
// gruppekort (style.css): løft ved hover og "tag fat"-markøren. Og den
// kursive "(ikke i klassen)" fik `overflow: hidden`, som klippede
// slutparentesen af.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function seedSession(page) {
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate((filename) => {
        const e = { id: 's0', name: 'Mandag', date: new Date().toISOString(), type: 'STANDARD_ONLY', stats: { groupCount: 2, matrixCount: 0 } };
        localStorage.setItem('grupdk_session_s0', JSON.stringify({
            ...e, activeRules: [], matrixGroups: [],
            groups: [{ name: 'Gruppe 1', topic: 'Klima', members: ['Opdigtet Elev'] }, { name: 'Gruppe 2', members: ['Anden Elev'] }],
        }));
        localStorage.setItem('grupdk_history_' + filename, JSON.stringify([e]));
    }, file);
}

const cardStyle = (page) => page.evaluate(() => {
    const grid = getComputedStyle(document.querySelector('.preview-modal .group-grid')!);
    const card = getComputedStyle(document.querySelector('.preview-modal .group-card')!);
    return { gap: grid.columnGap, radius: card.borderTopLeftRadius, border: card.borderLeftStyle };
});

async function openPreview(page) {
    await page.locator('.nav-tab').filter({ hasText: 'Historik' }).click();
    await page.getByRole('button', { name: 'Forhåndsvis Mandag' }).click();
    await expect(page.locator('.preview-modal .group-card').first()).toBeVisible();
}

test('forhåndsvisningen ser ens ud før og efter et besøg på Grupper', async ({ page }) => {
    await createClass(page, 'Forhåndsvisning');
    await seedSession(page);

    await openPreview(page);
    const before = await cardStyle(page);
    expect(before).toEqual({ gap: '12px', radius: '8px', border: 'solid' });
    await page.keyboard.press('Escape');
    await expect(page.locator('.preview-modal')).toHaveCount(0);

    await goToGroups(page);
    await closeRecipe(page);
    await openPreview(page);
    expect(await cardStyle(page)).toEqual(before);
});

test('forhåndsvisningen lover ikke træk, og "(ikke i klassen)" klippes ikke', async ({ page }) => {
    await createClass(page, 'Forhåndsvisning');
    await seedSession(page);
    await openPreview(page);

    const li = page.locator('.preview-modal .group-card li').first();
    await li.hover();
    const hovered = await page.evaluate(() => {
        const card = getComputedStyle(document.querySelector('.preview-modal .group-card')!);
        const li = getComputedStyle(document.querySelector('.preview-modal .group-card li')!);
        return { transform: card.transform, cursor: li.cursor };
    });
    expect(hovered).toEqual({ transform: 'none', cursor: 'default' });

    // Eleverne findes ikke i klassen, så mærket står ved dem. Det må ikke
    // have overflow: hidden (det klipper den skrå slutparentes).
    const ghost = page.locator('.preview-modal .ghost-tag').first();
    await expect(ghost).toHaveText('(ikke i klassen)');
    expect(await ghost.evaluate(e => getComputedStyle(e).overflowX)).toBe('visible');
});
