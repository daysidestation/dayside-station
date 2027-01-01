import { GatheringService } from './application/GatheringService.mjs';
import { YamlGatheringStore } from './adapters/YamlGatheringStore.mjs';
import { createGatheringsRouter } from './api/gatherings.mjs';

/** How often gatherings that nobody uses are looked for. */
const SWEEP_MS = 60_000;

/**
 * Gatherings, with the activities the installed apps bring.
 *
 * @param {Object} deps
 * @param {Object[]} deps.activities  from `gatheringActivity()`, bound by whoever composes the station
 * @param {() => string} deps.directory  household/state/gatherings
 * @param {(message: {event: string, id: string, number: number}) => void} deps.publish  the live topic `gathering`
 * @param {(ms: number, task: () => void) => () => void} deps.scheduleEvery
 * @param {(req: Object) => boolean} deps.fromHome
 */
export function createGatheringsModule({ activities, directory, publish, scheduleEvery, fromHome, now, newId, logger }) {
  const service = new GatheringService({
    activities, clock: now, newId, logger,
    store: new YamlGatheringStore({ directory }),
    announcer: { changed: (id, number) => publish({ event: 'changed', id, number }) },
  });
  let stop = () => {};
  return {
    service,
    router: createGatheringsRouter({ service, fromHome, logger }),
    /**
     * Brings back what was saved. Call it before the first request is taken, or a page is told that its gathering is over.
     * The station starts whatever goes wrong here.
     */
    async start() {
      try {
        stop = scheduleEvery(SWEEP_MS, () => service.sweep());
        await service.restore();
        await service.sweep();
        logger.info?.('gathering.ready', { open: service.listOpen().length, kinds: activities.map(({ kind }) => kind) });
      } catch (error) {
        logger.error?.('gathering.start-failed', { code: error?.code ?? error?.name });
      }
    },
    stop: () => stop(),
  };
}
