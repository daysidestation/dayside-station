/**
 * SessionControlService — HTTP→WS command bridge.
 *
 * Orchestrates the lifecycle of a single command envelope from an HTTP
 * request to a WebSocket-delivered screen device and back. Concretely:
 *
 *   1. validate the envelope against the media contract,
 *   2. enforce idempotency (same commandId replays return the cached ack;
 *      same commandId with a different payload is a conflict),
 *   3. short-circuit when the target device is offline (liveness-gated), takes no
 *      such command, or shows an item whose own list leaves it out,
 *   4. arm an ack subscription on `device-ack:<deviceId>` BEFORE publishing
 *      to avoid racing with a very-fast device,
 *   5. publish on `screen:<deviceId>`,
 *   6. resolve with the ack payload (or a DEVICE_REFUSED timeout).
 *
 * Also exposes `getSnapshot` (proxy to DeviceLivenessService) and
 * `waitForStateChange` (one-shot wait on `device-state:<deviceId>`
 * predicated snapshot) — both used by the claim endpoint.
 *
 * Implements the ISessionControl port from
 * `#apps/devices/ports/ISessionControl.mjs`.
 *
 * @module applications/devices/services
 */

import { ERROR_CODES } from '#shared-contracts/media/errors.mjs';
import { capabilityOfCommand, commandAllowed } from '#shared-contracts/media/capabilities.mjs';
import { ISessionControl } from '../ports/ISessionControl.mjs';
import { isDeviceTransportGateway } from '../ports/IDeviceTransportGateway.mjs';
import { RoutineTriggerDedupeService } from './RoutineTriggerDedupeService.mjs';

const DEFAULT_ACK_TIMEOUT_MS       = 5000;
/** For a control that saves before it answers: a game gives its server 8 seconds to take the save. */
const SAVING_ACK_TIMEOUT_MS        = 12_000;

// Origin is optional on every command; never put `origin: undefined` on the
// envelope (it would change the idempotency fingerprint shape for no reason).
const originField = (origin) => (origin && typeof origin === 'object' ? { origin } : {});
const DEFAULT_IDEMPOTENCY_TTL_MS   = 60000;
// The transport commands an item's page can offer, each with the names it goes by there. Play and pause are one control:
// the item may have changed state since the button was drawn. Stop, seek and rate have no name in an offer.
const TRANSPORT_OFFERS = Object.freeze({
  play: ['play', 'pause'], pause: ['play', 'pause'], skipNext: ['skipNext'], skipPrev: ['skipPrev'],
});

/**
 * @typedef {Object} AckResult
 * @property {boolean} ok
 * @property {string}  commandId
 * @property {string}  [appliedAt]
 * @property {string}  [error]
 * @property {string}  [code]
 */

/**
 * @typedef {Object} IdempotencyEntry
 * @property {number} recordedAt   - Epoch ms when recorded
 * @property {string} payloadHash  - Hash of the relevant envelope fields
 * @property {AckResult} result    - The ack result to replay
 */

export class SessionControlService extends ISessionControl {
  #transport;
  #livenessService;
  #handlerLiveness = null;
  #logger;
  #clock;
  #ackTimeoutMs;
  #idempotencyTtlMs;
  #routineDedupe;

  /** @type {Map<string, IdempotencyEntry>} */
  #idempotency = new Map();

  /**
   * @param {Object} deps
   * @param {Object} deps.transportGateway      - Semantic device transport
   * @param {Object} deps.livenessService       - DeviceLivenessService
   * @param {Object} [deps.logger]              - Logger (defaults to console)
   * @param {Object} [deps.clock=Date]          - { now(): number }
   * @param {number} [deps.ackTimeoutMs=5000]
   * @param {number} [deps.idempotencyTtlMs=60000]
   */
  constructor(deps = {}) {
    super();
    if (!isDeviceTransportGateway(deps.transportGateway)) {
      throw new TypeError('SessionControlService requires transportGateway');
    }
    if (!deps.livenessService) {
      throw new TypeError('SessionControlService requires livenessService');
    }
    this.#transport = deps.transportGateway;
    this.#livenessService = deps.livenessService;
    this.#logger = deps.logger || console;
    this.#clock = deps.clock || Date;
    this.#ackTimeoutMs = Number.isFinite(deps.ackTimeoutMs) && deps.ackTimeoutMs > 0
      ? deps.ackTimeoutMs
      : DEFAULT_ACK_TIMEOUT_MS;
    this.#idempotencyTtlMs = Number.isFinite(deps.idempotencyTtlMs) && deps.idempotencyTtlMs > 0
      ? deps.idempotencyTtlMs
      : DEFAULT_IDEMPOTENCY_TTL_MS;
    this.#routineDedupe = deps.routineDedupe ?? new RoutineTriggerDedupeService({ clock: this.#clock });
  }

  /**
   * Send a command envelope to its target device and await the matching ack.
   * See module header for the full lifecycle.
   *
   * @param {Object} envelope - Structured command envelope (per §6.2).
   * @returns {Promise<AckResult>}
   */
  /**
   * Hand over the command-handler tracker (built after this service). With it, a device that publishes state
   * but has no live command handler is refused at once (`NO_RECEIVER`) rather than after the ack timeout.
   */
  setHandlerLiveness(handlerLiveness) {
    this.#handlerLiveness = handlerLiveness ?? null;
  }

  async sendCommand(envelope, { ackTimeoutMs = this.#ackTimeoutMs } = {}) {
    // 1. Validate envelope shape.
    const validation = this.#transport.validateCommand(envelope);
    if (!validation.valid) {
      const firstError = validation.errors[0] || 'Invalid envelope';
      this.#logger.warn?.('session-control.invalid_envelope', {
        error: firstError,
        commandId: envelope?.commandId,
      });
      return {
        ok: false,
        code: 'INVALID_ENVELOPE',
        error: firstError,
      };
    }

    // 2. targetDevice is required for this transport.
    const targetDevice = envelope.targetDevice;
    if (!targetDevice || typeof targetDevice !== 'string') {
      return {
        ok: false,
        code: ERROR_CODES.DEVICE_NOT_FOUND,
        error: 'targetDevice is required',
      };
    }

    const commandId = envelope.commandId;

    // 3. Idempotency: replay recent identical, reject conflicting.
    const idem = this.#checkIdempotency(commandId, envelope);
    if (idem.status === 'replay') {
      this.#logger.info?.('session-control.idempotent_replay', { commandId });
      return idem.result;
    }
    if (idem.status === 'conflict') {
      this.#logger.warn?.('session-control.idempotency_conflict', { commandId });
      return {
        ok: false,
        code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
        error: 'Same commandId with different payload',
      };
    }

    // 4. Liveness gate.
    const cached = this.#livenessService.getLastSnapshot?.(targetDevice) ?? null;
    if (cached && cached.online === false) {
      this.#logger.warn?.('session-control.device_offline', { targetDevice, commandId });
      return {
        ok: false,
        code: ERROR_CODES.DEVICE_OFFLINE,
        error: 'Device offline',
        lastKnown: cached.snapshot,
      };
    }

    // 4b. Receiver gate. The device is online (it publishes state) but no command handler heartbeat or ack has
    // been heard from it for a full freshness window: nothing would ack this command, so answer now, not after
    // the ack timeout. Only once the tracker is warm (a restart empties it) and the device has a snapshot.
    const handlers = this.#handlerLiveness;
    if (cached && handlers?.isWarm?.() && !handlers.isFresh(targetDevice)) {
      this.#logger.warn?.('session-control.no_receiver', { targetDevice, commandId, command: envelope.command });
      return {
        ok: false,
        code: ERROR_CODES.NO_RECEIVER,
        error: 'No command handler is mounted on this device',
        lastKnown: cached.snapshot,
      };
    }

    // 4c. Capability gate. A present receiver said what it takes; a command outside that is refused here, with no
    // round trip. A receiver that said nothing (older build) is unknown, and nothing is refused on its account.
    const advertised = handlers?.capabilitiesOf?.(targetDevice) ?? null;
    const verdict = commandAllowed(advertised, envelope);
    if (!verdict.allowed) {
      this.#logger.warn?.('session-control.unsupported_by_capabilities', { targetDevice, commandId, group: verdict.group, word: verdict.word });
      return {
        ok: false,
        code: 'UNSUPPORTED',
        error: `This device does not take ${verdict.group} "${verdict.word}"`,
      };
    }

    // 4d. Offer gate. The screen takes the command, but what is on it now may not: its page lists what may be done to it.
    // Only a list that leaves the command out refuses it. A page that lists nothing is unknown.
    const withheld = this.#withheldByItem(targetDevice, envelope, cached?.snapshot?.sessionId);
    if (withheld) {
      this.#logger.warn?.('session-control.not_offered', { targetDevice, commandId, ...withheld });
      return { ok: false, code: 'CONTROL_UNAVAILABLE', error: 'That cannot be done now' };
    }

    const result = await this.#routineDedupe.run({
      triggerId: envelope.origin?.triggerId,
      targetId: targetDevice,
      kind: envelope.command,
      content: envelope.params,
      origin: envelope.origin,
    }, async () => {
      // 5. Arm ack subscription BEFORE publishing to avoid races.
      const ackResult = await this.#transport.sendCommand(targetDevice, envelope, { timeoutMs: ackTimeoutMs });

      // 6. Record in idempotency cache regardless of outcome.
      this.#recordIdempotency(commandId, envelope, ackResult);
      return ackResult;
    });
    // A suppressed routine duplicate shares the ORIGINAL command's outcome,
    // but it is answered under its own commandId (the caller correlates on
    // it) and recorded under that id too, so its own retry replays and a
    // conflicting reuse of the id is refused like any other.
    if (result?.deduplicated === true) {
      const own = { ...result, commandId };
      this.#recordIdempotency(commandId, envelope, own);
      this.#logger.info?.('session-control.routine_deduplicated', { commandId, targetDevice, triggerId: envelope.origin?.triggerId ?? null });
      return own;
    }
    return result;
  }

  /**
   * Get the last known snapshot for a device. Passthrough to liveness.
   *
   * @param {string} deviceId
   * @returns {null | { snapshot: Object, lastSeenAt: string, online: boolean }}
   */
  /** Every device with a cached snapshot (the liveness cache's ids), [] when it keeps none. */
  knownDeviceIds() {
    return typeof this.#livenessService?.knownDeviceIds === 'function' ? this.#livenessService.knownDeviceIds() : [];
  }

  getSnapshot(deviceId) {
    if (typeof this.#livenessService.getLastSnapshot !== 'function') {
      return null;
    }
    return this.#livenessService.getLastSnapshot(deviceId);
  }

  transport(deviceId, { action, value, commandId, origin, keepMusic, move, override }) {
    // Play anyway: the request is logged (who, of what screen, when) whatever the screen answers.
    // The screen lifts the lock only on a fingerprint of a person the household authorised.
    if (override !== undefined) {
      this.#logger.info?.('session-control.governance-override-requested', {
        deviceId, commandId, override, originKind: origin?.kind ?? null, originId: origin?.id ?? null, at: new Date(this.#clock.now()).toISOString(),
      });
    }
    return this.sendCommand(this.#transport.buildCommand({ targetDevice: deviceId, command: 'transport', commandId,
      params: { action, ...(value !== undefined ? { value } : {}), ...(typeof keepMusic === 'boolean' ? { keepMusic } : {}), ...(move ?? {}),
        ...(override !== undefined ? { override } : {}) }, ...originField(origin) }));
  }

  /**
   * A remote-control press (a phone's D-pad): navigate/select/escape, delivered on the
   * screen like a gamepad press. Same gates as any command (offline 409, ack or 502).
   */
  input(deviceId, { action, direction, commandId, origin }) {
    return this.sendCommand(this.#transport.buildCommand({ targetDevice: deviceId, command: 'input', commandId,
      params: { action, ...(action === 'navigate' ? { direction } : {}) }, ...originField(origin) }));
  }

  /**
   * A command for the document a screen is showing (turn, goTo, zoom, fit, pan, layout, close).
   * Same gates as any command: offline 409, a word the screen does not advertise 422, ack or 502.
   */
  reading(deviceId, { commandId, origin, ...params }) {
    return this.sendCommand(this.#transport.buildCommand({ targetDevice: deviceId, command: 'reading', commandId, params, ...originField(origin) }));
  }

  /** One of the controls an activity on the screen offers. Same gates as any command. `saves`: it saves first, so wait longer. */
  activity(deviceId, { commandId, origin, saves = false, ...params }) {
    return this.sendCommand(this.#transport.buildCommand({ targetDevice: deviceId, command: 'activity', commandId, params, ...originField(origin) }),
      saves ? { ackTimeoutMs: Math.max(this.#ackTimeoutMs, SAVING_ACK_TIMEOUT_MS) } : {});
  }

  queue(deviceId, commandId, params, origin) {
    return this.sendCommand(this.#transport.buildCommand({ targetDevice: deviceId, command: 'queue', commandId, params, ...originField(origin) }));
  }

  /**
   * Screen session actions — sleep timer, resume after sleep, Put it back,
   * next-episode countdown control (tech doc §6.2.6). Logged on both outcomes
   * so "did the sleep timer land?" is answerable from the log store.
   */
  async session(deviceId, { action, params = {}, commandId, origin }) {
    const result = await this.sendCommand(this.#transport.buildCommand({
      targetDevice: deviceId, command: 'session', commandId, params: { action, ...params }, ...originField(origin),
    }));
    const ok = result?.ok === true;
    this.#logger[ok ? 'info' : 'warn']?.('session-control.session', {
      deviceId, action, commandId, ok, originKind: origin?.kind ?? null,
      ...(ok ? {} : { code: result?.code, error: result?.error }),
    });
    return result;
  }

  handoff(deviceId, { commandId, params }) {
    return this.sendCommand(this.#transport.buildCommand({
      targetDevice: deviceId, command: 'handoff', commandId, params,
    }));
  }

  /**
   * Session settings — volume, shuffle, repeat, shader.
   *
   * Logged on BOTH outcomes. Only the failure paths inside sendCommand used to
   * emit anything, so a session volume change that worked left no trace at all:
   * asked "did the volume command land?", the log store could only answer "it
   * did not fail in one of four specific ways".
   */
  async config(deviceId, { setting, value, commandId, origin }) {
    const result = await this.sendCommand(this.#transport.buildCommand({
      targetDevice: deviceId, command: 'config', commandId, params: { setting, value }, ...originField(origin),
    }));
    const ok = result?.ok === true;
    this.#logger[ok ? 'info' : 'warn']?.('session-control.config', {
      deviceId, setting, value, commandId, ok,
      ...(ok ? {} : { code: result?.code, error: result?.error }),
    });
    return result;
  }

  adoptSnapshot(deviceId, commandId, snapshot, { autoplay = true } = {}) {
    return this.sendCommand(this.#transport.buildCommand({ targetDevice: deviceId, command: 'adopt-snapshot', commandId,
      params: { snapshot, autoplay } }));
  }

  /**
   * Claim the device for "Take Over" — stops the current session atomically
   * (spec §4.6). Captures the current snapshot first so the caller can offer
   * "Restore previous session" later.
   *
   * Algorithm:
   *   1. Read last-known snapshot. If device is offline or unknown, return
   *      DEVICE_OFFLINE without publishing anything.
   *   2. Build a transport/stop envelope with the caller-supplied commandId
   *      and dispatch via `sendCommand`.
   *   3. On ack success → return `{ ok: true, commandId, snapshot, stoppedAt }`.
   *   4. On ack failure → propagate the ack error. `lastKnown` is stamped
   *      on offline-style failures for client context.
   *
   * Atomicity note: if the stop command fails at the ack layer, the device
   * state is (by assumption) unchanged — the service has not modified any
   * session config. A future enhancement may re-advertise the captured
   * snapshot as a `reason: 'initial'` state broadcast if telemetry shows
   * clients getting confused about the "did it or didn't it" case; for v1
   * we skip that because the client can re-read with GET /session.
   *
   * @param {string} deviceId
   * @param {{ commandId: string }} opts
   * @returns {Promise<
   *   | { ok: true,  commandId: string, snapshot: Object, stoppedAt: string }
   *   | { ok: false, code: string, error: string, lastKnown?: Object }
   * >}
   */
  async claim(deviceId, opts = {}) {
    const commandId = opts?.commandId;
    if (typeof commandId !== 'string' || commandId.length === 0) {
      return {
        ok: false,
        code: 'VALIDATION',
        error: 'commandId required',
      };
    }

    // 1. Capture snapshot.
    const captured = this.getSnapshot(deviceId);
    if (!captured || captured.online === false) {
      this.#logger.warn?.('session-control.claim.offline', {
        deviceId,
        commandId,
        hasRecord: !!captured,
      });
      return {
        ok: false,
        code: ERROR_CODES.DEVICE_OFFLINE,
        error: 'Device offline or unknown',
        lastKnown: captured?.snapshot ?? null,
      };
    }

    // 2. Dispatch transport/stop. `intent: 'move'` lets the screen tell the
    // people in front of it that playback moved away, not merely stopped.
    const envelope = this.#transport.buildCommand({ targetDevice: deviceId, command: 'transport', commandId,
      params: { action: 'stop', intent: 'move' }, ts: new Date(this.#clock.now()).toISOString(),
      ...originField(opts?.origin) });

    const ack = await this.sendCommand(envelope);
    if (!ack || ack.ok !== true) {
      this.#logger.warn?.('session-control.claim.stop_failed', {
        deviceId,
        commandId,
        code: ack?.code,
        error: ack?.error,
      });
      // Propagate the failure as-is. Ensure lastKnown is present so clients
      // can still restore the prior state context if they want to retry.
      const result = {
        ok: false,
        code: ack?.code || 'UNKNOWN',
        error: ack?.error || 'Stop command failed',
      };
      if (ack && ack.lastKnown !== undefined) {
        result.lastKnown = ack.lastKnown;
      } else {
        result.lastKnown = captured.snapshot;
      }
      return result;
    }

    this.#logger.info?.('session-control.claim.ok', { deviceId, commandId });
    return {
      ok: true,
      commandId,
      snapshot: captured.snapshot,
      stoppedAt: new Date(this.#clock.now()).toISOString(),
    };
  }

  /**
   * Wait for the next `device-state:<deviceId>` broadcast whose snapshot
   * satisfies the predicate. Resolves with the snapshot, rejects on timeout.
   *
   * @param {string} deviceId
   * @param {(snapshot: Object) => boolean} predicate
   * @param {number} timeoutMs
   * @returns {Promise<Object>} the matching SessionSnapshot
   */
  waitForStateChange(deviceId, predicate, timeoutMs) {
    if (!deviceId || typeof deviceId !== 'string') {
      return Promise.reject(new Error('deviceId required'));
    }
    if (typeof predicate !== 'function') {
      return Promise.reject(new Error('predicate must be a function'));
    }
    return this.#transport.waitForStateChange(deviceId, predicate, timeoutMs);
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  /**
   * The command, when the item it is for says what may be done to it and that is not in the list.
   * @private
   */
  #withheldByItem(deviceId, envelope, sessionId) {
    const needed = capabilityOfCommand(envelope);
    const names = needed?.group === 'transport' ? TRANSPORT_OFFERS[needed.word] : needed?.group === 'reading' ? [needed.word] : null;
    if (!names) return null;
    const offer = this.#livenessService.activityService?.offerOf(deviceId, needed.group, sessionId) ?? null;
    if (!offer || names.some((name) => offer.includes(name))) return null;
    // Moving an item to another screen starts with a pause here.
    if (needed.word === 'pause' && envelope.params?.moveId && offer.includes('move')) return null;
    return needed;
  }

  /**
   * Serialize the "relevant" portion of an envelope for idempotency
   * comparison. Intentionally excludes `ts` so natural clock drift between
   * client retries doesn't register as a conflict.
   * @private
   */
  #envelopeFingerprint(envelope) {
    const fp = {
      command: envelope.command,
      targetDevice: envelope.targetDevice,
      targetScreen: envelope.targetScreen,
      params: envelope.params ?? {},
    };
    return JSON.stringify(fp);
  }

  /**
   * @private
   * @returns {{ status: 'fresh' | 'replay' | 'conflict', result?: AckResult }}
   */
  #checkIdempotency(commandId, envelope) {
    this.#evictExpiredIdempotency();
    const existing = this.#idempotency.get(commandId);
    if (!existing) return { status: 'fresh' };

    const hash = this.#envelopeFingerprint(envelope);
    if (existing.payloadHash === hash) {
      return { status: 'replay', result: existing.result };
    }
    return { status: 'conflict' };
  }

  /** @private */
  #recordIdempotency(commandId, envelope, result) {
    this.#idempotency.set(commandId, {
      recordedAt: this.#clock.now(),
      payloadHash: this.#envelopeFingerprint(envelope),
      result,
    });
  }

  /** @private */
  #evictExpiredIdempotency() {
    const now = this.#clock.now();
    for (const [commandId, entry] of this.#idempotency) {
      if (now - entry.recordedAt > this.#idempotencyTtlMs) {
        this.#idempotency.delete(commandId);
      }
    }
  }
}

export default SessionControlService;
