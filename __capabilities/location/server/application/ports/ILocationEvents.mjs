/**
 * ILocationEvents: tells the rest of the house that location news arrived.
 * Events never carry coordinates.
 *
 * @module location/application/ports/ILocationEvents
 */
export class ILocationEvents {
  /**
   * A phone's batch was accepted. Best effort, at most once per batch while the
   * ledger keeps it (7 days): never on a resend, and not retried when it fails.
   * @param {{user: string, batchId: string, points: number, events: number, newestAt: string|null}} _event
   */
  pointsReceived(_event) { throw new Error('ILocationEvents.pointsReceived must be implemented'); }
}
export default ILocationEvents;
