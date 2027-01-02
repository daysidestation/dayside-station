import { GatheringError } from '../../domain/GatheringError.mjs';

/** What an activity throws when it does not do what was asked. The page is answered 409, with the code and the message. */
export class ActivityRefusal extends GatheringError {
  constructor(code, message) { super(code, message, 'conflict'); }
}

const METHODS = ['open', 'view', 'act', 'assign', 'pause', 'resume', 'close', 'release', 'save', 'onChange'];

/**
 * An app's way into a gathering. The app implements this and composition hands it over; the gathering never names it.
 *
 * An attendee is `{ id, person, name, visitor }`; `person` is the household id, null for a visitor.
 *
 * @param {Object} activity
 * @param {string} activity.kind
 * @param {Array<{id: string, capacity: number|null, leads: boolean, watches: boolean}>} activity.parts
 *   `capacity` null is any number of people. Who `leads` runs it, such as a teacher. Who `watches` cannot act.
 * @param {Function} activity.open  `({ activityId, setup, holders, saved }) → ref`, now or later. A new activity has no
 *   holders and nothing saved. After a restart it has both and no setup: `holders` is `[{ part, attendee, credit }]`.
 *   `ref` is whatever the activity wants to be called by.
 * @param {Function} activity.view  `({ ref, part, shared }) → object`, at once. What this part may see, and nothing else:
 *   leave out what belongs to another part, and on a `shared` screen whatever the room may not see. `part` is null for
 *   somebody without one. `screen` in it tells that person's screen what to open. `state` is `waiting` until it begins and
 *   `over` once it has ended. Anything else, or none, means that it is going on.
 * @param {Function} activity.act  `({ ref, part, attendee, action })`
 * @param {Function} activity.assign  `({ ref, part, attendee, credit })`: this person takes this part, and leaves the one they had.
 *   `credit` is the person it counts for.
 * @param {Function} activity.pause  `(ref)`. Pausing what waits already changes nothing, and so does resuming what is open.
 * @param {Function} activity.resume  `(ref)`
 * @param {Function} activity.close  `(ref)`. It is over, finished or not.
 * @param {Function} activity.release  `(ref)`. The gathering could not come back and lets go. Nothing ended: forget `ref`, and
 *   leave what it stands for as the people in it can use it, neither paused nor with a result.
 * @param {Function} activity.save  `(ref) → plain data`, at once. What `open` needs to bring it back.
 * @param {Function} activity.onChange  `(listener)`. Call `listener({ ref, input })` after every change, whoever caused it.
 *   `input` is true when a person did something, such as a move.
 */
export function gatheringActivity(activity) {
  const { kind, parts } = activity ?? {};
  if (typeof kind !== 'string' || !kind) throw new TypeError('A gathering activity needs a kind');
  if (!Array.isArray(parts) || !parts.length || !parts.every(part => typeof part?.id === 'string'
    && (part.capacity === null || (Number.isInteger(part.capacity) && part.capacity > 0))
    && typeof part.leads === 'boolean' && typeof part.watches === 'boolean')) {
    throw new TypeError(`${kind} needs parts, each with an id, a capacity, leads and watches`);
  }
  for (const method of METHODS) {
    if (typeof activity[method] !== 'function') throw new TypeError(`${kind} needs ${method}()`);
  }
  return Object.freeze({ kind, parts: Object.freeze(parts.map(({ id, capacity, leads, watches }) => Object.freeze({ id, capacity, leads, watches }))),
    ...Object.fromEntries(METHODS.map(method => [method, activity[method]])) });
}
