/**
 * Punching-ball telemetry: one readable stdout line per thing that happens
 * (`docker logs`), and structured `fitness.punching_ball.*` events to the
 * app's log store through the satellite's logEvent (topic 'logging').
 *
 * The ball sleeps and drops its link a second or three after the last punch,
 * so connects and disconnects are routine: logged at info, never warn.
 *
 * Per-punch store events would be clipped by the ingest limiter (30 burst,
 * 3/min per client+event), so punches go to the store as 30 s
 * `fitness.punching_ball.punch.aggregated` windows that carry every punch's
 * fields. Stdout still gets one line per punch.
 */

export const PUNCH_WINDOW_MS = 30_000;
export const SUMMARY_INTERVAL_MS = 60_000;
const TICK_MS = 5_000;

const secs = (ms) => `${Math.round(ms / 1000)}s`;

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
    this.connectedAt = null;
    this.lastAttempt = null;
    this.lastBattery = null;
    this.window = [];
    this.windowStartedAt = null;
    this.lastSummaryAt = null;
    this.link = { punches: 0, missed: 0, rejected: 0, resets: 0 };
    this.total = { punches: 0, missed: 0, rejected: 0, connects: 0, disconnects: 0 };
  }

  _event(level, name, data = {}) {
    this.logEvent(level, `fitness.punching_ball.${name}`, { deviceId: this.deviceId, ...data });
  }

  onMonitorStarted() {
    this.log(`monitoring started (${this.address})`);
    this._event('info', 'monitor_started', { address: this.address, name: this.device?.name || null });
  }

  /** A monitor status line ({ status, ... }). */
  onStatus(message = {}) {
    switch (message.status) {
      case 'scanning':
        this.log('scanning');
        return;
      case 'found':
        this.log(`advertising: name=${message.name ?? '?'} rssi=${message.rssi ?? 'n/a'} mfr=${JSON.stringify(message.manufacturer_data || {})}`);
        this._event('info', 'advertised', {
          name: message.name ?? null, rssi: Number.isFinite(message.rssi) ? message.rssi : null,
          manufacturerData: message.manufacturer_data || null,
        });
        return;
      case 'connecting':
        this.lastAttempt = Number.isFinite(message.attempt) ? message.attempt : this.lastAttempt;
        this.log(`connecting (attempt ${message.attempt ?? '?'})`);
        return;
      case 'connected': {
        const reconnect = this.total.connects > 0;
        this.total.connects += 1;
        this.connectedAt = this.now();
        this.lastSummaryAt = this.connectedAt;
        this.link = { punches: 0, missed: 0, rejected: 0, resets: 0 };
        this.log(`${reconnect ? 'reconnected' : 'connected'} (attempt ${this.lastAttempt ?? 1})`);
        this._event('info', 'connected', { attempt: this.lastAttempt ?? 1, reconnect, address: this.address, connects: this.total.connects });
        this._startTimer();
        return;
      }
      case 'disconnected':
        this._disconnected(message.message || 'link lost');
        return;
      case 'waiting':
        this.log(`not found; next look in ${message.retry_s ?? '?'}s`);
        this._event('info', 'reconnect_scheduled', { retryS: message.retry_s ?? null, reason: 'not_found' });
        return;
      case 'error':
        if (this.connectedAt != null) this._disconnected(message.message || 'error');
        this.log(`error: ${message.message || '?'}; next look in ${message.retry_s ?? '?'}s`);
        this._event('info', 'reconnect_scheduled', { retryS: message.retry_s ?? null, reason: 'error', error: message.message || null });
        return;
      default:
    }
  }

  _disconnected(reason) {
    if (this.connectedAt == null) return;
    const durationMs = this.now() - this.connectedAt;
    this.total.disconnects += 1;
    this._flushWindow();
    this._summary(true);
    this.log(`disconnected after ${secs(durationMs)} (${reason}); ${this.link.punches} punches on this link`);
    this._event('info', 'disconnected', { reason, durationMs, punches: this.link.punches, missed: this.link.missed, rejected: this.link.rejected });
    this.connectedAt = null;
    this._stopTimer();
  }

  /** A decoder result (punch / duplicate / reject). */
  onResult(result) {
    if (!result) return;
    if (result.kind === 'reject') {
      this.link.rejected += 1;
      this.total.rejected += 1;
      this.log(`bad frame (${result.reason}) ${result.rawHex}`);
      this._event('warn', 'frame_rejected', { reason: result.reason, rawHex: result.rawHex, length: result.length ?? null });
      return;
    }
    if (result.kind === 'duplicate') {
      this.log(`repeated frame counter=${result.hitCounter} ${result.rawHex}`);
      return;
    }
    if (result.kind !== 'punch') return;
    this.link.punches += 1;
    this.total.punches += 1;
    const gap = result.intervalMs == null ? '-' : `${result.intervalMs}ms`;
    this.log(`punch force=${result.force} counter=${result.hitCounter} gap=${gap} ${result.checksumOk ? 'ok' : 'BAD'}`);
    if (result.unseen > 0) {
      this.link.missed += result.unseen;
      this.total.missed += result.unseen;
      this.log(`counter jumped ${result.previousCounter} -> ${result.hitCounter}: missed ${result.unseen}`);
      this._event('info', 'counter_gap', { missed: result.unseen, from: result.previousCounter, to: result.hitCounter });
    }
    if (result.counterReset) {
      this.link.resets += 1;
      this.log(`counter reset ${result.previousCounter} -> ${result.hitCounter} (ball restarted its count)`);
      this._event('info', 'counter_reset', { from: result.previousCounter, to: result.hitCounter });
    }
    if (this.lastBattery != null && result.batteryRaw !== this.lastBattery) {
      this.log(`battery ${this.lastBattery} -> ${result.batteryRaw}`);
      this._event('info', 'battery_changed', { from: this.lastBattery, to: result.batteryRaw });
    }
    this.lastBattery = result.batteryRaw;
    if (!this.window.length) this.windowStartedAt = this.now();
    this.window.push({
      force: result.force, counter: result.hitCounter, gapMs: result.intervalMs, missed: result.unseen,
      battery: result.battery ?? result.batteryRaw, ok: result.checksumOk, at: result.receivedAt,
    });
  }

  /** Periodic work (every 5 s from the timer; tests call it directly). */
  tick() {
    const now = this.now();
    if (this.window.length && now - this.windowStartedAt >= PUNCH_WINDOW_MS) this._flushWindow();
    if (this.connectedAt != null && now - this.lastSummaryAt >= SUMMARY_INTERVAL_MS) this._summary(false);
  }

  _flushWindow() {
    if (!this.window.length) return;
    const punches = this.window;
    this.window = [];
    this._event('info', 'punch.aggregated', {
      count: punches.length, windowMs: this.now() - this.windowStartedAt,
      peakForce: Math.max(...punches.map((p) => p.force)), punches,
    });
  }

  _summary(final) {
    if (this.connectedAt == null) return;
    const now = this.now();
    this.lastSummaryAt = now;
    const uptimeMs = now - this.connectedAt;
    const data = { final, uptimeMs, punches: this.link.punches, missed: this.link.missed, rejected: this.link.rejected,
      resets: this.link.resets, battery: this.lastBattery, totals: { ...this.total } };
    if (!final) this.log(`summary: ${data.punches} punches, ${data.missed} missed, ${data.rejected} bad frames, up ${secs(uptimeMs)}`);
    this._event('info', 'summary', data);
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

  /** Monitor process ended. */
  stop(reason = 'monitor stopped') {
    this._disconnected(reason);
    this._flushWindow();
    this._stopTimer();
  }
}

export default PunchingBallTelemetry;
