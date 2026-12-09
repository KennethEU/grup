// v-popup-menu: mærket på en åben menu (Gem, Del, kørselshistorik,
// afspilning og "Lav aftale").
//
// Så længe mindst én af dem står på siden, har <body> klassen
// `popup-menu-open`. NotificationManager.vue bruger den til at lægge
// beskederne UNDER menuen, så et klik på menuen ikke rammer en besked.
//
// Før stod det som `body:has([data-popup-menu])` i CSS, men Firefox 115 ESR
// kender ikke `:has()` (først fra 121) og smider hele reglen væk. Derfor
// holder JavaScript styr på det her. En Set (ikke en tæller), så den samme
// menu aldrig tælles to gange.
const openMenus = new Set();

function update() {
    document.body.classList.toggle('popup-menu-open', openMenus.size > 0);
}

export const vPopupMenu = {
    mounted(el) {
        openMenus.add(el);
        update();
    },
    unmounted(el) {
        openMenus.delete(el);
        update();
    },
};
