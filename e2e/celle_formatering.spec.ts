// Formatering i en celle i elevlisten (efter 232. gennemsyn). Indsæt er ren
// tekst, men formatering kan komme ind ad andre veje: Ctrl+B gør teksten fed,
// og tekst trukket ind fra en anden side eller et regneark kommer som HTML.
// Klassen gemmer kun tekst. Før blev to afsnit gemt som "CarlDan", og den
// fede skrift blev stående på skærmen, når værdien var den samme.
//
// Playwright kan ikke trække markeret tekst med musen. Testen sender derfor
// selv drop-hændelsen, og siger appen ikke nej til browserens egen
// indsættelse (defaultPrevented), gør testen det, browseren ville have gjort:
// sætter HTML'en ind.
import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

function cell(page, row: number, col: number) {
    return page.locator('tbody tr').nth(row).locator('td.cell-data').nth(col);
}

const firstName = () => (window as any).appDebug.state.currentClass.data[0].Navn;

test('tekst trukket ind som to afsnit bliver to ord, ikke ét', async ({ page }) => {
    await createClass(page, 'Træk');
    const c = cell(page, 0, 0);
    await c.click();
    await expect(c).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.evaluate(() => {
        const html = '<div style="color:red">Carl</div><div>Dan</div>';
        const dt = new DataTransfer();
        dt.setData('text/html', html);
        dt.setData('text/plain', 'Carl\nDan');
        const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
        document.activeElement!.dispatchEvent(ev);
        if (!ev.defaultPrevented) document.execCommand('insertHTML', false, html);
    });
    await page.keyboard.press('Tab');
    await expect.poll(() => page.evaluate(firstName)).toBe('Carl Dan');
    await expect(c.locator('*')).toHaveCount(0);
    await expect(c).toHaveText('Carl Dan');
});

test('fed skrift bliver ikke stående i cellen', async ({ page }) => {
    await createClass(page, 'Fed');
    const c = cell(page, 0, 0);
    const before = await c.innerText();
    await c.click();
    await expect(c).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    // Ægte Ctrl+B (gør teksten fed i Chromium) og Rediger-vejen (execCommand,
    // som ingen browser spørger om først).
    await page.keyboard.press('ControlOrMeta+b');
    await page.evaluate(() => document.execCommand('italic'));
    await page.keyboard.press('Tab');
    await expect(c.locator('*')).toHaveCount(0);
    await expect(c).toHaveText(before);
    await expect.poll(() => page.evaluate(firstName)).toBe(before);
});

test('Ctrl+B gør ikke teksten fed, mens man skriver', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Playwrights Firefox og WebKit gør ikke teksten fed med Ctrl+B');
    await createClass(page, 'Fed');
    const c = cell(page, 0, 0);
    await c.click();
    await expect(c).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+b');
    await expect(c.locator('b, strong')).toHaveCount(0);
});

// Et ægte træk med musen (235./236. gennemsyn). Markeret tekst kan Playwright
// ikke trække, men et element med draggable kan. Slippes teksten i en celle,
// som læreren ikke har klikket i, giver alle tre browsere cellen fokus før
// indsættelsen (målt 7/12 2026). Så gemmer blur den som ved en indtastning.
// Gjorde en browser det ikke, ville cellen vise teksten uden at gemme den.
test('tekst trukket ind i en celle uden fokus bliver gemt', async ({ page }) => {
    await createClass(page, 'Slip');
    await page.evaluate(() => {
        const source = document.createElement('span');
        source.id = 'drag-source';
        source.draggable = true;
        source.textContent = 'Træk mig';
        Object.assign(source.style, { position: 'fixed', top: '5px', left: '5px', zIndex: '99999', padding: '10px' });
        source.addEventListener('dragstart', (e) => {
            e.dataTransfer!.setData('text/plain', 'Zed');
            e.dataTransfer!.setData('text/html', '<b>Zed</b>');
        });
        document.body.appendChild(source);
    });
    const c = cell(page, 1, 0);
    const before = await c.innerText();
    await expect(c).not.toBeFocused();
    const from = (await page.locator('#drag-source').boundingBox())!;
    const to = (await c.boundingBox())!;
    const start = { x: from.x + 10, y: from.y + 10 };
    const end = { x: to.x + 6, y: to.y + to.height / 2 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    // Flere skridt: Playwright sender dragover først ved næste bevægelse.
    for (let i = 1; i <= 10; i++) {
        await page.mouse.move(start.x + (end.x - start.x) * i / 10, start.y + (end.y - start.y) * i / 10);
    }
    await page.mouse.move(end.x, end.y);
    await page.mouse.up();
    await expect(c).toContainText('Zed');
    await expect(c).toBeFocused();
    await page.keyboard.press('Tab');
    const saved = () => (window as any).appDebug.state.currentClass.data[1].Navn;
    await expect.poll(() => page.evaluate(saved)).toContain('Zed');
    expect(await page.evaluate(saved)).toContain(before);
    await expect(c.locator('*')).toHaveCount(0);
});
