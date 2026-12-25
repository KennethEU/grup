// To faner og tre klasser i tilfældig rækkefølge (630. gennemsyn, 24/12 2026).
//
// Læreren har tit Grupper åben i to faner. Her vælger et frø (seed), hvilken
// fane der gør hvad: retter en celle, melder fraværende, flytter en elev, danner
// grupper, gemmer en session, skriver et emne, omdøber, skifter klasse, trykker
// "Arbejd her i stedet", genindlæser eller sletter og opretter en klasse. Af og
// til handler begge faner på samme tid. Navnene er opdigtede.
// Fra 632. gennemsyn også "Erstat elevlisten", backup og "Overskriv mine". Fra
// 634. også aftaler, regler, matrixgrupper, "Gendan" i Historik og "Importér som
// kopi" (posen er en anden, så et frø fra før giver nu en anden tur).
//
// Facit: hver rettelse, fanen fik lov til (den var ikke skrivebeskyttet), skal
// stå i lageret, når begge faner er i ro. Den fane, der har klassen, viser det
// samme som lageret, højst én fane kan rette i en klasse, og en klasse, der er
// åben et sted, kan rettes fra én af fanerne. En slettet klasse bliver væk.
//
// Kør (Vite på en ledig port; et frø tager ca. 20 sek., og de kører samtidig):
//   E2E_BASE_URL=http://localhost:5197 npx playwright test -c tools/tur.config.ts tur-to-faner --project=chromium
// Flere frø: FROE=100 FROE_ANTAL=20. Flere handlinger pr. frø: TRIN=60.
// VIS=1 skriver alle handlinger, også når frøet er grønt.
//
// Prøvet med ødelagte værn i en kopi (5 frø i Chromium). Den fanger: uden
// _repairLostWrites (classStore.js) 2 af 5, uden den nye læsning efter låsen
// (600., useClasses.js) 1 af 5, og uden at feltet gemmes, før låsen gives
// videre, 3 af 5. Den fanger IKKE et fjernet writeBlocked (classLock.js): en
// fane, der ikke hænger, forsøger slet ikke at skrive.
// Erstat og Overskriv mine (632., 10 frø i Chromium): når en låst klasse ikke
// afvises (backup.js) 6 af 10, når fanen beholder sin gamle klasse efter en
// gendannelse (ImportSection.vue) 5 af 10, når de elever, der bliver, får en ny
// række (replaceList.js) 6 af 10, og når den, der giver låsen fra sig, ikke gemmer
// først 4 af 10. Den fanger IKKE en manglende oprydning af klassens gamle grupper
// (cleanupClassStorage), og heller ikke en fane, der overtager klassen, mens de
// næste klasser gendannes: det prøves i e2e/gendan_anden_fane_overtager.spec.ts.
// Aftaler, matrix og kopi (634., 6 frø i Chromium): når "matrixen er forældet"
// ikke gemmes (storage.js) 2 af 6, når Gerne med én af ikke gemmes
// (classActions.js) 4 af 6, og når en gendannelse taber matrixen (backup.js) 4
// af 6. Fandt (frø 468): Import & backup lukkede, når den åbne klasse blev
// slettet i den anden fane (e2e/import_klasse_slettet.spec.ts).
// Turen venter, til et klasseskift er landet (12 til 50 ms). En rettelse i
// netop det øjeblik prøves i e2e/klasseskift_ventetid.spec.ts (631.).
import { test, expect, type Page } from '@playwright/test';
import { gotoAppReady } from '../e2e/helpers';

const FIRST = Number(process.env.FROE || 1);
const COUNT = Number(process.env.FROE_ANTAL || 4);
const STEPS = Number(process.env.TRIN || 36);

test.describe.configure({ mode: 'parallel' });

/** Én ting, læreren har ændret: `key` er stedet, `value` det, der skal stå. */
type Fact = { at: number, key: string, value: any };
type Result = { note: string, facts: Fact[], reseat?: string[], wipe?: { file: string, at: number, gone: boolean },
    // erstat: de udmeldte (`fil|slags|id`), hvis gamle rettelser ikke gælder mere
    dropped?: string[],
    // backup: filens tekst. overskriv: klasserne, kvitteringen siger er skrevet
    text?: string, restored?: { files: string[], at: number },
    // kopi: klassen fra backuppen og filnavnet, den fik
    copied?: { from: string, file: string, at: number } };

/** Alt om én klasse, som facit kender det: sted og værdi. */
function places(file: string, c: any, groups: any, history: any[]) {
    const id = (m: any) => String(m && typeof m === 'object' ? m.id : m);
    const out: Record<string, any> = { [`${file}|elever`]: (c.data || []).map((r: any) => r._rowId).join(',') };
    for (const r of c.data || []) {
        out[`${file}|vaek|${r._rowId}`] = !!r._excluded;
        for (const [k, v] of Object.entries(r)) if (!k.startsWith('_')) out[`${file}|celle|${r._rowId}|${k}`] = v;
    }
    for (const g of groups?.standard || []) for (const m of g.members) out[`${file}|plads|${id(m)}`] = g.name;
    for (const g of groups?.matrix || []) for (const m of g.members) out[`${file}|mplads|${id(m)}`] = g.name;
    out[`${file}|gammelMatrix`] = !!(groups?.matrix?.length && groups.matrixStale);
    for (const k of ['separations', 'togetherGroups', 'preferGroups']) for (const a of c[k] || []) out[`${file}|aftale|${k}|${a.ids.join(',')}`] = true;
    out[`${file}|regler`] = (c.rules || []).map((x: any) => `${x.type} ${x.column}`).join(', ');
    for (const t of c.topics || []) out[`${file}|emne|${t}`] = true;
    for (const h of history || []) out[`${file}|session|${h.name}`] = true;
    return out;
}

const CLASSES = ['Prøve A', 'Prøve B', 'Prøve C'];

function rng(seed: number) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Kør én handling i fanen. Kører i siden og svarer med det, der blev ændret. */
function act(page: Page, name: string, dice: number[], token: string, want = '', text = ''): Promise<Result> {
    return page.evaluate(async ({ name, dice, token, want, text }) => {
        const load = (p: string) => import(/* @vite-ignore */ `/src/${p}`);
        const { state, classStore } = (window as any).appDebug;
        const facts: any[] = [];
        const none = (why: string) => ({ note: `${name} (${why})`, facts });
        const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));
        const until = async (fn: () => any, what: string) => {
            for (let i = 0; i < 500; i++) { const v = fn(); if (v) return v; await wait(10); }
            throw new Error(`Ventede forgæves på ${what}`);
        };
        const at = () => performance.timeOrigin + performance.now();
        const $ = (sel: string) => document.querySelector(sel) as any;
        const pick = <T,>(list: T[], die: number): T => list[Math.floor(die * list.length)];
        const cls = state.currentClass;
        const file = cls?.filename;
        // Et rigtigt klik tager fokus fra feltet først. click() i koden gør ikke.
        const leaveCell = () => (document.activeElement as any)?.matches('td.cell-data') && (document.activeElement as any).blur();
        const mayEdit = () => state.currentClass?.filename === file && !state.classReadOnly;
        const fact = (key: string, value: any) => facts.push({ at: at(), key: `${file}|${key}`, value });
        const allClasses = () => JSON.parse(localStorage.getItem('grupdk_classes') || '[]');
        const openMenu = async () => {
            leaveCell();
            // Et klasseskift, der lander, lukker menuen. Så åbnes den igen.
            await until(() => {
                if ($('.class-trigger').getAttribute('aria-expanded') !== 'true') $('.class-trigger').click();
                return $('.glass-dropdown:not(.fade-slide-down-leave-active) .add-btn');
            }, 'klassemenuen');
            return [...document.querySelectorAll('.glass-dropdown:not(.fade-slide-down-leave-active) .class-list .class-item')] as any[];
        };
        const promptOk = async (text: string) => {
            const input = await until(() => $('.modal-overlay input[type="text"]'), 'navnefeltet');
            input.value = text; input.dispatchEvent(new Event('input', { bubbles: true }));
            await wait();
            ([...document.querySelectorAll('.modal-overlay button')] as any[])
                .find(b => /^(Gem|OK|Omdøb|Opret)/.test(b.textContent.trim())).click();
        };

        // Skiftet tager 12 til 50 ms (målt 24/12). Turen er hurtigere end en
        // lærer, så den venter, til klassen står der (eller 2 sek., for den
        // kan være slettet imens).
        const landed = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await wait(10); };
        if (name === 'skift') {
            const items = (await openMenu()).filter(el => !el.classList.contains('active'));
            if (!items.length) { $('.class-trigger').click(); return none('ingen andre'); }
            // Med `want` (et filnavn) skiftes der til netop den klasse.
            const wanted = allClasses().find((c: any) => c.filename === want)?.name;
            const item = items.find(el => el.querySelector('button.name').textContent === wanted) || pick(items, dice[0]);
            const btn = item.querySelector('button.name');
            const label = btn.textContent;
            btn.click();
            await landed(() => state.currentClass?.name === label);
            return { note: `skift til ${label}`, facts };
        }
        if (name === 'opret') {
            if (allClasses().length > 3) return none('nok klasser');
            await openMenu();
            const free = ['Prøve A', 'Prøve B', 'Prøve C', 'Prøve D'].filter(n => !allClasses().some((c: any) => c.name === n));
            const label = free.length ? pick(free, dice[0]) : token;
            const had = allClasses().map((c: any) => c.filename);
            $('.glass-dropdown .add-btn').click();
            await promptOk(label);
            const made = await until(() => allClasses().find((c: any) => !had.includes(c.filename)), 'den nye klasse');
            const madeAt = at();
            await landed(() => state.currentClass?.filename === made.filename);
            return { note: `opret ${label} (${made.filename})`, facts, wipe: { file: made.filename, at: madeAt, gone: false } };
        }
        if (name === 'slet') {
            if (allClasses().length < 3) return none('for få klasser');
            const items = await openMenu();
            const wanted = allClasses().find((c: any) => c.filename === want)?.name;
            const item = items.find(el => el.querySelector('button.name').textContent === wanted) || pick(items, dice[0]);
            const label = item.querySelector('button.name').textContent;
            const target = allClasses().find((c: any) => c.name === label);
            if (!target) return none('ikke fundet');
            item.querySelector('.delete-btn').click();
            const ok = await until(() => ([...document.querySelectorAll('.modal-overlay button')] as any[]).find(b => /^Slet/.test(b.textContent.trim())), 'Slet');
            const when = at();
            ok.click();
            await until(() => !allClasses().some((c: any) => c.filename === target.filename), 'sletningen');
            return { note: `slet ${label} (${target.filename})`, facts, wipe: { file: target.filename, at: when, gone: true } };
        }
        if (name === 'omdoeb') {
            const item = pick(await openMenu(), dice[0]);
            const label = item.querySelector('button.name').textContent;
            const target = allClasses().find((c: any) => c.name === label);
            if (!target) return none('ikke fundet');
            item.querySelector('.edit-btn').click();
            // Tiden FØR klikket: skriver den anden fane en backup oven i klassen
            // i samme øjeblik, er både det nye og backuppens navn i orden.
            const when = at();
            await promptOk(`Navn ${token}`);
            await wait(30);
            facts.push({ at: when, key: `${target.filename}|navn`, value: `Navn ${token}` });
            return { note: `omdøb ${target.filename} til ${token}`, facts };
        }
        const setValue = (el: any, value: string) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
        const button = (re: RegExp, within = '#app') => until(() => ([...document.querySelectorAll(`${within} button`)] as any[])
            .find(b => re.test(b.textContent.trim()) && !b.disabled), `knappen ${re}`);
        if (name === 'backup') {
            // Alle klasser, som Eksportér laver filen (autoSave er det første, knappen gør).
            leaveCell();
            const { autoSave } = await load('js/modules/classActions.js');
            const { exportClasses } = await load('js/modules/backup.js');
            await autoSave();
            const res = await exportClasses(allClasses().map((c: any) => c.filename));
            if (res.error) return none(res.error);
            return { note: `backup af ${res.data.map((c: any) => c.filename)}`, facts, text: JSON.stringify(res.data) };
        }
        if (name === 'kopi' && allClasses().length > 4) return none('nok klasser');
        if (name === 'kopi' || name === 'overskriv' || name === 'overskrivAaben' || name === 'overskrivOk') {
            const receipts = () => ([...document.querySelectorAll('.toast .toast-message')] as any[]).filter(t => /^Backup/.test(t.textContent));
            const had = allClasses().map((c: any) => c.filename);
            if (name !== 'overskrivOk') {
                leaveCell();
                state.navView = 'import'; state.importViewTab = 'import';
                (await button(/^Upload fil eller gendan backup/)).click();
                const input: any = await until(() => $('input[type=file]'), 'filfeltet');
                const dt = new DataTransfer();
                dt.items.add(new File([text], 'backup.json', { type: 'application/json' }));
                input.files = dt.files;
                input.dispatchEvent(new Event('change', { bubbles: true }));
                receipts().forEach(t => t.closest('.toast').querySelector('.toast-close').click());
                await until(() => !receipts().length, 'de gamle kvitteringer væk');
                (await button(/^Importér Filer/i)).click();
            }
            // Findes ingen af klasserne mere, spørges der ikke.
            await until(() => $('.collision-dialog[open]') || receipts().length, 'vinduet eller kvitteringen');
            if (name === 'overskrivAaben') return { note: 'gendan backup, vinduet står åbent', facts };
            if ($('.collision-dialog[open]')) (await button(name === 'kopi' ? /^Importér som kopi$/ : /^Overskriv mine$/, '.collision-dialog[open]')).click();
            const receipt = (await until(() => receipts()[0], 'kvitteringen')).textContent;
            const when = at();
            if (name === 'kopi') {
                // Er klassen slettet siden backuppen, kommer den ind under sit gamle filnavn.
                const from = JSON.parse(text)[0].filename;
                const now = allClasses().map((c: any) => c.filename);
                const made = now.find((f: string) => !had.includes(f) && f.startsWith(`${from.replace(/\.csv$/, '')}_restored_`))
                    || now.find((f: string) => f === from);
                if (!made) throw new Error(`Ingen kopi af ${from}: ${receipt} Før: ${had}. Nu: ${allClasses().map((c: any) => `${c.filename}=${c.name}`)}`);
                await landed(() => state.navView === 'class' && state.currentClass?.filename === made);
                return { note: `kopi af ${from}: ${made}`, facts, copied: { from, file: made, at: when } };
            }
            // Kvitteringen er løftet til læreren: en klasse, den siger er
            // afvist, skal være urørt, og resten skal være som i backuppen.
            const refused = (receipt.match(/åben i en anden fane: (.*?)\. Luk klassen/)?.[1] || '').split(', ').filter(Boolean);
            const nameHere = new Map(allClasses().map((c: any) => [c.filename, c.name]));
            const files = JSON.parse(text).map((c: any) => c.filename).filter((f: string) => !refused.includes(nameHere.get(f) as string));
            if (files.length) await landed(() => state.navView === 'class' && files.includes(state.currentClass?.filename));
            return { note: `overskriv ${files}${refused.length ? `, afvist: ${refused}` : ''}`, facts, restored: { files, at: when } };
        }
        if (!file) return none('ingen klasse');
        if (name === 'tagLaasen') {
            const btn: any = ([...document.querySelectorAll('.readonly-banner button')]).find((b: any) => /Arbejd her/.test(b.textContent));
            if (!btn) return none('kan rette i forvejen');
            btn.click();
            return { note: `Arbejd her i stedet, ${file}`, facts };
        }
        if (!mayEdit()) return none(`kan kun se ${file}`);

        // Fra her retter fanen i sin klasse.
        const show = async (tab: string) => {
            leaveCell();
            state.navView = 'class'; state.classViewTab = tab;
            // Turen går til matrixen for sig (danMatrix) og tilbage igen.
            if (state.activeView !== 'standard') { const { setViewMode } = await load('js/modules/groupActions.js'); setViewMode('standard'); }
            await until(() => !mayEdit() || $(tab === 'students' ? '#undo-btn' : '.recipe-bar'), `fanen ${tab}`);
            $('dialog.recipe-dialog[open]')?.close();
        };
        if (name === 'celle' || name === 'celleAaben') {
            await show('students');
            if (!mayEdit()) return none('mistede låsen');
            const cells = [...document.querySelectorAll('td.cell-data[contenteditable="true"]')] as any[];
            if (!cells.length) return none('ingen elever');
            const td = pick(cells, dice[0]);
            const before = JSON.stringify(state.currentClass.data);
            td.focus();
            td.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
            td.textContent = token;
            const row = td.closest('tr');
            const find = () => state.currentClass?.filename === file && state.currentClass.data
                .flatMap((r: any) => Object.entries(r).filter(([, v]) => v === token).map(([k]) => [String(r._rowId), k]))[0];
            if (name === 'celleAaben') {
                // Læreren står stadig i feltet. Kolonnen er cellens nøgle i Vue
                // (findes kun i Vites udviklingsudgave).
                fact(`celle|${row.dataset.rowId}|${(td as any).__vnode.key}`, token);
                return { note: `skriver ${token} i ${file} uden at forlade feltet`, facts };
            }
            td.blur();
            const hit = find();
            if (!hit) return JSON.stringify(state.currentClass.data) === before ? none('feltet tog den ikke') : none('ukendt celle');
            fact(`celle|${hit[0]}|${hit[1]}`, token);
            return { note: `celle ${file} ${hit.join('/')} = ${token}`, facts };
        }
        if (name === 'fravaer') {
            await show('students');
            if (!mayEdit()) return none('mistede låsen');
            const boxes = [...document.querySelectorAll('td .presence-toggle')] as any[];
            if (!boxes.length) return none('ingen elever');
            const was = new Map(state.currentClass.data.map((r: any) => [String(r._rowId), !!r._excluded]));
            pick(boxes, dice[0]).click();
            await wait();
            if (!mayEdit()) return none('mistede låsen');
            for (const r of state.currentClass.data) {
                if (!!r._excluded !== was.get(String(r._rowId))) fact(`vaek|${r._rowId}`, !!r._excluded);
            }
            return { note: `fravær ${file} ${facts.map(f => f.key.split('|')[2])}`, facts };
        }
        if (name === 'erstat' || name === 'erstatKlar' || name === 'erstatOk') {
            const pickReplace = async () => {
                // Sletter den anden fane klassen imens, forsvinder valget.
                const radio: any = await until(() => !mayEdit() || ([...document.querySelectorAll('label')] as any[])
                    .find(l => /Erstat elevlisten i/.test(l.textContent))?.querySelector('input'), 'Erstat');
                if (radio === true || radio.disabled) return false;
                radio.click();
                await until(() => !mayEdit() || $('.replace-preview'), 'udsnittet');
                return mayEdit();
            };
            if (name !== 'erstatOk') {
                // Omkring hver femte elev er udmeldt, og én er ny.
                const lines = state.currentClass.data.filter((_: any, i: number) => (dice[0] * 997 * (i + 1)) % 1 < 0.8).map((r: any) => String(r.Navn));
                if (lines.length < 5) return none('for få elever');
                lines.splice(Math.floor(dice[1] * lines.length), 0, `Ny ${token}`);
                leaveCell();
                state.navView = 'import'; state.importViewTab = 'import';
                const paste: any = await until(() => !mayEdit() || ([...document.querySelectorAll('#app button')] as any[])
                    .find(b => /Indsæt tekst \/ Excel/.test(b.textContent)), 'Indsæt tekst');
                if (paste === true) return none('mistede låsen');
                paste.click();
                const area = await until(() => !mayEdit() || $('textarea'), 'tekstfeltet');
                if (area === true) return none('mistede låsen');
                setValue(area, ['Navn', ...lines].join('\n'));
                if (!mayEdit() || !await pickReplace()) return none('mistede låsen');
                if (name === 'erstatKlar') return { note: `ny liste til ${file} sat ind`, facts };
            } else if (!$('textarea')?.value) return none('ingen liste sat ind');
            else if (!$('.replace-preview') && !await pickReplace()) return none('mistede låsen');
            const lines = $('textarea').value.split('\n').slice(1);
            // Udsnittet regnes om efter en kort pause.
            await wait(400);
            const ok: any = ([...document.querySelectorAll('#app button')] as any[]).find(b => /^Erstat elevlisten/.test(b.textContent.trim()));
            if (!mayEdit() || !ok || ok.disabled) return none('mistede låsen');
            const before = state.currentClass.data.map((r: any) => ({ ...r }));
            ok.click();
            await until(() => !mayEdit() || state.navView === 'class' || $('.error-message'), 'erstattet');
            if (!mayEdit()) return none('mistede låsen');
            const after = state.currentClass.data;
            if (after.map((r: any) => r.Navn).join() !== lines.join()) throw new Error(`Erstat gav ${after.map((r: any) => r.Navn)} for ${lines}`);
            // De, der bliver, skal have deres egen række. De nyes nummer kendes først nu.
            const ids = lines.map((n: string, i: number) => String(before.find((r: any) => r.Navn === n)?._rowId ?? after[i]._rowId));
            fact('elever', ids.join(','));
            lines.forEach((n: string, i: number) => fact(`celle|${ids[i]}|Navn`, n));
            const gone = before.map((r: any) => String(r._rowId)).filter((x: string) => !ids.includes(x));
            return { note: `erstat ${file}: ${gone.length} væk, ${ids.length - (before.length - gone.length)} ny`, facts,
                dropped: gone.flatMap((x: string) => ['celle', 'vaek', 'plads', 'mplads'].map(k => `${file}|${k}|${x}`)).concat(gone.map((x: string) => `${file}|aftale|${x}`)) };
        }
        const { memberIdStr } = await load('js/modules/students.js');
        const seat = (key = 'storedStandardGroups') => new Map((state[key] || []).flatMap((g: any) => g.members.map((m: any) => [memberIdStr(m), g.name])));
        const seatFacts = (matrix: boolean) => { for (const [id, g] of seat(matrix ? 'storedMatrixGroups' : undefined)) fact(`${matrix ? 'm' : ''}plads|${id}`, g); };
        const staleFact = () => fact('gammelMatrix', !!(state.storedMatrixGroups?.length && state.matrixGroupsStale));
        const idle = async () => { for (let i = 0; i < 1500 && state.isGenerating; i++) await wait(20); };
        if (name === 'danMatrix' || name === 'flytMatrix') {
            await show('groups');
            const { setViewMode } = await load('js/modules/groupActions.js');
            const { handleGenerate } = await load('js/modules/generation.js');
            const { moveMember } = await load('composables/useDragDrop.js');
            if (!mayEdit()) return none('mistede låsen');
            if (!state.storedStandardGroups?.length || (name === 'flytMatrix' && !state.storedMatrixGroups?.length)) return none('ingen grupper');
            const was = state.storedMatrixGroups;
            // Er matrixen forældet, danner skiftet den selv.
            const stale = was?.length && state.matrixGroupsStale;
            setViewMode('matrix');
            await idle();
            if (name === 'danMatrix' && !stale && mayEdit()) { handleGenerate(); await idle(); }
            if (!mayEdit()) return none('mistede låsen');
            const made = state.storedMatrixGroups !== was;
            if (made) { seatFacts(true); staleFact(); }
            let moved = '';
            if (name === 'flytMatrix' && !state.matrixGroupsStale) {
                const from: any = pick(state.storedMatrixGroups.filter((g: any) => g.members.length), dice[0]);
                const to: any = pick(state.storedMatrixGroups.filter((g: any) => g !== from), dice[1]);
                if (from && to) {
                    moved = memberIdStr(pick(from.members, dice[2]));
                    moveMember(from, to, moved);
                    fact(`mplads|${moved}`, to.name);
                }
            }
            $('dialog.recipe-dialog[open]')?.close();
            setViewMode('standard');
            if (!made && !moved) return none(`gav ingen ny matrix i ${file}`);
            return { note: `${name} ${file}${made ? ', dannet' : ''}${moved ? `, flyttede ${moved}` : ''}`, facts, reseat: made ? [`${file}|mplads|`] : [] };
        }
        const LISTS = ['separations', 'togetherGroups', 'preferGroups'];
        if (name === 'aftale') {
            await show('students');
            const actions = await load('js/modules/classActions.js');
            const { modalActions } = await load('js/modules/modalState.js');
            if (!mayEdit()) return none('mistede låsen');
            const keys = () => LISTS.flatMap(k => (state.currentClass[k] || []).map((a: any) => `aftale|${k}|${a.ids.join(',')}`)) as string[];
            const was = keys();
            // Højst tre aftaler, så Dan grupper kan gå op.
            if (was.length > 2 || (was.length && dice[0] < 0.3)) {
                const tab = pick(was, dice[1]).split('|')[1];
                modalActions.openAgreements(({ separations: 'separate', togetherGroups: 'together', preferGroups: 'prefer' } as any)[tab]);
                const cross = await until(() => !mayEdit() || $('.avoid-modal .btn-remove'), 'aftalerne');
                if (!mayEdit()) { state.showAgreementsModal = false; return none('mistede låsen'); }
                cross.click();
            } else {
                const ids = state.currentClass.data.map((r: any) => String(r._rowId)).sort((x: string, y: string) => ((dice[2] * 9973 * (x.charCodeAt(x.length - 1) + 1)) % 1) - ((dice[2] * 9973 * (y.charCodeAt(y.length - 1) + 1)) % 1)).slice(0, dice[1] < 0.7 ? 2 : 3);
                state.selectedForAction.clear();
                ids.forEach((x: string) => state.selectedForAction.add(x));
                const kind = Math.floor(dice[0] * 997) % 3;
                if (kind === 0) actions.handleSeparateAction();
                else if (kind === 1) actions.handleTogetherAction();
                else actions.handlePreferAction(ids[0], ids);
            }
            const now = keys();
            for (const k of now) if (!was.includes(k)) fact(k, true);
            for (const k of was) if (!now.includes(k)) fact(k, undefined);
            await wait(20);
            state.showAgreementsModal = false;
            state.selectedForAction.clear();
            if (!facts.length) return none('aftalen blev ikke lavet');
            return { note: `aftale ${file} ${facts.map(f => `${f.value ? '+' : '-'}${f.key.split('|').slice(2)}`)}`, facts };
        }
        if (name === 'regel') {
            await show('groups');
            const { autoSave } = await load('js/modules/classActions.js');
            if (!mayEdit()) return none('mistede låsen');
            const rules = state.currentClass.rules || [];
            // Kun regler, der aldrig stopper Dan grupper.
            state.currentClass.rules = rules.length > 1 ? rules.slice(1) : [...rules, { type: pick(['distribute', 'cluster'], dice[0]), column: pick(['Navn', 'Hold'], dice[1]), value: '' }];
            autoSave();
            const text = state.currentClass.rules.map((x: any) => `${x.type} ${x.column}`).join(', ');
            fact('regler', text);
            return { note: `regler ${file}: ${text}`, facts };
        }
        if (name === 'gendanSession') {
            await show('groups');
            const { restoreSession } = await load('js/modules/history.js');
            const { getHistory } = await load('js/modules/storage.js');
            const list = mayEdit() ? getHistory() : [];
            if (!list.length) return none('ingen sessioner');
            const entry: any = pick(list, dice[0]);
            const was = state.storedStandardGroups;
            restoreSession(entry.id);
            await wait(20);
            if (!mayEdit() || state.storedStandardGroups === was) return none(`gendan gav intet i ${file}`);
            seatFacts(false); seatFacts(true); staleFact();
            return { note: `gendan session ${entry.name} i ${file}`, facts, reseat: [`${file}|plads|`, `${file}|mplads|`] };
        }
        if (name === 'flyt') {
            await show('groups');
            const { moveMember } = await load('composables/useDragDrop.js');
            if (!mayEdit()) return none('mistede låsen');
            const groups = (state.storedStandardGroups || []).filter((g: any) => !g.locked);
            const from: any = pick(groups.filter((g: any) => g.members.length), dice[0]);
            const to: any = pick(groups.filter((g: any) => g !== from), dice[1]);
            if (!from || !to) return none('ingen grupper');
            const id = memberIdStr(pick(from.members, dice[2]));
            moveMember(from, to, id);
            if (seat().get(id) !== to.name) return none('blev ikke flyttet');
            fact(`plads|${id}`, to.name);
            return { note: `flyt ${file} ${id} til ${to.name}`, facts };
        }
        if (name === 'dan') {
            await show('groups');
            const { handleGenerate } = await load('js/modules/generation.js');
            if (!mayEdit()) return none('mistede låsen');
            const was = state.storedStandardGroups;
            handleGenerate();
            for (let i = 0; i < 1500 && state.isGenerating; i++) await wait(20);
            if (!mayEdit() || state.storedStandardGroups === was) return none(`gav ingen nye grupper i ${file}`);
            seatFacts(false); staleFact();
            return { note: `dan ${file}`, facts, reseat: [`${file}|plads|`] };
        }
        if (name === 'session') {
            const { saveCurrentSession } = await load('js/modules/history.js');
            if (!mayEdit() || !state.storedStandardGroups?.length) return none('ingen grupper');
            const res = saveCurrentSession(token, dice[0] < 0.6);
            if (!res) return none('ikke gemt');
            fact(`session|${token}`, true);
            return { note: `session ${token} i ${file}`, facts };
        }
        if (name === 'emne') {
            const { addClassTopic } = await load('js/modules/topicActions.js');
            await show('groups');
            if (!mayEdit() || (state.currentClass.topics || []).length > 5 || !addClassTopic(token)) return none('ikke tilføjet');
            fact(`emne|${token}`, true);
            return { note: `emne ${token} i ${file}`, facts };
        }
        throw new Error(`ukendt handling ${name}`);
    }, { name, dice, token, want, text });
}

/** Lageret, slået op på de samme steder som facit, og det fanen viser. */
function look(page: Page) {
    return page.evaluate(() => {
        const s = (window as any).appDebug.state;
        const id = (m: any) => String(m && typeof m === 'object' ? m.id : m);
        const places = (file: string, name: string, c: any, groups: any, history: any[]) => {
            const out: Record<string, any> = { [`${file}|navn`]: name, [`${file}|elever`]: (c.data || []).map((r: any) => r._rowId).join(',') };
            for (const r of c.data || []) {
                out[`${file}|vaek|${r._rowId}`] = !!r._excluded;
                for (const [k, v] of Object.entries(r)) if (!k.startsWith('_')) out[`${file}|celle|${r._rowId}|${k}`] = v;
            }
            for (const g of groups?.standard || []) for (const m of g.members) out[`${file}|plads|${id(m)}`] = g.name;
            for (const g of groups?.matrix || []) for (const m of g.members) out[`${file}|mplads|${id(m)}`] = g.name;
            out[`${file}|gammelMatrix`] = !!(groups?.matrix?.length && groups.matrixStale);
            for (const k of ['separations', 'togetherGroups', 'preferGroups']) for (const a of c[k] || []) out[`${file}|aftale|${k}|${a.ids.join(',')}`] = true;
            out[`${file}|regler`] = (c.rules || []).map((x: any) => `${x.type} ${x.column}`).join(', ');
            for (const t of c.topics || []) out[`${file}|emne|${t}`] = true;
            for (const h of history || []) out[`${file}|session|${h.name}`] = !!localStorage.getItem(`grupdk_session_${h.id}`);
            return out;
        };
        const read = (k: string) => JSON.parse(localStorage.getItem(k) || 'null');
        const stored: Record<string, any> = {};
        for (const c of read('grupdk_classes') || []) {
            Object.assign(stored, places(c.filename, c.name, c.content, read(`grupdk_groups_${c.filename}`), read(`grupdk_history_${c.filename}`)));
        }
        const c = s.currentClass;
        const file = c?.filename || null;
        return { stored, files: (read('grupdk_classes') || []).map((x: any) => x.filename), file, readOnly: !!s.classReadOnly,
            writing: document.activeElement?.matches('td.cell-data') ? document.activeElement.textContent : null,
            orphans: Object.keys(localStorage).filter(k => /^grupdk_(groups|topics|history)_/.test(k)).map(k => k.replace(/^grupdk_[a-z]+_/, '')),
            screen: file ? places(file, c.name, c, { standard: s.storedStandardGroups, matrix: s.storedMatrixGroups, matrixStale: s.matrixGroupsStale }, read(`grupdk_history_${file}`)) : {} };
    });
}

for (let seed = FIRST; seed < FIRST + COUNT; seed++) {
    test(`frø ${seed}: to faner, ${STEPS} trin`, async ({ context, browserName }) => {
        test.setTimeout(300000);
        const errors: string[] = [];
        const tabs = [await context.newPage(), await context.newPage()];
        let reloading = 0;
        tabs.forEach((p, i) => {
            const note = (t: string) => {
                if (/ResizeObserver loop/.test(t)) return;
                if (reloading && /access control checks|Importing a module script failed|NetworkError|dynamically imported/.test(t)) return;
                errors.push(`fane ${i}: ${t}`);
            };
            p.on('pageerror', e => note(String(e)));
            p.on('console', m => { if (m.type() === 'error') note(m.text()); });
        });
        await gotoAppReady(tabs[0]);
        await tabs[0].evaluate((names) => {
            const list = Array.from({ length: 9 }, (_, i) => `${['Adam', 'Berta', 'Carl', 'Dina', 'Erik', 'Frida', 'Georg', 'Hanne', 'Ivan'][i]} Prøve\t${'xy'[i % 2]}`);
            for (const n of names) (window as any).appDebug.classStore.createClass(n, `Navn\tHold\n${list.join('\n')}\n`, true);
        }, CLASSES);
        await tabs[0].reload();
        await expect(tabs[0].locator('.class-trigger')).toContainText('Prøve');
        await tabs[0].waitForTimeout(100);
        // Alle tre klasser har grupper fra start.
        for (let i = 0; i < CLASSES.length; i++) {
            if (i) {
                await tabs[0].locator('.class-trigger').click();
                await tabs[0].locator('.class-list').first().getByRole('button', { name: CLASSES[i], exact: true }).click();
                await expect(tabs[0].locator('.class-trigger')).toContainText(CLASSES[i]);
                await tabs[0].waitForTimeout(100);
            }
            expect((await act(tabs[0], 'dan', [0, 0, 0], '')).facts.length).toBe(10);
        }
        await gotoAppReady(tabs[1]);
        await expect(tabs[1].locator('.class-trigger')).toContainText('Prøve');

        const rnd = rng(seed);
        const log: string[] = [];
        const truth = new Map<string, Fact>();
        const deleted = new Map<string, number>();
        const wiped = new Map<string, number>();   // klassen er ny siden da
        let n = 0;
        const bag = ['celle', 'celle', 'celle', 'celleAaben', 'fravaer', 'fravaer', 'flyt', 'flyt', 'dan', 'session', 'emne',
            'omdoeb', 'skift', 'skift', 'skift', 'tagLaasen', 'tagLaasen', 'tagLaasen', 'genindlaes', 'opret', 'slet', 'erstat', 'backup', 'overskriv',
            'aftale', 'aftale', 'aftale', 'regel', 'danMatrix', 'danMatrix', 'flytMatrix', 'gendanSession', 'kopi'];
        let saved = '';   // den seneste backup-fil
        // Klassen er slettet, oprettet eller gendannet: det gamle gælder ikke mere.
        const reset = (file: string, at: number, gone: boolean) => {
            if ((wiped.get(file) ?? 0) > at) return false;
            for (const [k, f] of truth) if (k.startsWith(`${file}|`) && f.at <= at) truth.delete(k);
            wiped.set(file, at);
            if (gone) deleted.set(file, at); else deleted.delete(file);
            return true;
        };
        const step = async (tab: number, name = bag[Math.floor(rnd() * bag.length)], want = '') => {
            const dice = [rnd(), rnd(), rnd()];
            const token = `t${seed}x${++n}`;
            if (name === 'genindlaes') {
                reloading++;
                await tabs[tab].reload();
                await tabs[tab].waitForFunction(() => (window as any).appDebug?.classStore && document.querySelector('.class-trigger'));
                await tabs[tab].waitForTimeout(200);
                reloading--;
                log.push(`fane ${tab}: genindlæs`);
                return;
            }
            if ((name.startsWith('overskriv') || name === 'kopi') && !saved) name = 'backup';
            let from = saved;
            // Kopien er af én klasse: `want`, ellers en tilfældig.
            if (name === 'kopi') {
                const list = JSON.parse(saved);
                from = JSON.stringify([list.find((c: any) => c.filename === want) || list[Math.floor(dice[1] * list.length)]]);
            }
            const res = await act(tabs[tab], name, dice, token, want, name.startsWith('overskriv') || name === 'kopi' ? from : '')
                .catch((e) => { throw new Error(`fane ${tab}, ${name}: ${e.message}\n${all()}`); });
            log.push(`fane ${tab}: ${res.note}`);
            if (res.text) saved = res.text;
            if (res.wipe) reset(res.wipe.file, res.wipe.at, res.wipe.gone);
            if (res.restored) {
                const { files, at } = res.restored;
                for (const c of JSON.parse(from)) {
                    if (!files.includes(c.filename) || !reset(c.filename, at, false)) continue;
                    // Navnet er ikke med: har en anden klasse det nu, får den et tal bag.
                    for (const [key, value] of Object.entries(places(c.filename, c, c.groups, c.history))) {
                        const old = truth.get(key);
                        if (!old || old.at < at) truth.set(key, { at, key, value });
                    }
                }
            }
            if (res.copied && reset(res.copied.file, res.copied.at, false)) {
                const { file, at } = res.copied;
                const [c] = JSON.parse(from);
                for (const [key, value] of Object.entries(places(file, c, c.groups, c.history))) {
                    const old = truth.get(key);
                    if (!old || old.at < at) truth.set(key, { at, key, value });
                }
            }
            for (const gone of res.dropped || []) {
                const [file, sort, id] = gone.split('|');
                // En aftale med en udmeldt bliver kortere eller væk, og så kan
                // en fjernet aftale opstå igen. Resten af klassens aftaler står.
                if (sort === 'aftale') for (const [k, f] of truth) {
                    if (k.startsWith(`${file}|aftale|`) && (f.value === undefined || k.split('|')[3].split(',').includes(id))) truth.delete(k);
                }
            }
            for (const gone of res.dropped || []) for (const [k] of truth) if (k === gone || k.startsWith(`${gone}|`)) truth.delete(k);
            // Nye grupper: en fraværende har ingen plads mere.
            for (const start of res.reseat || []) for (const [k] of truth) if (k.startsWith(start)) truth.delete(k);
            for (const f of res.facts) {
                const old = truth.get(f.key);
                // Den anden fane slettede klassen imens.
                if (deleted.has(f.key.split('|')[0])) continue;
                if (f.at < (wiped.get(f.key.split('|')[0]) ?? 0)) continue;
                // <=: Firefox og WebKit har grove ure, så to ting i samme handling
                // kan have samme tidspunkt. Så gælder den sidste.
                if (!old || old.at <= f.at) truth.set(f.key, f);
            }
        };
        const openIn = (tab: number) => tabs[tab].evaluate(() => (window as any).appDebug.state.currentClass?.filename || '');
        const edit = () => ['celle', 'celleAaben', 'celleAaben', 'fravaer', 'flyt', 'aftale', 'regel', 'flytMatrix'][Math.floor(rnd() * 8)];
        // De farlige møder er sjældne, når alt er tilfældigt: uden scenerne
        // fangede turen ingen af de fire ødelagte værn (se øverst).
        const scenes: Record<string, (a: number, b: number) => Promise<void>> = {
            // Fane b tager klassen, lige efter fane a har rettet i den.
            async overtag(a, b) {
                if (await openIn(b) !== await openIn(a)) await step(b, 'skift', await openIn(a));
                await step(a, 'tagLaasen');
                await tabs[a].waitForTimeout(500);
                await step(a, edit());
                await step(b, 'tagLaasen');
                await tabs[b].waitForTimeout(rnd() < 0.5 ? 0 : 600);
                await Promise.all([step(a, edit()), step(b, edit())]);
            },
            // Fane a retter og forlader klassen, mens fane b åbner den.
            async byt(a, b) {
                const file = await openIn(a);
                if (await openIn(b) === file) await step(b, 'skift');
                await step(a, edit());
                // WebKit deler lageret lidt efter. Under pres så fane b det gamle,
                // når den åbnede klassen i samme øjeblik (0 af 48 uden pres).
                if (browserName === 'webkit') { await step(a, 'skift'); await tabs[a].waitForTimeout(400); await step(b, 'skift', file); }
                else await Promise.all([step(a, 'skift'), step(b, 'skift', file)]);
                await step(b, edit());
            },
            // Hver sin klasse, og begge gemmer hele klasselisten på samme tid.
            async samtidigeGem(a, b) {
                if (await openIn(a) === await openIn(b)) await step(b, 'skift');
                for (let i = 0; i < 4; i++) await Promise.all([step(a, 'fravaer'), step(b, rnd() < 0.7 ? 'fravaer' : 'omdoeb')]);
            },
            // Fane b gendanner en backup, mens fane a retter i en af klasserne.
            async gendanImens(a, b) {
                await step(b, 'backup');
                if (await openIn(b) === await openIn(a)) await step(b, 'skift');
                await step(a, edit());
                await Promise.all([step(a, edit()), step(b, 'overskriv')]);
                await step(a, edit());
            },
            // "Disse klasser findes allerede" står åbent i fane b, mens fane a
            // skifter klasse og retter. Bagefter går fane a måske videre.
            async vinduetStaarAabent(a, b) {
                await step(b, 'backup');
                await step(b, 'overskrivAaben');
                await step(a, 'skift');
                await step(a, edit());
                if (rnd() < 0.5) await step(a, 'skift');
                await step(b, 'overskrivOk');
                await step(b, edit());
            },
            // En kopi har de samme elever (`_rowId`) som sin klasse. Fanerne
            // retter i hver sin, og måske slettes den ene bagefter.
            async kopiVedSiden(a, b) {
                await step(a, 'danMatrix');
                await step(a, 'aftale');
                await step(a, 'backup');
                const file = await openIn(a);
                await step(b, 'kopi', file);
                const copy = await openIn(b);
                if (await openIn(a) !== file || copy === file) return;
                await Promise.all([step(a, 'dan'), step(b, 'danMatrix')]);
                await Promise.all([step(a, edit()), step(b, edit())]);
                if (rnd() < 0.7) await step(rnd() < 0.5 ? a : b, 'slet', rnd() < 0.5 ? file : copy);
                await step(b, edit());
            },
            // Fane a danner matrixen, mens fane b tager klassen.
            async matrixImens(a, b) {
                if (await openIn(b) !== await openIn(a)) await step(b, 'skift', await openIn(a));
                await step(a, 'tagLaasen');
                await tabs[a].waitForTimeout(500);
                if (rnd() < 0.5) await step(a, 'dan');
                await Promise.all([step(a, 'danMatrix'), step(b, 'tagLaasen')]);
                await tabs[b].waitForTimeout(600);
                await Promise.all([step(a, 'flytMatrix'), step(b, 'flytMatrix')]);
            },
            // Backuppen oven i fanens egen klasse, lige efter en rettelse. Den
            // anden fane vil måske have klassen i samme øjeblik.
            async overskrivEgen(a, b) {
                if (rnd() < 0.5) await step(a, 'backup');
                if (await openIn(b) !== await openIn(a)) await step(b, 'skift', await openIn(a));
                await step(a, 'tagLaasen');
                await tabs[a].waitForTimeout(500);
                await step(a, edit());
                if (rnd() < 0.5) await step(a, 'overskriv');
                else await Promise.all([step(a, 'overskriv'), step(b, 'tagLaasen')]);
                await Promise.all([step(a, edit()), step(b, edit())]);
            },
            // En ny elevliste er sat ind i fane a. Før knappen trykkes, retter
            // fane b i klassen og går igen. Rettelserne skal overleve.
            async erstatEfterAnden(a, b) {
                const file = await openIn(a);
                await step(a, 'erstatKlar');
                if (await openIn(b) !== file) await step(b, 'skift', file);
                await step(b, 'tagLaasen');
                await tabs[b].waitForTimeout(600);
                await step(b, edit());
                await step(b, 'skift');
                await tabs[a].waitForTimeout(rnd() < 0.5 ? 450 : 900);
                await step(a, 'erstatOk');
            },
        };
        const all = () => `frø ${seed}\n${log.join('\n')}`;
        const check = async () => {
            // Elevlisten gemmer 1 sek. efter tastetrykket, og låsen kan være
            // et sekund om at skifte hænder.
            await tabs[0].waitForTimeout(1900);
            const views = [await look(tabs[0]), await look(tabs[1])];
            const problems: string[] = [];
            views.forEach((v, i) => {
                for (const f of truth.values()) {
                    // Står læreren stadig i feltet, er det ikke gemt endnu.
                    if (views.some(w => w.writing === f.value)) continue;
                    if (JSON.stringify(v.stored[f.key]) !== JSON.stringify(f.value)) problems.push(`lageret (set fra fane ${i}): ${f.key} skulle være ${f.value}, er ${v.stored[f.key]}`);
                }
                for (const f of deleted.keys()) if (v.files.includes(f)) problems.push(`den slettede ${f} er tilbage (fane ${i})`);
                for (const f of v.orphans) if (!v.files.includes(f)) problems.push(`data om ${f} ligger i lageret uden en klasse (fane ${i})`);
                if (v.file && !v.files.includes(v.file)) problems.push(`fane ${i} viser den slettede ${v.file}`);
                if (!v.file || v.readOnly) return;
                for (const k of new Set([...Object.keys(v.screen), ...Object.keys(v.stored).filter(x => x.startsWith(`${v.file}|`))])) {
                    if (JSON.stringify(v.screen[k]) !== JSON.stringify(v.stored[k])) problems.push(`fane ${i} viser ${k} = ${v.screen[k]}, lageret har ${v.stored[k]}`);
                }
            });
            const [x, y] = views;
            if (x.file && x.file === y.file && x.readOnly === y.readOnly) problems.push(`begge faner ${x.readOnly ? 'kan kun se' : 'kan rette i'} ${x.file}`);
            if (x.file !== y.file) views.forEach((v, i) => { if (v.file && v.readOnly) problems.push(`fane ${i} kan kun se ${v.file}, som ingen anden har åben`); });
            expect(problems, all()).toEqual([]);
        };
        for (let i = 1; i <= STEPS; i++) {
            if (rnd() < 0.3) {
                const name = Object.keys(scenes)[Math.floor(rnd() * Object.keys(scenes).length)];
                const first = rnd() < 0.5 ? 0 : 1;
                log.push(`scene ${name}:`);
                await scenes[name](first, 1 - first);
            } else if (rnd() < 0.25) { log.push('samtidig:'); await Promise.all([step(0), step(1)]); } else await step(rnd() < 0.5 ? 0 : 1);
            if (rnd() < 0.5) await tabs[0].waitForTimeout(Math.floor(rnd() * 400));
            if (i % 4 === 0) { await check(); log.push('-- i ro --'); }
        }
        if (process.env.VIS) console.log(all());
        expect(errors, all()).toEqual([]);
    });
}
