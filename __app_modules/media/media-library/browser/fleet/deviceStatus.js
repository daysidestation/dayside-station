// The muted line under a device's name: what it is doing, then its room when the name does not say it already.
import { BROWSER_UNCERTAIN_AFTER_MS, silenceMs } from './browserLiveness.js';
import { deviceLocation, placeBeside } from './deviceDisplay.js';
import { deviceKind } from '../cast/castCopy.js';
import { deviceStateLabel } from '../shell/stateCopy.js';
import { activityTitle } from '../../../../../shared/contracts/device-activity/title.mjs';
import { shownActivities } from './houseNow.js';

const PLAYING = new Set(['playing', 'paused', 'buffering', 'stalled']);

/** A phone listens only while its app is open: until then a play would sit unheard. */
const OPEN_THE_APP = 'Open the app on the phone to play here';

/** "6 min ago". */
export function agoWords(ms) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'less than a minute ago';
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

/** How long ago a silent device was last heard: "Not sure, last heard 6 min ago", after a day "Not heard from since Tuesday". */
function silence(ms) {
  if (!Number.isFinite(ms)) return 'Not sure';
  if (ms < 86_400_000) return `Not sure, last heard ${agoWords(ms)}`;
  const day = new Date(Date.now() - ms);
  return `Not heard from since ${ms < 6 * 86_400_000 ? day.toLocaleDateString([], { weekday: 'long' }) : day.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

function doingWords({ on = false, said = null, known = true, heardAgoMs = null, app = null }) {
  return known ? (app ? `In use: ${app}` : said ?? (on ? 'On' : 'Off')) : silence(heardAgoMs);
}

/**
 * @param {object} device
 * @param {string} [device.said] its state in words; without it `on` says On or Off
 * @param {boolean} [device.known] false when its last report is old
 * @param {string} [device.app] what is open on it
 * @param {boolean} [device.removed] taken out of the household, and still listed for what it has on
 * @param {boolean} [device.tellApart] another device in the list has the same name: say when this one was last heard
 */
export function statusLine({ name = '', room = '', tellApart = false, removed = false, ...told }) {
  const { known = true, heardAgoMs = null } = told;
  const doing = doingWords(told);
  const heard = tellApart && known && Number.isFinite(heardAgoMs) && `last heard ${agoWords(heardAgoMs)}`;
  return [doing, heard, placeBeside(name, room), removed && 'removed from your devices'].filter(Boolean).join(' · ');
}

/**
 * A device's own line, from what is known of it.
 * @param {object|null} [told.registered] its row in the household's list: when the house last heard it, for a page opened since
 * @returns {{ text: string, doing: string, is: 'on'|'off'|'unsure', needsApp?: true, app?: string }} `doing`: `text` without the room.
 *   `unsure`: not heard from, which is never shown as off. `needsApp`: a phone that hears nothing until its app is opened.
 *   `app`: the app or page that `doing` says is open on it, with nothing else on
 */
export function deviceStatus(device, { name, state, now = null, entry = null, activity = null, statesKnown = true, tellApart = false, registered = null }) {
  const offline = entry?.offline === true || state === 'off';
  // It said so itself, which outweighs what was read of it before.
  const off = offline && !now?.sure && !device.isLocal;
  // `heardAt` is on this page's clock, `lastContactAt` on the house's (from a server that gives no age).
  const contactAt = activity?.heardAt ?? activity?.lastContactAt;
  const heardAt = entry?.receivedAt ?? entry?.lastSeenAt ?? contactAt ?? registered?.heardAt;
  const lately = (at) => at != null && silenceMs({ receivedAt: at }) < BROWSER_UNCERTAIN_AFTER_MS;
  // It has given no state of its own, and it answers: a device that is there.
  const answers = state === 'unknown' && (contactAt != null
    ? !activity.stale && activity.status?.reachable !== false && lately(contactAt)
    // The house says who is online as of its last answer here. Its own clock has no part in it.
    : registered?.online === true);
  const needsApp = deviceKind(device) === 'phone' && !device.isLocal && !now?.sure && statesKnown !== false
    && (!entry || entry.offline === true || state === 'uncertain');
  // Never heard is "Not reporting"; heard once, and no longer, says how long ago.
  const known = off || needsApp || (state !== 'uncertain' && now?.sure !== false && !(state === 'unknown' && !answers && !now && statesKnown && heardAt != null && !device.isLocal));
  const open = !offline && !activity?.stale && activity?.status?.reachable !== false
    ? shownActivities(activity).find((row) => ['app.running', 'navigation.browse'].includes(row.schema)) : null;
  const said = needsApp ? OPEN_THE_APP
    : off ? 'Off'
    : now?.kind === 'inUse' ? 'In use'
    : now && !PLAYING.has(state) ? deviceStateLabel(now.kind)
    : device.isLocal && !now ? 'You are using it now'
    : answers ? 'On'
    : state === 'unknown' && statesKnown === false ? 'Not known'
    : deviceStateLabel(state);
  const told = {
    said, known,
    heardAgoMs: heardAt == null ? null : silenceMs({ receivedAt: heardAt }),
    app: !needsApp && !now && open ? activityTitle(open) : null,
  };
  return {
    text: statusLine({ name, room: deviceLocation(device), tellApart, removed: device.removed === true, ...told }),
    doing: doingWords(told),
    ...(needsApp && { needsApp }),
    ...(known && told.app && { app: told.app }),
    is: needsApp ? (offline ? 'off' : 'unsure') : device.isLocal || now?.sure || open || answers ? 'on' : offline ? 'off' : known && state !== 'unknown' ? 'on' : 'unsure',
  };
}
