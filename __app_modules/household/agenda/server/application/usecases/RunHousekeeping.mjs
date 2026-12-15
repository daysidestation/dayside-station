import { isAgendaHousekeeping } from '../ports/IAgendaHousekeeping.mjs';

/**
 * Runs the pending agenda housekeeping steps and logs one summary line.
 * Never throws: it runs inside the program jobs, which must keep going.
 */
export class RunHousekeeping {
  /** @param {{housekeeping: import('../ports/IAgendaHousekeeping.mjs').IAgendaHousekeeping, logger?: object}} deps */
  constructor({ housekeeping, logger = console }) {
    if (!isAgendaHousekeeping(housekeeping)) {
      throw new Error('RunHousekeeping requires a housekeeping port');
    }
    this.housekeeping = housekeeping;
    this.logger = logger;
  }

  /** Whether `stepId` is recorded as completed; false (logged) when that cannot be told. Never throws. */
  async completed({ householdId, stepId }) {
    if (typeof this.housekeeping.completed !== 'function') return false;
    try {
      return (await this.housekeeping.completed({ householdId, stepId })) === true;
    } catch (error) {
      this.logger.warn?.('agenda.housekeeping.ledger_unreadable', { stepId, code: error.code ?? null, message: error.message });
      return false;
    }
  }

  async execute({ householdId, reason = null }) {
    try {
      const { ran = [], expired = [] } = await this.housekeeping.runPending({ householdId });
      const count = (outcome) => ran.filter((step) => step.outcome === outcome).length;
      const total = (key) => ran.reduce((sum, step) => sum + (step[key]?.length ?? 0), 0);
      const summary = {
        reason,
        steps: ran.length,
        done: count('done'),
        noop: count('noop'),
        pending: count('pending'),
        failed: count('failed'),
        archived: total('archived'),
        deleted: total('deleted'),
        rewritten: total('rewritten'),
        expired: expired.length,
      };
      if (ran.length || expired.length) {
        this.logger.info?.('agenda.housekeeping.pass', summary);
      }
      return { ran, expired };
    } catch (error) {
      this.logger.error?.('agenda.housekeeping.pass_failed', { reason, code: error.code ?? null, message: error.message });
      return null;
    }
  }
}
