/**
 * DeviceStartStatusService — per-screen start progress and last failure,
 * visible to every device (RQ-HOUSE-04).
 *
 * WakeAndLoadService already publishes a `wake-progress` step stream on
 * `homeline:<deviceId>`, but only the dispatching client correlates it (by its
 * own dispatchId) and a late subscriber sees nothing. This service observes
 * that stream on the event bus, folds it into one compact status per device,
 * and publishes it on `device-start:<deviceId>` (replayed to new subscribers by
 * the WebSocket event bus, and readable at GET /device/:id/start-status).
 *
 * Phases: starting → delivered (content reached the screen) → started
 * (playback confirmed) | failed (a step failed, or playback was never
 * confirmed). Steps a dispatch reports after delivery (a hub speaker's
 * link / fetch / start) keep it delivered; `detail` carries a step's own
 * words. `lastFailure` survives later attempts until one is started.
 *
 * @module applications/devices/services
 */
import { buildDeviceStartStatus } from '#shared-contracts/media/sessionControls.mjs';
import { isDeviceStartProgressGateway } from '../ports/IDeviceTransportGateway.mjs';

const DEFAULT_STALE_AFTER_MS = 120_000;
const TERMINAL = new Set(['failed', 'timeout', 'confirmed']);
const STEP_CLOSED = new Set(['done', 'confirmed', 'failed', 'skipped']);
const TIMELINE_KEEP_MS = 600_000;

export class DeviceStartStatusService {
  #activityService;
  #gateway; #clock; #logger; #staleAfterMs;
  /** @type {Map<string, object>} */
  #statuses = new Map();
  #unsubscribe = null;
  /** @type {Map<string, {firstAt: number, steps: Map<string, {openedAt: number, ms: number|null, observedOpen: boolean}>, logged: boolean}>} */
  #timelines = new Map();

  /**
   * @param {Object} deps
   * @param {{ subscribeWakeProgress(listener: (deviceId: string, event: object) => void): Function,
   *           publishStartStatus(deviceId: string, status: object): void }} deps.progressGateway
   */
  constructor({ progressGateway, activityService, clock = Date, logger = console, staleAfterMs = DEFAULT_STALE_AFTER_MS } = {}) {
    if (!isDeviceStartProgressGateway(progressGateway)) {
      throw new TypeError('DeviceStartStatusService requires a progressGateway');
    }
    this.#activityService = activityService;
    this.#gateway = progressGateway;
    this.#clock = clock;
    this.#logger = logger;
    this.#staleAfterMs = staleAfterMs;
  }

  start() {
    if (this.#unsubscribe) return;
    this.#unsubscribe = this.#gateway.subscribeWakeProgress((deviceId, payload) => this.#handle(deviceId, payload));
    this.#logger.info?.('device-start-status.start');
  }

  stop() {
    try { this.#unsubscribe?.(); } catch { /* best effort */ }
    this.#unsubscribe = null;
  }

  /** Current status for a device (with `stale` computed now), or null. */
  get(deviceId) {
    const status = this.#statuses.get(deviceId);
    if (!status) return null;
    const terminal = ['started', 'queued', 'failed'].includes(status.phase);
    const age = this.#clock.now() - Date.parse(status.updatedAt);
    return { ...status, stale: !terminal && age > this.#staleAfterMs };
  }

  knownDeviceIds() {
    return [...this.#statuses.keys()];
  }

  /** Fold step events per dispatch; log one timeline on its first terminal phase. */
  #recordTimeline(deviceId, dispatchId, step, stepStatus, phase) {
    if (!dispatchId) return;
    const now = this.#clock.now();
    for (const [k, t] of this.#timelines) if (now - t.firstAt > TIMELINE_KEEP_MS) this.#timelines.delete(k);
    const key = `${deviceId}|${dispatchId}`;
    let tl = this.#timelines.get(key);
    if (!tl) { tl = { firstAt: now, steps: new Map(), logged: false }; this.#timelines.set(key, tl); }
    if (step) {
      let st = tl.steps.get(step);
      if (!st) { st = { openedAt: now, ms: null, observedOpen: !STEP_CLOSED.has(stepStatus) }; tl.steps.set(step, st); }
      if (st.ms === null && st.observedOpen && STEP_CLOSED.has(stepStatus)) st.ms = now - st.openedAt;
    }
    if (tl.logged || (phase !== 'started' && phase !== 'failed')) return;
    tl.logged = true;
    const stepsMs = {};
    for (const [name, st] of tl.steps) if (st.ms !== null) stepsMs[name] = st.ms;
    this.#logger.info?.('device-start-status.timeline', {
      deviceId, dispatchId, totalMs: now - tl.firstAt, stepsMs, outcome: phase,
    });
  }

  #handle(deviceId, payload) {
    if (!deviceId || payload?.type !== 'wake-progress') return;
    const { dispatchId = null, step = null, status: stepStatus = null } = payload;
    const previous = this.#statuses.get(deviceId) ?? null;

    // A terminal event from a dispatch that is no longer current must not
    // overwrite the newer attempt (a late 90s playback timeout, typically).
    if (previous && dispatchId && previous.dispatchId && dispatchId !== previous.dispatchId && TERMINAL.has(stepStatus)) {
      this.#logger.debug?.('device-start-status.superseded-event', { deviceId, dispatchId, current: previous.dispatchId, stepStatus });
      return;
    }

    const at = new Date(this.#clock.now()).toISOString();
    let phase = 'starting';
    let error = null;
    if (stepStatus === 'failed') {
      phase = 'failed';
      error = String(payload.error ?? payload.reason ?? `${step ?? 'start'} failed`);
    } else if (stepStatus === 'timeout') {
      phase = 'failed';
      error = step === 'queue' ? 'The screen did not confirm the queue change' : 'The screen did not confirm playback';
      // What was last seen from the screen, when the watchdog says.
      if (typeof payload.reason === 'string' && payload.reason) error = `${error} (${payload.reason})`;
    } else if (stepStatus === 'confirmed') {
      phase = 'started';
    } else if (step === 'load' && stepStatus === 'done') {
      // `final`: nothing will confirm it (a picture never plays), so arriving is all there is.
      phase = payload.appliedAs === 'add' ? 'queued' : payload.final === true ? 'started' : 'delivered';
    } else if (previous?.phase === 'delivered' && dispatchId && previous.dispatchId === dispatchId) {
      // What the target does after delivery (a hub speaker connecting, loading,
      // starting) narrates the delivered start; it does not begin it again.
      phase = 'delivered';
    }
    // An append (Add only, or a requested add) reached the queue; nothing started.
    if (stepStatus === 'confirmed' && (step === 'queue' || payload.operation === 'add')) phase = 'queued';

    // The step's own words (a hub speaker's "reconnecting — 2 tries failed"), when it has any.
    const detail = typeof payload.detail === 'string' && payload.detail ? payload.detail : null;
    let lastFailure = previous?.lastFailure ?? null;
    if (phase === 'failed') lastFailure = { dispatchId, step, error, at, ...(detail ? { detail } : {}) };
    if (phase === 'started' || phase === 'queued') lastFailure = null;

    const status = buildDeviceStartStatus({
      deviceId, dispatchId, phase, step, stepStatus, error, detail,
      contentId: payload.contentId ?? payload.expectedContentId
        ?? (previous?.dispatchId === dispatchId ? previous?.contentId : null) ?? null,
      lastFailure, updatedAt: at,
      speaker: phase === 'started' ? payload.speaker : null,
      // A move's id (WakeAndLoad's correlation), so the move's source screen knows its target started.
      moveId: payload.moveId ?? (previous?.dispatchId === dispatchId ? previous?.moveId : null) ?? null,
    });
    this.#statuses.set(deviceId, status);
    this.#activityService?.recordLaunch(deviceId, status);

    if (phase !== previous?.phase || dispatchId !== previous?.dispatchId) {
      this.#logger[phase === 'failed' ? 'warn' : 'info']?.('device-start-status.changed', {
        deviceId, dispatchId, phase, step, stepStatus, ...(error ? { error } : {}),
      });
    }
    this.#recordTimeline(deviceId, dispatchId, step, stepStatus, phase);
    try {
      this.#gateway.publishStartStatus(deviceId, status);
    } catch (err) {
      this.#logger.warn?.('device-start-status.broadcast-failed', { deviceId, error: err?.message });
    }
  }
}

export default DeviceStartStatusService;
