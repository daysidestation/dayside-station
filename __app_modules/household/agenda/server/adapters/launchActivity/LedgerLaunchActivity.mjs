/**
 * ILaunchActivity over the launch ledger (interim, until the Launch aggregate
 * of Phase 9): an occurrence has a launch started while its ledger folder holds
 * an admitted launch with no result yet. A record that cannot be read is not
 * taken for one, so a broken file never holds a date open. A further meeting on
 * a day has no ledger folder (its scope has no legacy spelling).
 */
export class LedgerLaunchActivity {
  constructor({ ledger }) {
    if (typeof ledger?.startedIn !== 'function') throw new Error('Launch ledger required');
    this.ledger = ledger;
  }

  async hasStarted({ householdId, occurrenceId }) {
    if (occurrenceId.sequence) return false;
    return this.ledger.startedIn({ householdId, scopeId: occurrenceId.legacyScopeId() });
  }
}
