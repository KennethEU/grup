
import { state } from './state.js';
import { escapeHtml } from './utils.js';
import { memberIdStr, memberDisplayName, isMemberAbsent, isMemberGone, buildStudentIndex } from './students.js';
import { groupDisplayName, groupShortName } from './groups.js';
import { groupTopic } from './groupTopic.js';
import { UI_NAMES } from './page.js';

// Så mange elever kan en gruppe have og stadig stå hel i én kolonne på én
// A4-side. Målt i Chromium (print-medie, A4) 11/12 2026: 36 elever med lange
// navne og oprindelse kunne være på én side, 38 kunne ikke. Safari (Macens
// WebKit, 400. gennemsyn) har mindre plads: en række med tre grupper på 31
// stod på første side under hovedet, tre på 32 blev skubbet til side 2, så
// side 1 stod tom. 30 giver luft til et emne under gruppenavnet.
// En højere gruppe får hele bredden og navnene i tre spalter (LONG_COLUMNS),
// så den kan rumme tre gange så mange og stadig stå hel på én side.
export const LONG_GROUP = 30;
export const LONG_COLUMNS = 3;

// Så høj kan en gruppe være og stadig stå hel på siden, talt i linjer à 24,5 px.
// De 30 elever gælder navne på én linje. Et langt emne som oprindelse
// ("Globalisering og ulighed i Danmark") kan ikke stå ved siden af navnet og
// rykker ned under det, så eleven fylder halvanden linje. En matrixgruppe på
// 27 var derfor for høj til siden, og de sidste elever stod øverst på den
// næste uden gruppenavn (599. gennemsyn, i alle tre browsere). Emnet under
// gruppenavnet tæller med. Målt i Chromium, Firefox og Macens WebKit, som er
// den strammeste: 35 linjer på en ny side og 33 på side 1, hvor dokumentets
// hoved tager plads. Med mere bliver hele rækken skubbet til næste side, og
// overskriften står alene tilbage.
export const LONG_LINES = 35.2;
export const LONG_LINES_FIRST_PAGE = 33;

// Tallene følger stilen herunder: en kolonne er (A4 minus margener minus to
// mellemrum) / 3 = 214 px, navnet er 13 px og oprindelsen 10 px skrift. En
// elev på én linje er 24,5 px høj og tæller 1. En navnelinje mere er 17,5 px,
// og en linje med oprindelse er 13,5 px.
const COLUMN_PX = 214;
const EXTRA_NAME_LINE = 17.5 / 24.5;
const ORIGIN_LINE = 13.5 / 24.5;
const TOPIC_LINE = 16 / 24.5;

// Cirka så bred er teksten i Plus Jakarta Sans. Et skøn er nok: grænsen har
// luft, og et rigtigt mål kræver, at skriften er hentet.
function textPx(text, fontPx) {
    let em = 0;
    for (const ch of text) {
        if (/[ijlI1.,' -]/.test(ch)) em += 0.27;
        else if (/[frtJ]/.test(ch)) em += 0.38;
        else if (/[mwæMWÆOQØG]/.test(ch)) em += 0.9;
        else em += /\p{Lu}/u.test(ch) ? 0.68 : 0.6;
    }
    return em * fontPx;
}

/**
 * Hvor meget en elev fylder på papiret, i linjer (1 = navn og oprindelse på
 * én linje).
 * @param {string} name  navnet
 * @param {string} note  "fraværende", "ikke i klassen" eller ''
 * @param {string} origin  stamgruppens emne eller korte navn, eller ''
 */
export function printedLines(name, note, origin) {
    const nameWidth = textPx(name, 13) + (note ? textPx(` ${note}`, 10) : 0);
    const nameLines = Math.max(1, Math.ceil(nameWidth / COLUMN_PX));
    let lines = 1 + (nameLines - 1) * EXTRA_NAME_LINE;
    if (origin) {
        const originWidth = textPx(origin, 10);
        // 8 px er luften mellem navnet og oprindelsen (column-gap).
        if (nameLines > 1 || nameWidth + 8 + originWidth > COLUMN_PX) {
            lines += Math.ceil(originWidth / COLUMN_PX) * ORIGIN_LINE;
        }
    }
    return lines;
}

const linesOf = (members) => members.reduce((total, m) => total + m.lines, 0);
// Emnet under gruppenavnet (12 px skrift), i de samme linjer.
const topicLines = (topic) => Math.ceil(textPx(topic, 12) / COLUMN_PX) * TOPIC_LINE;
// Kan eleverne stå under hinanden i én kolonne på én side med plads til room linjer?
const fitsColumn = (members, room) => members.length <= LONG_GROUP
    && linesOf(members) <= room;

// Del en liste i stykker på højst "size", i samme rækkefølge.
function chunks(items, size) {
    const out = [];
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
    return out;
}

/**
 * En lang gruppe som blokke med op til tre spalter. Antallet af blokke er det
 * mindste, hvor hver spalte kan stå på én side.
 * @param {{html: string, lines: number}[]} members
 * @param {number} room  så mange linjer er der plads til i en spalte
 * @returns {{html: string, lines: number}[][][]}
 */
function longBlocks(members, room) {
    for (let count = 1; ; count++) {
        const blocks = chunks(members, Math.ceil(members.length / count))
            .map(part => chunks(part, Math.ceil(part.length / LONG_COLUMNS)));
        // En spalte med én elev kan ikke blive kortere, så løkken stopper altid.
        if (blocks.flat().every(column => column.length === 1 || fitsColumn(column, room))) return blocks;
    }
}

// Udskriften (Del → "Udskriv / gem som PDF").
// Åbner et nyt vindue med stamgrupperne og matrixen sat op som et DOKUMENT:
// et hoved med klassen, datoen og omfanget, og grupperne adskilt af tynde
// streger. Sort og gråt med vilje: Chrome printer uden baggrundsfarver som
// standard, og mange skoleprintere er sort-hvide. Emnet står som tekst under
// gruppenavnet, og matrixens oprindelse som diskret grå tekst.
export function openOverview() {
    // En forældet matrix hører til de FORRIGE stamgrupper. Den ligger stadig
    // i state (til læreren danner den igen, se matrixGroupsStale), men den
    // kommer ikke med på papiret under de nye stamgrupper.
    const matrixGroups = state.matrixGroupsStale ? null : state.storedMatrixGroups;
    const standardGroups = state.storedStandardGroups;
    if (!standardGroups && !matrixGroups) {
        window.notifyInfo(`Tryk ${UI_NAMES.generate} først, så der er grupper at udskrive.`);
        return;
    }

    const data = state.currentClass?.data;
    // Ét opslagskort over elevlisten, bygget én gang, så hvert navn og hvert
    // fraværs-tjek ikke gennemløber hele den reaktive elevliste. Samme svar
    // som gruppekortene (studentById i lookups.js).
    const byId = buildStudentIndex(data);

    // Object.create(null): nøglerne er medlems-id'er, og i ældre grupper er
    // de elevNAVNE. Et almindeligt objekt ville svare på "constructor" med en
    // arvet funktion, og eleven fik maskinkode på papiret.
    const studentTopicMap = Object.create(null);
    const standardGroupMap = Object.create(null);

    // Et medlem bæres rundt som _rowId. Id'et er NØGLEN (opslag i de to maps
    // nedenfor), navnet er det, der skal STÅ på papiret. De to må ikke bytte
    // plads, ellers udskriver vi "r7" i stedet for "Anna".
    const memberId = (m) => memberIdStr(m);
    const memberName = (m) => memberDisplayName(m, data, state.displayColumn, byId);

    // AL bruger-tekst går igennem den, også emner og klassens navn.
    const esc = (str) => escapeHtml(String(str || ''));

    // Et emne, eller ''. 'MATRIX' og 'M_' er pladsholdere på et matrixkort
    // uden emne, ikke emner.
    const topicOf = (g, prefix) => groupTopic(g, prefix);

    // Fraværende elever står stadig i gruppen (kun papirkurven fjerner dem),
    // men de skal ikke stå på papiret som om de er der. Samme regel som på
    // gruppekortet: se isMemberAbsent() i students.js.
    const memberAbsent = (m) => isMemberAbsent(m, data, byId);
    // En udmeldt elev (forslag W1) står med navn, men tydeligt markeret.
    const memberNote = (m) => {
        if (isMemberGone(m, data, byId)) return 'ikke i klassen';
        return memberAbsent(m) ? 'fraværende' : '';
    };
    const memberLine = (m) => {
        const name = esc(memberName(m));
        const note = memberNote(m);
        return note
            ? `<span class="name"><span class="absent">${name}</span> <span class="absent-note">${note}</span></span>`
            : `<span class="name">${name}</span>`;
    };

    (standardGroups || []).forEach(g => {
        const topic = topicOf(g, 'S_');
        (g.members || []).forEach(m => {
            const cleanM = memberId(m);
            // Står en elev i to stamgrupper, gælder den første, som i Kopiér
            // og Excel (buildGroupTable i groupExport.js).
            if (cleanM in standardGroupMap) return;
            studentTopicMap[cleanM] = topic;
            standardGroupMap[cleanM] = groupShortName(g.name);
        });
    });

    // Gruppens navn og emnet under det. "fortsat" på et stykke af en lang
    // gruppe, der er delt (se groupBlock).
    const head = (g, topic, continued = false) =>
        `<h3>${esc(groupDisplayName(g.name))}${continued ? ' <span class="cont">(fortsat)</span>' : ''}</h3>`
        + (topic ? `<p class="topic">${esc(topic)}</p>` : '');
    // role="list": Safari (VoiceOver) regner en liste med "list-style: none"
    // for almindelig tekst og siger hverken "liste" eller hvor mange elever,
    // der er i gruppen.
    const list = (items) => `<ul role="list">${items.join('')}</ul>`;

    // Én gruppe: navnet, emnet (hvis der er et) og eleverne. I matrixen står
    // stamgruppens emne (eller dens forkortede navn) ude til højre.
    //
    // Eleverne regnes for hele runden først (membersOf), for er én gruppe for
    // høj, skal de andre store grupper have samme form (se rows).
    const membersOf = (g, withOrigin) => {
        // Hver elev som én <li>, færdig HTML, og hvor meget den fylder.
        return (g.members || []).map(m => {
            let origin = '';
            let text = '';
            if (withOrigin) {
                const id = memberId(m);
                text = studentTopicMap[id] || standardGroupMap[id] || '';
                // "fra" står kun for skærmlæseren: uden det læses linjen
                // "Anna Klimapolitik", som om emnet var en del af navnet.
                if (text) origin = `<span class="origin"><span class="sr-only">fra </span>${esc(text)}</span>`;
            }
            return {
                html: `<li>${memberLine(m)}${origin}</li>`,
                lines: printedLines(String(memberName(m) || ''), memberNote(m), text),
            };
        });
    };
    const memberList = (items) => list(items.map(item => item.html));
    const groupBlock = (g, prefix, members, room, asLong) => {
        const topic = topicOf(g, prefix);
        if (members.length === 0) {
            return [{ long: false, html: `<div class="group">${head(g, topic)}${list(['<li class="empty">Ingen elever</li>'])}</div>` }];
        }
        if (!asLong) {
            return [{ long: false, html: `<div class="group">${head(g, topic)}${memberList(members)}</div>` }];
        }
        // En lang gruppe kan ikke stå hel i én kolonne. Før blev den delt
        // over to sider af browseren, og eleverne øverst på næste side stod
        // uden gruppenavn over (365. gennemsyn). Nu får den hele bredden og
        // navnene i tre spalter, så den står hel på én side. Er den for lang
        // til selv det (højst 90 elever), deles den her i lige store stykker, og
        // hvert stykke efter det første hedder "Gruppe 3 (fortsat)".
        //
        // De tre spalter er tre lister i HTML'en, ikke CSS-spalter
        // ("columns: 3"): Safari udskriver CSS-spalter som én lang spalte,
        // og gruppen løb så over tre sider (400. gennemsyn, målt med Macens
        // WebKit). Spalterne fyldes oppefra og ned, som før.
        return longBlocks(members, room).map((columns, b) => ({
            long: true,
            html: `<div class="group long">${b === 0 ? head(g, topic) : head(g, '', true)}<div class="cols">${columns.map(memberList).join('')}</div></div>`,
        }));
    };

    // Grupperne i rækker af tre, skrevet i HTML'en. Hver række er én blok,
    // der ikke må deles over to sider. Før stod grupperne i ét stort
    // CSS-gitter, og Safari deler et gitter midt i en gruppe: gruppenavnet
    // stod nederst på siden og eleverne øverst på den næste, og en linje
    // kunne blive skåret over (400. gennemsyn). En lang gruppe får sin egen
    // række over hele bredden, og grupperne efter den fortsætter i en ny række,
    // ligesom i det gamle gitter.
    const rows = (groups, prefix, withOrigin, firstPage) => {
        const members = groups.map(g => membersOf(g, withOrigin));
        const lines = firstPage ? LONG_LINES_FIRST_PAGE : LONG_LINES;
        const room = groups.map(g => lines - topicLines(topicOf(g, prefix)));
        // Matrixgrupper er næsten lige store. Er én af dem for høj til en
        // kolonne, får de andre store grupper også hele bredden. Ellers stod
        // de alene i hver sin høje række, og tre grupper på 30 fyldte tre
        // sider i stedet for én eller to. Små grupper bliver i rækker af tre.
        const anyLong = members.some((m, i) => !fitsColumn(m, room[i]));
        const asLong = members.map((m, i) => !fitsColumn(m, room[i]) || (anyLong && linesOf(m) > room[i] / 2));
        const out = [];
        let row = [];
        const flush = () => {
            if (row.length) out.push(`<div class="row">${row.join('')}</div>`);
            row = [];
        };
        groups.forEach((g, i) => groupBlock(g, prefix, members[i], room[i], asLong[i]).forEach(block => {
            if (block.long) {
                flush();
                out.push(`<div class="row long">${block.html}</div>`);
            } else {
                row.push(block.html);
                if (row.length === 3) flush();
            }
        }));
        flush();
        return out.join('');
    };

    // Omfanget i hovedet: "28 elever · 7 stamgrupper · 3 matrixgrupper".
    // Hver elev tælles én gang, selv om eleven står i både en stamgruppe og
    // en matrixgruppe (et Set). Begge sæt gennemløbes: en efternøler, der er
    // tilføjet i matrixen, står kun dér, og hovedet sagde så "27 elever"
    // over 28 navne (lærertur 397. gennemsyn).
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const counted = new Set();
    [...(standardGroups || []), ...(matrixGroups || [])].forEach(g =>
        (g.members || []).forEach(m => {
            // Udmeldte tælles ikke med i klassens elevtal.
            if (!isMemberGone(m, data, byId)) counted.add(memberId(m));
        }));
    const absentCount = [...counted].filter(id => isMemberAbsent(id, data, byId)).length;
    // Hver del i sit eget span, der ikke må brydes, så et langt klassenavn
    // ikke deler linjen midt i "4 / matrixgrupper".
    // Datoen og omfanget står i hver sin div (ikke adskilt af et <br>), så
    // en skærmlæser ikke læser dem i ét: "4. november 2026 12 elever".
    const meta = [
        plural(counted.size, 'elev', 'elever'),
        standardGroups ? plural(standardGroups.length, 'stamgruppe', 'stamgrupper') : null,
        matrixGroups ? plural(matrixGroups.length, 'matrixgruppe', 'matrixgrupper') : null,
        absentCount ? `${absentCount} fraværende` : null,
    ].filter(Boolean).map(part => `<span class="meta-part">${esc(part)}</span>`).join(' · ');

    // Skriften hentes fra grup.dk selv, aldrig fra en tredjepart, ligesom
    // resten af siden (/fonts/fonts.css).
    //
    // Vinduet er about:blank, så en relativ sti ville pege på ingenting i
    // nogle browsere. Derfor den fulde adresse.
    const fontHref = `${window.location.origin}/fonts/fonts.css`;
    // Udskriv-knappens handling ligger i en fil fra grup.dk (public/udskriv.js),
    // ikke i et onclick i HTML'en: en Content-Security-Policy uden
    // 'unsafe-inline' ville afvise det (forslag 405.). Fuld adresse af samme
    // grund som skrifttyperne.
    const printScript = `${window.location.origin}/udskriv.js`;

    // Dato på papiret. En udskrevet gruppeliste ligger i en mappe eller på et
    // bord sammen med den forrige, og uden datoen kan læreren ikke se hvilken
    // runde hen står med. Skrives på lærerens eget sprog og tidszone.
    const printDate = new Date().toLocaleDateString('da-DK', {
        day: 'numeric', month: 'long', year: 'numeric'
    });

    const win = window.open('', '_blank');
    if (!win) {
        window.notifyError("Popup blev blokeret af browseren. Tillad popups for at se oversigten.");
        return;
    }
    // Siger vi ikke hvorfor, ligner en udskrift uden matrix en fejl.
    if (!matrixGroups && state.storedMatrixGroups && state.storedMatrixGroups.length) {
        window.notifyInfo(`Matrixgrupperne er ikke med på oversigten: de er dannet ud fra dine forrige stamgrupper. Gå til ${UI_NAMES.matrix}, og tryk ${UI_NAMES.generateMatrix}.`);
    }
    const title = esc(state.currentClass ? state.currentClass.name : 'Klasse');
    // "Runde 1/2" giver kun mening, når der ER to runder på papiret.
    const both = !!(standardGroups && matrixGroups);

    // BEMÆRK: alt herunder ligger i en template-streng, så der må IKKE stå et
    // backtick i CSS-kommentarerne, heller ikke omkring et egenskabsnavn.
    // "npm run check" melder det som "Missing semicolon", en besked der peger
    // et helt andet sted hen end årsagen. Brug anførselstegn.
    let html = `
     <!DOCTYPE html>
     <html lang="da">
     <head>
        <meta charset="utf-8">
        <title>Gruppeoversigt: ${title}</title>
        <link href="${fontHref}" rel="stylesheet">
        <style>
            @page { size: A4; margin: 14mm 14mm 16mm; }
            * { box-sizing: border-box; }
            body { font-family: 'Plus Jakarta Sans', system-ui, sans-serif; color: oklch(0.2 0 0); background: oklch(1 0 0); margin: 0; padding: 32px; font-size: 13px; }

            /* Hovedet: klassen til venstre, datoen og omfanget til højre. */
            .doc-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; padding-block-end: 10px; border-block-end: 2px solid oklch(0.2 0 0); margin-block-end: 22px; }
            .doc-title { min-inline-size: 0; }
            .kicker { display: block; margin-block-end: 3px; font-size: 10px; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: oklch(0.5 0 0); }
            h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.01em; line-height: 1.2; overflow-wrap: break-word; }
            .meta { flex: 0 1 auto; max-inline-size: 45%; font-size: 11px; line-height: 1.5; color: oklch(0.45 0 0); text-align: end; }
            .meta-part { white-space: nowrap; }

            /* Afsnittets overskrift står aldrig alene nederst på en side. */
            h2 { break-after: avoid; margin: 0 0 12px; font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: oklch(0.45 0 0); }
            section.mtx { margin-block-start: 28px; }
            /* En række med op til tre grupper. Rækken er en blok, der ikke
               deles over to sider (det overholder også Safari, som deler et
               gitters celler). minmax(0, 1fr): uden nul-minimum kunne et
               langt ord i én gruppe gøre dens kolonne bredere end de to andre. */
            .row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 22px; break-inside: avoid; }
            .row + .row { margin-block-start: 20px; }
            .row.long { display: block; }

            /* En gruppe: tynd streg foroven, navnet, emnet, eleverne. */
            .group { break-inside: avoid; min-inline-size: 0; border-block-start: 1px solid oklch(0.2 0 0); padding-block-start: 7px; }
            /* En lang gruppe (se LONG_GROUP og LONG_LINES) står over hele bredden med
               navnene i tre lister side om side, så den kan holdes samlet på
               én side. Listerne er delt i HTML'en, ikke med CSS-spalter, som
               Safari udskriver som én spalte. */
            .cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 22px; }
            .cont { font-weight: 500; color: oklch(0.45 0 0); }
            .group h3 { margin: 0; font-size: 14px; font-weight: 700; }
            /* Emnet er dét gruppen skal ARBEJDE med — det må aldrig klippes.
               Det stod før i et mærkat med max-width og ellipsis, og
               "Globalisering og ulighed i Danmark" blev til "Globalisering
               og ..." på papiret. Nu er det en almindelig linje, der ombryder
               mellem ord. */
            .topic { margin: 1px 0 0; font-size: 12px; font-weight: 500; line-height: 1.35; color: oklch(0.4 0 0); overflow-wrap: break-word; }
            ul { list-style: none; margin: 8px 0 0; padding: 0; }
            /* flex-wrap: kan navnet og oprindelsen ikke stå på samme linje,
               rykker oprindelsen ned under navnet, højrestillet. Så bliver
               NAVNET aldrig klemt — i forslaget uden wrap blev "Sebastian
               Holm" delt over to linjer af "Globalisering og ulighed". */
            li { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; padding-block: 3px; border-block-end: 1px solid oklch(0.9 0 0); line-height: 1.35; }
            li:last-child { border-block-end: 0; }
            /* Et navn bredere end hele kolonnen (ét langt ord) må brydes
               hvor som helst — ellers ville det stikke ud over kanten. */
            .name { min-inline-size: 0; overflow-wrap: anywhere; }
            /* break-word, IKKE anywhere: oprindelsen ombryder mellem ORD, så
               "Klimapolitik" aldrig bliver til "Klimapo / litik". */
            .origin { margin-inline-start: auto; font-size: 10px; color: oklch(0.45 0 0); text-align: end; overflow-wrap: break-word; }
            .absent { color: oklch(0.5 0 0); text-decoration: line-through; }
            .absent-note { font-size: 10px; font-style: italic; color: oklch(0.45 0 0); }
            li.empty { font-style: italic; color: oklch(0.55 0 0); }

            .no-print { margin-block-start: 28px; text-align: center; }
            .print-btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 16px; font: inherit; font-size: 13px; cursor: pointer; background: oklch(0.2 0 0); color: oklch(1 0 0); border: none; border-radius: 6px; }
            /* En mørk ring med luft om den mørke knap. Browserens egen ring
               var blå i Chrome og hvid (usynlig på det hvide papir) i Firefox. */
            .print-btn:focus-visible { outline: 2px solid oklch(0.2 0 0); outline-offset: 3px; }
            /* Kun for skærmlæseren (fx "fra" foran oprindelsen). */
            .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
            @media print {
                body { padding: 0; }
                /* Sideskiftet giver kun mening, når der står stamgrupper FØR
                   matrixafsnittet. Er matrix det eneste på siden, ville det
                   skubbe hele udskriften ned og efterlade en blank forside. */
                .mtx.after-std { break-before: page; margin-block-start: 0; }
                .no-print { display: none; }
            }
        </style>
     </head>
     <body>
        <header class="doc-head">
            <div class="doc-title"><span class="kicker">Gruppeoversigt</span><h1>${title}</h1></div>
            <div class="meta"><div>${esc(printDate)}</div><div>${meta}</div></div>
        </header>
        <main>
        ${standardGroups ? `<section class="std"><h2>${both ? 'Runde 1 · ' : ''}Stamgrupper</h2>
        ${rows(standardGroups, 'S_', false, true)}
        </section>` : ''}
        ${matrixGroups ? `<section class="mtx${standardGroups ? ' after-std' : ''}"><h2>${both ? 'Runde 2 · ' : ''}Matrixgrupper</h2>
        ${rows(matrixGroups, 'M_', true, !standardGroups)}
        </section>` : ''}
        </main>
        <div class="no-print">
            <button type="button" class="print-btn"><svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/></svg> Udskriv</button>
        </div>
        <script src="${printScript}"></script>
     </body>
     </html>
     `;
    win.document.write(html);
    win.document.close();
}
