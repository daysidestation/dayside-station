// shell/navContext.js — the navigation context object on its own, so hooks
// that only optionally navigate (fleet/usePlayingOn.js) can read it without
// requiring a NavProvider (useNav throws outside one).
import { createContext } from 'react';

export const NavContext = createContext(null);

// The menu's pages (PrimaryNav) and their names, the only place either is written.
// On display is in the menu only while something is (browse/DisplaysProvider.jsx).
export const AREA_LABEL = Object.freeze({ today: 'Today', display: 'On display', catalog: 'Catalog', devices: 'Devices', history: 'History' });
