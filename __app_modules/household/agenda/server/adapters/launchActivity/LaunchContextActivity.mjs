/**
 * ILaunchActivity over the launch context (Phase 9; replaces the ledger reader of Phase 6): an
 * occurrence has a launch started while one of its items' launches is being begun (reserved,
 * not yet stale). The launch context answers; the agenda only names its occurrence.
 */
import { agendaOccurrenceKey } from '../../domain/services/launchScope.mjs';

export class LaunchContextActivity {
  /** `activity`: the launch context's `{isBeingLaunched({occurrenceKey})}`. */
  constructor({ activity }) {
    if (typeof activity?.isBeingLaunched !== 'function') throw new Error('Launch activity required');
    this.activity = activity;
  }

  isBeingLaunched({ householdId, occurrenceId }) {
    return this.activity.isBeingLaunched({ occurrenceKey: agendaOccurrenceKey(householdId, occurrenceId) });
  }
}
