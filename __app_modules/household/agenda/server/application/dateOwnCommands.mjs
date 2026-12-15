/**
 * The cutover's rule for series commands (Phase 8): the program still plans
 * the series, so only what a date alone has is changed through them (its own
 * items, hidden items, placements, title and start time), and only on an open
 * meeting date of the series (one its recurrence produces, not closed). A
 * sequenced (extra) meeting, `<series>/<date>-N`, is Phase 9's. Phase 9 moves
 * the rest.
 */
import { OccurrenceId } from '../domain/ids.mjs';

export const DATE_OWN_COMMANDS = Object.freeze(new Set(['addItem', 'removeItem', 'hide', 'place', 'setTitle', 'setDisplayStart']));

/** `(command, {householdId, seriesId}) → Promise<boolean>` over the series and occurrence repositories. */
export function dateOwnCommandCheck({ series, occurrences }) {
  return async (command, { householdId, seriesId }) => {
    if (!DATE_OWN_COMMANDS.has(command?.type) || typeof command.aggregate !== 'string') return false;
    const occurrenceId = OccurrenceId.tryParse(command.aggregate);
    if (!occurrenceId || occurrenceId.seriesId !== seriesId || occurrenceId.toString() !== OccurrenceId.of(seriesId, occurrenceId.date).toString()) return false;
    const aggregate = await series.get({ householdId, seriesId });
    if (!aggregate.recurrence.produces(occurrenceId.date)) return false;
    const occurrence = await occurrences.get({ householdId, occurrenceId });
    return !occurrence.isClosed;
  };
}
