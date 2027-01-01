// What is on in the house now. The Devices page, the header's house indicator and the mark on the phone's Devices
// button all read it from here, so they tell one story.
import { isPlayerOfAnother, isScreenItself } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { activityTitle } from '../../../../../shared/contracts/device-activity/title.mjs';
import { isGame } from '../cast/gameTargets.js';
import { readableTitle } from '../household/householdModel.js';

const ACTIVE = new Set(['playing', 'paused', 'buffering', 'stalled']);
/** Open, and nothing a person would call "on": an app at rest, a page being looked through, a scene. */
const ONLY_OPEN = new Set(['app.running', 'navigation.browse', 'scene.display']);

/** What a device's activities show a person: not the page it rests on, nor the player that only holds what another shows. */
export function shownActivities(activity) {
  return (activity?.activities ?? []).filter((row, _at, all) => !isScreenItself(row) && !isPlayerOfAnother(row, all));
}

/** The item a device's player holds, as far as this viewer may know it: what its activities say, or before they were read its own report. */
export function playingItem(snap, activity) {
  const player = shownActivities(activity).find((row) => row.schema === 'media.playback');
  const item = player?.payload.currentItem ?? null;
  const reported = snap?.currentItem ?? null;
  const read = activity && activity.revision !== 0 && activity.contactOnly !== true;
  if (read && !item) return null;
  return item && reported?.contentId === item.contentId ? { ...reported, ...item } : item ?? reported;
}

/**
 * The game a device has on, or null. `activityId` is null when the device tells no activity of it.
 * @returns {{ title: string, activityId: string|null, contentId: string|null }|null}
 */
export function gameOn(activity, entry) {
  const row = shownActivities(activity).find(({ schema }) => schema === 'game.session');
  if (row) return { title: activityTitle(row), activityId: row.id, contentId: row.payload.gameId ?? null };
  const item = entry?.offline ? null : entry?.snapshot?.currentItem;
  return isGame(item) ? { title: readableTitle(item), activityId: null, contentId: item.contentId ?? null } : null;
}

/** A document is open and its player only holds it, so the "paused" it reports is not the device's. */
export function holdsDocument(activity, state) {
  const rows = shownActivities(activity);
  return state === 'paused' && rows.some((row) => row.schema === 'reading.session')
    && !rows.some((row) => ['media.slideshow', 'media.playback'].includes(row.schema));
}

/** The state a device is in, as the list has it or as it last said. */
export const stateOf = (device, entry) => device.displayState ?? entry?.displayState ?? device.state ?? entry?.snapshot?.state ?? 'unknown';
export const kindOf = (state) => (state === 'paused' ? 'paused' : 'playing');

/**
 * What one device has on, or null.
 * `kind`: 'playing', 'paused' or 'inUse' (a workout, a lesson, an open book: something that is no playback).
 * `sure`: heard of lately. What is only remembered is never counted as on.
 * @returns {{ kind: string, sure: boolean, title: string|null }|null}
 */
export function deviceNow(device, { entry = null, activity = null, lost = false } = {}) {
  const snap = entry?.snapshot;
  const state = stateOf(device, entry);
  // A queue can finish between polls. Compare the two observations on
  // this browser's clock and discard only the superseded player.
  const ended = snap?.state === 'idle' && !entry.isStale && !entry.offline
    && Date.parse(entry.receivedAt) > activity?.readAt;
  const rows = shownActivities(activity).filter(row => !ended || row.schema !== 'media.playback');
  const linked = !lost || device.isLocal === true;
  const reachable = !!activity && activity.status?.reachable !== false;
  const read = reachable && !activity.stale && activity.revision !== 0 && activity.contactOnly !== true;
  const report = { sure: linked && !entry?.isStale };
  const reading = { sure: linked && reachable && !activity.stale };
  const document = holdsDocument(activity, state);
  const using = rows.some((row) => row.schema !== 'media.playback' && !ONLY_OPEN.has(row.schema));
  const player = rows.find((row) => row.schema === 'media.playback' && ACTIVE.has(row.payload?.state));

  let now = null;
  if (!entry?.offline && ACTIVE.has(state) && !document) now = { kind: kindOf(state), ...report };
  // Silent since it played: remembered, not known.
  if (!entry?.offline && state === 'uncertain' && ACTIVE.has(snap?.state)) now = { kind: kindOf(snap.state), sure: false };
  // A fresh read of what a device is in use for outweighs an old report of playback.
  if (now && !now.sure && read) now = null;
  if (!now && player) now = { kind: kindOf(player.payload.state), ...reading };
  if (!now && (using || document)) now = { kind: 'inUse', ...reading };
  if (!now) return null;
  // It said it is off: what was read before that is over.
  if (!now.sure && (entry?.offline || state === 'off')) return null;

  const main = rows.find((row) => row.primary && !ONLY_OPEN.has(row.schema)) ?? null;
  const item = ended ? null : playingItem(snap, activity);
  const title = main && main.schema !== 'media.playback' ? activityTitle(main) : item?.title ? readableTitle(item) : null;
  return { ...now, title };
}

/**
 * The house: each device with something on, by id, and how many there are of each kind. Only what is sure is counted.
 * `unknown`: 'lost' without a link to the house, 'all' when no device was ever heard of, 'some' when that is so of a part of
 * them, else null. With no word on what is on, only null means that nothing is.
 * @param {object[]} devices
 * @param {{ entryOf: (device: object) => object|null, activities?: Map<string, object>, connection?: string, asked?: boolean }} house
 *   `asked`: false until the devices had time to answer
 */
export function houseNow(devices, { entryOf, activities, connection, asked = true }) {
  const lost = connection === 'lost';
  const on = new Map();
  const count = { playing: 0, paused: 0, inUse: 0 };
  const titles = [];
  let [others, heard, current] = [0, 0, 0];
  for (const device of devices) {
    const entry = entryOf(device);
    const activity = activities?.get(device.id);
    if (!device.isLocal) {
      const state = stateOf(device, entry);
      const said = state !== 'unknown' || (activity?.lastContactAt != null && !activity.stale);
      others += 1;
      if (said) heard += 1;
      if (said && state !== 'uncertain') current += 1;
    }
    const now = deviceNow(device, { entry, activity, lost });
    if (!now) continue;
    on.set(device.id, now);
    if (!now.sure) continue;
    count[now.kind] += 1;
    titles.push(now.title);
  }
  const unheard = others > 0 && heard === 0 ? 'all' : current < others ? 'some' : null;
  return { on, ...count, total: titles.length, title: titles.length === 1 ? titles[0] : null, unknown: lost ? 'lost' : asked ? unheard : null };
}

/** The counts in words ("2 playing, 1 paused"), or '' when nothing is on. */
export function houseWords({ playing = 0, paused = 0, inUse = 0 }) {
  return [playing > 0 && `${playing} playing`, paused > 0 && `${paused} paused`, inUse > 0 && `${inUse} in use`].filter(Boolean).join(', ');
}

export const UNKNOWN_WORDS = 'What is on is not known';
