import { progressOf } from '../../../../shared/contracts/device-activity/contexts.mjs';
import { isScreenItself, pictureOf } from '../../../../shared/contracts/device-activity/registry.mjs';

/**
 * What a household may ask for (`companion:` in its media config): nothing, a copy, or a page of its own. Anything
 * else, and nothing at all, is `off`. Which page `show` is, the activity itself decides.
 */
export const CHOICES = Object.freeze(['off', 'mirror', 'show']);
const known = value => (CHOICES.includes(value) ? value : 'off');

/** The other screen's report is this old at most; past it nobody knows what is on. */
export const STALE_MS = 15_000;
/** Between two items a player's report is empty for some seconds. Anything else that is gone was closed. */
export const HOLD_MS = 10_000;
export const CLOSED_MS = 1500;
/** Something paused this long gives a dark screen back to its own page. */
export const PAUSE_MS = 30_000;

/**
 * What a screen shows beside the one in charge: `own` (its own page), `off`, `mirror`, or a page made for what is on:
 * `follow` (its document, when this screen can draw it), `live` (what is being played), else `next` (what it is, how
 * far it is, and what follows).
 */
export function companionView({ lead, activity, config = {}, hasDocument = false, hasLive = false, pausedForMs = 0 }) {
  if (lead === 'self' || !activity) return 'own';
  const { library, name, state } = activity;
  const view = known((library ? config?.libraries?.[library] : config?.activities?.[name]) ?? config?.default);
  if (view === 'show') return hasDocument ? 'follow' : hasLive ? 'live' : 'next';
  return view === 'off' && state === 'paused' && pausedForMs >= PAUSE_MS ? 'own' : view;
}

/** `reading` for a reading.session, `piano` for all that is the piano's; a slideshow is not simply media. */
const kindOf = schema => (schema === 'media.slideshow' ? 'slideshow' : schema.split('.')[0]);

/**
 * One activity of a snapshot, as the rule reads it. `name` is its kind, or the app that is open. The
 * page of the screen itself is not an activity.
 */
export function readActivity(entry) {
  if (!entry) return null;
  const { schema, version, id, label, payload = {} } = entry;
  if (isScreenItself(entry)) return null;
  if (schema === 'app.running') return { id, schema, version, name: payload.appId, label, payload };
  const media = schema === 'media.playback';
  if (media && !payload.currentItem) return null;
  return { id, schema, version, name: kindOf(schema), label, payload, progress: progressOf(entry) ?? null, picture: pictureOf(entry),
    ...(media && { state: payload.state, item: payload.currentItem, ...(payload.currentItem.library && { library: payload.currentItem.library }) }) };
}

const OWN = Object.freeze({ view: 'own', activity: null });

/**
 * Remembers what the rule alone cannot know: how long a report has been empty and how long an item has been paused.
 * `frame` is `{ activity, seenAt }`, the last report and when it came in, or null.
 */
export function createCompanionTracker() {
  let held = OWN;
  let emptySince = null;
  let paused = null; // { key, since }
  const settle = next => { held = next; emptySince = null; return next; };
  return ({ now, lead, frame, config, hasDocument = () => false, hasLive = () => false }) => {
    if (lead || !frame || now - frame.seenAt > STALE_MS) { paused = null; return settle(OWN); }
    const { activity } = frame;
    if (!activity) {
      if (held === OWN) return OWN;
      emptySince ??= now;
      return now - emptySince < (held.activity?.item ? HOLD_MS : CLOSED_MS) ? held : settle(OWN);
    }
    const key = `${activity.id}:${activity.item?.queueItemId ?? activity.item?.contentId ?? ''}`;
    if (activity.state !== 'paused') paused = null;
    else if (paused?.key !== key) paused = { key, since: now };
    const view = companionView({ lead: 'other', activity, config, hasDocument: hasDocument(activity), hasLive: hasLive(activity),
      pausedForMs: paused ? now - paused.since : 0 });
    return settle(view === 'own' ? OWN : { view, activity });
  };
}
