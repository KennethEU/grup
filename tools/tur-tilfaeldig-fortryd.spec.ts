// Tilfældige rækkefølger af lærerens handlinger, med Fortryd og Gentag
// imellem (625. gennemsyn, 24/12 2026).
//
// De andre ture går én bestemt vej. Her vælger et frø (seed) handlingerne, og
// efter HVER handling tjekkes det, der altid skal passe (check nedenfor).
// Handlingerne er appens egne: knapperne i siden, og de funktioner, et træk
// eller en menu ender i. Navnene er opdigtede.
//
// Kør (Vite på en ledig port):
//   E2E_BASE_URL=http://localhost:5197 npx playwright test -c tools/tur.config.ts tur-tilfaeldig-fortryd --project=chromium
// Flere frø: FROE=100 FROE_ANTAL=40. Flere handlinger pr. frø: TRIN=60.
// VIS=1 skriver alle handlinger, også når frøet er grønt.
// Fejler et frø, står frøet og alle handlingerne i beskeden, og det kan
// køres igen alene med FROE=<frø> FROE_ANTAL=1.
//
// Udvidet i 626. gennemsyn (24/12 2026): aftaler, emner, nye dannelser, gemte
// sessioner, Gendan grupper (fra teksten i Kopiér og fra en kolonne) og
// Tidligere kørsler. De har hver deres facit, se kommentarerne ved dem.
//
// KLASSER=2 (628. gennemsyn, 24/12 2026): to klasser og klasseskift i
// klassemenuen, også lige efter en ændring, der endnu ikke er gemt. Klasserne
// har de samme elev-id'er og gruppenavne med vilje (som en klasse og dens
// kopi fra en backup): det gør en forveksling synlig. Facit: den
// klasse, der ikke er åben, må ikke ændre sig i lageret, og den kommer
// tilbage, som læreren forlod den. Uden KLASSER er frøene som før.
// Turen fanger IKKE to klassevalg, der lander i forkert rækkefølge (selectSeq
// i useClasses.js), og heller ikke filnavnstjekket i undoDissolve (dér holder
// printOf også): begge blev taget ud i en kopi, uden at turen blev rød for det.
//
// Med vilje: en ny, omdøbt eller slettet kolonne kan ikke fortrydes, og
// grupperne følger kun med tilbage efter papirkurven (attachUndoHook).
import { test, expect, type Page } from '@playwright/test';
import { createClass, goToGroups, generateGroups, closeRecipe, goToMatrix, goToStandard } from '../e2e/helpers';

const FIRST = Number(process.env.FROE || 1);
const COUNT = Number(process.env.FROE_ANTAL || 3);
const STEPS = Number(process.env.TRIN || 35);
const CLASSES = Number(process.env.KLASSER || 1);

const CSV = 'Navn\tKøn\tKarakter\n' + [
    'Anna Holm\tp\t10', 'Bo Dahl\td\t7', 'Clara Lind\tp\t12', 'David Krog\td\t4', 'Emil Hansen\td\t10',
    'Emil Berg\td\t7', 'Gitte Bay\tp\t12', 'Hans Toft\td\t4', 'Ida Lund\tp\t10', 'Jens Friis\td\t7',
    'Karen Vad\tp\t12', 'Lars Munk\td\t4', 'Mia Skov\tp\t2',
].join('\n');

// Den anden klasse: andre elever og en anden kolonne, men samme elev-id'er.
const CSV_B = 'Navn\tHold\tNiveau\n' + Array.from({ length: 11 }, (_, i) =>
    `${['Adam', 'Berta', 'Carl', 'Dina', 'Erik', 'Frida', 'Georg', 'Hanne', 'Ivan', 'Julie', 'Kaj'][i]} Prøve\t${'xy'[i % 2]}\t${i % 4}`).join('\n');

test.describe.configure({ mode: 'parallel' });

/** Klasse nummer to, indsat under Import & backup, med egne grupper. */
async function addSecondClass(page: Page, name: string) {
    await page.locator('.nav-tab').filter({ hasText: 'Import & backup' }).click();
    await page.getByRole('button', { name: 'Indsæt tekst / Excel' }).click();
    await page.getByPlaceholder('F.eks. 1.g Dansk').fill(name);
    await page.locator('textarea:visible').first().fill(CSV_B);
    await page.getByRole('button', { name: /Opret klasse/i }).click();
    await expect(page.locator('.class-trigger')).toContainText(name);
    await goToGroups(page);
    await generateGroups(page);
    await closeRecipe(page);
    // Tilbage til den første klasse, og giv så den anden de samme elev-id'er
    // i lageret (klassen og dens grupper), mens den ikke er åben.
    await page.locator('.class-trigger').click();
    await page.locator('.glass-dropdown .class-item:not(.active) button.name').click();
    await expect(page.locator('.class-trigger')).not.toContainText(name);
    await page.waitForTimeout(100);
    await page.evaluate(() => {
        const { state, classStore } = (window as any).appDebug;
        const list = JSON.parse(localStorage.getItem('grupdk_classes')!);
        const own = list.find((c: any) => c.filename === state.currentClass.filename);
        const other = list.find((c: any) => c !== own);
        const groupsKey = `grupdk_groups_${other.filename}`;
        let groups = localStorage.getItem(groupsKey)!;
        other.content.data.forEach((r: any, i: number) => {
            const id = own.content.data[i]._rowId;
            groups = groups.replaceAll(r._rowId, id);
            r._rowId = id;
        });
        localStorage.setItem('grupdk_classes', JSON.stringify(list));
        localStorage.setItem(groupsKey, groups);
        classStore._invalidateClassesCache();
    });
}

for (let seed = FIRST; seed < FIRST + COUNT; seed++) {
    test(`frø ${seed}: ${STEPS} tilfældige handlinger`, async ({ page }) => {
        test.setTimeout(600000);
        const consoleErrors: string[] = [];
        // ResizeObserver-linjen er browserens egen og harmløs (set i WebKit).
        // Og mens turen selv genindlæser, melder WebKit de hentninger, den
        // afbryder (motorens tråd, tjekket for en ny udgave), som fejl.
        let reloading = false;
        const note = (text: string) => {
            if (/ResizeObserver loop/.test(text)) return;
            if (reloading && /due to access control checks|Importing a module script failed/.test(text)) return;
            consoleErrors.push(text);
        };
        page.on('pageerror', e => note(String(e)));
        page.on('console', m => { if (m.type() === 'error') note(m.text()); });
        await createClass(page, `Frø ${seed}`, CSV);
        await goToGroups(page);
        await generateGroups(page);
        await closeRecipe(page);
        // Hvert andet frø har også matrixgrupper, og der skiftes mellem runderne.
        if (seed % 2 === 0) {
            await goToMatrix(page);
            await generateGroups(page);
            await closeRecipe(page);
            await goToStandard(page);
        }
        if (CLASSES > 1) await addSecondClass(page, `Anden ${seed}`);
        const half = Math.ceil(STEPS / 2);
        const log: string[] = [];
        for (const part of [0, 1]) {
            const res = await run(page, seed * 1000 + part, half, CLASSES > 1);
            log.push(...res.log);
            if (process.env.VIS) console.log(res.log.map(l => `HANDLING ${l}`).join('\n'));
            expect(res.problems, `frø ${seed}\n${log.join('\n')}`).toEqual([]);
            // Genindlæs: alt, der står på skærmen, skal stå i lageret.
            await page.waitForTimeout(400);
            const before = await stored(page);
            reloading = true;
            await page.reload();
            reloading = false;
            await page.waitForFunction(() => (window as any).appDebug?.state?.currentClass?.data?.length > 0);
            await page.waitForTimeout(400);
            expect(await stored(page), `genindlæsning, frø ${seed}\n${log.join('\n')}`).toEqual(before);
            log.push('-- genindlæst --');
        }
        expect(consoleErrors, `frø ${seed}\n${log.join('\n')}`).toEqual([]);
    });
}

/** Klassen og grupperne, som skærmen har dem. */
function stored(page: Page) {
    return page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const c = s.currentClass;
        const sets = (gs: any) => (gs || []).map((g: any) => [g.name, !!g.locked,
            g.members.map((m: any) => (m && typeof m === 'object' ? `${m.id}/${m.name}` : String(m)))]);
        const rows = c.data.map((r: any) => Object.fromEntries(Object.entries(r)
            .filter(([k, v]) => !(k === '_excluded' && !v)).sort(([a], [b]) => (a < b ? -1 : 1))));
        const topics = (gs: any) => (gs || []).map((g: any) => g.topic || '');
        return JSON.parse(JSON.stringify({ rows, columns: c.columns, vis: s.displayColumn, groups: sets(s.storedStandardGroups),
            matrix: sets(s.storedMatrixGroups), stale: s.storedMatrixGroups?.length ? !!s.matrixGroupsStale : null,
            topics: c.topics || [], groupTopics: topics(s.storedStandardGroups), matrixTopics: topics(s.storedMatrixGroups),
            agreements: ['separations', 'togetherGroups', 'preferGroups'].map(k => (c[k] || []).map((x: any) => x.ids)) }));
    });
}

function run(page: Page, seed: number, steps: number, twoClasses = false) {
    return page.evaluate(async ({ seed, steps, twoClasses }) => {
        const load = (p: string) => import(/* @vite-ignore */ `/src/${p}`);
        const { state, undo, redo } = (window as any).appDebug;
        const { modalActions } = await load('js/modules/modalState.js');
        const { excludeMember, moveMember } = await load('composables/useDragDrop.js');
        const { canDissolve, dissolveGroup } = await load('js/modules/dissolveGroup.js');
        const { studentById } = await load('js/modules/lookups.js');
        const { memberIdStr, isMemberGone, memberDisplayName } = await load('js/modules/students.js');
        const { autoSave } = await load('js/modules/classActions.js');
        const { addEmptyGroup, setViewMode, buildGroupsClipboardText } = await load('js/modules/groupActions.js');
        const { handleSeparateAction, handleTogetherAction, handlePreferAction } = await load('js/modules/classActions.js');
        const { handleGenerate } = await load('js/modules/generation.js');
        const { brokenTogether, togetherComponents } = await load('js/modules/together.js');
        const { addClassTopic, removeClassTopic } = await load('js/modules/topicActions.js');
        const { saveCurrentSession, restoreSession } = await load('js/modules/history.js');
        const { getHistory, loadSessionPayload, getTopic } = await load('js/modules/storage.js');
        const { RULE_OPTIONS, MATRIX_EXCLUDED_RULES } = await load('js/modules/ruleTypes.js');
        const { exportClasses } = await load('js/modules/backup.js');
        const { listRuns, restoreRun } = await load('js/modules/runHistory.js');

        // Mulberry32: samme frø, samme rækkefølge.
        let a = seed >>> 0;
        const rnd = () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const pick = <T,>(list: T[]): T => list[Math.floor(rnd() * list.length)];
        const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));
        const until = async (fn: () => any, what: string) => {
            for (let i = 0; i < 400; i++) { const v = fn(); if (v) return v; await wait(10); }
            throw new Error(`Ventede forgæves på ${what}`);
        };
        const idle = async () => {
            for (let i = 0; i < 3000 && state.isGenerating; i++) await wait(20);
            if (state.isGenerating) throw new Error('dannelsen blev ikke færdig');
        };
        const $ = (sel: string) => document.querySelector(sel) as any;
        const show = async (tab: string) => {
            state.navView = 'class'; state.classViewTab = tab;
            await until(() => $(tab === 'students' ? '#undo-btn' : '.recipe-bar'), `fanen ${tab}`);
            const dialog = $('dialog.recipe-dialog[open]');
            if (dialog) dialog.close();
        };
        const setValue = (el: any, value: string, type = 'input') => {
            el.value = value; el.dispatchEvent(new Event(type, { bubbles: true }));
        };
        const button = (text: RegExp, within = '.modal-overlay') =>
            until(() => [...document.querySelectorAll(`${within} button`)].find((b: any) => text.test(b.textContent.trim()) && !b.disabled), `knappen ${text}`);
        const gone = (sel: string) => until(() => !$(sel), `${sel} lukket`);
        const typeCell = async (td: any, text: string) => {
            td.focus();
            td.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
            td.textContent = text;
            td.blur();
            await wait();
        };
        const visible = () => state.currentClass.columns.filter((c: string) => !c.startsWith('_'));
        const NAMES = ['Nora Ravn', 'Emil Bruun', 'Oskar Lund', 'Theo Sen', 'Anna Riis', 'Vera Kjær', 'Emil', 'Per'];

        const image = () => JSON.parse(JSON.stringify({
            rows: state.currentClass.data.map((r: any) => {
                const { _excluded, ...rest } = r; return { ...rest, away: !!_excluded };
            }),
            columns: visible(),
        }));
        const isMatrix = () => state.activeView === 'matrix';
        const shown = (): any[] => (isMatrix() ? state.storedMatrixGroups : state.storedStandardGroups) || [];
        const both = (): any[] => [...(state.storedStandardGroups || []), ...(state.storedMatrixGroups || [])];
        const seats = () => JSON.stringify(both().map((g: any) => [g.name, g.members.map(memberIdStr)]));
        const names = () => JSON.stringify(both().map((g: any) =>
            g.members.map((m: any) => memberDisplayName(m, state.currentClass.data, state.displayColumn, studentById.value))));

        const actions: Record<string, () => Promise<any>> = {
            async celle() {
                await show('students');
                const td = pick([...document.querySelectorAll('td.cell-data[contenteditable="true"]')]);
                if (!td) return false;
                const text = pick([...NAMES, '7', '', 'd']);
                await typeCell(td, text);
                return text;
            },
            async nyElev() {
                await show('students');
                $('#add-row-btn').click();
                await wait(30);
                const text = pick(NAMES);
                await typeCell($('tbody tr td.cell-data'), text);
                return text;
            },
            async sletElev() {
                await show('students');
                if (state.currentClass.data.length < 6) return false;
                const btn: any = pick([...document.querySelectorAll('.delete-row-btn')]);
                btn.click();
                (await button(/^Slet/)).click();
                await gone('.modal-overlay');
                return btn.getAttribute('aria-label');
            },
            async fravaer() {
                await show('students');
                const box: any = pick([...document.querySelectorAll('td .presence-toggle')]);
                box.click();
                return box.getAttribute('aria-label');
            },
            async markér() {
                await show('students');
                (pick([...document.querySelectorAll('td.cell-checkbox:not(.cell-attendance) input')]) as any).click();
            },
            async kortNavn() {
                await show('students');
                setValue($('#id-column-select'), [...$('#id-column-select').options].pop().value, 'change');
                const over = await until(() => $('.modal-overlay'), 'Kort navn') && $('[data-testid="short-overwrite"]');
                if (over && rnd() < 0.4) { over.click(); await wait(); }
                const ok: any = [...document.querySelectorAll('.modal-overlay button.primary')].pop();
                if (ok.disabled) { (await button(/Annuller/)).click(); await gone('.modal-overlay'); return false; }
                ok.click();
                await gone('.modal-overlay');
                return over?.checked ? 'forfra' : '';
            },
            async vis() {
                await show('students');
                const col = pick(visible());
                setValue($('#id-column-select'), col as string, 'change');
                return col;
            },
            async nyKolonne() {
                await show('students');
                if (visible().length > 7) return false;
                const name = pick(['Hold', 'Note', '2025', 'Niveau']);
                if (visible().includes(name)) return false;
                $('#add-col-btn').click();
                setValue(await until(() => $('.modal-overlay input'), 'feltet'), name);
                (await button(/Opret/)).click();
                await gone('.modal-overlay');
                return name;
            },
            async sletKolonne() {
                await show('students');
                const cols = visible().filter((c: string) => c !== 'Navn');
                if (cols.length < 2) return false;
                const col = pick(cols) as string;
                modalActions.openDeleteColumn();
                setValue(await until(() => $('#slet-kol'), 'Slet kolonne'), col, 'change');
                await wait();
                (await button(/^Slet kolonne$/)).click();
                await gone('.modal-overlay');
                return col;
            },
            async flytKolonne() {
                await show('students');
                modalActions.openColumnLayout();
                await until(() => $('.modal-overlay'), 'Flyt');
                const steps: any[] = [...document.querySelectorAll('.modal-overlay .step:not(:disabled)')];
                if (steps.length) (pick(steps) as any).click();
                await wait();
                const ok = $('.modal-overlay .btn.primary');
                if (!ok || ok.disabled) { $('.modal-overlay .close-btn').click(); await gone('.modal-overlay'); return false; }
                ok.click();
                await gone('.modal-overlay');
                return visible().join(', ');
            },
            async gemSomKolonne() {
                await show('groups');
                if (!shown().length) return false;   // knappen er der ikke
                modalActions.openSaveColumn();
                setValue(await until(() => $('#gk-navn'), 'Gem som kolonne'), 'Runde');
                await wait();
                (await button(/Gem kolonne|Overskriv/)).click();
                await gone('.modal-overlay');
            },
            async papirkurv() {
                await show('groups');
                const g: any = pick(shown().filter((x: any) => !x.locked && x.members.length));
                if (!g) return false;
                const id = memberIdStr(pick(g.members));
                excludeMember(g, id, state.idColumn);
                return `${g.name} ${id}`;
            },
            async flytElev() {
                await show('groups');
                const free = shown().filter((x: any) => !x.locked);
                const from: any = pick(free.filter((x: any) => x.members.length));
                const to: any = pick(free.filter((x: any) => x !== from));
                if (!from || !to) return false;
                moveMember(from, to, memberIdStr(pick(from.members)));
            },
            async laas() {
                await show('groups');
                (pick([...document.querySelectorAll('.lock-btn')]) as any)?.click();
            },
            async skiftRunde() {
                if (!state.storedMatrixGroups?.length) return false;
                await show('groups');
                setViewMode(isMatrix() ? 'standard' : 'matrix');
                await wait(30);
                return state.activeView;
            },
            async nyGruppe() {
                await show('groups');
                if (shown().length > 6) return false;
                addEmptyGroup();
            },
            async efternoeler() {
                await show('groups');
                modalActions.openLatecomer();
                await wait(60);
                if (!$('.modal-overlay')) return false;   // alle står i en gruppe
                const boxes: any[] = [...document.querySelectorAll('.student-item input')];
                boxes.forEach((b, i) => { if (rnd() < 0.5 !== b.checked && (i || b.checked || rnd() < 0.5)) b.click(); });
                await wait();
                const ok = $('.modal-overlay .btn-confirm');
                if (!ok || ok.disabled) { $('.modal-overlay .close-btn').click(); await gone('.modal-overlay'); return false; }
                ok.click();
                await gone('.modal-overlay');
                return boxes.length;
            },
            async oploes() {
                await show('groups');
                const g: any = pick(shown().filter((x: any) =>
                    canDissolve(x, shown(), isMatrix(), studentById.value)));
                if (!g) return false;
                dissolveGroup(g.name, isMatrix());
                await wait(30);
                if (rnd() < 0.5) {
                    const back: any = [...document.querySelectorAll('.toast button')].find((b: any) => /^Fortryd/.test(b.textContent.trim()));
                    back?.click();
                    return `${g.name}, fortrudt`;
                }
                return g.name;
            },
            async erstat() {
                const cls = state.currentClass;
                const col = visible().includes('Navn') ? 'Navn' : visible()[0];
                const lines = cls.data.filter(() => rnd() < 0.85)
                    .map((r: any) => String(r[col] || r['Kort navn'] || '').trim()).filter(Boolean);
                const unique = [...new Set([...lines, ...(rnd() < 0.7 ? [pick(NAMES)] : [])])];
                if (unique.length < 5) return false;
                state.navView = 'import'; state.importViewTab = 'import';
                (await button(/Indsæt tekst \/ Excel/, '#app')).click();
                const radio = await until(() => [...document.querySelectorAll('label')]
                    .find(l => /Erstat elevlisten i/.test(l.textContent || ''))?.querySelector('input'), 'Erstat');
                radio.click();
                await wait();
                setValue($('textarea'), unique.join('\n'));
                await until(() => $('.replace-preview'), 'udsnittet');
                await wait(400);
                const ok: any = [...document.querySelectorAll('button')].find(b => /^Erstat elevlisten/.test((b.textContent || '').trim()));
                if (!ok || ok.disabled || $('.replace-preview__ambiguous')) return false;
                ok.click();
                await until(() => state.navView === 'class' || $('.error-message'), 'erstattet');
                return unique.join('; ');
            },
            async aftale() {
                await show('students');
                const ids = state.currentClass.data.map((r: any) => String(r._rowId)).sort(() => rnd() - 0.5).slice(0, rnd() < 0.7 ? 2 : 3);
                const kind = pick(['undgå', 'sammen', 'gerne']);
                state.selectedForAction.clear();
                ids.forEach((id: string) => state.selectedForAction.add(id));
                if (kind === 'undgå') handleSeparateAction();
                else if (kind === 'sammen') handleTogetherAction();
                else handlePreferAction(ids[0], ids);
                await wait(30);
                state.showAgreementsModal = false;
                await gone('.avoid-modal');
                return `${kind} ${ids.join(', ')}`;
            },
            // Krydset ved en aftale. Fortryd i beskeden giver listen, som den var.
            async fjernAftale() {
                const lists = { separate: 'separations', together: 'togetherGroups', prefer: 'preferGroups' } as any;
                const tab = pick(Object.keys(lists).filter(t => state.currentClass[lists[t]]?.length)) as string;
                if (!tab) return false;
                const list = () => JSON.stringify(state.currentClass[lists[tab]]);
                const was = list();
                modalActions.openAgreements(tab);
                await until(() => $('.avoid-modal .btn-remove'), 'aftalerne');
                (pick([...document.querySelectorAll('.avoid-modal .btn-remove')]) as any).click();
                await wait(30);
                if (list() === was) problems.push('krydset fjernede ingen aftale');
                let back: any = null;
                if (rnd() < 0.5) {
                    back = [...document.querySelectorAll('.toast button')].reverse().find((b: any) => /^Fortryd/.test(b.textContent.trim()));
                    back?.click();
                    await wait(20);
                    if (back && list() !== was) problems.push(`Fortryd af fjernet aftale: ${was} blev ${list()}`);
                }
                state.showAgreementsModal = false;
                await gone('.avoid-modal');
                return `${tab}${back ? ', fortrudt' : ''}`;
            },
            async emne() {
                await show('groups');
                const topics = state.currentClass.topics || [];
                if (topics.length && rnd() < 0.4) { removeClassTopic(Math.floor(rnd() * topics.length)); return 'fjernet'; }
                const t = pick(['Klima', 'EU', 'Krig', 'klima']);
                return addClassTopic(t) ? t : false;
            },
            // Efter en dannelse sidder hver elev, der er til stede, præcis ét
            // sted, de låste grupper står, og Skal sammen holder. Kan motoren
            // ikke danne grupper, står de gamle urørt.
            async dan() {
                await show('groups');
                const matrix = isMatrix();
                const wasStale = state.matrixGroupsStale;
                const other = () => JSON.stringify(((matrix ? state.storedStandardGroups : state.storedMatrixGroups) || [])
                    .map((g: any) => [g.name, g.members.map(memberIdStr)]));
                const locked = () => JSON.stringify(shown().filter((g: any) => g.locked).map((g: any) => g.members
                    .map(memberIdStr).filter((id: string) => studentById.value.get(id) && !studentById.value.get(id)._excluded).sort()).sort());
                const lockedWas = locked(); const otherWas = other(); const groupsWas = shown();
                handleGenerate();
                await idle();
                await wait(30);
                if (other() !== otherWas) problems.push('dan ændrede den anden rundes grupper');
                if (!shown().length || shown() === groupsWas) return `${matrix ? 'matrix' : 'stam'}, stoppet`;
                if (!(matrix && wasStale) && locked() !== lockedWas) problems.push(`dan flyttede en låst gruppe: ${lockedWas} blev ${locked()}`);
                const seated = new Set(shown().flatMap((g: any) => g.members.map(memberIdStr)));
                const here = state.currentClass.data.filter((r: any) => !r._excluded).map((r: any) => String(r._rowId));
                const stamSeated = new Set((state.storedStandardGroups || []).flatMap((g: any) => g.members.map(memberIdStr)));
                const missing = here.filter((id: string) => !seated.has(id) && (!matrix || stamSeated.has(id)));
                if (missing.length) problems.push(`dan (${matrix ? 'matrix' : 'stam'}) glemte ${missing}`);
                if (!matrix) {
                    const broken = brokenTogether(shown(), state.currentClass.togetherGroups, state.currentClass.data);
                    if (broken.length) problems.push(`dan brød Skal sammen: ${JSON.stringify(broken)}`);
                }
                return `${matrix ? 'matrix' : 'stam'}, ${shown().length} grupper`;
            },
            // Reglerne, som opskriften gemmer dem.
            async regel() {
                await show('groups');
                const key = isMatrix() ? 'matrixRules' : 'rules';
                const rules = state.currentClass[key] || [];
                if (rules.length && rnd() < 0.4) { rules.splice(Math.floor(rnd() * rules.length), 1); autoSave(); return 'fjernet'; }
                if (rules.length > 2) return false;
                const type = pick(RULE_OPTIONS.map((o: any) => o.value)
                    .filter((t: string) => !isMatrix() || !MATRIX_EXCLUDED_RULES.includes(t))) as string;
                const column = pick(visible()) as string;
                const values = [...new Set(state.currentClass.data.map((r: any) => String(r[column] ?? '').trim()).filter(Boolean))];
                const rule = { type, column, value: type === 'separate' && values.length ? pick(values) : '' };
                state.currentClass[key] = [...rules, rule];
                autoSave();
                return `${rule.type} ${rule.column}`;
            },
            async gemSession() {
                if (!state.storedStandardGroups?.length) return false;
                const res = saveCurrentSession('Time', rnd() < 0.7);
                return res ? `${res.name} ${res.type}` : false;
            },
            // Hver elev, der stadig er i klassen, sidder som i sessionen, og
            // emner og låse er sessionens. Den gamle fordeling kan hentes igen.
            async gendanSession() {
                const entry: any = pick(getHistory());
                if (!entry) return false;
                const payload = JSON.parse(JSON.stringify(loadSessionPayload(entry.id)));
                const was = seats(); const hadGroups = both().length;
                restoreSession(entry.id);
                await wait(30);
                const known = (id: any) => studentById.value.has(String(id).trim());
                const cut = (gs: any[], own: any[]) => JSON.stringify((gs || []).map((g: any, i: number) => [g.name, g.locked === true,
                    String(g.topic || '').toLowerCase(), g.members.map(memberIdStr).filter((id: string) => known(id)
                        && own[i].members.some((m: any) => memberIdStr(m) === id))]));
                for (const [label, saved, now] of [['stam', payload.groups, state.storedStandardGroups],
                    ['matrix', payload.type === 'WITH_MATRIX' ? payload.matrixGroups : [], state.storedMatrixGroups]] as any) {
                    if (cut(saved, saved) !== cut(now, saved)) problems.push(`Gendan session (${label}): ${cut(saved, saved)} blev ${cut(now, saved)}`);
                    if ((now || []).some((g: any, i: number) => g.members.length !== saved[i].members.length)) problems.push(`Gendan session (${label}) tabte en plads`);
                }
                if (rnd() < 0.4 && hadGroups) {
                    restoreRun(0, false); autoSave(); await wait(20);
                    if (seats() !== was) problems.push(`Tidligere kørsler efter Gendan: ${was} blev ${seats()}`);
                    return `${entry.name}, og tilbage igen`;
                }
                return entry.name;
            },
            // Teksten fra Kopiér ind i Gendan grupper: de samme grupper igen.
            async gendanTekst() {
                await show('groups');
                if (!state.storedStandardGroups?.length) return false;
                const text = buildGroupsClipboardText(false);
                const seated = state.storedStandardGroups.flatMap((g: any) => g.members);
                const nameOf = (r: any) => String(r[state.displayColumn] ?? '').trim();
                const all = state.currentClass.data.map(nameOf);
                const clean = seated.every((m: any) => studentById.value.has(memberIdStr(m)))
                    && all.every((n: string) => n.length > 2 && /^\p{L}/u.test(n)) && new Set(all.map((n: string) => n.toLowerCase())).size === all.length;
                const was = JSON.stringify(state.storedStandardGroups.map((g: any) => [g.name, g.topic || '', g.members.map(memberIdStr)]));
                const present = new Map(state.currentClass.data.map((r: any) => [String(r._rowId), !r._excluded]));
                const ids = new Set(seated.map(memberIdStr));
                modalActions.openRestoreGroups('text');
                setValue(await until(() => $('#rg-text'), 'Gendan'), text);
                await wait(20);
                $('.read-list-btn').click();
                await wait(30);
                const ok: any = [...document.querySelectorAll('.modal-overlay .btn.primary')].pop();
                if (!ok || ok.disabled) {
                    if (clean) problems.push(`Gendan grupper spærrede for sin egen tekst: ${$('.modal-overlay .error-box')?.textContent}\n${text}`);
                    $('.modal-overlay .close-btn').click(); await gone('.modal-overlay');
                    return 'spærret';
                }
                ok.click();
                await gone('.modal-overlay');
                if (!clean) return 'ens eller manglende navne';
                const now = JSON.stringify(state.storedStandardGroups.map((g: any) => [g.name, g.topic || '', g.members.map(memberIdStr)]));
                if (now !== was) problems.push(`Gendan fra tekst: ${was} blev ${now}\n${text}`);
                for (const r of state.currentClass.data) {
                    const id = String(r._rowId);
                    if (!r._excluded !== (ids.has(id) && present.get(id))) problems.push(`Gendan fra tekst ændrede fraværet for ${nameOf(r)}`);
                }
                return 'samme grupper';
            },
            async gendanKolonne() {
                await show('groups');
                modalActions.openRestoreGroups('column');
                await until(() => $('.modal-overlay'), 'Gendan');
                await wait(30);
                const select = $('#rg-col');
                if (select) { setValue(select, (pick([...select.options]) as any).value, 'change'); await wait(30); }
                const ok: any = [...document.querySelectorAll('.modal-overlay .btn.primary')].pop();
                if (!select || !ok || ok.disabled) { $('.modal-overlay .close-btn').click(); await gone('.modal-overlay'); return false; }
                const col = select.value;
                ok.click();
                await gone('.modal-overlay');
                return col;
            },
            // Et skridt tilbage og så det øverste igen: grupperne fra før.
            async koersel() {
                const runs = listRuns();
                if (!runs.length) return false;
                const i = Math.floor(rnd() * runs.length); const settings = rnd() < 0.5;
                const was = seats(); const hadGroups = both().length;
                restoreRun(i, settings); autoSave(); await wait(20);
                if (hadGroups && rnd() < 0.5) {
                    restoreRun(0, true); autoSave(); await wait(20);
                    if (seats() !== was) problems.push(`Kørsel ${i} og tilbage: ${was} blev ${seats()}`);
                    return `${i}, og tilbage igen`;
                }
                return `${i}${settings ? ' med indstillinger' : ''}`;
            },
            async fortryd() { await show('students'); if (!state._undoStack.length) return false; $('#undo-btn').click(); },
            async gentag() { await show('students'); if (!state._redoStack.length) return false; $('#redo-btn').click(); },
        };
        // ─── To klasser (KLASSER=2) ─────────────────────────────────────────
        const openFile = () => state.currentClass.filename as string;
        /** Alt om én klasse, som lageret har det. */
        const storeImage = (file: string) => {
            const read = (k: string) => localStorage.getItem(k);
            const entry = JSON.parse(read('grupdk_classes') || '[]').find((c: any) => c.filename === file);
            const history = read(`grupdk_history_${file}`);
            return JSON.stringify({ entry, groups: read(`grupdk_groups_${file}`), topics: read(`grupdk_topics_${file}`), history,
                sessions: JSON.parse(history || '[]').map((h: any) => read(`grupdk_session_${h.id}`)) });
        };
        // Størrelsen står i opskriftens felt i 0,3 sek., før klassen får den.
        // Her står det, læreren så i feltet, mens turen skifter klasse.
        let newSize: any = null;
        /** Den åbne klasse, som skærmen har den. */
        const screenImage = () => {
            const c = state.currentClass;
            const sets = (gs: any) => (gs || []).map((g: any) => [g.name, !!g.locked, g.topic || '', g.members.map((m: any) => `${memberIdStr(m)}/${m?.name ?? ''}`)]);
            return JSON.stringify({ file: c.filename, name: c.name, rows: image(), rules: c.rules || [], matrixRules: c.matrixRules || [],
                size: String(newSize?.stam ?? c.settings?.groupTarget ?? 4), matrixSize: String(newSize?.matrix ?? c.matrixSettings?.groupTarget ?? 4), vis: state.displayColumn, topics: c.topics || [],
                agreements: ['separations', 'togetherGroups', 'preferGroups'].map(k => (c[k] || []).map((x: any) => x.ids)),
                groups: sets(state.storedStandardGroups), matrix: sets(state.storedMatrixGroups),
                stale: state.storedMatrixGroups?.length ? !!state.matrixGroupsStale : null, // uden id'et: en gendannet session får sit eget
                history: getHistory().map((h: any) => { const { id, ...rest } = h; return [rest, loadSessionPayload(id)?.groups?.length]; }) });
        };
        // Klasserne, der ikke er åbne: lageret og skærmen, da de blev forladt.
        const closed = new Map<string, { store: string, screen: string | null, lastName: Map<string, string>, fetched: boolean }>();
        const classNames = () => JSON.parse(localStorage.getItem('grupdk_classes') || '[]').map((c: any) => [c.filename, c.name]) as string[][];
        const diff = (x: string, y: string) => {
            let i = 0; while (i < x.length && x[i] === y[i]) i++;
            return `…${x.slice(Math.max(0, i - 80), i + 160)}… blev …${y.slice(Math.max(0, i - 80), i + 160)}…`;
        };
        const checkClosed = () => {
            for (const [file, was] of closed) {
                if (file === openFile()) continue;
                const now = storeImage(file);
                if (now !== was.store) problems.push(`den lukkede klasse ${file} ændrede sig: ${diff(was.store, now)}`);
            }
        };
        const openMenu = async () => {
            if ($('.class-trigger').getAttribute('aria-expanded') !== 'true') $('.class-trigger').click();
            await until(() => $('.glass-dropdown:not(.fade-slide-down-leave-active) .add-btn'), 'klassemenuen');
        };
        const clickClass = async (file: string, within = 'button.name') => {
            await openMenu();
            const name = classNames().find(c => c[0] === file)![1];
            const item: any = await until(() => [...document.querySelectorAll('.glass-dropdown:not(.fade-slide-down-leave-active) .class-item')]
                .find((el: any) => el.querySelector('button.name').textContent === name), `${name} i menuen`);
            item.querySelector(within).click();
        };
        // En ændring uden at vente på, at den er gemt. Et rigtigt klik i menuen
        // tager fokus fra feltet, så det gør turen også (blur).
        const pending: Record<string, () => Promise<any>> = {
            async celle() {
                await show('students');
                const td: any = pick([...document.querySelectorAll('td.cell-data[contenteditable="true"]')]);
                td.focus();
                td.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
                td.textContent = pick([...NAMES, '7', 'd']);
                td.blur();
            },
            async fravaer() { await show('students'); (pick([...document.querySelectorAll('td .presence-toggle')]) as any).click(); },
            async fortryd() { await show('students'); $('#undo-btn')?.click(); },
            async nyRegel() {
                await show('groups');
                $('.recipe-bar__open').click();
                const add = await until(() => [...document.querySelectorAll('dialog.recipe-dialog[open] button')]
                    .find((b: any) => /Tilføj regel/.test(b.textContent)), 'opskriften');
                (add as any).click();
                await wait();
                $('dialog.recipe-dialog[open]')?.close();
            },
            async stoerrelse() {
                await show('groups');
                $('.recipe-bar__open').click();
                await until(() => $('dialog.recipe-dialog[open] .rtok__btn'), 'opskriften');
                const size = $('dialog.recipe-dialog[open] .rtok__btn[aria-label^="Gruppernes størrelse:"]');
                // "Én fra hver stamgruppe" i matrixen har ingen størrelse.
                if (!size) { $('dialog.recipe-dialog[open]').close(); return; }
                size.click();
                const more: any = await until(() => [...document.querySelectorAll('.rtok__pop button')]
                    .find((b: any) => /^(Flere|Færre)$/.test(b.getAttribute('aria-label') || b.textContent.trim()) && !b.disabled), 'Flere');
                more.click();
                await wait();
                newSize = { [isMatrix() ? 'matrix' : 'stam']: $('.rtok__pop input[type=number]').value };
                $('dialog.recipe-dialog[open]')?.close();
            },
            async emneKort() {
                await show('groups');
                const field: any = pick([...document.querySelectorAll('.group-card input.group-topic-input, .group-card select.group-topic-input')]);
                if (!field) return false;
                if (field.tagName === 'SELECT') setValue(field, (pick([...field.options]) as any).value, 'change');
                else { field.focus(); setValue(field, pick(['Klima', 'Skov', '']) as string); field.blur(); }
            },
            async laas() { await show('groups'); (pick([...document.querySelectorAll('.lock-btn')]) as any)?.click(); },
            async papirkurv() { await actions.papirkurv(); },
            // Beskeden med Fortryd bliver stående, når klassen skiftes.
            async oploes() {
                await show('groups');
                const g: any = pick(shown().filter((x: any) => canDissolve(x, shown(), isMatrix(), studentById.value)));
                if (g) { dissolveGroup(g.name, isMatrix()); await wait(); }
            },
            async sletRegel() {
                if (!state.currentClass[isMatrix() ? 'matrixRules' : 'rules']?.length) return;
                await show('groups');
                $('.recipe-bar__open').click();
                (await until(() => $('dialog.recipe-dialog[open] .recipe__line--rule [data-tool="remove"]'), 'krydset ved reglen')).click();
                await wait();
                $('dialog.recipe-dialog[open]')?.close();
            },
        };
        // Beskeder med Fortryd-knap: hvilken klasse var åben, da de kom?
        const toastOf = new WeakMap<Element, string>();
        const noteToasts = () => document.querySelectorAll('.toast').forEach(t => { if (!toastOf.has(t)) toastOf.set(t, openFile()); });
        const CLASS_ACTIONS = ['skiftKlasse', 'omdoebKlasse', 'engangsKlasse', 'backup', 'overskriv'];
        let saved: { text: string, screens: Map<string, string> } | null = null;
        const arrive = async (file: string) => {
            await until(() => state.currentClass?.filename === file, `klassen ${file}`);
            await wait(60);   // indlæsningens eget gem (setTimeout 0)
        };
        const fresh = () => {
            const left = [state._undoStack.length && 'fortryd', state._redoStack.length && 'gentag', listRuns().length && 'kørsler',
                state.selectedForAction.size && 'markeringer', state.activeView !== 'standard' && 'matrix-visningen',
                state.sortState?.col && 'sortering', state.lastRecording?.standard && 'optagelsen', state.isGenerating && 'en dannelse'].filter(Boolean);
            if (left.length) problems.push(`efter klasseskiftet stod der stadig: ${left}`);
        };
        /** Forlad den åbne klasse, og husk den, som den stod. */
        const leave = async (to: string) => {
            const from = openFile();
            const screen = screenImage();
            await clickClass(to);
            newSize = null;
            await arrive(to);
            closed.set(from, { store: storeImage(from), screen, lastName: new Map(lastName), fetched });
            fresh();
            const was = closed.get(to);
            lastName.clear(); fetched = false;
            if (was) {
                if (was.screen && was.screen !== screenImage()) problems.push(`${to} kom ikke tilbage, som den blev forladt: ${diff(was.screen, screenImage())}`);
                was.lastName.forEach((v, k) => lastName.set(k, v));
                fetched = was.fetched;
            } else fetched = true;   // navnene fra før turen kendes ikke
        };
        if (twoClasses) {
            for (const [file] of classNames()) if (file !== openFile()) closed.set(file, { store: storeImage(file), screen: null, lastName: new Map(), fetched: true });
            Object.assign(actions, {
                async skiftKlasse() {
                    const from = openFile();
                    const to = pick([...closed.keys()].filter(f => f !== openFile())) as string;
                    const kind = rnd() < 0.75 ? pick(Object.keys(pending)) as string : 'intet';
                    if (kind !== 'intet') await pending[kind]();
                    noteToasts();
                    let extra = '';
                    if (rnd() < 0.2) {
                        // Hen og straks tilbage, før den anden er åbnet.
                        const screen = screenImage();
                        await clickClass(to);
                        await clickClass(from);
                        newSize = null;
                        await wait(150);
                        if (openFile() !== from) problems.push(`hen og tilbage endte i ${openFile()}, ikke ${from}`);
                        else if (screenImage() !== screen) problems.push(`hen og tilbage ændrede klassen: ${diff(screen, screenImage())}`);
                        extra = ', hen og tilbage først';
                    }
                    await leave(to);
                    // Et Fortryd i en besked fra den anden klasse må intet ændre her.
                    const old: any = [...document.querySelectorAll('.toast')].find(t => toastOf.has(t) && toastOf.get(t) !== openFile()
                        && [...t.querySelectorAll('button')].some((b: any) => /^Fortryd/.test(b.textContent.trim())));
                    if (old && rnd() < 0.7) {
                        const screen = screenImage();
                        ([...old.querySelectorAll('button')].find((b: any) => /^Fortryd/.test(b.textContent.trim())) as any).click();
                        await wait(30);
                        if (screenImage() !== screen) problems.push(`Fortryd i en besked fra en anden klasse ændrede denne: ${diff(screen, screenImage())}`);
                        extra += ', gammel besked trykket';
                    }
                    noteToasts();
                    if (rnd() < 0.3) { await wait(1200); extra += ', ventet'; }   // de udskudte gem er 0,25 til 1 sek.
                    return `${from} → ${to} (${kind}${extra})`;
                },
                async omdoebKlasse() {
                    const file = pick([...new Set([openFile(), ...closed.keys()])]) as string;
                    const name = `${pick(['2.a', 'Hold', 'Æblet'])} ${Math.floor(rnd() * 1000)}`;
                    if (classNames().some(c => c[1] === name)) return false;
                    const stack = state._undoStack.length;
                    await clickClass(file, '.edit-btn');
                    setValue(await until(() => $('.modal-overlay input'), 'Omdøb'), name);
                    (await button(/^Omdøb$/)).click();
                    await gone('.modal-overlay');
                    await until(() => classNames().some(c => c[0] === file && c[1] === name), 'omdøbt');
                    if (state._undoStack.length !== stack) problems.push('omdøb klasse rørte fortryd');
                    const was = file === openFile() ? null : closed.get(file);
                    if (was) {
                        const old = JSON.parse(was.store); const now = JSON.parse(storeImage(file));
                        const strip = (x: any) => { const e = { ...x.entry }; delete e.name; delete e.last_modified; if (e.content) { e.content = { ...e.content }; delete e.content.name; } return JSON.stringify({ ...x, entry: e }); };
                        if (strip(old) !== strip(now)) problems.push(`omdøb ændrede mere end navnet: ${diff(strip(old), strip(now))}`);
                        was.store = storeImage(file);
                        if (was.screen) was.screen = JSON.stringify({ ...JSON.parse(was.screen), name });
                    } else if (state.currentClass.name !== name) problems.push('topbjælken fik ikke det nye navn');
                    return `${file} → ${name}`;
                },
                // Backup af begge klasser, som Eksportér laver den.
                async backup() {
                    if ([...closed.entries()].some(([f, c]) => f !== openFile() && !c.screen)) return false;
                    const files = classNames().map(c => c[0]);
                    autoSave();   // det første, "Download backup" gør
                    const text = JSON.stringify((await exportClasses(files)).data);
                    saved = { text, screens: new Map(files.map(f => [f, f === openFile() ? screenImage() : closed.get(f)!.screen!])) };
                    return `${files.length} klasser`;
                },
                // Backuppen ind igen oven i klasserne ("Overskriv mine"): begge
                // klasser er, som da den blev taget, uanset hvad der er sket siden.
                async overskriv() {
                    if (!saved) return false;
                    if (rnd() < 0.5) await pending[pick(Object.keys(pending)) as string]();
                    newSize = null;
                    state.navView = 'import'; state.importViewTab = 'import';
                    (await button(/^Upload fil eller gendan backup/, '#app')).click();
                    const input: any = await until(() => $('input[type=file]'), 'filfeltet');
                    const dt = new DataTransfer();
                    dt.items.add(new File([saved.text], 'backup.json', { type: 'application/json' }));
                    input.files = dt.files;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    (await button(/^Importér Filer/i, '#app')).click();
                    (await button(/^Overskriv mine$/, '.collision-dialog[open]')).click();
                    await until(() => state.currentClass && !$('.collision-dialog[open]') && state.navView === 'class', 'klassen efter backuppen');
                    await wait(80);
                    fresh();
                    const want = saved.screens.get(openFile())!;
                    if (screenImage() !== want) problems.push(`Overskriv mine (${openFile()}): ${diff(want, screenImage())}`);
                    for (const [f, screen] of saved.screens) closed.set(f, { store: storeImage(f), screen, lastName: new Map(), fetched: true });
                    lastName.clear(); fetched = true;
                    if (rnd() < 0.3) await wait(1200);
                    return openFile();
                },
                // En ny, tom klasse, som slettes igen fra den gamle.
                async engangsKlasse() {
                    const from = openFile();
                    const screen = screenImage();
                    const known = classNames().map(c => c[0]);
                    await openMenu();
                    $('.glass-dropdown:not(.fade-slide-down-leave-active) .add-btn').click();
                    setValue(await until(() => $('.modal-overlay input'), 'Ny klasse'), `Tom ${Math.floor(rnd() * 1e6)}`);
                    (await button(/^Opret$/)).click();
                    const file = await until(() => classNames().map(c => c[0]).find(f => !known.includes(f)), 'den nye klasse');
                    await arrive(file);
                    fresh();
                    if (state.storedStandardGroups?.length || state.storedMatrixGroups?.length) problems.push('den nye klasse fik grupper');
                    const open = rnd() < 0.5;
                    const drop = async () => {
                        await clickClass(file, '.delete-btn');
                        (await button(/^Slet$/)).click();
                        await gone('.modal-overlay');
                        await until(() => !classNames().some(c => c[0] === file), 'slettet');
                    };
                    if (open) { await drop(); await until(() => state.currentClass && state.currentClass.filename !== file, 'en klasse'); await wait(60); }
                    if (openFile() !== from) { await clickClass(from); await arrive(from); }
                    if (!open) await drop();
                    if (screenImage() !== screen) problems.push(`en engangsklasse ændrede ${from}: ${diff(screen, screenImage())}`);
                    if (Object.keys(localStorage).some(k => k.includes(file) && !/recent_deletes/.test(k))) problems.push(`${file} blev liggende i lageret`);
                    return open ? 'slettet, mens den var åben' : 'slettet bagefter';
                },
            });
        }

        // Kolonnen selv kan ikke fortrydes: der sammenlignes ikke over disse.
        const SCHEMA = ['nyKolonne', 'sletKolonne'];
        const list = Object.keys(actions);
        const bag = [...list, 'fortryd', 'fortryd', 'gentag', 'papirkurv', 'efternoeler', 'nyElev', 'sletElev', 'celle',
            'aftale', 'dan', 'dan', 'regel', 'gemSession', 'gendanSession', 'gendanSession', 'gendanTekst', 'koersel',
            ...(twoClasses ? ['skiftKlasse', 'skiftKlasse', 'skiftKlasse', 'skiftKlasse', 'skiftKlasse', 'skiftKlasse', 'skiftKlasse', 'backup', 'overskriv', 'overskriv'] : [])];

        const log: string[] = [];
        const problems: string[] = [];
        // Navnet, hver elev sidst havde under "Vis:". En tømt celle giver et
        // spøgelse uden navn, og det er rigtigt.
        const lastName = new Map<string, string>();
        // En hentet session eller kørsel har navnet, som det stod på kortet
        // dengang, også når cellen var tom.
        let fetched = false;
        const check = () => {
            const rows = state.currentClass.data;
            const ids = rows.map((r: any) => String(r._rowId ?? ''));
            if (ids.some((id: string) => !id) || new Set(ids).size !== ids.length) problems.push('_rowId mangler eller står to gange');
            for (const [label, groups] of [['stam', state.storedStandardGroups], ['matrix', state.storedMatrixGroups]] as any) {
                const all = (groups || []).flatMap((g: any) => g.members);
                const seat = all.map(memberIdStr);
                if (new Set(seat).size !== seat.length) problems.push(`en elev står i to grupper (${label})`);
                for (const m of all) {
                    const known = ids.includes(memberIdStr(m));
                    if (known === isMemberGone(m, rows, studentById.value)) problems.push(`forkert spøgelses-mærke: ${JSON.stringify(m)}`);
                    if (!known && lastName.get(memberIdStr(m)) && memberDisplayName(m, rows, state.displayColumn, studentById.value) === '(uden navn)'
                        && !(fetched && m?.name === '(uden navn)')) problems.push(`et spøgelse uden navn (${label}): ${JSON.stringify(m)} hed "${lastName.get(memberIdStr(m))}", Vis: ${state.displayColumn}`);
                }
            }
            // Emnet på kortet og emnet i lageret er det samme.
            for (const [groups, prefix] of [[state.storedStandardGroups, 'S_'], [state.storedMatrixGroups, 'M_']] as any) {
                for (const g of groups || []) {
                    const card = String(g.topic || '') === 'MATRIX' ? '' : String(g.topic || '');
                    if (card !== String(getTopic(g.name, prefix) || '')) problems.push(`emnet på ${prefix}${g.name}: kortet "${card}", lageret "${getTopic(g.name, prefix)}"`);
                }
            }
            // Skal sammen og Undgå hinanden må ikke kunne stride mod hinanden.
            const everyone = rows.map((r: any) => ({ ...r, _excluded: false }));
            for (const ids of togetherComponents(state.currentClass.togetherGroups || [], everyone)) {
                for (const sep of state.currentClass.separations || []) {
                    if (ids.filter((id: string) => sep.ids.includes(id)).length > 1) problems.push(`Skal sammen og Undgå strider: ${ids} mod ${sep.ids}`);
                }
            }
            for (const r of rows) lastName.set(String(r._rowId), String(r[state.displayColumn] ?? '').trim());
            for (const id of state.selectedForAction) if (!ids.includes(String(id))) problems.push('markeret elev findes ikke');
            const cols = visible();
            if (new Set(cols).size !== cols.length) problems.push('en kolonne står to gange');
            for (const r of rows) {
                const own = Object.keys(r).filter(k => !k.startsWith('_')).sort().join('|');
                if (own !== [...cols].sort().join('|')) { problems.push(`rækken har [${own}], klassen [${cols}]`); break; }
            }
            if (!cols.includes(state.displayColumn)) problems.push(`Vis: står på ${state.displayColumn}`);
        };
        check();
        for (let i = 0; i < steps && !problems.length; i++) {
            const name = pick(bag) as string;
            const before = image(); const seatsBefore = seats(); const namesBefore = names();
            const top = state._undoStack[state._undoStack.length - 1];
            let note: any;
            try { note = await actions[name](); } catch (e) { problems.push(`${name}: ${e}`); }
            await wait(20);
            // Et skift til en forældet matrix danner den selv. Læreren kan
            // ikke trykke imens (overlægget), så turen venter også.
            await idle();
            if (note !== false && ['gendanSession', 'koersel'].includes(name)) fetched = true;
            log.push(`${name}${note === false ? ' (sprunget over)' : note === undefined ? '' : ` ${note}`}`);
            check();
            if (twoClasses) {
                noteToasts(); checkClosed();
                if (CLASS_ACTIONS.includes(name)) continue;   // et klasseskift tømmer fortryd
            }
            const same = (x: any, y: any) => JSON.stringify(x) === JSON.stringify(y);
            const newTop = state._undoStack[state._undoStack.length - 1];
            if (problems.length || note === false || ['fortryd', 'gentag', ...SCHEMA].includes(name) || newTop === top) {
                // Ændrede handlingen elevlisten uden et fortryd-trin?
                if (!problems.length && note !== false && newTop === top && !same(before, image())
                    && !['fortryd', 'gentag', 'gemSomKolonne', 'kortNavn', ...SCHEMA].includes(name)) problems.push(`${name} ændrede elevlisten uden at kunne fortrydes`);
                continue;
            }
            // Handlingen lagde ét trin: Fortryd giver det gamle, Gentag det nye.
            // nyElev er to trin (rækken og navnet), så dér ses kun Gentag.
            const after = image(); const seatsAfter = seats(); const namesAfter = names();
            if (same(before, after)) problems.push(`${name} lagde et tomt fortryd-trin (Vis: ${state.displayColumn})`);
            undo(); autoSave(); await wait(10); check();
            if (name !== 'nyElev' && !same(image(), before)) problems.push(`Fortryd af ${name} gav ikke det gamle: ${JSON.stringify(before)} blev ${JSON.stringify(image())}`);
            if (name === 'papirkurv' && (seats() !== seatsBefore || names() !== namesBefore)) problems.push(`Fortryd af papirkurv gav ikke pladsen tilbage: ${seatsBefore} blev ${seats()}, ${namesBefore} blev ${names()}`);
            if (name === 'sletElev' && names() !== namesBefore) problems.push(`Fortryd af sletElev: ${namesBefore} blev ${names()}`);
            redo(); autoSave(); await wait(10); check();
            if (!same(image(), after)) problems.push(`Gentag af ${name} gav ikke det nye`);
            if (twoClasses) checkClosed();
            if (seats() !== seatsAfter || names() !== namesAfter) problems.push(`Gentag af ${name} ændrede grupperne: ${namesAfter} blev ${names()}`);
        }
        return { log, problems: [...new Set(problems)] };
    }, { seed, steps, twoClasses });
}
