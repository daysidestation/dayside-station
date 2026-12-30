import { HOMELINE_TOPIC } from '#shared/contracts/media/topics.mjs';
import { PianoConfigProjection } from '../adapters/PianoConfigProjection.mjs';
import { pageCallKind } from '../../../../../__capabilities/calling/server/public.mjs';
import { lessonCallPianos } from '../application/lessonCalls.mjs';

/** A teacher's call to a piano: which pianos take one, and how the call reaches the page. */
export function createPianoLessonCalls({ configService, deviceService, broadcast, scheduler, logger }) {
  const settings = new PianoConfigProjection({ configService, logger });
  return {
    kind: pageCallKind({
      type: 'lesson-call',
      announce: (deviceId, message) => broadcast({ topic: HOMELINE_TOPIC(deviceId), ...message }),
      wakeScreen: deviceId => deviceService.get(deviceId)?.setScreen(true),
      wait: ms => scheduler.wait(ms), logger,
    }),
    pianos() {
      const devices = new Map(deviceService.listDevices().map(device => [device.id, device]));
      return lessonCallPianos(settings.current()).filter(row => devices.has(row.deviceId)).map(({ deviceId, label, answer }) => {
        const { name, location } = devices.get(deviceId);
        return { id: deviceId, name: label || name || 'Piano', location: location ?? null, answer, kind: 'piano' };
      });
    },
  };
}
