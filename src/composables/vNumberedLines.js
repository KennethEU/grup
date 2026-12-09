// v-numbered-lines: på opskriftens <ol class="recipe__lines">.
//
// Margenen med tal (.recipe__no) skal kun fylde, når mindst én linje har et
// tal eller et mærke (se recipe.css). Listen får klassen
// `recipe__lines--numbered`, så længe mindst én .recipe__no har indhold.
//
// Før stod det som `.recipe__lines:has(.recipe__no:not(:empty))` i CSS, men
// Firefox 115 ESR kender ikke `:has()` (først fra 121) og smed reglen væk.
// Så stod den tomme talkolonne altid, og teksten rykkede 30 px ind.
//
// Tallene og mærkerne tegnes af underkomponenter (RecipeRules.vue, RuleMark),
// så listens egen komponent får ikke besked, når de skifter. Derfor lytter en
// MutationObserver på hele listen. Dens svar kommer, før browseren tegner,
// så skiftet ses aldrig halvt.
const observers = new WeakMap();

// Samme regel som CSS' `:empty`: et element eller en tekst tæller som
// indhold, en kommentar gør ikke (Vue efterlader `<!--v-if-->`, når et mærke
// er skjult). Skrevet ud i hånden, fordi testmiljøet (happy-dom) regner
// `:empty` forkert.
const hasContent = no => Array.from(no.childNodes).some(n =>
    n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && n.data.length > 0));

function update(el) {
    const numbered = Array.from(el.querySelectorAll('.recipe__no')).some(hasContent);
    el.classList.toggle('recipe__lines--numbered', numbered);
}

export const vNumberedLines = {
    mounted(el) {
        update(el);
        const observer = new MutationObserver(() => update(el));
        observer.observe(el, { childList: true, subtree: true, characterData: true });
        observers.set(el, observer);
    },
    unmounted(el) {
        observers.get(el)?.disconnect();
        observers.delete(el);
    },
};
