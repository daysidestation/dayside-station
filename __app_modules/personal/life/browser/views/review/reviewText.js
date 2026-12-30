import { addCalendarDays } from '@/lib/calendarDay.js';
import { formatDateRange } from '../../lib/format.js';

export function reviewDates(period) {
  if (!period?.start || !period.end) return '';
  return formatDateRange(period.start, addCalendarDays(period.end, -1)) + ' (' + period.zone + ')';
}

/** Words and small helpers shared by the Review views. */

export const STEPS = Object.freeze(['From memory', 'With evidence', 'Decide', 'Letter']);

export const DECISION_KINDS = Object.freeze([
  { value: 'keep', label: 'Keep' },
  { value: 'change', label: 'Change' },
  { value: 'release', label: 'Release' },
  { value: 'remember', label: 'Remember' },
]);

export const KEPT_LABELS = Object.freeze({ yes: 'Kept', no: 'Dropped', unset: 'Not ruled on' });

export const FOLLOW_UP_QUESTIONS = Object.freeze({
  saw: 'What did the evidence help you see that memory did not?',
  affectedDay: 'Did it affect an ordinary day?',
  worthIt: 'Was the benefit worth the effort?',
});

export const WORTH_IT = Object.freeze([
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'unsure', label: 'Unsure' },
]);

export const NOTES_REASONS = Object.freeze({
  not_owner: 'Notes are not offered because this account is not the Notes owner.',
  not_configured: 'Notes are not offered because Notes is not set up on this install.',
  no_notebook: 'Notes are not offered because the resonance notebook was not found.',
  unavailable: 'Notes could not be reached, so none are offered this time.',
});

export const sourceOf = (ref) => (ref?.context === 'notes' ? 'notes' : ref?.source ?? '');

/** One string per ref, the same on every device. */
export const refId = (ref) => JSON.stringify([ref?.context ?? null, ref?.source ?? null, ref?.date ?? null, ref?.key ?? null]);

/**
 * What a source could be read for. A source with no range is "not available
 * for this period": the review cannot tell a trimmed day from an empty one, so
 * it claims neither.
 */
export function coverageLine(row) {
  if (!row?.from) return `${row?.source}: not available for this period`;
  return row.from === row.to ? `${row.source}: ${row.from}` : `${row.source}: ${row.from} to ${row.to}`;
}

// Use the author's assessment. Never infer an insight from their words.
export function reviewOutcome({ followUpState, noReturn, followUp }) {
  if (noReturn) return 'The follow-up window passed without a response. The pilot did not pass.';
  if (followUpState !== 'complete') return null;
  if (!followUp.saw?.trim() || followUp.worthIt === 'no') return 'The pilot did not pass.';
  if (followUp.worthIt === 'yes') {
    if (followUp.specific === true) return 'The pilot passed. You found a specific insight worth the effort.';
    if (followUp.specific == null) return 'No assessment of how specific the insight was.';
  }
  return followUp.repeat
    ? 'The second review was inconclusive. The pilot did not pass.'
    : 'The result is unclear. Try one more review with a different question.';
}

/** Where a review in the list stands. */
export function rowStatus(row) {
  if (row.status !== 'sealed') return `Draft, step ${row.cursor ?? 1} of ${STEPS.length}`;
  if (row.followUpState === 'complete') return 'Sealed. Follow-up answered';
  if (row.followUpState === 'due') return 'Sealed. Follow-up is ready';
  return row.dueOn ? `Sealed. Follow-up opens on ${row.dueOn}` : 'Sealed';
}
