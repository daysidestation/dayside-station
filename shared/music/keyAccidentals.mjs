/**
 * Key-signature accidentals: which pitches a key alters, and when a wrong key is the unaltered neighbour of one
 * (F natural played for the F sharp the key implies). Pure; no clocks, IO or React.
 */

/** Misses of this kind after which the score shows the reminder (a learner's `keyAccidentals: always | never` overrides). */
export const KEY_ACCIDENTALS_AFTER = 3;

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

/** The counter after one take: `{ misses, on }`. Persistent (never reset by a day); `on` once it reaches KEY_ACCIDENTALS_AFTER. */
export function countKeyAccidentals(prior, notes, keyFifths) {
  const before = Number.isFinite(prior?.misses) ? prior.misses : 0;
  const added = Array.isArray(notes) ? notes.filter((note) => keySignatureMiss(note, keyFifths)).length : 0;
  const misses = before + added;
  return { misses, on: Boolean(prior?.on) || misses >= KEY_ACCIDENTALS_AFTER };
}

/** Whether the score draws the reminder: the learner's setting, else the counter. The check is a clean test: never. */
export function showKeyReminder({ setting = 'auto', counter = null, check = false } = {}) {
  if (check || setting === 'never') return false;
  return setting === 'always' || Boolean(counter?.on);
}
