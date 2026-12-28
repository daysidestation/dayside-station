/**
 * The devices with two screens (ScreenPairService), from the household's device file (0_system/config/deviceScreens.mjs).
 * The first screen is a display that is switched on and off, the second one is beside it.
 */
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { ScreenPairService } from '#apps/devices/services/ScreenPairService.mjs';
import { SCREEN_PAIR_TOPIC } from '#shared-contracts/media/topics.mjs';

/** The pairs among the devices with several screens. Which of more than two is the main one is not decided anywhere yet. */
export function screenPairs(devices = []) {
  return devices.flatMap(({ deviceId, screens: [tv, monitor, ...more] }) =>
    (tv?.display && monitor && !more.length ? [{ deviceId, tv: tv.page, monitor: monitor.page, display: tv.display }] : []));
}

/** @param {object} deps.screens DeviceScreens, which is told here which screen is the main one */
export function createScreenPairs({ grants, configService, deviceService, activityService, sessions, reports, eventBus, screens, livenessService, gateway, logger }) {
  const at = page => screens.addressOf(page);
  const nameOf = page => screens.list().flatMap(device => device.screens).find(screen => screen.page === page)?.name ?? page;
  const service = new ScreenPairService({
    grants, nameOf,
    pairs: () => screenPairs(screens.list()),
    readPower: async id => (await deviceService.get(id)?.getState())?.power?.displays,
    readReport: id => reports.latest(id),
    activitiesOf: page => activityService.current(at(page)).activities,
    companion: () => configService.getHouseholdAppConfig(null, 'media')?.companion ?? null,
    onLead(id, { tv, lead, other, epoch, revision, ready }) {
      reports.nudge(id);
      eventBus.broadcast(SCREEN_PAIR_TOPIC(id), { tv, lead, other, epoch, revision, ready });
    },
    isLoading: ({ deviceId }) => screens.isLoading(deviceId),
    onHold({ deviceId }) { screens.hold(deviceId); activityService.freeze(deviceId); },
    onSettled({ deviceId }, page) {
      screens.setMain(at(page));
      screens.release(deviceId);
      activityService.thaw(deviceId);
      // What the main screen last said, now as the device's own: nobody waits for its next word.
      const last = livenessService.getLastSnapshot(at(page));
      if (last?.online) gateway.publishDeviceState({ deviceId, snapshot: last.snapshot, reason: 'change', ts: last.lastSeenAt });
    },
    // Each of the two is spoken to by itself, whichever is the main one.
    sessions: {
      getSnapshot: page => sessions.getSnapshot(at(page)),
      transport: (page, command) => sessions.transport(at(page), command),
      queue: (page, ...command) => sessions.queue(at(page), ...command),
      adoptSnapshot: (page, ...command) => sessions.adoptSnapshot(at(page), ...command),
    },
    logger, scheduler: new NodeApplicationScheduler(),
  });
  service.start();
  return service;
}
