/**
 * DeviceLivenessService factory — wires the service into the event bus and
 * holds the app-scoped singleton.
 *
 * Extracted from bootstrap.mjs so unit tests can exercise the wiring logic
 * without pulling in the entire backend composition root.
 *
 * @module 5_composition/modules/deviceLiveness
 */

import { ConfigMediaScreenCatalog } from '#adapters/devices/ConfigMediaScreenCatalog.mjs';
import { DeviceLivenessService } from '#apps/devices/services/DeviceLivenessService.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';

// Only the installation's screen registry can merge a browser or a manually
// added screen. Configured fleet keys are canonical and cannot be merged away.
export function activityDeviceResolver({dataService,configService,logger}) {
  const householdId = configService?.getDefaultHouseholdId?.();
  return id => {
    if (typeof id !== 'string') return id;
    let target = id;
    if (/^(browser|screen):[A-Za-z0-9._-]{1,96}$/.test(id) && dataService && householdId) {
      try {
        const registry = dataService.household.readStrictEntry('media/screens',householdId).value;
        const into = registry?.aliases?.[id]?.into;
        if (typeof into === 'string' && /^(fleet|browser|screen):[A-Za-z0-9._-]{1,96}$/.test(into)) target = into;
      } catch {
        logger?.warn?.('device-activity.registry-unavailable');
        // An unreadable registry never authorizes a different resource.
      }
    }
    return target.replace(/^fleet:/,'');
  };
}

/** @type {DeviceLivenessService | null} */
let instance = null;

/** Boot has taken close to five minutes before; past that, judge anyway. */
const BOOT_GRACE_MAX_MS = 5 * 60 * 1000;

/**
 * Create and start the DeviceLivenessService, wire it into the event bus.
 *
 * @param {Object} config
 * @param {Object} config.eventBus - WebSocketEventBus instance
 * @param {Object} [config.logger]
 * @param {Object} [config.clock] - { now(): number } (defaults to Date)
 * @param {number} [config.offlineTimeoutMs=45000]
 * @param {number} [config.unsureAfterMs=25000]
 * @returns {{ livenessService: DeviceLivenessService }}
 */
export function createDeviceLivenessService(config) {
  const { eventBus, presenceGateway, logger = console, clock, offlineTimeoutMs, unsureAfterMs } = config || {};

  if (!eventBus) {
    throw new Error('createDeviceLivenessService requires eventBus');
  }

  if (instance) {
    logger.warn?.('device-liveness.already_created');
    return { livenessService: instance };
  }

  const householdId = config.configService?.getDefaultHouseholdId?.();
  const { activityRollout } = config;
  const screens = config.configService && new ConfigMediaScreenCatalog({configService:config.configService});
  const livenessService = new DeviceLivenessService({
    acceptsPublisher: id => activityRollout?.canPublish(householdId, id) === true,
    canonicalize: config.canonicalize ?? activityDeviceResolver(config),
    capabilitiesFor: id => screens?.list().some(s => s.screenId === id && s.wakeable) ? ['wake'] : [],
    presenceGateway,
    screens: config.deviceScreens,
    screensFor: config.screensFor,
    switchesFor: config.switchesFor,
    logger,
    clock,
    scheduler: new NodeApplicationScheduler(),
    offlineTimeoutMs,
    unsureAfterMs,
    bootGraceMaxMs: BOOT_GRACE_MAX_MS,
  });

  livenessService.start();

  // Wire into the event bus for replay-on-subscribe (Task 2.3).
  if (typeof eventBus.setLivenessService === 'function') {
    eventBus.setLivenessService(livenessService);
  } else {
    logger.warn?.('device-liveness.bus_missing_setter', {
      note: 'eventBus.setLivenessService not available — replay disabled',
    });
  }

  instance = livenessService;
  return { livenessService };
}

/**
 * Get the DeviceLivenessService singleton (null if not yet created).
 * @returns {DeviceLivenessService | null}
 */
export function getDeviceLivenessService() {
  return instance;
}

/**
 * Stop and tear down the DeviceLivenessService. Safe to call during
 * shutdown or before a test cleanup.
 */
export function stopDeviceLivenessService() {
  if (instance) {
    try {
      instance.stop();
    } catch {
      // swallow — shutdown is best-effort
    }
    instance = null;
  }
}
