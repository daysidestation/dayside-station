/**
 * PianoBridgeSupervisorService — keeps the piano tablet's MIDI bridge (the
 * DaysideStation Android app's midi-bridge capability) alive from OUTSIDE the
 * tablet, and makes sure a person hears about it when it cannot.
 *
 * Why this exists (2026-09-30): the bridge process on the yellow-room tablet died
 * on 2026-09-27 and stayed dead for two days. The kiosk showed "Piano connection
 * lost", the backend's MIDI-wake client logged 7,950 reconnect warnings, and
 * nothing acted on any of it. Everything that could restart the bridge lived on
 * the tablet itself: START_STICKY, the boot receiver, the APK's own watchdog.
 * None of those survive the app being force-stopped, which also blocks the boot
 * broadcast, so even a reboot did not bring it back.
 *
 * Every `intervalMs` this service reads the bridge's health over the LAN:
 *
 * - **Down** (control plane unreachable for `downConfirmChecks` checks in a row):
 *   restart the app's payload through its lifeline, backing off between attempts.
 *   If it is still down `alertAfterMs` after it went down, push once.
 * - **One-way** (bridge up, piano powered, no echo): with `link` recovery, climb the
 *   PianoLinkRecoveryPolicy ladder (tablet Bluetooth cycle, adapter reset, instrument
 *   power cycle), then push once if it is still one-way. Without it, push once after
 *   `oneWayAlertAfterMs`.
 * - **Speaker** (bridge up, piano on, A2DP speaker disconnected): climb the
 *   PianoSpeakerRecoveryPolicy ladder — A2DP reconnect, tablet Bluetooth off/on,
 *   plug power-cycle — silently, then push once and flag the kiosk banner.
 * - **Leases**: before a rung, a ladder takes the tablet's repair lease (`backend-link` or
 *   `backend-speaker`) and passes it on the tablet calls the rung makes. A busy lease defers
 *   the rung without counting it; a person's repair backs both ladders off for 2 minutes
 *   after its lease ends. The one exception: a silent piano (the doctor's `piano-silent`
 *   verdict) still gets its power cycle, which the tablet cannot do itself. A tablet with no lease endpoint is acted on as before.
 * - **Recovered**: log it and, if a person was told about the problem, replace
 *   that card with a quiet "back" card.
 *
 * @module 3_applications/devices/services/PianoBridgeSupervisorService
 */

import {
  initialSpeakerEpisode, decideSpeaker, forceGiveUp, speakerPublicState, openSpeakerRepair,
} from './PianoSpeakerRecoveryPolicy.mjs';
import { initialLinkEpisode, decideLink, linkPublicState } from './PianoLinkRecoveryPolicy.mjs';

/** After restoring the link's settings, how long the reconnect gets before it is judged. */
const CONFIG_RESTORE_CHECK_MS = 45_000;

export const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_DOWN_CONFIRM_CHECKS = 2;
const DEFAULT_ALERT_AFTER_MS = 5 * 60_000;
const DEFAULT_ONE_WAY_ALERT_AFTER_MS = 10 * 60_000;
const DEFAULT_RELAUNCH_BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 30 * 60_000];
const HEARTBEAT_EVERY_TICKS = 20;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WEEKLY_WEEKDAY = 'Sun';
const WEEKLY_HOUR = 18;
const DEFAULT_LOG_MODULE = 'piano-bridge-supervisor';
const READY_CONFIRM_MS = 10 * 60_000;

/** The tablet's repair lease owners this supervisor takes (one per ladder). */
const LEASE_OWNER = Object.freeze({ link: 'backend-link', speaker: 'backend-speaker' });
/** After a person's repair lease ends, the ladders stay quiet this long. */
const PERSON_BACKOFF_MS = 2 * 60_000;
/** The tablet doctor's verdict for a piano that takes writes on USB and sends nothing back. */
const PIANO_SILENT = 'piano-silent';
/** The doctor's verdict for a tablet whose Bluetooth thread hangs: only a tablet restart helps. */
const TABLET_STUCK = 'tablet-stuck';
/**
 * The tablet doctor's verdict while a failure is unconfirmed: the piano has just come back and
 * is still booting, or one probe failed and a second check will confirm it. Not a reading to act on.
 */
const DOCTOR_CHECKING = 'checking';
/** A rung's own calls beyond its settle/off wait: radio-on settle, reconnects, request time. */
const RUNG_OVERHEAD_MS = 20_000;

/**
 * How long the power drill keeps the piano's plug off. The tablet doctor reads the MIDI
 * adapter once a minute while all is well, so the piano must stay off longer than that for
 * the doctor to see it gone, and then see it come back.
 */
export const POWER_DRILL_OFF_MS = 90_000;

/** How long a rung holds the tablet's lease: its duration plus the window it is judged in. */
export function rungLeaseTtlMs(step) {
  return (step.settleMs ?? 0) + (step.offMs ?? 0) + RUNG_OVERHEAD_MS + step.checkAfterMs;
}

export class PianoBridgeSupervisorService {
  #probe; #relaunch; #readPianoPower; #notify; #compose;
  #scheduler; #clock; #logger;
  #deviceId; #location; #timezone;
  #afterReachable;
  // The tablet's repair lease: taken before a rung, released after its check window.
  #lease = null;
  #held = null;            // { ladder, owner, checkAt, expiresAt, inflight, pendingRelease }
  #personActive = false;   // a doctor-person lease was visible at the last look
  #personSeenAt = null;    // last time a doctor-person lease was seen or took ours
  #backoffLogged = { link: false, speaker: false };
  #unauthorized = false;   // the bridge answered 401: a credential fault, not an outage
  #intervalMs; #downConfirmChecks; #alertAfterMs; #oneWayAlertAfterMs; #relaunchBackoffMs;
  #timer = null;
  #ticking = false;
  #ticks = 0;
  // down episode
  #failedChecks = 0;
  #downSince = null;
  #relaunches = 0;
  #nextRelaunchAt = 0;
  #alertedDown = false;
  // one-way episode
  #oneWaySince = null;
  #alertedOneWay = false;
  // link recovery (one-way ladder)
  #link = null;
  #linkEpisode = initialLinkEpisode();
  #linkRan = null; // the rung that ran and has not been judged: { rung, action, accepted, error, at }
  // The speaker and link ladders share the tablet's Bluetooth radio and the piano's
  // plug: one ladder's action breaks what the other is judging (2026-12-09: a speaker
  // radio cycle undid a link repair 12 s after it worked). While one holds, the
  // other does not act or judge.
  #hold = null; // { owner: 'speaker'|'link', action, until }
  #drill = null; // { drillId } while a power drill's plug cycle runs
  // speaker episode
  #speaker = null;
  #speakerEpisode = initialSpeakerEpisode();
  #speakerAnnounced = false;  // first tick publishes, clearing a banner from before a restart
  #speakerAlert = null;       // {kind, fields} still owed to a person
  #speakerAlertTried = false;
  #speakerTold = false;       // a push actually went out (not merely attempted)
  #speakerSteps = [];         // the rungs of the current ladder run, for the panel
  #speakerLastResult = null;  // how the last episode ended
  #speakerStarting = false;   // a person's repair request is between its checks and its first rung
  // readiness: can the ladder actually work if the speaker drops?
  #readyNextAt = 0;
  #readyAlertedAt = null;
  #readySuspected = false;    // one sighting is a suspicion; two in a row is a problem
  #readyNotifyLessAt = null;  // with no push target, say so once a day
  #logModule = DEFAULT_LOG_MODULE;
  // weekly summary (state lives in the log store, so a deploy cannot repeat or lose it)
  #weeklyNextAt = 0;
  #weeklyDoneDate = null;

  /**
   * @param {Object} opts
   * @param {import('../ports/IPianoBridgeHealthProbe.mjs').IPianoBridgeHealthProbe} opts.probe
   * @param {() => Promise<{ok:boolean, error?:string}>} opts.relaunch - restart the app's payload
   * @param {() => Promise<'on'|'off'|'unknown'>} [opts.readPianoPower]
   * @param {(push:{title:string,message:string,data:Object}) => Promise<void>} [opts.notify]
   * @param {(event:Object) => Object|null} opts.compose - push text composer
   * @param {{every:Function}} opts.scheduler
   * @param {string} opts.deviceId
   * @param {string} [opts.location]
   * @param {string} [opts.timezone]
   * @param {(health:Object) => Promise<void>} [opts.afterReachable] - runs after each reachable check
   * @param {{take:Function, release:Function, read:Function}|null} [opts.lease] - the tablet's repair lease
   */
  constructor({
    probe, relaunch, readPianoPower = null, notify = null, compose,
    scheduler, clock = Date, logger = console,
    deviceId, location = null, timezone = null,
    intervalMs = DEFAULT_INTERVAL_MS,
    downConfirmChecks = DEFAULT_DOWN_CONFIRM_CHECKS,
    alertAfterMs = DEFAULT_ALERT_AFTER_MS,
    oneWayAlertAfterMs = DEFAULT_ONE_WAY_ALERT_AFTER_MS,
    relaunchBackoffMs = DEFAULT_RELAUNCH_BACKOFF_MS,
    speaker = null,
    link = null,
    logModule = DEFAULT_LOG_MODULE,
    afterReachable = null,
    lease = null,
  } = {}) {
    if (typeof probe?.readHealth !== 'function') throw new Error('PianoBridgeSupervisorService requires probe');
    if (typeof relaunch !== 'function') throw new Error('PianoBridgeSupervisorService requires relaunch');
    if (typeof compose !== 'function') throw new Error('PianoBridgeSupervisorService requires compose');
    if (typeof scheduler?.every !== 'function') throw new Error('PianoBridgeSupervisorService requires scheduler');
    if (!deviceId) throw new Error('PianoBridgeSupervisorService requires deviceId');
    this.#probe = probe;
    this.#relaunch = relaunch;
    this.#readPianoPower = readPianoPower;
    this.#notify = notify;
    this.#compose = compose;
    this.#scheduler = scheduler;
    this.#clock = clock;
    this.#logger = logger;
    this.#deviceId = deviceId;
    this.#location = location;
    this.#timezone = timezone;
    this.#intervalMs = intervalMs;
    this.#downConfirmChecks = Math.max(1, downConfirmChecks);
    this.#alertAfterMs = alertAfterMs;
    this.#oneWayAlertAfterMs = oneWayAlertAfterMs;
    this.#relaunchBackoffMs = relaunchBackoffMs.length ? relaunchBackoffMs : DEFAULT_RELAUNCH_BACKOFF_MS;
    this.#speaker = speaker;
    this.#link = link;
    this.#logModule = logModule;
    this.#afterReachable = typeof afterReachable === 'function' ? afterReachable : null;
    this.#lease = typeof lease?.take === 'function' ? lease : null;
  }

  start() {
    if (this.#timer) return;
    this.#timer = this.#scheduler.every(this.#intervalMs, () => {
      this.tick().catch((err) => this.#logger.error?.('piano-bridge.supervisor.tick-uncaught', {
        deviceId: this.#deviceId, error: String(err?.message ?? err),
      }));
    });
    this.#logger.info?.('piano-bridge.supervisor.started', {
      deviceId: this.#deviceId,
      intervalMs: this.#intervalMs,
      alertAfterMs: this.#alertAfterMs,
      oneWayAlertAfterMs: this.#oneWayAlertAfterMs,
      canNotify: !!this.#notify,
      speakerRecovery: !!this.#speaker,
      linkRecovery: this.#link ? this.#link.adapter.describe() : null,
    });
  }

  stop() {
    this.#timer?.();
    this.#timer = null;
  }

  /** One check. Public so tests (and a future admin "check now") can drive it. */
  async tick() {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const health = await this.#probe.readHealth();
      this.#ticks += 1;
      if (health?.unauthorized) {
        this.#onUnauthorized();
      } else if (health?.reachable) {
        if (this.#unauthorized) {
          this.#unauthorized = false;
          this.#logger.info?.('piano-bridge.supervisor.authorized', { deviceId: this.#deviceId });
        }
        await this.#refreshLease(this.#clock.now());
        await this.#onReachable(health);
        // Work that needs the device up, such as re-syncing the note-wake hold. Its
        // failure is its own; it never stops a tick.
        if (this.#afterReachable) {
          try { await this.#afterReachable(health); } catch (err) {
            this.#logger.warn?.('piano-bridge.supervisor.after-reachable-failed', { deviceId: this.#deviceId, error: String(err?.message ?? err) });
          }
        }
      } else await this.#onUnreachable(health);
      if (this.#speaker) {
        await this.#checkSpeaker(health);
        await this.#checkReadiness();
        await this.#checkWeekly();
      }
    } finally {
      this.#ticking = false;
    }
  }

  // ── refused ─────────────────────────────────────────────────────────────

  /**
   * The bridge answered, and refused the credential. A relaunch would be refused the
   * same way and the bridge is not down, so neither runs; probing goes on, and the
   * first probe that succeeds clears this. Logged once per episode, with no credential.
   */
  #onUnauthorized() {
    this.#failedChecks = 0;
    if (this.#unauthorized) return;
    this.#unauthorized = true;
    this.#logger.warn?.('piano-bridge.supervisor.unauthorized', {
      deviceId: this.#deviceId,
      hint: 'the bridge refused the configured credential; check its entry in the household auth file',
    });
  }

  // ── down ────────────────────────────────────────────────────────────────

  async #onUnreachable(health) {
    const now = this.#clock.now();
    this.#failedChecks += 1;
    if (this.#failedChecks < this.#downConfirmChecks) {
      this.#logger.warn?.('piano-bridge.supervisor.check-failed', {
        deviceId: this.#deviceId, failedChecks: this.#failedChecks, error: health?.error ?? null,
      });
      return;
    }
    if (this.#downSince === null) {
      // The first failed check is when it went quiet, not the confirming one.
      this.#downSince = now - (this.#failedChecks - 1) * this.#intervalMs;
      this.#logger.error?.('piano-bridge.supervisor.down', {
        deviceId: this.#deviceId, error: health?.error ?? null,
        since: new Date(this.#downSince).toISOString(),
      });
    }

    if (now >= this.#nextRelaunchAt) {
      const attempt = this.#relaunches + 1;
      let result;
      try {
        result = await this.#relaunch();
      } catch (err) {
        result = { ok: false, error: String(err?.message ?? err) };
      }
      this.#relaunches = attempt;
      const waitMs = this.#relaunchBackoffMs[Math.min(attempt - 1, this.#relaunchBackoffMs.length - 1)];
      this.#nextRelaunchAt = now + waitMs;
      this.#logger.warn?.('piano-bridge.supervisor.relaunch', {
        deviceId: this.#deviceId, attempt, ok: !!result?.ok, error: result?.error ?? null, nextInMs: waitMs,
      });
    }

    if (!this.#alertedDown && now - this.#downSince >= this.#alertAfterMs) {
      this.#alertedDown = await this.#push('down', { since: new Date(this.#downSince).toISOString() });
    }
  }

  // ── up / one-way ────────────────────────────────────────────────────────

  async #onReachable(health) {
    const now = this.#clock.now();
    this.#failedChecks = 0;
    if (this.#downSince !== null) {
      const downMs = now - this.#downSince;
      this.#logger.info?.('piano-bridge.supervisor.recovered', {
        deviceId: this.#deviceId, downMs, relaunches: this.#relaunches, alerted: this.#alertedDown,
      });
      if (this.#alertedDown) await this.#push('recovered', { downMs });
      this.#downSince = null;
      this.#relaunches = 0;
      this.#nextRelaunchAt = 0;
      this.#alertedDown = false;
    }

    await this.#checkOneWay(health, now);

    if (this.#ticks % HEARTBEAT_EVERY_TICKS === 0) {
      const healthy = health.ble === 'CONNECTED' && health.outVerified === true;
      this.#logger.info?.(healthy ? 'piano-bridge.supervisor.healthy' : 'piano-bridge.supervisor.reachable', {
        deviceId: this.#deviceId, ble: health.ble, outVerified: health.outVerified,
      });
    }
  }

  async #checkOneWay(health, now) {
    if (this.#link) { await this.#checkLink(health, now); return; }
    if (health.outVerified !== false) {
      if (health.outVerified === true && (this.#oneWaySince !== null || this.#alertedOneWay)) {
        const downMs = this.#oneWaySince === null ? null : now - this.#oneWaySince;
        this.#logger.info?.('piano-bridge.supervisor.one-way-cleared', {
          deviceId: this.#deviceId, downMs, alerted: this.#alertedOneWay,
        });
        if (this.#alertedOneWay) await this.#push('recovered', { downMs });
        this.#oneWaySince = null;
        this.#alertedOneWay = false;
      }
      return;
    }
    // An unanswered echo only means something while the piano is on. A piano
    // that is off never echoes; that is the normal state every night.
    const power = await this.#pianoPower();
    if (power !== 'on') {
      this.#oneWaySince = null;
      return;
    }
    if (this.#oneWaySince === null) {
      this.#oneWaySince = now;
      this.#logger.warn?.('piano-bridge.supervisor.one-way-suspected', { deviceId: this.#deviceId, ble: health.ble });
      return;
    }
    if (!this.#alertedOneWay && now - this.#oneWaySince >= this.#oneWayAlertAfterMs) {
      this.#logger.error?.('piano-bridge.supervisor.one-way', {
        reason: 'keys-reach-the-bridge-not-the-screen',
        deviceId: this.#deviceId, ble: health.ble, forMs: now - this.#oneWaySince,
      });
      this.#alertedOneWay = await this.#push('one-way', { since: new Date(this.#oneWaySince).toISOString() });
    }
  }

  // ── link recovery ───────────────────────────────────────────────────────

  async #checkLink(health, now) {
    await this.#releaseWhenWindowEnds('link', now);
    // A silent piano is the exception to a person's back-off: only the plug cures it and the
    // tablet cannot cut it. The policy lets nothing but that rung through for it.
    let seen = null;
    if (this.#personBackoffActive(now)) {
      if (!this.#personActive) seen = await this.#link.actions.activity();
      if (seen?.verdict !== PIANO_SILENT) { this.#personBackoff('link', now); return; }
    }
    if (this.#heldByOther('link', now)) return;
    const ep = this.#linkEpisode;
    // /status carries the doctor's last echo, up to a minute old. While anything looks
    // wrong, ask for a fresh one: a rung is judged by its own echo, not an old one.
    let outVerified = typeof health.outVerified === 'boolean' ? health.outVerified : null;
    if (outVerified === false || ep.phase !== 'ok') {
      const probe = await this.#link.actions.probeEcho();
      if (typeof probe.echoed === 'boolean') outVerified = probe.echoed;
    }
    if (outVerified === false && await this.#restoreLinkConfig(now)) return;
    const pianoPower = outVerified === false ? await this.#pianoPower() : 'unknown';
    let busy = false;
    let silent = false;
    let adapterDown = null;
    let tabletStuck = false;
    if (outVerified === false && pianoPower === 'on') {
      const activity = seen ?? await this.#link.actions.activity();
      if (activity.doctorFixing) {
        // The tablet is repairing its own link; judge after it finishes.
        this.#logger.debug?.('piano.link.doctor-fixing', { deviceId: this.#deviceId });
        return;
      }
      if (activity.verdict === DOCTOR_CHECKING) {
        // The doctor has not judged the piano yet (booting, or one failed probe): judge after it does.
        this.#logger.debug?.('piano.link.doctor-checking', { deviceId: this.#deviceId });
        return;
      }
      busy = !!activity.busy;
      silent = activity.verdict === PIANO_SILENT;
      tabletStuck = activity.verdict === TABLET_STUCK;
      adapterDown = activity.adapterDown ?? null;
    }
    const adapter = this.#link.adapter.describe();
    const { episode, action } = decideLink(ep, { outVerified, pianoPower, bridgeUp: true, busy, silent, adapterDown, tabletStuck }, now, {
      ...(this.#link.policy ?? {}),
      adapterResetAvailable: !!adapter.canReset,
      powerCycleAvailable: !!this.#link.plugCycle,
      adapterPowerAvailable: !!this.#link.adapterPlugCycle,
    });
    this.#linkEpisode = episode;
    this.#judgeLinkRung(action, now);
    await this.#onLinkAction(action, now, adapter, ep);
    if (['recovered', 'ended', 'gave-up'].includes(action.type)) await this.#releaseLease('link', now);
  }

  /**
   * The link may be down because it points at the wrong device or was switched off
   * at the panel. Put the device file's values back and start the ladder over (a
   * give-up backoff included): the rungs so far were judging the wrong link.
   * @returns {Promise<boolean>} true when it changed something this tick
   */
  async #restoreLinkConfig(now) {
    const actions = this.#link.actions;
    if (typeof actions.linkConfig !== 'function') return false;
    const { known, drift } = await actions.linkConfig();
    if (!known || drift.length === 0) return false;
    const deviceId = this.#deviceId;
    const result = await actions.restoreLinkConfig(drift);
    const changes = drift.map((d) => ({ key: d.key, from: d.value, to: d.default }));
    if (!result.ok) {
      this.#logger.error?.('piano.link.config-restore-failed', { deviceId, changes, error: result.error });
      return false;
    }
    const ep = this.#linkEpisode;
    this.#logger.warn?.('piano.link.config-restored', { deviceId, changes, gaveUp: ep.phase === 'needs-help' });
    // Judge the restored link in 45 s; if it is still dead the ladder starts at rung 1.
    // Who was told and the hourly caps carry over.
    this.#linkEpisode = {
      ...initialLinkEpisode(), phase: 'recovering', rung: 0,
      droppedAt: ep.droppedAt ?? now, checkAt: now + CONFIG_RESTORE_CHECK_MS, lastAction: 'configRestore',
      alerted: ep.alerted, adapterResets: ep.adapterResets, powerCycles: ep.powerCycles,
      adapterPowerCycles: ep.adapterPowerCycles,
    };
    return true;
  }

  /**
   * A rung worked only if the piano answers afterwards: a command that was accepted says nothing
   * (on 2026-12-31 `linkCycle` read "ok" 22 times over a dead link). Logged once, when the
   * ladder moves on from the rung.
   */
  #judgeLinkRung(action, now) {
    const ran = this.#linkRan;
    if (!ran || action.type === 'none') return;
    this.#linkRan = null;
    if (action.type === 'ended') return; // the piano was switched off: never judged
    const ok = action.type === 'recovered';
    this.#logger[ok ? 'info' : 'warn']?.('piano.link.attempt-result', {
      deviceId: this.#deviceId, rung: ran.rung, action: ran.action, ok, accepted: ran.accepted, error: ran.error, ms: now - ran.at,
    });
  }

  async #onLinkAction(action, now, adapter, prevEpisode) {
    const deviceId = this.#deviceId;
    if (action.type === 'none') return;
    if (action.type === 'waiting') {
      if (action.opened) { this.#oneWaySince = now; this.#logger.warn?.('piano.link.one-way', { deviceId, adapter: adapter.kind }); }
      this.#logger.debug?.('piano.link.waiting', { deviceId, reason: action.reason });
      return;
    }
    if (action.type === 'deferred') {
      this.#logger.info?.('piano.link.deferred', { deviceId, rung: action.step.rung, action: action.step.action, reason: action.reason, waitedMs: action.waitedMs });
      return;
    }
    if (action.type === 'attempt') {
      const { step } = action;
      const gate = await this.#beginRung('link', step, now);
      if (!gate.ok) {
        // Not an attempt: the episode goes back to where it was and asks again next tick.
        this.#linkEpisode = prevEpisode;
        this.#logDeferred('link', step, gate, now);
        return;
      }
      if (action.opened) {
        this.#oneWaySince = now;
        this.#logger.warn?.('piano.link.one-way', { deviceId, adapter: adapter.kind });
      }
      for (const s of action.skipped) this.#logger.info?.('piano.link.rung-skipped', { deviceId, ...s });
      this.#takeHold('link', step, now);
      this.#logger.info?.('piano.link.attempt', { deviceId, rung: step.rung, action: step.action, adapter: adapter.kind, ...(action.reason ? { reason: action.reason } : {}) });
      let result;
      await this.#markInflight(true);
      try {
        if (step.action === 'linkCycle') result = await this.#link.actions.linkCycle(step.settleMs, { lease: gate.owner });
        else if (step.action === 'adapterReset') result = await this.#link.adapter.reset();
        else if (step.action === 'adapterPower') result = await this.#link.adapterPlugCycle(step.offMs);
        else {
          try { await this.#link.holdScreen?.(step.offMs + step.checkAfterMs); } catch (err) {
            this.#logger.warn?.('piano.link.screen-hold-failed', { deviceId, error: String(err?.message ?? err) });
          }
          result = await this.#link.plugCycle(step.offMs);
        }
      } catch (err) {
        result = { ok: false, error: String(err?.message ?? err) };
      }
      await this.#markInflight(false);
      if (result?.busy) {
        // Someone took the lease from under the rung (a person's fix pre-empts it).
        this.#linkEpisode = prevEpisode;
        this.#hold = null;
        this.#held = null;
        this.#logDeferred('link', step, this.#busyGate(result.lease, now), now);
        return;
      }
      const level = result?.ok ? 'info' : 'warn';
      // Whether it worked is #judgeLinkRung's to say, once the piano has had time to answer.
      this.#linkRan = { rung: step.rung, action: step.action, accepted: !!result?.ok, error: result?.error ?? null, at: now };
      this.#logger[level]?.('piano.link.attempt-ran', {
        deviceId, rung: step.rung, action: step.action, accepted: !!result?.ok, error: result?.error ?? null, ms: result?.ms ?? null,
      });
      if (result?.unpowered && step.action === 'adapterPower') {
        this.#logger.error?.('piano.link.adapter-unpowered', { deviceId, error: result.error ?? null });
        this.#alertedOneWay = await this.#push('one-way', { since: new Date(this.#oneWaySince ?? now).toISOString(), reason: 'adapter-unpowered' });
      } else if (result?.unpowered) {
        this.#logger.error?.('piano.link.instrument-unpowered', { deviceId, error: result.error ?? null });
        this.#alertedOneWay = await this.#push('one-way', { since: new Date(this.#oneWaySince ?? now).toISOString(), reason: 'instrument-unpowered' });
      }
      return;
    }
    if (action.type === 'recovered') {
      this.#logger.info?.('piano.link.recovered', { deviceId, rung: action.rung, durationMs: action.durationMs, alerted: !!action.alerted });
      if (this.#alertedOneWay) await this.#push('recovered', { downMs: action.durationMs });
      this.#oneWaySince = null;
      this.#alertedOneWay = false;
      return;
    }
    if (action.type === 'ended') {
      this.#logger.info?.('piano.link.ended', { deviceId, rung: action.rung, reason: action.reason });
      this.#oneWaySince = null;
      return;
    }
    if (action.type === 'gave-up') {
      this.#logger.error?.('piano.link.gave-up', { deviceId, reason: action.reason, skipped: action.skipped, adapter: adapter.kind });
      if (action.notify && !this.#alertedOneWay) {
        if (await this.#linkOutageAlreadyTold()) { this.#alertedOneWay = true; return; }
        this.#alertedOneWay = await this.#push('one-way', { since: new Date(this.#oneWaySince ?? now).toISOString(), reason: action.reason });
      }
    }
  }

  /**
   * Was a person already told about this outage before the server restarted? Without this, each
   * deploy during an outage sent the same card again (eight on 2026-12-31). Anything that shows
   * the link well since then makes it a new outage.
   */
  async #linkOutageAlreadyTold() {
    const query = this.#link?.queryLogs;
    if (typeof query !== 'function') return false;
    try {
      const rows = await query(`(("piano-bridge.supervisor.alert-sent" AND data.kind:"one-way") OR "piano.link.recovered" OR "piano-bridge.supervisor.healthy") AND _time:24h AND ${this.#logScope()}`);
      const newest = rows.reduce((a, b) => (!a || Date.parse(b._time) > Date.parse(a._time) ? b : a), null);
      const told = newest?._msg === 'piano-bridge.supervisor.alert-sent';
      if (told) this.#logger.info?.('piano.link.already-told', { deviceId: this.#deviceId, at: newest._time });
      return told;
    } catch {
      return false; // can't tell: one extra card beats none
    }
  }

  /** For the admin surface and tests. */
  linkState() {
    return { state: linkPublicState(this.#linkEpisode), rung: this.#linkEpisode.rung };
  }

  async #pianoPower() {
    if (!this.#readPianoPower) return 'unknown';
    try {
      return await this.#readPianoPower();
    } catch {
      return 'unknown';
    }
  }

  // ── speaker ─────────────────────────────────────────────────────────────

  #heldByOther(owner, now) {
    if (this.#drill) {
      // A power drill has the plug: no rung may cut across it or restore power early.
      this.#logger.debug?.('piano.recovery.held', { deviceId: this.#deviceId, waiting: owner, holder: 'drill', drillId: this.#drill.drillId });
      return true;
    }
    const h = this.#hold;
    if (!h || now >= h.until) return false;
    if (h.owner === owner) return false;
    this.#logger.debug?.('piano.recovery.held', { deviceId: this.#deviceId, waiting: owner, holder: h.owner, action: h.action, remainingMs: h.until - now });
    return true;
  }

  #takeHold(owner, step, now) {
    this.#hold = { owner, action: step.action, until: now + (step.settleMs ?? 0) + (step.offMs ?? 0) + step.checkAfterMs };
  }

  async #checkSpeaker(health) {
    const now = this.#clock.now();
    await this.#releaseWhenWindowEnds('speaker', now);
    if (this.#heldByOther('speaker', now)) return;
    const bridgeUp = !!health?.reachable;
    const speaker = typeof health?.speaker === 'boolean' ? health.speaker : null;
    // Power only matters while the speaker is down; skip the HA read otherwise.
    const pianoPower = bridgeUp && speaker === false ? await this.#pianoPower() : 'unknown';
    const before = speakerPublicState(this.#speakerEpisode);
    // A person's repair on the tablet comes first; the ladder keeps its place and waits.
    if (!this.#personBackoff('speaker', now)) {
      const prevEpisode = this.#speakerEpisode;
      const { episode, action } = decideSpeaker(
        this.#speakerEpisode,
        { speaker, pianoPower, bridgeUp },
        now,
        this.#speakerPolicy(),
      );
      this.#speakerEpisode = episode;
      await this.#onSpeakerAction(action, now, prevEpisode);
      if (['recovered', 'ended', 'gave-up'].includes(action.type)) await this.#releaseLease('speaker', now);
    }
    const after = speakerPublicState(this.#speakerEpisode);
    await this.#deliverSpeakerAlert();
    if (after !== before || after === 'needs-help' || !this.#speakerAnnounced) {
      this.#speakerAnnounced = true;
      this.#publishSpeaker(this.#speakerPublic());
    }
  }

  #speakerPolicy() {
    return { ...(this.#speaker.policy ?? {}), plugAvailable: !!this.#speaker.plugCycle };
  }

  #speakerPublic() {
    return speakerPublicState(this.#speakerEpisode);
  }

  /** Owed alerts retry every tick until HA accepts one; with no notify target, say so once. */
  async #deliverSpeakerAlert() {
    if (!this.#speakerAlert || this.#speakerTold) return;
    if (this.#speakerAlertTried && !this.#notify) return;
    this.#speakerAlertTried = true;
    this.#speakerTold = await this.#push(this.#speakerAlert.kind, this.#speakerAlert.fields, this.#speaker.compose);
  }

  async #onSpeakerAction(action, now, prevEpisode) {
    const deviceId = this.#deviceId;
    if (action.type === 'attempt') {
      const gate = await this.#beginRung('speaker', action.step, now);
      if (!gate.ok) {
        // Not an attempt: the episode goes back to where it was and asks again next tick.
        this.#speakerEpisode = prevEpisode;
        this.#logDeferred('speaker', action.step, gate, now);
        return;
      }
      if (action.opened) this.#logger.warn?.('piano.speaker.dropped', { deviceId });
      for (const s of action.skipped) this.#logger.info?.('piano.speaker.rung-skipped', { deviceId, ...s });
      await this.#runSpeakerRung(action.step, gate, now, prevEpisode);
      return;
    }
    if (action.type === 'recovered') {
      this.#logger.info?.('piano.speaker.recovered', { deviceId, rung: action.rung, durationMs: action.durationMs, alerted: !!action.alerted });
      // A "back" card only replaces an alarm somebody actually received.
      if (this.#speakerTold) await this.#push('back', { downMs: action.durationMs }, this.#speaker.compose);
      this.#speakerAlert = null;
      this.#speakerAlertTried = false;
      this.#speakerTold = false;
      this.#speakerLastResult = { ok: true, outcome: 'recovered', rung: action.rung, durationMs: action.durationMs, finishedAt: now };
      return;
    }
    if (action.type === 'ended') {
      this.#logger.info?.('piano.speaker.ended', { deviceId, rung: action.rung, reason: 'piano-off' });
      this.#speakerLastResult = { ok: false, outcome: 'ended', rung: action.rung, reason: 'piano-off', finishedAt: now };
      return;
    }
    if (action.type === 'gave-up') {
      this.#logger.error?.('piano.speaker.gave-up', { deviceId, reason: action.reason, skipped: action.skipped });
      this.#speakerLastResult = { ok: false, outcome: 'gave-up', rung: this.#speakerEpisode.rung, reason: action.reason, finishedAt: now };
      if (action.notify) this.#owe('needs-help', { reason: action.reason, skipped: action.skipped });
    }
  }

  /** Runs one speaker rung that already holds its lease; shared by the tick and a person's request. */
  async #runSpeakerRung(step, gate, now, prevEpisode) {
    const deviceId = this.#deviceId;
    // An A2DP reconnect leaves the radio alone; every other rung touches the radio or the plug.
    if (step.action !== 'a2dpReconnect') this.#takeHold('speaker', step, now);
    this.#logger.info?.('piano.speaker.attempt', {
      deviceId, rung: step.rung, action: step.action, settleMs: step.settleMs ?? null, offMs: step.offMs ?? null,
    });
    if (step.rung === 1) this.#speakerSteps = [];
    const record = { rung: step.rung, action: step.action, startedAt: now, ok: null, error: null };
    this.#speakerSteps.push(record);
    let result;
    await this.#markInflight(true);
    try {
      if (step.action === 'a2dpReconnect') result = await this.#speaker.actions.a2dpReconnect({ lease: gate.owner });
      else if (step.action === 'btCycle') result = await this.#speaker.actions.bluetoothCycle(step.settleMs, { lease: gate.owner });
      else {
        // Pin the screen for the whole outage so the power-sync authority neither
        // blanks it at 15 s of "piano off" nor pulses it on the power edge.
        try { await this.#speaker.holdScreen?.(step.offMs + step.checkAfterMs); } catch (err) {
          this.#logger.warn?.('piano.speaker.screen-hold-failed', { deviceId, error: String(err?.message ?? err) });
        }
        result = await this.#speaker.plugCycle(step.offMs);
      }
    } catch (err) {
      result = { ok: false, error: String(err?.message ?? err) };
    }
    await this.#markInflight(false);
    if (result?.busy) {
      // Someone took the lease from under the rung (a person's fix pre-empts it).
      this.#speakerSteps.pop();
      this.#speakerEpisode = prevEpisode;
      this.#hold = null;
      this.#held = null;
      this.#logDeferred('speaker', step, this.#busyGate(result.lease, now), now);
      return;
    }
    record.ok = !!result?.ok;
    record.error = result?.ok ? null : String(result?.error ?? 'failed');
    if (!result?.ok) {
      this.#logger.warn?.('piano.speaker.attempt-failed', {
        deviceId, rung: step.rung, action: step.action, error: result?.error ?? null,
      });
    }
    if (result?.unpowered) {
      this.#speakerEpisode = forceGiveUp(this.#speakerEpisode, now, 'piano-unpowered').episode;
      this.#logger.error?.('piano.speaker.gave-up', { deviceId, reason: 'piano-unpowered', error: result.error ?? null });
      this.#speakerLastResult = { ok: false, outcome: 'gave-up', rung: step.rung, reason: 'piano-unpowered', finishedAt: now };
      this.#owe('unpowered', {});
    }
  }

  /**
   * A person asked for the speaker repair (the panel's Fix): open an episode now, with no
   * debounce, and run the ladder from rung 1. The first rung runs in the background; the
   * panel follows it with {@link speakerRepairState}.
   * @returns {Promise<Object>} `{ok:true, episode}`, or `{ok:false, code}` with
   *   `busy` (an episode is running, or the tablet's lease is held), `unknown_device`, `unavailable`
   */
  async startSpeakerRepair(deviceId) {
    if (!this.#speaker) return { ok: false, code: 'unavailable' };
    if (deviceId !== this.#deviceId) return { ok: false, code: 'unknown_device' };
    const now = this.#clock.now();
    if (this.#speakerEpisode.phase === 'recovering' || this.#speakerStarting) {
      return { ok: false, code: 'busy', episode: this.speakerRepairState() };
    }
    if (this.#heldByOther('speaker', now)) {
      return { ok: false, code: 'busy', reason: 'link-repair', episode: this.speakerRepairState() };
    }
    this.#speakerStarting = true;
    try {
      const prevEpisode = this.#speakerEpisode;
      const pianoPower = await this.#pianoPower();
      const { episode, action } = openSpeakerRepair(prevEpisode, pianoPower, now, this.#speakerPolicy());
      this.#speakerEpisode = episode;
      this.#logger.info?.('piano.speaker.repair-requested', { deviceId, pianoPower });
      if (action.type === 'attempt') {
        const gate = await this.#beginRung('speaker', action.step, now);
        if (!gate.ok) {
          this.#speakerEpisode = prevEpisode;
          this.#logDeferred('speaker', action.step, gate, now);
          return { ok: false, code: 'busy', reason: gate.reason, holder: gate.holder, episode: this.speakerRepairState() };
        }
        for (const s of action.skipped) this.#logger.info?.('piano.speaker.rung-skipped', { deviceId, ...s });
        this.#speakerAnnounced = true;
        this.#publishSpeaker(this.#speakerPublic());
        this.#runSpeakerRung(action.step, gate, now, prevEpisode).catch((err) => this.#logger.error?.('piano.speaker.repair-failed', {
          deviceId, error: String(err?.message ?? err),
        }));
      } else {
        await this.#onSpeakerAction(action, now, prevEpisode);
      }
      return { ok: true, episode: this.speakerRepairState() };
    } finally {
      this.#speakerStarting = false;
    }
  }

  /** What the panel's speaker card reads while a repair runs. */
  speakerRepairState() {
    const ep = this.#speakerEpisode;
    return {
      ok: true,
      phase: ep.phase === 'ok' ? 'ok' : ep.phase === 'recovering' ? 'recovering' : 'gave-up',
      rung: ep.rung,
      action: ep.phase === 'recovering' ? ep.lastAction : null,
      steps: this.#speakerSteps.map((x) => ({ ...x })),
      lastResult: this.#speakerLastResult ? { ...this.#speakerLastResult } : null,
    };
  }

  /** Is this the device the speaker ladder watches? */
  watchesDevice(deviceId) {
    return deviceId === this.#deviceId;
  }

  // ── the power drill ─────────────────────────────────────────────────────

  /**
   * A drill for the tablet doctor's power-on path: the piano's plug is cut for
   * {@link POWER_DRILL_OFF_MS} and restored, so the piano really drops off the MIDI
   * adapter's USB and really boots again, as when a person switches it off and on. Only
   * the plug stands in for the person; the piano, the adapter, the doctor and these
   * ladders do what they do for a real power-on, so nothing here is held or silenced.
   *
   * Refused unless the piano is on (a piano switched off at its own switch stays off when
   * the plug returns), nothing is being repaired, and no drill runs. Whether anyone is at
   * the piano is the caller's to check first (the console's idle rule). Answers at once;
   * the cycle runs on and ends with `piano.drill.power.result`.
   * @returns {Promise<{ok:true, drillId:string, offMs:number}|{ok:false, code:string, message:string}>}
   */
  async drillPianoPower(deviceId) {
    const refuse = (code, message) => {
      this.#logger.warn?.('piano.drill.power.refused', { deviceId, code });
      return { ok: false, code, message };
    };
    const plugCycle = this.#link?.plugCycle ?? this.#speaker?.plugCycle ?? null;
    if (deviceId !== this.#deviceId || typeof plugCycle !== 'function') {
      return refuse('DRILL_UNAVAILABLE', 'The drill was refused: this device has no piano plug to cycle.');
    }
    const now = this.#clock.now();
    const repairing = (this.#hold && now < this.#hold.until) || this.#held
      || this.#linkEpisode.phase !== 'ok' || this.#speakerEpisode.phase !== 'ok';
    if (this.#drill || repairing) {
      return refuse('DRILL_BUSY', 'The drill was refused: a drill or a repair is already working on the piano.');
    }
    // Claimed before the power read, so two requests in the same moment cannot both cycle.
    const drillId = Math.floor(Math.random() * 0x1_0000_0000).toString(16).padStart(8, '0');
    this.#drill = { drillId };
    // The tablet's own view: keys since the doctor's last check, a take playing, the doctor
    // mid-fix, or a piano it has not judged well. Unread counts as in use.
    let activity = null;
    try { activity = await this.#link?.actions?.activity?.(); } catch { activity = null; }
    if (this.#link?.actions?.activity && (!activity || activity.busy !== false || activity.doctorFixing || activity.verdict !== 'ok')) {
      this.#drill = null;
      return refuse('DRILL_BUSY', 'The drill was refused: the tablet sees the piano in use, mid-repair, or not yet well.');
    }
    const power = this.#readPianoPower ? await this.#pianoPower() : 'unknown';
    if (power !== 'on') {
      this.#drill = null;
      return power === 'off'
        ? refuse('DRILL_PIANO_OFF', 'The drill was refused: the piano is switched off, so restoring its plug would not switch it on.')
        : refuse('DRILL_POWER_UNKNOWN', 'The drill was refused: whether the piano is on could not be read.');
    }
    const offMs = POWER_DRILL_OFF_MS;
    this.#logger.info?.('piano.drill.power.started', { deviceId, drillId, offMs });
    const startedAt = now;
    Promise.resolve()
      .then(() => plugCycle(offMs))
      .catch((err) => ({ ok: false, unpowered: false, error: String(err?.message ?? err) }))
      .then(async (result) => {
        const level = result?.unpowered ? 'error' : result?.ok ? 'info' : 'warn';
        this.#logger[level]?.('piano.drill.power.result', {
          deviceId, drillId, ok: !!result?.ok, unpowered: !!result?.unpowered, error: result?.error ?? null,
          ms: this.#clock.now() - startedAt,
        });
        if (result?.unpowered) {
          // The same alarm as the ladder's own plug rung: someone must switch the plug back on.
          this.#logger.error?.('piano.link.instrument-unpowered', { deviceId, error: result.error ?? null, drillId });
          await this.#push('one-way', { since: new Date(startedAt).toISOString(), reason: 'instrument-unpowered' });
        }
      })
      .catch((err) => this.#logger.error?.('piano.drill.power.failed', { deviceId, drillId, error: String(err?.message ?? err) }))
      .finally(() => { this.#drill = null; });
    return { ok: true, drillId, offMs };
  }

  // ── the tablet's repair lease ───────────────────────────────────────────

  /**
   * Take the ladder's lease before a rung. A tablet that has no lease endpoint, or that
   * cannot be asked, is treated as having none: the rung runs as it did before leases.
   * @returns {Promise<{ok:true, owner:string|null}|{ok:false, reason:'lease'|'person', holder:string|null, lease:Object|null}>}
   */
  async #beginRung(ladder, step, now) {
    if (!this.#lease) return { ok: true, owner: null };
    const owner = LEASE_OWNER[ladder];
    const ttlMs = rungLeaseTtlMs(step);
    let r;
    try {
      r = await this.#lease.take(owner, ttlMs, step.action);
    } catch (err) {
      r = { ok: false, error: String(err?.message ?? err) };
    }
    if (r.ok) {
      this.#held = { ladder, owner, checkAt: now + step.checkAfterMs, expiresAt: now + ttlMs, inflight: false, pendingRelease: false };
      return { ok: true, owner };
    }
    if (r.busy) return this.#busyGate(r.lease, now);
    if (!r.unsupported) {
      this.#logger.warn?.(`piano.${ladder}.lease-failed`, { deviceId: this.#deviceId, error: r.error ?? null });
    }
    this.#held = null;
    return { ok: true, owner: null };
  }

  #busyGate(lease, now) {
    const holder = lease?.owner ?? null;
    if (holder === 'doctor-person') { this.#personSeenAt = now; this.#personActive = true; }
    return { ok: false, reason: holder === 'doctor-person' ? 'person' : 'lease', holder, lease: lease ?? null };
  }

  #logDeferred(ladder, step, gate, now) {
    this.#logger.info?.(`piano.${ladder}.deferred`, {
      deviceId: this.#deviceId, rung: step.rung, action: step.action, reason: gate.reason, holder: gate.holder,
      ...(gate.reason === 'person' ? { backoffMs: PERSON_BACKOFF_MS } : {}),
    });
    this.#backoffLogged[ladder] = gate.reason === 'person';
  }

  /** A rung is running: a release that falls due waits for it to end. */
  async #markInflight(on) {
    const h = this.#held;
    if (!h) return;
    h.inflight = on;
    if (!on && h.pendingRelease) await this.#releaseLease(h.ladder, this.#clock.now());
  }

  async #releaseWhenWindowEnds(ladder, now) {
    const h = this.#held;
    if (h?.ladder === ladder && !h.inflight && now >= h.checkAt) await this.#releaseLease(ladder, now);
  }

  async #releaseLease(ladder, now) {
    const h = this.#held;
    if (!h || h.ladder !== ladder) return;
    if (h.inflight) { h.pendingRelease = true; return; }
    this.#held = null;
    let r;
    try { r = await this.#lease.release(h.owner); } catch (err) { r = { ok: false, error: String(err?.message ?? err) }; }
    if (r.ok && r.released === false && now < h.expiresAt) {
      // Not ours any more before it ran out: only a person's repair can take it.
      this.#logger.warn?.(`piano.${ladder}.lease-lost`, { deviceId: this.#deviceId, owner: h.owner });
      await this.#refreshLease(now);
    }
  }

  /** Reads the tablet's lease each tick; a person's lease starts (and extends) the back-off. */
  async #refreshLease(now) {
    if (!this.#lease || typeof this.#lease.read !== 'function' || (!this.#link && !this.#speaker)) return;
    let r;
    try { r = await this.#lease.read(); } catch { return; }
    if (r?.lease?.owner === 'doctor-person') { this.#personSeenAt = now; this.#personActive = true; }
    else if (this.#personActive) {
      // The person's run ended since the last look: the back-off counts from now.
      this.#personActive = false;
      this.#personSeenAt = now;
    }
  }

  /** A person's repair is on, or ended less than the back-off ago. */
  #personBackoffActive(now) {
    return this.#personActive || (this.#personSeenAt !== null && now - this.#personSeenAt < PERSON_BACKOFF_MS);
  }

  /** True while a person's repair is on, and for 2 minutes after its lease ends. */
  #personBackoff(ladder, now) {
    const active = this.#personBackoffActive(now);
    if (!active) { this.#backoffLogged[ladder] = false; return false; }
    if (!this.#backoffLogged[ladder]) {
      this.#backoffLogged[ladder] = true;
      this.#logger.info?.(`piano.${ladder}.deferred`, {
        deviceId: this.#deviceId, reason: 'person', holder: 'doctor-person', backoffMs: PERSON_BACKOFF_MS,
      });
    } else {
      this.#logger.debug?.(`piano.${ladder}.deferred`, { deviceId: this.#deviceId, reason: 'person' });
    }
    return true;
  }

  #owe(kind, fields) {
    this.#speakerAlert = { kind, fields };
    this.#speakerAlertTried = false;
    this.#speakerTold = false;
  }

  #publishSpeaker(state) {
    if (!this.#speaker.publish) return;
    try {
      this.#speaker.publish({
        topic: 'piano.speaker', deviceId: this.#deviceId, state, rung: this.#speakerEpisode.rung,
        told: this.#speakerTold,
      });
    } catch (err) {
      this.#logger.warn?.('piano.speaker.publish-failed', { deviceId: this.#deviceId, error: String(err?.message ?? err) });
    }
  }

  // ── readiness ───────────────────────────────────────────────────────────

  async #checkReadiness() {
    const check = this.#speaker.checkReady;
    const now = this.#clock.now();
    if (typeof check !== 'function' || now < this.#readyNextAt) return;
    const deviceId = this.#deviceId;
    let problems;
    try {
      problems = [...(await check())];
    } catch (err) {
      this.#logger.warn?.('piano.speaker.ready-check-failed', { deviceId, error: String(err?.message ?? err) });
      this.#readyNextAt = now + HOUR_MS;
      return;
    }

    if (!problems.length) {
      this.#readySuspected = false;
      if (!this.#notify) {
        // Nobody can be told anything; say so at warn, once a day — not an error every hour.
        if (this.#readyNotifyLessAt === null || now - this.#readyNotifyLessAt >= DAY_MS) {
          this.#logger.warn?.('piano.speaker.not-ready', { deviceId, problems: ['no-notify-target'] });
          this.#readyNotifyLessAt = now;
        }
        this.#readyNextAt = now + DAY_MS;
        return;
      }
      this.#logger.info?.('piano.speaker.ready', { deviceId });
      if (this.#readyAlertedAt !== null) {
        await this.#push('ready-again', {}, this.#speaker.compose);
        this.#readyAlertedAt = null;
      }
      this.#readyNextAt = now + DAY_MS;
      return;
    }

    // HA restarting reads as "plug unavailable" for a minute: re-check before alarming.
    if (!this.#readySuspected) {
      this.#readySuspected = true;
      this.#logger.info?.('piano.speaker.not-ready-suspected', { deviceId, problems });
      this.#readyNextAt = now + READY_CONFIRM_MS;
      return;
    }
    if (!this.#notify) problems.push('no-notify-target');
    this.#logger.warn?.('piano.speaker.not-ready', { deviceId, problems });
    this.#readyNextAt = now + HOUR_MS; // a fix clears within the hour
    if (!this.#notify) return;
    if (this.#readyAlertedAt !== null && now - this.#readyAlertedAt < DAY_MS) return;
    if (await this.#alertedInLast24h('not-ready')) { this.#readyAlertedAt = now; return; }
    if (await this.#push('not-ready', { problems }, this.#speaker.compose)) this.#readyAlertedAt = now;
  }

  /** The daily budget survives restarts: ask the log store whether this alert already went out. */
  async #alertedInLast24h(kind) {
    const query = this.#speaker.queryLogs;
    if (typeof query !== 'function') return false;
    try {
      const rows = await query(`"piano-bridge.supervisor.alert-sent" AND data.kind:"${kind}" AND _time:24h AND ${this.#logScope()}`);
      return rows.length > 0;
    } catch {
      return false; // can't tell: one extra push beats a silent broken ladder
    }
  }

  #logScope() {
    return `context.module:"${this.#logModule}" AND data.deviceId:"${this.#deviceId}"`;
  }

  // ── weekly summary ──────────────────────────────────────────────────────

  async #checkWeekly() {
    const query = this.#speaker.queryLogs;
    const now = this.#clock.now();
    if (typeof query !== 'function' || now < this.#weeklyNextAt) return;
    const local = localParts(now, this.#timezone);
    if (local.weekday !== WEEKLY_WEEKDAY || local.hour < WEEKLY_HOUR || this.#weeklyDoneDate === local.date) return;
    const deviceId = this.#deviceId;
    const scope = this.#logScope();
    try {
      // The marker is visible only after the sink's ~5 s flush; a restart inside that
      // window can repeat the summary. Narrow enough to accept.
      const prior = await query(`"piano.speaker.weekly-summary" AND _time:6d AND ${scope}`);
      if (prior.length) { this.#weeklyDoneDate = local.date; return; }
      const rows = await query(`("piano.speaker.dropped" OR "piano.speaker.recovered" OR "piano.speaker.gave-up") AND _time:7d AND ${scope}`);
      let drops = 0; let gaveUp = 0; const byRung = {};
      for (const r of rows) {
        if (r._msg === 'piano.speaker.dropped') drops += 1;
        else if (r._msg === 'piano.speaker.gave-up') gaveUp += 1;
        else if (r._msg === 'piano.speaker.recovered') {
          // A recovery after a give-up was a person's doing, already counted as gave-up.
          if (r['data.alerted'] === 'true' || r['data.alerted'] === true) continue;
          const rung = Number(r['data.rung']);
          if (Number.isInteger(rung) && rung > 0) byRung[rung] = (byRung[rung] ?? 0) + 1;
        }
      }
      this.#logger.info?.('piano.speaker.weekly-summary', { deviceId, drops, byRung, gaveUp });
      if (drops > 0 || gaveUp > 0) await this.#push('weekly', { drops, byRung, gaveUp }, this.#speaker.compose);
      this.#weeklyDoneDate = local.date;
    } catch (err) {
      this.#logger.warn?.('piano.speaker.weekly-failed', { deviceId, error: String(err?.message ?? err) });
      this.#weeklyNextAt = now + HOUR_MS;
    }
  }

  // ── push ────────────────────────────────────────────────────────────────

  /** @returns {Promise<boolean>} whether a person was told */
  async #push(kind, fields, compose = this.#compose) {
    let push = null;
    try {
      push = compose({
        kind, deviceId: this.#deviceId, location: this.#location, timezone: this.#timezone, ...fields,
      });
    } catch (err) {
      this.#logger.error?.('piano-bridge.supervisor.compose-failed', { kind, error: String(err?.message ?? err) });
    }
    if (!push) return false;
    if (!this.#notify) {
      this.#logger.error?.('piano-bridge.supervisor.alert-unsent', {
        deviceId: this.#deviceId, kind, reason: 'no notify_service configured',
      });
      return false;
    }
    try {
      const res = await this.#notify(push);
      // HomeAssistantAdapter.callService resolves {ok:false} rather than throwing.
      if (res && res.ok === false) throw new Error(res.error || 'notify refused');
      this.#logger.info?.('piano-bridge.supervisor.alert-sent', { deviceId: this.#deviceId, kind });
      return true;
    } catch (err) {
      this.#logger.error?.('piano-bridge.supervisor.alert-failed', {
        deviceId: this.#deviceId, kind, error: String(err?.message ?? err),
      });
      return false;
    }
  }
}

/** Weekday / hour / date in the household zone (the tablet's clock is not the house's). */
function localParts(ms, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || undefined, weekday: 'short', hour: 'numeric', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { weekday: parts.weekday, hour: Number(parts.hour), date: `${parts.year}-${parts.month}-${parts.day}` };
}

export default PianoBridgeSupervisorService;
