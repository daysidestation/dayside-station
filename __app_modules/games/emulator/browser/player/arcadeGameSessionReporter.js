/**
 * Reports this surface's play to the household meter.
 *
 * The in-browser emulator knows exactly when it starts, pauses and stops, so it
 * reports its own lifecycle rather than being watched from outside. It emits the
 * SAME observations the inferred source produces and the server folds them with
 * the same use case — the only difference is confidence, which is exact here
 * against a poll interval there.
 *
 * A heartbeat is required for the whole time content remains loaded. Playing
 * heartbeats accrue time between samples; paused heartbeats prove that the
 * session is still deliberately open rather than abandoned by a crashed tab.
 *
 * Reporting is fire-and-forget. A meter that cannot be reached must never
 * interrupt a child's game, so every failure is swallowed after one log. Only
 * the close of a sent game is said again until it is heard: until then anybody
 * could open the game again on the sender's time.
 */

const DEFAULT_HEARTBEAT_MS = 10_000;
const SURFACE = 'browser-emulator';
/** A close that was not heard is said again this often, for as long as the send could last (`PLAY_WINDOW_MS`). */
const CLOSE_RETRY_MS = 10_000;
const CLOSE_TRIES = (2 * 60 * 60 * 1000) / CLOSE_RETRY_MS;

export function createArcadeGameSessionReporter({
  deviceId,
  post,
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
  setTimer = setInterval,
  clearTimer = clearInterval,
  wait = setTimeout,
  getControllers = () => null,
  getActivityBy = () => null,
  logger = null,
}) {
  if (!deviceId) throw new Error('createArcadeGameSessionReporter requires deviceId');
  if (typeof post !== 'function') throw new Error('createArcadeGameSessionReporter requires post()');

  let timer = null;
  let current = null;
  let failureReported = false;
  let inFlight = false;
  const queue = [];

  const failed = (error) => {
    if (!failureReported) {
      failureReported = true;
      logger?.warn?.('play.report.failed', { error: error?.message });
    }
  };

  let closeTries = 0;
  const notHeard = (body, error) => {
    failed(error);
    // A refusal is an answer. Too busy, or a sign-in that is being renewed, is not one.
    const refused = error?.status >= 400 && error.status < 500 && ![401, 408, 429].includes(error.status);
    if (!body.observation.closed || refused || closeTries >= CLOSE_TRIES) return;
    closeTries += 1;
    wait(() => { queue.push(body); dispatchNext(); }, CLOSE_RETRY_MS);
  };

  // Preserve lifecycle order across the network. Without this, a slow playing
  // request can arrive after unload and reopen a ghost session on the server.
  const dispatchNext = () => {
    if (inFlight || queue.length === 0) return;
    const body = queue.shift();
    try {
      const result = post(body);
      if (result && typeof result.then === 'function') {
        inFlight = true;
        Promise.resolve(result)
          .then(() => { failureReported = false; }, (error) => notHeard(body, error))
          .finally(() => { inFlight = false; dispatchNext(); });
      } else {
        failureReported = false;
        dispatchNext();
      }
    } catch (error) {
      notHeard(body, error);
      dispatchNext();
    }
  };

  const send = (state, { loaded = true, failure = null, closed = null } = {}) => {
    if (!current) return;
    let controllers = null;
    try {
      const raw = getControllers();
      const count = Number(raw);
      controllers = raw !== null && raw !== undefined && Number.isFinite(count) ? count : null;
    } catch { controllers = null; }
    const body = {
      deviceId,
      surface: SURFACE,
      userId: current.userId ?? null,
      observation: {
        state,
        loaded,
        opened: current.opened,
        ...(getActivityBy() === 'screen' ? { activityBy: 'screen' } : {}),
        ...(failure ? { failure } : {}),
        ...(closed ? { closed } : {}),
        loadId: current.loadId,
        loadedAt: current.loadedAt,
        observedAt: new Date().toISOString(),
        // Exact: this surface is not being guessed at from outside.
        confidenceMs: 0,
        content: current.content ?? null,
        controllers,
      },
    };
    queue.push(body);
    dispatchNext();
  };

  const stopHeartbeat = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
  const startHeartbeat = () => {
    stopHeartbeat();
    timer = setTimer(() => {
      if (current) send(current.state);
    }, heartbeatMs);
  };

  return {
    /** A game is on screen and running. */
    started({ userId = null, content = null, loadId = null, loadedAt = null, state = 'playing' } = {}) {
      current = {
        userId, content, loadId,
        loadedAt: loadedAt ?? new Date().toISOString(),
        state,
        opened: false,
      };
      send(state);
      startHeartbeat();
    },

    /** This load has something to show: its start card, or its first picture. Said once, then on every beat. */
    opened() {
      if (!current || current.opened) return;
      current.opened = true;
      send(current.state);
      // Opened again after a start that failed: the screen is in use while the card waits.
      if (timer === null) startHeartbeat();
    },

    /** Still on screen, not running — a menu, a pause, a lost focus. */
    paused() {
      if (!current) return;
      current.state = 'paused';
      send('paused');
      if (timer === null) startHeartbeat();
    },

    resumed() {
      if (!current) return;
      current.state = 'playing';
      send('playing');
      startHeartbeat();
    },

    updateIdentity(userId) {
      if (!current || current.userId === userId) return;
      current.userId = userId;
      send(current.state);
    },

    /**
     * The game did not start. Said once: a game that never opened needs no beats. Playing after all, on a Retry, is
     * reported as ever.
     * @param {string} code  one of `gameStartFailures.mjs`
     * @param {{ content?: object }} [options]  the game, when none was started
     */
    startFailed(code, { content = null } = {}) {
      stopHeartbeat();
      const before = current;
      current ??= { userId: null, content, loadId: null, loadedAt: null, state: 'paused', opened: false };
      current.opened = false;
      send('paused', { loaded: false, failure: { code } });
      current = before;
    },

    /**
     * Nothing is loaded any more. `content: null` is what tells the server the
     * session is over rather than merely paused.
     * @param {{ sendId: string, why: string }|null} [closed]  the send this was, when the game was closed: a reload ends
     *   a session and keeps its send
     */
    ended(closed = null) {
      if (!current) return;
      stopHeartbeat();
      send('paused', { loaded: false, closed });
      current = null;
    },

    get isReporting() { return current !== null; },
  };
}

export default createArcadeGameSessionReporter;
