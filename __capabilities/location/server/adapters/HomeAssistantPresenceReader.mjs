/**
 * HomeAssistantPresenceReader: IPresenceReader over a Home Assistant `person`
 * or `device_tracker` entity. Its state `home` is home; another zone or
 * `not_home` is away; `unknown`, `unavailable`, an empty state, a missing
 * entity or a failed read is unknown. The gateway is injected and resolved per
 * read; this file imports nothing from Home Assistant code.
 *
 * Any other entity kind is refused (unknown) rather than read: a binary sensor
 * or a toggle could be made to say `home` without anyone being there.
 *
 * @module location/adapters/HomeAssistantPresenceReader
 */
import { IPresenceReader } from '../application/ports/IPresenceReader.mjs';

const TRACKER = /^(person|device_tracker)\.[a-z0-9_]+$/;
// A read that has not answered by now is unknown: the use case runs every 30 s.
const READ_TIMEOUT_MS = 5000;
const NO_STATE = new Set(['', 'unknown', 'unavailable']);
const TIMED_OUT = Symbol('timed-out');

export class HomeAssistantPresenceReader extends IPresenceReader {
  #gateway; #timeoutMs;

  /**
   * @param {{gateway: () => ({getState: (entityId: string, options?: Object) => Promise<Object|null>}|null), timeoutMs?: number}} deps
   */
  constructor({ gateway, timeoutMs = READ_TIMEOUT_MS }) {
    super();
    if (typeof gateway !== 'function') throw new TypeError('HomeAssistantPresenceReader requires gateway');
    this.#gateway = gateway;
    this.#timeoutMs = timeoutMs;
  }

  async read({ tracker }) {
    if (typeof tracker !== 'string' || !TRACKER.test(tracker)) return { state: 'unknown', detail: 'unsupported_tracker' };
    const gateway = this.#gateway();
    if (!gateway?.getState) return { state: 'unknown', detail: 'no_gateway' };
    let entity;
    let timer = null;
    try {
      // Quiet: the gateway does not log a failed read; the use case warns once.
      const timedOut = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), this.#timeoutMs); });
      entity = await Promise.race([gateway.getState(tracker, { quiet: true, timeoutMs: this.#timeoutMs }), timedOut]);
    } catch {
      return { state: 'unknown', detail: 'read_failed' };
    } finally {
      clearTimeout(timer);
    }
    if (entity === TIMED_OUT) return { state: 'unknown', detail: 'timeout' };
    if (!entity) return { state: 'unknown', detail: 'not_found' };
    const state = typeof entity.state === 'string' ? entity.state : '';
    if (NO_STATE.has(state)) return { state: 'unknown', detail: `tracker_${state || 'empty'}` };
    return { state: state === 'home' ? 'home' : 'away', detail: null };
  }
}

export default HomeAssistantPresenceReader;
