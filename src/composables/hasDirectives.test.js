import { describe, it, expect, afterEach } from 'vitest';
import { createApp, defineComponent, h, ref, nextTick, withDirectives } from 'vue';
import { vPopupMenu } from './vPopupMenu.js';
import { vNumberedLines } from './vNumberedLines.js';

// De to direktiver afløser `:has()`-regler, som Firefox 115 ESR ikke kender
// (269. gennemsyn). Playwrights Firefox er ny og kan `:has()`, så e2e ser
// aldrig forskel. Derfor prøves klasserne her direkte.

const apps = [];
function mount(comp) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(comp);
    app.mount(host);
    apps.push({ app, host });
}
afterEach(() => {
    for (const { app, host } of apps.splice(0)) { app.unmount(); host.remove(); }
    document.body.className = '';
});

describe('v-popup-menu', () => {
    it('sætter popup-menu-open på <body>, så længe mindst én menu står åben', async () => {
        const a = ref(false), b = ref(false);
        mount(defineComponent({
            setup: () => () => h('div', [
                a.value ? withDirectives(h('div', 'Gem'), [[vPopupMenu]]) : null,
                b.value ? withDirectives(h('div', 'Del'), [[vPopupMenu]]) : null,
            ]),
        }));
        const open = () => document.body.classList.contains('popup-menu-open');
        expect(open()).toBe(false);
        a.value = true; await nextTick();
        expect(open()).toBe(true);
        b.value = true; await nextTick();
        a.value = false; await nextTick();
        // Del står stadig åben
        expect(open()).toBe(true);
        b.value = false; await nextTick();
        expect(open()).toBe(false);
    });
});

describe('v-numbered-lines', () => {
    // Som opskriften: tallene tegnes af en underkomponent, så listens egen
    // komponent tegner ikke om, når de skifter.
    const no = ref('');
    const Line = defineComponent({
        setup: () => () => h('li', [h('span', { class: 'recipe__no' }, no.value), h('span', 'Fordel køn')]),
    });
    const flushObserver = () => new Promise(r => setTimeout(r, 0));

    it('får recipe__lines--numbered, når en linje får et tal, og mister den igen', async () => {
        no.value = '';
        mount(defineComponent({
            setup: () => () => withDirectives(h('ol', { class: 'recipe__lines' }, [h(Line), h('li', [h('span', { class: 'recipe__no' })])]), [[vNumberedLines]]),
        }));
        const ol = document.querySelector('ol.recipe__lines');
        expect(ol.classList.contains('recipe__lines--numbered')).toBe(false);
        no.value = '1'; await nextTick(); await flushObserver();
        expect(ol.classList.contains('recipe__lines--numbered')).toBe(true);
        // Den faste klasse bliver stående
        expect(ol.classList.contains('recipe__lines')).toBe(true);
        no.value = ''; await nextTick(); await flushObserver();
        expect(ol.classList.contains('recipe__lines--numbered')).toBe(false);
    });

    it('har klassen fra start, hvis et tal allerede står der', async () => {
        no.value = '2';
        mount(defineComponent({
            setup: () => () => withDirectives(h('ol', { class: 'recipe__lines' }, [h(Line)]), [[vNumberedLines]]),
        }));
        expect(document.querySelector('ol.recipe__lines').classList.contains('recipe__lines--numbered')).toBe(true);
    });
});
