import { compileScoreExpectation } from '../../../performance/assessmentAttempt.js';

/**
 * How long each note of a passage SOUNDS, for Listen (useRunDemonstration).
 *
 * The engraver's cursor steps (osmdRender `buildSteps`) carry each note's pitch and staff but not its length; the
 * take is compiled from them, so its expectation has a length only on tied notes (the tie heads carry theirs). A
 * demonstration played from that expectation struck every untied note and let it go 20 ms later. The lengths are on
 * the engraver's own note records (`layout.notes`): ScorePassage reads each step note's written length from there
 * (`writtenQuarters`, which the take's compile ignores) and compiles the passage a second time with it, for the
 * demonstration alone. The take is judged exactly as before.
 */

/** A note's key among the engraver's records: its onset, staff and pitch. */
export const writtenKey = (onsetQuarter, staff, midi) => `${(Number(onsetQuarter) || 0).toFixed(6)}:${staff ?? 0}:${midi}`;

/** The engraver's note records (`layout.notes`) as key -> written length in quarters (the longest, if repeated). */
export function writtenDurations(layoutNotes) {
  const lengths = new Map();
  for (const note of layoutNotes ?? []) {
    const length = Number(note?.durationQuarters);
    if (!(length > 0)) continue;
    const key = writtenKey(note.onsetQuarter, note.staff, note.midi);
    lengths.set(key, Math.max(lengths.get(key) ?? 0, length));
  }
  return lengths;
}

/**
 * The passage's events with each note's written length, ties merged (compileScoreExpectation folds a tie's held
 * heads into the note that struck it). Same arguments as the take's own compile; notes carrying `writtenQuarters`
 * sound for that long.
 */
export function soundingEvents(compileArgs) {
  const notes = (compileArgs?.notes ?? []).map((note) => (note && note.writtenQuarters > 0
    ? { ...note, durationQuarters: note.writtenQuarters } : note));
  return compileScoreExpectation({ ...compileArgs, notes }).events;
}
