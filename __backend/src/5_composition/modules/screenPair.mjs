/**
 * Two screens in one room (ScreenPairService), from the household's device file. The TV's record names the other:
 *
 *   pair: { with: <device id>, display: <its display's id> }
 */
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { ScreenPairService } from '#apps/devices/services/ScreenPairService.mjs';
import { SCREEN_PAIR_TOPIC } from '#shared-contracts/media/topics.mjs';

/** The pairs in a household's device file. One that names no other device or no display is left out. */
export function screenPairs(devices = {}) {
  return Object.entries(devices ?? {}).flatMap(([tv, record]) => {
    const { with: monitor, display } = record?.pair ?? {};
    return devices[monitor] && monitor !== tv && record.device_control?.displays?.[display] ? [{ tv, monitor, display }] : [];
  });
}

export function createScreenPairs({ grants, configService, deviceService, activityService, sessions, reports, eventBus, logger }) {
  const service = new ScreenPairService({
    grants,
    pairs: () => screenPairs(configService.getHouseholdDevices()?.devices),
    readPower: async id => (await deviceService.get(id)?.getState())?.power?.displays,
    readReport: id => reports.latest(id),
    activitiesOf: id => activityService.current(id).activities,
    companion: () => configService.getHouseholdAppConfig(null, 'media')?.companion ?? null,
    nameOf: id => configService.getDeviceConfig(id)?.name ?? id,
    onLead(id, { tv, lead, other, epoch, revision, ready }) {
      reports.nudge(id);
      eventBus.broadcast(SCREEN_PAIR_TOPIC(id), { tv, lead, other, epoch, revision, ready });
    },
    sessions, logger, scheduler: new NodeApplicationScheduler(),
  });
  service.start();
  return service;
}
