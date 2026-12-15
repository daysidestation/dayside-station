/**
 * Domain event: a meeting closed as held (Y1: the one event closing publishes).
 * It names the occurrence and the instant, never a launch (H1).
 */
export const OCCURRENCE_HELD = 'OccurrenceHeld';

/** The event for `occurrence`, just closed as held. */
export function occurrenceHeld(occurrence) {
  return Object.freeze({
    type: OCCURRENCE_HELD,
    occurrenceId: occurrence.id.toString(),
    heldAt: occurrence.held.heldAt.toISOString(),
    heldOn: occurrence.held.heldOn.toString(),
    heldLate: occurrence.held.heldLate,
  });
}
