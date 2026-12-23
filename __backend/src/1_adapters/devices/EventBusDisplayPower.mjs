import { randomUUID } from 'node:crypto';

/**
 * Turns a display on or off through the terminal it is wired to, over the event
 * bus. The terminal connects to Station, so nothing here knows its address.
 *
 * Request `display.power.request` { requestId, deviceId, power: 'on' | 'off' };
 * the terminal answers `display.power.result` { requestId, success, error? }.
 */
export class EventBusDisplayPower {
  #bus; #timeoutMs; #pending = new Map();

  constructor({ eventBus, timeoutMs = 5000 }) {
    this.#bus = eventBus;
    this.#timeoutMs = timeoutMs;
    eventBus.onClientMessage((_clientId, message) => {
      if (message?.topic !== 'display.power.result') return;
      this.#pending.get(message.requestId)?.(message.success === true
        ? { ok: true }
        : { ok: false, error: message.error || 'The terminal could not send the command' });
    });
  }

  /** @returns {Promise<{ok: boolean, error?: string}>} */
  send(deviceId, power) {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const settle = (result) => {
        clearTimeout(timer);
        this.#pending.delete(requestId);
        resolve(result);
      };
      const timer = setTimeout(() => settle({ ok: false, error: 'The terminal did not answer' }), this.#timeoutMs);
      this.#pending.set(requestId, settle);
      this.#bus.broadcast('display.power.request', { requestId, deviceId, power });
    });
  }
}

export default EventBusDisplayPower;
