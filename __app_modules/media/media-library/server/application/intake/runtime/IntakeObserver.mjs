/**
 * IntakeObserver - long-running poller for phones streaming to a hub.
 *
 * Started at container boot. Every `intervalMs` (default 1000) it reads
 * IAudioIntakeGateway.listSources(), folds each source's observation into the
 * IntakeSessionRegistry, and publishes every session event worth showing:
 *
 *   { topic: 'intake:session', type: 'intake.session.<kind>', data }
 *     kind: started | progressed | changed | ended
 *     data: the session snapshot, or { sourceId } for ended
 *
 * Published types:
 *   intake.session.started | progressed | changed  — data = full snapshot
 *     ({ sourceId, sourceName, transport, track, positionMs, sampledAt })
 *   intake.session.ended                            — data = { sourceId }
 *
 * A source that is disconnected, has no observation, or is no longer listed
 * ends its session. A malformed observation for one source logs
 * `intake.observe.invalid` and the other sources carry on. A publish that
 * throws logs `intake.publish.failed` and the remaining events still go out.
 * After `endAfterFailures` (default 3) consecutive gateway failures every
 * session is ended (once per outage): a hub that cannot be read cannot vouch
 * that the phone is still playing.
 *
 * Loop semantics (mirrors HubStatusBroadcaster):
 *   - SERIAL — ticks never overlap; tick()/refresh() during one in flight
 *     share it.
 *   - SUBTRACT elapsed from interval.
 *   - On gateway failure: one `intake.observe.failed` warning per failure
 *     streak, then quiet probes with exponential backoff capped at
 *     `maxBackoffMs` (default 15000):
 *       backoffMs = min(maxBackoff, interval * 2 ** min(failures, 4))
 *   - On the first success after a streak: `intake.observe.recovered`, and
 *     the cadence returns to `intervalMs`.
 *   - Never throws out of the loop: an unexpected error logs
 *     `intake.observe.loop_error` and the loop carries on after a backoff
 *     wait. Only when that wait itself fails does the loop stop
 *     (`intake.observe.loop_stopped`); start() can then restart it.
 *
 * Lifecycle: start() is idempotent; stop() awaits the in-flight iteration
 * (up to one wait). Each start() runs a new generation; a loop from an older
 * generation exits when it wakes, so stop() then start() never leaves two
 * loops polling.
 *
 * Push (optional): when the gateway's `supportsWatch` is true, start() also
 * calls gateway.watch(). Each pushed source is folded and published at once
 * through the same per-source path a poll uses (ended when disconnected or
 * without an observation; a malformed observation logs
 * `intake.observe.invalid`; publish failures are isolated) with no
 * listSources() call: the hub pushes every few hundred ms while playing, and
 * the registry's tolerance keeps position-only updates quiet. While the push
 * channel reports 'connected' the loop only resyncs every `resyncIntervalMs`
 * (default 10000) instead of every `intervalMs`. On 'disconnected' the
 * current wait is woken at once and the cadence returns to `intervalMs`.
 * Transitions log `intake.push.connected` / `intake.push.disconnected`
 * (info, once each). stop() stops the watch; callbacks from an older
 * generation's watch are ignored. A watch() that throws logs
 * `intake.push.unavailable` and polling carries on.
 *
 * Push beats a poll that was already in flight: a pushed source records
 * when it was applied, and a poll whose request started at or before that
 * moment leaves the source alone (neither folds nor ends it), so an older
 * answer cannot flip 'paused' back to 'playing' or undo a track change. A
 * poll that started after the push folds normally and drops the mark.
 *
 * Waking a wait uses no timer: each wait races the scheduler's wait against
 * a plain promise that disconnect and stop() resolve. stop() therefore
 * returns without sitting out a long resync wait.
 *
 * hasObserved: false until the first successful listSources() read has been
 * folded and published (pushes alone do not count), and false again after an
 * outage ends every session, until the next successful read. Auto-routing
 * reads it to tell sessions that were already there (at boot, or across an
 * outage) from ones that start while the observer is watching.
 *
 * refresh(): false without polling while stopped. While a tick is in flight
 * it chains one follow-up tick (shared by every refresh made meanwhile), so
 * the answer reflects the state after the caller's command.
 */

import { ValidationError } from '#domains/core/errors/index.mjs';

const TOPIC = 'intake:session';

export class IntakeObserver {
  /** @type {import('../ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway} */ #gateway;
  /** @type {import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry} */ #registry;
  /** @type {{ publish: Function }} */ #eventPublisher;
  /** @type {{ wait: (ms:number)=>Promise<void> }} */ #scheduler;
  /** @type {() => number} */ #clock;
  /** @type {number} */ #intervalMs;
  /** @type {number} */ #resyncIntervalMs;
  /** @type {number} */ #maxBackoffMs;
  /** @type {number} */ #endAfterFailures;
  /** @type {object} */ #logger;

  #running = false;
  #generation = 0;
  #loopPromise = null;
  /** @type {Promise<boolean>|null} */ #ticking = null;
  /** @type {Promise<boolean>|null} */ #followUp = null;
  #consecutiveFailures = 0;
  /** True once a listSources() read has been folded (see hasObserved). */
  #observed = false;
  /** True while the gateway's push channel says 'connected'. */
  #pushConnected = false;
  /** @type {(() => void)|null} stops the current generation's watch */
  #stopWatch = null;
  /** @type {(() => void)|null} resolves the wait the loop is parked in */
  #wake = null;
  /** Sources whose last observation was malformed (warn once per streak). */
  #invalid = new Set();
  /** sourceId → clock() when a pushed view of it was applied. */
  #lastPushAt = new Map();

  /**
   * @param {{
   *   gateway: import('../ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway,
   *   registry: import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry,
   *   eventPublisher: { publish: Function },
   *   scheduler: { wait: (ms:number)=>Promise<void> },
   *   clock?: () => number,
   *   intervalMs?: number,
   *   resyncIntervalMs?: number,
   *   maxBackoffMs?: number,
   *   endAfterFailures?: number,
   *   logger?: object
   * }} deps
   */
  constructor({
    gateway,
    registry,
    eventPublisher,
    scheduler,
    clock = () => Date.now(),
    intervalMs = 1000,
    resyncIntervalMs = 10000,
    maxBackoffMs = 15000,
    endAfterFailures = 3,
    logger,
  } = {}) {
    if (!gateway) throw new Error('IntakeObserver: gateway required');
    if (!registry) throw new Error('IntakeObserver: registry required');
    if (!eventPublisher || typeof eventPublisher.publish !== 'function') {
      throw new Error('IntakeObserver: eventPublisher with publish() required');
    }
    if (!scheduler || typeof scheduler.wait !== 'function') {
      throw new Error('IntakeObserver: scheduler required');
    }
    this.#gateway = gateway;
    this.#registry = registry;
    this.#eventPublisher = eventPublisher;
    this.#scheduler = scheduler;
    this.#clock = clock;
    this.#intervalMs = intervalMs;
    this.#resyncIntervalMs = resyncIntervalMs;
    this.#maxBackoffMs = maxBackoffMs;
    this.#endAfterFailures = endAfterFailures;
    this.#logger = logger || console;
  }

  /**
   * True once one full read of the hub has been folded and published. Before
   * that, every session the observer reports was already there when it
   * started (a backend restart), not one that just began.
   * @returns {boolean}
   */
  get hasObserved() {
    return this.#observed;
  }

  /** Start the loop. Idempotent — no-op if already running. */
  start() {
    if (this.#running) return;
    this.#running = true;
    const generation = ++this.#generation;
    this.#unwatch();
    this.#watch(generation);
    this.#loopPromise = this.#run(generation);
  }

  /** Stop the loop and the watch. Awaits the in-flight iteration. */
  async stop() {
    this.#running = false;
    this.#unwatch();
    this.#wakeLoop();
    const loop = this.#loopPromise;
    if (loop) {
      await loop;
      if (this.#loopPromise === loop) this.#loopPromise = null;
    }
  }

  /**
   * Read the sources once and publish what changed. A call while a tick is in
   * flight shares it. Never throws; false when the gateway read failed.
   * @returns {Promise<boolean>}
   */
  tick() {
    if (this.#ticking) return this.#ticking;
    this.#ticking = this.#observe().finally(() => { this.#ticking = null; });
    return this.#ticking;
  }

  /**
   * Tick now, outside the cadence — after a command, so screens settle on
   * the phone's new state at once. False without polling while stopped.
   * A tick already in flight may have read the phone before the command, so
   * one follow-up tick is chained after it and shared by every refresh made
   * meanwhile.
   * @returns {Promise<boolean>}
   */
  refresh() {
    if (!this.#running) return Promise.resolve(false);
    if (!this.#ticking) return this.tick();
    if (!this.#followUp) {
      this.#followUp = this.#ticking.then(() => {
        this.#followUp = null;
        return this.tick();
      });
    }
    return this.#followUp;
  }

  /** Subscribe to the gateway's push channel, when it has one. */
  #watch(generation) {
    if (this.#gateway.supportsWatch !== true) return;
    const current = () => this.#running && generation === this.#generation;
    try {
      this.#stopWatch = this.#gateway.watch(
        (source) => { if (current()) this.#applyPushed(source); },
        { onStatus: (status) => { if (current()) this.#onPushStatus(status); } },
      );
    } catch (err) {
      this.#stopWatch = null;
      this.#logger.warn?.('intake.push.unavailable', { error: err?.message });
    }
  }

  /** Fold one pushed source, as #observe() folds each polled one. Never throws. */
  #applyPushed(source) {
    if (!source || typeof source !== 'object' || typeof source.id !== 'string') {
      this.#logger.debug?.('intake.push.bad_source', { type: typeof source });
      return;
    }
    try {
      const now = this.#clock();
      this.#lastPushAt.set(source.id, now);
      this.#publish(this.#fold(source), source.id, now);
    } catch (err) {
      this.#logger.warn?.('intake.push.apply_failed', { sourceId: source.id, error: err?.message });
    }
  }

  #unwatch() {
    const stop = this.#stopWatch;
    this.#stopWatch = null;
    this.#pushConnected = false;
    if (!stop) return;
    try {
      stop();
    } catch (err) {
      this.#logger.warn?.('intake.push.stop_failed', { error: err?.message });
    }
  }

  #onPushStatus(status) {
    if (status === 'connected' && !this.#pushConnected) {
      this.#pushConnected = true;
      this.#logger.info?.('intake.push.connected', { resyncIntervalMs: this.#resyncIntervalMs });
    } else if (status === 'disconnected' && this.#pushConnected) {
      this.#pushConnected = false;
      this.#logger.info?.('intake.push.disconnected', { intervalMs: this.#intervalMs });
      this.#wakeLoop();
    }
  }

  /** End the wait the loop is parked in, if any. */
  #wakeLoop() {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }

  /** The scheduler's wait, cut short by #wakeLoop(). Rejects as the scheduler does. */
  #sleep(ms) {
    const woken = new Promise((resolve) => { this.#wake = resolve; });
    return Promise.race([this.#scheduler.wait(ms), woken]);
  }

  async #observe() {
    try {
      const requestStartedAt = this.#clock();
      const sources = await this.#gateway.listSources();
      const now = this.#clock();
      // A push applied since the request went out is newer than its answer.
      const pushedSince = (id) => {
        const at = this.#lastPushAt.get(id);
        if (at === undefined) return false;
        if (at >= requestStartedAt) return true;
        this.#lastPushAt.delete(id);
        return false;
      };
      const listed = new Set();
      for (const source of sources) {
        listed.add(source.id);
        if (pushedSince(source.id)) continue;
        this.#publish(this.#fold(source), source.id, now);
      }
      for (const session of this.#registry.list()) {
        if (!listed.has(session.sourceId) && !pushedSince(session.sourceId)) {
          this.#publish(this.#registry.end(session.sourceId), session.sourceId, now);
        }
      }
      for (const id of this.#lastPushAt.keys()) if (!listed.has(id)) pushedSince(id);
      for (const id of this.#invalid) if (!listed.has(id)) this.#invalid.delete(id);
      if (this.#consecutiveFailures > 0) {
        this.#logger.info?.('intake.observe.recovered', {
          consecutiveFailures: this.#consecutiveFailures,
          sourceCount: sources.length,
        });
      }
      this.#consecutiveFailures = 0;
      this.#observed = true;
      return true;
    } catch (err) {
      this.#consecutiveFailures += 1;
      const nextProbeMs = this.#delay();
      if (this.#consecutiveFailures === 1) {
        this.#logger.warn?.('intake.observe.failed', { error: err?.message, nextProbeMs });
      } else {
        this.#logger.debug?.('intake.observe.recovery_probe_failed', {
          consecutiveFailures: this.#consecutiveFailures,
          error: err?.message,
          nextProbeMs,
        });
      }
      if (this.#consecutiveFailures === this.#endAfterFailures) this.#endAll();
      return false;
    }
  }

  /** One source → registry result; a malformed observation is skipped. */
  #fold(source) {
    if (!source.connected || !source.observation) {
      this.#invalid.delete(source.id);
      return this.#registry.end(source.id);
    }
    try {
      const result = this.#registry.apply(source.id, source.name, source.observation);
      this.#invalid.delete(source.id);
      return result;
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      const level = this.#invalid.has(source.id) ? 'debug' : 'warn';
      this.#invalid.add(source.id);
      this.#logger[level]?.('intake.observe.invalid', {
        sourceId: source.id, field: err.field, error: err.message,
      });
      return { kind: 'unchanged', session: null };
    }
  }

  /** The hub has been unreachable too long: end every session. */
  #endAll() {
    this.#observed = false;
    const now = this.#clock();
    const sessions = this.#registry.list();
    if (sessions.length > 0) {
      this.#logger.info?.('intake.observe.sessions_ended_on_outage', {
        consecutiveFailures: this.#consecutiveFailures, sessionCount: sessions.length,
      });
    }
    for (const session of sessions) {
      this.#publish(this.#registry.end(session.sourceId), session.sourceId, now);
    }
  }

  /** Publish one registry result; a failed publish is logged, never thrown. */
  #publish({ kind, session }, sourceId, now) {
    if (kind === 'unchanged') return;
    const type = `intake.session.${kind}`;
    try {
      this.#eventPublisher.publish({
        topic: TOPIC,
        type,
        data: session ? session.toSnapshot(now) : { sourceId },
      });
    } catch (err) {
      this.#logger.warn?.('intake.publish.failed', { type, sourceId, error: err?.message });
    }
  }

  /** @returns {number} ms until the next tick, before subtracting elapsed */
  #delay() {
    return this.#consecutiveFailures === 0
      ? (this.#pushConnected ? this.#resyncIntervalMs : this.#intervalMs)
      : Math.min(this.#maxBackoffMs, this.#intervalMs * 2 ** Math.min(this.#consecutiveFailures, 4));
  }

  /** @param {number} generation this loop's start() generation */
  async #run(generation) {
    const current = () => this.#running && generation === this.#generation;
    try {
      while (current()) {
        try {
          const startedAt = this.#clock();
          await this.tick();
          if (!current()) break;
          const elapsed = this.#clock() - startedAt;
          await this.#sleep(Math.max(0, this.#delay() - elapsed));
        } catch (err) {
          const backoffMs = Math.min(this.#maxBackoffMs, this.#intervalMs * 2);
          this.#logger.warn?.('intake.observe.loop_error', { error: err?.message, nextTickMs: backoffMs });
          if (!current()) break;
          try {
            await this.#sleep(backoffMs);
          } catch (waitErr) {
            // No working timer: stop instead of spinning. start() can restart.
            this.#logger.error?.('intake.observe.loop_stopped', { error: waitErr?.message });
            break;
          }
        }
      }
    } finally {
      if (generation === this.#generation) {
        this.#running = false;
        this.#unwatch();
      }
    }
  }
}

export default IntakeObserver;
