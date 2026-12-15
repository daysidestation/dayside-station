/**
 * The cutover's rule for series commands (Phase 8): the program still plans
 * the series, so only what a date alone has is changed through them (its own
 * items, hidden items, placements, title and start time), and only on an open
 * meeting date of the series (one its recurrence produces, not closed).
 *
 * A bonus meeting (an extra, Phase 9) is no date of the program's: all of it
 * is its own, so on an open one every occurrence command but presence is
 * accepted (cancel is `skip`, un-cancel `unskip`, checked for a collision by
 * ApplyCommands). Adding one (`addBonus`) is accepted only where bonus
 * meetings are on (`bonusMeetings()`: the series flag and the closed held reads).
 */
import { OccurrenceId } from '../domain/ids.mjs';

export const DATE_OWN_COMMANDS = Object.freeze(new Set(['addItem', 'removeItem', 'hide', 'place', 'setTitle', 'setDisplayStart']));
export const BONUS_COMMANDS = Object.freeze(new Set([...DATE_OWN_COMMANDS, 'changeItem', 'setNote', 'skip', 'unskip', 'move']));

const DATE_OWN_CHANGES = new Set(['hidden', 'placement']);

/**
 * A command as journaled, in the words the check reads: an occurrence journals
 * `hide` and `place` as `changeItem` of `hidden` or `placement` only.
 */
export function asJournaledDateOwn(command) {
  const keys = Object.keys(command?.change ?? {});
  if (command?.type !== 'changeItem' || !keys.length || !keys.every((key) => DATE_OWN_CHANGES.has(key))) return command;
  return { ...command, type: keys.includes('hidden') ? 'hide' : 'place' };
}

/** `(command, {householdId, seriesId}) → Promise<boolean>` over the series and occurrence repositories. */
export function dateOwnCommandCheck({ series, occurrences, bonusMeetings = () => false }) {
  return async (command, { householdId, seriesId }) => {
    if (command?.type === 'addBonus') return command.aggregate === seriesId && bonusMeetings() === true;
    if (typeof command?.aggregate !== 'string') return false;
    const occurrenceId = OccurrenceId.tryParse(command.aggregate);
    if (!occurrenceId || occurrenceId.seriesId !== seriesId) return false;
    const occurrence = await occurrences.get({ householdId, occurrenceId });
    if (occurrence.isClosed) return false;
    if (occurrence.origin === 'extra') return BONUS_COMMANDS.has(command.type);
    if (!DATE_OWN_COMMANDS.has(command.type) || occurrenceId.sequence) return false;
    const aggregate = await series.get({ householdId, seriesId });
    return aggregate.recurrence.produces(occurrenceId.date);
  };
}
