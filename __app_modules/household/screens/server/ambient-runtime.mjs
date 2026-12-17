import { AmbientSchedulerService } from './application/ambient/AmbientSchedulerService.mjs';
import { YamlAmbientStateStore } from './adapters/ambient/YamlAmbientStateStore.mjs';
export function createAmbientScheduler({ jobDispatch, loadSchedule, tracker, wakeAndLoadService, deviceService, dataDir, createScheduler, loggerFor }) {
  return new AmbientSchedulerService({ jobDispatch, loadSchedule, tracker, wakeAndLoadService, deviceService,
    stateStore: new YamlAmbientStateStore({ dataDir, logger: loggerFor('ambient-state') }),
    scheduler: createScheduler(), timeZone: 'America/Los_Angeles', logger: loggerFor('ambient-scheduler') });
}

import { AmbienceService } from './application/ambient/AmbienceService.mjs';
import { AmbienceRemote } from './application/ambient/AmbienceRemote.mjs';

/** The service waits through its clock port; a plain clock (Date) gets a timer-backed wait here. */
const withWait = (clock = Date) => (typeof clock.wait === 'function' ? clock : {
  ...clock,
  now: clock.now ?? Date.now,
  wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
});

export function createAmbienceRuntime(ports) {
  const service = new AmbienceService({ ...ports, clock: withWait(ports.clock) });
  let remote = null;
  return {
    service,
    async configured(deviceId) { return (await ports.catalog.load())?.device === deviceId; },
    status() { return remote?.status() ?? { tier: 'art', expiresAt: null }; },
    async configureRemote() {
      const selector = await ports.catalog.load();
      if (!selector?.controller) return null;
      remote = new AmbienceRemote({ selector, service, sessions: ports.sessions, fleet: ports.fleet,
        clock: ports.clock, newId: ports.newId, logger: ports.logger,
        readScreen: async () => {
          const result = await ports.fleet.state(selector.device);
          const current = ports.tracker.current(selector.device);
          const snapshot = ports.sessions.getSnapshot(selector.device);
          const lastSeen = Date.parse(snapshot?.lastSeenAt);
          const fresh = snapshot?.online === true && Number.isFinite(lastSeen)
            && ports.clock.now() - lastSeen <= 15000 && lastSeen <= ports.clock.now();
          return { power: result?.state?.power?.displays?.tv, scene: current?.scene ?? null,
            state: fresh ? snapshot.snapshot?.state : null };
        },
      });
      return remote;
    },
  };
}

// Backend composition consumes these through the screens ambient entry.
export { YamlAmbienceCatalog } from './adapters/ambient/YamlAmbienceCatalog.mjs';
export { startAmbienceReceiver } from './ambienceReceiverLifecycle.mjs';
