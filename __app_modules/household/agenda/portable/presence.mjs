export { rowState } from '../../../../__capabilities/series-planning/portable/planner.mjs';

/** People with no one-date list are the standing people a rotation walks. */
export function standingPeople(program) {
  return program.people.filter((person) => !person.on);
}

/**
 * A standing person is present except on the dates they are `away`; a
 * one-date person only on their dates.
 */
export function personPresent(person, date) {
  if (!person.on) {
    return !person.away?.includes(date);
  }
  return person.on.includes(date);
}
