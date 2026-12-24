import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';

/**
 * The device gateway for tests that say with one function what a screen answers:
 * the bus fake's `waitForMessage(matches, timeoutMs)` resolves with the answer or rejects.
 * How the real gateway hears an answer on the bus is tested in its own file.
 */
export class WaitingDeviceGateway extends EventBusDeviceTransportGateway {
  #bus;

  constructor(options) {
    super(options);
    this.#bus = options.eventBus;
  }

  awaitCommandAck(deviceId, commandId, timeoutMs) {
    if (typeof this.#bus?.waitForMessage !== 'function') return null;
    return this.#bus.waitForMessage(message => message?.deviceId === deviceId && message?.commandId === commandId, timeoutMs);
  }
}
