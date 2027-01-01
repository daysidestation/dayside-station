/**
 * Switches one screen of a device on or off for a remote, by the id ScreenSwitches gave it. A screen of a device that
 * is switched off is saved and guarded as the whole device is.
 *
 * @module applications/devices/services
 */
export class ScreenSwitchControlService {
  #switches; #fleet; #screenControl; #addressOf; #logger;

  /**
   * @param {object} deps
   * @param {import('./ScreenSwitches.mjs').ScreenSwitches} deps.switches
   * @param {import('./DeviceFleetControlService.mjs').DeviceFleetControlService} deps.fleet
   * @param {import('./DeviceScreenControlService.mjs').DeviceScreenControlService} deps.screenControl  for a tablet's own screen
   * @param {(page: string) => string} [deps.addressOf]
   */
  constructor({ switches, fleet, screenControl, addressOf = page => page, logger = console }) {
    this.#switches = switches;
    this.#fleet = fleet;
    this.#screenControl = screenControl;
    this.#addressOf = addressOf;
    this.#logger = logger;
  }

  /**
   * @param {'on'|'off'|'toggle'} wanted
   * @returns {Promise<{ kind: 'ok', result: object } | { kind: 'no_screen'|'not_found'|'busy' } | { kind: 'unknown_state', name: string }>}
   */
  async turn(deviceId, screenId, wanted, { force = false } = {}) {
    const one = this.#switches.find(deviceId, screenId);
    if (!one) return { kind: 'no_screen' };
    let action = wanted;
    if (wanted === 'toggle') {
      const state = (await this.#switches.refresh(deviceId))[one.id];
      if (state !== 'on' && state !== 'off') {
        this.#logger.info?.('device.switch.state-unknown', { deviceId, screen: one.id });
        return { kind: 'unknown_state', name: one.name };
      }
      action = state === 'on' ? 'off' : 'on';
    }
    this.#logger.info?.('device.switch', { deviceId, screen: one.id, wanted, action });
    const answer = await (action === 'on' ? this.#on(deviceId, one) : this.#off(deviceId, one, force));
    void this.#switches.refresh(deviceId);
    return answer.kind === 'ok' ? { kind: 'ok', result: { ...answer.result, action, screen: { id: one.id, name: one.name } } } : answer;
  }

  #on(deviceId, { display }) {
    return display === null ? this.#screenControl.switchTo(deviceId, true) : this.#fleet.powerOn(deviceId, display);
  }

  #off(deviceId, { display, page }, force) {
    return this.#fleet.powerOff(deviceId, { display, force,
      ...(page && { place: this.#addressOf(page) }),
      ...(display === null && { by: async () => (await this.#screenControl.switchTo(deviceId, false)).result }) });
  }
}

export default ScreenSwitchControlService;
