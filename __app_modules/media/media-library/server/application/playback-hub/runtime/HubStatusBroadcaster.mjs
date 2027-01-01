/**
 * HubStatusBroadcaster - long-running snapshot publisher.
 *
 * Started at container boot. Polls IPlaybackHubGateway.getStatus() every
 * `intervalMs` (default 3000 — matches the design's 3s tick); publishes the
 * snapshot to the event bus under topic `playback-hub:status` with type
 * `playback-hub.status.snapshot`. Between ticks refreshNow (a remote's press)
 * and hubChanged (the hub said a player changed) read and publish at once.
 *
 * Loop semantics (per design):
 *   - SERIAL — never two gateway calls at once, the reads between ticks included.
 *   - SUBTRACT elapsed from interval (so 3s tick stays a 3s cadence even
 *     when fetches take 200ms).
 *   - On gateway failure: increment `consecutiveFailures`, emit one actionable
 *     offline warning, then continue bounded recovery probes quietly,
 *     exponential backoff capped at `maxBackoffMs` (default 30000):
 *       backoffMs = min(maxBackoff, interval * 2 ** min(failures, 4))
 *   - On any success: reset `consecutiveFailures` to 0.
 *
 * Lifecycle:
 *   - start() is idempotent; stop() awaits the in-flight iteration so test
 *     teardown is clean.
 *
 * Testability:
 *   - `sleepFn(ms)` is injectable so tests can skip real waits and inspect the
 *     requested cadence directly.
 */

function projectSlotStatus(slot) {
  return {
    position: slot.position, color: slot.color, bt_connected: slot.bt_connected,
    paused: slot.paused, now_playing: slot.now_playing ?? null, volume: slot.volume,
    playlist_pos: slot.playlist_pos, playlist_count: slot.playlist_count,
    armed_source: slot.armed_source ?? null,
    status: slot.status ?? null, status_code: slot.status_code ?? null,
    status_detail: slot.status_detail ?? null,
    // Remote-control fields (HubFleetBridge): null when the hub left them out.
    playing: slot.playing ?? null, title: slot.title ?? null, label: slot.label ?? null,
    positionSec: slot.positionSec ?? null, durationSec: slot.durationSec ?? null,
    playbackRate: slot.playbackRate ?? null,
    trackId: slot.trackId ?? null,
    repeat: slot.repeat ?? null, repeatSupported: slot.repeatSupported ?? null, shuffled: slot.shuffled ?? null,
    ...(slot.muted != null && { muted: slot.muted }),
    ...(slot.channels && { channels: slot.channels }),
    ...(slot.browserId && { browserId: slot.browserId }),
    ...(slot.moveId && { moveId: slot.moveId }),
    dispatchId: slot.dispatchId ?? null, dispatchPhase: slot.dispatchPhase ?? null,
    castPending: slot.castPending ?? null, willReconnect: slot.willReconnect ?? null,
  };
}

export class HubStatusBroadcaster {
  /** @type {import('../ports/IPlaybackHubGateway.mjs').IPlaybackHubGateway} */ #gateway;
  /** @type {{ publish: Function }} */ #eventPublisher;
  /** @type {object} */ #logger;
  /** @type {number} */ #intervalMs;
  /** @type {number} */ #maxBackoffMs;
  /** @type {(ms:number)=>Promise<void>} */ #sleepFn;
  /** @type {{ now: () => number }|null} times how long a told change takes to show */ #clock;

  #running = false;
  #loopPromise = null;
  /** @type {Promise<boolean>|null} */ #refreshing = null;
  /** @type {Promise<object[]>|null} the one read under way */ #reading = null;
  #stopped = false;
  /** @type {{ devices: object[], fetchedAt: Date }|null} */ #lastSnapshot = null;

  /**
   * @param {{
   *   gateway: import('../ports/IPlaybackHubGateway.mjs').IPlaybackHubGateway,
   *   eventPublisher: { publish: Function },
   *   logger?: object,
   *   intervalMs?: number,
   *   maxBackoffMs?: number,
   *   sleepFn?: (ms:number)=>Promise<void>,
   *   scheduler?: { wait: (ms:number)=>Promise<void> },
   *   clock?: { now: () => number }
   * }} deps
   */
  constructor({
    gateway,
    eventPublisher,
    logger,
    intervalMs = 3000,
    maxBackoffMs = 30000,
    sleepFn,
    scheduler,
    clock = null,
  } = {}) {
    if (!gateway) throw new Error('HubStatusBroadcaster: gateway required');
    if (!eventPublisher || typeof eventPublisher.publish !== 'function') {
      throw new Error('HubStatusBroadcaster: eventPublisher with publish() required');
    }
    this.#gateway = gateway;
    this.#eventPublisher = eventPublisher;
    this.#logger = logger || console;
    this.#intervalMs = intervalMs;
    this.#maxBackoffMs = maxBackoffMs;
    this.#sleepFn = sleepFn || scheduler?.wait?.bind(scheduler);
    this.#clock = clock;
    if (!this.#sleepFn) throw new Error('HubStatusBroadcaster: scheduler required');
  }

  /**
   * Start the loop. Idempotent — no-op if already running.
   */
  start() {
    if (this.#running) return;
    this.#running = true;
    this.#stopped = false;
    this.#loopPromise = this.#run();
  }

  /**
   * Stop the loop. Awaits every read under way; none starts after it.
   */
  async stop() {
    this.#running = false;
    this.#stopped = true;
    await this.#refreshing;
    if (this.#loopPromise) {
      await this.#loopPromise;
      this.#loopPromise = null;
    }
  }

  /**
   * Read the hub once now and publish, outside the 3 s cadence — after a
   * remote-control press, so a remote settles on the new state at once. The
   * loop's read, if one is under way, may have looked before the press, so
   * this one follows it. Calls that arrive while one is in flight share it.
   * Never throws; false when the read failed (the loop keeps its own failure
   * accounting) or the broadcaster has stopped.
   * @returns {Promise<boolean>}
   */
  refreshNow() {
    this.#refreshing ??= (async () => {
      try {
        if (this.#reading) await this.#reading.catch(() => {});
        if (this.#stopped) return false;
        await this.#read();
        return true;
      } catch (err) {
        this.#logger.debug?.('playback-hub.broadcaster.refresh_failed', { error: err?.message });
        return false;
      } finally {
        this.#refreshing = null;
      }
    })();
    return this.#refreshing;
  }

  /**
   * The hub said a player changed. A read already under way may have looked before that, so another follows it.
   * @returns {Promise<boolean>}
   */
  async hubChanged() {
    const told = this.#clock?.now();
    await this.#refreshing;
    const shown = await this.refreshNow();
    if (shown && this.#clock) this.#logger.info?.('playback-hub.change_shown', { ms: this.#clock.now() - told });
    return shown;
  }

  /** One read of the hub, published; a caller while one is under way gets that one. */
  #read() {
    this.#reading ??= (async () => {
      try {
        const devices = await this.#gateway.getStatus();
        this.#lastSnapshot = { devices: devices.map(projectSlotStatus), fetchedAt: new Date() };
        this.#eventPublisher.publish({
          topic: 'playback-hub:status',
          type: 'playback-hub.status.snapshot',
          data: this.#lastSnapshot
        });
        return devices;
      } finally {
        this.#reading = null;
      }
    })();
    return this.#reading;
  }

  /**
   * @returns {{ devices: object[], fetchedAt: Date }|null}
   */
  getLastSnapshot() {
    return this.#lastSnapshot;
  }

  async #run() {
    let consecutiveFailures = 0;
    while (this.#running) {
      const startedAt = Date.now();
      try {
        const devices = await this.#read();
        this.#logger.debug?.('playback-hub.broadcaster.publish', {
          deviceCount: devices.length
        });
        if (consecutiveFailures > 0) {
          this.#logger.info?.('playback-hub.broadcaster.recovered', {
            consecutiveFailures,
            deviceCount: devices.length,
          });
        }
        consecutiveFailures = 0;
      } catch (err) {
        consecutiveFailures += 1;
        const target = Math.min(
          this.#maxBackoffMs,
          this.#intervalMs * 2 ** Math.min(consecutiveFailures, 4)
        );
        if (consecutiveFailures === 1) {
          // One visible warning establishes the real fault and retry posture.
          // Subsequent expected failures are probes, not fresh operator events.
          this.#logger.warn?.('playback-hub.broadcaster.offline', {
            error: err.message,
            nextProbeMs: target,
          });
        } else {
          this.#logger.debug?.('playback-hub.broadcaster.recovery_probe_failed', {
            consecutiveFailures,
            error: err.message,
            nextProbeMs: target,
          });
        }
      }
      if (!this.#running) break;
      const elapsed = Date.now() - startedAt;
      const target = consecutiveFailures === 0
        ? this.#intervalMs
        : Math.min(
            this.#maxBackoffMs,
            this.#intervalMs * 2 ** Math.min(consecutiveFailures, 4)
          );
      await this.#sleepFn(Math.max(0, target - elapsed));
    }
  }
}

export default HubStatusBroadcaster;
