/**
 * Telling a screen to do something from here (DeviceCommandService), and who may: a signed-in administrator, or the
 * holder of the `device-operator` key, which `dscli device` presents.
 */
import { randomUUID } from 'node:crypto';
import { createLogStoreQuery, logStoreBaseFromSinkUrl } from '#adapters/logging/logStoreQuery.mjs';
import { createDeviceUseLog } from '#adapters/logging/deviceUseLog.mjs';
import { YamlHardwareNamesStore } from '#adapters/persistence/yaml/YamlHardwareNamesStore.mjs';
import { YamlHardwareManifestStore } from '#adapters/persistence/yaml/YamlHardwareManifestStore.mjs';
import { HardwareManifests } from '#apps/devices/services/HardwareManifests.mjs';
import { HardwareNames } from '#apps/devices/services/HardwareNames.mjs';
import { StationHardwareService } from '#apps/devices/services/StationHardwareService.mjs';
import { DeviceCommandService } from '#apps/devices/services/DeviceCommandService.mjs';
import * as backgroundService from '#apps/auth/backgroundService.mjs';
import { readService } from '#api/middleware/serviceAccess.mjs';

/** The household's names for its stations' equipment, shared by the station, Admin and `dscli device`. */
export function createHardwareNames({ reports, dataService, logger }) {
  const store = new YamlHardwareNamesStore({ resolvePath: (path, householdId) => dataService.household.resolvePath(path, householdId) });
  return new HardwareNames({ store, reports, logger });
}

/** What every device can see, shared by whatever receives a device's report and the fleet's hardware list. */
export function createHardwareManifests({ names, dataService, logger }) {
  const store = new YamlHardwareManifestStore({ resolvePath: (path, householdId) => dataService.household.resolvePath(path, householdId) });
  return new HardwareManifests({ store, names, logger });
}

export function createStationOptions({ reports, names, manifests, pairs, screens, recoveryRoles, logger }) {
  return { reports, manifests, pairs, screens, recoveryRoles, logger,
    hardware: new StationHardwareService({ reports, names, logger }) };
}

/** `android` is only asked for when a command is sent, so it may be built later than this. */
export function createDeviceCommands({ reports, configService, readHeld, readControls, sessions, android, names = null, logger }) {
  const sink = configService.get?.('logging.remoteSink');
  const base = sink?.enabled ? logStoreBaseFromSinkUrl(sink.url) : null;
  const unread = async () => { throw new Error('The log store is not set up'); };
  return new DeviceCommandService({ reports, logger,
    equipment: id => names?.equipment(configService.getDefaultHouseholdId(), id) ?? null,
    isRemote: id => configService.getDeviceConfig?.(id)?.content_control?.provider === 'dayside-android',
    remote: { performAction: (...args) => android().performAction(...args), getScreenshot: id => android().getScreenshot(id) },
    nowPlaying: readHeld,
    app: { controls: readControls, run: (deviceId, { by, ...what }) => sessions.activity(deviceId, { ...what, commandId: randomUUID(), origin: { kind: 'device', id: by } }) },
    lastUse: base ? createDeviceUseLog(createLogStoreQuery({ baseUrl: base, timeoutMs: 5_000 })) : unread });
}

/** Answers who is asking, or null. `identify` recognises an administrator while the access rules are not enforced. */
export function createOperatorCheck({ registry, householdId, identify = () => null }) {
  return async (req) => {
    // Under enforcement the declared permission was already checked before the route ran.
    const person = req.authIdentity ?? identify(req);
    if (person) return `account:${person.actor?.id ?? 'signed-in'}`;
    if (!registry || req.householdId !== householdId) return null;
    const service = await readService({ backgroundService, registry, householdId, facts: () => ({}),
      path: () => (req.baseUrl + req.path).replace(/^\/api\/v1/, '') }, req);
    return service?.calls.length ? `service:${service.id}` : null;
  };
}
