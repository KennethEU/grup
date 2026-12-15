import { test, expect, Page } from '@playwright/test';
import { gotoAppReady } from './helpers';

// Kritisk gennemgang 15/12 (F18): to faner opretter hver sin klasse på
// samme tid. Hver skrivning gemmer hele klasselisten, så fane B kunne skrive
// fane A's nye klasse væk (6 til 16 af 16 par mistede en klasse i
// gennemgangens prøve). Nu skriver A sin klasse ind igen, når den hører om
// B's skrivning (_repairLostWrites i classStore.js).
//
// En tidsprøve: den rammer sammenstødet af og til, ikke hver gang. Den
// styrede prøve står i classStore_faner.test.js. Navnene er opdigtede.

const CSV = 'Navn,Bemærkning\n' + Array.from({ length: 150 }, (_, i) => `Elev ${i + 1},Note ${i + 1}`).join('\n');

/** Opret en klasse præcis på tidspunktet `at` (fanens eget ur, samme maskine). */
const createAt = (page: Page, name: string, at: number) => page.evaluate(([n, t, text]) => {
    while (Date.now() < (t as number)) { /* vent til det aftalte øjeblik */ }
    return (window as any).appDebug.classStore.createClass(n, text).success === true;
}, [name, at, CSV] as const);

test('to faner opretter hver sin klasse 16 gange: alle 32 findes bagefter', async ({ context }) => {
    test.setTimeout(120000);
    const a = await context.newPage();
    const b = await context.newPage();
    await gotoAppReady(a);
    await gotoAppReady(b);
    for (const p of [a, b]) await p.waitForFunction(() => (window as any).appDebug?.classStore !== undefined);

    for (let round = 1; round <= 16; round++) {
        const at = Date.now() + 300;
        const [okA, okB] = await Promise.all([createAt(a, `Alpha ${round}`, at), createAt(b, `Beta ${round}`, at)]);
        expect(okA && okB).toBe(true);
        // Tid til at høre om den anden fanes skrivning
        await a.waitForTimeout(150);
    }
    await a.waitForTimeout(500);
    await a.reload();
    await a.waitForFunction(() => (window as any).appDebug?.classStore !== undefined);
    const names: string[] = await a.evaluate(() => (window as any).appDebug.classStore.getClasses().map((c: any) => c.name));
    expect(names.filter(n => /^(Alpha|Beta) \d+$/.test(n)).length).toBe(32);
});
