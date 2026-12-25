// frontend/src/lib/kioskBridge.js
// The page's one door to the DaysideStation Android app that hosts it, through
// the `window.dayside` bridge the app injects. No React dependency. Every
// export is a no-op that answers false when the bridge is not present.

import getLogger from './logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'kiosk-bridge' });
  return _logger;
}

/**
 * Percent-encode one piece of an Android intent: URI.
 *
 * Everything interpolated into an intent URI must be encoded. An unencoded ';'
 * ends the field and injects intent structure (parseUri finds each value with
 * indexOf('=')/indexOf(';')). An unencoded '#' is worse and silent: parseUri
 * locates the marker with lastIndexOf("#") and then checks
 * startsWith("#Intent;", i), so a '#' anywhere later in the URI — in a ROM
 * filename, say — makes that check fail and drops the WHOLE URI into the
 * legacy getIntentOld path, which has different semantics.
 * This must be percent-encoding, not form-encoding: AOSP decodes with
 * Uri.decode, i.e. UriCodec.decode(convertPlus=false), which does NOT map '+'
 * to a space, so a '+' in a filename has to survive as %2B (URLSearchParams
 * would corrupt both cases).
 * (Verified against AOSP Intent.java parseUriInternal and Uri.java decode.)
 *
 * Returns null rather than throwing — encodeURIComponent raises URIError on a
 * lone surrogate, and every export in this module is documented to return a
 * boolean and never throw.
 *
 * @param {string} part
 * @returns {string|null} encoded part, or null if it cannot be encoded
 */
function encodeIntentPart(part) {
  try {
    return encodeURIComponent(part);
  } catch {
    return null; // lone surrogate → URIError
  }
}

/**
 * The `window.dayside` members this module calls. A name on `window` is not a
 * capability: the object must carry at least one of these. The phone build's
 * bridge carries none of them (it only has the pin members, read directly by
 * `daysideMember`).
 */
const DAYSIDE_METHODS = ['launch', 'screen', 'setBackMode', 'restartApp', 'reboot'];

/**
 * `window.dayside` behind the method names the exports below call, or null
 * when it is not there:
 *
 *   startApplication(pkg, activity?) -> dayside.launch('{"package","activity"}')
 *   startIntent(uri)                 -> dayside.launch('{"intent"}')
 *   turnScreenOff() / turnScreenOn() -> dayside.screen(false / true)
 *   bind('onResume', fn)             -> 'dayside:resume' CustomEvent on window
 *   bind('onBackButton', fn)         -> dayside.setBackMode('page') + 'dayside:back'
 *   restartApp() / reboot()          -> dayside.restartApp() / dayside.reboot()
 *
 * The bridge's calls answer `false` when the app did not accept the request,
 * and that `false` is passed back. The second argument of startApplication is
 * the activity class.
 *
 * A method whose underlying dayside member is missing is left off, so
 * `bridgeMethod(name)` answers null and the caller logs `...unavailable`.
 * A dayside call that throws is contained here and reads as `false`.
 */
function daysideAdapter() {
  let raw;
  let has;
  try {
    raw = globalThis.dayside;
    if (!raw) return null;
    has = Object.fromEntries(DAYSIDE_METHODS.map((name) => [name, typeof raw[name] === 'function']));
  } catch {
    return null; // A bridge object may throw on property access.
  }
  if (!Object.values(has).some(Boolean)) return null;

  const call = (name, ...args) => {
    try {
      return raw[name](...args);
    } catch (error) {
      logger().warn('kiosk-bridge.call.failed', {
        method: name, error: error?.message ?? String(error),
      });
      return false;
    }
  };

  const adapter = {};
  if (has.launch) {
    adapter.startApplication = (pkg, activity) => call(
      'launch',
      JSON.stringify(activity ? { package: pkg, activity } : { package: pkg }),
    );
    adapter.startIntent = (uri) => call('launch', JSON.stringify({ intent: uri }));
  }
  if (has.screen) {
    adapter.turnScreenOff = () => call('screen', false);
    adapter.turnScreenOn = () => call('screen', true);
  }
  // Not wrapped in `call`: restartApp()/reboot() below contain a throw
  // themselves and hand it to the caller's onError.
  if (has.restartApp) adapter.restartApp = () => raw.restartApp();
  if (has.reboot) adapter.reboot = () => raw.reboot();
  // Returns false when the event cannot be bound on this bridge.
  adapter.bind = (event, handler) => {
    if (event === 'onResume') {
      window.addEventListener('dayside:resume', (e) => handler(e?.detail));
      return true;
    }
    if (event === 'onBackButton') {
      // 'page' mode is what makes the app send dayside:back at all; without
      // it the app handles the button itself and the listener would be dead.
      if (!has.setBackMode || call('setBackMode', 'page') === false) return false;
      window.addEventListener('dayside:back', () => handler());
      return true;
    }
    return false;
  };
  return adapter;
}

function bridge() {
  if (typeof globalThis === 'undefined') return null;
  return daysideAdapter();
}

/**
 * The named bridge method if it is callable here, else null.
 *
 * Reading the property is wrapped: a Java bridge can throw on unknown property
 * access, and this module's whole contract is that it never throws.
 */
function bridgeMethod(name) {
  const target = bridge();
  if (!target) return null;
  try {
    const fn = target[name];
    return typeof fn === 'function' ? fn.bind(target) : null;
  } catch {
    return null;
  }
}

/** The bridge field a log line carries: 'present' or 'absent'. */
function bridgeFields() {
  return { bridge: bridge() ? 'present' : 'absent' };
}

/**
 * True when the kiosk app's bridge is present — see `bridge()`.
 *
 * Still not a promise about any PARTICULAR method: a bridge can carry
 * `screen` and no `setBackMode`. A caller that needs one asks by name.
 */
export function isKioskBridgeAvailable() {
  return bridge() !== null;
}

/**
 * Launch an Android app by package; Android resolves the default launcher activity.
 *
 * @param {string} packageName - Android package name (e.g., 'org.lds.stream')
 * @returns {boolean} true if the bridge took the launch
 */
export function launchApp(packageName) {
  const startApplication = bridgeMethod('startApplication');
  if (!startApplication) {
    logger().warn('kiosk-bridge.launch.unavailable', { packageName, ...bridgeFields() });
    return false;
  }
  logger().info('kiosk-bridge.launch.attempt', { packageName });
  if (startApplication(packageName) === false) {
    logger().warn('kiosk-bridge.launch.rejected', { packageName, ...bridgeFields() });
    return false;
  }
  return true;
}

/**
 * Launch a specific Android activity (package + fully-qualified activity class).
 * Unlike launchApp, this targets an exact activity — e.g. the Bluetooth settings screen:
 *   startApplication('com.android.settings', 'com.android.settings.Settings$BluetoothSettingsActivity')
 * No-op when the bridge isn't present.
 *
 * @param {string} packageName - Android package name
 * @param {string} [activityName] - fully-qualified activity class (optional)
 * @returns {boolean} true if the bridge took the launch
 */
export function startApplication(packageName, activityName) {
  const startApp = bridgeMethod('startApplication');
  if (!startApp) {
    logger().warn('kiosk-bridge.startApplication.unavailable', {
      packageName, activityName, ...bridgeFields(),
    });
    return false;
  }
  logger().info('kiosk-bridge.startApplication.attempt', { packageName, activityName });
  const accepted = activityName ? startApp(packageName, activityName) : startApp(packageName);
  if (accepted === false) {
    logger().warn('kiosk-bridge.startApplication.rejected', { packageName, activityName, ...bridgeFields() });
    return false;
  }
  return true;
}

/**
 * Open an Android target (settings screen / app) from a config object.
 * Prefers an intent ACTION (reliable across OEMs — e.g.
 * 'android.settings.BLUETOOTH_SETTINGS'), launched as an intent: URI through
 * the bridge's `startIntent`. Falls back to component launch only if no action
 * is given.
 *
 * @param {{action?: string, package?: string, activity?: string}} target
 * @returns {boolean} true if a launch was attempted; false if the bridge is absent or
 *   a target field could not be percent-encoded
 */
export function launchAndroidTarget(target = {}) {
  const { action, package: pkg, activity } = target;
  const startIntent = bridgeMethod('startIntent');
  if (!startIntent) {
    logger().warn('kiosk-bridge.launchTarget.unavailable', {
      action, pkg, activity, ...bridgeFields(),
    });
    return false;
  }
  let uri;
  if (action) {
    const encodedAction = encodeIntentPart(action);
    if (encodedAction === null) {
      logger().warn('kiosk-bridge.launchTarget.unencodable', { action });
      return false;
    }
    uri = `intent:#Intent;action=${encodedAction};end`;
  } else if (pkg && activity) {
    // Each half is encoded; the '/' between them stays literal. AOSP decodes
    // the component value before ComponentName.unflattenFromString, so an
    // encoded half still unflattens correctly.
    const encodedPkg = encodeIntentPart(pkg);
    const encodedActivity = encodeIntentPart(activity);
    if (encodedPkg === null || encodedActivity === null) {
      logger().warn('kiosk-bridge.launchTarget.unencodable', { pkg, activity });
      return false;
    }
    uri = `intent:#Intent;component=${encodedPkg}/${encodedActivity};end`;
  } else if (pkg) {
    logger().info('kiosk-bridge.launchTarget.app', { pkg });
    const startApp = bridgeMethod('startApplication');
    if (!startApp) {
      logger().warn('kiosk-bridge.launchTarget.unavailable', { pkg, method: 'startApplication' });
      return false;
    }
    if (startApp(pkg) === false) {
      logger().warn('kiosk-bridge.launchTarget.rejected', { pkg, ...bridgeFields() });
      return false;
    }
    return true;
  } else {
    logger().warn('kiosk-bridge.launchTarget.empty', { target });
    return false;
  }
  logger().info('kiosk-bridge.launchTarget.intent', { action, pkg, activity, uri });
  if (startIntent(uri) === false) {
    logger().warn('kiosk-bridge.launchTarget.rejected', { action, pkg, activity, ...bridgeFields() });
    return false;
  }
  return true;
}

/**
 * Launch an Android intent with extras through the bridge's startIntent.
 * Uses Android intent URI format: intent:#Intent;component=pkg/act;S.key=val;end
 *
 * Used for apps that need intent extras (e.g., RetroArch with
 * ROM/LIBRETRO/CONFIGFILE params).
 *
 * @param {string} packageName - Android package name
 * @param {string} activityName - Full activity class name
 * @param {Object} extras - Key-value pairs for intent string extras
 * @returns {boolean} true if the bridge took the intent; false if the bridge
 *   is absent or the component/an extra could not be percent-encoded
 */
// Intent URI fields are `;`-delimited and `=`-separated, so an extra KEY carrying
// either character would terminate its field and inject intent structure. Keys
// are ours (ROM/LIBRETRO/CONFIGFILE), never user input, so reject rather than
// escape — a key that needs escaping is a bug, not a value to sanitize. VALUES
// are the opposite: they carry arbitrary ROM filenames, so they get encoded.
const INTENT_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Build an Android intent URI with string extras.
 *
 * Throws rather than returning a sentinel so every failure mode — an
 * unencodable component, a structural key, a lone-surrogate value — funnels
 * through one `catch` in `launchIntent`. Exported for testing; callers should
 * use `launchIntent`.
 *
 * @param {string} packageName
 * @param {string} activityName
 * @param {Object} extras - string-valued extras
 * @returns {string} intent URI
 * @throws {Error} on an unencodable component/value or a structural extra key
 */
export function buildIntentUri(packageName, activityName, extras = {}) {
  // The component's two halves are encoded individually; the '/' between them
  // stays literal, since AOSP decodes the value before unflattening it. The
  // target and the params arrive from the same untrusted JSON response, so
  // neither half gets to be the trusted one.
  const encodedPkg = encodeIntentPart(packageName);
  const encodedActivity = encodeIntentPart(activityName);
  if (encodedPkg === null || encodedActivity === null) {
    throw new Error(`Unencodable intent component: ${packageName}/${activityName}`);
  }

  let uri = `intent:#Intent;component=${encodedPkg}/${encodedActivity};`;
  for (const [key, value] of Object.entries(extras)) {
    if (!INTENT_KEY_PATTERN.test(key)) {
      throw new Error(`Invalid intent extra key: ${key}`);
    }
    const encodedValue = encodeIntentPart(value);
    if (encodedValue === null) {
      throw new Error(`Unencodable intent extra value for key: ${key}`);
    }
    uri += `S.${key}=${encodedValue};`;
  }
  return uri + 'end';
}

export function launchIntent(packageName, activityName, extras = {}) {
  const startIntent = bridgeMethod('startIntent');
  if (!startIntent) {
    logger().warn('kiosk-bridge.intent.unavailable', { packageName, ...bridgeFields() });
    return false;
  }

  let uri;
  try {
    uri = buildIntentUri(packageName, activityName, extras);
  } catch (err) {
    logger().warn('kiosk-bridge.intent.invalid', { packageName, activityName, error: err.message });
    return false;
  }

  logger().info('kiosk-bridge.intent.attempt', { packageName, activityName, extraKeys: Object.keys(extras), uri });
  if (startIntent(uri) === false) {
    logger().warn('kiosk-bridge.intent.rejected', { packageName, activityName, ...bridgeFields() });
    return false;
  }
  return true;
}

/**
 * Turn the tablet screen OFF through the bridge (`dayside.screen(false)`).
 * Instant, dependency-free (no network, no deviceId) — the robust burn-in kill
 * switch. No-op (returns false) when the bridge isn't present. Never throws.
 *
 * @returns {boolean} true if the bridge handled the request
 */
export function screenOff() {
  const turnScreenOff = bridgeMethod('turnScreenOff');
  if (!turnScreenOff) {
    logger().warn('kiosk-bridge.screenOff.unavailable', { ...bridgeFields() });
    return false;
  }
  logger().info('kiosk-bridge.screenOff', {});
  try {
    if (turnScreenOff() === false) {
      logger().warn('kiosk-bridge.screenOff.rejected', { ...bridgeFields() });
      return false;
    }
    return true;
  } catch (error) {
    logger().warn('kiosk-bridge.screenOff.failed', { error: error?.message ?? String(error) });
    return false;
  }
}

/**
 * Turn the tablet screen ON through the bridge (`dayside.screen(true)`).
 * No-op (returns false) when the bridge isn't present. Never throws.
 *
 * @returns {boolean} true if the bridge handled the request
 */
export function screenOn() {
  const turnScreenOn = bridgeMethod('turnScreenOn');
  if (!turnScreenOn) {
    logger().warn('kiosk-bridge.screenOn.unavailable', { ...bridgeFields() });
    return false;
  }
  logger().info('kiosk-bridge.screenOn', {});
  try {
    if (turnScreenOn() === false) {
      logger().warn('kiosk-bridge.screenOn.rejected', { ...bridgeFields() });
      return false;
    }
    return true;
  } catch (error) {
    logger().warn('kiosk-bridge.screenOn.failed', { error: error?.message ?? String(error) });
    return false;
  }
}

/**
 * One no-argument bridge call that answers a boolean and never throws.
 * `call` is the method name on the bridge and the middle of the log events:
 * `kiosk-bridge.<call>`, `kiosk-bridge.<call>.unavailable`, `.rejected`, `.failed`.
 */
function simpleBridgeCall(call, { onError } = {}) {
  const method = bridgeMethod(call);
  if (!method) {
    logger().warn(`kiosk-bridge.${call}.unavailable`, { ...bridgeFields() });
    return false;
  }
  logger().info(`kiosk-bridge.${call}`, { ...bridgeFields() });
  try {
    if (method() === false) {
      logger().warn(`kiosk-bridge.${call}.rejected`, { ...bridgeFields() });
      return false;
    }
    return true;
  } catch (error) {
    logger().warn(`kiosk-bridge.${call}.failed`, { ...bridgeFields(), error: error?.message ?? String(error) });
    try { onError?.(error); } catch { /* a caller's handler must not make this throw */ }
    return false;
  }
}

/**
 * True when the active bridge can restart the kiosk app. Asks without calling
 * and without logging, for a caller that decides up front whether a restart
 * action exists (the piano render watchdog).
 *
 * @returns {boolean}
 */
export function canRestartApp() {
  return bridgeMethod('restartApp') !== null;
}

/**
 * Restart the kiosk app (`dayside.restartApp()`), which respawns the WebView's
 * renderer process. A page reload does not do that. Never throws.
 *
 * @param {{onError?: (error: Error) => void}} [options] - called with the
 *   error when the bridge call throws, for a caller that reports it itself
 * @returns {boolean} true if the active bridge took the request
 */
export function restartApp(options) {
  return simpleBridgeCall('restartApp', options);
}

/**
 * Reboot the device (`dayside.reboot()`), which answers false when the device
 * cannot do it (it needs device owner). Never throws.
 *
 * @param {{onError?: (error: Error) => void}} [options] - called with the
 *   error when the bridge call throws, for a caller that reports it itself
 * @returns {boolean} true if the active bridge took the request
 */
export function reboot(options) {
  return simpleBridgeCall('reboot', options);
}

/**
 * A member of `window.dayside` read directly, or null.
 *
 * The phone app's bridge carries the pin members and none of the kiosk members
 * `daysideAdapter()` qualifies on, so the pin calls cannot go through
 * `bridge()`.
 */
function daysideMember(name) {
  try {
    const raw = globalThis.dayside;
    if (!raw) return null;
    const fn = raw[name];
    return typeof fn === 'function' ? fn.bind(raw) : null;
  } catch {
    return null; // A bridge object may throw on property access.
  }
}

/** A refusal reason is one lower-case word (phone.md); anything else reads as failed. */
const PIN_REASON_PATTERN = /^[a-z_]{1,40}$/;

function normalizePinAnswer(answer) {
  let value = answer;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { accepted: false, reason: 'failed' };
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.accepted !== 'boolean') {
    return { accepted: false, reason: 'failed' };
  }
  if (value.accepted) return { accepted: true };
  const reason = typeof value.reason === 'string' && PIN_REASON_PATTERN.test(value.reason)
    ? value.reason
    : 'failed';
  return { accepted: false, reason };
}

/**
 * True when this page can ask the phone app to pin media to the home screen:
 * the phone build's bridge is here, this document holds its token, it is the
 * top frame on an allowed origin, and the launcher can pin. False everywhere
 * else (kiosks, ordinary browsers, frames) and when the call throws.
 * Not rate limited; does not log.
 *
 * @returns {boolean}
 */
export function canPinMedia() {
  if (!daysideMember('pinMedia')) return false;
  const can = daysideMember('canPinMedia');
  if (!can) return false;
  try {
    return can() === true;
  } catch {
    return false;
  }
}

/**
 * Ask the phone app to pin one media item to the home screen.
 *
 * `accepted: true` means Android's own pin dialog is showing; whether the owner
 * confirms it is never reported. The answer holds `accepted` and, on a refusal,
 * one `reason` word (`refused`, `not_top_frame`, `rate_limited`, `bad_request`,
 * `invalid_content_id`, `invalid_label`, `not_available`, `launcher_cannot_pin`,
 * `launcher_refused`, `limit_reached`, `failed`). A missing member reads `not_available`; a throw,
 * an unparseable answer or an answer of another shape reads `failed`. Never
 * throws. The log line carries the outcome only, never the content id or label.
 *
 * @param {{contentId: string, label: string}} request
 * @returns {{accepted: boolean, reason?: string}}
 */
export function pinMedia({ contentId, label } = {}) {
  const pin = daysideMember('pinMedia');
  let result;
  if (!pin) {
    result = { accepted: false, reason: 'not_available' };
  } else {
    try {
      result = normalizePinAnswer(pin(JSON.stringify({ contentId, label })));
    } catch {
      // The error text could name the request, so it is not logged.
      result = { accepted: false, reason: 'failed' };
    }
  }
  logger().info('kiosk-bridge.pinMedia.result', result.accepted
    ? { accepted: true, reason: null }
    : { accepted: false, reason: result.reason });
  return result;
}

/** True when the phone app can ask its owner for a finger or the screen lock. Older apps cannot. */
export function canConfirmOwner() {
  return daysideMember('confirmOwner') !== null;
}

/**
 * Ask the phone app to have its owner confirm one thing (`request`: the challenge from
 * POST /api/v1/auth/device-unlock). Answers `{proof}` or `{reason}`: `cancelled`, `no_lock`,
 * `not_ready` or `failed`. Never throws, and never logs the proof. The app answers within
 * two minutes; a minute later this gives up.
 */
export function confirmOwner(request, signal = null) {
  const ask = daysideMember('confirmOwner');
  return new Promise(resolve => {
    let timer = null;
    const settle = answer => {
      clearTimeout(timer);
      globalThis.removeEventListener('dayside:confirmed', heard);
      signal?.removeEventListener('abort', aborted);
      logger().info('kiosk-bridge.confirmOwner.result', { reason: answer.reason ?? null });
      resolve(answer);
    };
    const aborted = () => settle({ reason: 'cancelled' });
    function heard({ detail }) {
      if (detail?.subject !== request?.subject) return;
      const reason = PIN_REASON_PATTERN.test(detail.reason ?? '') ? detail.reason : 'failed';
      settle(detail.proof && typeof detail.proof === 'object' ? { proof: detail.proof } : { reason });
    }
    globalThis.addEventListener('dayside:confirmed', heard);
    signal?.addEventListener('abort', aborted);
    timer = setTimeout(() => settle({ reason: 'failed' }), 180_000);
    try {
      if (signal?.aborted) aborted();
      else if (!ask || ask(JSON.stringify(request)) !== true) settle({ reason: 'failed' });
    } catch {
      settle({ reason: 'failed' });
    }
  });
}

const ACTIVITY_KINDS = new Set(['command', 'move', 'media']);

/**
 * Tell the Android app hosting this page that something is happening in it, so
 * an idle window (`webview.closeIdleSec`) is not closed: `command` (a screen
 * command came in), `move` (on: a move began; off: it ended; the app holds it
 * at most 2 min), `media` (media started). Only the Android WebView has
 * `dayside.activity`; anywhere else, or when the call throws, this answers
 * false and does nothing. Never throws, does not log (it runs on every command).
 * See __docs/reference/android/kiosk.md (page bridge).
 *
 * @param {'command'|'move'|'media'} kind
 * @param {boolean} [on=true]
 * @returns {boolean} true when the app took it
 */
export function reportActivity(kind, on = true) {
  if (!ACTIVITY_KINDS.has(kind)) return false;
  const activity = daysideMember('activity');
  if (!activity) return false;
  try {
    return activity(kind, on !== false) === true;
  } catch {
    return false;
  }
}

/**
 * Schedule dismiss after an app launch.
 * Auto-dismisses after a delay + registers onResume as backup.
 * Call this AFTER the launch succeeds.
 *
 * @param {Function} onDismiss - Callback to dismiss the launch UI (e.g., pop MenuStack)
 * @param {number} [delayMs=1500] - Delay before auto-dismiss
 */
export function scheduleDismissAfterLaunch(onDismiss, delayMs = 1500) {
  setTimeout(() => onDismiss?.(), delayMs);
  onResume(() => onDismiss?.());
}

// Singleton pattern: each call overwrites the previous callback, so handlers
// do not accumulate (the bridge has no unbind).
let _onResumeCallback = null;
let _bound = false;

/**
 * Register a callback for the kiosk app's resume (the `dayside:resume` event,
 * fired when the app returns to the foreground after another app exits).
 *
 * Uses singleton pattern — only one callback active at a time.
 * Each call replaces the previous callback.
 *
 * @param {Function} callback
 */
export function onResume(callback) {
  _onResumeCallback = callback;
  if (_bound) return;
  // `bind` listens for the `dayside:resume` CustomEvent, whose detail
  // ({ awayMs, from }) goes into the log.
  const bind = bridgeMethod('bind');
  if (!bind) return;
  const bound = bind('onResume', (detail) => {
    if (detail) logger().info('kiosk-bridge.resume', detail);
    else logger().info('kiosk-bridge.resume');
    if (_onResumeCallback) _onResumeCallback();
  });
  if (bound === false) {
    logger().warn('kiosk-bridge.bind.unavailable', { event: 'onResume' });
    return;
  }
  _bound = true;
}

/**
 * Bind the kiosk's hardware back button to trigger a browser history back.
 * Without this, the Android kiosk app keeps the button to itself (back mode
 * 'reload' or 'ignore').
 *
 * Uses history.back() so the popstate trap in MenuNavigationContext handles
 * navigation — including pop guards (e.g. recording-in-progress confirmation).
 * This is more reliable than synthetic keyboard events, which only fire on
 * window and don't reach component-level keydown listeners.
 *
 * Call once at app startup.
 */
let _backBound = false;
export function bindBackButton() {
  if (_backBound) return;
  // `bind` switches the app to back mode 'page' and listens for the
  // `dayside:back` CustomEvent.
  const bind = bridgeMethod('bind');
  if (!bind) return;
  const bound = bind('onBackButton', () => {
    logger().info('kiosk-bridge.backButton');
    window.history.back();
  });
  if (bound === false) {
    logger().warn('kiosk-bridge.bind.unavailable', { event: 'onBackButton' });
    return;
  }
  _backBound = true;
}

/**
 * Global key capture logger for the Shield TV remote button audit.
 * Logs every keydown event (sampled) to identify which remote buttons
 * the kiosk app passes through to the WebView vs swallows.
 * Call once at app startup.
 */
let _keyCaptureEnabled = false;
export function enableGlobalKeyCapture() {
  if (_keyCaptureEnabled) return;
  _keyCaptureEnabled = true;
  const log = logger();
  window.addEventListener('keydown', (e) => {
    const printable = typeof e.key === 'string' && e.key.length === 1;
    log.sampled('kiosk-bridge.keyCapture', {
      // Never persist typed characters (or their identifying KeyA/Digit1 code).
      key: printable ? '[printable]' : e.key,
      code: printable ? '[printable]' : e.code,
      keyCode: e.keyCode,
      which: e.which,
      repeat: e.repeat,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      synthetic: !e.isTrusted,
    }, { maxPerMinute: 60 });
  }, { capture: true }); // capture phase — logs before any handler can preventDefault
}
