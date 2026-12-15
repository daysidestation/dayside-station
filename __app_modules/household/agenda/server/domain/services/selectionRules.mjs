/**
 * One pure evaluator per SelectionRule kind (C3): what a series item shows on
 * a date nobody chose a value for. Inputs:
 *
 *   - `cursor`: where the rule continues from (the latest held date's cursor
 *     for the item; a `once` value never moves it, a `carry` value does);
 *   - `itemValue`: the item's own target;
 *   - `people`: the standing people in order, each `{ref, here}` for the date;
 *   - `sequence`: the ordered entries of a `next` rule's container.
 *
 * Returns `{value, flags}`, or `{off: true}` when the rule leaves the item off.
 * Flags never block anything; they are shown in the planner.
 */
import { ParticipantRef } from '../ids.mjs';

/** The default count of held meetings a chosen value is checked against. */
const DEFAULT_RECENT = 4;
/** The placeholder a rotation over people fills with the person's id. */
const PERSON_ID = '{person.id}';

function repeat(rule, { cursor, itemValue }) {
  return { value: cursor ?? itemValue ?? null, flags: [] };
}

function turnsOf(rule, people) {
  if (rule.values) return rule.values.map((value) => ({ value, here: true }));
  return people.map(({ ref, here }) => ({ value: rule.value.replaceAll(PERSON_ID, ParticipantRef.parse(String(ref)).id), here }));
}

/** The entry after the cursor, passing over anyone away; with everyone away the order goes on. */
function rotate(rule, { cursor, people = [] }) {
  const turns = turnsOf(rule, people);
  if (!turns.length) return { value: cursor ?? null, flags: ['not_picked'] };
  const index = turns.findIndex((turn) => turn.value === cursor);
  for (let step = 1; step <= turns.length; step += 1) {
    const turn = turns[(index + step) % turns.length];
    if (turn.here) return { value: turn.value, flags: [] };
  }
  return { value: turns[(index + 1) % turns.length].value, flags: [] };
}

/** The entry after the cursor in the container; at the end (or off the list) hold it, flagged. */
function next(rule, { cursor, sequence = [] }) {
  if (cursor === undefined || cursor === null) {
    return sequence.length ? { value: sequence[0], flags: [] } : { value: null, flags: ['sequence_finished'] };
  }
  const index = sequence.indexOf(cursor);
  if (index >= 0 && index + 1 < sequence.length) return { value: sequence[index + 1], flags: [] };
  return { value: cursor, flags: ['sequence_finished'] };
}

function pick(rule, { cursor }) {
  if (rule.whenEmpty === 'off') return { off: true };
  return { value: cursor ?? null, flags: ['not_picked'] };
}

const EVALUATORS = Object.freeze({ repeat, rotate, next, pick });

/** What `rule` gives on a date with nothing chosen. */
export function evaluateRule(rule, input = {}) {
  return EVALUATORS[rule.kind](rule, input);
}

/** Whether a value chosen by hand for a `pick` item played within its recent count of held meetings. */
export function usedRecently(rule, value, recent = []) {
  if (rule.kind !== 'pick' || value === undefined || value === null) return false;
  return recent.slice(0, rule.recent ?? DEFAULT_RECENT).includes(value);
}
