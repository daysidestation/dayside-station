/**
 * TriggerDispatchService — orchestrates a single trigger event from API to
 * dispatched action. Modality-agnostic via ResolverRegistry (domain service).
 *
 * Config shape (produced by buildTriggerRegistry):
 *   { [modality]: <modality-specific registry slice> }
 *   e.g. {
 *     nfc:   { locations: { [location]: { target, action, auth_token, defaults } }, tags: { [uid]: { global, overrides } } },
 *     state: { locations: { [location]: { target, auth_token, states: { [val]: { action } } } } },
 *   }
 *
 * Auth token is looked up per (modality, location) from
 * config[modality].locations[location].auth_token. This keeps each modality
 * slice self-contained and avoids cross-modality coupling.
 *
 * Layer: APPLICATION (3_applications/trigger). Coordinates auth/debounce
 * (its own concerns) with domain ResolverRegistry, then normalizes the
 * resolved intent to a Response (mapIntentToResponse) and dispatches it via
 * the responseHandlers registry (dispatchResponse) + WS broadcast.
 *
 * The tap's context. A binding with conditions (TagBinding: `when`, `variants`)
 * is judged against `{userId, minuteOfDay, weekday, targetStateOf}`: the actor
 * from `event.meta.actor`, the wall clock in the injected `timezone`, and the
 * target's state through ITargetStateReader. A binding's `require` is checked
 * against what the ingress established (`event.meta.lockState`, and
 * `event.meta.biometric`, set only after a verified proof): `unlock` needs an
 * unlocked phone or a biometric, `biometric` needs a biometric. An event with no
 * such meta (a fixed reader, the GET route) meets neither, so a sticker that
 * requires one fires only from the phone. A refused tap releases its debounce
 * key, so the confirmed retry is not swallowed. Results carry `label` and
 * `phoneResponse` for the phone; `trigger.fired` logs carry `actor` and
 * `transport` when the event has them.
 *
 * Every `trigger.fired` broadcast separates the receipt from the effect:
 *   ok       true when the request was accepted and nothing is known to have failed
 *   receipt  'accepted' (it passed every check) or 'rejected' (seen, not dispatched)
 *   effect   'succeeded', 'failed', 'unconfirmed' (sent, nobody answered) or 'none'
 *   code     why not, when ok is false: a public code, never an exception message
 * An observer that announces a success must read `effect`. The returned result
 * is the caller's receipt and keeps its own shape.
 *
 * @module applications/trigger/TriggerDispatchService
 */

import { ResolverRegistry, UnknownModalityError } from "../domain/services/ResolverRegistry.mjs";
import { dispatchResponse, UnknownResponseKindError } from "./responseHandlers.mjs";
import { scanTimeOf } from "./scanTime.mjs";
import { mapIntentToResponse, UnknownActionError } from "./mapIntentToResponse.mjs";
import { authenticate } from "./guards/authenticate.mjs";
import { authorize } from "./guards/authorize.mjs";
import { gatekeeperStrategies } from "./guards/gatekeeperStrategies.mjs";
import { createDebounce } from "./guards/debounce.mjs";
import { TriggerEvent } from "../domain/TriggerEvent.mjs";
import { canonicalizeNfcUid } from "../domain/nfcUid.mjs";
import { voiceKeyword } from "../domain/services/VoiceResolver.mjs";
import { localClock } from "../domain/services/BindingConditions.mjs";
import { assertTargetStateReader } from "./ports/ITargetStateReader.mjs";

// Own-property lookup: a location called "constructor" or "toString" must be
// LOCATION_NOT_FOUND, not an inherited Object member passed off as config.
const ownLocation = (modalityConfig, location) => {
  const locations = modalityConfig?.locations;
  return locations && Object.hasOwn(locations, location) ? locations[location] : undefined;
};
import { assertTriggerActuationGateway } from "./ports/ITriggerActuationGateway.mjs";
import { pushData, titleCaseId } from '#domains/notification/push/pushText.mjs';

const learnerFailures = new Set([
  'unknown', 'unknown_learner', 'no_handler', 'print_failed', 'launch_failed',
  'reading_session_refused', 'reading_session_failed', 'reading_session_handoff_skipped',
]);

function failedDispatch(response, result) {
  if (result?.ok === false || result?.retryable || result?.cancelled || result?.refused) return true;
  if (response.kind === 'script' && result == null) return true;
  if (response.kind === 'learner' && learnerFailures.has(result?.status)) return true;
  return ['failed', 'refused', 'cancelled'].includes(result?.status);
}

/** What is known about the effect, from the handler's answer. No answer is not a success. */
function effectOf(response, result) {
  if (failedDispatch(response, result)) return 'failed';
  // A learner action answers with a status; the ones that mean failure are named above.
  if (result?.ok === true || (response.kind === 'learner' && result?.status)) return 'succeeded';
  return 'unconfirmed';
}

const REJECTED = Object.freeze({ ok: false, receipt: 'rejected', effect: 'none' });

/** A phone outcome as observers may see it: a reason that is not a plain code stays in the log. */
function publicPhoneOutcome({ phoneOutcome } = {}) {
  if (!phoneOutcome) return {};
  if (phoneOutcome.reason === undefined || /^[A-Za-z0-9_.-]{1,64}$/.test(phoneOutcome.reason)) return { phoneOutcome };
  return { phoneOutcome: { ...phoneOutcome, reason: 'delivery_failed' } };
}

const unavailableActuationGateway = Object.freeze({
  clearDevice() { throw new Error('Trigger actuation unavailable'); },
  openDevice() { throw new Error('Trigger actuation unavailable'); },
  activateScene() { throw new Error('Trigger actuation unavailable'); },
  invokeHomeAction() { throw new Error('Trigger actuation unavailable'); },
  sendTransport() { return { handled: false }; },
  sendNotification() { return undefined; },
  disableAutomation() { return undefined; },
  enableAutomation() { return undefined; },
});

export class TriggerDispatchService {
  #config;
  #contentIdResolver;
  #deps;
  #tagWriter;
  #onUnknownTag;
  #onRepeatedTap;
  #locationLabel;
  #broadcast;
  #logger;
  #debounce;
  #debounceWindowMs;
  #clock;
  #createDispatchId;
  #scheduler;
  #timezone;
  #targetStateReader;

  // Per-(intent.target) HA automation guard suppression. When a trigger
  // fires for one of these targets, we disable the named automation for
  // GUARD_SUPPRESS_DURATION_MS so it doesn't kill the TV mid-wake.
  // The Zombie Wake Guard fires on `binary_sensor.living_room_tv_state -> on`
  // and waits 60s before calling script.living_room_tv_off. By disabling
  // it for 90s when our trigger fires, the wake-and-load cycle (~25s) plus
  // settling completes before re-enable, and the guard's trigger never sees
  // the on-edge that would start the kill timer.
  static #GUARD_AUTOMATIONS_BY_TARGET = {
    'livingroom-tv': 'automation.living_room_tv_zombie_wake_guard',
  };
  static #GUARD_SUPPRESS_DURATION_MS = 90_000;

  #nfcUsage;
  constructor({
    nfcUsage = null,
    config,
    contentIdResolver,
    wakeAndLoadService,
    actuationGateway,
    tagWriter = null,           // NEW
    contentDispatcher = null,
    // First refusal on a content dispatch, plus the D8 end-behaviour
    // suppression. Whitelisted below like everything else — this is the
    // failure with no symptom: a seam in `responseHandlers.content` and an
    // interceptor handed to composition can both be right while nothing
    // connects them, and the book simply plays.
    contentInterceptors = [],
    phoneTargetAvailable = null,
    phoneControl = null,
    startAmbience = null,
    endpointGateway = null,
    learnerActions = null,
    // D9 — told about every NFC tap that resolved to nothing, alongside the
    // observed-registry write and the `notify_unknown` push. It ADDS to those
    // and replaces neither: an unresolvable tag never becomes a content
    // Response, so this is the only point in the pipeline that can tell the
    // screen in front of the child that the book is not known yet.
    onUnknownTag = null,
    // Told about every debounced tap, with what the first one resolved to:
    // `{location, modality, uid, sinceMs, response, unknownTag}`. The tap is
    // still not dispatched. It exists so a surface can show it was heard.
    onRepeatedTap = null,
    // `(location, locationConfig) => string|null` — the room a person would
    // name for a reader location ("Living Room"). Absent or null, the push
    // falls back to a title-cased location id.
    locationLabel = null,
    broadcast,
    logger = console,
    debounceWindowMs = 30000,
    clock = () => Date.now(),
    createDispatchId,
    scheduler,
    // The household timezone (or a function answering it) that `when.time` and
    // `when.days` are read in. Null: the process's own.
    timezone = null,
    // ITargetStateReader for `when.target_state`. Null: no state is known, so a
    // target_state condition never holds.
    targetStateReader = null,
  }) {
    if (typeof createDispatchId !== 'function') throw new Error('TriggerDispatchService requires createDispatchId');
    if (!scheduler?.after) throw new Error('TriggerDispatchService requires scheduler');
    this.#nfcUsage = nfcUsage;
    this.#config = config || {};
    this.#contentIdResolver = contentIdResolver;
    // #deps is an explicit whitelist, not a spread of the constructor args —
    // a dep that is not named here never reaches responseHandlers.
    this.#deps = { wakeAndLoadService, actuationGateway: assertTriggerActuationGateway(actuationGateway || unavailableActuationGateway), contentDispatcher, contentInterceptors, endpointGateway, learnerActions, createDispatchId, logger, phoneTargetAvailable, phoneControl, startAmbience };
    this.#tagWriter = tagWriter;
    this.#onUnknownTag = onUnknownTag;
    this.#onRepeatedTap = onRepeatedTap;
    this.#locationLabel = typeof locationLabel === 'function' ? locationLabel : null;
    this.#broadcast = broadcast || (() => {});
    this.#logger = logger;
    this.#debounceWindowMs = debounceWindowMs;
    this.#debounce = createDebounce({ windowMs: this.#debounceWindowMs });
    this.#clock = clock;
    this.#createDispatchId = createDispatchId;
    this.#scheduler = scheduler;
    this.#timezone = timezone;
    this.#targetStateReader = targetStateReader ? assertTargetStateReader(targetStateReader) : null;
  }

  /** The tap's context for binding conditions (BindingConditions). */
  #bindingContext(event, nowMs) {
    let timezone = null;
    try {
      timezone = typeof this.#timezone === 'function' ? this.#timezone() : this.#timezone;
    } catch (err) {
      this.#logger.warn?.('trigger.timezone.failed', { error: err?.message });
    }
    const reader = this.#targetStateReader;
    return {
      userId: event.meta?.actor?.userId ?? null,
      ...localClock(nowMs, timezone),
      targetStateOf: (deviceId) => {
        if (!reader || !deviceId) return null;
        try {
          return reader.stateOf(deviceId) ?? null;
        } catch (err) {
          this.#logger.warn?.('trigger.target_state.failed', { target: deviceId, error: err?.message });
          return null;
        }
      },
    };
  }

  /** What the event's ingress established, for a binding's `require`. */
  static #unmetRequirement(required, meta) {
    const biometric = meta?.biometric === true;
    const unlocked = biometric || meta?.lockState === 'unlocked';
    if (required === 'biometric' && !biometric) return { code: 'CONFIRMATION_REQUIRED', require: 'biometric' };
    if (required === 'unlock' && !unlocked) return { code: 'UNLOCK_REQUIRED', require: 'unlock' };
    return null;
  }

  /**
   * Re-read the tag bindings after a miss. Resolves true when the re-read
   * succeeded, so the caller resolves again. That is not the same as "the uid
   * is new": a tag named from the unknown-tag prompt already sits in memory as
   * a note-only stub, and curating it into books.yml shows up as an UPDATE.
   * Never throws: a failed re-read is logged and the tap carries on as unknown.
   */
  async #refreshNfcTags(uid, dispatchId, logger = this.#logger) {
    if (typeof this.#tagWriter?.refreshNfcTags !== 'function') return false;
    try {
      const { added = [], updated = 0 } = await this.#tagWriter.refreshNfcTags();
      const known = !!this.#config?.nfc?.tags?.[uid];
      logger.info?.('trigger.registry.refreshed', { value: uid, known, added, updated, dispatchId });
      // Curating a tag leaves its stub in the inbox; clear it now as boot would.
      if (typeof this.#tagWriter.sweepInbox === 'function') {
        Promise.resolve(this.#tagWriter.sweepInbox())
          .then(({ swept = [] } = {}) => {
            if (swept.length) logger.info?.('trigger.inbox.swept', { uids: swept, count: swept.length });
          })
          .catch((err) => logger.warn?.('trigger.inbox.sweep-failed', { error: err?.message }));
      }
      return true;
    } catch (err) {
      logger.warn?.('trigger.registry.refresh-failed', { value: uid, error: err?.message, dispatchId });
      return false;
    }
  }

  #lookupAuthToken(modality, location) {
    return ownLocation(this.#config?.[modality], location)?.auth_token ?? null;
  }

  // Fire-and-forget HA automation suppression. Disable the guard for the
  // configured target now, schedule re-enable in GUARD_SUPPRESS_DURATION_MS.
  // No-op if no mapping or the target isn't covered.
  #suppressGuardForTarget(target, dispatchId) {
    const guardEntity = TriggerDispatchService.#GUARD_AUTOMATIONS_BY_TARGET[target];
    if (!guardEntity) return;
    const actuationGateway = this.#deps.actuationGateway;
    const durationMs = TriggerDispatchService.#GUARD_SUPPRESS_DURATION_MS;
    this.#logger.info?.('trigger.guard.suppressed', { target, guardEntity, durationMs, dispatchId });
    Promise.resolve(actuationGateway.disableAutomation?.(guardEntity)).catch((err) => {
      this.#logger.warn?.('trigger.guard.disable.failed', { target, guardEntity, error: err?.message, dispatchId });
    });
    this.#scheduler.after(durationMs, () => {
      Promise.resolve(actuationGateway.enableAutomation?.(guardEntity)).catch((err) => {
        this.#logger.warn?.('trigger.guard.enable.failed', { target, guardEntity, error: err?.message, dispatchId });
      });
    }, durationMs);
  }

  /**
   * A sender that holds taps and re-sends them (Home Assistant while the app
   * restarts) passes the tap's own id as `options.scanId`. When the first send
   * reached the app and only its answer was lost — a timeout, a reset socket —
   * the re-send carries the same id and gets the first send's result instead of
   * a second dispatch. In flight, it waits for the first; a first send that
   * failed is forgotten, so its re-send runs. The debounce cannot do this: it
   * covers 30 s from the tap, and a held re-send arrives after the restart.
   * In memory, like the debounce, so it does not survive a restart itself.
   */
  async handleEvent(event, options = {}) {
    const scanId = !options.dryRun && typeof options.scanId === 'string' && options.scanId ? options.scanId : null;
    if (!scanId) return this.#handleEventOnce(event, options);

    const now = this.#clock();
    for (const [key, entry] of this.#scans) {
      if (now - entry.at > TriggerDispatchService.#SCAN_ID_TTL_MS) this.#scans.delete(key);
    }
    const key = JSON.stringify([event.location, event.source, options.readerId, scanId]);
    const prior = this.#scans.get(key);
    if (prior) {
      const result = await prior.promise;
      this.#eventLogger(event).info?.('trigger.duplicate', { location: event.location, modality: event.source, value: result?.value ?? null, scanId, dispatchId: result?.dispatchId ?? null });
      return { ...result, duplicate: true };
    }
    const promise = this.#handleEventOnce(event, options);
    this.#scans.set(key, { at: now, promise });
    let result;
    try {
      result = await promise;
    } catch (err) {
      this.#scans.delete(key);
      throw err;
    }
    if (!result?.ok || result.dispatch?.retryable) this.#scans.delete(key);
    return result;
  }

  #scans = new Map();
  static #SCAN_ID_TTL_MS = 10 * 60_000;

  async #handleEventOnce(event, options = {}) {
    const logger = this.#eventLogger(event);
    const location = event.location;
    const modality = event.source;
    const value = event.value;
    const startedAt = this.#clock();
    const dispatchId = this.#createDispatchId();
    // NFC uids canonicalize (case AND separators); everything else only folds
    // case. This is deliberately modality-aware: a barcode may legitimately
    // contain `-` or `_` as part of its value, so stripping separators from one
    // would corrupt it into a different code entirely.
    //
    // It matters beyond lookup — normalizedValue keys the DEBOUNCE below. Left
    // un-canonicalized, one card reported `04_66_9c…` by one reader and
    // `04669C…` by another produced two debounce keys, so a genuine double-tap
    // sailed through as two distinct triggers.
    // Voice values fold to their keyword form ("Play Jazz" → play_jazz) for the
    // same reason: GET /voice/play%20jazz and a transcript "play jazz" are one
    // trigger and must share one debounce key.
    const normalizedValue = modality === 'nfc'
      ? canonicalizeNfcUid(value)
      : modality === 'voice'
        ? voiceKeyword(value)
        : String(value || '').toLowerCase();

    // Modality slice check — must come before auth so unknown modalities get
    // a clear error code rather than a misleading LOCATION_NOT_FOUND.
    const modalityConfig = this.#config?.[modality];
    if (!modalityConfig) {
      logger.warn?.('trigger.fired', { location, modality, value: normalizedValue, registered: false, error: 'unknown-modality' });
      return { ok: false, code: 'UNKNOWN_MODALITY', error: `Unknown modality: ${modality}`, location, modality, value: normalizedValue, dispatchId };
    }

    // Location check within the modality slice.
    const locationConfig = ownLocation(modalityConfig, location);
    if (!locationConfig) {
      logger.warn?.('trigger.fired', { location, modality, value: normalizedValue, registered: false, error: 'location-not-found' });
      return { ok: false, code: 'LOCATION_NOT_FOUND', error: `Unknown location: ${location}`, location, modality, value: normalizedValue, dispatchId };
    }

    const auth = authenticate({ expectedToken: this.#lookupAuthToken(modality, location), providedToken: options.token });
    if (!auth.ok) {
      logger.warn?.('trigger.fired', { location, modality, value: normalizedValue, error: 'auth-failed' });
      return { ok: false, code: 'AUTH_FAILED', error: 'Authentication failed', location, modality, value: normalizedValue, dispatchId };
    }

    // Per-(location, modality, value) debounce. Two failure modes to guard:
    //   (a) HA fires `tag_scanned` 2-3 times per physical tap (sub-second).
    //   (b) Cold-start wake-and-load takes ~25 s with no on-screen feedback,
    //       so users tap again 16-30 s later. Without this guard each scan
    //       spawns a parallel 22-35 s wake-and-load cycle and HA reports
    //       `script.living_room_tv_on: Already running`.
    // 30 s window covers both. Set the key NOW (before dispatching) so
    // concurrent in-flight retries are debounced; success refreshes the key
    // at end (extending the lockout slightly post-success); failure deletes
    // it so the user can retry immediately. dryRun bypasses entirely.
    const dialId = modality === 'phone' && typeof options.phoneDialId === 'string' ? options.phoneDialId : null;
    const debounceWindowMs = locationConfig.debounce_ms ?? this.#debounceWindowMs;
    const debounceKey = JSON.stringify([location, modality, dialId, normalizedValue]);
    if (!options.dryRun) {
      const { debounced, sinceMs, note } = this.#debounce.check(debounceKey, startedAt);
      if (debounced) {
        logger.info?.('trigger.debounced', { location, modality, value: normalizedValue, sinceMs, windowMs: debounceWindowMs, dispatchId });
        try {
          this.#onRepeatedTap?.({
            location, modality, uid: normalizedValue, sinceMs,
            response: note?.response ?? null, unknownTag: note?.unknownTag === true,
          });
        } catch (err) {
          logger.warn?.('trigger.repeated_tap.observer_failed', { location, error: err?.message ?? String(err) });
        }
        return { ok: true, debounced: true, location, modality, value: normalizedValue, dispatchId, sinceMs };
      }
      // Lock the key now so concurrent retries during the 25-s wake-and-load
      // window (which won't see the success-side set until we finish) are
      // properly debounced.
      this.#debounce.set(debounceKey, startedAt, debounceWindowMs);
    }

    // Authorize stage — strategies are resolved from the source's `authorize`
    // policy (gatekeeperStrategies). A source without one is approved.
    if (!options.dryRun) {
      const decision = await authorize({ strategies: gatekeeperStrategies(locationConfig), context: { location, modality, value: normalizedValue } });
      if (!decision.approved) {
        this.#debounce.delete(debounceKey);
        logger.info?.('trigger.denied', { location, modality, value: normalizedValue, reason: decision.reason, dispatchId });
        return { ok: false, code: 'AUTHORIZE_DENIED', error: decision.reason || 'Denied', location, modality, value: normalizedValue, dispatchId };
      }
    }

    const ctx = this.#bindingContext(event, startedAt);
    // Authorization and a registry refresh can each yield to an editor.
    // Compare in the same synchronous turn as every lookup of a pinned phone action.
    const stale = Symbol('stale assignment');
    const resolve = () => {
      if (modality === 'nfc' && options.runRevision !== undefined &&
          this.#tagWriter?.revisionFor?.(normalizedValue) !== options.runRevision) return stale;
      return ResolverRegistry.resolve({
        modality,
        location,
        value,
        registry: this.#config,
        contentIdResolver: this.#contentIdResolver,
        ctx,
      });
    };
    let intent;
    try {
      intent = resolve();
      // The registry is read at boot, so a tag named since then would miss until
      // a restart. On an NFC miss, re-read the files once and try again. The
      // refresh only ever adds, and a failed one leaves the registry as it was,
      // so the worst case is the unknown-tag path below — same as without it.
      if (!intent && modality === 'nfc' && await this.#refreshNfcTags(normalizedValue, dispatchId, logger)) {
        intent = resolve();
      }
    } catch (err) {
      const code = err instanceof UnknownModalityError ? 'UNKNOWN_MODALITY' : 'INVALID_INTENT';
      logger.error?.('trigger.fired', { location, modality, value: normalizedValue, error: err.message, dispatchId });
      this.#emit(location, modality, { location, modality, value: normalizedValue, dispatchId, ...REJECTED, code, ...TriggerDispatchService.#transportOf(event) });
      return { ok: false, code, error: err.message, location, modality, value: normalizedValue, dispatchId };
    }

    if (intent === stale) {
      if (!options.dryRun) this.#debounce.delete(debounceKey);
      return { ok: false, code: 'STALE_REVISION', dispatchId };
    }

    const kind = modality === 'nfc' ? this.#tagWriter?.describeNfcTag?.(normalizedValue)?.kind : null;
    const recordUse = outcome => modality === 'nfc' && !options.dryRun && this.#nfcUsage?.recordUse({
      uid: normalizedValue, reader: options.readerId ?? event.meta?.actor?.deviceId ?? location,
      eventId: event.meta?.tapId ?? options.scanId ?? dispatchId, outcome, atMs: this.#clock(),
      kind: kind === 'sticker' ? 'action' : kind,
    });

    // Log lines name the actor and transport; trigger.fired broadcasts reach
    // every subscriber, so they name the transport only.
    const baseFields = { location, modality, value: normalizedValue, registered: !!intent, dispatchId };
    const baseLog = { ...baseFields, ...TriggerDispatchService.#who(event) };
    const baseEvent = { ...baseFields, ...TriggerDispatchService.#transportOf(event) };

    if (!intent) {
      if (modality === 'nfc') {
        await this.#handleUnknownNfc(location, normalizedValue, locationConfig, logger);
      }
      logger.info?.('trigger.fired', { ...baseLog, error: 'trigger-not-registered' });
      this.#emit(location, modality, { ...baseEvent, ...REJECTED, code: 'TRIGGER_NOT_REGISTERED' });
      // Extend debounce to the unknown branch so HA's 2-3 duplicate fires
      // per physical tap collapse to a single placeholder write + notify.
      this.#debounce.set(debounceKey, this.#clock(), debounceWindowMs, { unknownTag: modality === 'nfc' });
      return { ok: false, code: 'TRIGGER_NOT_REGISTERED', error: `Trigger not registered: ${normalizedValue}`, location, modality, value: normalizedValue, dispatchId };
    }

    // A binding that refuses this tap: outside its `when`, or a `require` the
    // ingress has not met. Nothing fires, and the debounce key is released so
    // the retry (unlocked, or with a proof) goes through.
    const binding = intent.binding ?? null;
    const phoneFields = { label: binding?.label ?? null, phoneResponse: binding?.phoneResponse ?? null, home: binding?.home ?? null };
    const refusal = intent.refused
      ? { code: intent.refused, require: null }
      : TriggerDispatchService.#unmetRequirement(binding?.require ?? 'none', event.meta);
    if (refusal) {
      this.#debounce.delete(debounceKey);
      if (!['UNLOCK_REQUIRED', 'CONFIRMATION_REQUIRED'].includes(refusal.code)) await recordUse('failed');
      logger.info?.('trigger.fired', { ...baseLog, ok: false, code: refusal.code, ...(refusal.require ? { require: refusal.require } : {}) });
      this.#emit(location, modality, { location, modality, value: normalizedValue, registered: true, dispatchId, ...REJECTED, code: refusal.code, ...TriggerDispatchService.#transportOf(event) });
      return {
        ok: false, code: refusal.code, error: refusal.code === 'CONDITION_NOT_MET' ? 'Condition not met' : `Requires ${refusal.require}`,
        ...(refusal.require ? { require: refusal.require } : {}),
        location, modality, value: normalizedValue, dispatchId, ...phoneFields,
      };
    }
    if (binding) {
      const { binding: _binding, ...plain } = intent;
      intent = plain;
    }

    // Normalize resolver output to a Response. NFC/state resolvers return an
    // intent ({action,...}); the barcode resolver returns a (frozen) Response
    // directly. Never mutate the resolver output — build a new object below.
    let response;
    try {
      response = intent.kind ? intent : mapIntentToResponse(intent);
    } catch (err) {
      const code = err instanceof UnknownActionError ? 'UNKNOWN_ACTION' : 'INVALID_INTENT';
      // An action nothing can map is, from the tap's point of view, exactly a
      // tag nobody registered: nothing happens. So give it the same treatment —
      // placeholder write and notify_unknown push — instead of an error that
      // reaches only the log. Without this the unmappable case was WORSE than
      // the unregistered one, because this return sits BELOW the `if (!intent)`
      // branch that does both. (The debounce key is already set before
      // resolution, so repeat taps collapse either way; refreshing it here just
      // keeps the two branches identical.)
      //
      // It matters most for an action configured before its handler ships: the
      // arming event is a one-line YAML edit to a reader in a tree shared with
      // prod, which no test observes and no code comment reaches.
      if (modality === 'nfc') {
        await this.#handleUnknownNfc(location, normalizedValue, locationConfig, logger);
        this.#debounce.set(debounceKey, this.#clock(), debounceWindowMs, { unknownTag: true });
      }
      await recordUse('failed');
      logger.error?.('trigger.fired', { ...baseLog, error: err.message, code });
      this.#emit(location, modality, { ...baseEvent, ...REJECTED, code });
      return { ok: false, code, error: err.message, location, modality, value: normalizedValue, dispatchId };
    }

    // Derive a human-readable action + target for logging across every kind.
    const logAction = response.expression?.action ?? response.op ?? response.command ?? response.action ?? response.kind;
    const target = response.target ?? null;
    const summary = { location, modality, value: normalizedValue, action: logAction, target, dispatchId };
    // The trigger.fired broadcasts name the event's transport, so a listener
    // that fired the trigger itself (the Home Assistant bridge) tells its own
    // press from a tap and does not echo it. Broadcasts only: the returned
    // result keeps its shape.
    const via = TriggerDispatchService.#transportOf(event);

    if (options.dryRun) {
      logger.info?.('trigger.fired', { ...baseLog, action: logAction, target, dryRun: true });
      this.#emit(location, modality, { ...summary, ...via, ok: true, receipt: 'accepted', effect: 'none', dryRun: true });
      return { ok: true, dryRun: true, ...summary, ...phoneFields, response };
    }

    // A repeat that lands while this dispatch is still running is debounced too,
    // and its observer needs to know what it repeats.
    this.#debounce.set(debounceKey, startedAt, debounceWindowMs, { response });

    // Suppress the Zombie Wake Guard (or any per-target guard) for the duration
    // of the wake-and-load cycle. Fire-and-forget — don't block dispatch on it.
    //
    // CONTENT ONLY. The guard exists because wake-and-load takes ~25s and the
    // automation would kill the TV mid-wake; nothing else here wakes a target.
    // Applied unconditionally it fired on the learner refusal too — the living
    // room's `livingroom-tv` is the one guarded target — so the tap whose whole
    // promise is that it changes nothing disabled a TV safety automation for 90
    // seconds. A refusal must not reach Home Assistant.
    const notifyPhone = (observer, event) => {
      if (typeof observer !== 'function') return;
      const failed = () => logger.warn?.('trigger.phone.feedback_failed', { dispatchId });
      try {
        Promise.resolve(observer(event)).catch(failed);
      } catch {
        failed();
      }
    };
    if (modality === 'phone') {
      notifyPhone(options.onPhoneResolved, { dispatchId, target, kind: response.kind, action: logAction });
    }

    try {
      const dispatchResult = await dispatchResponse({ ...response, dispatchId, ...(dialId ? { requirePlaybackConfirmation: true } : {}) }, {
        ...this.#deps, logger, modality, scan: scanTimeOf(options.scanId, startedAt),
        beforeContentLoad: (device, id) => this.#suppressGuardForTarget(device, id),
        onPhoneContentFound: modality === 'phone' && typeof options.onPhoneContentFound === 'function'
          ? () => notifyPhone(options.onPhoneContentFound, { dispatchId })
          : undefined,
      });
      const elapsedMs = this.#clock() - startedAt;
      // A handler that ANSWERS instead of throwing can still have failed, and
      // the release-on-failure below is reachable only by a thrown error. So a
      // handler is allowed to say so: `retryable` releases the same lockout the
      // catch does. Without it a learner action whose receipt says "Try
      // scanning again" locks the child out for the full window, and the retry
      // it asked for is swallowed with the handler never invoked.
      if (dispatchResult?.retryable) this.#debounce.delete(debounceKey);
      else this.#debounce.set(debounceKey, this.#clock(), debounceWindowMs, { response });
      const phoneOutcome = modality === 'phone'
        ? { phoneOutcome: classifyPhoneOutcome(response, dispatchResult) }
        : {};
      const effect = effectOf(response, dispatchResult);
      const failed = modality === 'nfc' && effect === 'failed';
      // A household reader still receives the handler's receipt (including
      // retry instructions). A phone must never turn a refusal into "Done".
      const result = failed && event.meta?.transport === 'phone'
        ? { ok: false, code: 'DISPATCH_FAILED' } : { ok: true };
      logger.info?.('trigger.fired', { ...baseLog, action: logAction, target, ...result, effect, ...phoneOutcome, elapsedMs });
      this.#emit(location, modality, {
        ...summary, ...via, ok: effect !== 'failed', receipt: 'accepted', effect,
        ...(effect === 'failed' ? { code: 'DISPATCH_FAILED' } : {}), ...publicPhoneOutcome(phoneOutcome),
      });
      await recordUse(failed ? 'failed' : 'dispatched');
      return { ...result, ...summary, ...phoneFields, ...phoneOutcome, dispatch: dispatchResult, elapsedMs };
    } catch (err) {
      const elapsedMs = this.#clock() - startedAt;
      // On failure, ensure no debounce entry persists — user should be
      // able to retry without waiting out the window.
      this.#debounce.delete(debounceKey);
      const code = (err instanceof UnknownResponseKindError || err instanceof UnknownActionError) ? 'UNKNOWN_ACTION' : 'DISPATCH_FAILED';
      logger.error?.('trigger.fired', { ...baseLog, action: logAction, target, ok: false, error: err.message, code, elapsedMs });
      this.#emit(location, modality, { ...summary, ...via, ok: false, receipt: 'accepted', effect: 'failed', code });
      await recordUse('failed');
      return { ok: false, code, error: err.message, ...summary, ...phoneFields, elapsedMs };
    }
  }

  #eventLogger(event) {
    if (event.source !== 'nfc' || event.meta?.transport !== 'phone') return this.#logger;
    const uid = canonicalizeNfcUid(event.value);
    return Object.fromEntries(['debug', 'info', 'warn', 'error'].map(level => [level, (name, fields = {}) => {
      const { value, uid: rawUid, uids, added, ...safe } = fields;
      for (const [key, field] of Object.entries(safe)) {
        if (typeof field === 'string' && uid && field.toLowerCase().includes(uid)) safe[key] = '[redacted]';
      }
      if (Array.isArray(added)) safe.addedCount = added.length;
      return this.#logger[level]?.(name, safe);
    }]));
  }

  /** The transport of an event, for trigger.fired broadcasts; empty for an event without one. Never the actor. */
  static #transportOf(event) {
    return typeof event?.meta?.transport === 'string' ? { transport: event.meta.transport } : {};
  }

  /** The actor and transport of an event, for its log lines; empty for an event without them. */
  static #who(event) {
    const out = {};
    const actor = event?.meta?.actor;
    if (actor && typeof actor === 'object') out.actor = { userId: actor.userId ?? null, deviceId: actor.deviceId ?? null };
    if (typeof event?.meta?.transport === 'string') out.transport = event.meta.transport;
    return out;
  }

  dispatchVerified({ sender, target, eventId, operation }, effect) {
    if (!sender.verifyWorkload) return effect();
    if (!sender.dispatchVerified || !target.id) return { ok: false, code: 'AUTHORIZE_DENIED' };
    return sender.dispatchVerified({ sender, target, eventId, operation }, effect);
  }

  async handleTrigger(location, modality, value, options = {}) {
    return this.handleEvent(TriggerEvent.create({ source: modality, location, value }), options);
  }

  #emit(location, modality, payload, type = 'trigger.fired') {
    // Payload's `modality` field is the trigger source (nfc, barcode, etc.).
    // The outer `type` is the event kind that subscribers listen for.
    // Topic stays `trigger:<location>:<modality>` as a routing key.
    this.#broadcast({ topic: `trigger:${location}:${modality}`, ...payload, type });
  }

  /**
   * Set the freeform `note:` field on a tag entry. Idempotent upsert via
   * the injected tagWriter. Used by the iOS Companion REPLY action that
   * routes through HA → PUT /api/v1/trigger/<loc>/<modality>/<value>/note.
   *
   * @param {string} location
   * @param {string} modality   only 'nfc' supported today
   * @param {string} value      tag UID (will be lowercased)
   * @param {string} note       freeform user-supplied name (1..200 chars)
   * @param {Object} [options]
   * @param {string} [options.token] auth token for the location, if configured
   */
  async setNote(location, modality, value, note, options = {}) {
    if (modality !== 'nfc') {
      return { ok: false, code: 'UNSUPPORTED_MODALITY', error: `setNote only supports nfc modality (got "${modality}")` };
    }

    const locationConfig = ownLocation(this.#config?.nfc, location);
    if (!locationConfig) {
      return { ok: false, code: 'LOCATION_NOT_FOUND', error: `Unknown location: ${location}` };
    }

    const authToken = locationConfig.auth_token ?? null;
    if (authToken && authToken !== options.token) {
      return { ok: false, code: 'AUTH_FAILED', error: 'Authentication failed' };
    }

    if (typeof note !== 'string' || note.length === 0 || note.length > 200) {
      return { ok: false, code: 'INVALID_NOTE', error: 'note must be a non-empty string of at most 200 characters' };
    }

    if (!this.#tagWriter) {
      return { ok: false, code: 'NOTE_WRITE_FAILED', error: 'tagWriter not configured' };
    }

    const normalizedValue = String(value).toLowerCase();
    const scannedAtIfNew = this.#formatScannedAt(this.#clock());

    try {
      const result = await this.#tagWriter.setNfcNote(normalizedValue, note, scannedAtIfNew);
      if (result.observationErrorCode) {
        this.#logger.error?.('trigger.observed_recorded.failed', {
          location, uid: normalizedValue, code: result.observationErrorCode, source: 'note',
        });
      }
      this.#emit(location, modality, {
        location, modality, value: normalizedValue, note,
      }, 'trigger.note_set');
      this.#logger.info?.('trigger.note_set', { location, modality, value: normalizedValue, created: result.created });
      return { ok: true, location, modality, value: normalizedValue, note, created: result.created };
    } catch (err) {
      this.#logger.error?.('trigger.note_set.failed', { location, modality, value: normalizedValue, error: err.message });
      return { ok: false, code: 'NOTE_WRITE_FAILED', error: err.message };
    }
  }

  /**
   * Handle a scan of an NFC tag that didn't resolve. Lifecycle is derived
   * from the current YAML entry (no explicit pending flag). Notification
   * failures are logged but never fail the GET response.
   *
   * - state 0 (no entry):           write placeholder + notify (if configured)
   * - state 1 (placeholder, no note): notify (if configured), no write
   * - state 2 (has note, no intent): silent (caller already broadcasts)
   *
   * State 3 is unreachable here — the resolver would have produced an intent.
   */
  async #handleUnknownNfc(location, uid, locationConfig, logger = this.#logger) {
    // FIRST, and above every early return below. The "named but unmapped" tag
    // returns out of the registry write two lines down, and there is still a
    // child standing at the reader who tapped a book. Wrapped because this
    // runs on the tap path with nothing to await it, and the observer is a
    // courtesy — the registry write and the push are the part that gets the
    // book enrolled, and neither may be lost to it.
    try {
      this.#onUnknownTag?.({ location, uid, modality: 'nfc' });
    } catch (err) {
      logger.warn?.('trigger.unknown_tag.observer_failed', {
        location, uid, error: err?.message ?? String(err),
      });
    }

    const entry = this.#config?.nfc?.tags?.[uid];
    const hasNote = typeof entry?.global?.note === 'string' && entry.global.note.length > 0;
    if (entry && hasNote) return;

    if (this.#tagWriter) {
      try {
        await this.#tagWriter.recordObserved(uid, this.#formatScannedAt(this.#clock()));
        logger.debug?.('trigger.observed_recorded', { location, uid });
      } catch (err) {
        logger.error?.('trigger.observed_recorded.failed', { location, uid, error: err.message });
      }
    }

    const notifyService = locationConfig.notify_unknown;
    if (!notifyService) return;

    let where = null;
    try {
      where = this.#locationLabel?.(location, locationConfig) ?? null;
    } catch (err) {
      logger.warn?.('trigger.notify.label_failed', { location, error: err?.message ?? String(err) });
    }
    // The uid rides only in the tag and the reply action (the reply handler
    // parses `NFC_REPLY|location|uid`); the visible text names the room.
    // Re-tapping the same unknown card replaces its card without ringing.
    const payload = {
      title: `🏷️ New tag tapped — ${where || titleCaseId(location) || 'a reader'}`,
      message: 'Tap "Add note" to name it',
      data: pushData({
        tag: `nfc-${uid}`,
        alertOnce: true,
        actions: [{
          action: `NFC_REPLY|${location}|${uid}`,
          title: 'Add note',
          behavior: 'textInput',
          textInputButtonTitle: 'Save',
          textInputPlaceholder: 'Tag name',
        }],
      }),
    };
    try {
      await this.#deps.actuationGateway.sendNotification(notifyService, payload);
    } catch (err) {
      logger.error?.('trigger.notify.failed', { location, uid, service: notifyService, error: err.message });
    }
  }

  #formatScannedAt(ms) {
    return new Date(ms).toLocaleString('sv-SE', { hour12: false });
  }
}

export default TriggerDispatchService;

function classifyPhoneOutcome(response, result) {
  if (result?.cancelled) return { status: 'refused', reason: 'cancelled' };
  if (result?.refused || result?.ok === false || result?.claimed || result?.ok !== true) {
    return { status: 'refused', reason: result?.reason ?? result?.refusal ?? result?.code ?? 'delivery_failed' };
  }
  if (response.kind === 'phone-control') return { status: 'executed' };
  // Delivered. `accepted`: the target itself acknowledged the request (not
  // just a page loaded or a broadcast sent). `playbackReport: none`: no
  // playback report will follow. Together they let the indicator confirm an
  // action whose result the target cannot report, without a false failure.
  return {
    status: 'delivered',
    ...(result.commandAcknowledged === true ? { accepted: true } : {}),
    ...(result.playbackReport === 'none' ? { playbackReport: 'none' } : {}),
  };
}
