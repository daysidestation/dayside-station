/** How long a screen has to answer a power or page check before it counts as unreachable. */
const ANSWER_WITHIN_MS = 4000;

function deadline(work, { milliseconds }) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), milliseconds); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Which screens can be invited, and whether one can be reached now.
 *
 * `services()` is asked on every use (the station composes these after games):
 *   devices       listDevices()
 *   displayPower  isDisplayOn(id) → { state }, `'off'` only when the sensor says so
 *   handlers      isFresh(id): whether the screen's page was heard taking commands a moment ago; for a device with
 *                 two screens, whether its main screen's page was
 *   pairs         screens(id): the two screens of a device that has two, each with `power` and `role`
 *                 (`'main'` | `'sidecar'` | null); `[]` for any other device
 *
 * Nothing here wakes or loads a screen. A screen that is off stays off.
 */
export class TogetherScreens {
  #services;
  #readConfig;
  #logger;
  #withDeadline;
  #ignored = new Set();

  constructor({ services, readTogetherConfig, logger = console, withDeadline = deadline }) {
    if (typeof services !== 'function' || typeof readTogetherConfig !== 'function') {
      throw new Error('TogetherScreens requires services and readTogetherConfig');
    }
    this.#services = services;
    this.#readConfig = readTogetherConfig;
    this.#logger = logger;
    this.#withDeadline = withDeadline;
  }

  /** The configured screens that are real screen devices, as `{ id, name }`. */
  list() {
    const configured = this.#readConfig()?.screens ?? {};
    const real = new Set(this.#services().devices.listDevices()
      .filter(({ capabilities }) => capabilities?.screen).map(({ id }) => id));
    const screens = [];
    for (const [id, name] of Object.entries(configured)) {
      if (real.has(id)) {
        screens.push({ id, name: String(name) });
      } else if (!this.#ignored.has(id)) {
        this.#ignored.add(id);
        this.#logger.warn?.('together.screens.unknown-device', { id });
      }
    }
    return screens;
  }

  nameOf(id) {
    return this.list().find((screen) => screen.id === id)?.name ?? null;
  }

  /** `{ ok: true }`, or `{ ok: false, why: 'off' | 'unreachable' }`. Any failed or late read is `unreachable`. */
  async reach(id) {
    try {
      const { displayPower, handlers, pairs } = this.#services();
      const pair = pairs?.screens?.(id) ?? [];
      if (pair.length) return await this.#reachPair(pair, id, handlers);
      const power = await this.#within(() => displayPower.isDisplayOn(id));
      if (power?.state === 'off') return { ok: false, why: 'off' };
      const fresh = await this.#within(() => handlers.isFresh(id));
      return fresh === true ? { ok: true } : { ok: false, why: 'unreachable' };
    } catch (error) {
      this.#logger.warn?.('together.screens.reach-failed', { id, error: error?.message });
      return { ok: false, why: 'unreachable' };
    }
  }

  /**
   * A device with two screens is off only when none of its screens can show the invitation: the main one is neither
   * on nor online. Before the station knows which is main, the monitor counts as the main one.
   */
  async #reachPair(pair, id, handlers) {
    const main = pair.find(({ role }) => role === 'main') ?? pair[pair.length - 1];
    const fresh = await this.#within(() => handlers.isFresh(id)) === true;
    if (fresh) return { ok: true };
    return { ok: false, why: main.power === 'on' ? 'unreachable' : 'off' };
  }

  #within(read) {
    return this.#withDeadline(Promise.resolve().then(read), { milliseconds: ANSWER_WITHIN_MS });
  }
}

export default TogetherScreens;
