/**
 * EventBusLocationEvents: ILocationEvents on the household event bus, topic
 * `location`. Server-side subscribers only: it uses the bus's `publish`, so
 * nothing reaches a WebSocket client. Never carries coordinates. Best effort:
 * IngestPoints marks the batch before it publishes, so a failed publish is not
 * repeated on the phone's resend.
 *
 * @module location/adapters/EventBusLocationEvents
 */
import { ILocationEvents } from '../application/ports/ILocationEvents.mjs';

export const LOCATION_TOPIC = 'location';

export class EventBusLocationEvents extends ILocationEvents {
  #publish;

  /** @param {{publish: (topic: string, payload: Object) => void}} deps - the bus's publish, bound; not its broadcast, which also sends to sockets */
  constructor({ publish }) {
    super();
    this.#publish = typeof publish === 'function' ? publish : null;
  }

  pointsReceived({ user, batchId, points, events, newestAt }) {
    this.#publish?.(LOCATION_TOPIC, { type: 'location.points.received', user, batchId, points, events, newestAt });
  }
}

export default EventBusLocationEvents;
