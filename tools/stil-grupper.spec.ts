// Måler den beregnede stil for hvert element på Grupper-fanen i en række
// tilstande (gruppekort, hover på kort og elev, emnefelt med fokus fra mus og
// tastatur, emnevælger, låst kort, træk hen over et kort, matrix med mærker,
// bundlinjen, smal skærm, opskriftens vindue). Søster til
// stil-tilstande.spec.ts (elevlisten og Historik). Brugt til at flytte
// GroupsTabs html.grup-regler ind i GroupCard.vue (245. gennemsyn).
//
//   STIL_OUT=/en/mappe E2E_BASE_URL=http://localhost:5231 \
//     npx playwright test -c tools/stil.config.ts stil-grupper
//   node tools/compare-styles.mjs <før>/chromium <efter>/chromium <før-igen>/chromium
//
// Grupperne er tilfældige, så et korts højde og bredde kan skifte fra kørsel
// til kørsel. Kør derfor "før" to gange og giv den anden som tredje mappe.
import { test, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClass, goToGroups, generateGroups, setGroupSize, addTopics, goToMatrix, goToStandard, closeRecipe, openRecipe } from '../e2e/helpers';

const names = ['Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frank', 'Gitte', 'Hans', 'Ida', 'Jens', 'Karen', 'Lars'];
const CSV = 'Navn\tKøn\tKarakter\n' + names.map((n, i) => [n, i % 2 ? 'M' : 'K', String(4 + (i % 7))].join('\t')).join('\n');

async function snap(page: Page, dir: string, label: string, rootSel = '.content-view, .modal-overlay, dialog[open]') {
    const data = await page.evaluate((rootSel) => {
        // Grupperne er tilfældige: samme tekst i alle kort, så navnenes
        // bredde ikke skifter fra kørsel til kørsel. Kun CSS giver forskelle.
        const same: Record<string, string> = {
            '.member-name-text': 'Elev', '.badge-origin': 'Grp 1', '.tag-val': '5',
            '.group-average-item': 'Karakter 6,5',
        };
        for (const [sel, text] of Object.entries(same))
            document.querySelectorAll('.group-card ' + sel).forEach(e => { e.textContent = text; });
        const out: Record<string, string> = {};
        const roots = Array.from(document.querySelectorAll(rootSel));
        const key = (e: Element) => {
            const parts: string[] = [];
            let x: Element | null = e;
            while (x && x !== document.documentElement) {
                const p = x.parentElement;
                const i = p ? Array.from(p.children).indexOf(x) : 0;
                parts.unshift(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + ':' + i);
                x = p;
            }
            return parts.join('>');
        };
        const els = new Set<Element>();
        for (const r of roots) {
            els.add(r);
            r.querySelectorAll('*').forEach(e => els.add(e));
            let p = r.parentElement; while (p) { els.add(p); p = p.parentElement; }
        }
        for (const e of els) {
            for (const pseudo of [null, '::before', '::after', '::placeholder']) {
                if (pseudo === '::placeholder' && e.tagName !== 'INPUT') continue;
                const c = getComputedStyle(e, pseudo);
                let s = '';
                for (let i = 0; i < c.length; i++) { const n = c[i]; s += n + ':' + c.getPropertyValue(n) + ';'; }
                out[key(e) + (pseudo || '')] = s;
            }
        }
        out['__cards'] = 'count:' + document.querySelectorAll('.group-card').length + ';';
        return out;
    }, rootSel);
    writeFileSync(join(dir, label + '-stil.json'), JSON.stringify(data));
}

async function hoverSnap(page: Page, dir: string, label: string, sel: string) {
    const box = await page.locator(sel).first().boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.waitForTimeout(250);
    await snap(page, dir, label);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(150);
}

test('grupper', async ({ page, browserName }) => {
    test.setTimeout(300000);
    const dir = join(process.env.STIL_OUT!, browserName);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await createClass(page, 'Stilgrupper', CSV);
    await goToGroups(page);
    await setGroupSize(page, 3);
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    await page.mouse.move(2, 2);
    await page.waitForTimeout(600);
    let n = 0; const L = (s: string) => String(++n).padStart(2, '0') + '-' + s;

    await snap(page, dir, L('grupper'));
    await hoverSnap(page, dir, L('hover-kort'), '.group-card >> nth=1');
    await hoverSnap(page, dir, L('hover-elev'), '.group-card >> nth=1 >> li >> nth=0');
    await hoverSnap(page, dir, L('hover-emnefelt'), '.group-card >> nth=0 >> .group-topic-input');
    await hoverSnap(page, dir, L('hover-pille'), '.floating-action-bar .action-pill >> nth=0');

    // Emnefeltet: fokus med musen, så med tastaturet (:focus-visible)
    await page.locator('.group-card').nth(0).locator('.group-topic-input').click();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(200);
    await snap(page, dir, L('emnefelt-klik'));
    await page.keyboard.press('Escape');
    await page.locator('body').click({ position: { x: 2, y: 2 } }).catch(() => {});
    await page.keyboard.press('Shift');
    await page.locator('.group-card').nth(1).locator('.group-topic-input').focus();
    await page.waitForTimeout(200);
    await snap(page, dir, L('emnefelt-tastatur'));
    await page.locator('.group-card').nth(1).locator('.group-topic-input').evaluate((el: HTMLElement) => el.blur());

    // Låst kort
    await page.locator('.group-card').nth(2).locator('.lock-btn').click();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    await snap(page, dir, L('laast'));

    // Et træk hen over et kort: CSS'en reagerer på klassen
    await page.locator('.group-card').nth(3).evaluate(el => {
        el.classList.add('drag-over');
        el.querySelector('.group-members-list')?.classList.add('drag-over');
    });
    await page.waitForTimeout(150);
    await snap(page, dir, L('traek-over'));
    await page.locator('.group-card').nth(3).evaluate(el => {
        el.classList.remove('drag-over');
        el.querySelector('.group-members-list')?.classList.remove('drag-over');
    });

    // Tags slået til (aktiv pille)
    await page.locator('.floating-action-bar .action-pill').filter({ hasText: 'Tags' }).click();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    await snap(page, dir, L('tags'));

    // Smal skærm (media-reglen for bundlinjen)
    await page.setViewportSize({ width: 690, height: 800 });
    await page.waitForTimeout(400);
    await snap(page, dir, L('smal'));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(400);

    // Emner: kortene får en emnevælger (farve som inline style)
    await addTopics(page, ['Emne A', 'Emne B', 'Emne C', 'Emne D']);
    await openRecipe(page);
    await page.waitForTimeout(300);
    await snap(page, dir, L('opskrift'));
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    await page.mouse.move(2, 2);
    await page.waitForTimeout(600);
    await snap(page, dir, L('emner'));
    await hoverSnap(page, dir, L('hover-emnevaelger'), '.group-card >> nth=0 >> .topic-select');
    await page.keyboard.press('Shift');
    await page.locator('.group-card').nth(0).locator('.topic-select').focus();
    await page.waitForTimeout(200);
    await snap(page, dir, L('emnevaelger-tastatur'));
    await page.locator('.group-card').nth(0).locator('.topic-select').evaluate((el: HTMLElement) => el.blur());

    // Matrix: elevernes oprindelses-mærker
    await goToMatrix(page);
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    await page.mouse.move(2, 2);
    await page.waitForTimeout(600);
    await snap(page, dir, L('matrix'));
    if (browserName === 'chromium') {
        await page.emulateMedia({ forcedColors: 'active' });
        await page.waitForTimeout(200);
        await snap(page, dir, L('hoej-kontrast'));
        await page.emulateMedia({ forcedColors: 'none' });
    }

    // Advarslerne (HintsStack.vue), brugt til at flytte GroupsTabs sidste
    // html.grup-regler (251. gennemsyn). Over grupperne: den blå om en mødt
    // elev uden gruppe, med knappen "Tilføj efternøler". I opskriften: den
    // røde om elever, der skal undgå hinanden, men er flere end grupperne.
    await goToStandard(page);
    const elevliste = page.locator('.nav-tab').filter({ hasText: 'Elevliste' });
    const anna = () => page.locator('tr').filter({ hasText: 'Anna' }).locator('.cell-checkbox input').nth(1);
    await elevliste.click();
    await anna().uncheck();
    await goToGroups(page);
    await generateGroups(page);
    await closeRecipe(page).catch(() => {});
    await elevliste.click();
    await anna().check();
    await goToGroups(page);
    await page.locator('.gh-hint-action').first().waitFor();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    await snap(page, dir, L('advarsel'));
    await hoverSnap(page, dir, L('hover-advarselsknap'), '.gh-hint-action');
    await hoverSnap(page, dir, L('hover-advarselskryds'), '.gh-hint-dismiss');
    await page.keyboard.press('Shift');
    await page.locator('.gh-hint-action').first().focus();
    await page.waitForTimeout(200);
    await snap(page, dir, L('advarselsknap-tastatur'));
    await page.locator('.gh-hint-action').first().evaluate((el: HTMLElement) => el.blur());

    // Alle tolv skal undgå hinanden på fire grupper: altid en rød advarsel
    // i opskriften. Kortet fra "laast" låses op først, ellers står der også
    // en "Undgåelse brudt" for de elever, der tilfældigt sidder i det.
    while (await page.locator('.group-card.locked').count()) {
        await page.locator('.group-card.locked .lock-btn').first().click();
    }
    await elevliste.click();
    for (const name of names) {
        await page.locator('tr').filter({ hasText: name }).locator('.cell-checkbox input').first().check();
    }
    await page.locator('#create-agreement-btn').click();
    await page.locator('.agreement-menu').getByRole('menuitem', { name: /Undgå hinanden/ }).click();
    await page.locator('.avoid-modal-close').click();
    await goToGroups(page);
    const dialog = await openRecipe(page);
    await dialog.locator('.gh-hint--conflict').first().waitFor();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    // Kun vinduet: grupperne bag det er tilfældige.
    await snap(page, dir, L('opskrift-advarsel'), 'dialog[open]');
});
