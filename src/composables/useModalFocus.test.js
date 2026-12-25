import { describe, it, expect, afterEach, vi } from 'vitest';
import { createApp, defineComponent, h, ref, nextTick } from 'vue';
import { useModalFocus, topModalPanel, setFocusFallback, takeFocusFallback } from './useModalFocus.js';

// Siden bagved et vindue skal være inert (useModalFocus' syncInert): ellers
// kan en skærmlæsers læsemarkør vandre uden om fokusfælden og ned i siden.
// Det svære er ikke at sætte inert, men at FÅ DET AF IGEN i den rigtige
// rækkefølge — en side, der bliver hængende inert, kan ikke bruges overhovedet.

// Et vindue, som det ser ud i appen: et overlay med en knap, der kalder
// useModalFocus. Monteres på `host`, så vi selv bestemmer, hvor det ligger.
const Modal = defineComponent({
    setup() {
        const el = ref(null);
        useModalFocus(el, { onEscape: () => {} });
        return () => h('div', { ref: el, class: 'modal-overlay', role: 'dialog' }, [h('button', 'OK')]);
    },
});

const apps = [];
function mountModal(host) {
    const app = createApp(Modal);
    app.mount(host);
    apps.push(app);
    return app;
}

// Byg en side som appens: #app med en knap, beskederne og en plads til
// vinduerne (ModalsRoot), plus en <datalist> og et værktøjstip i <body>.
function buildPage() {
    document.body.innerHTML = `
        <div id="app">
            <div class="layout">
                <div id="vue-modals">
                    <div class="notification-container" data-modal-keep></div>
                    <div id="modal-slot"></div>
                </div>
                <main><button id="opener">Åbn</button><div id="grid" inert></div></main>
            </div>
        </div>
        <datalist id="topics-datalist"></datalist>
        <div id="global-tooltip" data-modal-keep></div>
        <div id="body-slot"></div>`;
    const opener = document.getElementById('opener');
    opener.focus();
    return opener;
}

const inertIds = () => [...document.querySelectorAll('[inert]')].map(el => el.id || el.className || el.tagName);

afterEach(() => {
    while (apps.length) apps.pop().unmount();
    document.body.innerHTML = '';
});

describe('useModalFocus — siden bagved er inert', () => {
    it('låser alt uden for vinduet, men ikke vinduet, beskederne eller værktøjstippet', async () => {
        const opener = buildPage();
        mountModal(document.getElementById('modal-slot'));
        await nextTick(); await nextTick();

        const overlay = document.querySelector('.modal-overlay');
        expect(overlay.closest('[inert]')).toBeNull();
        expect(opener.closest('[inert]')).not.toBeNull();         // <main> er inert
        expect(document.getElementById('body-slot').hasAttribute('inert')).toBe(true);
        expect(document.querySelector('.notification-container').hasAttribute('inert')).toBe(false);
        expect(document.getElementById('global-tooltip').hasAttribute('inert')).toBe(false);
        expect(document.getElementById('topics-datalist').hasAttribute('inert')).toBe(false);
        expect(overlay.contains(document.activeElement)).toBe(true);
    });

    it('tager kun sit eget inert af igen og giver fokus tilbage til knappen', async () => {
        const opener = buildPage();
        const app = mountModal(document.getElementById('modal-slot'));
        await nextTick(); await nextTick();

        app.unmount(); apps.pop();
        // Gitteret var inert FØR vinduet (Vue styrer det) — det skal blive ved
        expect(inertIds()).toEqual(['grid']);
        expect(document.activeElement).toBe(opener);
    });

    it('et vindue oven på et andet: lukkes det øverste, låses der for det nederste', async () => {
        buildPage();
        const outer = mountModal(document.getElementById('modal-slot'));
        await nextTick(); await nextTick();
        const outerButton = document.querySelector('.modal-overlay button');
        expect(document.activeElement).toBe(outerButton);

        // Det indre ligger i <body> ved siden af #app (som ConfirmModal)
        const inner = mountModal(document.getElementById('body-slot'));
        await nextTick(); await nextTick();
        expect(document.getElementById('app').hasAttribute('inert')).toBe(true);

        inner.unmount(); apps.splice(apps.indexOf(inner), 1);
        // #app er levende igen, det ydre vindue har fokus, og dets søskende er låst
        expect(document.getElementById('app').hasAttribute('inert')).toBe(false);
        expect(document.activeElement).toBe(outerButton);
        expect(document.querySelector('main').hasAttribute('inert')).toBe(true);

        outer.unmount(); apps.splice(apps.indexOf(outer), 1);
        expect(inertIds()).toEqual(['grid']);
    });

    it('åbnet og lukket i samme øjeblik efterlader ingen inert side', async () => {
        buildPage();
        const app = mountModal(document.getElementById('modal-slot'));
        app.unmount(); apps.pop();           // før useModalFocus' nextTick
        await nextTick(); await nextTick();
        expect(inertIds()).toEqual(['grid']);
    });
});

// Beskedstakken (NotificationManager) spørger efter det øverste vindues panel
// for at stille sig ved siden af det. Panelet er overlayets første barn — her
// knappen, i appen `.modal-content` eller `.avoid-modal`.
describe('topModalPanel', () => {
    it('giver det øverste vindues panel, og null når alle er lukket', async () => {
        buildPage();
        expect(topModalPanel()).toBeNull();
        const first = mountModal(document.getElementById('modal-slot'));
        const second = mountModal(document.getElementById('body-slot'));
        await nextTick();
        expect(topModalPanel()).toBe(document.querySelector('#body-slot .modal-overlay > button'));
        second.unmount(); apps.pop();
        await nextTick();
        expect(topModalPanel()).toBe(document.querySelector('#modal-slot .modal-overlay > button'));
        first.unmount(); apps.pop();
        expect(topModalPanel()).toBeNull();
    });
});

// Reserven, når knappen, der åbnede vinduet, er væk (170. gennemsyn).
describe('reserven til fokus', () => {
    it('bruges, når knappen er væk, når vinduet lukker', async () => {
        const opener = document.createElement('button');
        const place = document.createElement('button');
        document.body.append(opener, place);
        opener.focus();
        setFocusFallback(() => place.focus());
        const host = document.createElement('div');
        document.body.append(host);
        const app = createApp(Modal);
        app.mount(host);
        await nextTick();
        opener.remove();          // advarslen forsvinder, mens vinduet står
        app.unmount();
        expect(document.activeElement).toBe(place);
        place.remove(); host.remove();
    });

    it('bruges IKKE, når knappen stadig står', async () => {
        const opener = document.createElement('button');
        const place = document.createElement('button');
        document.body.append(opener, place);
        opener.focus();
        setFocusFallback(() => place.focus());
        const host = document.createElement('div');
        document.body.append(host);
        const app = createApp(Modal);
        app.mount(host);
        await nextTick();
        app.unmount();
        expect(document.activeElement).toBe(opener);
        opener.remove(); place.remove(); host.remove();
    });

    it('glemmes, når intet vindue åbner (et senere vindue arver den ikke)', async () => {
        setFocusFallback(() => {});
        await new Promise(r => setTimeout(r, 0));
        expect(takeFocusFallback()).toBe(null);
    });

    it('kun én tager den', () => {
        const fn = () => {};
        setFocusFallback(fn);
        expect(takeFocusFallback()).toBe(fn);
        expect(takeFocusFallback()).toBe(null);
    });
});

// Et klik udenfor lukker kun, når musen både blev trykket ned og sluppet på
// baggrunden. Browseren sender klikket til baggrunden i alle fire tilfælde.
describe('klik uden for vinduet', () => {
    async function press(downOn, upOn) {
        const onEscape = vi.fn();
        const Win = defineComponent({
            setup() {
                const el = ref(null);
                const { onBackdropClick } = useModalFocus(el, { onEscape });
                return () => h('div', { ref: el, class: 'modal-overlay', onClick: onBackdropClick }, [h('input')]);
            },
        });
        const host = document.createElement('div');
        document.body.append(host);
        const app = createApp(Win);
        app.mount(host);
        apps.push(app);
        await nextTick();
        const spots = { outside: host.querySelector('.modal-overlay'), inside: host.querySelector('input') };
        spots[downOn].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        spots[upOn].dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        spots.outside.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return onEscape.mock.calls.length;
    }

    it('lukker kun, når trykket både starter og slutter udenfor', async () => {
        expect(await press('outside', 'outside')).toBe(1);
        expect(await press('inside', 'outside')).toBe(0);
        expect(await press('outside', 'inside')).toBe(0);   // 637. gennemsyn
        expect(await press('inside', 'inside')).toBe(0);
    });
});
