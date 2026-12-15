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
 *   - `trigger:<location>:<modality>` (a pattern subscription): a fired
 *     outbound trigger becomes a `trigger` message. Presses that came from HA
 *     are dropped by the bridge, so an HA automation cannot loop.
 *
 * A trigger broadcast names no household, so with several households each one
 * that exposes the trigger hears it.
 *
 * Timing comes from the injected scheduler (`after`, `every`); errors in a
 * refresh or translation are logged and swallowed.
 *
 * @module home-assistant-bridge/composition
 */
import { YamlPairingStore } from './adapters/YamlPairingStore.mjs';
import { HouseholdExposureStore } from './adapters/HouseholdExposureStore.mjs';
import { flattenTriggerCatalog } from './adapters/triggerCatalog.mjs';
import { HomeAssistantBridge } from './application/HomeAssistantBridge.mjs';
import { StreamHub } from './application/StreamHub.mjs';
import { createHomeAssistantBridgeRouter } from './api/bridgeRouter.mjs';

const isTriggerTopic = topic => typeof topic === 'string' && topic.startsWith('trigger:');

/**
 * @param {object} deps
 * @param {object} deps.configService
 * @param {{subscribe: Function, subscribePattern?: Function}} deps.eventBus
 * @param {string} deps.householdId - used when the config lists no households
 * @param {{getCurrentGates: Function, listSubjects: Function}} deps.stateGates - state-gates operations
 * @param {{handleEvent: Function}} deps.triggerDispatchService
 * @param {() => object} deps.getTriggerConfig - the live trigger registry
 * @param {{after: Function, every: Function}} deps.scheduler - IApplicationScheduler
 * @param {{now: () => number}} [deps.clock]
 * @param {object} [deps.logger]
 * @param {number} [deps.refreshWindowMs]
 * @returns {{router: import('express').Router, hub: StreamHub, dispose: () => void}}
 */
export function createHomeAssistantBridgeModule({
  configService, eventBus, householdId, stateGates, triggerDispatchService, getTriggerConfig, scheduler,
  clock = { now: () => Date.now() }, logger = console, refreshWindowMs = 250,
}) {
  if (typeof scheduler?.after !== 'function') throw new TypeError('createHomeAssistantBridgeModule requires scheduler.after');
  if (typeof eventBus?.subscribe !== 'function') throw new TypeError('createHomeAssistantBridgeModule requires eventBus.subscribe');
  const log = logger.child?.({ module: 'home-assistant-bridge' }) ?? logger;
  const now = () => clock.now();
  const exposure = new HouseholdExposureStore({ configService });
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
  const pending = new Map(); // hid -> cancel
  const chains = new Map(); // hid -> the refresh in flight, so refreshes never overlap
  const lastSent = new Map(); // hid -> {uniqueId: JSON of the state sent}

  const refresh = async hid => {
    try {
      const { entities } = await bridge.state(hid);
      if (disposed) return;
      const previous = lastSent.get(hid) ?? {};
      const next = {};
      const changed = {};
      for (const [uniqueId, state] of Object.entries(entities)) {
        next[uniqueId] = JSON.stringify(state);
        if (previous[uniqueId] !== next[uniqueId]) changed[uniqueId] = state;
      }
      lastSent.set(hid, next);
      if (Object.keys(changed).length) hub.send({ type: 'state', entities: changed }, { hid });
    } catch (error) {
      log.error?.('home-assistant-bridge.refresh.failed', { householdId: hid, code: error?.code, error: error?.message });
    }
  };
  const scheduleRefresh = hid => {
    if (disposed || pending.has(hid)) return;
    pending.set(hid, scheduler.after(refreshWindowMs, () => {
      pending.delete(hid);
      if (disposed) return undefined;
      const run = (chains.get(hid) ?? Promise.resolve()).then(() => refresh(hid));
      chains.set(hid, run);
      return run.finally(() => { if (chains.get(hid) === run) chains.delete(hid); });
    }));
  };

  const onGateEvent = envelope => {
    if (disposed) return;
    for (const hid of householdIds()) {
      Promise.resolve()
        .then(() => bridge.translateGateEvent(hid, envelope))
        .then(hint => { if (hint) scheduleRefresh(hid); })
        .catch(error => log.error?.('home-assistant-bridge.gate-event.failed', { householdId: hid, error: error?.message }));
    }
  };
  const onTriggerEvent = (payload, topic) => {
    if (disposed) return;
    for (const hid of householdIds()) {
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
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const unsubscribe of unsubscribes) unsubscribe?.();
      for (const cancel of pending.values()) cancel?.();
      pending.clear();
      hub.close();
    },
  };
}

export default createHomeAssistantBridgeModule;
