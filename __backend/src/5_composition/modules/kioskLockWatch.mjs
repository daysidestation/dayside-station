/**
 * Wires KioskLockWatch and starts it in the prod container only, the gate of the piano-bridge supervisor:
 * a dev backend reads the same devices.yml, so two of them would push everything twice. Elsewhere it is
 * built but not started, and Admin says "Not watched".
 */
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { DAYSIDE_ANDROID_PROVIDER } from '#adapters/devices/DaysideAndroidRemoteAdministrationAdapter.mjs';
import { YamlKioskLockStore } from '#adapters/persistence/yaml/YamlKioskLockStore.mjs';
import { KioskLockWatch } from '#apps/devices/services/KioskLockWatch.mjs';

export function createKioskLockWatch({ isDocker, enableScheduler, dataService, scheduler = new NodeApplicationScheduler(), logger = console, ...deps }) {
  const watch = new KioskLockWatch({ ...deps, scheduler, logger,
    isKiosk: device => device?.content_control?.provider === DAYSIDE_ANDROID_PROVIDER,
    store: new YamlKioskLockStore({ dataService }) });
  if (isDocker && enableScheduler) watch.start();
  else logger.info?.('kiosk.lock.watch_skipped', { reason: 'not the prod container', isDocker, enableScheduler });
  return watch;
}

export default createKioskLockWatch;
