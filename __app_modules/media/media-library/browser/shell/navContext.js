// shell/navContext.js — the navigation context object on its own, so hooks
// that only optionally navigate (fleet/usePlayingOn.js) can read it without
// requiring a NavProvider (useNav throws outside one).
import { createContext } from 'react';

export const NavContext = createContext(null);

// The menu's four pages (PrimaryNav) and their names, the only place either is written.
export const AREA_LABEL = Object.freeze({ today: 'Today', catalog: 'Catalog', devices: 'Devices', history: 'History' });
