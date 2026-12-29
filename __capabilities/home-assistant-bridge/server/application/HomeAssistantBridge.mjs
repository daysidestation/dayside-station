/**
 * HomeAssistantBridge: what one household shows Home Assistant, and the two
 * directions of traffic. State gates go out read-only as binary sensors;
 * triggers go out as `event` entities (outbound) and come in as `button`
 * presses (inbound). HA writes nothing to state gates.
 *
 * Exposure is read on every call, so an edit in Admin applies without a
 * restart. Gate events become a `refresh` hint rather than entity state: the
 * stream re-reads `state()`, so nothing here depends on the inside of a
 * transition beyond which gate it names.
 *
 * Loop safety: a press from HA fires a TriggerEvent whose meta names the
 * `home-assistant` transport, device-dispatch copies it onto the
 * `trigger.fired` broadcast, and `translateTriggerEvent` drops it. An HA
 * automation that presses the button when the event fires cannot loop.
 *
 * @module home-assistant-bridge/application/HomeAssistantBridge
 */
import { gateEntityState, nextGateChangeAt } from '../domain/entities.mjs';
import { TriggerEvent } from '../../../device-dispatch/server/domain/TriggerEvent.mjs';
import { canonicalizeNfcUid } from '../../../device-dispatch/server/domain/nfcUid.mjs';
import { voiceKeyword } from '../../../device-dispatch/server/domain/services/VoiceResolver.mjs';
import { MissingResourceError, AuthorizationError, SemanticApplicationError } from '#apps/common/errors/SemanticErrors.mjs';

export const TRANSPORT = 'home-assistant';
const RATE_LIMIT_MS = 2_000;
const REFRESH_GATES = Object.freeze({ type: 'refresh', scope: 'gates' });

const NO_LOGGER = Object.freeze({});

/** A press within the per-trigger window. Transport-neutral; the router answers 429. */
export class TriggerRateLimitedError extends SemanticApplicationError {
  constructor(retryAfterMs) {
    super('Trigger was pressed less than 2 s ago', { code: 'TRIGGER_RATE_LIMITED' });
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}
const sameSubject = (a, b) => a?.kind === b?.kind && a?.id === b?.id;

/**
 * A trigger value in the form device-dispatch broadcasts it: NFC uids lose
 * their separators, voice values become keywords ("Play Jazz" → play_jazz),
 * everything else folds case. Mirrors the top of TriggerDispatchService.
 */
function dispatchValue(type, value) {
  if (type === 'nfc') return canonicalizeNfcUid(value);
  if (type === 'voice') return voiceKeyword(value);
  return String(value ?? '').toLowerCase();
}

/** The `(gateId, subject)` a state-gates envelope names, or null. */
function gateNamedBy(envelope) {
  const { kind, payload } = envelope;
  if (kind === 'GateStateChanged') return { gateId: payload?.gateId, subject: payload?.subject };
  if (kind === 'StateRetired' && payload?.observationKind === 'gate') return { gateId: payload.gateId, subject: payload.subject };
  if (kind === 'StateObservation' && payload?.observationKind === 'gate') return { gateId: payload.current?.gateId, subject: payload.current?.subject };
  return null;
}

/** `trigger:<location>:<modality>`; a location may itself contain ':'. */
function parseTriggerTopic(topic) {
  if (typeof topic !== 'string' || !topic.startsWith('trigger:')) return null;
  const rest = topic.slice('trigger:'.length);
  const cut = rest.lastIndexOf(':');
  if (cut <= 0 || cut === rest.length - 1) return null;
  return { location: rest.slice(0, cut), type: rest.slice(cut + 1) };
}

export class HomeAssistantBridge {
  #exposure; #gates; #triggers; #now; #logger;
  #lastPress = new Map();

  /**
   * @param {object} deps
   * @param {{load(hid): Promise<object>}} deps.exposure - normalized exposure
   * @param {{getCurrentGates(hid): Promise<object>}} deps.gates - state-gates query
   * @param {{handleEvent(event, options?): Promise<object>}} deps.triggers - device-dispatch
   * @param {() => number} deps.now - epoch ms
   * @param {{error?: Function}} [deps.logger]
   */
  constructor({ exposure, gates, triggers, now, logger }) {
    if (typeof exposure?.load !== 'function') throw new TypeError('HomeAssistantBridge requires exposure.load');
    if (typeof gates?.getCurrentGates !== 'function') throw new TypeError('HomeAssistantBridge requires gates.getCurrentGates');
    if (typeof triggers?.handleEvent !== 'function') throw new TypeError('HomeAssistantBridge requires triggers.handleEvent');
    if (typeof now !== 'function') throw new TypeError('HomeAssistantBridge requires now');
    this.#exposure = exposure;
    this.#gates = gates;
    this.#triggers = triggers;
    this.#now = now;
    this.#logger = logger ?? NO_LOGGER;
  }

  async manifest(hid) {
    const exposure = await this.#exposure.load(hid);
    const { definitions = [] } = await this.#gates.getCurrentGates(hid);
    const known = new Set(definitions.map(d => d.id));
    const entities = [];
    const skipped = [];
    for (const g of exposure.gates) {
      if (!known.has(g.id)) { skipped.push({ uniqueId: g.uniqueId, reason: 'GATE_NOT_IN_POLICY' }); continue; }
      entities.push({ platform: 'binary_sensor', uniqueId: g.uniqueId, name: g.name, gateId: g.id, subject: { ...g.subject } });
    }
    const trigger = (platform, t) => ({ platform, uniqueId: t.uniqueId, name: t.name, location: t.location, type: t.type, value: t.value });
    for (const t of exposure.triggers) if (t.inbound) entities.push(trigger('button', t));
    for (const t of exposure.triggers) if (t.outbound) entities.push(trigger('event', t));
    return { device: { name: 'Dayside Station', identifiers: [hid] }, entities, skipped };
  }

  async state(hid) {
    const { revision, entities } = await this.stateWithNextChange(hid);
    return { revision, entities };
  }

  /**
   * `state()` plus `nextChangeAt`: the earliest future instant (epoch ms) at
   * which an exposed gate's entity can change on time alone (a validUntil, a
   * period end, a newer period's start), or null. For the stream's timer;
   * HA's /state does not carry it.
   */
  async stateWithNextChange(hid) {
    const exposure = await this.#exposure.load(hid);
    const { currentRevision = null, items = [] } = await this.#gates.getCurrentGates(hid);
    const evaluations = items.map(item => item.evaluation).filter(Boolean);
    const now = this.#now();
    const entities = {};
    let nextChangeAt = null;
    for (const g of exposure.gates) {
      entities[g.uniqueId] = gateEntityState(evaluations, g.id, g.subject, now);
      const at = nextGateChangeAt(evaluations, g.id, g.subject, now);
      if (at !== null && (nextChangeAt === null || at < nextChangeAt)) nextChangeAt = at;
    }
    return { revision: currentRevision, entities, nextChangeAt };
  }

  /**
   * Checks the press, then starts the dispatch without waiting for it: a
   * wake-and-load can take 25 s, and HA's button call should not. HA gets
   * the 202 and nothing more: a press from HA is not echoed back as the
   * trigger's event (see loop safety above), and a dispatch failure is only
   * logged here.
   *
   * @throws {MissingResourceError} TRIGGER_NOT_EXPOSED
   * @throws {AuthorizationError} TRIGGER_NOT_INBOUND
   * @throws {TriggerRateLimitedError} TRIGGER_RATE_LIMITED, with retryAfterMs
   * @returns {Promise<{accepted: true}>}
   */
  async fireTrigger(hid, uniqueId) {
    const exposure = await this.#exposure.load(hid);
    const t = exposure.triggers.find(item => item.uniqueId === uniqueId);
    if (!t) throw new MissingResourceError('Trigger is not exposed to Home Assistant', { code: 'TRIGGER_NOT_EXPOSED' });
    if (!t.inbound) throw new AuthorizationError('Trigger does not accept presses from Home Assistant', { code: 'TRIGGER_NOT_INBOUND' });

    const now = this.#now();
    for (const [key, at] of this.#lastPress) if (now - at >= RATE_LIMIT_MS) this.#lastPress.delete(key);
    const key = `${hid}\u0000${uniqueId}`;
    const last = this.#lastPress.get(key);
    if (last !== undefined && now - last < RATE_LIMIT_MS) throw new TriggerRateLimitedError(RATE_LIMIT_MS - (now - last));
    this.#lastPress.set(key, now);

    const event = TriggerEvent.create({ source: t.type, location: t.location, value: t.value, meta: { transport: TRANSPORT } });
    const context = { householdId: hid, uniqueId, location: t.location, type: t.type };
    const failed = error => this.#logger.error?.('home-assistant-bridge.trigger.failed', {
      ...context, error: error?.message ?? String(error),
    });
    // The dispatcher reports most failures, and a debounced press, as a result
    // rather than by throwing; log those too, since HA has already had its 202.
    const settled = result => {
      if (result?.ok === false) {
        this.#logger.error?.('home-assistant-bridge.trigger.failed', {
          ...context, code: result.code ?? null, error: result.error ?? result.message ?? null,
        });
      } else if (result?.debounced) {
        this.#logger.warn?.('home-assistant-bridge.trigger.debounced', context);
      }
    };
    try {
      Promise.resolve(this.#triggers.handleEvent(event, {})).then(settled, failed);
    } catch (error) {
      failed(error);
    }
    return { accepted: true };
  }

  async translateGateEvent(hid, envelope) {
    if (!envelope || typeof envelope.transitionId !== 'string') return null;
    if (!envelope.transitionId.startsWith(`state-gates:${hid}:`)) return null;
    const exposure = await this.#exposure.load(hid);
    if (envelope.kind === 'PolicyGraphActivated') return exposure.gates.length ? { ...REFRESH_GATES } : null;
    const named = gateNamedBy(envelope);
    if (!named) return null;
    const exposed = exposure.gates.some(g => g.id === named.gateId && sameSubject(g.subject, named.subject));
    return exposed ? { ...REFRESH_GATES } : null;
  }

  async translateTriggerEvent(hid, topic, payload) {
    const route = parseTriggerTopic(topic);
    if (!route || payload?.type !== 'trigger.fired') return null;
    // HA hears that something happened, so an accepted request is not enough.
    if (payload.ok !== true || payload.effect !== 'succeeded' || payload.dryRun) return null;
    if (payload.transport === TRANSPORT) return null;
    const exposure = await this.#exposure.load(hid);
    const value = dispatchValue(route.type, payload.value);
    const t = exposure.triggers.find(item => item.outbound && item.location === route.location
      && item.type === route.type && dispatchValue(item.type, item.value) === value);
    if (!t) return null;
    return {
      type: 'trigger',
      uniqueId: t.uniqueId,
      data: { location: route.location, type: route.type, value: payload.value, action: payload.action ?? null, target: payload.target ?? null },
    };
  }
}
export default HomeAssistantBridge;
