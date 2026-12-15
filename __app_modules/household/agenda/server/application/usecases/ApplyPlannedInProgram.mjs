/**
 * A series command the program still plans (Phase 9; see plannedInProgram.mjs),
 * applied as the program's own command under the same op id. The program
 * journals it with its inverse and writes the lists (which syncs the series
 * files first), so the TV shows it at once and the planner shows it as an edit
 * of its own; "Changes this week" lists it from the program journal.
 *
 *   execute({householdId, seriesId, opId, command, actor, device})
 *     → {opId, replayed, results: [{}], plannedIn: 'program'}
 *   undo({householdId, seriesId, opId, actor, device}) — the op `<opId>:undo`.
 *
 * A command the program cannot say is refused `planned_in_program`; one the
 * program refuses, `program_refused` with the program's reason. A change of
 * the meeting day is refused `meeting_day_in_planner`: it has its own route
 * (`PUT /:seriesId/calendar`), which moves every dated fact with it.
 *
 * A repeat of an op the program journal knows is a replay, answered without
 * translating again (the program may no longer say it). A move onto the day of
 * an open bonus meeting is refused `date_taken` (Phase 7's collision rule; the
 * program cannot see bonus meetings). A closed date answers `occurrence_closed`,
 * and a bonus meeting (whose people are the program's for its date)
 * `planned_in_program`, each saying so.
 */
import { programCommandFor } from '../plannedInProgram.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';

const MEETING_DAY = new Set(['changeRecurrence', 'restoreRecurrence']);
const refuse = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

export class ApplyPlannedInProgram {
  /**
   * `store`: the program store (readProgram, hasOp); `program`: the program service (applyCommands, undo);
   * `series`: ISeriesRepository; `occurrences`: IOccurrenceRepository (get, listOpen), for closed dates and bonus meetings.
   */
  constructor({ store, program, series, occurrences = null }) {
    if (!store?.readProgram || !store?.hasOp || !program?.applyCommands || !program?.undo || !series?.get) {
      throw new Error('ApplyPlannedInProgram dependencies required');
    }
    Object.assign(this, { store, program, series, occurrences });
  }

  /** Refuses what the program cannot be asked: a closed date, a bonus meeting, a move onto a bonus's day. */
  async check({ householdId, seriesId, command }) {
    if (!this.occurrences) return;
    const id = typeof command?.aggregate === 'string' ? OccurrenceId.tryParse(command.aggregate) : null;
    if (!id || id.seriesId !== seriesId) return;
    const occurrence = await this.occurrences.get({ householdId, occurrenceId: id });
    if (occurrence.isClosed) throw refuse('occurrence_closed', 'That meeting has closed: it can no longer change');
    if (occurrence.origin === 'extra') {
      throw refuse('planned_in_program', 'A bonus meeting has the people of the meeting dates: change them in the planner');
    }
    if (command.type === 'move' && typeof command.to === 'string' && command.to !== id.date) {
      const taken = (await this.occurrences.listOpen({ householdId, seriesId }))
        .some((open) => open.origin === 'extra' && open.status !== 'skipped' && open.effectiveDate.toString() === command.to);
      if (taken) throw refuse('date_taken', 'Another meeting is held that day', { field: 'to' });
    }
  }

  /** The program command for `command`, or null. */
  async translate({ householdId, seriesId, command }) {
    if (MEETING_DAY.has(command?.type)) throw refuse('meeting_day_in_planner', 'Change the meeting day from the planner (Meeting day…)');
    const program = (await this.store.readProgram({ householdId, seriesId }))?.document;
    if (!program) return null;
    const aggregate = (await this.series.exists?.({ householdId, seriesId })) === false ? null : await this.series.get({ householdId, seriesId });
    const series = { itemAliases: aggregate?.itemAliases ?? {} };
    return programCommandFor({ command, seriesId, series, program });
  }

  async execute({ householdId, seriesId, opId, command, actor = null, device = null }) {
    // A replay first: the program answers an op it has applied by its id alone, whatever it says now.
    const known = await this.store.hasOp({ householdId, seriesId, opId });
    let translated = { type: command?.type ?? 'replay' };
    if (!known) {
      await this.check({ householdId, seriesId, command });
      translated = await this.translate({ householdId, seriesId, command });
      if (!translated) throw refuse('planned_in_program', 'Change this in the planner table');
    }
    const result = await this.program.applyCommands({ householdId, seriesId, commands: [{ ...translated, op_id: opId }], actor, device });
    const rejection = (result.rejected ?? []).find((entry) => entry.op_id === opId) ?? result.rejected?.[0];
    if (rejection) {
      throw refuse('program_refused', rejection.message || 'The planner refused this change', { reason: rejection.code ?? null });
    }
    return { opId, replayed: known, results: [{}], plannedIn: 'program' };
  }

  async undo({ householdId, seriesId, opId, actor = null, device = null }) {
    const result = await this.program.undo({ householdId, seriesId, opId, undoOpId: `${opId}:undo`, actor, device });
    const rejection = result.rejected?.[0];
    if (rejection) throw refuse('program_refused', rejection.message || 'The planner refused this undo', { reason: rejection.code ?? null });
    return { opId: `${opId}:undo`, replayed: false, results: [{}] };
  }

  /** Whether the program's journal knows `opId` (so its undo is the program's). */
  knows({ householdId, seriesId, opId }) {
    return this.store.hasOp({ householdId, seriesId, opId });
  }
}
