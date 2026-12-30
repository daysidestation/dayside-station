// Choosing a household screen, for a page that sends something to one.
export { SplitPlay } from './cast/SplitPlay.jsx';
export { lastScreen, offeredScreen, rememberScreen } from './cast/lastScreen.js';
export { deviceRowIcon } from './fleet/deviceIcon.js';
// What a screen is said to be doing ("On", "Off", "Not reporting", "Not sure, last heard 6 min ago"): one rule for every list
// of screens. `statusIn(fleet, device, entry)`; `fleet` is the fleet's context, or as much of it as the page has.
export { statusIn } from './fleet/fleetStatus.js';
export { pickerRowState } from './cast/castCopy.js';
export { rankScreens } from './fleet/screenRanking.js';
export { MEDIA_PACK } from './theme/mediaTheme.js';
