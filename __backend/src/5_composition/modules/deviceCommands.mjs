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
import { DevicePackages } from '#adapters/devices/DevicePackages.mjs';
import { TerminalHands } from '#adapters/devices/TerminalHands.mjs';
import * as backgroundService from '#apps/auth/backgroundService.mjs';
import { readService } from '#api/middleware/serviceAccess.mjs';
import { accessModelAuthority } from '../access/accessModelSources.mjs';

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

/** Packages sent for a device, on this server's own disk and never in the household's data. */
export const createDevicePackages = ({ folder }) => new DevicePackages({ folder });

export function createStationOptions({ reports, packages = null, names, manifests, pairs, screens, recoveryRoles, logger }) {
  return { reports, packages, manifests, pairs, screens, recoveryRoles, logger,
    hardware: new StationHardwareService({ reports, names, logger }) };
}

/** `android` is only asked for when a command is sent, so it may be built later than this. */
export function createDeviceCommands({ reports, configService, readHeld, readControls, sessions, android, names = null, logger }) {
  const sink = configService.get?.('logging.remoteSink');
  const base = sink?.enabled ? logStoreBaseFromSinkUrl(sink.url) : null;
  const unread = async () => { throw new Error('The log store is not set up'); };
  return new DeviceCommandService({ reports, logger, terminals: new TerminalHands({ reports }),
    equipment: id => names?.equipment(configService.getDefaultHouseholdId(), id) ?? null,
    isRemote: id => configService.getDeviceConfig?.(id)?.content_control?.provider === 'dayside-android',
    remote: { performAction: (...args) => android().performAction(...args), getScreenshot: id => android().getScreenshot(id),
      readPage: (...args) => android().readPage(...args), useHands: (...args) => android().useHands(...args) },
    nowPlaying: readHeld,
    app: { controls: readControls, run: (deviceId, { by, ...what }) => sessions.activity(deviceId, { ...what, commandId: randomUUID(), origin: { kind: 'device', id: by } }) },
    lastUse: base ? createDeviceUseLog(createLogStoreQuery({ baseUrl: base, timeoutMs: 5_000 })) : unread });
}

/**
 * Answers who is asking, or null. `enforced` says the declared permission was checked before the route ran. Without that
 * a sign-in alone proves nothing: the person must be an administrator, by `scopedAuth` where members have scoped
 * sign-in and by `identify` where they do not.
 */
export function createOperatorCheck({ registry, householdId, enforced = false, scopedAuth = null, identify = () => null }) {
  const isAdministrator = accessModelAuthority({ scopedAuth, checkAuthority: async () => null, householdId });
  const personOf = async req => {
    if (enforced) return req.authIdentity;
    if (!scopedAuth?.routes.enabledFor(req)) return identify(req);
    return (await isAdministrator(req)).allowed ? req.authIdentity : null;
  };
  return async (req) => {
    const person = await personOf(req);
    if (person) return `account:${person.actor?.id ?? 'signed-in'}`;
    if (!registry || req.householdId !== householdId) return null;
    const service = await readService({ backgroundService, registry, householdId, facts: () => ({}),
      path: () => (req.baseUrl + req.path).replace(/^\/api\/v1/, '') }, req);
    return service?.calls.length ? `service:${service.id}` : null;
  };
}
