// tooltip.js: appens eget værktøjstip. Overtager `title` på alle elementer og
// viser teksten i ét fælles tip, både ved mus og tastatur.

export function initGlobalTooltip() {
    const tooltipEl = document.createElement('div');
    tooltipEl.className = 'custom-tooltip';
    tooltipEl.id = 'global-tooltip';
    // Tippet viser også tips til knapperne I et vindue, så det må ikke blive
    // inert sammen med siden bagved (se syncInert i useModalFocus.js).
    tooltipEl.setAttribute('data-modal-keep', '');
    document.body.appendChild(tooltipEl);

    let activeTooltipTarget = null;

    // Er et træk-og-slip i gang? Så vises intet tip (se dragstart nedenfor).
    let dragInProgress = false;

    // Se hideTooltipIfGone() nedenfor. Kører KUN, mens et tip er fremme, så den
    // ikke lytter med på en app, der tegner om hele tiden.
    let goneWatcher = null;

    // Tager musevejens to lyttere (følg musen + ryd op ved mouseleave) af det
    // element, de sidder på. Der findes højst ÉT sådant par ad gangen, og det
    // husker selv sit element.
    //
    // Lytterne tages af, uanset HVORDAN tippet skjules (dækket af et vindue,
    // elementet forsvandt, tastaturet tog over). Ellers bliver de siddende:
    // følgeren regner position ud ved hver musebevægelse, et nyt mouseover
    // lægger et par mere oveni, og en gammel følger kan skrive sin tekst ind i
    // det tip, der hører til elementet med fokus.
    let detachMouse = null;

    function detachMouseListeners() {
        if (detachMouse) {
            detachMouse();
            detachMouse = null;
        }
    }

    // Flytter en almindelig `title` over i `data-tooltip`, så appen selv
    // bestemmer, hvordan tippet tegnes.
    //
    // Tilgængelighed: når `title` fjernes, mister en ikon-knap, der kun havde
    // den, sit navn. Derfor spejles teksten i `aria-label` (medmindre der
    // allerede står et), så navnet bliver stående for skærmlæsere,
    // stemmestyring og Windows' højkontrast-tilstand.
    //
    // Skifte-knapper har en `title`, der ÆNDRER SIG med tilstanden
    // (":title=allLocked ? 'Lås alle op' : 'Lås alle'"). De labels, appen SELV
    // har sat, markeres derfor (data-tooltip-label="auto") og holdes i sync.
    // Et aria-label skrevet i skabelonen er komponentens eget og overskrives
    // aldrig.
    //
    // KUN IKON-KNAPPER. Et `aria-label` vinder over elementets egen tekst, så
    // en knap med skrift ville skifte navn til tippets tekst, og fx elevens
    // navn på en elevrække ville forsvinde fra tilgængelighedstræet. Navnet
    // skal indeholde de ord, der står på knappen, ellers finder stemmestyring
    // ("klik Generér") ingenting (WCAG 2.5.3).
    //
    // Har elementet tekst, ER teksten navnet, og så røres intet.
    function hasOwnText(el) {
        return (el.textContent || '').trim().length > 0;
    }

    function syncAutoLabel(el, titleText) {
        const isOurs = el.dataset.tooltipLabel === 'auto';
        if (hasOwnText(el)) {
            // Blev der sat et label, da elementet stod uden tekst, skal det
            // væk igen, ellers bliver den gamle tekst ved med at vinde.
            if (isOurs) {
                el.removeAttribute('aria-label');
                delete el.dataset.tooltipLabel;
            }
            return;
        }
        if (!titleText.trim()) return;
        if (!isOurs && el.hasAttribute('aria-label')) return;
        el.setAttribute('aria-label', titleText);
        el.dataset.tooltipLabel = 'auto';
    }

    function convertTitle(el) {
        if (el && el.hasAttribute('title')) {
            const titleText = el.getAttribute('title');
            el.setAttribute('data-tooltip', titleText);
            syncAutoLabel(el, titleText);
            el.removeAttribute('title');
        }
    }

    // ─── Skifte-knapper UDEN mus ─────────────────────────────────────────────
    // Med musen henter `followMouse` en ny `title` ind ved hver bevægelse.
    // Tastaturet har ingen sådan puls: Tab til "Lås alle" og tryk Enter, så
    // skriver Vue en ny `title`, men hverken mouseover eller focusin fyrer
    // igen. Observatøren fanger ændringen, så både `aria-label` og tippet
    // følger med.
    //
    // Den rører KUN elementer, der allerede er overtaget (`data-tooltip`).
    // Andre elementer beholder deres `title`, til nogen peger på dem.
    function watchTitleChanges() {
        if (typeof MutationObserver !== 'function') return;
        const titleWatcher = new MutationObserver((records) => {
            for (const r of records) {
                const el = r.target;
                if (!el.hasAttribute || !el.hasAttribute('data-tooltip')) continue;
                if (el.hasAttribute('title')) {
                    convertTitle(el);
                } else if (r.oldValue === '') {
                    // Vue har ryddet titlen (`:title="… : undefined"`): den
                    // sætter først '' og fjerner den så. Det gamle tip gælder
                    // ikke længere. Fjernelsen i convertTitle() kommer
                    // også hertil, men med teksten som gammel værdi.
                    // Uden dette arvede en regel i opskriften "Virker ikke i
                    // matrix-runden" fra den, der blev slettet (635.).
                    el.removeAttribute('data-tooltip');
                }
                // Står tippet fremme for netop dette element, skal teksten på
                // skærmen skifte med det samme, også uden en musebevægelse.
                if (el === activeTooltipTarget) {
                    const latest = el.getAttribute('data-tooltip');
                    if (!latest || !latest.trim()) hideTooltip(el);
                    else if (latest !== tooltipEl.textContent) tooltipEl.textContent = latest;
                }
            }
        });
        titleWatcher.observe(document.body, {
            attributes: true,
            attributeOldValue: true,
            attributeFilter: ['title'],
            subtree: true,
        });
    }

    // Forsvinder elementet under musen, affyres `mouseleave` ALDRIG, og tippet
    // ville hænge midt på skærmen (fx når et vindue lukkes med Escape, eller
    // gruppekortene tegnes om). Musen behøver ikke bevæge sig, så kun en
    // observatør fanger det. Den slukkes igen, så snart tippet er væk.
    //
    // At blive DÆKKET tæller som at forsvinde: åbner knappen under musen et
    // vindue, lægger overlayet sig ovenpå uden en `mouseleave`. Et tip, der
    // hører til noget INDE i vinduet, er ikke dækket og bliver stående,
    // derfor `closest()`.
    function hideTooltipIfGone() {
        if (!activeTooltipTarget) return;

        if (!activeTooltipTarget.isConnected) {
            hideTooltip(activeTooltipTarget);
            return;
        }

        // Begge slags vinduer: Undgåelser-vinduet hedder ikke `.modal-overlay`.
        const MODALS = '.modal-overlay, .avoid-modal-backdrop';
        if (document.querySelector(MODALS)
            && !activeTooltipTarget.closest(MODALS)) {
            hideTooltip(activeTooltipTarget);
        }
    }

    // Viser tippet for et element. `positionFn` sørger for den første
    // placering: musen bruger markørens position, tastaturet elementets kasse.
    function showTooltip(target, positionFn) {
        if (!target || target === activeTooltipTarget) return;
        // Intet tip, mens læreren trækker (se dragstart-lytteren nedenfor).
        if (dragInProgress) return;

        const tooltipText = target.getAttribute('data-tooltip');
        if (!tooltipText || !tooltipText.trim()) return;

        // Et nyt tip, fra mus eller tastatur, overtager fra det gamle, så det
        // gamles muselyttere skal af nu.
        detachMouseListeners();
        activeTooltipTarget = target;
        // Et åbent <dialog> ligger i browserens øverste lag, og alt uden for
        // det står UNDER det, uanset z-index. Sidder knappen i et vindue,
        // flyttes tippet derind, ellers står det skjult bag vinduet.
        const home = target.closest('dialog[open]') || document.body;
        if (tooltipEl.parentNode !== home) home.appendChild(tooltipEl);
        tooltipEl.textContent = tooltipText;
        tooltipEl.classList.add('visible');
        positionFn();

        if (typeof MutationObserver === 'function') {
            if (!goneWatcher) goneWatcher = new MutationObserver(hideTooltipIfGone);
            goneWatcher.observe(document.body, { childList: true, subtree: true });
        }
    }

    // Skjuler tippet, hvis `target` er det, der står fremme lige nu.
    function hideTooltip(target) {
        if (target !== activeTooltipTarget) return;
        tooltipEl.classList.remove('visible');
        detachMouseListeners();
        activeTooltipTarget = null;
        if (goneWatcher) goneWatcher.disconnect();
    }

    document.body.addEventListener('mouseover', (e) => {
        // Find elementet med data-tooltip ELLER title, og konvertér det. Efter
        // konverteringen HAR det data-tooltip, så det er også tippets mål.
        const target = e.target.closest('[data-tooltip], [title]');
        convertTitle(target);
        if (target && target !== activeTooltipTarget) {
            // Musevejen: placér ved markøren, og følg den.
            showTooltip(target, () => positionTooltip(e));

            // Stop her, hvis showTooltip afviste et tomt tip.
            if (target !== activeTooltipTarget) return;

            // Følg musen, og hold teksten ved lige: klikker læreren på "Lås
            // alle" uden at flytte musen væk, skriver Vue en ny title, men
            // mouseover er for længst affyret.
            const followMouse = (ev) => {
                convertTitle(target);
                const latest = target.getAttribute('data-tooltip');
                if (latest && latest !== tooltipEl.textContent) tooltipEl.textContent = latest;
                positionTooltip(ev);
            };
            // Musen forlader elementet: skjul tippet. Begge lyttere tages af
            // samme sted (detachMouseListeners), også når tippet skjules på
            // anden vis.
            const onLeave = () => hideTooltip(target);
            target.addEventListener('mousemove', followMouse);
            target.addEventListener('mouseleave', onLeave);
            detachMouse = () => {
                target.removeEventListener('mousemove', followMouse);
                target.removeEventListener('mouseleave', onLeave);
            };
        }
    });

    // Tastaturet: vis tippet, når et element får fokus (Tab), som med musen.
    // focusin/focusout bobler, så ét par lyttere på document.body dækker alle
    // elementer (som mouseover ovenfor).
    document.body.addEventListener('focusin', (e) => {
        // Konvertér title -> data-tooltip præcis som musevejen gør.
        const target = e.target.closest('[data-tooltip], [title]');
        convertTitle(target);
        // Der er ingen markør, så tippet hænges op under det element, der har
        // fokus, ud fra dets kasse.
        //
        // KUN når fokus kom fra TASTATURET. Appen flytter selv fokus flere
        // steder (modalvinduerne til deres første knap, afspilningsmenuen til
        // Pause), og dér har læreren ikke navigeret hen til knappen. Tippet
        // ville ellers blive stående, til fokus forlader elementet.
        //
        // `:focus-visible` er browserens eget svar på "kom fokus fra
        // tastaturet?": den matcher ved Tab, ikke ved et museklik eller et
        // .focus() fra koden. Kender browseren den ikke, vises tippet.
        if (target && cameFromKeyboard(e.target)) {
            showTooltip(target, () => positionTooltipForElement(target));
        }
    });

    /** Matcher elementet :focus-visible? Ukendt selektor => ja. */
    function cameFromKeyboard(el) {
        if (!el || typeof el.matches !== 'function') return true;
        try {
            return el.matches(':focus-visible');
        } catch {
            return true;
        }
    }

    document.body.addEventListener('focusout', (e) => {
        const target = e.target.closest('[data-tooltip]');
        if (target) hideTooltip(target);
    });

    // Et træk skjuler tippet. Under træk-og-slip sender browseren ingen
    // musehændelser, heller ikke `mouseleave`, så tippet ville blive stående
    // oven på de andre elever. Gælder alle lister, man kan trække i: elever,
    // regler og kolonner.
    //
    // Det er ikke nok at skjule tippet ÉN gang: Firefox sender `mouseover` +
    // `mousemove` lige EFTER dragstart, og Safari sender `mouseover` undervejs.
    // Derfor huskes, at et træk er i gang, og showTooltip() viser intet, før
    // det er slut.
    //
    // Lytterne sidder på `document` i CAPTURE-fasen: gruppekortets
    // drop-handler kalder stopPropagation(). Et nyt museklik nulstiller også,
    // så tippene ikke er væk resten af timen, hvis både `drop` og `dragend`
    // går tabt.
    //
    // `dragend` når næsten ALDRIG op til document: pladsholderen tager rækkens
    // plads, så rækken er fjernet fra siden, når trækket slutter. Et AFBRUDT
    // træk (Esc, eller slip ved siden af kortene) giver kun `dragend`, og det
    // sendes til den fjernede række. Derfor sættes en lytter direkte på
    // rækken, trækket startede fra: den får sin `dragend`, også løsrevet.
    const endDragState = () => { dragInProgress = false; };
    document.addEventListener('dragstart', (e) => {
        dragInProgress = true;
        if (activeTooltipTarget) hideTooltip(activeTooltipTarget);
        const source = e.target;
        source.addEventListener?.('dragend', endDragState, { once: true });
        // Afviser en handler trækket (preventDefault, fx en låst gruppe),
        // kommer der hverken `dragend` eller `drop`. Capture-lytteren kører,
        // før handlerne, så svaret kigges der på bagefter.
        setTimeout(() => {
            if (!e.defaultPrevented) return;
            dragInProgress = false;
            source.removeEventListener?.('dragend', endDragState);
        });
    }, true);
    document.addEventListener('dragend', endDragState, true);
    document.addEventListener('drop', endDragState, true);
    document.addEventListener('mousedown', endDragState, true);

    watchTitleChanges();

    function positionTooltip(e) {
        // Mål tippet FRA VENSTRE KANT. Et `position: fixed` element med kun
        // `left` sat kan aldrig blive bredere end resten af vinduet. Tæt på
        // højre kant klemmer browseren teksten i en smal søjle, og målingen
        // ville give en forkert placering. Fra 0 får tippet den bredde, det
        // vil have (bundet af max-width i stylesheetet). Det males aldrig,
        // for der er ingen overgang på `left`.
        tooltipEl.style.left = '0px';
        const rect = tooltipEl.getBoundingClientRect();

        const MARGIN = 8; // luft til vinduets kanter

        // Til højre for og under markøren, medmindre der ikke er plads.
        let x = e.clientX + 10;
        if (x + rect.width > window.innerWidth) x = e.clientX - rect.width - 10;

        let y = e.clientY + 10;
        if (y + rect.height > window.innerHeight) y = e.clientY - rect.height - 10;

        // Er der ikke plads på NOGEN af siderne (et langt tip i et smalt
        // vindue), peger begge udregninger ud af skærmen. Klem det ind, så de
        // første ord kan læses.
        tooltipEl.style.left = clamp(x, MARGIN, window.innerWidth - rect.width - MARGIN) + 'px';
        tooltipEl.style.top = clamp(y, MARGIN, window.innerHeight - rect.height - MARGIN) + 'px';
    }

    /** Holder v inden for [lo, hi]. Er tippet større end vinduet, vinder lo. */
    function clamp(v, lo, hi) {
        return Math.max(lo, Math.min(v, hi));
    }

    // Placér tippet i forhold til det fokuserede elements kasse (der er ingen
    // markør at gå efter). Et opdigtet markør-punkt i elementets nederste
    // venstre hjørne sendes til positionTooltip(), så begge veje deler
    // kant-tjekket.
    function positionTooltipForElement(el) {
        const elRect = el.getBoundingClientRect();
        positionTooltip({ clientX: elRect.left, clientY: elRect.bottom });
    }
}
