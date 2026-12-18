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
const NO_STATE = new Set(['', 'unknown', 'unavailable']);

export class HomeAssistantPresenceReader extends IPresenceReader {
  #gateway;

  /** @param {{gateway: () => ({getState: (entityId: string) => Promise<Object|null>}|null)}} deps */
  constructor({ gateway }) {
    super();
    if (typeof gateway !== 'function') throw new TypeError('HomeAssistantPresenceReader requires gateway');
    this.#gateway = gateway;
  }

  async read({ tracker }) {
    if (typeof tracker !== 'string' || !TRACKER.test(tracker)) return { state: 'unknown', detail: 'unsupported_tracker' };
    const gateway = this.#gateway();
    if (!gateway?.getState) return { state: 'unknown', detail: 'no_gateway' };
    let entity;
    try {
      entity = await gateway.getState(tracker);
    } catch {
      return { state: 'unknown', detail: 'read_failed' };
    }
    if (!entity) return { state: 'unknown', detail: 'not_found' };
    const state = typeof entity.state === 'string' ? entity.state : '';
    if (NO_STATE.has(state)) return { state: 'unknown', detail: `tracker_${state || 'empty'}` };
    return { state: state === 'home' ? 'home' : 'away', detail: null };
  }
}

export default HomeAssistantPresenceReader;
