import { androidToken } from './androidCredentials.mjs';
import { IDeviceRemoteAdministrationGateway } from '#apps/admin/ports/IDeviceRemoteAdministrationGateway.mjs';
import { DaysideAndroidRestClient } from './DaysideAndroidRestClient.mjs';
import { DeviceRemoteGatewayError } from './DeviceRemoteGatewayError.mjs';
import { lookScript, machinesScript, measureScript, testModeScript, whyNotTouched } from './pageHands.mjs';
import { rehearsalScript, settleScript } from './pageRehearsal.mjs';

export const DAYSIDE_ANDROID_PROVIDER = 'dayside-android';

const DEFAULT_PORT = 8780;
/** A page load answers only after the page finishes, up to the device's own 20s. */
const LOAD_TIMEOUT_MS = 30_000;
/** How long `maintenance-enable` leaves the kiosk unlocked before it relocks itself. */
const DEFAULT_MAINTENANCE_MS = 15 * 60_000;
const BYTES_PER_MB = 1024 * 1024;

/**
 * Admin action name → [route, params → body, request options].
 * The names are the ones the Admin console sends. An unknown name is refused
 * as INVALID_ACTION.
 */
const ACTION_ROUTES = Object.freeze({
  'screen-on': ['/screen', () => ({ on: true })],
  'screen-off': ['/screen', () => ({ on: false })],
  'set-brightness': ['/screen/brightness', ({ level }) => ({ level })],
  'load-start-url': ['/kiosk/load-start', undefined, { timeout: LOAD_TIMEOUT_MS }],
  'load-url': ['/kiosk/load', ({ url }) => ({ url }), { timeout: LOAD_TIMEOUT_MS }],
  refresh: ['/kiosk/reload', undefined, { timeout: LOAD_TIMEOUT_MS }],
  'reset-webview': ['/kiosk/renderer/reset', undefined, { timeout: LOAD_TIMEOUT_MS }],
  foreground: ['/kiosk/foreground'],
  'restart-app': ['/kiosk/restart'],
  'kiosk-lock': ['/lockdown/lock'],
  'kiosk-unlock': ['/lockdown/unlock'],
  // Maintenance mode is an unlock that relocks itself; there is no second mode.
  'maintenance-enable': ['/lockdown/unlock', (_params, target) => ({ forMs: target.maintenanceMs })],
  'maintenance-disable': ['/lockdown/lock'],
  'overlay-message': ['/kiosk/overlay', ({ text }) => ({ text })],
  'set-volume': ['/volume', ({ level }) => ({ level, stream: 3 })],
  speak: ['/speak', ({ text, locale }) => ({ text, ...(locale ? { locale } : {}) })],
  'launch-app': ['/launch', ({ package: packageName }) => ({ package: packageName })],
  reboot: ['/device/reboot'],
  // Owner policy (lock task, the persistent HOME, restrictions) of every capability that
  // applies it. Release stays in force until resume; device ownership itself is never
  // cleared over the network.
  'owner-release': ['/device-owner/release'],
  'owner-resume': ['/device-owner/resume'],
  // The native home's lock (the tablet): closes an adult's open state, as the padlock does.
  // There is no remote unlock; only the admin code opens the tablet.
  'home-lock': ['/home/lock'],
  // The kiosk-loss drill: the app removes its own kiosk task, and its watchdog must bring
  // the window back. The device refuses it (409) unless it is an idle, watched kiosk.
  'drill-kiosk-loss': ['/kiosk/drill/loss'],
});

/**
 * Actions that drive the web kiosk window. On a device whose front window is the native
 * home (it answers `GET /home`), the web window opens over the home only for a cast, so
 * these are left out there: bringing it forward or loading a page into it would put a web
 * page in front of the lock.
 */
const WEB_KIOSK_ACTIONS = new Set(['foreground', 'load-start-url', 'load-url', 'refresh', 'reset-webview', 'overlay-message',
  'drill-kiosk-loss']);

/**
 * The app's setting types are exactly STRING, BOOLEAN and INTEGER. They are
 * read case-insensitively, and a few aliases are tolerated so a build that
 * spells one differently still gets an editable control.
 */
const SETTING_TYPES = Object.freeze({
  string: 'string',
  boolean: 'boolean', bool: 'boolean',
  integer: 'integer', int: 'integer', long: 'integer',
  number: 'number', float: 'number', double: 'number',
});

/** The device's 409 words, as an operator would say them. */
const CONFLICT_WORDS = Object.freeze({
  no_kiosk_activity: 'the kiosk window is not open',
  not_in_foreground: 'the kiosk is not in front',
  no_page_in_front: 'no page is in front',
  held: 'its page is being held up. End the hold first',
  left_the_front: 'the screen changed before the gesture ended',
  update_in_progress: 'an update is already running',
  not_ready: 'the device is not ready yet',
  game_in_front: 'a game (RetroArch) is in front, and only Dayside Station\'s own screens can be captured',
  not_in_front: 'no Dayside Station screen is in front (the screen is off, or another app is open)',
  // The kiosk-loss drill's refusals.
  not_a_kiosk: 'nothing on this device would bring a lost kiosk window back',
  kiosk_loss_in_progress: 'the kiosk window is already lost and being brought back',
  another_app_in_front: 'another app (a game) is in front',
  child_active: 'someone touched the screen or played a note in the last 5 minutes',
  just_started: 'the app started less than 5 minutes ago, so it cannot yet tell whether anyone is there',
  no_kiosk_task: 'the kiosk window has no task to remove',
  screen_off: 'its screen is off, and looking at a page wakes nothing',
  cannot_rehearse: 'its browser cannot stop a page before the page\'s own code runs',
});

/** What an operator is told when a build has no session routes. */
const NO_SESSION_PLAYER = 'no session player on this build';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fail(message, code, extra) {
  throw new DeviceRemoteGatewayError(message, code, extra);
}

/**
 * Actions the device carries out by going away: the app restarts, or the
 * device reboots. A connection that drops or times out once the request has
 * gone out is how that looks from here.
 */
const DROPS_CONNECTION = Object.freeze({
  'restart-app': 'Restart sent; the kiosk app dropped the connection as it restarted.',
  reboot: 'Reboot sent; allow about a minute for the device to return.',
});

/**
 * Fleet-aware implementation of the remote administration port for devices
 * running the DaysideStation Android kiosk app.
 *
 * Contract: ops:docs/superpowers/specs/2026-11-16-dayside-android-control-api.md
 * Session routes: __docs/reference/integrations/device-console.md#device-contract
 */
export class DaysideAndroidRemoteAdministrationAdapter extends IDeviceRemoteAdministrationGateway {
  #readDevices;
  #resolveAuth;
  #httpClient;
  #logger;

  constructor({ readDevices, resolveAuth, httpClient, logger = console } = {}) {
    super();
    if (typeof readDevices !== 'function') throw new Error('DaysideAndroidRemoteAdministrationAdapter requires readDevices');
    if (typeof resolveAuth !== 'function') throw new Error('DaysideAndroidRemoteAdministrationAdapter requires resolveAuth');
    if (!httpClient?.get || !httpClient?.post || !httpClient?.delete) {
      throw new Error('DaysideAndroidRemoteAdministrationAdapter requires httpClient');
    }
    this.#readDevices = readDevices;
    this.#resolveAuth = resolveAuth;
    this.#httpClient = httpClient;
    this.#logger = logger;
  }

  async readStatus(deviceId) {
    const target = this.#target(deviceId);
    // The kiosk route is the status of a kiosk, and the native home's (`/home`) the status of
    // a tablet; one of them must answer. The others add the version, model, screen and the
    // routes this build has, and may be missing from a build without failing the read.
    const [kiosk, core, debug, home, routes] = await Promise.all([
      target.client.get('/kiosk/status'),
      target.client.get('/status'),
      target.client.get('/debug/info'),
      target.client.get('/home'),
      target.client.get('/capabilities'),
    ]);
    const homeData = home.ok && typeof home.data?.state === 'string' ? home.data : null;
    const kioskData = kiosk.ok || !homeData ? this.#data(kiosk) : {};
    const coreData = core.ok ? core.data : {};
    const debugData = debug.ok ? debug.data : {};
    const { ok: _debugOk, device: hardwareDevice, ...debugRest } = debugData;
    const { ok: _coreOk, ...coreRest } = coreData;
    const { ok: _kioskOk, ...kioskRest } = kioskData;
    const { ok: _homeOk, ...homeRest } = homeData ?? {};
    const details = sanitizeDetails({
      ...debugRest,
      ...(hardwareDevice !== undefined ? { hardwareDevice } : {}),
      ...coreRest,
      ...kioskRest,
      ...(homeData ? { home: homeRest } : {}),
    });
    return {
      provider: DAYSIDE_ANDROID_PROVIDER,
      device: target.device,
      summary: { ...normalizeSummary(details), ...(homeData ? homeSummary(homeData) : {}) },
      details,
      actions: supportedActions(routes.ok ? routes.data?.routes : null, Boolean(homeData)),
    };
  }

  /** `GET /lockdown`, for the lock watch. Changes nothing on the device. */
  async readLockdown(deviceId) {
    let target;
    try { target = this.#target(deviceId); } catch (error) {
      if (error.code === 'DAYSIDE_ANDROID_CONFIGURATION_ERROR') return { failure: 'not-set-up' };
      throw error;
    }
    const response = await target.client.get('/lockdown');
    if (response?.ok) return { answer: response.data };
    if (response?.code === 'AUTH_REJECTED') return { failure: 'refused' };
    if (response?.status === 404 || response?.code === 'UNSUPPORTED') return { failure: 'missing' };
    if (['TIMEOUT', 'UNREACHABLE'].includes(response?.code)) return { failure: 'silent' };
    return { answer: null };
  }

  async captureScreenshot(deviceId) {
    const target = this.#target(deviceId);
    const response = await target.client.get('/debug/screenshot', { binary: true, timeout: 20_000 });
    const buffer = this.#data(response);
    if (!Buffer.isBuffer(buffer) || buffer.length < PNG_SIGNATURE.length
      || !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
      fail('Device did not return a PNG screenshot', 'INVALID_RESPONSE');
    }
    return { buffer, contentType: 'image/png', capturedAt: new Date().toISOString() };
  }

  async readPage(deviceId, { has } = {}) {
    const page = await this.#look(this.#target(deviceId), has ? { has } : {});
    if (page?.error === 'bad_selector') fail(whyNotTouched(page), 'NOT_TOUCHED');
    if (!Array.isArray(page?.controls)) fail('Device returned an unreadable page', 'INVALID_RESPONSE');
    return page;
  }

  #look(target, what) { return this.#inPage(target, lookScript(what), 10_000); }

  /** What a script answers in the page in front. The device gives up first, so its reason is heard here. */
  async #inPage(target, js, timeoutMs) {
    return this.#data(await target.client.post('/debug/eval', { js, timeoutMs }, { timeout: timeoutMs + 5_000 }))?.result;
  }

  async useHands(deviceId, what, params) {
    const target = this.#target(deviceId);
    if (what === 'touch') {
      const { name, css, at, to, ms } = params;
      const rest = { ...(to && { to }), ...(ms && { ms }) };
      // A bare position is on the whole screen, so it also works where no page is, such as a native home.
      if (at) {
        this.#data(await target.client.post('/debug/touch', { from: at, ...rest }, { timeout: 20_000 }));
        return { touched: at };
      }
      const found = await this.#look(target, css ? { css } : { wanted: name });
      if (!found || found.error) fail(whyNotTouched(found), 'NOT_TOUCHED');
      this.#data(await target.client.post('/debug/touch', { from: { x: found.x, y: found.y }, page: true, ...rest }, { timeout: 20_000 }));
      return { touched: found.name };
    }
    if (what === 'key') {
      this.#data(await target.client.post('/debug/keys', params));
      return { pressed: params.key ?? 'text' };
    }
    if (what === 'notes') return { notes: this.#data(await target.client.post('/debug/notes', params, { timeout: 40_000 })).notes };
    if (what === 'hold') return { heldSeconds: this.#data(await target.client.post('/kiosk/hold', { seconds: params.seconds })).heldSec };
    if (what === 'open') {
      const home = new URL(this.#data(await target.client.get('/kiosk/status')).startUrl);
      const url = new URL(params.path, home);
      if (url.origin !== home.origin) fail('Only a page of this station can be opened', 'INVALID_ACTION');
      if (params.rehearse) return this.#rehearse(target, url, params);
      this.#data(await target.client.post('/kiosk/load', { url: url.href }, { timeout: LOAD_TIMEOUT_MS }));
      // Only here, in the page just opened: it goes when that page does.
      if (params.test) await this.#inPage(target, testModeScript(), 10_000);
      return { opened: url.pathname + url.search, ...(params.test && { test: true }) };
    }
    if (what === 'home') return { rehearsal: false, was: this.#data(await target.client.post('/debug/rehearse/end')).was };
    if (what === 'eval') return { value: await this.#inPage(target, params.js, 30_000) ?? null };
    if (what === 'state' || what === 'move' || what === 'measure') {
      const answer = what === 'measure' ? await this.#inPage(target, measureScript(params), params.seconds * 1000 + 10_000).catch((error) => {
        // A page draws nothing on a dark screen, so its frames never come.
        throw /timeout/.test(error.message) ? new DeviceRemoteGatewayError('The page drew nothing. Its screen is off, or something lies over it', error.code) : error;
      })
        : await this.#inPage(target, machinesScript(params), 15_000);
      return answer && !answer.error ? answer : fail(answer?.error ?? 'The page could not be read', 'NOT_TOUCHED');
    }
    return fail('Remote action is not supported', 'INVALID_ACTION');
  }

  /** A page opened only to be looked at. The app keeps it harmless, and it is never left up when that failed. */
  async #rehearse(target, url, { answers = {}, test }) {
    this.#data(await target.client.post('/debug/rehearse', { url: url.href, script: rehearsalScript(answers), answers }, { timeout: 45_000 }));
    try {
      if (test) await this.#inPage(target, testModeScript(), 10_000);
      const page = await this.#inPage(target, settleScript(), 12_000);
      if (!Array.isArray(page?.stopped)) fail('The live messages of this page could not be stopped', 'NOT_TOUCHED');
      const app = this.#data(await target.client.get('/debug/rehearse'));
      if (!app.rehearsing) fail('Somebody is using this screen', 'DAYSIDE_ANDROID_CONFLICT');
      return { opened: url.pathname + url.search, settled: page.settled, rehearsal: true, liveStopped: true,
        stopped: [...new Set([...app.stopped, ...page.stopped])], answered: app.answered, ...(test && { test: true }) };
    } catch (error) {
      await target.client.post('/debug/rehearse/end');
      throw error;
    }
  }

  /**
   * The app declares a type for every setting, so the application layer can
   * offer each one for editing and check a value before sending it. Types are
   * normalised to `string`, `boolean`, `integer` and `number`; any other word
   * the app uses is passed through as it is.
   * @returns {Promise<Array<{key: string, type: string, value: *}>>}
   */
  async readTypedSettings(deviceId) {
    return (await this.#settings(deviceId)).map(setting => ({
      key: setting.key,
      type: SETTING_TYPES[String(setting.type).toLowerCase()] ?? String(setting.type),
      value: setting.value,
    }));
  }

  async #settings(deviceId) {
    const target = this.#target(deviceId);
    const data = this.#data(await target.client.get('/settings'));
    if (!Array.isArray(data?.settings)) {
      fail('Device returned invalid settings data', 'INVALID_RESPONSE');
    }
    return data.settings.filter(setting => setting && typeof setting.key === 'string');
  }

  async executeAction(deviceId, action, params = {}) {
    const target = this.#target(deviceId);
    const mapping = Object.hasOwn(ACTION_ROUTES, action) ? ACTION_ROUTES[action] : null;
    if (!mapping) fail('Remote action is not supported', 'INVALID_ACTION');
    const [route, mapParams = () => ({}), options] = mapping;
    const response = await target.client.post(route, mapParams(params || {}, target), options);
    if (Object.hasOwn(DROPS_CONNECTION, action) && !response.ok && !response.neverSent
      && ['TIMEOUT', 'UNREACHABLE'].includes(response.code)) {
      return { accepted: true, message: DROPS_CONNECTION[action] };
    }
    return this.#data(response);
  }

  /**
   * The session player's state (`GET /session`). A build without the session
   * player answers 404 `unknown_route`, which is reported as unsupported.
   */
  async readSession(deviceId) {
    const target = this.#target(deviceId);
    const data = this.#sessionData(await target.client.get('/session'));
    if (!data || typeof data.active !== 'boolean') {
      fail('Device returned invalid session data', 'DAYSIDE_ANDROID_INVALID_RESPONSE');
    }
    return { active: data.active, session: data.active ? normalizeSession(data.session) : null };
  }

  async startSession(deviceId, { rev, for: person, experience, durationMs, reason }) {
    const target = this.#target(deviceId);
    const body = {
      rev,
      for: person,
      experience: { kind: experience.kind, ref: experience.ref, title: experience.title },
      durationMs,
      reason,
    };
    const data = this.#sessionData(await target.client.post('/session', body));
    return data?.session ? normalizeSession(data.session) : null;
  }

  async endSession(deviceId, { rev }) {
    const target = this.#target(deviceId);
    this.#sessionData(await target.client.post('/session/end', { rev }));
    return { ended: true };
  }

  #sessionData(response) {
    if (!response?.ok && response?.status === 404 && response?.deviceCode === 'unknown_route') {
      fail(`This device cannot do that: ${NO_SESSION_PLAYER}`, 'DAYSIDE_ANDROID_UNSUPPORTED', { reason: NO_SESSION_PLAYER });
    }
    return this.#data(response);
  }

  async writeSetting(deviceId, key, value) {
    const target = this.#target(deviceId);
    return this.#data(await target.client.post('/settings', { key, value }));
  }

  #target(deviceId) {
    if (typeof deviceId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(deviceId)) {
      fail('Invalid device ID', 'INVALID_DEVICE_ID');
    }
    const devices = this.#readDevices();
    const source = devices && Object.hasOwn(devices, deviceId) ? devices[deviceId] : null;
    if (!source) fail('Device not found', 'DEVICE_NOT_FOUND');
    const content = source.content_control;
    if (content?.provider !== DAYSIDE_ANDROID_PROVIDER) {
      fail('Device is not configured for DaysideStation Android administration', 'NOT_DAYSIDE_ANDROID');
    }
    if (!content.host || !content.auth_ref) {
      fail('DaysideStation Android device configuration is incomplete', 'DAYSIDE_ANDROID_CONFIGURATION_ERROR');
    }
    // The auth file holds one entry per device id: { <deviceId>: { host, token } }.
    const token = recovery => androidToken(this.#resolveAuth(content.auth_ref)?.[deviceId], recovery);
    if (!token()) fail('DaysideStation Android token is not configured for this device', 'DAYSIDE_ANDROID_CONFIGURATION_ERROR');

    const port = content.port || DEFAULT_PORT;
    return {
      client: new DaysideAndroidRestClient({ host: content.host, port, token }, {
        httpClient: this.#httpClient,
        logger: this.#logger,
      }),
      device: {
        id: deviceId,
        name: source.name || source.label || deviceId,
        type: source.type || 'unknown',
        address: `${content.host}:${port}`,
      },
      maintenanceMs: Number.isInteger(content.maintenance_ms) && content.maintenance_ms > 0
        ? content.maintenance_ms
        : DEFAULT_MAINTENANCE_MS,
    };
  }

  #data(response) {
    if (response?.ok) return response.data;
    if (response?.status === 404 && response?.deviceCode === 'unknown_route') fail('The app on this device does not have this command yet. Install its newer version', 'DAYSIDE_ANDROID_UNSUPPORTED');
    const code = ({
      TIMEOUT: 'DAYSIDE_ANDROID_TIMEOUT',
      UNREACHABLE: 'DAYSIDE_ANDROID_UNREACHABLE',
      AUTH_REJECTED: 'DAYSIDE_ANDROID_AUTH_REJECTED',
      UNSUPPORTED: 'DAYSIDE_ANDROID_UNSUPPORTED',
      // The device is in a state where the command cannot run.
      CONFLICT: 'DAYSIDE_ANDROID_CONFLICT',
      // The device answered; something it depends on failed or took too long.
      DEVICE_DEPENDENCY_FAILED: 'DAYSIDE_ANDROID_DEPENDENCY_FAILED',
      DEVICE_TIMEOUT: 'DAYSIDE_ANDROID_DEVICE_TIMEOUT',
      COMMAND_REJECTED: 'DAYSIDE_ANDROID_COMMAND_REJECTED',
      INVALID_RESPONSE: 'DAYSIDE_ANDROID_INVALID_RESPONSE',
      // The device answered and its handler failed: a failed command, not an
      // unreachable device.
      HTTP_ERROR: 'DAYSIDE_ANDROID_COMMAND_REJECTED',
    })[response?.code] || 'DAYSIDE_ANDROID_COMMAND_REJECTED';
    const message = ({
      DAYSIDE_ANDROID_TIMEOUT: 'Kiosk app did not respond in time',
      DAYSIDE_ANDROID_UNREACHABLE: 'Kiosk app is unreachable',
      DAYSIDE_ANDROID_AUTH_REJECTED: 'Kiosk app rejected the configured token',
      DAYSIDE_ANDROID_UNSUPPORTED: 'This device cannot do that',
      DAYSIDE_ANDROID_INVALID_RESPONSE: 'Kiosk app returned an invalid response',
      DAYSIDE_ANDROID_COMMAND_REJECTED: 'Kiosk app rejected the command',
      DAYSIDE_ANDROID_CONFLICT: 'The kiosk cannot do that right now',
      DAYSIDE_ANDROID_DEPENDENCY_FAILED: 'Something the kiosk depends on failed',
      DAYSIDE_ANDROID_DEVICE_TIMEOUT: 'The kiosk gave up waiting on the page or download',
    })[code];
    // A conflict is shown to the operator as it is (HTTP 409), so it is put
    // in plain words. `deviceCode` is the device's fixed word; a word with no
    // translation is shown as the device gave it, a sentence never is.
    if (code === 'DAYSIDE_ANDROID_CONFLICT') {
      const why = CONFLICT_WORDS[response?.deviceCode] ?? response?.deviceCode;
      fail(why ? `${message}: ${why}` : message, code);
    }
    // `reason` and `deviceCode` are the device's own short words
    // ("device owner required", "not_installed"); they hold no credentials
    // and no page data. The reason of an unsupported action also rides on the
    // error, so the API layer can tell the operator why the device cannot do it.
    const reason = typeof response?.reason === 'string' && !response.reason.includes('://') ? response.reason : null;
    const detail = reason || response?.deviceCode;
    fail(
      detail ? `${message}: ${detail}` : message,
      code,
      code === 'DAYSIDE_ANDROID_UNSUPPORTED' && response?.reason ? { reason: response.reason } : undefined,
    );
  }
}

/**
 * The actions this build can carry out: those whose device route it lists (`GET
 * /capabilities`), less the web kiosk's on a native-home device. Null when the build does
 * not list its routes, so every action stays offered as before.
 */
function supportedActions(routes, nativeHome) {
  if (!Array.isArray(routes)) return null;
  const listed = new Set(routes);
  return Object.keys(ACTION_ROUTES).filter(action => listed.has(`POST ${ACTION_ROUTES[action][0]}`)
    && !(nativeHome && WEB_KIOSK_ACTIONS.has(action)));
}

/** A screen of the app by its Activity class, as an operator would name it. */
const SCREEN_NAMES = Object.freeze({
  HomeActivity: 'Home',
  KioskActivity: 'Web page',
  PhoneHomeActivity: 'Phone screens',
  PrivacyActivity: 'This device',
  NowPlayingActivity: 'Now playing',
  BrowseActivity: 'Library',
  DownloadsActivity: 'Downloads',
});

function screenName(activity) {
  const simple = String(activity).split('.').pop();
  return SCREEN_NAMES[simple] ?? simple.replace(/Activity$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

const shownName = who => (who && typeof who === 'object' && ((typeof who.name === 'string' && who.name) || who.for)) || 'someone';

/**
 * The native home's state (`GET /home`) as the console shows it: who the tablet is for,
 * whether the lock holds, and what is in front. Replaces the web kiosk's lock flag, which
 * says nothing about a tablet whose lock is the home.
 */
function homeSummary(home) {
  const lock = home.lock && typeof home.lock === 'object' ? home.lock : {};
  let lockState;
  if (lock.wanted === false) lockState = 'Lock off';
  else if (lock.applied === false) lockState = 'Not locked';
  else if (home.state === 'open') lockState = `Open for ${shownName(home.open)}`;
  else if (home.state === 'session') lockState = `${shownName(home.session)}'s session`;
  else lockState = 'Locked';
  const notes = [];
  const session = home.session && typeof home.session === 'object' ? home.session : null;
  if (session) {
    const minutes = typeof session.remainingMs === 'number' ? Math.ceil(session.remainingMs / 60_000) : null;
    notes.push([session.title, minutes !== null ? `${minutes} min left` : null].filter(Boolean).join(' · '));
    if (session.parentHere) notes.push('a parent is with them');
  }
  if (lock.wanted !== false) {
    if (typeof lock.error === 'string' && lock.error) notes.push(`lock failed: ${lock.error}`);
    if (lock.applied && lock.lockTaskActive === false) notes.push('lock task is off');
    if (lock.applied && lock.confirmed === false) notes.push('lock not confirmed');
  }
  const front = home.front && typeof home.front === 'object' ? home.front : {};
  let foregroundPackage = null;
  if (front.activity) foregroundPackage = `Dayside Station · ${screenName(front.activity)}`;
  else if (front.notOurs === 'game_in_front') foregroundPackage = 'RetroArch (a game)';
  else if (front.notOurs === 'not_in_front') foregroundPackage = 'Not Dayside Station (screen off or another app)';
  return {
    lockState,
    lockDetail: notes.filter(Boolean).join(' · ') || null,
    // The web kiosk's lock flag does not apply to a native-home device.
    kioskLocked: null,
    foregroundPackage,
  };
}

function first(source, ...keys) {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null && source[key] !== '') return source[key];
  }
  return null;
}

const megabytes = value => (typeof value === 'number' && Number.isFinite(value) ? value * BYTES_PER_MB : null);

/**
 * The summary keys are the ones the Admin console reads.
 * A field this app does not report is null. Memory is reported in megabytes
 * and converted, since the console formats those two fields as bytes.
 */
function normalizeSummary(data) {
  return {
    deviceName: first(data, 'device'),
    manufacturer: first(data, 'manufacturer'),
    model: first(data, 'model'),
    androidVersion: first(data, 'androidVersion', 'android'),
    appVersion: first(data, 'appVersion', 'payloadVersion'),
    licensed: null,
    currentUrl: first(data, 'currentUrl'),
    startUrl: first(data, 'startUrl'),
    screenOn: first(data, 'screenOn'),
    screenLocked: null,
    brightness: first(data, 'screenBrightness'),
    orientation: first(data, 'orientation'),
    resolution: first(data, 'resolution'),
    batteryLevel: first(data, 'batteryLevel'),
    batteryTemperature: null,
    plugged: first(data, 'plugged'),
    ssid: first(data, 'wifiSsid'),
    ipAddress: first(data, 'ipAddress'),
    wifiSignal: first(data, 'wifiSignalLevel'),
    ramFree: megabytes(data.ramFreeMb),
    ramTotal: megabytes(data.ramTotalMb),
    storageFree: megabytes(data.storageFreeMb),
    storageTotal: megabytes(data.storageTotalMb),
    kioskLocked: first(data, 'locked'),
    kioskMode: null,
    maintenanceMode: null,
    foregroundPackage: first(data, 'foreground'),
  };
}

const finiteOrNull = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const textOrEmpty = value => (typeof value === 'string' ? value : '');

/** The session as the console reads it; anything the device leaves out is null or empty. */
function normalizeSession(session) {
  if (!session || typeof session !== 'object') return null;
  const experience = session.experience && typeof session.experience === 'object' ? session.experience : {};
  return {
    rev: finiteOrNull(session.rev),
    for: textOrEmpty(session.for),
    experience: {
      kind: textOrEmpty(experience.kind),
      ref: textOrEmpty(experience.ref),
      title: textOrEmpty(experience.title),
    },
    durationMs: finiteOrNull(session.durationMs),
    remainingMs: finiteOrNull(session.remainingMs),
    startedAt: session.startedAt ?? null,
    reason: textOrEmpty(session.reason),
  };
}

/** Blank credential-like fields at every depth: `/status` nests objects (`payload{}`). */
function sanitizeDetails(value) {
  if (Array.isArray(value)) return value.map(sanitizeDetails);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [
    key,
    /(password|secret|token|credential)/i.test(key) ? null : sanitizeDetails(inner),
  ]));
}

export default DaysideAndroidRemoteAdministrationAdapter;
