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
 */
import { programCommandFor } from '../plannedInProgram.mjs';

const MEETING_DAY = new Set(['changeRecurrence', 'restoreRecurrence']);
const refuse = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

export class ApplyPlannedInProgram {
  /** `store`: the program store (readProgram, hasOp); `program`: the program service (applyCommands, undo); `series`: ISeriesRepository. */
  constructor({ store, program, series }) {
    if (!store?.readProgram || !store?.hasOp || !program?.applyCommands || !program?.undo || !series?.get) {
      throw new Error('ApplyPlannedInProgram dependencies required');
    }
    Object.assign(this, { store, program, series });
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
    const translated = await this.translate({ householdId, seriesId, command });
    if (!translated) throw refuse('planned_in_program', 'Change this in the planner table');
    const known = await this.store.hasOp({ householdId, seriesId, opId });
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
