import {
  InvalidInputError,
  StateConflictError,
} from '#apps/common/errors/SemanticErrors.mjs';

const NO_PARAMS = Object.freeze({});
const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+$/;
const LOCALE_RE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z]{2})?$/;

function onlyParams(params, allowed, normalize = () => NO_PARAMS) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw invalid('action parameters must be an object', 'params');
  }
  const unexpected = Object.keys(params).find(key => !allowed.includes(key));
  if (unexpected) throw invalid(`Unexpected action parameter: ${unexpected}`, unexpected);
  return normalize(params);
}

const noParams = params => onlyParams(params, []);

const ACTIONS = Object.freeze({
  'screen-on': noParams,
  'screen-off': noParams,
  'set-brightness': params => onlyParams(params, ['level'], value => ({
    level: integer(value.level, 'level', 0, 255),
  })),
  'load-start-url': noParams,
  'load-url': params => onlyParams(params, ['url'], value => ({ url: webUrl(value.url, 'url') })),
  refresh: noParams,
  'reset-webview': noParams,
  foreground: noParams,
  'restart-app': noParams,
  'kiosk-lock': noParams,
  'kiosk-unlock': noParams,
  'maintenance-enable': noParams,
  'maintenance-disable': noParams,
  'overlay-message': params => onlyParams(params, ['text'], value => ({
    text: limitedText(value.text, 'text', { allowEmpty: true }),
  })),
  'set-volume': params => onlyParams(params, ['level'], value => ({
    level: integer(value.level, 'level', 0, 100),
  })),
  speak: params => onlyParams(params, ['text', 'locale'], value => {
    const normalized = { text: limitedText(value.text, 'text') };
    if (value.locale !== undefined && value.locale !== '') {
      if (typeof value.locale !== 'string' || !LOCALE_RE.test(value.locale)) {
        throw invalid('locale must look like en or en-US', 'locale');
      }
      normalized.locale = value.locale.replace('_', '-');
    }
    return normalized;
  }),
  'launch-app': params => onlyParams(params, ['package'], value => {
    const packageName = limitedText(value.package, 'package', { max: 255 });
    if (!PACKAGE_RE.test(packageName)) {
      throw invalid('package must be a valid Android package name', 'package');
    }
    return { package: packageName };
  }),
  reboot: noParams,
  'owner-release': noParams,
  'owner-resume': noParams,
  'home-lock': noParams,
  // The device destroys its own kiosk window the way the system does, so its relaunch
  // watchdog can be proven with no USB debugging. Only on an idle device (see #assertIdle).
  'drill-kiosk-loss': noParams,
  // The server cuts and restores the piano's plug, so the tablet's piano doctor meets a
  // real power-on with nobody at the switch. Run by the server (hostActions), never sent
  // to the device. Only on an idle device.
  'drill-piano-power': noParams,
});

/** Actions that take the screen away from whoever is at the device: run only when it is idle. */
const IDLE_ONLY_ACTIONS = new Set(['drill-kiosk-loss', 'drill-piano-power']);

/** Actions the server carries out itself for the device; refused where no server handler is wired. */
const HOST_ACTIONS = new Set(['drill-piano-power']);

/**
 * Value checks for a setting whose type the device declares. They only make
 * the value the declared type; what the value means is the device's to judge.
 */
const TYPED_SETTING_NORMALIZERS = Object.freeze({
  boolean: value => boolean(value, 'value'),
  number: (value) => {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isFinite(number)) throw invalid('value must be a number', 'value');
    return number;
  },
  // No range: what a sensible value is belongs to the device, which rejects
  // one it does not accept.
  integer: (value) => {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (!Number.isInteger(number)) throw invalid('value must be a whole number', 'value');
    return number;
  },
  string: value => limitedText(value, 'value', { allowEmpty: true, max: 2048 }),
});

/**
 * Settings of a self-describing device that are listed and never editable
 * from the Admin console, whatever their type. Each one widens what the device
 * will do or who may drive it: the debug switches (remote exec among them),
 * the origins and start URL that receive the page bridge, the control API's
 * own settings, and the lockdown policy. They are changed on the device.
 */
const PROTECTED_TYPED_SETTING_PREFIXES = Object.freeze(['debug.', 'control.', 'lockdown.']);
const PROTECTED_TYPED_SETTING_KEYS = new Set(['webview.bridgeOrigins', 'webview.startUrl']);

function isProtectedTypedSetting(key) {
  return PROTECTED_TYPED_SETTING_KEYS.has(key)
    || PROTECTED_TYPED_SETTING_PREFIXES.some(prefix => key.startsWith(prefix));
}

/** The console has one numeric control; an integer setting is shown as a number. */
const consoleType = type => (type === 'integer' ? 'number' : type);

/** A session lasts from one minute to four hours. */
const SESSION_MIN_MS = 60_000;
const SESSION_MAX_MS = 240 * 60_000;
const SESSION_KINDS = Object.freeze(['game', 'video']);
/** A game id as the emulator library names it (`pokemon-red`). */
const GAME_REF_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
/** A content id: `<source>:<local id>` (`plex:266151`). */
const CONTENT_REF_RE = /^[a-z][a-z0-9_-]*:[^\s]{1,255}$/;
const SESSION_FIELDS = ['for', 'experience', 'durationMs', 'reason'];
const EXPERIENCE_FIELDS = ['kind', 'ref', 'title'];

function invalid(message, field) {
  return new InvalidInputError(message, { code: 'INVALID_REMOTE_DEVICE_INPUT', context: { field } });
}

function integer(value, field, min, max) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw invalid(`${field} must be an integer from ${min} to ${max}`, field);
  }
  return number;
}

function boolean(value, field) {
  if (typeof value !== 'boolean') throw invalid(`${field} must be a boolean`, field);
  return value;
}

function limitedText(value, field, { allowEmpty = false, max = 500 } = {}) {
  if (typeof value !== 'string') throw invalid(`${field} must be a string`, field);
  const text = value.trim();
  if (!allowEmpty && !text) throw invalid(`${field} is required`, field);
  if (text.length > max) throw invalid(`${field} must be ${max} characters or fewer`, field);
  return text;
}

function webUrl(value, field) {
  const text = limitedText(value, field, { max: 2048 });
  let parsed;
  try { parsed = new URL(text); }
  catch { throw invalid(`${field} must be an absolute HTTP(S) URL`, field); }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw invalid(`${field} must be an absolute HTTP(S) URL`, field);
  }
  return parsed.toString();
}

function isSensitiveSetting(key) {
  return /(password|secret|token|credential)/i.test(key);
}

function displayType(value) {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (value === null) return 'null';
  return 'string';
}

/** Actions that change how locked a kiosk is. */
const LOCK_ACTIONS = new Set(['kiosk-lock', 'kiosk-unlock', 'maintenance-enable', 'maintenance-disable', 'owner-resume']);

/**
 * Safe administration use cases for a registered remote display.
 */
export class DeviceRemoteAdministrationService {
  #gateway;
  #logger;

  #readHouseholdMembers;
  #checkDeviceIdle;
  #hostActions;
  #clock;
  #readLock;
  #recheckLock;
  #lastRev = 0;

  /**
   * @param {Object} deps
   * @param {Function} [deps.readHouseholdMembers] - `() => string[]`, the
   *   household's user ids as configured now. Without it no session starts.
   * @param {Function} [deps.clock] - `() => epoch ms`, for session revisions
   * @param {Function} [deps.checkDeviceIdle] - `async deviceId => { gameOnScreen, childActive } | null`:
   *   whether anyone could be using the device now, by the household's idle rule for it;
   *   null when it has none. Throws when it cannot tell. Without it, an idle-only action
   *   never runs.
   * @param {Object<string, Function>} [deps.hostActions] - the server's own handlers for the
   *   actions it runs itself, by action: `async deviceId => { ok:true, ... } | { ok:false, code, message }`.
   *   A refusal becomes a conflict with its code. An action with no handler is refused.
   * @param {Function} [deps.readLock] - `deviceId => lock`, what the lock watch last found.
   * @param {Function} [deps.recheckLock] - `async deviceId`: the lock watch asks the kiosk again. Never throws.
   */
  constructor({ gateway, logger = console, readHouseholdMembers = null, clock = Date.now, checkDeviceIdle = null, hostActions = {}, readLock = null, recheckLock = null } = {}) {
    if (!gateway) throw new Error('DeviceRemoteAdministrationService requires gateway');
    this.#gateway = gateway;
    this.#logger = logger;
    this.#readHouseholdMembers = typeof readHouseholdMembers === 'function' ? readHouseholdMembers : null;
    this.#clock = clock;
    this.#readLock = typeof readLock === 'function' ? readLock : null;
    this.#recheckLock = typeof recheckLock === 'function' ? recheckLock : null;
    this.#checkDeviceIdle = typeof checkDeviceIdle === 'function' ? checkDeviceIdle : null;
    this.#hostActions = Object.fromEntries(Object.entries(hostActions ?? {})
      .filter(([action, run]) => HOST_ACTIONS.has(action) && typeof run === 'function'));
  }

  /**
   * The device's status and the actions the console offers for it: every action this service
   * knows, narrowed to the ones the gateway says the device can carry out when it says.
   */
  async getStatus(deviceId) {
    const { actions: deviceActions, ...result } = (await this.#gateway.readStatus(deviceId)) ?? {};
    const known = Object.keys(ACTIONS);
    return {
      ok: true,
      ...result,
      lock: this.#readLock?.(deviceId) ?? null,
      capabilities: { actions: Array.isArray(deviceActions) ? known.filter(action => deviceActions.includes(action)) : known },
      fetchedAt: new Date().toISOString(),
    };
  }

  async getScreenshot(deviceId) {
    return this.#gateway.captureScreenshot(deviceId);
  }

  readPage(deviceId, what) { return this.#gateway.readPage(deviceId, what); }

  useHands(deviceId, what, params) { return this.#gateway.useHands(deviceId, what, params); }

  /**
   * The settings the device describes itself (key, type, value). The device
   * rejects unknown keys and wrong types itself, so every setting it lists may
   * be edited, except credential-like keys, protected keys, and types this
   * console has no control for.
   */
  async getSettings(deviceId) {
    const typed = await this.#typedSettings(deviceId);
    const settings = typed
      .slice()
      .sort((left, right) => left.key.localeCompare(right.key))
      .map(({ key, type, value }) => {
        const sensitive = isSensitiveSetting(key);
        const editableType = Object.hasOwn(TYPED_SETTING_NORMALIZERS, type);
        return {
          key,
          type: editableType ? consoleType(type) : displayType(value),
          value: sensitive ? null : value,
          editable: editableType && !sensitive && !isProtectedTypedSetting(key),
          sensitive,
        };
      });
    return { ok: true, settings, fetchedAt: new Date().toISOString() };
  }

  async #typedSettings(deviceId) {
    const typed = await this.#gateway.readTypedSettings(deviceId);
    return Array.isArray(typed) ? typed : [];
  }

  /** `actorId` is the signed-in account that asked, or null when nobody was signed in. It is only logged. */
  async performAction(deviceId, action, params = {}, actorId = null) {
    const normalize = ACTIONS[action];
    if (!normalize) throw invalid(`Unsupported device action: ${action}`, 'action');
    const normalized = normalize(params ?? {});
    const host = HOST_ACTIONS.has(action);
    if (host && !this.#hostActions[action]) {
      this.#refuse(deviceId, action, 'DRILL_UNAVAILABLE', 'The drill was refused: this server cannot run it.');
    }
    if (IDLE_ONLY_ACTIONS.has(action)) await this.#assertIdle(deviceId, action);
    const startedAt = Date.now();
    try {
      const result = host
        ? await this.#runHostAction(deviceId, action)
        : await this.#gateway.executeAction(deviceId, action, normalized);
      this.#logger.info?.('admin.deviceRemote.action.completed', {
        deviceId,
        action,
        actorId,
        ok: true,
        durationMs: Date.now() - startedAt,
      });
      // The console reads the status next: it should show what this action did to the lock.
      if (LOCK_ACTIONS.has(action)) await this.#recheckLock?.(deviceId);
      return { ok: true, action, result, fetchedAt: new Date().toISOString() };
    } catch (error) {
      this.#logger.warn?.('admin.deviceRemote.action.failed', {
        deviceId,
        action,
        actorId,
        code: error?.code,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  }

  async #runHostAction(deviceId, action) {
    const result = await this.#hostActions[action](deviceId);
    if (result?.ok === false) {
      this.#refuse(deviceId, action, result.code || 'DRILL_UNAVAILABLE', result.message || 'The drill was refused.');
    }
    return result;
  }

  #refuse(deviceId, action, code, message, extra = {}) {
    this.#logger.warn?.('admin.deviceRemote.drill.refused', { deviceId, action, code, ...extra });
    throw new StateConflictError(message, { code, context: { deviceId, action } });
  }

  /**
   * Refuses unless the device's idle rule says nobody is using it: no game on screen and
   * no child active. Fails closed: no rule, or a rule that cannot be read, refuses too,
   * because "I could not tell whether anyone was there" is not "nobody is there".
   */
  async #assertIdle(deviceId, action) {
    const refuse = (code, message, extra = {}) => this.#refuse(deviceId, action, code, message, extra);
    if (!this.#checkDeviceIdle) refuse('DRILL_IDLE_UNKNOWN', 'The drill was refused: whether anyone is using the device cannot be checked.');
    let state;
    try {
      state = await this.#checkDeviceIdle(deviceId);
    } catch (error) {
      refuse('DRILL_IDLE_UNKNOWN', 'The drill was refused: whether anyone is using the device could not be read.',
        { error: error?.message });
    }
    if (state === null || state === undefined) {
      refuse('DRILL_NO_IDLE_RULE', 'The drill was refused: this device has no rule for telling when it is idle.');
    }
    // Only an answer that says no, plainly, to both is idle: anything else could hide a child.
    if (typeof state?.gameOnScreen !== 'boolean' || typeof state?.childActive !== 'boolean') {
      refuse('DRILL_IDLE_UNKNOWN', 'The drill was refused: whether anyone is using the device could not be read.');
    }
    if (state.gameOnScreen) refuse('DRILL_REFUSED_GAME_ON_SCREEN', 'The drill was refused: a game is on screen.');
    if (state.childActive) refuse('DRILL_REFUSED_CHILD_ACTIVE', 'The drill was refused: someone used the device in the last 5 minutes.');
    this.#logger.info?.('admin.deviceRemote.drill.idle', { deviceId, action });
  }

  /**
   * The one experience the device is unlocked for, if any.
   */
  async getSession(deviceId) {
    const result = (await this.#gateway.readSession(deviceId)) ?? {};
    return {
      ok: true,
      active: result.active === true,
      session: result.active === true ? (result.session ?? null) : null,
      fetchedAt: new Date().toISOString(),
    };
  }

  /**
   * Unlock one experience for one household member. The service assigns the
   * revision, so a start that arrives late after an end is ignored by the device.
   */
  async startSession(deviceId, input) {
    const session = { rev: this.#nextRev(), ...this.#normalizeSession(input) };
    const startedAt = Date.now();
    try {
      const reported = await this.#gateway.startSession(deviceId, session);
      this.#logger.info?.('device.session.started', {
        deviceId,
        for: session.for,
        kind: session.experience.kind,
        ref: session.experience.ref,
        durationMs: session.durationMs,
        rev: session.rev,
      });
      return { ok: true, session: reported ?? session, fetchedAt: new Date().toISOString() };
    } catch (error) {
      this.#logger.warn?.('device.session.start.failed', {
        deviceId,
        for: session.for,
        kind: session.experience.kind,
        ref: session.experience.ref,
        code: error?.code,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  }

  /**
   * End the session now. The session being ended is read first so the log
   * names who and what; a failed read does not stop the end.
   */
  async endSession(deviceId) {
    let ending = null;
    try {
      const current = await this.#gateway.readSession(deviceId);
      ending = current?.active ? current.session : null;
    } catch (error) {
      // The end goes out anyway; when the device cannot be read, the end
      // below fails with the same cause.
      if (error?.code === 'DAYSIDE_ANDROID_UNSUPPORTED') throw error;
    }
    const rev = this.#nextRev();
    try {
      await this.#gateway.endSession(deviceId, { rev });
      this.#logger.info?.('device.session.ended', {
        deviceId,
        for: ending?.for ?? null,
        kind: ending?.experience?.kind ?? null,
        ref: ending?.experience?.ref ?? null,
        rev,
      });
      return { ok: true, ended: true, rev, fetchedAt: new Date().toISOString() };
    } catch (error) {
      this.#logger.warn?.('device.session.end.failed', { deviceId, rev, code: error?.code });
      throw error;
    }
  }

  /** Epoch ms, and always above the last revision this service gave out. */
  #nextRev() {
    const now = Math.floor(Number(this.#clock()) || 0);
    this.#lastRev = Math.max(now, this.#lastRev + 1);
    return this.#lastRev;
  }

  #normalizeSession(input) {
    const body = input ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) throw invalid('session must be an object', 'session');
    // `rev` is the service's to assign, so a client cannot send one.
    const unexpectedField = Object.keys(body).find(key => !SESSION_FIELDS.includes(key));
    if (unexpectedField) throw invalid(`Unexpected session field: ${unexpectedField}`, unexpectedField);
    const person = limitedText(body.for, 'for', { max: 64 });
    let members;
    try {
      members = this.#readHouseholdMembers ? this.#readHouseholdMembers() : null;
    } catch {
      members = null;
    }
    if (!Array.isArray(members)) {
      throw invalid('The household roster could not be read, so no session can start', 'for');
    }
    if (!members.includes(person)) throw invalid(`Not a household member: ${person}`, 'for');

    const experienceInput = body.experience;
    if (!experienceInput || typeof experienceInput !== 'object' || Array.isArray(experienceInput)) {
      throw invalid('experience must be an object', 'experience');
    }
    const unexpected = Object.keys(experienceInput).find(key => !EXPERIENCE_FIELDS.includes(key));
    if (unexpected) throw invalid(`Unexpected experience field: ${unexpected}`, `experience.${unexpected}`);
    const kind = experienceInput.kind;
    if (!SESSION_KINDS.includes(kind)) {
      throw invalid(`experience.kind must be one of ${SESSION_KINDS.join(', ')}`, 'experience.kind');
    }
    const ref = limitedText(experienceInput.ref, 'experience.ref', { max: 300 });
    if (!(kind === 'game' ? GAME_REF_RE : CONTENT_REF_RE).test(ref)) {
      throw invalid(kind === 'game'
        ? 'experience.ref must be a game id'
        : 'experience.ref must be a content id such as plex:12345', 'experience.ref');
    }
    const title = experienceInput.title === undefined || experienceInput.title === ''
      ? ref
      : limitedText(experienceInput.title, 'experience.title', { max: 200 });

    const durationMs = typeof body.durationMs === 'string' && body.durationMs.trim() !== ''
      ? Number(body.durationMs)
      : body.durationMs;
    if (!Number.isInteger(durationMs) || durationMs < SESSION_MIN_MS || durationMs > SESSION_MAX_MS) {
      throw invalid('durationMs must be whole milliseconds from 1 to 240 minutes', 'durationMs');
    }
    const reason = body.reason === undefined || body.reason === null
      ? ''
      : limitedText(body.reason, 'reason', { allowEmpty: true, max: 200 });

    return { for: person, experience: { kind, ref, title }, durationMs, reason };
  }

  async updateSetting(deviceId, key, value) {
    const notEditable = () => invalid(`Setting is not editable from the Admin console: ${key}`, 'key');
    if (isSensitiveSetting(key)) throw notEditable();

    // Only a gateway failure is passed on; any other failure to read the
    // device's settings (an unreadable device list, say) refuses the key.
    let typed;
    try {
      typed = await this.#typedSettings(deviceId);
    } catch (error) {
      if (error?.name === 'DeviceRemoteGatewayError') throw error;
      throw notEditable();
    }
    const listed = typed.find(setting => setting.key === key);
    const normalize = listed ? TYPED_SETTING_NORMALIZERS[listed.type] : null;
    if (!listed || !normalize || isProtectedTypedSetting(key)) throw notEditable();
    const normalized = normalize(value);
    const startedAt = Date.now();
    try {
      await this.#gateway.writeSetting(deviceId, key, normalized);
      this.#logger.info?.('admin.deviceRemote.setting.completed', {
        deviceId,
        key,
        ok: true,
        durationMs: Date.now() - startedAt,
      });
      return {
        ok: true,
        setting: { key, type: consoleType(listed.type), value: normalized, editable: true, sensitive: false },
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      this.#logger.warn?.('admin.deviceRemote.setting.failed', {
        deviceId,
        key,
        code: error?.code,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  }
}

export default DeviceRemoteAdministrationService;
