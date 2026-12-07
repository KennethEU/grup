// 232. gennemsyn: at sætte ind i en celle i elevlisten. Cellen er
// contenteditable, og browseren satte det kopierede ind som HTML. To celler
// fra Excel blev en lille tabel inde i cellen og blev gemt som "AnnaBo", og
// Excels skrift og farve blev stående på skærmen. Nu kun ren tekst på én linje.
//
// Testen sender selv paste-hændelsen med indholdet fra udklipsholderen. Siger
// appen ikke nej til browserens egen indsættelse (defaultPrevented), gør
// testen det, browseren ville have gjort: sætter HTML'en ind.
import { test, expect } from '@playwright/test';
import { createClass } from './helpers';

function cell(page, row: number, col: number) {
    return page.locator('tbody tr').nth(row).locator('td.cell-data').nth(col);
}

async function paste(page, html: string, text: string) {
    await page.evaluate(({ html, text }) => {
        const dt = new DataTransfer();
        dt.setData('text/html', html);
        dt.setData('text/plain', text);
        // Firefox fylder ikke clipboardData fra konstruktøren i en hændelse,
        // et script laver (den er tom). Derfor sættes den på bagefter.
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        document.activeElement!.dispatchEvent(ev);
        if (!ev.defaultPrevented) document.execCommand('insertHTML', false, html);
    }, { html, text });
}

const firstName = () => (window as any).appDebug.state.currentClass.data[0].Navn;

test('to celler fra Excel bliver ét navn med mellemrum, ikke en tabel i cellen', async ({ page }) => {
    await createClass(page, 'Indsæt');
    const c = cell(page, 0, 0);
    await c.click();
    await page.keyboard.press('ControlOrMeta+a');
    await paste(page, '<table><tr><td style="color:red">Anna</td><td>Bo</td></tr></table>', 'Anna\tBo\r\n');
    await expect(c.locator('table')).toHaveCount(0);
    await expect(c).toHaveText('Anna Bo');
    await page.keyboard.press('Tab');
    await expect.poll(() => page.evaluate(firstName)).toBe('Anna Bo');
});

test('én celle fra Excel kommer uden Excels skrift og farve', async ({ page }) => {
    await createClass(page, 'Indsæt');
    const c = cell(page, 0, 0);
    const before = await c.innerText();
    await c.click();
    await page.keyboard.press('ControlOrMeta+a');
    // Samme navn som før: Vue tegner ikke cellen om, så formateringen ville
    // blive stående, hvis den først kom ind.
    await paste(page, `<span style="font-weight:bold;color:red">${before}</span>`, `${before}\r\n`);
    await expect(c.locator('span')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(c.locator('span')).toHaveCount(0);
    await expect(c).toHaveText(before);
});

test('det indsatte kan fortrydes med Ctrl+Z', async ({ page }) => {
    await createClass(page, 'Indsæt');
    const c = cell(page, 0, 0);
    const before = await c.innerText();
    await c.click();
    await page.keyboard.press('ControlOrMeta+a');
    await paste(page, '<div>Carl</div><div>Dan</div>', 'Carl\nDan');
    await expect(c).toHaveText('Carl Dan');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(c).toHaveText(before);
    await page.keyboard.press('Tab');
    await expect.poll(() => page.evaluate(firstName)).toBe(before);
});
