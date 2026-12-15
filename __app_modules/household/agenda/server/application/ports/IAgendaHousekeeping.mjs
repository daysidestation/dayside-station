/**
 * Port: the agenda's housekeeping runner, the one way live agenda data is
 * cleaned. Each step archives, verifies and only then deletes; a completed
 * step is recorded and never runs again. A `pending` step did what it could,
 * waits on live data (such as an open date), and runs again next pass.
 *
 * @typedef {Object} StepResult
 * @property {string} stepId
 * @property {'done'|'noop'|'pending'|'failed'} outcome
 * @property {string[]} [archived]
 * @property {string[]} [deleted]
 * @property {string[]} [rewritten]
 * @property {string} [code]  set when the step failed
 *
 * @typedef {Object} IAgendaHousekeeping
 * @property {(input: {householdId: string}) => Promise<{ran: StepResult[], expired: string[]}>} runPending
 *   Runs every step not yet recorded as completed, then expires archives past their retention.
 * @property {(input: {householdId: string, stepId: string}) => Promise<boolean>} [completed]
 *   Whether a step is recorded as completed; work that needs a step's data waits on it.
 */

/** Whether `value` implements IAgendaHousekeeping. */
export function isAgendaHousekeeping(value) {
  return typeof value?.runPending === 'function';
}

