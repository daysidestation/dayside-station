/**
 * Home Assistant bridge composition: builds the stores, the bridge, the SSE
 * hub and the one router mounted at /api/v1/home-assistant, and connects the
 * event bus to the stream.
 *
 * Two bus feeds, both read-only:
 *   - `state-gates`: an envelope that names an exposed gate (or a policy
 *     activation) schedules one refresh per household, coalesced over
 *     `refreshWindowMs`. The refresh reads `bridge.state(hid)` and sends
 *     `{type: 'state', entities}` with only the entities that changed since the
 *     last one sent for that household; nothing changed, nothing is sent.
 *     One refresh runs at a time per household; events during it cause
 *     exactly one more. A read slower than `refreshTimeoutMs` is logged and
 *     released.
 *   - `trigger:<location>:<modality>` (a pattern subscription): a fired
 *     outbound trigger becomes a `trigger` message. Presses that came from HA
 *     are dropped by the bridge, so an HA automation cannot loop.
 *
 * Time alone can change a gate entity: a period ends, a `validUntil` passes.
 * State-gates re-evaluates at those boundaries and publishes, but the stream
 * does not rely on it: each refresh also arms one timer per household (from
 * `scheduler.after`, replacing the last) for the earliest future boundary
 * among the exposed gates, and the timer schedules a refresh. It is cancelled
 * on dispose and when the household's last client is found gone. It is armed
 * by a refresh, so the first one comes from a gate event.
 *
 * A household with no stream attached costs nothing: its events are dropped
 * before any read, and what was last sent is forgotten, so the first refresh
 * after a client attaches carries every exposed entity.
 *
 * A trigger broadcast names no household, so with several households each one
 * that exposes the trigger hears it.
 *
 * Timing comes from the injected scheduler (`after`, `every`, `withDeadline`);
 * errors in a refresh or translation are logged and swallowed.
 *
 * @module home-assistant-bridge/composition
 */
import { YamlPairingStore } from './adapters/YamlPairingStore.mjs';
import { HouseholdExposureStore } from './adapters/HouseholdExposureStore.mjs';
import { flattenTriggerCatalog } from './adapters/triggerCatalog.mjs';
import { HomeAssistantBridge } from './application/HomeAssistantBridge.mjs';
import { StreamHub } from './application/StreamHub.mjs';
import { createHomeAssistantBridgeRouter } from './api/bridgeRouter.mjs';

// setTimeout fires at once past 2^31-1 ms; a later boundary re-arms on fire.
const MAX_TIMER_MS = 2_147_000_000;
const isTriggerTopic = topic => typeof topic === 'string' && topic.startsWith('trigger:');

/**
 * @param {object} deps
 * @param {object} deps.configService
 * @param {{subscribe: Function, subscribePattern?: Function}} deps.eventBus
 * @param {string} deps.householdId - used when the config lists no households
 * @param {{getCurrentGates: Function, listSubjects: Function}} deps.stateGates - state-gates operations
 * @param {{handleEvent: Function}} deps.triggerDispatchService
 * @param {() => object} deps.getTriggerConfig - the live trigger registry
 * @param {{after: Function, every: Function, withDeadline: Function}} deps.scheduler - IApplicationScheduler:
 *   `after` for the refresh window, the boundary timer and (via `withDeadline`) the read timeout;
 *   `every` for the stream's keep-alive ping
 * @param {{now: () => number}} [deps.clock]
 * @param {object} [deps.logger]
 * @param {number} [deps.refreshWindowMs]
 * @param {number} [deps.refreshTimeoutMs] - a state read that takes longer is logged and released
 * @returns {{router: import('express').Router, hub: StreamHub, diagnostics: {inFlightReads: () => number, boundaryTimers: () => number}, dispose: () => void}}
 */
export function createHomeAssistantBridgeModule({
  configService, eventBus, householdId, stateGates, triggerDispatchService, getTriggerConfig, scheduler,
  clock = { now: () => Date.now() }, logger = console, refreshWindowMs = 250, refreshTimeoutMs = 10_000,
}) {
  if (typeof scheduler?.after !== 'function' || typeof scheduler?.withDeadline !== 'function') {
    throw new TypeError('createHomeAssistantBridgeModule requires scheduler.after and scheduler.withDeadline');
  }
  if (typeof eventBus?.subscribe !== 'function') throw new TypeError('createHomeAssistantBridgeModule requires eventBus.subscribe');
  const log = logger.child?.({ module: 'home-assistant-bridge' }) ?? logger;
  const now = () => clock.now();
  const exposure = new HouseholdExposureStore({ configService, logger: log });
  const bridge = new HomeAssistantBridge({ exposure, gates: stateGates, triggers: triggerDispatchService, now, logger: log });
  const hub = new StreamHub({ scheduler });

  const stores = new Map();
  const pairingsFor = hid => {
    let store = stores.get(hid);
    if (!store) {
      store = new YamlPairingStore({ basePath: () => configService.getHouseholdPath('home-assistant-bridge/pairings', hid) });
      stores.set(hid, store);
    }
    return store;
  };
  const householdIds = () => {
    const ids = configService.getAllHouseholdIds?.() ?? [];
    return ids.length ? ids : [householdId];
  };

  let disposed = false;
  // One ender per state read in flight, removed when the read settles:
  // dispose ends them all, so each read's deadline timer is cancelled with it.
  const DISPOSED = Symbol('disposed');
  const inFlight = new Set();
  // hid -> {cancel, running, dirty}: one refresh in flight per household;
  // events during it set `dirty`, which runs exactly one more after it.
  const refreshes = new Map();
  const lastSent = new Map(); // hid -> {uniqueId: JSON of the state sent}
  const boundaries = new Map(); // hid -> cancel of the one boundary timer
  const clearBoundary = hid => {
    boundaries.get(hid)?.();
    boundaries.delete(hid);
  };
  const refreshOf = hid => {
    let entry = refreshes.get(hid);
    if (!entry) refreshes.set(hid, entry = { cancel: null, running: false, dirty: false });
    return entry;
  };
  // Nobody to tell: skip the work, and forget what was sent, so the first
  // refresh after a client attaches sends every exposed entity.
  const listening = hid => {
    if (hub.hasClients(hid)) return true;
    lastSent.delete(hid);
    clearBoundary(hid);
    return false;
  };

  /** bridge.state(hid); a REFRESH_TIMEOUT rejection after refreshTimeoutMs; DISPOSED on dispose. */
  const stateWithin = (hid) => {
    let end = null;
    const ended = new Promise((resolve) => { end = () => resolve(DISPOSED); });
    inFlight.add(end);
    const read = Promise.race([Promise.resolve().then(() => bridge.stateWithNextChange(hid)), ended]);
    return scheduler.withDeadline(read, {
      milliseconds: refreshTimeoutMs,
      errorFactory: () => Object.assign(
        new Error(`State read took longer than ${refreshTimeoutMs} ms`), { code: 'REFRESH_TIMEOUT' },
      ),
    }).finally(() => inFlight.delete(end));
  };

  const refresh = async hid => {
    const state = await stateWithin(hid);
    if (state === DISPOSED || disposed || !listening(hid)) return;
    const { entities, nextChangeAt } = state;
    armBoundary(hid, nextChangeAt);
    const previous = lastSent.get(hid) ?? {};
    const next = {};
    const changed = {};
    for (const [uniqueId, state] of Object.entries(entities)) {
      next[uniqueId] = JSON.stringify(state);
      if (previous[uniqueId] !== next[uniqueId]) changed[uniqueId] = state;
    }
    lastSent.set(hid, next);
    if (Object.keys(changed).length) hub.send({ type: 'state', entities: changed }, { hid });
  };

  // One timer per household for the next time-based change; on fire, a refresh.
  const armBoundary = (hid, at) => {
    clearBoundary(hid);
    if (disposed || typeof at !== 'number' || !Number.isFinite(at)) return;
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, at - now()));
    boundaries.set(hid, scheduler.after(delay, () => {
      boundaries.delete(hid);
      if (disposed || !listening(hid)) return;
      if (now() < at) { armBoundary(hid, at); return; }
      scheduleRefresh(hid);
    }));
  };

  const scheduleRefresh = hid => {
    if (disposed) return;
    const entry = refreshOf(hid);
    if (entry.running) { entry.dirty = true; return; }
    if (entry.cancel) return;
    entry.cancel = scheduler.after(refreshWindowMs, () => {
      entry.cancel = null;
      if (disposed || !listening(hid)) return;
      entry.running = true;
      entry.dirty = false;
      refresh(hid)
        .catch(error => log.error?.('home-assistant-bridge.refresh.failed', { householdId: hid, code: error?.code, error: error?.message }))
        .finally(() => {
          entry.running = false;
          if (entry.dirty) { entry.dirty = false; scheduleRefresh(hid); }
        });
    });
  };

  const onGateEvent = envelope => {
    if (disposed) return;
    for (const hid of householdIds()) {
      if (!listening(hid)) continue;
      Promise.resolve()
        .then(() => bridge.translateGateEvent(hid, envelope))
        .then(hint => { if (hint) scheduleRefresh(hid); })
        .catch(error => log.error?.('home-assistant-bridge.gate-event.failed', { householdId: hid, error: error?.message }));
    }
  };
  const onTriggerEvent = (payload, topic) => {
    if (disposed) return;
    for (const hid of householdIds()) {
      if (!hub.hasClients(hid)) continue;
      Promise.resolve()
        .then(() => bridge.translateTriggerEvent(hid, topic, payload))
        .then(message => { if (message && !disposed) hub.send(message, { hid }); })
        .catch(error => log.error?.('home-assistant-bridge.trigger-event.failed', { householdId: hid, topic, error: error?.message }));
    }
  };

  const unsubscribes = [eventBus.subscribe('state-gates', onGateEvent)];
  if (typeof eventBus.subscribePattern === 'function') {
    unsubscribes.push(eventBus.subscribePattern(isTriggerTopic, onTriggerEvent));
  } else {
    log.warn?.('home-assistant-bridge.triggers.unavailable', { reason: 'eventBus has no subscribePattern' });
  }

  const router = createHomeAssistantBridgeRouter({
    bridge, pairingsFor, hub, exposure,
    gates: stateGates,
    listTriggers: () => flattenTriggerCatalog(getTriggerConfig?.()),
    listSubjects: hid => stateGates.listSubjects(hid),
    now,
    logger: log,
  });

  return {
    router,
    hub,
    /** Counts for diagnostics and the tests' leak checks; not part of the bridge's behaviour. */
    diagnostics: Object.freeze({
      inFlightReads: () => inFlight.size,
      boundaryTimers: () => boundaries.size,
    }),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const end of inFlight) end();
      inFlight.clear();
      for (const unsubscribe of unsubscribes) unsubscribe?.();
      for (const entry of refreshes.values()) entry.cancel?.();
      refreshes.clear();
      for (const cancel of boundaries.values()) cancel();
      boundaries.clear();
      lastSent.clear();
      hub.close();
    },
  };
}

export default createHomeAssistantBridgeModule;
