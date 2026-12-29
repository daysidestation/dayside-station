// backend/src/2_domains/fitness/workout/strengthLog.mjs
//
// What a finished strength run leaves behind in the fitness session record.
//
// WHY THIS EXISTS
// ---------------
// A cycle ride already lands in `data/household/fitness/log/{date}/{id}.yml`, and the
// whole reporting stack — session detail, the recap sweep, the longitudinal widget, Strava
// reconciliation — reads that one record. A strength run that wrote anywhere else would be
// a second history nobody displays. So a run reduces to a small block that hangs off the
// same session, and nothing downstream needs new plumbing to notice it.
//
// WHAT A RUN REPORTS — COMPLETED SETS, NOT PLANNED ONES
// ----------------------------------------------------
// The authored workout says what was PRESCRIBED; only the runner knows what was PERFORMED.
// Somebody who bailed after two of four sets must read as two, because the record is the
// answer to "what did I actually do", and a record that quietly reports the plan back is
// worse than no record — it is a wrong one that looks right. So the completed count is
// derived exclusively from the steps the runner reports finishing, and the planned count is
// carried BESIDE it (never in place of it) so a reader can say "2 of 4".
//
// The report is a list of finished WORK steps, each a `{groupIndex, slug}` — a subset of
// what `expandWorkout` handed the player, so the runner passes back the very objects it was
// walking rather than re-deriving anything. Rest steps carry no work and are ignored.
//
// CONTRACTS
// ---------
// - Pure. No I/O, no clock, no randomness, no logging. `completedAt` is passed in.
// - Never throws on bad input, matching `workout.mjs`: a defective report yields a smaller
//   block, never an exception thrown at someone who just finished a workout.
// - A run with nothing completed yields `null`, not an empty block. Opening the runner and
//   walking away is not a workout, and a session must not grow a strength block for it.
// - Only groups with completed work appear. "The groups completed" means exactly that; a
//   group nobody reached is absent rather than present with zeros.

import { makeWorkout, groupKind } from "./workout.mjs";

/**
 * The ids the strength run is attributed to.
 *
 * ATTRIBUTION USES THE SESSION'S OWN IDENTITY PATH. The `participants` block is what the
 * existing save path already resolved for this session — the ids recaps, Strava
 * reconciliation and the longitudinal widget all join on. Re-deriving who was in the garage
 * from anything else would be a second identity path that can disagree with the first.
 *
 * THIS IS THE CHEAP ID-ONLY QUERY, the backend counterpart of the frontend's
 * `ParticipantRoster.getPresentParticipantIds()`. It deliberately does NOT go through a
 * roster build (`synthesizeRosterFromParticipants` / `convertParticipantsToRoster`), and
 * that is not only a cost argument: a roster entry is keyed for DISPLAY (`name` is
 * "KC Kern") while every join downstream is on the stable id ("kckern"), and a roster
 * includes anonymous device placeholders that match no real person. Attributing a
 * workout to a display name or to `device:40475` corrupts the record silently.
 *
 * PRESENCE IS MEMBERSHIP IN THE BLOCK, NOT A HEART-RATE STRAP. Strength work is routinely
 * done without one — filtering on `hr_device` would leave the most common strength session
 * attributed to nobody.
 *
 * @param {Object} [participants] The session's `participants` block, keyed by id.
 * @returns {string[]} Stable participant ids, in the block's own order, deduped.
 */
export function presentParticipantIds(participants) {
  if (!participants || typeof participants !== 'object') return [];
  const ids = [];
  for (const [id, entry] of Object.entries(participants)) {
    if (typeof id !== 'string') continue;
    const trimmed = id.trim();
    if (trimmed === '') continue;
    // A `device:<id>` key is an unclaimed strap, not a person. The frontend's presence
    // query drops these for the same reason: the id never matches a real user.
    if (trimmed.startsWith('device:')) continue;
    if (!entry || typeof entry !== 'object') continue;
    if (!ids.includes(trimmed)) ids.push(trimmed);
  }
  return ids;
}

/** A work step counts only if it names a group and an exercise. */
function completedKey(step) {
  if (!step || typeof step !== 'object') return null;
  if (step.kind != null && step.kind !== 'work') return null; // rest steps are not work
  const slug = typeof step.slug === 'string' ? step.slug.trim() : '';
  if (slug === '') return null;
  const groupIndex = Number(step.groupIndex);
  if (!Number.isInteger(groupIndex) || groupIndex < 0) return null;
  return `${groupIndex}\x00${slug}`;
}

/**
 * Tally the reported steps by (group, exercise).
 *
 * Duplicate slugs inside one group aggregate together. `expandWorkout` steps carry no
 * exercise index, so two entries of the same movement in one group are indistinguishable
 * in the report; summing them is the answer that keeps the total honest, where splitting
 * them arbitrarily would not.
 */
function tallyCompleted(completedSteps) {
  const counts = new Map();
  const list = Array.isArray(completedSteps) ? completedSteps : [];
  for (const step of list) {
    const key = completedKey(step);
    if (key === null) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Reduce a finished run to the block stored on the session.
 *
 * @param {Object} input
 * @param {Object} input.workout The AUTHORED workout (raw or normalized) — the plan.
 * @param {Array<Object>} input.completedSteps Work steps the runner reports finishing.
 * @param {string[]} [input.participants] Ids from {@link presentParticipantIds}.
 * @param {string} [input.completedAt] ISO timestamp; the caller owns the clock.
 * @returns {Object|null} The strength run block, or null when nothing was completed.
 */
export function makeStrengthRun({ workout, completedSteps, participants = [], completedAt = null } = {}) {
  const plan = makeWorkout(workout);
  const counts = tallyCompleted(completedSteps);
  if (counts.size === 0) return null;

  let setsCompleted = 0;
  let setsPlanned = 0;
  const groups = [];

  plan.groups.forEach((group, groupIndex) => {
    const exercises = [];
    for (const exercise of group.exercises) {
      const key = `${groupIndex}\x00${exercise.slug}`;
      const done = counts.get(key);
      if (!done) continue;
      counts.delete(key); // consumed; what remains is off-plan (see below)

      // An exercise is performed `rounds * sets` times — the same `totalSets` the runner
      // shows as "Set 2 of 4". A report claiming more than the plan is not clamped: it is
      // work somebody did, and silently deleting reps to make a record tidy is the one
      // thing this block must never do.
      const planned = group.rounds * exercise.sets;
      exercises.push({
        slug: exercise.slug,
        setsCompleted: done,
        setsPlanned: planned,
        ...(exercise.reps != null ? { reps: exercise.reps } : {}),
        ...(exercise.seconds != null ? { seconds: exercise.seconds } : {}),
        ...(exercise.load != null ? { load: exercise.load } : {}),
      });
      setsCompleted += done;
      setsPlanned += planned;
    }
    if (exercises.length === 0) return; // group never reached
    groups.push({ index: groupIndex, kind: groupKind(group), exercises });
  });

  // Anything left over was reported against a group/slug the plan does not contain — the
  // workout was edited between starting and finishing, or the report is malformed. It is
  // still work that happened, so it is recorded rather than dropped, in an `unplanned`
  // group that cannot be mistaken for part of the authored plan.
  if (counts.size > 0) {
    const exercises = [...counts.entries()].map(([key, done]) => ({
      slug: key.slice(key.indexOf('\x00') + 1),
      setsCompleted: done,
      setsPlanned: 0,
    }));
    setsCompleted += exercises.reduce((sum, e) => sum + e.setsCompleted, 0);
    groups.push({ index: -1, kind: 'unplanned', exercises });
  }

  if (groups.length === 0) return null;

  return {
    ...(plan.id != null ? { workoutId: plan.id } : {}),
    ...(plan.title != null ? { title: plan.title } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(participants.length > 0 ? { participants: [...participants] } : {}),
    setsCompleted,
    setsPlanned,
    groups,
  };
}

/**
 * Append a run to a session's strength block.
 *
 * WHY A LIST AND NOT ONE RUN. Bailing at two sets and then restarting the same workout is
 * ordinary, and so is a second workout after the first. Replacing on either would throw
 * away sets that were genuinely performed. Appending is the only rule under which the
 * record's total is the day's total.
 *
 * Re-posting the SAME run (a retried request, a double tap on Done) is not new work: a run
 * matching an existing one on workout and completion timestamp replaces it in place.
 *
 * @param {Object|null} existing The session's current `strength` block, if any.
 * @param {Object} run A block from {@link makeStrengthRun}.
 * @returns {{runs: Object[]}} The new strength block.
 */
export function appendStrengthRun(existing, run) {
  const runs = Array.isArray(existing?.runs) ? [...existing.runs] : [];
  if (!run || typeof run !== 'object') return { runs };

  const sameRun = (candidate) => candidate?.workoutId === run.workoutId
    && candidate?.completedAt != null
    && candidate.completedAt === run.completedAt;

  const at = runs.findIndex(sameRun);
  if (at >= 0) runs[at] = run;
  else runs.push(run);
  return { runs };
}

/**
 * Union two strength blocks of the same session, so neither side's runs are lost.
 *
 * Used wherever two copies of a session meet: a whole-session save meeting the
 * stored record, and a session merge. A run both sides hold (same workout and
 * completion time, or the same content when there is no completion time) is
 * kept once, in the incoming copy. Runs come out oldest first by completion
 * time; runs with no completion time keep their order after the timed ones.
 *
 * @param {Object|null} base The block already held (for a save: the stored one).
 * @param {Object|null} incoming The block arriving.
 * @returns {{runs: Object[]}|null} The union, or null when neither side has a run.
 */
export function mergeStrengthRuns(base, incoming) {
  const usable = (block) => (Array.isArray(block?.runs) ? block.runs.filter((run) => run && typeof run === 'object') : []);
  let merged = { runs: usable(base) };
  for (const run of usable(incoming)) {
    const untimedCopy = run.completedAt == null
      && merged.runs.some((held) => JSON.stringify(held) === JSON.stringify(run));
    if (!untimedCopy) merged = appendStrengthRun(merged, run);
  }
  if (merged.runs.length === 0) return null;
  const time = (run) => {
    const ms = Date.parse(run.completedAt ?? '');
    return Number.isFinite(ms) ? ms : Infinity;
  };
  const runs = merged.runs
    .map((run, position) => ({ run, position }))
    .sort((a, b) => (time(a.run) - time(b.run)) || (a.position - b.position))
    .map((entry) => entry.run);
  return { runs };
}

export default { presentParticipantIds, makeStrengthRun, appendStrengthRun, mergeStrengthRuns };
