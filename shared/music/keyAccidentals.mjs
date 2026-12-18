/**
 * Key-signature accidentals: which pitches a key alters, and when a wrong key is the unaltered neighbour of one
 * (F natural played for the F sharp the key implies). Pure; no clocks, IO or React.
 */

/** Misses of this kind after which the score shows the reminder, when nothing is configured (a learner's `keyAccidentals: always | never` overrides). */
export const KEY_ACCIDENTALS_AFTER = 3;

/**
 * The reminder's policy, as it rides the coach plan (`plan.keyReminder`) so client and server fold alike:
 * `after` misses turn it on (a whole number, at least 1; default KEY_ACCIDENTALS_AFTER), and it stays on for `minutes`
 * from the moment it turned on (a positive number; null = no expiry, the default). Junk falls back to the default.
 */
export function normalizeKeyReminder(policy) {
  const after = Number(policy?.after);
  const minutes = Number(policy?.minutes);
  return { after: Number.isInteger(after) && after >= 1 && after <= 1000 ? after : KEY_ACCIDENTALS_AFTER,
    minutes: policy?.minutes != null && Number.isFinite(minutes) && minutes > 0 && minutes <= 525600 ? minutes : null };
}

const timeOf = (value) => { const ms = typeof value === 'number' ? value : Date.parse(value); return Number.isFinite(ms) ? ms : null; };

/** When an `on` counter's cool-off ends (epoch ms), or null: no expiry configured, or the counter is off or has no `onAt`. */
export function keyReminderExpiresAt(counter, minutes) {
  const policy = normalizeKeyReminder({ minutes });
  const onAt = counter?.on ? timeOf(counter.onAt) : null;
  return policy.minutes == null || onAt == null ? null : onAt + policy.minutes * 60000;
}

// Pitch classes of the altered notes, in the order a key signature adds them: F# C# G# D# A# E# B#, and B♭ E♭ A♭ D♭ G♭ C♭ F♭.
const SHARPED = [6, 1, 8, 3, 10, 5, 0];
const FLATTED = [10, 3, 8, 1, 6, 11, 4];

/** The pitch classes (0-11) the key signature alters, as they sound: `[6]` for one sharp. */
export function keyAlteredPitchClasses(keyFifths) {
  const fifths = Math.trunc(Number(keyFifths));
  if (!Number.isFinite(fifths) || fifths === 0) return [];
  return fifths > 0 ? SHARPED.slice(0, Math.min(fifths, 7)) : FLATTED.slice(0, Math.min(-fifths, 7));
}

/** Whether a sounding pitch is one the key signature alters. */
export function isKeyAltered(midi, keyFifths) {
  return Number.isFinite(midi) && keyAlteredPitchClasses(keyFifths).includes(((Math.round(midi) % 12) + 12) % 12);
}

const midis = (value) => (Array.isArray(value) ? value : [value]).filter((item) => Number.isFinite(item));

/**
 * One per-note row of a take (`result.notes`): did the learner play the unaltered neighbour of a note the key alters?
 * Only that direction counts (a natural for a sharp in a sharp key, for a flat in a flat key): a note two semitones off,
 * or the natural of a note the key leaves alone, is some other mistake.
 * @param {{expected?: number|number[], wrong?: number|number[]}|null} note
 * @param {number} keyFifths the sounding key signature
 */
export function keySignatureMiss(note, keyFifths) {
  const fifths = Number(keyFifths);
  if (!note || !Number.isFinite(fifths) || fifths === 0) return false;
  const toward = fifths > 0 ? -1 : 1;
  const wrong = midis(note.wrong);
  return midis(note.expected).some((expected) => isKeyAltered(expected, fifths) && wrong.includes(expected + toward));
}

/**
 * The counter after one take: `{ misses, on }`, plus `onAt` (ISO) while on. Persistent across days; it turns on when the
 * misses reach `policy.after`, and with `policy.minutes` set it turns off again that many minutes after `onAt` (measured
 * by the take's time `at`, so the server and the client fold alike), the misses restarting from 0 so fresh misses can turn
 * it on again. A take after the cool-off counts its own misses toward the fresh count.
 * A counter saved before the cool-off existed (`on: true` with no `onAt`) is reset: off, 0 misses.
 * @param {{misses?: number, on?: boolean, onAt?: string}|null|undefined} prior
 * @param {Array|undefined} notes the take's per-note rows
 * @param {number} keyFifths
 * @param {{after?: number, minutes?: number|null}} [policy] normalizeKeyReminder's shape (plan.keyReminder)
 * @param {string|number|null} [at] the take's time (the reducer's `now`)
 */
export function countKeyAccidentals(prior, notes, keyFifths, policy = {}, at = null) {
  const { after, minutes } = normalizeKeyReminder(policy);
  let start = { misses: Number.isFinite(prior?.misses) ? prior.misses : 0, on: Boolean(prior?.on), onAt: prior?.onAt ?? null };
  const onAt = start.on ? timeOf(start.onAt) : null;
  const now = timeOf(at);
  if (start.on && onAt == null) start = { misses: 0, on: false, onAt: null };
  else if (start.on && minutes != null && now != null && now - onAt >= minutes * 60000) start = { misses: 0, on: false, onAt: null };
  const added = Array.isArray(notes) ? notes.filter((note) => keySignatureMiss(note, keyFifths)).length : 0;
  const misses = start.misses + added;
  if (start.on) return { misses, on: true, onAt: start.onAt };
  if (misses < after) return { misses, on: false };
  return { misses, on: true, onAt: now != null ? new Date(now).toISOString() : null };
}

/**
 * Whether the score draws the reminder: the learner's setting, else the counter. The check is a clean test: never.
 * With `minutes` set, an `on` counter stops showing at `onAt + minutes` by the clock (`now`), mid-sitting, before the next
 * take's fold turns it off; a counter with no `onAt` (saved before the cool-off) is treated as off, as the fold resets it.
 */
export function showKeyReminder({ setting = 'auto', counter = null, check = false, minutes = null, now = Date.now() } = {}) {
  if (check || setting === 'never') return false;
  if (setting === 'always') return true;
  if (!counter?.on || timeOf(counter.onAt) == null) return false;
  const ends = keyReminderExpiresAt(counter, minutes);
  return ends == null || (timeOf(now) ?? Date.now()) < ends;
}
