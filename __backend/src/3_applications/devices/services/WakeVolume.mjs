/**
 * The level a screen starts at when it is woken, in one place for every way of waking one.
 *
 * `set` writes a level, within a deadline, and keeps trying a television that is still starting.
 * `wake` turns a screen on and sets its default volume, but only when it was known to be off: a screen
 * that was already on keeps the level somebody chose. Neither ever throws for a level that cannot be set.
 */
const VOLUME_TIMEOUT_MS = 3000;
const POWER_READ_TIMEOUT_MS = 3000;
// A television that was just turned on shows a picture some seconds before it takes a volume.
const VOLUME_RETRY_MS = 2000;
const VOLUME_RETRIES = 20;
const STARTING = ['off', 'unavailable'];

export class WakeVolume {
  #devices; #displayPower; #scheduler; #newId; #logger;
  #retries = new Map(); // deviceId -> dispatchId of the wake whose level is still to be set

  /**
   * @param {object} deps
   * @param {{ get: (deviceId: string) => object|null }} [deps.devices]  needed by `wake`
   * @param {{ isDisplayOn: (deviceId: string) => Promise<{ state: string, source: string }> }} [deps.displayPower]  needed by `wake`
   * @param {{ wait: Function, withDeadline: Function }} deps.scheduler
   * @param {() => string} deps.newId
   */
  constructor({ devices = null, displayPower = null, scheduler, newId, logger = console }) {
    this.#devices = devices; this.#displayPower = displayPower; this.#scheduler = scheduler;
    this.#newId = newId; this.#logger = logger;
  }

  /** The device's default volume, never above its everyday cap; null when it has none. */
  levelOf(device) {
    const level = device?.defaultVolume ?? null;
    const cap = device?.volumePolicy?.cap ?? null;
    return level !== null && cap !== null ? Math.min(level, cap) : level;
  }

  /** A newer load decides the level now: stop trying to set an earlier one. */
  forget(deviceId) { this.#retries.delete(deviceId); }

  /**
   * @param {object} ask
   * @param {() => Promise<object>} ask.write
   * @param {boolean} ask.starting  the screen was just turned on, so it may take a level only later
   * @param {() => boolean} [ask.isCancelled]
   * @returns {Promise<{ ok: boolean, error?: string }>}
   */
  async set({ deviceId, dispatchId, level, write, starting, isCancelled }) {
    this.forget(deviceId);
    this.#logger.info?.('wake-and-load.volume.start', { deviceId, dispatchId, level });
    let result;
    try {
      result = await this.#scheduler.withDeadline(Promise.resolve().then(write), {
        milliseconds: VOLUME_TIMEOUT_MS, errorFactory: () => new Error('timeout'),
      });
    } catch (error) {
      result = { ok: false, error: error.message };
    }
    const later = !result?.ok && starting && STARTING.includes(result?.reason);
    if (result?.ok || later) this.#logger.info?.('wake-and-load.volume.done', { deviceId, dispatchId, level, ok: result.ok });
    else this.#logger.warn?.('wake-and-load.volume.failed', { deviceId, dispatchId, level, error: result?.error ?? null });
    if (later) void this.#whenReady({ deviceId, dispatchId, level, write, isCancelled });
    return result ?? { ok: false };
  }

  /**
   * Turn a screen on, and set its default volume when it was off.
   * @param {string} deviceId
   * @param {() => Promise<object>} powerOn
   * @returns {Promise<{ power: object, volume: Promise<object> }>}  `volume` settles within the deadline and never rejects
   */
  async wake(deviceId, powerOn) {
    const device = this.#devices.get(deviceId);
    const level = device?.hasCapability?.('volume') ? this.levelOf(device) : null;
    const wasOff = level !== null && await this.#isOff(deviceId);
    const power = await powerOn();
    const volume = wasOff
      ? this.set({ deviceId, dispatchId: this.#newId(), level, write: () => device.setVolume(level), starting: true })
      : Promise.resolve({ skipped: true });
    return { power, volume };
  }

  async #isOff(deviceId) {
    let reading;
    try {
      reading = await this.#scheduler.withDeadline(Promise.resolve().then(() => this.#displayPower.isDisplayOn(deviceId)), {
        milliseconds: POWER_READ_TIMEOUT_MS, errorFactory: () => new Error('timeout'),
      });
    } catch (error) {
      reading = { state: 'error', error: error.message };
    }
    // Only a clear "off" counts: a screen nobody can read may be on, at a level somebody chose.
    if (!['on', 'off'].includes(reading?.state) && reading?.source !== 'none') {
      this.#logger.warn?.('wake-and-load.volume.power-unread', { deviceId, state: reading?.state ?? null, error: reading?.error ?? null });
    }
    return reading?.state === 'off';
  }

  async #whenReady({ deviceId, dispatchId, level, write, isCancelled }) {
    this.#retries.set(deviceId, dispatchId);
    for (let attempt = 1; attempt <= VOLUME_RETRIES; attempt += 1) {
      await this.#scheduler.wait(VOLUME_RETRY_MS);
      if (this.#retries.get(deviceId) !== dispatchId || isCancelled?.()) return;
      const done = await Promise.resolve().then(write).catch(error => ({ ok: false, error: error.message }));
      if (done?.ok) {
        this.#logger.info?.('wake-and-load.volume.late', { deviceId, dispatchId, level, attempt });
        break;
      }
      if (attempt === VOLUME_RETRIES) this.#logger.warn?.('wake-and-load.volume.never-ready', { deviceId, dispatchId, level, error: done?.error ?? null });
    }
    if (this.#retries.get(deviceId) === dispatchId) this.#retries.delete(deviceId);
  }
}

export default WakeVolume;
