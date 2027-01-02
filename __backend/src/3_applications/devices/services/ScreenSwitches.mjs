/**
 * The screens of each device that a remote can switch on and off, with their state. They go out with the device's
 * status (DeviceActivityService), so nobody asks for them separately.
 *
 * One is a display in `device_control.displays`, or the own screen of a tablet that runs the Dayside app. A screen that
 * nothing can switch is not listed, and neither is a speaker.
 *
 * @module applications/devices/services
 */

/** The id of a tablet's own screen. */
export const OWN_SCREEN = 'screen';
/** A state is read again when somebody looks at the device and it is older than this. */
const FRESH_MS = 10_000;
/** After this long without an answer the last state no longer counts. */
const LOST_MS = 30_000;

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const word = value => (typeof value === 'string' && value.trim() ? value.trim() : null);
const canSwitch = display => isMap(display) && (display.provider === 'terminal' || Boolean(display.on_script && display.off_script));

/**
 * @param {string} deviceId
 * @param {object|null} record  the device in the household's device file
 * @param {Array<{ id: string, name: string, page: string, display: string|null }>} screens  its screens, when it has several
 * @returns {Array<{ id: string, name: string, display: string|null, page: string|null }>}  `display` null: the tablet's own screen
 */
export function switchesOf(deviceId, record, screens = []) {
  if (!isMap(record) || record.type === 'speaker') return [];
  const deviceName = word(record.name) ?? deviceId;
  if (!record.device_control) {
    return record.content_control?.provider === 'dayside-android' ? [{ id: OWN_SCREEN, name: deviceName, display: null, page: null }] : [];
  }
  const displays = Object.entries(record.device_control.displays ?? {}).filter(([, display]) => canSwitch(display));
  const ofScreens = screens.filter(({ display }) => displays.some(([id]) => id === display))
    .map(({ id, name, display, page }) => ({ id, name, display, page }));
  const others = displays.filter(([id]) => !ofScreens.some(one => one.display === id || one.id === id))
    .map(([id, display]) => ({ id, name: word(display.name) ?? (displays.length === 1 ? deviceName : id), display: id, page: null }));
  return [...ofScreens, ...others];
}

export class ScreenSwitches {
  #recordOf; #screensOf; #deviceOf; #clock; #onChange; #logger;
  #states = new Map();

  /**
   * @param {object} deps
   * @param {(deviceId: string) => object|null} deps.recordOf
   * @param {(deviceId: string) => object[]} deps.screensOf
   * @param {(deviceId: string) => object|null} deps.deviceOf
   * @param {(deviceId: string) => void} deps.onChange  a state is not what was last told
   */
  constructor({ recordOf, screensOf = () => [], deviceOf, clock, onChange = () => {}, logger = null }) {
    this.#recordOf = recordOf;
    this.#screensOf = screensOf;
    this.#deviceOf = deviceOf;
    this.#clock = clock;
    this.#onChange = onChange;
    this.#logger = logger;
  }

  #switches(deviceId) { return switchesOf(deviceId, this.#recordOf(deviceId), this.#screensOf(deviceId)); }

  /** One switch of a device by the id a remote was told, or null. */
  find(deviceId, screenId) { return this.#switches(deviceId).find(({ id }) => id === screenId) ?? null; }

  /** What a remote is told, at once: the last known states. An old one is read again behind it. */
  list(deviceId) {
    const switches = this.#switches(deviceId);
    if (!switches.length) return [];
    const kept = this.#states.get(deviceId);
    if (this.#clock.now() - (kept?.askedAt ?? -Infinity) >= (kept?.reading ? LOST_MS : FRESH_MS)) void this.refresh(deviceId);
    return switches.map(({ id, name }) => ({ id, name, state: kept?.states[id] ?? 'unknown' }));
  }

  /** Reads the states now. @returns {Promise<Record<string, 'on'|'off'|'unknown'>>} by the switch's id */
  refresh(deviceId) {
    const kept = this.#states.get(deviceId) ?? { states: {}, readAt: -Infinity };
    this.#states.set(deviceId, kept);
    kept.askedAt = this.#clock.now();
    const turn = kept.turn = (kept.turn ?? 0) + 1;
    kept.reading = true;
    return this.#read(deviceId).then((states) => {
      // A later read, after a switch was used, knows better.
      if (kept.turn !== turn) return states;
      kept.reading = false;
      if (states) kept.readAt = this.#clock.now();
      else if (this.#clock.now() - kept.readAt < LOST_MS) return null;
      const before = JSON.stringify(kept.states);
      kept.states = states ?? {};
      if (JSON.stringify(kept.states) !== before) this.#onChange(deviceId);
      return states;
    }).then(states => states ?? {});
  }

  async #read(deviceId) {
    try {
      const device = this.#deviceOf(deviceId);
      const switches = this.#switches(deviceId);
      const own = switches.some(({ display }) => display === null) ? (await device.getStatus())?.screenOn : null;
      const displays = switches.some(({ display }) => display !== null) ? (await device.getState())?.power?.displays ?? {} : {};
      return Object.fromEntries(switches.map(({ id, display }) => {
        const state = display === null ? { true: 'on', false: 'off' }[own] : displays[display];
        return [id, state === 'on' || state === 'off' ? state : 'unknown'];
      }));
    } catch (error) {
      this.#logger?.debug?.('device.switches.unread', { deviceId, error: error?.message });
      return null;
    }
  }
}

export default ScreenSwitches;
