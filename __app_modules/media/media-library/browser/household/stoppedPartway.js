// What was stopped before its end, with the device it was on, and what each device last played: read from the household's
// carry-on and recent lists. Pure.
import { progressLine } from '../shared/itemVerbs.js';
import { parseWhen, readableTitle, resumePlan } from './householdModel.js';

const clock = (date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const EVENING = 17;

/**
 * When something was, as it reads after a title: "6:48 PM", "last night", "yesterday", "Sunday", "Dec 3".
 * @returns {{ said: string, joined: string }|null} `joined`: with its little word, after a verb ("at 6:48 PM", "on Sunday")
 */
export function whenWords(value, now = new Date()) {
  const date = parseWhen(value);
  if (!date) return null;
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return { said: clock(date), joined: `at ${clock(date)}` };
  if (days === 1) {
    const said = date.getHours() >= EVENING ? 'last night' : 'yesterday';
    return { said, joined: said };
  }
  const said = days < 7 ? date.toLocaleDateString([], { weekday: 'long' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  return { said, joined: `on ${said}` };
}

const named = (row) => typeof row?.title === 'string' && row.title.trim() !== '' && !readableTitle(row).startsWith('Untitled');
const idOf = (playedOn) => (typeof playedOn === 'string' ? playedOn : playedOn?.deviceId ?? null);

/** Where an entry really stopped: a book's own place, else the one a play takes. Null without a known device or length. */
function placeOf(entry) {
  if (entry.continueListening) {
    const left = progressLine(entry, entry);
    return left ? { deviceId: idOf(entry.playedOn), left, at: entry.lastPlayed, resume: entry } : null;
  }
  const plan = resumePlan(entry);
  const spot = plan.spot ?? plan.spots?.[0];
  const left = spot && progressLine(entry, { ...entry, playhead: spot.playhead, duration: spot.duration ?? entry.duration });
  if (!left || left === 'almost done') return null;
  return { deviceId: spot.deviceId, left, at: spot.lastPlayed ?? entry.lastPlayed, resume: { ...entry, chosen: spot } };
}

/**
 * The things stopped partway, newest place first as the household ranks them, each with its device.
 * Left out: finished or unnamed things, places with no device this house has now, devices with something on, and devices
 * that can't take the thing.
 * @param {object[]} entries carry-on's items
 * @param {{ deviceFor: (id: string) => object|null, isOn: (device: object) => boolean, takes: (device: object, entry: object) => boolean }} house
 * @returns {{ entry: object, resume: object, device: object, title: string, line: string }[]}
 */
export function stoppedPartway(entries, { deviceFor, isOn, takes, limit = 3, now = new Date() }) {
  const found = [];
  for (const entry of entries ?? []) {
    if (found.length >= limit) break;
    if (entry?.reason !== 'unfinished' || entry.finished === true || !named(entry)) continue;
    const place = placeOf(entry);
    const device = place?.deviceId && place.deviceId !== 'legacy' ? deviceFor(place.deviceId) : null;
    if (!device || isOn(device) || !takes(device, entry)) continue;
    const when = whenWords(place.at, now);
    found.push({ entry, resume: place.resume, device, title: readableTitle(entry), line: [place.left, when && `Stopped ${when.joined}`].filter(Boolean).join(' · ') });
  }
  return found;
}

/** The last thing each device played, as `{ title, when }`, by the device's id. Nameless plays are not told. */
export function lastPlayedBy(rows, { deviceFor, now = new Date() }) {
  const newest = new Map();
  for (const row of rows ?? []) {
    if (!named(row)) continue;
    const plays = [{ deviceId: idOf(row.playedOn), startedAt: row.lastPlayed }, ...(row.plays ?? [])];
    for (const { deviceId, startedAt } of plays) {
      const at = parseWhen(startedAt)?.getTime();
      const device = deviceId && at ? deviceFor(deviceId) : null;
      if (device && !(newest.get(device.id)?.at >= at)) newest.set(device.id, { at, title: readableTitle(row), when: whenWords(startedAt, now).said });
    }
  }
  return newest;
}
