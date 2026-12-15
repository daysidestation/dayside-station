/**
 * Undoes an op by applying its journaled inverses, last command first, as a
 * new op `<opId>:undo` (O9). It is refused:
 *
 *   - for an op the journal does not have, or one still unfinished or refused;
 *   - for an op already undone (`already_undone`), and for an undo itself:
 *     there is no redo (`undo_of_undo`); make the change again instead;
 *   - when the op touched a closed date (C4, S4): the past is frozen;
 *   - as a conflict, when a fragment the op touched has changed since (the
 *     later change would be lost).
 *
 * Inverses go through ApplyCommands, so an undone move or unskip meets the
 * same collision checks as any other.
 */
import { ValidationError, OccurrenceId } from '../../domain/ids.mjs';
import { isSeriesRepository } from '../ports/ISeriesRepository.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';
import { isJournal } from '../ports/IJournal.mjs';
import { latestByIndex, stableJson } from './ApplyCommands.mjs';

const UNDO_SUFFIX = ':undo';

function refuse(code, message, field, value) {
  return new ValidationError(message, { code, field, value });
}

export class Undo {
  constructor({ series, occurrences, journal, serialization, applyCommands }) {
    if (!isSeriesRepository(series) || !isOccurrenceRepository(occurrences) || !isJournal(journal)
      || typeof serialization?.run !== 'function' || typeof applyCommands?.applyWithin !== 'function') {
      throw new Error('Undo dependencies required');
    }
    Object.assign(this, { series, occurrences, journal, serialization, applyCommands });
  }

  /** `{householdId, seriesId, opId, removeDefaults?, meta?}` → the undo op's result (`meta` as ApplyCommands journals it). */
  execute({ householdId, seriesId, opId, removeDefaults = false, meta = null }) {
    return this.serialization.run({ householdId, seriesId }, async () => {
      if (String(opId).endsWith(UNDO_SUFFIX)) throw refuse('undo_of_undo', 'An undo cannot be undone; make the change again', 'opId', opId);
      const undoOpId = `${opId}${UNDO_SUFFIX}`;
      const undone = latestByIndex(await this.journal.find(undoOpId));
      if (undone.length && undone.every((record) => record.state === 'applied')) {
        throw refuse('already_undone', 'This change has already been undone', 'opId', opId);
      }
      // An undo interrupted part-way is finished (or its refusal repeated).
      if (undone.length) return this.applyCommands.applyWithin({ householdId, seriesId, opId: undoOpId });
      const latest = latestByIndex(await this.journal.find(opId));
      if (!latest.length) throw refuse('undo_unknown_op', 'Nothing to undo for this op', 'opId', opId);
      if (latest.some((record) => record.state === 'failed')) throw refuse('op_failed', 'This change was refused, so there is nothing to undo', 'opId', opId);
      // A change half-applied across dates is finished by resume, never undone part-way.
      if (latest.some((record) => record.state !== 'applied')) throw refuse('undo_incomplete', 'This change has not finished; try again shortly', 'opId', opId);

      // The last record that touched each fragment holds what the fragment must still be.
      const touched = new Map();
      for (const record of latest) touched.set(`${record.aggregate}\u0000${record.fragment.key}`, record);
      for (const record of touched.values()) {
        const aggregate = await this.#read({ householdId, seriesId, aggregate: record.aggregate });
        if (aggregate.isClosed) {
          throw refuse('occurrence_closed', 'This meeting is closed', 'occurrence', record.aggregate);
        }
        if (stableJson(aggregate.fragment(record.fragment.key)) !== stableJson(record.fragment.value)) {
          throw refuse('undo_conflict', 'This was changed again since; undo the later change first', record.fragment.key, record.aggregate);
        }
      }
      const commands = await this.journal.inverseOf(opId);
      return this.applyCommands.applyWithin({ householdId, seriesId, opId: undoOpId, commands, removeDefaults, meta });
    });
  }

  #read({ householdId, seriesId, aggregate }) {
    if (aggregate === 'series') return this.series.get({ householdId, seriesId });
    return this.occurrences.get({ householdId, occurrenceId: OccurrenceId.parse(aggregate, { seriesId }) });
  }
}
