/**
 * Port: the agenda's housekeeping runner, the one way live agenda data is
 * cleaned. Each step archives, verifies and only then deletes; a completed
 * step is recorded and never runs again.
 *
 * @typedef {Object} StepResult
 * @property {string} stepId
 * @property {'done'|'noop'|'failed'} outcome
 * @property {string[]} [archived]
 * @property {string[]} [deleted]
 * @property {string[]} [rewritten]
 * @property {string} [code]  set when the step failed
 *
 * @typedef {Object} IAgendaHousekeeping
 * @property {(input: {householdId: string}) => Promise<{ran: StepResult[], expired: string[]}>} runPending
 *   Runs every step not yet recorded as completed, then expires archives past their retention.
 */

/** Whether `value` implements IAgendaHousekeeping. */
export function isAgendaHousekeeping(value) {
  return typeof value?.runPending === 'function';
}

