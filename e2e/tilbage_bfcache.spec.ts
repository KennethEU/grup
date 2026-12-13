import { test, expect, Page, BrowserContext } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gotoAppReady, createClass, goToGroups, generateGroups } from './helpers';

/**
 * Tilbage-knappen og browserens hurtig-cache ("bfcache").
 *
 * Går læreren fra Grupper til en anden side i SAMME fane og trykker Tilbage,
 * kan browseren vise siden fra hukommelsen uden at indlæse den igen. Mens den
 * ligger dér, får den ingen storage-hændelser, og de kommer heller ikke
 * bagefter. Dannede hun grupper i en anden fane imens, fik den her fane aldrig
 * beskeden "ændret i en anden fane", og hendes næste træk skrev dem væk.
 * Rettelsen: storage.js (rememberStorageAtHide / checkStorageAfterRestore).
 *
 * FANELÅSEN (classLock.js, 12/12 2026) holder siden UDE af hurtig-cachen:
 * en side, der holder en `navigator.locks`-lås, gemmes ikke (målt i Firefox
 * 13/12 2026: grøn uden låsen, rød med). Tilbage indlæser så siden forfra, og
 * den anden fane har låsen. Det er sikkert, for alt læses forfra. Derfor to
 * tests:
 *  1. Med låsen (alle browsere, læreren bruger): Tilbage giver en ny
 *     indlæsning, og fanen viser den anden fanes grupper og kan kun se.
 *  2. Uden `navigator.locks` (en browser uden låse): siden kommer fra
 *     hurtig-cachen, og beskeden "ændret i en anden fane" skal stå der.
 *
 * HVORFOR KUN FIREFOX OG DEN BYGGEDE UDGAVE (målt 10/11 2026):
 *  - Playwrights Chromium bruger aldrig hurtig-cachen (Chromes egen forklaring
 *    via CDP: "BackForwardCacheDisabledForDelegate" — testværktøjet slår den
 *    fra, også uden `--disable-back-forward-cache`). WebKit gør det heller ikke.
 *  - Firefox gør det med de to indstillinger herunder.
 *  - Vites udviklingsserver holder en websocket åben (genindlæsning ved
 *    rettelser), og den holder siden ude af cachen. Derfor serveres
 *    `dist` på /bygget/ (byg først, `npm run build`).
 *
 * Playwright mister siden, når den kommer fra cachen ("Execution context was
 * destroyed"), så fane A kan ikke spørges direkte bagefter. Siden skriver
 * selv svaret i lageret, og fane B læser det.
 */

test.use({ launchOptions: { firefoxUserPrefs: { 'browser.sessionhistory.max_total_viewers': 8, 'fission.bfcacheInParent': true } } });

// E2E_BUILD_DIR: kør testen mod en anden udgave (fx den udgivne, for at se den rød)
const BUILD = process.env.E2E_BUILD_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES: Record<string, string> = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
    '.json': 'application/json', '.woff2': 'font/woff2',
};

const groupsIn = (page: Page) => page.evaluate(() =>
    JSON.stringify(((window as any).appDebug.state.storedStandardGroups || []).map((g: any) => g.members)));

/**
 * Fælles forløb: fane A danner grupper og går til privatlivssiden, fane B
 * danner nye grupper imens, og A trykker Tilbage. Svarer fane A, fane B, A's
 * gamle grupper, B's nye grupper og det, A's `pageshow` skrev.
 */
async function leaveAndComeBack(context: BrowserContext, className: string) {
    await context.route(/\/bygget\//, (route) => {
        const path = new URL(route.request().url()).pathname.replace(/^\/bygget\/?/, '') || 'index.html';
        const file = join(BUILD, path);
        if (!existsSync(file)) return route.fulfill({ status: 404, body: 'ukendt' });
        route.fulfill({ status: 200, body: readFileSync(file), headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream' } });
    });

    // Klassen oprettes på udviklingsserveren (samme adresse, samme lager),
    // så hjælperne kan bruges; selve forsøget kører i den byggede udgave.
    const setup = await context.newPage();
    await createClass(setup, className);
    await setup.close();

    const tabA = await context.newPage();
    await tabA.goto('/bygget/');
    await expect(tabA.locator('.class-trigger')).toContainText(className, { timeout: 30000 });
    await goToGroups(tabA);
    await generateGroups(tabA);
    const shownInA = await groupsIn(tabA);
    // Sidekanalen: når siden kommer frem igen, skriver den, om den kom fra
    // cachen, og om beskeden står på skærmen. Mærket viser, om fane A
    // bagefter er den samme side eller en ny. (Ikke addInitScript: en side
    // med Playwrights init-script kommer ikke i Firefox' cache, målt 13/12.)
    await tabA.evaluate(() => {
        (window as any).__e2eOldPage = true;
        window.addEventListener('pageshow', (e) => {
            setTimeout(() => {
                const toasts = [...document.querySelectorAll('.toast')].map(t => t.textContent || '');
                localStorage.setItem('e2e_tilbage', JSON.stringify({
                    persisted: (e as PageTransitionEvent).persisted,
                    warned: toasts.filter(t => t.includes('ændret i en anden fane')).length,
                }));
            }, 1000);
        });
    });
    await tabA.goto('/bygget/privatliv.html');

    // Fane B danner nye grupper, mens A er væk
    const tabB = await context.newPage();
    await gotoAppReady(tabB);
    await expect(tabB.locator('.class-trigger')).toContainText(className, { timeout: 30000 });
    await goToGroups(tabB);
    let fresh = shownInA;
    for (let i = 0; i < 8 && fresh === shownInA; i++) { await generateGroups(tabB); fresh = await groupsIn(tabB); }
    expect(fresh).not.toBe(shownInA);
    // Vent, til B's grupper står stille, og brug DEM (en kørsel kan nå at
    // blive færdig efter løkkens sidste aflæsning).
    let settled: string | null = null;
    await expect.poll(async () => {
        const a = await groupsIn(tabB);
        await tabB.waitForTimeout(800);
        settled = a === await groupsIn(tabB) ? a : null;
        return settled;
    }, { timeout: 20000 }).not.toBeNull();
    fresh = settled as unknown as string;
    expect(fresh).not.toBe(shownInA);

    await tabA.bringToFront();
    tabA.evaluate(() => history.back()).catch(() => { /* siden skifter under kaldet */ });
    return { tabA, tabB, shownInA, fresh };
}

/** Det, siden skrev ved `pageshow`, da den kom fra hurtig-cachen. */
async function answerFromCache(tabB: Page) {
    await expect.poll(() => tabB.evaluate(() => localStorage.getItem('e2e_tilbage')), { timeout: 15000 }).not.toBeNull();
    return JSON.parse(await tabB.evaluate(() => localStorage.getItem('e2e_tilbage')) as string);
}

test.describe('Tilbage-knappen efter en kørsel i en anden fane', () => {
    test.beforeEach(({ browserName }) => {
        test.skip(browserName !== 'firefox', 'kun Firefox bruger hurtig-cachen under Playwright (se øverst)');
        test.skip(!existsSync(join(BUILD, 'index.html')), 'byg først: npm run build');
        test.setTimeout(120000);
    });

    test('med fanelåsen indlæses siden forfra og viser den anden fanes grupper', async ({ context }) => {
        const { tabA, fresh } = await leaveAndComeBack(context, '2a Tilbage');
        // Låsen holder siden ude af cachen, så fane A er en ny side. Kommer
        // den alligevel fra cachen (mærket står der, eller Playwright mister
        // siden), skal testen rettes, så den måler som testen herunder.
        await expect.poll(() => tabA.evaluate(() => (window as any).__e2eOldPage === undefined
            && !!(window as any).appDebug).catch(() => 'mistet'), { timeout: 30000 }).toBe(true);
        // B har låsen nu. A viser B's grupper og kan kun se.
        await expect(tabA.locator('.readonly-banner')).toBeVisible({ timeout: 15000 });
        await goToGroups(tabA);
        await expect.poll(() => groupsIn(tabA), { timeout: 15000 }).toBe(fresh);
    });

    test('uden låse kommer siden fra hurtig-cachen og siger det højt', async ({ context }) => {
        // En browser uden navigator.locks: alle faner er frie, og siden kan
        // gemmes i cachen. Så er det storage.js, der skal fange kørslen.
        await context.addInitScript(() => { delete (Navigator.prototype as any).locks; });
        const { tabB } = await leaveAndComeBack(context, '2b Tilbage');
        const res = await answerFromCache(tabB);
        // Kom siden IKKE fra cachen, beviser testen intet: sig det højt
        expect(res.persisted, 'siden skal komme fra hurtig-cachen, ellers måler testen ikke noget').toBe(true);
        expect(res.warned).toBe(1);
    });
});
