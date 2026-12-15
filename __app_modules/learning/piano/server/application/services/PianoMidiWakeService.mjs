/**
 * PianoMidiWakeService — wakes the yellow-room piano tablet's screen when
 * someone plays the piano, using an always-on signal that survives a dark WebView.
 *
 * Why this exists (see ops:docs/superpowers/plans/2026-07-01-piano-tablet-screen-power-sync.md,
 * "The three wake paths" → optional hardening):
 *   The in-browser screensaver's MIDI/touch wake is unreliable once the backlight
 *   is off — a backgrounded WebView gets its timers + Web MIDI throttled/suspended
 *   and touch is not delivered to it. So a manual "Turn off screen" (or an idle
 *   sleep) could strand the tablet dark.
 *
 *   The DaylightStation Android app's midi-bridge capability owns the BLE-MIDI
 *   device directly via Android MidiManager in a foreground service, so it keeps
 *   receiving note-ons regardless of display state and fans them out over the
 *   note socket on its control port as `{"type":"note.on"}`. This service is a
 *   thin always-on WS client of that fan-out: on a note-on it calls
 *   `device.setScreen(true)`, debounced so a run of notes pokes the screen at
 *   most once per `cooldownMs`.
 *
 * Coordination with PianoScreenAuthorityService: no conflict. That service only
 * force-OFFs when the piano reads OFF (no power ⇒ no MIDI ⇒ no wake here) and
 * force-ONs only on the piano power edge. While the piano is ON it leaves the
 * screen to other writers — this MIDI wake is exactly such a writer, and a
 * force-ON when the screen is already on is a harmless no-op.
 *
 * @module 3_applications/devices/services/PianoMidiWakeService
 */

const DEFAULT_COOLDOWN_MS = 8000;
/** Reads in a row that must say "no window" before it counts: a window can be mid-restart. */
const MISSING_AFTER_READS = 2;
/** How long screen pokes stop once the window is reported missing and asked back. */
const MISSING_HOLD_MS = 60_000;

export class PianoMidiWakeService {
  #prepareWake;
  #deviceService; #logger; #clock;
  #deviceId; #cooldownMs; #bridge;
  #lastWakeAt;   // ms of the last wake fired, or null (never)
  #waking;       // in-flight guard so a burst can't stack setScreen calls
  #screenOverride; // shared ScreenOverrideService; note-ons are muted while its window is 'off'
  #lastRelay;    // in-flight wake-suppress relay promise (test seam)
  #lastWake;     // in-flight wake promise (test seam)
  #missingReads = 0;        // consecutive status reads that said the kiosk window is gone
  #missingSince = null;     // ms the missing episode was reported, or null (none)
  #missingHoldUntil = 0;    // no screen pokes before this while missing

  /**
   * @param {Object} opts
   * @param {{get:Function}} opts.deviceService
   * @param {string} opts.deviceId - tablet device id (e.g. 'yellow-room-tablet')
   * @param {IPianoMidiBridge} opts.bridge - MIDI bridge transport capability
   * @param {Object} [opts.logger]
   * @param {{now:()=>number}} [opts.clock]
   * @param {number} [opts.cooldownMs] - min gap between wake pokes (debounce)
   */
  constructor({
    deviceService, deviceId, bridge,
    logger = console, clock = Date,
    cooldownMs = DEFAULT_COOLDOWN_MS,
    screenOverride = null, prepareWake = null,
  } = {}) {
    if (!deviceService || typeof deviceService.get !== 'function') {
      throw new Error('PianoMidiWakeService requires deviceService with get');
    }
    if (!deviceId) throw new Error('PianoMidiWakeService requires deviceId');
    if (!bridge || typeof bridge.start !== 'function' || typeof bridge.stop !== 'function' ||
        typeof bridge.suppressWakeUntil !== 'function') {
      throw new Error('PianoMidiWakeService requires bridge');
    }

    this.#deviceService = deviceService;
    this.#deviceId = deviceId;
    this.#bridge = bridge;
    this.#logger = logger;
    this.#clock = clock;
    this.#cooldownMs = cooldownMs;
    this.#lastWakeAt = null;
    this.#waking = false;
    this.#screenOverride = screenOverride;
    this.#prepareWake = prepareWake;
  }

  /**
   * Mute MIDI-driven screen wakes until `deadlineMs` (epoch-ms). Skips this
   * service's own screen pokes AND relays the deadline to the device's own note
   * wake, so it is muted too (the app's setting power.wakeSuppressUntilSec).
   * @param {number} deadlineMs
   */
  suppressWakeUntil(deadlineMs) {
    const minutes = Math.max(0, (deadlineMs - this.#clock.now()) / 60_000);
    this.#screenOverride?.set(this.#deviceId, 'off', minutes);
    this.#logger.info?.('piano-midi-wake.suppressed', {
      deviceId: this.#deviceId, until: deadlineMs,
    });
    this.#lastRelay = Promise.resolve(this.#bridge.suppressWakeUntil(deadlineMs));
  }

  /**
   * End a suppression early — someone deliberately woke the panel. Drops the
   * shared 'off' override (which PianoScreenAuthorityService otherwise keeps
   * enforcing, darkening the panel every reconcile tick until it expires) and
   * relays a past deadline so the device's own note wake is unmuted too.
   */
  resumeWake() {
    this.#screenOverride?.clear(this.#deviceId);
    this.#logger.info?.('piano-midi-wake.resumed', { deviceId: this.#deviceId });
    this.#lastRelay = Promise.resolve(this.#bridge.suppressWakeUntil(this.#clock.now()));
  }

  /** The device this wake belongs to; only a hold on it may mute or resume the wake. */
  get deviceId() { return this.#deviceId; }

  /** Test seam: await the in-flight wake-suppress relay. */
  _relayDone() { return this.#lastRelay ?? Promise.resolve(); }

  /** Test seam: await the in-flight wake (screen poke, status read, escalation). */
  _wakeDone() { return this.#lastWake ?? Promise.resolve(); }

  /** Test seam: exercise the note-on handler without a live WS. */
  _handleNoteOnForTest() { return this.#onNoteOn(); }

  start() {
    this.#logger.info?.('piano-midi-wake.started', {
      deviceId: this.#deviceId, cooldownMs: this.#cooldownMs,
    });
    this.#bridge.start(() => this.#onNoteOn());
  }

  stop() {
    this.#bridge.stop();
  }

  /** @private Debounced wake: at most one setScreen(true) per cooldown window. */
  async #onNoteOn() {
    if (this.#prepareWake && !await this.#prepareWake()) return;
    const now = this.#clock.now();
    if (this.#screenOverride?.get(this.#deviceId)?.state === 'off') return; // manually muted
    if (this.#lastWakeAt !== null && now - this.#lastWakeAt < this.#cooldownMs) return;
    if (this.#waking) return;
    this.#lastWakeAt = now;
    this.#waking = true;
    this.#lastWake = Promise.resolve(this.#wake()).finally(() => { this.#waking = false; });
  }

  /** @private */
  async #wake() {
    const device = this.#deviceService.get(this.#deviceId);
    if (!device) {
      this.#logger.warn?.('piano-midi-wake.no-device', { deviceId: this.#deviceId });
      return;
    }
    // The kiosk window is gone: waking the display shows nothing (its keep-screen-on
    // flag left with the window, so the display drops straight back off). Inside the
    // hold, only look whether it came back.
    if (this.#missingSince !== null && this.#clock.now() < this.#missingHoldUntil) {
      await this.#checkKiosk(device);
      if (this.#missingSince !== null) return;
    } else if (this.#missingSince !== null) {
      // The hold ran out and the window was not seen back: ask once more.
      if (await this.#checkKiosk(device) !== 'ready') { await this.#bringKioskBack(device); return; }
    }
    await this.#poke(device);
    await this.#checkKiosk(device);
  }

  /**
   * Read whether the kiosk window exists, and act on the answer: 'ready', 'missing'
   * (the app says no kiosk window) or 'unknown' (anything else, a failed read
   * included — never counted as missing).
   * @private
   */
  async #checkKiosk(device) {
    let verdict = 'unknown';
    if (typeof device.getStatus === 'function') {
      try {
        // The content adapter's normalised kioskWindow: 'present' | 'missing' | 'unknown'.
        const window = (await device.getStatus())?.kioskWindow;
        if (window === 'present') verdict = 'ready';
        else if (window === 'missing') verdict = 'missing';
      } catch { /* unknown */ }
    }
    if (verdict === 'ready') {
      if (this.#missingSince !== null) {
        this.#logger.info?.('piano-midi-wake.kiosk-recovered', {
          deviceId: this.#deviceId, missingMs: this.#clock.now() - this.#missingSince,
        });
      }
      this.#missingReads = 0;
      this.#missingSince = null;
      this.#missingHoldUntil = 0;
    } else if (verdict === 'unknown' && this.#missingSince === null) {
      // Not knowing breaks the run: missing, unknown, missing is not two in a row.
      this.#missingReads = 0;
    } else if (verdict === 'missing' && this.#missingSince === null) {
      this.#missingReads += 1;
      if (this.#missingReads >= MISSING_AFTER_READS) {
        this.#missingSince = this.#clock.now();
        this.#logger.warn?.('piano-midi-wake.kiosk-missing', { deviceId: this.#deviceId, reads: this.#missingReads });
        await this.#bringKioskBack(device);
      }
    }
    return verdict;
  }

  /** Ask the tablet to start its kiosk window again, and hold the pokes meanwhile. @private */
  async #bringKioskBack(device) {
    this.#missingHoldUntil = this.#clock.now() + MISSING_HOLD_MS;
    if (typeof device.foregroundKiosk !== 'function') return;
    try {
      const res = await device.foregroundKiosk();
      this.#logger.info?.('piano-midi-wake.kiosk-foreground', {
        deviceId: this.#deviceId, ok: res?.ok !== false, attached: res?.attached,
        relaunched: res?.relaunched, screenOn: res?.screenOn, error: res?.error,
      });
    } catch (err) {
      this.#logger.warn?.('piano-midi-wake.kiosk-foreground', {
        deviceId: this.#deviceId, ok: false, error: String(err?.message ?? err),
      });
    }
  }

  /** @private */
  async #poke(device) {
    try {
      const res = await device.setScreen(true);
      if (res?.ok === false) {
        this.#logger.warn?.('piano-midi-wake.rejected', { deviceId: this.#deviceId, error: res.error });
      } else {
        this.#logger.info?.('piano-midi-wake.woke', { deviceId: this.#deviceId });
      }
    } catch (err) {
      this.#logger.warn?.('piano-midi-wake.failed', {
        deviceId: this.#deviceId, error: String(err?.message ?? err),
      });
    }
  }
}

export default PianoMidiWakeService;
