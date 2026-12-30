/**
 * A coached set list: who counts presses for each repetition, and closes a set with the count reached.
 * Its place is `{ item, count, resting, done }`: the exercise now, the repetitions so far, whether the set just
 * ended, and the counts of the finished sets, one list for each exercise.
 */
const LONGEST_LIST = 20, MOST_SETS = 20, MOST_REPS = 500;
const whole = (value, from, to) => Number.isInteger(value) && value >= from && value <= to;

export function readPlan(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > LONGEST_LIST) return null;
  const plan = raw.map(row => ({ name: typeof row?.name === 'string' ? row.name.trim().slice(0, 80) : '', sets: row?.sets, reps: row?.reps }));
  return plan.every(row => row.name && whole(row.sets, 1, MOST_SETS) && whole(row.reps, 1, MOST_REPS)) ? plan : null;
}
export const startWorkout = ({ plan }) => ({ item: 0, count: 0, resting: false, done: plan.map(() => []) });
export function readWorkout(raw, { plan }) {
  const { item, count, resting, done } = raw ?? {};
  return whole(item, 0, plan.length - 1) && whole(count, 0, MOST_REPS) && Array.isArray(done) && done.length === plan.length
    && done.every(sets => Array.isArray(sets) && sets.length <= MOST_SETS && sets.every(reps => whole(reps, 0, MOST_REPS)))
    ? { item, count, resting: resting === true, done: done.map(sets => [...sets]) } : null;
}

export const countRep = (at, by = 1) => ({ ...at, resting: false, count: Math.min(MOST_REPS, Math.max(0, at.count + by)) });
export const choose = (at, item) => ({ ...at, item, count: 0, resting: false });
/** Writes the set down. The next exercise comes up when this one has all its sets. */
export function finishSet(at, plan) {
  if (!at.count || at.done[at.item].length >= MOST_SETS) return at;
  const done = at.done.map((sets, index) => (index === at.item ? [...sets, at.count] : sets));
  const open = plan.map((row, index) => done[index].length < row.sets);
  const next = open[at.item] ? at.item : [...plan.keys()].find(index => index > at.item && open[index]) ?? open.indexOf(true);
  return { item: next < 0 ? at.item : next, count: 0, resting: true, done };
}
/** Opens the last set of this exercise again, with its count. */
export function reopenSet(at) {
  const sets = at.done[at.item];
  return sets.length ? { ...at, count: sets.at(-1), resting: false, done: at.done.map((row, index) => (index === at.item ? row.slice(0, -1) : row)) } : at;
}
export const finished = (at, plan) => plan.every((row, index) => at.done[index].length >= row.sets);
/** "Squat 10, 10, 8 · Row 12", or nothing when no set was finished. */
export const summary = (at, plan) => plan.map((row, index) => (at.done[index].length ? `${row.name} ${at.done[index].join(', ')}` : ''))
  .filter(Boolean).join(' · ');

/** One exercise a line: "Squat 3x10", "3 x 10 Squat" or "Plank", which is one set of ten. */
export function parsePlan(text) {
  return readPlan(String(text).split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    const found = /(\d+)\s*[x×*]\s*(\d+)/i.exec(line);
    return { name: (found ? line.replace(found[0], ' ') : line).replace(/\s+/g, ' ').replace(/^[\s:,-]+|[\s:,-]+$/g, ''),
      sets: found ? Number(found[1]) : 1, reps: found ? Number(found[2]) : 10 };
  }));
}
