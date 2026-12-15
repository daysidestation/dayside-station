/**
 * Port: where agenda domain events go (Y1: `OccurrenceHeld`, and from Phase 8
 * `AgendaChanged`). A failure to publish never undoes the change it reports.
 *
 * @typedef {Object} IAgendaEventPublisher
 * @property {(event: {type: string}) => Promise<void>|void} publish
 */

/** Whether `value` implements IAgendaEventPublisher. */
export function isAgendaEventPublisher(value) {
  return typeof value?.publish === 'function';
}
