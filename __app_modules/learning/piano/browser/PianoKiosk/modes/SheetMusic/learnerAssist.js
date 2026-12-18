/**
 * learnerAssist — per-learner help on the Learn drill (`sheetmusic.learners.<id>`).
 *
 * The drill draws its keyboard for every learner (owner, 2026-11-28): dark while
 * the take goes well, and on a miss the wrong key shows red with the owed key(s)
 * pulsing beside it (`after-wrong`, the default). The Silver check lights nothing.
 * A learner's entry may set `keyboardHints: always` (light the next key on every
 * take) or `never` (no keyboard at all). A child who is just starting does not know where
 * a printed note lives on the keys yet, and needs to see both at once.
 *
 *   sheetmusic:
 *     learners:
 *       <user id>:
 *         collection: files:docs/sheet-music/<folder>  # their track: the score grid opens on this tab
 *         keyboardHints: always                         # light the next key on every take, the check included
 *         wrongNoteGhosts: false                        # no translucent notehead at the wrong pitch (on by default on free note steps)
 *         keyAccidentals: auto                          # always | never | auto (default): a pulsing sharp/flat reminder by the notes the key signature alters, after `keyAccidentalsAfter` misses of that kind (never on the check)
 *         keyAccidentalsAfter: 1                        # this learner's threshold (overrides sheetmusic.keyAccidentals.after)
 *         keyAccidentalsMinutes: 10                     # this learner's cool-off in minutes (overrides sheetmusic.keyAccidentals.minutes)
 *         hands: right                                  # right hand only: every score opens with its left-hand staff removed (scoreHands.js)
 *         perform: guided                               # guided | free (default): Perform lights the next key(s) and waits for them
 *
 * The key-signature reminder (`keyAccidentals: auto`) is a temporary crutch. The household default sits beside
 * `learners`:
 *
 *   sheetmusic:
 *     keyAccidentals:
 *       after: 1        # misses of the kind (a natural for the key's sharp or flat) that turn it on; default 3
 *       minutes: 10     # it stays on this long from the moment it turned on, then turns off and the count restarts at 0
 *
 * A learner's flat `keyAccidentalsAfter` / `keyAccidentalsMinutes` override each field (flat, because the learner's own
 * `keyAccidentals` is already the always/never/auto string). With nothing configured: after 3, no expiry. The policy rides
 * the coach plan (`plan.keyReminder`, keyReminderFor below), so the server folds the counter exactly as the client does;
 * expiry is measured by each take's time in the fold, and by the clock on screen (the glyph goes at the minute mark
 * mid-sitting). A counter saved before the cool-off (on, with no `onAt`) resets to off with 0 misses at the next take, and
 * is not drawn meanwhile. `always` and `never` ignore the counter; the Silver check never shows the reminder.
 *
 * The rhythm step stays dark whatever is set: it is pitch-free, so there is no
 * key to light. The played-note ghost is on by default on free note steps and off
 * on the Silver check, the rhythm step and timed steps (wrongNoteGhostsFor);
 * `wrongNoteGhosts: true` keeps it on every pitched step, `false` turns it off.
 *
 * `perform: guided` is for a learner who plays a whole piece by following the keys
 * rather than reading the notes. Perform then keeps the sheet music and moves
 * Learn's cursor through it: the keyboard lights the next key(s) (every key of a
 * chord), the cursor waits until they are played (ties and repeated notes as in
 * Learn), and a wrong key simply does not move it. Nothing is graded or saved as
 * an attempt: no red notes, no scores, no pass or miss. The end of the piece shows
 * the end card without a grade. `free` (the default, and any other value) is the
 * ordinary Perform: the music stand that the pedals and taps turn.
 */

const HINTS = new Set(['always', 'after-wrong', 'never']);
const KEY_ACCIDENTALS = new Set(['always', 'never', 'auto']);
const HANDS = new Set(['right', 'both']);
const PERFORM = new Set(['guided', 'free']);

/** The learner's entry, by trimmed, case-folded id; null when they have none. */
function entryFor(learners, userId) {
  if (!learners || typeof learners !== 'object' || typeof userId !== 'string' || !userId.trim()) return null;
  const wanted = userId.trim().toLowerCase();
  const key = Object.keys(learners).find((id) => id.trim().toLowerCase() === wanted);
  const entry = key == null ? null : learners[key];
  return entry && typeof entry === 'object' ? entry : null;
}

/**
 * @param {object|null|undefined} learners `sheetmusic.learners` from piano.yml.
 * @param {string|null|undefined} userId The player.
 * @returns {{collection: string|null, keyboardHints: 'always'|'after-wrong'|'never'|null, wrongNoteGhosts: boolean|null, hands: 'right'|'both', keyAccidentals: 'always'|'never'|'auto', perform: 'guided'|'free'}}
 *   `wrongNoteGhosts` null means the learner set nothing: the step decides (wrongNoteGhostsFor).
 *   `hands` is 'both' unless the learner's entry says `hands: right`.
 *   `perform` is 'free' unless the learner's entry says `perform: guided`.
 */
export function resolveLearnerAssist(learners, userId) {
  const entry = entryFor(learners, userId);
  return {
    collection: typeof entry?.collection === 'string' && entry.collection.trim() ? entry.collection.trim() : null,
    keyboardHints: HINTS.has(entry?.keyboardHints) ? entry.keyboardHints : null,
    wrongNoteGhosts: typeof entry?.wrongNoteGhosts === 'boolean' ? entry.wrongNoteGhosts : null,
    hands: HANDS.has(entry?.hands) ? entry.hands : 'both',
    keyAccidentals: KEY_ACCIDENTALS.has(entry?.keyAccidentals) ? entry.keyAccidentals : 'auto',
    perform: PERFORM.has(entry?.perform) ? entry.perform : 'free',
  };
}

/**
 * The key-signature reminder's policy for one learner: the household's `sheetmusic.keyAccidentals: { after, minutes }`,
 * each field overridden by the learner's `keyAccidentalsAfter` / `keyAccidentalsMinutes`. Unset fields stay undefined, so
 * createCoachPlan (normalizeKeyReminder) applies the code defaults: after 3, no expiry.
 * @param {object|null|undefined} sheetmusic `sheetmusic` from piano.yml.
 * @param {string|null|undefined} userId
 * @returns {{after?: number, minutes?: number}}
 */
export function keyReminderFor(sheetmusic, userId) {
  const household = sheetmusic?.keyAccidentals && typeof sheetmusic.keyAccidentals === 'object' ? sheetmusic.keyAccidentals : {};
  const entry = entryFor(sheetmusic?.learners, userId);
  const after = entry?.keyAccidentalsAfter ?? household.after;
  const minutes = entry?.keyAccidentalsMinutes ?? household.minutes;
  return { ...(after != null ? { after } : {}), ...(minutes != null ? { minutes } : {}) };
}

/**
 * The drill keyboard's hint policy for one take.
 * @param {{keyboardHints?: string|null}|null} assist resolveLearnerAssist's answer.
 * @param {{rhythm?: boolean, check?: boolean, regression?: 'first'|'later'|null}} take `check` is the Silver check
 *   (assist: 'none'). `regression` is a no-beat step-back's take (R1): 'first' for its first take today, which lights
 *   the key before any mistake (the child just lost the notes); 'later' eases back to the default. A learner's own
 *   `keyboardHints` still wins, and the Silver check stays dark.
 */
export function keyboardHintPolicyFor(assist, { rhythm = false, check = false, regression = null } = {}) {
  if (rhythm) return 'never';
  if (assist?.keyboardHints) return assist.keyboardHints;
  if (check) return 'never';
  return regression === 'first' ? 'always' : 'after-wrong';
}

/**
 * Whether the drill draws the played-note ghost on the staff for one take.
 * @param {{wrongNoteGhosts?: boolean|null}|null} assist resolveLearnerAssist's answer.
 * @param {{mode?: string, rhythm?: boolean, check?: boolean}} take `mode` is the rung's ('free' | 'cued').
 */
export function wrongNoteGhostsFor(assist, { mode = 'free', rhythm = false, check = false } = {}) {
  if (rhythm) return false;
  if (typeof assist?.wrongNoteGhosts === 'boolean') return assist.wrongNoteGhosts;
  return mode === 'free' && !check;
}

export default resolveLearnerAssist;
