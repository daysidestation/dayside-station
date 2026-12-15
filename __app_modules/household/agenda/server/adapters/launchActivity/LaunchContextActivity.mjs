/**
 * ILaunchActivity over the launch context (Phase 9; replaces the ledger reader of Phase 6): an
 * occurrence has a launch started while one of its items' launches is being begun (reserved,
 * not yet stale). The launch context answers; the agenda only names its occurrence.
 */
import { agendaOccurrenceKey } from '../../domain/services/launchScope.mjs';

export class LaunchContextActivity {
  /** `activity`: the launch context's `{hasStarted({occurrenceKey})}`. */
  constructor({ activity }) {
    if (typeof activity?.hasStarted !== 'function') throw new Error('Launch activity required');
    this.activity = activity;
  }

  hasStarted({ householdId, occurrenceId }) {
    return this.activity.hasStarted({ occurrenceKey: agendaOccurrenceKey(householdId, occurrenceId) });
  }
}
