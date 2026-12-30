/**
 * GameHost — what a page that embeds GamePlayer grants a game.
 *
 * GamePlayer does the work any play needs (game resolution, engine config,
 * saves, the fresh/load/claim launch flow, session metering, the budget clock).
 * Everything that belongs to WHERE the game is played comes from the host: who
 * the player is and how to ask, whether a grown-up must open the arcade, what
 * the play costs, Bluetooth, household effects, and the fullscreen chrome.
 *
 * A host is a plain object and every member is optional. A missing member
 * falls back to the standalone default below, so `standaloneGameHost()` is the
 * host a page with nothing to grant gets: anonymous play, no prompts, no
 * effects, no Bluetooth, an open gate.
 *
 * Members (see __docs/reference/gaming/emulator-resilience.md, "Player and host"):
 *
 *   surface        string   reported on every play observation
 *   deviceId       string|null   the meter's device; null = no session reporter
 *   requestDevice  string|null   X-Dayside-Device for the player's own requests
 *                  (library, saves, effects), e.g. `fleet:garage-tv`; null = the
 *                  page's default. The server admits a declared fleet screen.
 *   logger         child logger; logNamespace prefixes every player event
 *   identity       { current({ viewer, game }), canVerify, verify, cancel, resolvePerson(userId, { viewer }) }
 *                  `viewer` is what the server said about this request in the
 *                  library: { userId, screen, admitted, sent, names }; `game` is the one being opened.
 *   sent           null | ({ viewer, game }) -> { sendId, start, startedBy } | null: the send that opened this
 *                  game. Every save names it, so a late one never lands on a newer send.
 *   closing        null | () -> why | null, asked when a launch ends: why the game was closed (gameCloseReasons.mjs),
 *                  which ends its send; null = it was not, as at a reload
 *   leaveWhenKept  true = the game may close once its last save is on this device, when the
 *                  server cannot be reached; false = it waits for the server
 *   escapeOpensMenu  true = Escape on a keyboard opens the game's menu
 *   followsScreenVolume  true = the screen's master volume and mute sit over the game
 *   startCard      'save-first' = the garage arcade's own start card: the in-game save first, two plain lines and no
 *                  more (SaveFirstCard); null = the newest progress first (LaunchCard)
 *   startLevel     the game's own volume level (0..100) while the browser has none saved
 *   unsavable      how a game that cannot be saved here opens: 'anyone' = for anyone, whoever it belongs to;
 *                  'owner' = one kept for a person opens for them alone; null = like any other. Both say on the
 *                  start card that nothing is kept. Whoever is known to play (`identity.current`) still plays it.
 *   admission      null | { admit(game) -> Promise<{ matched }> }
 *   createGate     (game, { userId, subscribeBudget }) -> governance gate for EmulatorConsole
 *   useBluetooth   React hook -> the Bluetooth screen object, or null
 *   btInventory    BlueZ inventory feed for connect/disconnect toasts, or null
 *   overlayData    extra bezel overlay values, or undefined
 *   createEffects  null | ({ logger, fetchImpl }) -> runEffect (household effects);
 *                  the server runs them only for a screen effects.yml names
 *   renderPrompt   null | ({ view, pendingGame, launch, onCancel }) -> node
 *   chrome         { fullscreenClass() -> string, onExit() }
 *
 *   Session hooks (optional; paid play uses them):
 *   admission.admit(game, { settings }) may resolve { matched, perLaunch, notice }:
 *                  perLaunch = admit every launch (never unlock the arcade);
 *                  notice = what to tell the player when refused
 *   playHours      'fitness-arcade' = the server is not asked whether the game may start now: the garage arcade has its
 *                  own check of who is there, an admin's finger, and its own Sunday rule
 *                  (fitness/sunday-game-access.md). Counts only with an `admission`. Any other value is asked about.
 *   onStartRefused ({ title, detail }) -> void: the server does not let this page start the game now (play hours);
 *                  null = GamePlayer shows the words itself for a few seconds
 *   onLaunched     ({ game, contentId, consoleLabel, userId }) -> void, when a game is on the page
 *   activityBy     () -> 'screen' | null, asked with every report: 'screen' = the page shows its own device activity for
 *                  the game (its controls), so the server adds none
 *   onPlayState    (state: 'playing'|'paused') -> void, on every console change
 *   onLaunchEnded  (reason: 'ended'|'expired'|'unmounted') -> void
 *   onStopRequest  (stop(reason, message)) -> unsubscribe; the host calls stop
 *                  to end the running game (saves first, then stops)
 *   sessionTimer   { text, urgency, stale, label } | null — the host's own clock
 *                  for the session badge; null = the server budget clock
 *
 * Members are read individually, so a host may rebuild one without the others.
 * `logger` must keep its identity across renders: GamePlayer's reporter
 * effect is keyed on it.
 */

import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { DaysideMediaPath } from "../../../../../frontend/src/lib/api.mjs";
import { createOpenGate } from "../adapters/GovernanceGate.js";
import { createServerMeteredGate } from "./serverMeteredGate.js";

/** The one host that is not bound by the play hours (`playHours`). */
export const FITNESS_ARCADE = 'fitness-arcade';
export const DEFAULT_SURFACE = 'browser-emulator';
export const STANDALONE_LOG_NAMESPACE = 'game-player';

let _logger;
function standaloneLogger() {
  if (!_logger) _logger = getLogger().child({ component: STANDALONE_LOG_NAMESPACE });
  return _logger;
}

/** `?device=` from the page URL, or null. */
export function deviceIdFromLocation(location = globalThis.location) {
  try {
    const value = new URLSearchParams(location?.search || '').get('device');
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

/** A person card with the name the server gave with the library (`viewer.names`), else the id. The photo is by id. */
export function defaultPersonCard(userId, { viewer } = {}) {
  if (!userId) return null;
  const known = Object.entries(viewer?.names ?? {}).find(([id]) => id.toLowerCase() === String(userId).toLowerCase());
  return { userId, name: known?.[1] ?? String(userId), avatarSrc: DaysideMediaPath(`/static/img/users/${userId}`) };
}

/** Free play: always playable, with the no-op tick EmulatorConsole may call. */
export function createStandaloneGate() {
  return { ...createOpenGate(), tick: () => {} };
}

/**
 * The standalone gate: the household meter's budget for this device, as the
 * server reports it (serverMeteredGate). Free play until a budget arrives; a
 * spent budget stops play. With no budget feed it is the open gate.
 */
export function createMeteredStandaloneGate(_game, { subscribeBudget } = {}) {
  if (typeof subscribeBudget !== 'function') return createStandaloneGate();
  return { ...createServerMeteredGate({ subscribeBudget }), mode: 'server-metered', tick: () => {} };
}

/** `fleet:<id>` for a named device, else null (the page's own device id). */
export function fleetRequestDevice(deviceId) {
  return typeof deviceId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(deviceId) ? `fleet:${deviceId}` : null;
}

const NO_MATCH = Object.freeze({ matched: false });

function defaultIdentity() {
  return {
    // The user to play as with no prompt: the signed-in person the server named
    // in the library (`viewer.userId`). Null = anonymous: nothing persists and
    // the session is reported with userId null.
    current: ({ viewer } = {}) => viewer?.userId ?? null,
    // Can this page ask "who is playing?" (a fingerprint reader, a sign-in)?
    canVerify: () => false,
    verify: () => Promise.resolve(NO_MATCH),
    cancel: () => {},
    resolvePerson: defaultPersonCard,
  };
}

function defaultChrome() {
  return {
    fullscreenClass: () => 'fitness-emulator-fullscreen',
    onExit: () => { try { globalThis.history?.back?.(); } catch { /* nowhere to go back to */ } },
  };
}

/**
 * The host a page with nothing to grant gets. `overrides` replaces members;
 * `identity` and `chrome` merge member by member.
 */
export function standaloneGameHost(overrides = {}) {
  const o = overrides || {};
  return {
    surface: o.surface ?? DEFAULT_SURFACE,
    deviceId: o.deviceId !== undefined ? o.deviceId : deviceIdFromLocation(),
    requestDevice: o.requestDevice !== undefined
      ? o.requestDevice
      : fleetRequestDevice(o.deviceId !== undefined ? o.deviceId : deviceIdFromLocation()),
    logger: o.logger ?? standaloneLogger(),
    logNamespace: o.logNamespace ?? STANDALONE_LOG_NAMESPACE,
    identity: { ...defaultIdentity(), ...(o.identity || {}) },
    // Standalone: no fingerprint admin gate. Admission is the server's: only a
    // signed-in person or a declared screen gets ROM URLs that load
    // (library `viewer.admitted`, EmulatorAccessPolicy).
    admission: o.admission ?? null,
    createGate: o.createGate ?? createMeteredStandaloneGate,
    useBluetooth: o.useBluetooth ?? (() => null),
    btInventory: o.btInventory ?? null,
    overlayData: o.overlayData,
    createEffects: o.createEffects ?? null,
    sent: o.sent ?? null,
    closing: o.closing ?? null,
    leaveWhenKept: o.leaveWhenKept === true,
    escapeOpensMenu: o.escapeOpensMenu === true,
    followsScreenVolume: o.followsScreenVolume === true,
    startCard: o.startCard ?? null,
    startLevel: o.startLevel,
    unsavable: o.unsavable ?? null,
    renderPrompt: o.renderPrompt ?? null,
    chrome: { ...defaultChrome(), ...(o.chrome || {}) },
    playHours: o.playHours === FITNESS_ARCADE && o.admission ? FITNESS_ARCADE : null,
    onStartRefused: o.onStartRefused ?? null,
    onLaunched: o.onLaunched ?? null,
    activityBy: o.activityBy ?? null,
    onPlayState: o.onPlayState ?? null,
    onLaunchEnded: o.onLaunchEnded ?? null,
    onStopRequest: o.onStopRequest ?? null,
    sessionTimer: o.sessionTimer ?? null,
  };
}

/** Fill a host's missing members with the standalone defaults. */
export function resolveGameHost(host) {
  return standaloneGameHost(host || {});
}

export default standaloneGameHost;
