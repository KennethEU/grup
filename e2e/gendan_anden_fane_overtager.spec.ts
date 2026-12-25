import { test, expect } from '@playwright/test';
import { gotoAppReady } from './helpers';

// 632. gennemsyn: læreren gendanner otte klasser med "Overskriv mine" i fane A,
// og fane B, der kun kan se den åbne klasse, trykker "Arbejd her i stedet", lige
// når den første klasse er skrevet. Fane A gemte så sin gamle udgave, før den
// gav klassen fra sig, oven i backuppen, og kvitteringen sagde "8 klasser
// gendannet". Rød før i Chromium (4 af 4) og Firefox (1 af 4). I WebKit når
// lageret først frem til fane B, når alt er skrevet, så dér var den grøn.
// Historik i klassen gik også tabt (8 af 15): sessionerne skrives til sidst, og da
// havde fane A givet klassen fra sig.
test('En anden fane, der overtager klassen midt i en gendannelse, får backuppens udgave', async ({ context }) => {
    const errors: string[] = [];
    const a = await context.newPage();
    const b = await context.newPage();
    for (const p of [a, b]) p.on('pageerror', e => errors.push(String(e)));

    await gotoAppReady(a);
    await a.evaluate(() => {
        for (let i = 0; i < 8; i++) (window as any).appDebug.classStore.createClass(`Klasse ${i}`, 'Navn\tHold\nAda Prøve\tx\nBo Prøve\ty\n', true);
    });
    await a.reload();
    await expect(a.locator('.class-trigger')).toContainText('Klasse 0');
    const backup = await a.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('grupdk_classes')!)
        .map((c: any, i: number) => ({ ...c.content, filename: c.filename, name: c.name,
            // En gemt session i hver klasse. De skrives efter den sidste klasse.
            history: [{ id: `s632_${i}`, name: 'Uge 50', timestamp: new Date().toISOString(), groupCount: 1, studentCount: 2 }],
            sessions: { [`s632_${i}`]: { id: `s632_${i}`, name: 'Uge 50', timestamp: new Date().toISOString(),
                standard: [{ name: 'Gruppe 1', members: c.content.data.map((r: any) => r._rowId) }], matrix: null } } }))));

    // Rettet efter backuppen, så skærmens udgave er en anden end filens.
    await a.locator('td.cell-data', { hasText: 'Ada Prøve' }).click();
    await a.keyboard.press('ControlOrMeta+A');
    await a.keyboard.type('Rettet');
    await a.keyboard.press('Tab');
    const stored = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes')!)
        .find((c: any) => c.name === 'Klasse 0').content.data.map((r: any) => r.Navn));
    await expect.poll(() => stored(a)).toEqual(['Rettet', 'Bo Prøve']);

    await gotoAppReady(b);
    await expect(b.locator('.readonly-banner')).toBeVisible();
    await b.evaluate(() => {
        let done = false;
        window.addEventListener('storage', (e) => {
            if (done || e.key !== 'grupdk_classes') return;
            done = true;
            ([...document.querySelectorAll('.readonly-banner button')] as any[]).find(x => /Arbejd her/.test(x.textContent)).click();
        });
    });

    await a.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await a.getByRole('button', { name: /^Upload fil eller gendan backup/ }).click();
    await a.locator('input[type=file]').first().setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await a.getByRole('button', { name: /^Importér Filer/i }).click();
    await a.getByRole('button', { name: 'Overskriv mine' }).click();
    await expect(a.locator('.toast-message', { hasText: '8 klasser gendannet' })).toBeVisible();

    // Fane B har klassen nu og viser backuppens udgave.
    await expect(b.locator('.readonly-banner')).toHaveCount(0);
    await expect(b.locator('td.cell-data', { hasText: 'Ada Prøve' })).toBeVisible();
    expect(await stored(b)).toEqual(['Ada Prøve', 'Bo Prøve']);
    // Historik er også kommet med, i alle klasser (sessionerne får nye id'er).
    const missing = await b.evaluate(() => JSON.parse(localStorage.getItem('grupdk_classes')!).filter((c: any) =>
        !JSON.parse(localStorage.getItem(`grupdk_history_${c.filename}`) || '[]')
            .some((h: any) => h.name === 'Uge 50' && localStorage.getItem(`grupdk_session_${h.id}`))).map((c: any) => c.name));
    expect(missing).toEqual([]);
    expect(errors).toEqual([]);
});
