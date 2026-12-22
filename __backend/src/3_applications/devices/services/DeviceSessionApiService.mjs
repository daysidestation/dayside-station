import { validateHandoffParams } from '#shared-contracts/media/handoff.mjs';

/** A session in one of these is playing (or about to): paused, idle and ended are not. */
const PLAYING_STATES = new Set(['playing', 'buffering']);

const nonEmpty = (value) => typeof value === 'string' && value.length > 0;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export class DeviceSessionApiService {
  #sessions; #logger; #wakeable;
  /**
   * @param {Object} deps
   * @param {(deviceId: string) => boolean} [deps.wakeable] whether home can turn the screen on
   *   before content loads (a TV's power, a kiosk app's own screen control).
   */
  constructor({ sessionControl = null, wakeable = () => false, logger = console } = {}) {
    this.#sessions = sessionControl; this.#wakeable = wakeable; this.#logger = logger;
  }
  configured() { return !!this.#sessions; }
  /**
   * What an online screen has open (playing, buffering or paused on an item), for "Replace it?".
   * Null when it is idle, asleep, never heard from or the cache cannot say: a load then goes ahead.
   * @returns {{ title: string|null, contentId: string|null, state: string }|null}
   */
  busyWith(deviceId) {
    let last = null;
    try { last = this.#sessions?.getSnapshot?.(deviceId) ?? null; } catch { return null; }
    const snap = last?.snapshot;
    if (!last || last.online !== true || !snap?.currentItem) return null;
    if (!['playing', 'buffering', 'paused'].includes(snap.state)) return null;
    const item = snap.currentItem;
    return { title: nonEmpty(item.title) ? item.title : null, contentId: nonEmpty(item.contentId) ? item.contentId : null, state: snap.state };
  }
  snapshot(deviceId) { return this.#sessions.getSnapshot(deviceId); }
  /**
   * The devices playing now, from the last snapshot each sent: online, and playing or
   * buffering. One read of the cache, for a count (the phone's Devices badge) without
   * asking every player in turn.
   * @returns {string[]}
   */
  playing() {
    const ids = typeof this.#sessions.knownDeviceIds === 'function' ? this.#sessions.knownDeviceIds() : [];
    return ids.filter((id) => {
      const last = this.#sessions.getSnapshot(id);
      return !!last && last.online === true && PLAYING_STATES.has(last.snapshot?.state);
    }).sort();
  }
  /** A send wakes it: to the person sending, a sleeping wakeable screen is ready. */
  canWake(deviceId) {
    try { return this.#wakeable(deviceId) === true; } catch { return false; }
  }
  transport(deviceId, { action, value, commandId, origin, keepMusic, move, override }) {
    this.#logger.info?.('device.router.session.transport', { deviceId, action, commandId, originKind: origin?.kind ?? null, ...(move?.moveId ? { moveId: move.moveId } : {}) });
    if (typeof this.#sessions.transport === 'function') {
      return this.#sessions.transport(deviceId, { action, value, commandId, origin, ...(keepMusic !== undefined ? { keepMusic } : {}), ...(move ? { move } : {}), ...(override !== undefined ? { override } : {}) });
    }
    return this.#sessions.sendCommand({ targetDevice: deviceId, command: 'transport', commandId,
      params: { action, ...(value !== undefined ? { value } : {}), ...(keepMusic !== undefined ? { keepMusic } : {}), ...(move ?? {}), ...(override !== undefined ? { override } : {}) }, ...(origin ? { origin } : {}) });
  }
  /** A remote-control press (the phone's D-pad). Logged at debug: a held direction repeats. */
  input(deviceId, { action, direction, commandId, origin }) {
    this.#logger.debug?.('device.router.input', { deviceId, action, direction: direction ?? null, commandId, originKind: origin?.kind ?? null });
    if (typeof this.#sessions.input === 'function') return this.#sessions.input(deviceId, { action, direction, commandId, origin });
    return this.#sessions.sendCommand({ targetDevice: deviceId, command: 'input', commandId,
      params: { action, ...(action === 'navigate' ? { direction } : {}) }, ...(origin ? { origin } : {}) });
  }
  queue(deviceId, commandId, params, origin) {
    this.#logger.info?.('device.router.session.queue', { deviceId, op: params.op, commandId, originKind: origin?.kind ?? null, ...(params.moveId ? { moveId: params.moveId } : {}) });
    if (typeof this.#sessions.queue === 'function') return this.#sessions.queue(deviceId, commandId, params, origin);
    return this.#sessions.sendCommand({ targetDevice: deviceId, command: 'queue', commandId, params, ...(origin ? { origin } : {}) });
  }
  config(deviceId, { setting, value, commandId, origin }) {
    const field = setting === 'shuffle' ? 'enabled'
      : setting === 'repeat' ? 'mode'
        : setting === 'volume' ? 'level'
          : setting === 'playbackRate' ? 'rate'
            : setting === 'fullscreen' ? 'on' : setting;
    this.#logger.info?.(`device.router.session.${setting}`, { deviceId, [field]: value, commandId });
    if (typeof this.#sessions.config === 'function') {
      return this.#sessions.config(deviceId, { setting, value, commandId, origin });
    }
    return this.#sessions.sendCommand({ targetDevice: deviceId, command: 'config', commandId,
      params: { setting, value }, ...(origin ? { origin } : {}) });
  }
  /** Screen session actions: sleep timer, resume-sleep, put-back, countdown (tech doc §6.2.6). */
  session(deviceId, { action, params = {}, commandId, origin }) {
    this.#logger.info?.('device.router.session.action', { deviceId, action, commandId, originKind: origin?.kind ?? null });
    if (typeof this.#sessions.session === 'function') {
      return this.#sessions.session(deviceId, { action, params, commandId, origin });
    }
    return this.#sessions.sendCommand({ targetDevice: deviceId, command: 'session', commandId,
      params: { action, ...params }, ...(origin ? { origin } : {}) });
  }
  claim(deviceId, commandId, origin) {
    this.#logger.info?.('device.router.session.claim', { deviceId, commandId });
    return this.#sessions.claim(deviceId, { commandId, ...(origin ? { origin } : {}) });
  }
  handoff(deviceId, request) {
    const { commandId, params } = request ?? {};
    if (!isRecord(request) || Object.keys(request).some((key) => key !== 'commandId' && key !== 'params')) {
      return Promise.resolve({ ok: false, commandId, code: 'INVALID_ENVELOPE', error: 'handoff request must contain only commandId and params' });
    }
    if (!nonEmpty(commandId)) return Promise.resolve({ ok: false, code: 'INVALID_ENVELOPE', error: 'commandId required (non-empty string)' });
    if (!isRecord(params)) return Promise.resolve({ ok: false, commandId, code: 'INVALID_ENVELOPE', error: 'params required (object)' });
    const validation = validateHandoffParams(params);
    if (!validation.valid) return Promise.resolve({ ok: false, commandId, code: 'INVALID_ENVELOPE', error: validation.errors[0] || 'Invalid handoff params' });
    this.#logger.info?.('device.router.session.handoff', { deviceId, commandId, op: params.op });
    if (typeof this.#sessions.handoff === 'function') {
      return this.#sessions.handoff(deviceId, { commandId, params });
    }
    return this.#sessions.sendCommand({ targetDevice: deviceId, command: 'handoff', commandId, params });
  }
}
