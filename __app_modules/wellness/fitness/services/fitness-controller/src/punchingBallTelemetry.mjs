/**
 * Punching-ball telemetry: one readable stdout line per thing that happens
 * (`journalctl -u dayside-sensor-bridge`), and structured `fitness.punching_ball.*` events to the
 * app's log store through the satellite's logEvent (topic 'logging').
 *
 * The ball sleeps and drops its link a second or three after the last punch,
 * so a link closing is routine. The store sees *episodes*, not links:
 * `connected` when the ball comes back after being away, `disconnected` plus a
 * final `summary` once it has stayed away SUMMARY_INTERVAL_MS (or the monitor
 * stops). Links and punches go to the store as 30 s
 * `fitness.punching_ball.punch.aggregated` windows on their own clock, which
 * carry every punch's fields and the window's link counts. That keeps sporadic
 * punching at about 2 store events a minute, under the ingest limiter
 * (30 burst, 3/min per client+event). Stdout keeps one line per punch and per link.
 */

export const PUNCH_WINDOW_MS = 30_000;
export const SUMMARY_INTERVAL_MS = 60_000;
export const STILL_ABSENT_INTERVAL_MS = 10 * 60_000;
const TICK_MS = 5_000;

const secs = (ms) => `${Math.round(ms / 1000)}s`;
const emptyWindow = () => ({ punches: [], attempts: [], connects: 0, disconnects: 0, linkMs: 0, startedAt: null });

export class PunchingBallTelemetry {
  constructor(device, { log = console.log, logEvent = null, now = () => Date.now(), timers = true } = {}) {
    this.device = device;
    this.deviceId = String(device?.key || device?.name || 'punching_ball');
    this.address = device?.address || null;
    this.log = (line) => log(`[ball ${this.deviceId}] ${line}`);
    this.logEvent = typeof logEvent === 'function' ? logEvent : () => {};
    this.now = now;
    this.timersEnabled = timers;
    this.timer = null;

    this.connected = false;
    this.linkStartedAt = null;
    this.linkPunches = 0;
    this.lastAttempt = null;
    this.lastBattery = null;
    this.lastAdvert = null;
    this.lastRssi = null;
    this.attempt = null;

    // Episode: from the ball coming back to it staying away 60 s.
    this.present = false;
    this.episode = null;
    this.lastDisconnectAt = null;
    this.lastReason = null;
    this.lastSummaryAt = null;
    this.lastWindowAt = null;

    // Absence: backoff growth, then a reminder every 10 min.
    this.absence = null;

    this.failures = null;
    this.window = emptyWindow();
    this.total = { punches: 0, missed: 0, rejected: 0, connects: 0, disconnects: 0 };
  }

  _event(level, name, data = {}) {
    this.logEvent(level, `fitness.punching_ball.${name}`, { deviceId: this.deviceId, ...data });
  }

  onMonitorStarted() {
    this.log(`monitoring started (${this.address})`);
    this._event('info', 'monitor_started', { address: this.address, name: this.device?.name || null });
    this._startTimer();
  }

  /** Punches waiting in the open window (not yet sent to the store). */
  pendingPunches() {
    return this.window.punches.length;
  }

  _windowOpen() {
    if (this.window.startedAt == null) this.window.startedAt = this.now();
  }

  /** A monitor status line ({ status, ... }). */
  onStatus(message = {}) {
    switch (message.status) {
      case 'scanning':
        this.log('scanning');
        return;
      case 'found': {
        const advert = {
          name: message.name ?? null, rssi: Number.isFinite(message.rssi) ? message.rssi : null,
          manufacturerData: message.manufacturer_data || null,
        };
        this.lastRssi = advert.rssi;
        const key = JSON.stringify([advert.name, advert.manufacturerData]);
        this.log(`advertising: name=${advert.name ?? '?'} rssi=${advert.rssi ?? 'n/a'} mfr=${JSON.stringify(advert.manufacturerData || {})}`);
        if (key !== this.lastAdvert) this._event('info', 'advertised', advert);
        this.lastAdvert = key;
        return;
      }
      case 'connecting':
        this.lastAttempt = Number.isFinite(message.attempt) ? message.attempt : this.lastAttempt;
        this.attempt = { startedAt: this.now(), rssi: this.lastRssi, setupMs: null };
        this.log(`connecting (attempt ${message.attempt ?? '?'})`);
        return;
      case 'connected':
        this._connected();
        return;
      case 'disconnected':
        this._endAttempt('disconnected', message);
        this._linkClosed(message.message || 'link lost');
        return;
      case 'waiting':
        this._miss(message, 'not_found');
        return;
      case 'fatal':
      case 'error':
        if (message.phase) {
          this._endAttempt(message.phase, message);
          this._linkClosed(message.phase);
          this._failure(message);
          return;
        }
        this._endAttempt('error', message);
        this._linkClosed(message.message || 'error');
        this._miss(message, 'error');
        return;
      default:
    }
  }

  /**
   * One record per link attempt, sent with the 30 s window: the ball's signal
   * when found, how long setup took, how long the link held, the hits heard on
   * it, and how it ended. `code` is the adapter's disconnect reason (see
   * hci_disconnects.py), null when unknown.
   */
  _endAttempt(end, message = {}) {
    const a = this.attempt;
    if (!a) return;
    this.attempt = null;
    const upMs = a.setupMs == null ? 0 : (message.link_ms ?? this.now() - this.linkStartedAt);
    const code = Number.isInteger(message.reason_code) ? message.reason_code : null;
    this._windowOpen();
    this.window.attempts.push({
      at: new Date(a.startedAt).toISOString(), rssi: a.rssi, setupMs: a.setupMs, upMs,
      punches: a.setupMs == null ? 0 : this.linkPunches, end, code,
    });
    const why = code == null ? '' : ` reason=0x${code.toString(16).padStart(2, '0')}`;
    this.log(`link attempt: rssi=${a.rssi ?? 'n/a'} up=${upMs}ms end=${end}${why}`);
  }

  // A successful connect does not prove notification setup worked. Keep this
  // counter separate from advertising misses and short-lived link episodes.
  _failure({ phase, consecutive, retry_s: retryS, status }) {
    const now = this.now();
    if (!this.failures) {
      this.failures = { since: now, reportedAt: now, count: 0, pending: 0, phase };
      if (status !== 'fatal') {
        this.log(`${phase} error, retry in ${retryS}s`);
        this._event('warn', 'scan_error', { phase, consecutive, retryS });
        this._event('info', 'reconnect_scheduled', { phase, reason: 'error', retryS });
      }
    }
    const f = this.failures;
    f.phase = phase;
    f.count++;
    f.pending++;
    this._reportFailures(now);
  }

  _reportFailures(now) {
    const f = this.failures;
    if (!f?.pending || now - f.reportedAt < SUMMARY_INTERVAL_MS) return;
    this._event('warn', 'retry_summary', { phase: f.phase, count: f.pending, total: f.count });
    f.pending = 0;
    f.reportedAt = now;
  }

  onHealthyLink() {
    const f = this.failures;
    if (!f) return;
    this._event('info', 'recovered', { phase: f.phase, count: f.count, durationMs: this.now() - f.since });
    this.failures = null;
  }

  _connected() {
    const now = this.now();
    const reconnect = this.total.connects > 0;
    this.total.connects += 1;
    this.connected = true;
    this.linkStartedAt = now;
    this.linkPunches = 0;
    if (this.attempt) this.attempt.setupMs = now - this.attempt.startedAt;
    this.absence = null;
    this._windowOpen();
    this.window.connects += 1;
    this.log(`${reconnect ? 'reconnected' : 'connected'} (attempt ${this.lastAttempt ?? 1})`);
    if (!this.present) {
      this.present = true;
      this.lastSummaryAt = now;
      this.episode = { startedAt: now, links: 0, linkMs: 0, punches: 0, missed: 0, rejected: 0, resets: 0 };
      this._event('info', 'connected', { attempt: this.lastAttempt ?? 1, reconnect, address: this.address, connects: this.total.connects });
    }
    this.episode.links += 1;
    this._startTimer();
  }

  _linkClosed(reason) {
    if (!this.connected) return;
    const now = this.now();
    const durationMs = now - this.linkStartedAt;
    this.connected = false;
    this.total.disconnects += 1;
    this.lastDisconnectAt = now;
    this.lastReason = reason;
    this.episode.linkMs += durationMs;
    this._windowOpen();
    this.window.disconnects += 1;
    this.window.linkMs += now - Math.max(this.linkStartedAt, this.window.startedAt);
    this.log(`link closed after ${secs(durationMs)} (${reason}); ${this.linkPunches} punches on this link`);
  }

  _miss(message, reason) {
    const now = this.now();
    const retryS = message.retry_s ?? null;
    if (!this.absence) this.absence = { since: now, misses: 0, lastRetryS: null, reportedAt: now, lastError: null };
    const a = this.absence;
    a.misses += 1;
    // A new kind of error is always worth a line: repeats of a miss are
    // quiet, which once hid ten minutes of failed scans.
    let lineWritten = false;
    if (reason === 'error' && message.message !== a.lastError) {
      a.lastError = message.message ?? null;
      this.log(`error: ${message.message || '?'}; next look in ${retryS ?? '?'}s`);
      this._event('warn', 'scan_error', { retryS, error: message.message || null });
      a.reportedAt = now;
      lineWritten = true;
    }
    if (!a.reported || (retryS != null && (a.lastRetryS == null || retryS > a.lastRetryS))) {
      a.reported = true;
      a.lastRetryS = retryS;
      a.reportedAt = now;
      const what = reason === 'error' ? `error: ${message.message || '?'}` : 'not found';
      const next = message.continuous ? 'still scanning' : `next look in ${retryS ?? '?'}s`;
      if (!lineWritten) this.log(`${what}; ${next}`);
      this._event('info', 'reconnect_scheduled', { retryS, reason, ...(reason === 'error' ? { error: message.message || null } : {}) });
      return;
    }
    if (now - a.reportedAt >= STILL_ABSENT_INTERVAL_MS) {
      a.reportedAt = now;
      const absentForMs = now - a.since;
      this.log(`still absent after ${Math.round(absentForMs / 60_000)} min (${a.misses} looks${message.continuous ? ', scanning continuously' : `, every ~${retryS}s`})`);
      this._event('info', 'still_absent', { absentForMs, misses: a.misses, retryS });
    }
  }

  /** A decoder result (punch / duplicate / reject). */
  onResult(result) {
    if (!result) return;
    const ep = this.episode;
    if (result.kind === 'reject') {
      this.total.rejected += 1;
      if (ep) ep.rejected += 1;
      this.log(`bad frame (${result.reason}) ${result.rawHex}`);
      this._event('warn', 'frame_rejected', { reason: result.reason, rawHex: result.rawHex, length: result.length ?? null });
      return;
    }
    if (result.kind === 'duplicate') {
      this.log(`repeated frame counter=${result.hitCounter} ${result.rawHex}`);
      return;
    }
    if (result.kind !== 'punch') return;
    this.total.punches += 1;
    this.linkPunches += 1;
    if (ep) ep.punches += 1;
    const gap = result.intervalMs == null ? '-' : `${result.intervalMs}ms`;
    this.log(`punch force=${result.force} counter=${result.hitCounter} gap=${gap} ${result.checksumOk ? 'ok' : 'BAD'}`);
    if (result.counterReset) {
      if (ep) ep.resets += 1;
      this.log(`counter reset ${result.previousCounter} -> ${result.hitCounter} (ball restarted its count)`);
      this._event('info', 'counter_reset', { from: result.previousCounter, to: result.hitCounter });
    } else if (result.unseen > 0) {
      this.log(`counter jumped ${result.previousCounter} -> ${result.hitCounter}: missed ${result.unseen}`);
      this._event('info', 'counter_gap', { missed: result.unseen, from: result.previousCounter, to: result.hitCounter });
    }
    if (result.unseen > 0) {
      this.total.missed += result.unseen;
      if (ep) ep.missed += result.unseen;
    }
    if (this.lastBattery != null && result.batteryRaw !== this.lastBattery) {
      this.log(`battery ${this.lastBattery} -> ${result.batteryRaw}`);
      this._event('info', 'battery_changed', { from: this.lastBattery, to: result.batteryRaw });
    }
    this.lastBattery = result.batteryRaw;
    this._windowOpen();
    this.window.punches.push({
      force: result.force, counter: result.hitCounter, gapMs: result.intervalMs, missed: result.unseen,
      battery: result.battery ?? result.batteryRaw, ok: result.checksumOk, at: result.receivedAt,
    });
  }

  /** Periodic work (every 5 s from the timer; tests call it directly). */
  tick() {
    const now = this.now();
    this._reportFailures(now);
    if (this.window.startedAt != null && now - this.window.startedAt >= PUNCH_WINDOW_MS) this._flushWindow();
    if (!this.present) return;
    if (!this.connected && this.lastDisconnectAt != null && now - this.lastDisconnectAt >= SUMMARY_INTERVAL_MS) {
      this._endEpisode();
      return;
    }
    // Windows already carry the numbers while the ball is busy; a summary
    // goes out only after 60 s with neither.
    if (now - Math.max(this.lastSummaryAt, this.lastWindowAt ?? 0) >= SUMMARY_INTERVAL_MS) this._summary(false);
  }

  _flushWindow() {
    const w = this.window;
    if (w.startedAt == null) return;
    const now = this.now();
    if (this.connected) w.linkMs += now - Math.max(this.linkStartedAt, w.startedAt);
    this.window = emptyWindow();
    if (!w.punches.length && !w.connects && !w.disconnects && !w.attempts.length) return;
    this.lastWindowAt = now;
    this._event('info', 'punch.aggregated', {
      count: w.punches.length, windowMs: now - w.startedAt,
      peakForce: w.punches.length ? Math.max(...w.punches.map((p) => p.force)) : null,
      links: { connects: w.connects, disconnects: w.disconnects, linkMs: w.linkMs },
      punches: w.punches,
      attempts: w.attempts,
    });
  }

  _summary(final) {
    const ep = this.episode;
    if (!ep) return;
    const now = this.now();
    const uptimeMs = now - ep.startedAt;
    const data = { final, uptimeMs, links: ep.links, linkMs: ep.linkMs + (this.connected ? now - this.linkStartedAt : 0),
      punches: ep.punches, missed: ep.missed, rejected: ep.rejected, resets: ep.resets,
      battery: this.lastBattery, totals: { ...this.total } };
    this.lastSummaryAt = now;
    this.log(`summary${final ? ' (final)' : ''}: ${data.punches} punches, ${data.missed} missed, ${data.rejected} bad frames, up ${secs(uptimeMs)}, ${data.links} links`);
    this._event('info', 'summary', data);
  }

  _endEpisode(reason = null) {
    const ep = this.episode;
    if (!ep) return;
    const end = this.connected ? this.now() : this.lastDisconnectAt;
    this._flushWindow();
    this._event('info', 'disconnected', {
      reason: reason || this.lastReason, durationMs: end - ep.startedAt,
      links: ep.links, linkMs: ep.linkMs, punches: ep.punches, missed: ep.missed, rejected: ep.rejected,
    });
    this.log(`away ${secs(this.now() - (this.lastDisconnectAt ?? this.now()))}: episode closed after ${ep.links} links, ${ep.punches} punches`);
    this._summary(true);
    this.present = false;
    this.episode = null;
  }

  _startTimer() {
    if (!this.timersEnabled || this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  _stopTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Monitor process ended: close the link and the episode, send what is pending. */
  stop(reason = 'monitor stopped') {
    this._endAttempt('monitor_exit');
    this._linkClosed(reason);
    if (this.present) this._endEpisode(reason);
    else this._flushWindow();
    this._stopTimer();
  }
}

export default PunchingBallTelemetry;
