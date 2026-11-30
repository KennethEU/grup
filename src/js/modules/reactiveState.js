// reactiveState.js: et andet navn for state fra state.js.
// state.js eksporterer selv en reactive()-proxy, så begge navne peger på
// samme proxy, og komponenterne kan importere fra begge filer.

import { state } from './state.js';

export const reactiveState = state;
