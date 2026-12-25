// storageKeys.js: navnene på appens nøgler i browserens lager.
//
// ÉT sted for alle navne, så de ikke kan drive fra hinanden.
//
// localStorage (bliver, til læreren sletter dem):
//   grupdk_classes               klasselisten (elevrækker, regler, aftaler …)
//   grupdk_groups_<filnavn>      grupperne, som de står lige nu
//   grupdk_topics_<filnavn>      emne pr. gruppe
//   grupdk_history_<filnavn>     listen over gemte sessioner
//   grupdk_session_<id>          den enkelte sessions indhold
//   grupdk_last_class(_index)    hvilken klasse der sidst var åben
//   grupdk_unreadable_classes    en klasseliste, der ikke kunne læses, lagt
//                                til side før en ny blev skrevet ovenpå
//                                (classStore._keepUnreadableCopy). Mens den
//                                findes, rydder opstarten ikke op.
//   grupdk_recent_deletes        filnavn → tidspunkt for klasser, der er
//                                slettet det sidste minut (classStore,
//                                _repairLostWrites): så skriver en anden fane
//                                ikke en slettet klasse ind igen
//   grupdk_lock_stolen           { filename, by }: den klasse, en fane sidst
//                                tog med magt med "Arbejd her i stedet", og
//                                fanens tilfældige id (classLock.js). Kun
//                                filnavnet, ingen elevdata. Fjernes, når
//                                klassen slettes (forgetStolenClass)
// sessionStorage (kun mens fanen er åben):
//   grupdk_nav_view, grupdk_class_tab, grupdk_storage_warned
//   grupdk_last_class            klassen, der er åben i netop denne fane (F5)

export const CLASSES_KEY = 'grupdk_classes';
// Begynder bevidst IKKE med et af præfikserne nedenfor eller med
// 'grupdk_classes', så ingen gennemløb af nøglerne tager den for en klasses data.
export const UNREADABLE_CLASSES_KEY = 'grupdk_unreadable_classes';
// Sletninger det sidste minut (se _repairLostWrites i classStore.js). Begynder
// heller ikke med 'grupdk_classes' eller et af præfikserne.
export const RECENT_DELETES_KEY = 'grupdk_recent_deletes';
// Låsen taget med magt (classLock.js, 475. gennemsyn). Heller ikke et præfiks.
export const LOCK_STOLEN_KEY = 'grupdk_lock_stolen';

export const GROUPS_PREFIX = 'grupdk_groups_';
export const TOPICS_PREFIX = 'grupdk_topics_';
export const HISTORY_PREFIX = 'grupdk_history_';
export const SESSION_PREFIX = 'grupdk_session_';

export const LAST_CLASS_KEY = 'grupdk_last_class';
export const LAST_CLASS_INDEX_KEY = 'grupdk_last_class_index';
// Filteret i Nyheder (fjernet 7/12 2026). NewsDialog.vue sletter den
// gamle nøgle, så privatlivssiden passer med det, der ligger i lageret.
export const OLD_NEWS_FILTER_KEY = 'grupdk_news_filter';

export const NAV_VIEW_KEY = 'grupdk_nav_view';
export const CLASS_TAB_KEY = 'grupdk_class_tab';
export const STORAGE_WARNED_KEY = 'grupdk_storage_warned';
