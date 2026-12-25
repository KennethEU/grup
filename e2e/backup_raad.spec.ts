import { test, expect, Page } from '@playwright/test';
import { createClass, closeRecipe } from './helpers';

// 583. gennemsyn: rådene i kvitteringen efter en gendannelse.
//
// 1. Slap pladsen op, stod der altid "gendan igen med Overskriv mine". Havde
//    læreren valgt "Importér som kopi" for at beholde sin egen klasse, ville
//    rådet skrive netop den klasse væk.
// 2. En klasse i filen, der slet ikke kunne læses, gav en GRØN kvittering med
//    "1 ugyldige indgange ignoreret" og intet navn.

const CSV = 'Navn\nAsta\nBo\nCarl\nDitte\n';

async function uploadBackup(page: Page, classes: unknown[]) {
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Importér', exact: true }).click();
    await page.getByRole('button', { name: 'Upload fil eller gendan backup' }).click();
    await page.setInputFiles('input[type=file]', {
        name: 'grupdk_backup_2026-12-23.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(classes)),
    });
    await page.getByRole('button', { name: /Importér Filer/i }).click();
}

const rows = ['Asta', 'Bo'].map((Navn, i) => ({ Navn, _rowId: `b${i}` }));

test('Importér som kopi med fuldt lager: rådet skriver ikke lærerens egen klasse væk', async ({ page }) => {
    await createClass(page, 'Raad', CSV);
    await closeRecipe(page);
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);

    // Fyld browserens rigtige kvote, så klassen kan være der, men ikke den
    // store gemte session.
    await page.evaluate(() => {
        let lo = 0, hi = 6_000_000;
        while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            try { localStorage.setItem('e2e_fyld', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; }
        }
        localStorage.setItem('e2e_fyld', 'x'.repeat(lo - 20_000));
    });
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    const group = { name: 'Group 1', topic: '', members: ['b0', 'b1'] };
    await uploadBackup(page, [
        // En hel klasse først: den skal også nævnes, ellers kom den ind to gange.
        { filename: 'hel.csv', name: 'Hel klasse', data: rows, columns: ['Navn'], id_column: 'Navn' }, {
        filename: file, name: 'Raad', data: rows, columns: ['Navn'], id_column: 'Navn',
        groups: { standard: [group], matrix: null }, groupTopics: {},
        history: [{ id: 's1', name: 'Uge 1', date: new Date().toISOString(), type: 'STANDARD' }],
        sessions: { s1: { id: 's1', name: 'Uge 1', groups: [group], fyld: 'y'.repeat(60_000) } },
    }]);
    await page.getByRole('button', { name: 'Importér som kopi' }).click();

    const receipt = page.locator('.toast.error', { hasText: 'lagerplads er fuld' });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt).toContainText('kom den gemte session ikke med');
    await expect(receipt).toContainText('Slet så "Hel klasse" og "Raad (gendannet)", og gendan filen igen med Importér som kopi');
    await expect(receipt).not.toContainText('Overskriv mine');
    // Lærerens egen klasse står urørt med sine fire elever.
    const own = await page.evaluate((f) => JSON.parse(localStorage.getItem('grupdk_classes') || '[]')
        .find((c: any) => c.filename === f)?.content.data.map((r: any) => r.Navn), file);
    expect(own).toEqual(['Asta', 'Bo', 'Carl', 'Ditte']);
});

// 585. gennemsyn: kom en klasse slet ikke ind, stod der kun "Frigør plads … og
// prøv igen". Med "Importér som kopi" kom de andre klasser så ind to gange.
test('Importér som kopi, hvor en klasse slet ikke kom ind: ét råd, og de skrevne nævnes', async ({ page }) => {
    await createClass(page, 'Raad fire', CSV);
    await closeRecipe(page);
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate(() => {
        let lo = 0, hi = 6_000_000;
        while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            try { localStorage.setItem('e2e_fyld', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; }
        }
        localStorage.setItem('e2e_fyld', 'x'.repeat(lo - 20_000));
    });
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
    await uploadBackup(page, [
        { filename: file, name: 'Raad fire', data: rows, columns: ['Navn'], id_column: 'Navn' },
        { filename: 'stor.csv', name: 'Stor klasse', data: [{ Navn: 'z'.repeat(60_000), _rowId: 'c1' }], columns: ['Navn'], id_column: 'Navn' },
    ]);
    await page.getByRole('button', { name: 'Importér som kopi' }).click();

    const receipt = page.locator('.toast.error', { hasText: 'kunne IKKE gendannes: Stor klasse' });
    await expect(receipt).toBeVisible({ timeout: 15000 });
    await expect(receipt).toContainText('Slet så "Raad fire (gendannet)", og gendan filen igen med Importér som kopi');
    await expect(receipt).not.toContainText('og prøv igen');
    expect(((await receipt.innerText()).match(/lagerplads er fuld/g) || []).length).toBe(1);
});

test('En klasse, der ikke kan læses, nævnes ved navn, og kvitteringen er ikke grøn', async ({ page }) => {
    await createClass(page, 'Raad to', CSV);
    await closeRecipe(page);
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

    await uploadBackup(page, [
        { filename: 'hel.csv', name: 'Hel klasse', data: rows, columns: ['Navn'], id_column: 'Navn' },
        { filename: 'halv.csv', name: 'Halv klasse', data: 'ødelagt' },
    ]);

    const receipt = page.locator('.toast.error', { hasText: '1 klasse gendannet' });
    await expect(receipt).toContainText('1 klasse i filen kunne ikke læses og er IKKE gendannet: Halv klasse. Behold backup-filen.');
    await expect(page.locator('.toast.success')).toHaveCount(0);
});

test('Kan ingen af klasserne læses, siger beskeden også hvilke', async ({ page }) => {
    await createClass(page, 'Raad tre', CSV);
    await closeRecipe(page);
    await uploadBackup(page, [{ filename: 'halv.csv', name: 'Halv klasse', data: 'ødelagt' }]);
    await expect(page.locator('.toast.error', { hasText: 'intet at gendanne' }))
        .toContainText('IKKE gendannet: Halv klasse.');
});

// 610. gennemsyn: med ti klasser, der hver manglede sessioner, stod rådet
// under ti sætninger. Beskeden er 9em høj og ruller, så rådet kunne ikke ses,
// og på en Mac er der ingen rullebjælke.
for (const choice of ['Overskriv mine', 'Importér som kopi']) {
    test(`Ti klasser mangler sessioner, ${choice}: rådet kan læses uden at rulle`, async ({ page }) => {
        await createClass(page, 'Raad ti', CSV);
        await closeRecipe(page);
        const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
        await page.evaluate(() => {
            let lo = 0, hi = 6_000_000;
            while (hi - lo > 1) {
                const mid = Math.floor((lo + hi) / 2);
                try { localStorage.setItem('e2e_fyld', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; }
            }
            localStorage.setItem('e2e_fyld', 'x'.repeat(lo - 300_000));
        });
        await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));

        const group = { name: 'Group 1', topic: '', members: ['b0', 'b1'] };
        const now = Date.now();
        await uploadBackup(page, Array.from({ length: 10 }, (_, k) => {
            const ids = Array.from({ length: 12 }, (_, i) => `s${k}_${i}`);
            return {
                filename: k === 0 ? file : `raad_${k}.csv`, name: k === 0 ? 'Raad ti' : `${k}.b samfundsfag`,
                data: rows, columns: ['Navn'], id_column: 'Navn',
                groups: { standard: [group], matrix: null }, groupTopics: {},
                history: ids.map((id, i) => ({ id, name: `Modul ${i + 1}`, type: 'STANDARD',
                    date: new Date(now - (12 - i) * 3_600_000).toISOString() })),
                sessions: Object.fromEntries(ids.map(id => [id, { id, groups: [group], fyld: 'y'.repeat(10_000) }])),
            };
        }));
        await page.getByRole('button', { name: choice }).click();

        const message = page.locator('.toast.error .toast-message', { hasText: 'lagerplads er fuld' });
        await expect(message).toBeVisible({ timeout: 15000 });
        const seen = await message.evaluate((el, choice) => {
            const text = el.firstChild as Text;
            const phrase = choice === 'Overskriv mine' ? 'gendan igen med Overskriv mine' : 'gendan filen igen med Importér som kopi';
            const range = document.createRange();
            range.setStart(text, text.data.indexOf(phrase));
            range.setEnd(text, text.data.indexOf(phrase) + phrase.length);
            return { bottom: range.getBoundingClientRect().bottom, edge: el.getBoundingClientRect().bottom,
                full: el.scrollHeight, shown: el.clientHeight };
        }, choice);
        expect(seen.bottom).toBeLessThanOrEqual(seen.edge + 1);
        // Hver klasse står der stadig med sit eget tal.
        for (let k = 1; k < 10; k++) await expect(message).toContainText(`${k}.b samfundsfag`);
        if (choice === 'Importér som kopi') await expect(message).toContainText('"Raad ti (gendannet)"');
    });
}

test('Fem klasser kom slet ikke ind: rådet kan læses uden at rulle, og alle fem nævnes', async ({ page }) => {
    await createClass(page, 'Raad fem', CSV);
    await closeRecipe(page);
    const file = await page.evaluate(() => (window as any).appDebug.state.currentClass.filename);
    await page.evaluate(() => {
        let lo = 0, hi = 6_000_000;
        while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            try { localStorage.setItem('e2e_fyld', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; }
        }
        localStorage.setItem('e2e_fyld', 'x'.repeat(lo - 20_000));
    });
    await page.locator('.toast').evaluateAll(els => els.forEach(e => e.remove()));
    await uploadBackup(page, [
        { filename: file, name: 'Raad fem', data: rows, columns: ['Navn'], id_column: 'Navn' },
        ...Array.from({ length: 5 }, (_, k) => ({ filename: `stor_${k}.csv`, name: `${k}.b samfundsfag`,
            data: [{ Navn: 'z'.repeat(60_000), _rowId: 'c1' }], columns: ['Navn'], id_column: 'Navn' })),
    ]);
    await page.getByRole('button', { name: 'Importér som kopi' }).click();

    const message = page.locator('.toast.error .toast-message', { hasText: '5 klasser kunne IKKE gendannes.' });
    await expect(message).toBeVisible({ timeout: 15000 });
    const seen = await message.evaluate((el) => {
        const text = el.firstChild as Text;
        const phrase = 'gendan filen igen med Importér som kopi';
        const range = document.createRange();
        range.setStart(text, text.data.indexOf(phrase));
        range.setEnd(text, text.data.indexOf(phrase) + phrase.length);
        return { bottom: range.getBoundingClientRect().bottom, edge: el.getBoundingClientRect().bottom };
    });
    expect(seen.bottom).toBeLessThanOrEqual(seen.edge + 1);
    await expect(message).toContainText('Ikke gendannet: 0.b samfundsfag, 1.b samfundsfag, 2.b samfundsfag, 3.b samfundsfag, 4.b samfundsfag.');
});
